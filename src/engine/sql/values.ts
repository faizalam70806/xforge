// The types and values of T-SQL, how one type becomes another, and arithmetic. The rules for decimal come from
// https://learn.microsoft.com/sql/t-sql/data-types/precision-scale-and-length-transact-sql

import type { Dec } from '../decimal.ts';
import { compareStored } from '../data/query.ts';

export type IntKind = 'bit' | 'tinyint' | 'smallint' | 'int' | 'bigint';
export type TextKind = 'char' | 'varchar' | 'nchar' | 'nvarchar';
export type TimeKind = 'time' | 'date' | 'smalldatetime' | 'datetime' | 'datetime2';

export type SqlType =
  | { k: 'null' | IntKind | 'money' | 'real' | 'float' | 'uniqueidentifier' | 'date' | 'smalldatetime' | 'datetime' }
  | { k: 'decimal'; p: number; s: number }
  /** The number of digits behind the seconds. */
  | { k: 'time' | 'datetime2'; p: number }
  | { k: TextKind; n: number };

/**
 * NULL is null. Whole numbers are a number, bigint is a bigint, decimal and money have the scale of their type,
 * float is a number, and dates and times are steps of 100 nanoseconds since the year 1.
 */
export type V = null | number | bigint | string | Dec;

/** varchar(max) */
export const MAX = 2 ** 31 - 1;
export const INT: SqlType = { k: 'int' };
export const BIGINT: SqlType = { k: 'bigint' };
export const FLOAT: SqlType = { k: 'float' };
export const NULL: SqlType = { k: 'null' };
export const DATETIME: SqlType = { k: 'datetime' };
export const DATE: SqlType = { k: 'date' };
export const varchar = (n: number): SqlType => ({ k: 'varchar', n });
export const nvarchar = (n: number): SqlType => ({ k: 'nvarchar', n });

export class SqlError extends Error {
  readonly number: number;
  readonly severity: number;
  readonly state: number;
  /** The place in the text, when it is known. */
  at?: number;
  /** The playground does not know the answer. No CATCH gets such an error. */
  readonly isOurs: boolean;
  procedure?: string;

  constructor(number: number, message: string, at?: number, severity = 16, state = 1, isOurs = false) {
    super(message);
    this.number = number;
    this.at = at;
    this.severity = severity;
    this.state = state;
    this.isOurs = isOurs;
  }
}

export function notYet(what: string, at?: number): never {
  throw new SqlError(0, `Not supported yet: ${what}`, at, 16, 1, true);
}

const fail = (number: number, message: string): never => {
  throw new SqlError(number, message);
};

// ---- types

const ORDER: SqlType['k'][] = [
  'null', 'char', 'varchar', 'nchar', 'nvarchar', 'uniqueidentifier', 'bit', 'tinyint', 'smallint', 'int', 'bigint', 'money', 'decimal', 'real', 'float',
  'time', 'date', 'smalldatetime', 'datetime', 'datetime2',
];
const rank = (t: SqlType): number => ORDER.indexOf(t.k);

const RANGES: Record<IntKind, [bigint, bigint]> = {
  bit: [0n, 1n], tinyint: [0n, 255n], smallint: [-32768n, 32767n], int: [-2147483648n, 2147483647n], bigint: [-(2n ** 63n), 2n ** 63n - 1n],
};
const DIGITS: Record<IntKind, number> = { bit: 1, tinyint: 3, smallint: 5, int: 10, bigint: 19 };

export const isText = (t: SqlType): t is Extract<SqlType, { n: number }> => t.k === 'char' || t.k === 'varchar' || t.k === 'nchar' || t.k === 'nvarchar';
export const isWhole = (t: SqlType): boolean => t.k in RANGES;
export const isTime = (t: SqlType): boolean => rank(t) >= rank({ k: 'time', p: 7 });
export const isNumber = (t: SqlType): boolean => rank(t) >= rank({ k: 'bit' }) && rank(t) <= rank(FLOAT);

export function typeText(t: SqlType): string {
  if (isText(t)) return `${t.k}(${t.n === MAX ? 'max' : t.n})`;
  if (t.k === 'decimal') return `decimal(${t.p}, ${t.s})`;
  if (t.k === 'datetime2' || t.k === 'time') return `${t.k}(${t.p})`;
  return t.k === 'null' ? 'int' : t.k;
}
/** The name in an error message. */
const nameOf = (t: SqlType): string => (t.k === 'decimal' ? 'numeric' : t.k);

/** A whole number as a decimal has as many digits as its type allows. */
function asDecimal(t: SqlType): { p: number; s: number } {
  if (t.k === 'decimal') return t;
  if (t.k === 'money') return { p: 19, s: 4 };
  return { p: DIGITS[t.k as IntKind] ?? 1, s: 0 };
}

const decimal = (p: number, s: number): SqlType => ({ k: 'decimal', p: Math.min(p, 38), s });

/** The type that both values get when they meet, such as in a comparison, a CASE or a UNION. */
export function commonType(a: SqlType, b: SqlType, at?: number): SqlType {
  if (a.k === 'null') return b;
  if (b.k === 'null') return a;
  const high = rank(a) >= rank(b) ? a : b;
  const low = high === a ? b : a;
  if (isText(high) && isText(low)) return { k: high.k, n: Math.max(high.n, low.n) };
  if (high.k === 'decimal') {
    if (isText(low)) return high;
    const x = asDecimal(high);
    const y = asDecimal(low);
    const s = Math.max(x.s, y.s);
    const whole = Math.max(x.p - x.s, y.p - y.s);
    return decimal(whole + s, whole + s > 38 ? Math.max(0, 38 - whole) : s);
  }
  if ((high.k === 'datetime2' || high.k === 'time') && low.k === high.k) return { k: high.k, p: Math.max(high.p, low.p) };
  if ((high.k === 'date' || high.k === 'time' || high.k === 'datetime2') && isNumber(low)) clash(low, high, at);
  if (high.k === 'date' && low.k === 'time') clash(low, high, at);
  if (high.k === 'uniqueidentifier' && isNumber(low)) clash(low, high, at);
  if (low.k === 'uniqueidentifier' && !isText(high)) clash(low, high, at);
  return high;
}

function clash(a: SqlType, b: SqlType, at?: number): never {
  throw new SqlError(206, `Operand type clash: ${a.k} is incompatible with ${b.k}`, at);
}

// ---- decimal

const power = (n: number): bigint => 10n ** BigInt(n);

/** Rounds away from zero from the middle on, as SQL Server does for decimal. */
export function rescale({ m, s }: Dec, to: number): Dec {
  if (to >= s) return { m: m * power(to - s), s: to };
  const by = power(s - to);
  const half = by / 2n;
  return { m: (m < 0n ? m - half : m + half) / by, s: to };
}

function fitDecimal(value: Dec, t: { p: number; s: number }, name = 'numeric'): Dec {
  const result = rescale(value, t.s);
  if ((result.m < 0n ? -result.m : result.m) >= power(t.p)) fail(8115, `Arithmetic overflow error converting expression to data type ${name}.`);
  return result;
}

export function decimalText({ m, s }: Dec): string {
  const digits = (m < 0n ? -m : m).toString().padStart(s + 1, '0');
  return `${m < 0n ? '-' : ''}${digits.slice(0, digits.length - s)}${s ? `.${digits.slice(digits.length - s)}` : ''}`;
}

export function toDec(v: V, t: SqlType): Dec {
  if (typeof v === 'object' && v !== null) return v;
  if (t.k === 'float' || t.k === 'real') return floatToDec(v as number);
  return { m: BigInt(v as number | bigint), s: 0 };
}

function floatToDec(v: number): Dec {
  const [, sign, whole, part = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(v)) ?? fail(8115, 'Arithmetic overflow error converting float to data type numeric.');
  const s = part.length - Number(exponent);
  const m = BigInt(sign + whole + part);
  return s >= 0 ? { m, s } : { m: m * power(-s), s: 0 };
}

export function toNumber(v: V): number {
  return typeof v === 'object' && v !== null ? Number(decimalText(v)) : Number(v);
}

// ---- dates and times

const DAY = 864_000_000_000n;
const SECOND = 10_000_000n;
/** From 1 January of the year 1 to 1970. */
const UNIX = 719_162n;
export const FIRST_DAY_1900 = 693_595n * DAY;
export const TICKS_DAY = DAY;

export interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** Steps of 100 nanoseconds behind the second. */
  ticks: number;
}

export function toTicks(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ticks = 0): bigint | undefined {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (year < 1 || year > 9999 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return undefined;
  return (BigInt(date.getTime() / 86_400_000) + UNIX) * DAY + BigInt(hour * 3600 + minute * 60 + second) * SECOND + BigInt(ticks);
}

export function toParts(t: bigint): Parts {
  const date = new Date(Number(t / DAY - UNIX) * 86_400_000);
  const rest = t % DAY;
  const seconds = Number(rest / SECOND);
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: Math.floor(seconds / 3600), minute: Math.floor(seconds / 60) % 60, second: seconds % 60, ticks: Number(rest % SECOND),
  };
}

/** datetime knows only steps of 1/300 second, so its milliseconds end in 0, 3 or 7. */
function fitTime(ticks: bigint, t: SqlType): bigint {
  switch (t.k) {
    case 'date':
      return ticks - (ticks % DAY);
    case 'datetime': {
      const steps = (ticks % DAY) * 300n;
      const day = ticks - (ticks % DAY);
      const step = (steps + SECOND / 2n) / SECOND;
      const ms = (step * 1000n + 150n) / 300n;
      return day + ms * 10_000n;
    }
    case 'smalldatetime':
      return ((ticks + 30n * SECOND) / (60n * SECOND)) * 60n * SECOND;
    case 'datetime2':
    case 'time': {
      const by = power(7 - t.p);
      return ((ticks + by / 2n) / by) * by;
    }
    default:
      return ticks;
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export { MONTHS as SQL_MONTHS };
const two = (n: number): string => String(n).padStart(2, '0');

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?(?::(\d{2})(?:[.:](\d{1,7}))?)?\s*(AM|PM)?`;
const ISO = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+${TIME}Z?)?$`, 'i');
const COMPACT = new RegExp(String.raw`^(\d{4})(\d{2})(\d{2})(?:\s+${TIME})?$`, 'i');
const PARTED = new RegExp(String.raw`^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:\s+${TIME})?$`, 'i');
const MONTH_FIRST = new RegExp(String.raw`^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:\s+${TIME})?$`, 'i');
const DAY_FIRST = new RegExp(String.raw`^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})(?:\s+${TIME})?$`, 'i');
const ONLY_TIME = new RegExp(String.raw`^(?:${TIME})$`, 'i');

/** The order of day and month in the styles of CONVERT that put numbers next to each other. */
const PART_ORDER: Record<number, string> = { 1: 'mdy', 2: 'ymd', 3: 'dmy', 4: 'dmy', 5: 'dmy', 10: 'mdy', 11: 'ymd' };

export function parseTime(text: string, style = 0): bigint | undefined {
  const t = text.trim();
  if (t === '') return FIRST_DAY_1900;
  let parts: (number | string | undefined)[];
  let match: RegExpExecArray | null;
  if ((match = ISO.exec(t)) || (match = COMPACT.exec(t))) parts = [match[1], match[2], match[3], ...match.slice(4)];
  else if ((match = PARTED.exec(t))) {
    const [, a, b, c] = match;
    const order = a.length === 4 ? 'ymd' : (PART_ORDER[style % 100] ?? 'mdy');
    if (order !== 'ymd' && c.length !== 4 && c.length !== 2) return undefined;
    const at = (letter: string): string => [a, b, c][order.indexOf(letter)];
    parts = [longYear(at('y')), at('m'), at('d'), ...match.slice(4)];
  } else if ((match = MONTH_FIRST.exec(t))) parts = [match[3], monthOf(match[1]), match[2], ...match.slice(4)];
  else if ((match = DAY_FIRST.exec(t))) parts = [match[3], monthOf(match[2]), match[1], ...match.slice(4)];
  else if (/[:ap]/i.test(t) && (match = ONLY_TIME.exec(t))) parts = [1900, 1, 1, ...match.slice(1)];
  else return undefined;
  const [year, month, day, hour, minute, second, fraction, half] = parts;
  let h = Number(hour ?? 0);
  if (half) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (String(half).toUpperCase() === 'PM' ? 12 : 0);
  }
  return toTicks(Number(year), Number(month), Number(day), h, Number(minute ?? 0), Number(second ?? 0), Number(String(fraction ?? '').padEnd(7, '0').slice(0, 7)));
}

/** Two digits up to 49 mean the years from 2000 on. */
const longYear = (text: string): number => (text.length > 2 ? Number(text) : Number(text) + (Number(text) < 50 ? 2000 : 1900));
const monthOf = (name: string): number => MONTHS.findIndex((m) => m.toLowerCase().startsWith(name.toLowerCase().slice(0, 3)) && m.toLowerCase().startsWith(name.toLowerCase())) + 1;

/** The text of a date or time in a style of CONVERT, by the table in the reference. */
export function timeText(ticks: bigint, t: SqlType, style?: number): string {
  const { year, month, day, hour, minute, second, ticks: rest } = toParts(ticks);
  const y = String(year).padStart(4, '0');
  const digits = t.k === 'datetime2' || t.k === 'time' ? t.p : 3;
  const part = digits ? `.${String(rest).padStart(7, '0').slice(0, digits)}` : '';
  const date = `${y}-${two(month)}-${two(day)}`;
  const time = `${two(hour)}:${two(minute)}:${two(second)}`;
  if (style === undefined || (style === 0 && t.k !== 'datetime' && t.k !== 'smalldatetime')) {
    if (t.k === 'date') return date;
    if (t.k === 'time') return time + part;
    if (t.k === 'datetime2') return `${date} ${time}${part}`;
    style = 0;
  }
  const short = MONTHS[month - 1].slice(0, 3);
  const hour12 = String(hour % 12 || 12).padStart(2, ' ');
  const half = hour < 12 ? 'AM' : 'PM';
  const ms = String(rest).padStart(7, '0').slice(0, 3);
  const long = style >= 100;
  const yy = long ? y : y.slice(2);
  switch (style) {
    case 0:
    case 100:
      return `${short} ${String(day).padStart(2, ' ')} ${y} ${hour12}:${two(minute)}${half}`;
    case 9:
    case 109:
      return `${short} ${String(day).padStart(2, ' ')} ${y} ${hour12}:${two(minute)}:${two(second)}:${ms}${half}`;
    case 1:
    case 101:
      return `${two(month)}/${two(day)}/${yy}`;
    case 2:
    case 102:
      return `${yy}.${two(month)}.${two(day)}`;
    case 3:
    case 103:
      return `${two(day)}/${two(month)}/${yy}`;
    case 4:
    case 104:
      return `${two(day)}.${two(month)}.${yy}`;
    case 5:
    case 105:
      return `${two(day)}-${two(month)}-${yy}`;
    case 6:
    case 106:
      return `${two(day)} ${short} ${yy}`;
    case 7:
    case 107:
      return `${short} ${two(day)}, ${yy}`;
    case 8:
    case 24:
    case 108:
      return time;
    case 10:
    case 110:
      return `${two(month)}-${two(day)}-${yy}`;
    case 11:
    case 111:
      return `${yy}/${two(month)}/${two(day)}`;
    case 12:
    case 112:
      return `${yy}${two(month)}${two(day)}`;
    case 13:
    case 113:
      return `${two(day)} ${short} ${y} ${time}:${ms}`;
    case 14:
    case 114:
      return `${time}:${ms}`;
    case 20:
    case 120:
      return `${date} ${time}`;
    case 21:
    case 25:
    case 121:
      return `${date} ${time}.${ms}`;
    case 23:
      return date;
    case 126:
      return `${date}T${time}${rest ? `.${ms}` : ''}`;
    default:
      return notYet(`the style ${style} of CONVERT for a date`);
  }
}

// ---- from one type to another

/** How float becomes text: six digits, and a power with three. */
function shortFloat(v: number): string {
  if (v === 0) return '0';
  const exponent = Math.floor(Math.log10(Math.abs(Number(v.toPrecision(6)))));
  if (exponent >= -5 && exponent < 6) return String(Number(v.toPrecision(6)));
  const [digits, power] = v.toExponential(5).split('e');
  return `${String(Number(digits))}e${power[0]}${power.slice(1).padStart(3, '0')}`;
}

export function textOf(v: V, t: SqlType, style?: number): string {
  if (typeof v === 'string') return v;
  if (t.k === 'money') return moneyText(v as Dec, style);
  if (typeof v === 'object') return decimalText(v as Dec);
  if (isTime(t)) return timeText(v as bigint, t, style);
  if (t.k === 'float' || t.k === 'real') return style ? notYet(`the style ${style} of CONVERT for a float`) : shortFloat(v as number);
  return String(v);
}

/** Money as text has two places. Style 1 adds commas, style 2 shows all four places. */
function moneyText(v: Dec, style = 0): string {
  const text = decimalText(rescale(v, style === 2 ? 4 : 2));
  return style === 1 ? text.replace(/\B(?=(\d{3})+\.)/g, ',') : text;
}

/** What the grid shows, as SQL Server Management Studio does. */
export function showValue(v: V, t: SqlType): string | null {
  if (v === null) return null;
  if (t.k === 'money') return decimalText(v as Dec);
  if (t.k === 'float' || t.k === 'real') {
    const size = Math.abs(v as number);
    const text = size !== 0 && (size >= 1e15 || size < 1e-4) ? (v as number).toExponential() : String(v);
    return text.replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  }
  if (t.k === 'datetime') return timeText(v as bigint, t, 121);
  if (t.k === 'smalldatetime') return timeText(v as bigint, t, 120);
  return textOf(v, t);
}

export interface CastOptions {
  style?: number;
  /** CAST cuts a text that is too long. A column does not. */
  isCast?: boolean;
}

/** Turns a value into another type, or stops with the error of SQL Server. */
export function convert(v: V, from: SqlType, to: SqlType, options: CastOptions = {}): V {
  if (v === null || to.k === 'null') return v;
  if (isText(to)) {
    const text = textOf(v, from, options.style);
    if (text.length > to.n) {
      if (!isText(from) && !isTime(from) && isNumber(from)) {
        if (isWhole(from) && (to.k === 'char' || to.k === 'varchar')) return '*';
        fail(8115, `Arithmetic overflow error converting ${isWhole(from) ? 'expression' : nameOf(from)} to data type ${to.k}.`);
      }
      if (from.k === 'uniqueidentifier') fail(8170, 'Insufficient result space to convert uniqueidentifier value to char.');
      return text.slice(0, to.n);
    }
    return to.k === 'char' || to.k === 'nchar' ? text.padEnd(to.n) : text;
  }
  if (isWhole(to)) return toWhole(v, from, to.k as IntKind);
  switch (to.k) {
    case 'decimal':
    case 'money': {
      const shape = asDecimal(to);
      if (isText(from)) {
        const text = (v as string).trim().replace(to.k === 'money' ? /[$,]/g : /^$/, '');
        if (to.k === 'money' && text === '') return { m: 0n, s: 4 };
        if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) {
          if (to.k === 'money') fail(235, 'Cannot convert a char value to money. The char value has incorrect syntax.');
          fail(8114, `Error converting data type ${from.k} to numeric.`);
        }
        const [whole, part = ''] = text.replace('+', '').split('.');
        return fitDecimal({ m: BigInt((whole === '-' || whole === '' ? `${whole}0` : whole) + part), s: part.length }, shape);
      }
      if (isTime(from) && from.k !== 'datetime') clash(from, to);
      if (isTime(from)) return fitDecimal({ m: ((v as bigint) - FIRST_DAY_1900) * 100_000_000n / DAY, s: 8 }, shape);
      return fitDecimal(toDec(v, from), shape, to.k === 'money' ? 'money' : 'numeric');
    }
    case 'float':
    case 'real': {
      if (isText(from)) {
        const text = (v as string).trim();
        if (text === '') return 0;
        if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) fail(8114, `Error converting data type ${from.k} to ${to.k}.`);
        return Number(text);
      }
      if (isTime(from)) return from.k === 'datetime' ? Number((v as bigint) - FIRST_DAY_1900) / Number(DAY) : clash(from, to);
      const number = toNumber(v);
      return to.k === 'real' ? Math.fround(number) : number;
    }
    case 'uniqueidentifier': {
      const text = isText(from) ? (v as string).trim().replace(/^\{(.*)\}$/, '$1') : clash(from, to);
      if (!/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(text)) fail(8169, 'Conversion failed when converting from a character string to uniqueidentifier.');
      return text.slice(0, 36).toUpperCase();
    }
    default:
      return toTime(v, from, to, options.style);
  }
}

function toTime(v: V, from: SqlType, to: SqlType, style?: number): bigint {
  let ticks: bigint;
  if (isText(from)) {
    const parsed = parseTime(v as string, style);
    if (parsed === undefined) {
      const isRange = /^\d{4}-?\d\d-?\d\d/.test((v as string).trim()) && to.k === 'datetime';
      if (isRange) fail(242, `The conversion of a ${from.k} data type to a datetime data type resulted in an out-of-range value.`);
      fail(241, 'Conversion failed when converting date and/or time from character string.');
    }
    ticks = parsed!;
  } else if (isTime(from)) {
    ticks = v as bigint;
    if (from.k === 'time' && to.k === 'date') clash(from, to);
    if (from.k === 'time' && to.k !== 'time') ticks = FIRST_DAY_1900 + (ticks % DAY);
  } else if (isNumber(from) && (to.k === 'datetime' || to.k === 'smalldatetime')) {
    // A number counts the days since 1 January 1900.
    ticks = FIRST_DAY_1900 + (isWhole(from) ? BigInt(v as number | bigint) * DAY : BigInt(Math.round(toNumber(v) * 86_400_000)) * 10_000n);
  } else return clash(from, to);
  if (to.k === 'time') ticks %= DAY;
  ticks = fitTime(ticks, to);
  if (to.k === 'time') return ticks % DAY;
  const first = to.k === 'datetime' ? 639_905n * DAY : to.k === 'smalldatetime' ? FIRST_DAY_1900 : 0n;
  if (ticks < first || ticks >= 3_652_059n * DAY) fail(242, `The conversion of a ${from.k} data type to a ${to.k} data type resulted in an out-of-range value.`);
  return ticks;
}

function toWhole(v: V, from: SqlType, kind: IntKind): number | bigint {
  let result: bigint;
  if (isText(from)) {
    const text = (v as string).trim();
    if (kind === 'bit' && /^(true|false)$/i.test(text)) return /^t/i.test(text) ? 1 : 0;
    if (!/^([+-]?\s*\d+)?$/.test(text)) {
      if (kind === 'bigint') fail(8114, `Error converting data type ${from.k} to bigint.`);
      fail(245, `Conversion failed when converting the ${from.k} value '${v as string}' to data type ${kind}.`);
    }
    result = BigInt(text.replace(/[+\s]/g, '') || 0);
    if (kind === 'int' && outside(result, kind)) fail(248, `The conversion of the ${from.k} value '${v as string}' overflowed an int column.`);
  } else if (from.k === 'money') result = rescale(v as Dec, 0).m;
  else if (typeof v === 'object') result = (v as Dec).m / power((v as Dec).s);
  else if (isTime(from)) {
    if (from.k !== 'datetime' && from.k !== 'smalldatetime') clash(from, { k: kind });
    result = ((v as bigint) - FIRST_DAY_1900 + DAY / 2n) / DAY;
  } else if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(8115, `Arithmetic overflow error converting expression to data type ${kind}.`);
    result = BigInt(Math.trunc(v));
  } else result = v as bigint;
  if (kind === 'bit') return toNumber(v) !== 0 && !isText(from) ? 1 : result === 0n ? 0 : 1;
  if (outside(result, kind)) fail(8115, `Arithmetic overflow error converting expression to data type ${kind}.`);
  return kind === 'bigint' ? result : Number(result);
}

const outside = (v: bigint, kind: IntKind): boolean => v < RANGES[kind][0] || v > RANGES[kind][1];

// ---- comparison

/** Compares two values of the same type that are not NULL. Blanks at the end of a text do not count. */
export function compare(t: SqlType, a: V, b: V): number {
  if (isText(t)) return compareStored((a as string).trimEnd(), (b as string).trimEnd());
  if (typeof a === 'object' && typeof b === 'object') {
    const s = Math.max(a!.s, b!.s);
    const [x, y] = [rescale(a!, s).m, rescale(b!, s).m];
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return a! < b! ? -1 : a! > b! ? 1 : 0;
}

/** Two values of the same type are equal exactly when they have the same key. NULL has one too, for GROUP BY and DISTINCT. */
export function keyOf(t: SqlType, v: V): string {
  if (v === null) return '-';
  if (isText(t)) return `'${(v as string).trimEnd().toLowerCase()}`;
  if (typeof v === 'object') {
    let { m, s } = v;
    while (s > 0 && m % 10n === 0n) {
      m /= 10n;
      s--;
    }
    return `${m}e${s}`;
  }
  return String(v === 0 ? 0 : v);
}

// ---- arithmetic

export type Operator = '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^';
export interface Operation {
  type: SqlType;
  run(a: V, b: V): V;
}

/** Works out the type of the result once, so that each row only calculates. */
export function arithmetic(op: Operator, a: SqlType, b: SqlType, at?: number, numbers: [number?, number?] = []): Operation {
  if (a.k === 'null' || b.k === 'null') {
    const known = a.k === 'null' ? b : a;
    return { type: known.k === 'null' ? INT : isText(known) && op !== '+' ? INT : known, run: () => null };
  }
  if (isText(a) && isText(b)) {
    if (op !== '+') throw new SqlError(402, `The data types ${a.k} and ${b.k} are incompatible in the ${WORDS[op]} operator.`, at);
    const isLong = a.n === MAX || b.n === MAX;
    const kind = a.k === 'nvarchar' || b.k === 'nvarchar' || a.k === 'nchar' || b.k === 'nchar' ? 'nvarchar' : 'varchar';
    const most = isLong ? MAX : kind === 'nvarchar' ? 4000 : 8000;
    return { type: { k: kind, n: Math.min(a.n + b.n, most) }, run: (x, y) => (x === null || y === null ? null : ((x as string) + (y as string)).slice(0, most)) };
  }
  const common = commonType(a, b, at);
  if (isTime(common)) {
    if (common.k !== 'datetime' && common.k !== 'smalldatetime') {
      if (isTime(a) && isTime(b)) throw new SqlError(8117, `Operand data type ${common.k} is invalid for ${WORDS[op]} operator.`, at);
      clash(a, b, at);
    }
    if (op !== '+' && op !== '-') throw new SqlError(8117, `Operand data type ${common.k} is invalid for ${WORDS[op]} operator.`, at);
    return checked(a, b, common, common, (x, y) => {
      const days = (y as bigint) - FIRST_DAY_1900;
      return fitTime((x as bigint) + (op === '+' ? days : -days), common);
    });
  }
  if (common.k === 'bit' || !isNumber(common)) {
    if (common.k === 'bit' && (op === '&' || op === '|' || op === '^')) return checked(a, b, common, common, (x, y) => bits(op, BigInt(x as number), BigInt(y as number), 'bit'));
    throw new SqlError(common.k === 'bit' ? 402 : 8117, `The data types ${a.k} and ${b.k} are incompatible in the ${WORDS[op]} operator.`, at);
  }
  if (op === '&' || op === '|' || op === '^') {
    if (!isWhole(common)) throw new SqlError(402, `The data types ${nameOf(a)} and ${nameOf(b)} are incompatible in the '${op}' operator.`, at);
    return checked(a, b, common, common, (x, y) => bits(op, BigInt(x as number), BigInt(y as number), common.k as IntKind));
  }
  if (common.k === 'float' || common.k === 'real') {
    if (op === '%') throw new SqlError(402, `The data types ${nameOf(a)} and ${nameOf(b)} are incompatible in the modulo operator.`, at);
    return checked(a, b, common, common, (x, y) => {
      const [m, n] = [x as number, y as number];
      if (op === '/' && n === 0) byZero();
      const result = op === '+' ? m + n : op === '-' ? m - n : op === '*' ? m * n : m / n;
      return Number.isFinite(result) ? (common.k === 'real' ? Math.fround(result) : result) : fail(8115, 'Arithmetic overflow error converting expression to data type float.');
    });
  }
  if (isWhole(common)) {
    const kind = common.k as IntKind;
    return checked(a, b, common, common, (x, y) => {
      const [m, n] = [BigInt(x as number), BigInt(y as number)];
      if ((op === '/' || op === '%') && n === 0n) byZero();
      const result = op === '+' ? m + n : op === '-' ? m - n : op === '*' ? m * n : op === '/' ? m / n : m % n;
      if (outside(result, kind)) fail(8115, `Arithmetic overflow error converting expression to data type ${kind}.`);
      return kind === 'bigint' ? result : Number(result);
    });
  }
  if (common.k === 'money') {
    return checked(a, b, common, common, (x, y) => {
      const [m, n] = [(x as Dec).m, (y as Dec).m];
      if ((op === '/' || op === '%') && n === 0n) byZero();
      const result = op === '+' ? m + n : op === '-' ? m - n : op === '*' ? rescale({ m: m * n, s: 8 }, 4).m : op === '/' ? (m * 10_000n) / n : m % n;
      return fitDecimal({ m: result, s: 4 }, { p: 19, s: 4 }, 'money');
    });
  }
  // A whole number that stands in the code counts only its own digits.
  const shape = (t: SqlType, digits: number | undefined): { p: number; s: number } => (isText(t) ? (common as { p: number; s: number }) : digits !== undefined && isWhole(t) ? { p: digits, s: 0 } : asDecimal(t));
  const [x, y] = [shape(a, numbers[0]), shape(b, numbers[1])];
  const type = decimalResult(op, x, y);
  return checked(a, b, common, type, (m, n) => {
    const [d, e] = [m as Dec, n as Dec];
    const s = Math.max(d.s, e.s);
    switch (op) {
      case '+':
        return fitDecimal({ m: rescale(d, s).m + rescale(e, s).m, s }, type);
      case '-':
        return fitDecimal({ m: rescale(d, s).m - rescale(e, s).m, s }, type);
      case '*':
        return fitDecimal({ m: d.m * e.m, s: d.s + e.s }, type);
      case '%':
        if (e.m === 0n) byZero();
        return fitDecimal({ m: rescale(d, s).m % rescale(e, s).m, s }, type);
      default:
        if (e.m === 0n) byZero();
        // The digits behind the scale of the result are cut, not rounded.
        return fitDecimal({ m: (d.m * power(type.s + e.s)) / (e.m * power(d.s)), s: type.s }, type);
    }
  });
}

function decimalResult(op: Operator, a: { p: number; s: number }, b: { p: number; s: number }): { k: 'decimal'; p: number; s: number } {
  const whole = Math.max(a.p - a.s, b.p - b.s);
  let p: number;
  let s: number;
  if (op === '+' || op === '-') {
    s = Math.max(a.s, b.s);
    p = s + whole + 1;
    if (p > 38) s = Math.max(0, Math.min(s, 38 - whole));
  } else if (op === '%') {
    s = Math.max(a.s, b.s);
    p = Math.min(a.p - a.s, b.p - b.s) + s;
  } else {
    s = op === '*' ? a.s + b.s : Math.max(6, a.s + b.p + 1);
    p = op === '*' ? a.p + b.p + 1 : a.p - a.s + b.s + s;
    if (p > 38) {
      const left = p - s;
      if (left <= 32) s = Math.min(s, 38 - left);
      else if (s > 6) s = 6;
    }
  }
  return { k: 'decimal', p: Math.min(p, 38), s };
}

const WORDS: Record<Operator, string> = { '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide', '%': 'modulo', '&': "'&'", '|': "'|'", '^': "'^'" };

const byZero = (): never => fail(8134, 'Divide by zero error encountered.');

function bits(op: Operator, a: bigint, b: bigint, kind: IntKind): V {
  const result = op === '&' ? a & b : op === '|' ? a | b : a ^ b;
  return kind === 'bigint' ? result : Number(result);
}

/** Turns both values into the type in which the calculation takes place. NULL stays NULL. */
function checked(a: SqlType, b: SqlType, common: SqlType, type: SqlType, run: (a: V, b: V) => V): Operation {
  const isExact = common.k === 'decimal';
  const into = (v: V, t: SqlType): V => (isExact ? (isText(t) ? convert(v, t, common) : toDec(v, t)) : t.k === common.k ? v : convert(v, t, common));
  return { type, run: (x, y) => (x === null || y === null ? null : run(into(x, a), into(y, b))) };
}
