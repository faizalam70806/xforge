// The texts of numbers and dates in .NET, and how it reads them. F&O runs on .NET Framework, which writes a Double with 15 digits
// and a Single with 7. The language is American English, as in the rest of the playground.
// Sources: "Standard numeric format strings", "Custom numeric format strings", "Standard date and time format strings" and
// "Custom date and time format strings" on learn.microsoft.com/en-us/dotnet/standard/base-types.

import { dayNumber, MONTH_NAMES, two, ymd } from '../dates.ts';
import { decToFixed, type Dec } from '../decimal.ts';
import { unsupported } from '../runtime.ts';
import type { Data } from './types.ts';

/** The language of a text: '' is CultureInfo.InvariantCulture. */
export type Culture = '' | 'en-US';

const isWhole = (type: string): boolean => /Int\d\d|Byte/.test(type);

/** A number without its type: m / 10^s, which can be larger than a decimal. */
function exact(v: Data, type: string): Dec | string {
  if (type === 'System.Decimal') return v as Dec;
  if (isWhole(type)) return { m: BigInt(v as number | bigint), s: 0 };
  const number = v as number;
  if (Number.isNaN(number)) return 'NaN';
  // Windows decides between the word Infinity and its sign.
  if (!Number.isFinite(number)) return unsupported('the text of an infinite number, because it depends on Windows');
  const [, sign, digits, power] = /^(-?)([\d.]+)e([+-]\d+)$/.exec(number.toExponential(type === 'System.Single' ? 6 : 14))!;
  const s = digits.length - 2 - Number(power);
  const m = BigInt(sign + digits.replace('.', ''));
  if (m === 0n) return { m: 0n, s: 0 };
  return s < 0 ? { m: m * 10n ** BigInt(-s), s: 0 } : trim({ m, s });
}

function trim({ m, s }: Dec): Dec {
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s--;
  }
  return { m, s };
}

const size = (x: bigint): string => (x < 0n ? -x : x).toString();

/** A fixed number of places. A half is rounded away from zero. */
function fixed(d: Dec, places: number, thousands = ''): string {
  if (d.s <= 90 && places <= 90) return decToFixed(d, places, thousands);
  return unsupported('a format for a number with so many places');
}

/** 1.5E+20 */
function scientific(d: Dec, digits: number, letter: string, least: number, keepZeros: boolean): string {
  const all = size(d.m);
  let power = d.m === 0n ? 0 : all.length - 1 - d.s;
  let text = all;
  if (all.length > digits) {
    const cut = 10n ** BigInt(all.length - digits);
    const rounded = ((d.m < 0n ? -d.m : d.m) * 2n + cut) / (cut * 2n);
    text = rounded.toString();
    if (text.length > digits) {
      power++;
      text = text.slice(0, digits);
    }
  }
  text = keepZeros ? text.padEnd(digits, '0') : text.replace(/0+$/, '') || '0';
  return `${d.m < 0n ? '-' : ''}${text[0]}${text.length > 1 ? `.${text.slice(1)}` : ''}${letter}${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(least, '0')}`;
}

/** The format G with this number of digits. */
function general(d: Dec, digits: number, letter = 'E'): string {
  const all = size(d.m);
  const power = d.m === 0n ? 0 : all.length - 1 - d.s;
  if (power >= digits || power <= -5) return scientific(d, digits, letter, 2, false);
  const places = Math.max(0, Math.min(d.s, digits - 1 - power));
  const text = fixed(d, places);
  return places ? text.replace(/\.?0+$/, '') : text;
}

const DIGITS: Record<string, number> = { 'System.Int32': 10, 'System.UInt32': 10, 'System.Int64': 19, 'System.UInt64': 20, 'System.Int16': 5, 'System.UInt16': 5, 'System.Byte': 3, 'System.SByte': 3, 'System.Double': 15, 'System.Single': 7, 'System.Decimal': 29 };
const BITS: Record<string, number> = { 'System.Int32': 32, 'System.UInt32': 32, 'System.Int64': 64, 'System.UInt64': 64, 'System.Int16': 16, 'System.UInt16': 16, 'System.Byte': 8, 'System.SByte': 8 };

export const BAD_FORMAT = 'Format specifier was invalid.';
/** Thrown for a format that .NET refuses. The caller makes a FormatException of it. */
export class BadFormat extends Error {}

export function formatNumber(v: Data, type: string, format: string | null = '', culture: Culture = 'en-US'): string {
  const d = exact(v, type);
  if (typeof d === 'string') return d;
  if (!format) {
    if (type === 'System.Decimal' || isWhole(type)) return `${d.m < 0n ? '-' : ''}${plain(d)}`;
    return general(d, DIGITS[type]);
  }
  const standard = /^([A-Za-z])(\d{0,2})$/.exec(format);
  if (!standard) return customNumber(d, format);
  const [, letter, count] = standard;
  const places = count === '' ? undefined : Number(count);
  switch (letter.toUpperCase()) {
    case 'D':
      if (!isWhole(type)) throw new BadFormat(BAD_FORMAT);
      return `${d.m < 0n ? '-' : ''}${size(d.m).padStart(places ?? 0, '0')}`;
    case 'F':
      return fixed(d, places ?? 2);
    case 'N':
      return fixed(d, places ?? 2, ',');
    case 'C':
      if (culture === '') return unsupported('a currency format without a language');
      if (d.m < 0n) return unsupported('the format C for a number below 0, because its look depends on Windows');
      return `$${fixed(d, places ?? 2, ',')}`;
    case 'E':
      return scientific(d, (places ?? 6) + 1, letter, 3, true);
    case 'G':
      if (!places) return type === 'System.Decimal' || isWhole(type) ? formatNumber(v, type) : general(d, DIGITS[type], letter === 'g' ? 'e' : 'E');
      return general(isWhole(type) || type === 'System.Decimal' ? trim(d) : d, places, letter === 'g' ? 'e' : 'E');
    case 'X': {
      if (!isWhole(type)) throw new BadFormat(BAD_FORMAT);
      const text = BigInt.asUintN(BITS[type], d.m).toString(16).padStart(places ?? 0, '0');
      return letter === 'X' ? text.toUpperCase() : text;
    }
    case 'R': {
      if (type !== 'System.Double') return unsupported(`the format R for a ${type}`);
      return Number((v as number).toPrecision(15)) === v ? general(d, 15) : unsupported('the format R for a Double with more than 15 digits');
    }
    case 'P':
      return unsupported('the format P, because the place of its sign depends on Windows. Use 0.00%');
    default:
      throw new BadFormat(BAD_FORMAT);
  }
}

function plain({ m, s }: Dec): string {
  const digits = size(m).padStart(s + 1, '0');
  return s ? `${digits.slice(0, -s)}.${digits.slice(-s)}` : digits;
}

type Piece = { k: 'digit'; zero: boolean } | { k: 'text'; text: string } | { k: 'point' };

/** #,##0.00;(#,##0.00);zero */
function customNumber(d: Dec, format: string): string {
  const sections: string[] = [''];
  for (let i = 0; i < format.length; i++) {
    const c = format[i];
    if (c === ';') sections.push('');
    else if (c === "'" || c === '"') {
      const end = format.indexOf(c, i + 1);
      const to = end < 0 ? format.length : end;
      sections[sections.length - 1] += format.slice(i, to + 1);
      i = to;
    } else if (c === '\\') sections[sections.length - 1] += c + (format[++i] ?? '');
    else sections[sections.length - 1] += c;
  }
  const [positive, negative, zero] = sections;
  const pick = (value: Dec): { section: string; sign: string } =>
    value.m < 0n ? (negative ? { section: negative, sign: '' } : { section: positive, sign: '-' }) : value.m === 0n && zero ? { section: zero, sign: '' } : { section: positive, sign: '' };
  const { section, sign } = pick(d);
  const pieces: Piece[] = [];
  let places = 0;
  let hasPoint = false;
  let thousands = false;
  let scale = 0;
  let commas = 0;
  let sawDigit = false;
  for (let i = 0; i < section.length; i++) {
    const c = section[i];
    if (c === '0' || c === '#') {
      if (commas && sawDigit && !hasPoint) thousands = true;
      commas = 0;
      sawDigit = true;
      if (hasPoint) places++;
      pieces.push({ k: 'digit', zero: c === '0' });
    } else if (c === '.') {
      if (hasPoint) continue;
      if (commas) scale -= 3 * commas;
      commas = 0;
      hasPoint = true;
      pieces.push({ k: 'point' });
    } else if (c === ',') {
      if (sawDigit && !hasPoint) commas++;
    } else if (c === '%') {
      scale += 2;
      pieces.push({ k: 'text', text: '%' });
    } else if (c === '‰' || /^[Ee][+-]?0/.test(section.slice(i))) {
      unsupported('this number format');
    } else if (c === "'" || c === '"') {
      const end = section.indexOf(c, i + 1);
      const to = end < 0 ? section.length : end;
      pieces.push({ k: 'text', text: section.slice(i + 1, to) });
      i = to;
    } else pieces.push({ k: 'text', text: c === '\\' ? (section[++i] ?? '') : c });
  }
  if (commas && !hasPoint) scale -= 3 * commas;
  const scaled: Dec = scale >= 0 ? { m: d.m * 10n ** BigInt(scale), s: d.s } : { m: d.m, s: d.s - scale };
  const rounded = fixed(scaled, places).replace('-', '');
  if (/^[0.]*$/.test(rounded) && d.m !== 0n) {
    // A number that becomes 0 here has the look of 0, without a sign.
    if (zero || sign || (d.m < 0n && negative)) return customNumber({ m: 0n, s: 0 }, format);
  }
  const [whole, rest = ''] = rounded.split('.');
  const point = pieces.findIndex((p) => p.k === 'point');
  const before = pieces.slice(0, point < 0 ? undefined : point).filter((p) => p.k === 'digit');
  const least = before.some((p) => p.zero) ? before.length - before.findIndex((p) => p.zero) : 0;
  let digits = whole === '0' ? '' : whole;
  digits = digits.padStart(least, '0');
  const after = pieces.slice(point < 0 ? pieces.length : point).filter((p) => p.k === 'digit');
  const keep = after.findLastIndex((p) => p.zero) + 1;
  let decimals = rest.replace(/0+$/, '');
  decimals = decimals.padEnd(keep, '0');

  let out = '';
  let place = before.length;
  let used = 0;
  let isAfter = false;
  const digit = (index: number): void => {
    out += digits[index];
    const left = digits.length - index - 1;
    if (thousands && left > 0 && left % 3 === 0) out += ',';
  };
  for (const piece of pieces) {
    if (piece.k === 'text') out += piece.text;
    else if (piece.k === 'point') {
      isAfter = true;
      if (decimals) out += '.';
    } else if (isAfter) out += decimals[used++] ?? '';
    else {
      if (place === before.length) for (let i = 0; i < digits.length - place; i++) digit(i);
      const index = digits.length - place;
      if (index >= 0) digit(index);
      place--;
    }
  }
  return sign + out;
}

// ---- reading numbers

const LIMITS: Record<string, [bigint, bigint]> = {
  'System.SByte': [-128n, 127n], 'System.Byte': [0n, 255n], 'System.Int16': [-32768n, 32767n], 'System.UInt16': [0n, 65535n], 'System.Int32': [-(1n << 31n), (1n << 31n) - 1n],
  'System.UInt32': [0n, (1n << 32n) - 1n], 'System.Int64': [-(1n << 63n), (1n << 63n) - 1n], 'System.UInt64': [0n, (1n << 64n) - 1n],
};

export const fitsIn = (value: bigint, type: string): boolean => value >= LIMITS[type][0] && value <= LIMITS[type][1];

/** Reads a whole number: 'format' when it is none, 'range' when the type cannot hold it. */
export function readWhole(text: string, type: string): number | bigint | 'format' | 'range' {
  const match = /^[\t-\r ]*([+-]?\d+)[\t-\r \0]*$/.exec(text);
  if (!match) return 'format';
  const value = BigInt(match[1].replace('+', ''));
  if (!fitsIn(value, type)) return 'range';
  return type.endsWith('64') ? value : Number(value);
}

/** Reads a real number in the form 1,234.5 or, for a Double, 1.5E3. */
export function readReal(text: string, type: string): { sign: string; whole: string; places: string; power: number } | 'format' {
  const match = /^[\t-\r ]*([+-]?)[\t-\r ]*(\d[\d,]*|(?=\.\d))(?:\.(\d*))?(?:[eE]([+-]?\d+))?([+-]?)[\t-\r \0]*$/.exec(text);
  if (!match) return 'format';
  const [, sign, whole, places = '', power, behind] = match;
  if (power !== undefined && type === 'System.Decimal') return 'format';
  if (behind && (sign || type !== 'System.Decimal')) return 'format';
  return { sign: sign || behind, whole: whole.replaceAll(',', '') || '0', places, power: Number(power ?? 0) };
}

// ---- dates

export const TICKS_PER_DAY = 864_000_000_000n;
/** The ticks of 1 January 1900. */
const T1900 = 599_266_080_000_000_000n;

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** Behind the second, in units of 100 nanoseconds. */
  ticks: number;
  /** Sunday is 0. */
  weekDay: number;
}

const floorDiv = (a: bigint, b: bigint): bigint => (a >= 0n ? a / b : -((-a + b - 1n) / b));

export function dateParts(ticks: bigint): DateParts {
  const day = Number(floorDiv(ticks - T1900, TICKS_PER_DAY));
  const rest = Number(ticks - T1900 - BigInt(day) * TICKS_PER_DAY);
  const seconds = Math.floor(rest / 1e7);
  return { ...ymd(day), hour: Math.floor(seconds / 3600), minute: Math.floor(seconds / 60) % 60, second: seconds % 60, ticks: rest % 1e7, weekDay: (((day + 1) % 7) + 7) % 7 };
}

/** The ticks of a day, or nothing when it does not exist. */
export function ticksOf(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, millisecond = 0): bigint | undefined {
  if (year < 1 || year > 9999 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || millisecond < 0 || millisecond > 999) return undefined;
  const number = dayNumber(year, month, day);
  if (number === undefined) return undefined;
  return T1900 + BigInt(number) * TICKS_PER_DAY + BigInt(((hour * 60 + minute) * 60 + second) * 1000 + millisecond) * 10_000n;
}

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const PATTERNS: Record<Culture, Record<string, string>> = {
  'en-US': { d: 'M/d/yyyy', D: 'dddd, MMMM d, yyyy', t: 'h:mm tt', T: 'h:mm:ss tt', M: 'MMMM d', Y: 'MMMM yyyy' },
  '': { d: 'MM/dd/yyyy', D: 'dddd, dd MMMM yyyy', t: 'HH:mm', T: 'HH:mm:ss', M: 'MMMM dd', Y: 'yyyy MMMM' },
};

/** The kind is that of a DateTime: 0 for unspecified, 1 for UTC, 2 for local and 3 when no source says which one. */
export function formatDate(ticks: bigint, kind: number, format: string | null, culture: Culture = 'en-US'): string {
  const p = PATTERNS[culture];
  let pattern = format || 'G';
  if (pattern.length === 1) {
    const fixedPatterns: Record<string, string> = {
      d: p.d, D: p.D, t: p.t, T: p.T, f: `${p.D} ${p.t}`, F: `${p.D} ${p.T}`, g: `${p.d} ${p.t}`, G: `${p.d} ${p.T}`, m: p.M, M: p.M, y: p.Y, Y: p.Y,
      s: "yyyy'-'MM'-'dd'T'HH':'mm':'ss", u: "yyyy'-'MM'-'dd HH':'mm':'ss'Z'", r: "ddd, dd MMM yyyy HH':'mm':'ss 'GMT'", R: "ddd, dd MMM yyyy HH':'mm':'ss 'GMT'",
      o: "yyyy'-'MM'-'dd'T'HH':'mm':'ss.fffffffK", O: "yyyy'-'MM'-'dd'T'HH':'mm':'ss.fffffffK",
    };
    if (pattern === 'U') return unsupported('the format U');
    pattern = fixedPatterns[pattern] ?? '';
    if (!pattern) throw new BadFormat('Input string was not in a correct format.');
  }
  if (pattern.length === 2 && pattern[0] === '%') pattern = pattern[1];
  const parts = dateParts(ticks);
  let out = '';
  for (let i = 0; i < pattern.length; ) {
    const c = pattern[i];
    if (c === "'" || c === '"') {
      const end = pattern.indexOf(c, i + 1);
      if (end < 0) throw new BadFormat('Input string was not in a correct format.');
      out += pattern.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    if (c === '\\') {
      out += pattern[i + 1] ?? '';
      i += 2;
      continue;
    }
    let n = 1;
    while (pattern[i + n] === c) n++;
    i += n;
    switch (c) {
      case 'd':
        out += n === 1 ? parts.day : n === 2 ? two(parts.day) : n === 3 ? WEEK[parts.weekDay].slice(0, 3) : WEEK[parts.weekDay];
        break;
      case 'M':
        out += n === 1 ? parts.month : n === 2 ? two(parts.month) : n === 3 ? MONTH_NAMES[parts.month - 1].slice(0, 3) : MONTH_NAMES[parts.month - 1];
        break;
      case 'y':
        out += n <= 2 ? String(parts.year % 100).padStart(n, '0') : String(parts.year).padStart(n, '0');
        break;
      case 'h':
        out += String(parts.hour % 12 || 12).padStart(Math.min(n, 2), '0');
        break;
      case 'H':
        out += String(parts.hour).padStart(Math.min(n, 2), '0');
        break;
      case 'm':
        out += String(parts.minute).padStart(Math.min(n, 2), '0');
        break;
      case 's':
        out += String(parts.second).padStart(Math.min(n, 2), '0');
        break;
      case 'f':
      case 'F': {
        if (n > 7) throw new BadFormat('Input string was not in a correct format.');
        const digits = String(parts.ticks).padStart(7, '0').slice(0, n);
        const short = c === 'F' ? digits.replace(/0+$/, '') : digits;
        // Without digits, the point in front of them goes too.
        if (!short && out.endsWith('.')) out = out.slice(0, -1);
        out += short;
        break;
      }
      case 't':
        out += (parts.hour < 12 ? 'AM' : 'PM').slice(0, n);
        break;
      case 'K':
        if (kind === 3) unsupported('the kind of time of an utcdatetime that DateTimeUtil made');
        out += (kind === 1 ? 'Z' : kind === 2 ? '+00:00' : '').repeat(n);
        break;
      case 'z':
        unsupported('the format z for a time');
        break;
      case 'g':
        unsupported('the format g inside of a longer one');
        break;
      default:
        out += c.repeat(n);
    }
  }
  return out;
}

/** Reads the forms that the playground knows for sure: 2020-01-02, 2020-01-02T03:04:05, 1/2/2020 and 1/2/2020 3:04 PM. */
export function readDate(text: string): { t: bigint; k: number } | undefined {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?)?$/.exec(t);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?(?: ?([AaPp])[Mm])?)?$/.exec(t);
  const m = iso ?? us;
  if (!m) {
    if (!/\d/.test(t)) return undefined;
    return unsupported(`reading the date "${t}". Write it as 2020-01-31 or 1/31/2020`);
  }
  const [year, month, day] = (iso ? [m[1], m[2], m[3]] : [m[3], m[1], m[2]]).map(Number);
  let hour = Number(m[4] ?? 0);
  if (us?.[8]) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (us[8].toLowerCase() === 'p' ? 12 : 0);
  }
  const ticks = ticksOf(year, month, day, hour, Number(m[5] ?? 0), Number(m[6] ?? 0));
  return ticks === undefined ? undefined : { t: ticks + BigInt((m[7] ?? '').padEnd(7, '0') || 0), k: 0 };
}

/** Reads a date in exactly this form. */
export function readDateExact(text: string, format: string, culture: Culture): { t: bigint; k: number } | undefined {
  let pattern = format;
  if (pattern.length === 1) {
    const known: Record<string, string> = { d: PATTERNS[culture].d, s: 'yyyy-MM-ddTHH:mm:ss' };
    pattern = known[pattern] ?? unsupported(`reading a date with the format ${format}`);
  }
  const values: Record<string, number> = {};
  let at = 0;
  let isPm: boolean | undefined;
  const digits = (least: number, most: number): number | undefined => {
    const match = new RegExp(`^\\d{${least},${most}}`).exec(text.slice(at));
    if (!match) return undefined;
    at += match[0].length;
    return Number(match[0]);
  };
  for (let i = 0; i < pattern.length; ) {
    const c = pattern[i];
    let n = 1;
    while (pattern[i + n] === c) n++;
    if (c === "'" || c === '"' || c === '\\') {
      const end = c === '\\' ? i + 1 : pattern.indexOf(c, i + 1);
      const literal = c === '\\' ? (pattern[i + 1] ?? '') : pattern.slice(i + 1, end);
      if (!text.startsWith(literal, at)) return undefined;
      at += literal.length;
      i = end + 1;
      continue;
    }
    i += n;
    if ('dMyHhmsf'.includes(c)) {
      if ((c === 'd' || c === 'M') && n > 2) {
        const names = c === 'd' ? WEEK : MONTH_NAMES;
        const index = names.findIndex((name) => text.slice(at).toLowerCase().startsWith((n === 3 ? name.slice(0, 3) : name).toLowerCase()));
        if (index < 0) return undefined;
        at += n === 3 ? 3 : names[index].length;
        values[c === 'd' ? 'w' : 'M'] = c === 'd' ? index : index + 1;
        continue;
      }
      if (c === 'y' && n !== 4) return unsupported(`reading a year with ${n} digits`);
      const value = c === 'y' ? digits(4, 4) : c === 'f' ? digits(n, n) : digits(n === 1 ? 1 : 2, 2);
      if (value === undefined) return undefined;
      if (c in values && values[c] !== value) return undefined;
      values[c] = c === 'f' ? value * 10 ** (7 - n) : value;
    } else if (c === 't') {
      const word = text.slice(at, at + Math.min(n, 2)).toUpperCase();
      if (!'AM PM'.includes(word) || !word) return undefined;
      isPm = word[0] === 'P';
      at += Math.min(n, 2);
    } else if ('FKzg%'.includes(c)) return unsupported(`reading a date with ${c} in its format`);
    else {
      if (!text.startsWith(c.repeat(n), at)) return undefined;
      at += n;
    }
  }
  if (at !== text.length) return undefined;
  if (values.y === undefined || values.M === undefined || values.d === undefined) return unsupported('reading a date without a year, month or day');
  let hour = values.H ?? values.h ?? 0;
  if (values.h !== undefined) {
    if (values.h < 1 || values.h > 12) return undefined;
    if (isPm !== undefined) hour = (hour % 12) + (isPm ? 12 : 0);
  }
  const ticks = ticksOf(values.y, values.M, values.d, hour, values.m ?? 0, values.s ?? 0);
  if (ticks === undefined || (values.w !== undefined && dateParts(ticks).weekDay !== values.w)) return undefined;
  return { t: ticks + BigInt(values.f ?? 0), k: 0 };
}

/** The text of a TimeSpan: [-][d.]hh:mm:ss[.fffffff] */
export function formatSpan(ticks: bigint, format: string | null = null): string {
  const t = ticks < 0n ? -ticks : ticks;
  const days = t / TICKS_PER_DAY;
  const { hour, minute, second, ticks: rest } = dateParts(T1900 + (t % TICKS_PER_DAY));
  if (!format || 'ctT'.includes(format)) return `${ticks < 0n ? '-' : ''}${days ? `${days}.` : ''}${two(hour)}:${two(minute)}:${two(second)}${rest ? `.${String(rest).padStart(7, '0')}` : ''}`;
  if (format.length === 1) return unsupported(`the format ${format} for a TimeSpan`);
  let out = '';
  for (let i = 0; i < format.length; ) {
    const c = format[i];
    if (c === '\\') {
      out += format[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const end = format.indexOf(c, i + 1);
      if (end < 0) throw new BadFormat('Input string was not in a correct format.');
      out += format.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    let n = 1;
    while (format[i + n] === c) n++;
    i += n;
    if (c === '%' && n === 1) continue;
    const value: Record<string, bigint | number> = { d: days, h: hour, m: minute, s: second };
    if (c in value && n <= (c === 'd' ? 8 : 2)) out += String(value[c]).padStart(n, '0');
    else if (c === 'f' && n <= 7) out += String(rest).padStart(7, '0').slice(0, n);
    else throw new BadFormat('Input string was not in a correct format.');
  }
  return out;
}

export function readSpan(text: string): bigint | undefined {
  const m = /^\s*(-?)(?:(\d+)|(?:(\d+)\.)?(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,7}))?)?)\s*$/.exec(text);
  if (!m) return undefined;
  const [, sign, onlyDays, days = '0', hours = '0', minutes = '0', seconds = '0', part = ''] = m;
  if (Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return unsupported(`reading the time span "${text.trim()}"`);
  const total = onlyDays ? BigInt(onlyDays) * TICKS_PER_DAY : BigInt(days) * TICKS_PER_DAY + BigInt((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 10_000_000n + BigInt(part.padEnd(7, '0'));
  return sign ? -total : total;
}
