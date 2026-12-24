// The scalar functions of T-SQL. Each one works out the type of its result once, and then runs for each row.

import type { Dec } from '../decimal.ts';
import {
  BIGINT, commonType, convert, DATE, DATETIME, decimalText, FIRST_DAY_1900, FLOAT, INT, isNumber, isText, isTime, isWhole, MAX, notYet, nvarchar, parseTime, rescale, SQL_MONTHS, SqlError,
  textOf, TICKS_DAY, toDec, toNumber, toParts, toTicks, varchar, type SqlType, type V,
} from './values.ts';

/** What a function can ask about the run. */
export interface Surroundings {
  /** Milliseconds since 1970. All rows of a statement see the same time. */
  now(): number;
  random(seed?: number): number;
  company: string;
  user: string;
  error?: SqlError & { line?: number };
  tran: number;
  isDoomed: boolean;
  identity: bigint | null;
  /** The number of a table, view or procedure. */
  objectId(name: string, kind?: string): number | null;
}

interface Made {
  type: SqlType;
  run(v: V[], s: Surroundings): V;
}
export interface SqlFunction {
  min: number;
  max: number;
  help: string;
  /** Does it get NULL? Most functions give NULL then. */
  takesNull?: boolean;
  make(t: SqlType[], at: number): Made;
}

const text = (v: V, t: SqlType): string => textOf(v, t);
const int = (v: V, t: SqlType): number => Number(convert(v, t, INT));
const real = (v: V, t: SqlType): number => convert(v, t, FLOAT) as number;
const wide = (...t: SqlType[]): boolean => t.some((x) => x.k === 'nvarchar' || x.k === 'nchar');
const sized = (t: SqlType, n: number): SqlType => ({ k: wide(t) ? 'nvarchar' : 'varchar', n: Math.max(1, Math.min(n, MAX)) });
const lengthOf = (t: SqlType): number => (isText(t) ? t.n : 30);

const strict = (min: number, max: number, help: string, make: SqlFunction['make']): SqlFunction => ({ min, max, help, make });
const loose = (min: number, max: number, help: string, make: SqlFunction['make']): SqlFunction => ({ min, max, help, make, takesNull: true });

/** A function that turns one text into another one of the same length. */
const textToText = (help: string, change: (s: string) => string): SqlFunction =>
  strict(1, 1, help, ([t]) => ({ type: sized(t, lengthOf(t)), run: ([v]) => change(text(v, t)) }));
const floatFunction = (help: string, run: (n: number) => number): SqlFunction =>
  strict(1, 1, help, ([t]) => ({
    type: FLOAT,
    run: ([v]) => {
      const result = run(real(v, t));
      if (!Number.isFinite(result)) throw new SqlError(3623, 'An invalid floating point operation occurred.');
      return result;
    },
  }));

// ---- parts of a date

const PARTS: Record<string, string> = {
  year: 'year', yy: 'year', yyyy: 'year', quarter: 'quarter', qq: 'quarter', q: 'quarter', month: 'month', mm: 'month', m: 'month', dayofyear: 'dayofyear', dy: 'dayofyear', y: 'dayofyear',
  day: 'day', dd: 'day', d: 'day', week: 'week', wk: 'week', ww: 'week', weekday: 'weekday', dw: 'weekday', w: 'weekday', hour: 'hour', hh: 'hour', minute: 'minute', mi: 'minute', n: 'minute',
  second: 'second', ss: 'second', s: 'second', millisecond: 'millisecond', ms: 'millisecond', microsecond: 'microsecond', mcs: 'microsecond', nanosecond: 'nanosecond', ns: 'nanosecond',
  iso_week: 'iso_week', isowk: 'iso_week', isoww: 'iso_week',
};
const LENGTHS: Record<string, bigint> = {
  week: 7n * TICKS_DAY, day: TICKS_DAY, dayofyear: TICKS_DAY, weekday: TICKS_DAY, hour: 36_000_000_000n, minute: 600_000_000n, second: 10_000_000n, millisecond: 10_000n, microsecond: 10n,
};
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function partOf(v: V, name: string): string {
  return PARTS[String(v).toLowerCase()] ?? wrongPart(String(v), name);
}
function wrongPart(part: string, name: string): never {
  throw new SqlError(155, `'${part}' is not a recognized ${name} option.`);
}

/** A text counts as datetime here. */
const dated = (t: SqlType): SqlType => (isTime(t) ? t : DATETIME);
/** A text keeps all seven digits of its seconds. */
const ticksOf = (v: V, t: SqlType): bigint => convert(v, t, isText(t) ? { k: 'datetime2', p: 7 } : dated(t)) as bigint;
/** The day 0 of the calendar was a Monday. */
const weekdayOf = (ticks: bigint): number => (Number(ticks / TICKS_DAY) + 1) % 7;
const dayOfYear = (ticks: bigint): number => Number(ticks / TICKS_DAY - toTicks(toParts(ticks).year, 1, 1)! / TICKS_DAY) + 1;

function datePart(part: string, ticks: bigint): number {
  const p = toParts(ticks);
  switch (part) {
    case 'year':
      return p.year;
    case 'quarter':
      return Math.ceil(p.month / 3);
    case 'month':
      return p.month;
    case 'day':
      return p.day;
    case 'dayofyear':
      return dayOfYear(ticks);
    case 'week':
      // Week 1 has the first of January, and a week starts on Sunday.
      return Math.floor((dayOfYear(ticks) - 1 + weekdayOf(toTicks(p.year, 1, 1)!)) / 7) + 1;
    case 'weekday':
      return weekdayOf(ticks) + 1;
    case 'iso_week': {
      const thursday = ticks + BigInt(3 - ((weekdayOf(ticks) + 6) % 7)) * TICKS_DAY;
      return Math.floor((dayOfYear(thursday) - 1) / 7) + 1;
    }
    case 'hour':
      return p.hour;
    case 'minute':
      return p.minute;
    case 'second':
      return p.second;
    case 'millisecond':
      return Math.floor(p.ticks / 10_000);
    case 'microsecond':
      return Math.floor(p.ticks / 10);
    default:
      return p.ticks * 100;
  }
}

function dateAdd(part: string, n: number, ticks: bigint): bigint {
  const months = part === 'year' ? 12 : part === 'quarter' ? 3 : part === 'month' ? 1 : 0;
  if (months) {
    const p = toParts(ticks);
    const all = p.year * 12 + p.month - 1 + n * months;
    const [year, month] = [Math.floor(all / 12), (((all % 12) + 12) % 12) + 1];
    const last = new Date(Date.UTC(2000, month, 0)).getUTCDate();
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const day = Math.min(p.day, month === 2 ? (isLeap ? 29 : 28) : last);
    const start = toTicks(year, month, day);
    if (start === undefined) throw overflow();
    return start + (ticks % TICKS_DAY);
  }
  if (part === 'nanosecond') return ticks + BigInt(Math.round(n / 100));
  return ticks + BigInt(n) * (LENGTHS[part] ?? wrongPart(part, 'dateadd'));
}
const overflow = (): SqlError => new SqlError(517, "Adding a value to a 'datetime' column caused an overflow.");

/** Counts the borders between two dates, not the full parts. */
function dateDiff(part: string, from: bigint, to: bigint): bigint {
  const [a, b] = [toParts(from), toParts(to)];
  const months = (b.year - a.year) * 12 + b.month - a.month;
  if (part === 'year') return BigInt(b.year - a.year);
  if (part === 'quarter') return BigInt((b.year - a.year) * 4 + Math.ceil(b.month / 3) - Math.ceil(a.month / 3));
  if (part === 'month') return BigInt(months);
  // For weeks, the border is always the Sunday.
  if (part === 'week') return (to / TICKS_DAY + 1n) / 7n - (from / TICKS_DAY + 1n) / 7n;
  if (part === 'nanosecond') return (to - from) * 100n;
  const length = LENGTHS[part] ?? wrongPart(part, 'datediff');
  return to / length - from / length;
}

const diff = (type: SqlType): SqlFunction =>
  strict(3, 3, 'Counts the borders between two dates: DATEDIFF(day, start, end).', (t) => ({
    type,
    run: ([part, a, b]) => {
      const result = dateDiff(partOf(part, 'datediff'), ticksOf(a, t[1]), ticksOf(b, t[2]));
      if (type.k === 'bigint') return result;
      if (result > 2147483647n || result < -2147483648n) {
        throw new SqlError(535, 'The datediff function resulted in an overflow. The number of dateparts separating two date/time instances is too large. Try to use datediff with a less precise datepart.');
      }
      return Number(result);
    },
  }));

const madeOf = (type: SqlType, names: string[], unit: (v: number[]) => bigint | undefined): SqlFunction =>
  strict(names.length, names.length, `Makes a ${type.k} out of its parts: ${names.join(', ')}.`, (t) => ({
    type,
    run: (v) => {
      const ticks = unit(v.map((x, i) => int(x, t[i])));
      if (ticks === undefined) throw new SqlError(289, `Cannot construct data type ${type.k}, some of the arguments have values which are not valid.`);
      return convert(ticks, { k: 'datetime2', p: 7 }, type);
    },
  }));

// ---- FORMAT

function formatDate(ticks: bigint, pattern: string): string {
  const p = toParts(ticks);
  const standard: Record<string, string> = {
    d: 'M/d/yyyy', D: 'dddd, MMMM d, yyyy', t: 'h:mm tt', T: 'h:mm:ss tt', g: 'M/d/yyyy h:mm tt', G: 'M/d/yyyy h:mm:ss tt', f: 'dddd, MMMM d, yyyy h:mm tt', F: 'dddd, MMMM d, yyyy h:mm:ss tt',
    M: 'MMMM d', m: 'MMMM d', Y: 'MMMM yyyy', y: 'MMMM yyyy', s: "yyyy-MM-dd'T'HH:mm:ss",
  };
  if (pattern.length === 1 && !standard[pattern]) notYet(`FORMAT with the pattern ${pattern}`);
  const weekday = WEEKDAYS[weekdayOf(ticks)];
  const pad = (n: number, length: number): string => String(n).padStart(length, '0');
  return (standard[pattern] ?? pattern).replace(/'([^']*)'|\\(.)|y+|M+|d+|H+|h+|m+|s+|f+|t+/g, (part: string, quoted?: string, escaped?: string) => {
    if (quoted !== undefined || escaped !== undefined) return quoted ?? escaped!;
    const n = part.length;
    switch (part[0]) {
      case 'y':
        return n <= 2 ? pad(p.year % 100, n) : pad(p.year, n);
      case 'M':
        return n === 4 ? SQL_MONTHS[p.month - 1] : n === 3 ? SQL_MONTHS[p.month - 1].slice(0, 3) : pad(p.month, n);
      case 'd':
        return n === 4 ? weekday : n === 3 ? weekday.slice(0, 3) : pad(p.day, n);
      case 'H':
        return pad(p.hour, n);
      case 'h':
        return pad(p.hour % 12 || 12, n);
      case 'm':
        return pad(p.minute, n);
      case 's':
        return pad(p.second, n);
      case 'f':
        return pad(p.ticks, 7).slice(0, n);
      default:
        return (p.hour < 12 ? 'AM' : 'PM').slice(0, n);
    }
  });
}

const thousands = (whole: string): string => whole.replace(/\B(?=(\d{3})+$)/g, ',');

function formatNumber(value: Dec, pattern: string): string {
  const fixed = (d: Dec, places: number): [string, string, string] => {
    const s = decimalText(rescale(d, Math.min(places, 30)));
    const isMinus = s.startsWith('-') && /[1-9]/.test(s);
    const [whole, part = ''] = s.replace('-', '').split('.');
    return [isMinus ? '-' : '', whole, part];
  };
  const standard = /^([A-Za-z])(\d*)$/.exec(pattern);
  if (standard) {
    const places = standard[2] === '' ? 2 : Number(standard[2]);
    const kind = standard[1].toUpperCase();
    const [sign, whole, part] = fixed(kind === 'P' ? { m: value.m * 100n, s: value.s } : value, kind === 'D' ? 0 : places);
    const tail = part ? `.${part}` : '';
    if (kind === 'N') return `${sign}${thousands(whole)}${tail}`;
    if (kind === 'F') return `${sign}${whole}${tail}`;
    if (kind === 'C') return sign ? `-$${thousands(whole)}${tail}` : `$${thousands(whole)}${tail}`;
    if (kind === 'P') return `${sign}${thousands(whole)}${tail}%`;
    if (kind === 'D' && value.s === 0) return `${sign}${whole.padStart(Number(standard[2] || 1), '0')}`;
    return notYet(`FORMAT with the pattern ${pattern}`);
  }
  const match = /^([^#0.,;%]*)([#0,]*)(?:\.([#0]*))?(%?)([^#0.,;%]*)$/.exec(pattern);
  if (!match || !(match[2] || match[3])) return notYet(`FORMAT with the pattern ${pattern}`);
  const [, before, whole, part = '', percent, after] = match;
  const [sign, digits, rest] = fixed(percent ? { m: value.m * 100n, s: value.s } : value, part.length);
  const least = [...whole.replace(/,/g, '')].reverse().lastIndexOf('0') + 1;
  let left = digits.replace(/^0+/, '').padStart(least, '0');
  if (whole.includes(',')) left = thousands(left);
  const kept = rest.replace(/0+$/, '').padEnd(part.lastIndexOf('0') + 1, '0');
  return `${sign}${before}${left}${kept ? `.${kept}` : ''}${percent}${after}`;
}

// ---- LIKE

/** A pattern of LIKE and PATINDEX as an expression that JavaScript can test. */
export function likePattern(pattern: string, escape?: string): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (escape !== undefined && c === escape && i + 1 < pattern.length) source += quote(pattern[++i]);
    else if (c === '%') source += source.endsWith('[^]*') ? '' : '[^]*';
    else if (c === '_') source += '[^]';
    else if (c === '[') {
      const end = pattern.indexOf(']', i + 2);
      if (end < 0) source += quote(c);
      else {
        const isNot = pattern[i + 1] === '^';
        source += `[${isNot ? '^' : ''}${pattern.slice(i + (isNot ? 2 : 1), end).replace(/[\\\]^[]/g, '\\$&')}]`;
        i = end;
      }
    } else source += quote(c);
  }
  return new RegExp(`^${source}$`, 'iu');
}
const quote = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const isNumeric = (s: string): boolean => /^\s*[+-]?\s*\$?(\d[\d,]*\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(s);

/** The same kind of number as the value, for ABS and others. */
const sameNumber = (t: SqlType): SqlType => (isText(t) || t.k === 'null' ? FLOAT : t.k === 'decimal' ? { k: 'decimal', p: 38, s: t.s } : t.k === 'bit' || t.k === 'tinyint' || t.k === 'smallint' ? INT : t);

function numeric(help: string, exact: (d: Dec) => Dec, inexact: (n: number) => number, isWholeResult = false): SqlFunction {
  return strict(1, 1, help, ([t], at) => {
    if (isTime(t)) throw new SqlError(8116, `Argument data type ${t.k} is invalid for argument 1 of this function.`, at);
    const type = isWholeResult && t.k === 'decimal' ? ({ k: 'decimal', p: 38, s: 0 } as SqlType) : sameNumber(t);
    return { type, run: ([v]) => (type.k === 'float' || type.k === 'real' ? inexact(real(v, t)) : convert(exact(toDec(v, t)), { k: 'decimal', p: 38, s: 0 }, type)) };
  });
}
const wholePart = (d: Dec, up: boolean): Dec => {
  const by = 10n ** BigInt(d.s);
  const cut = d.m / by;
  const isExact = cut * by === d.m;
  return { m: isExact ? cut : up ? (d.m > 0n ? cut + 1n : cut) : d.m < 0n ? cut - 1n : cut, s: 0 };
};

const fact = (type: SqlType, help: string, read: (s: Surroundings) => V): SqlFunction => loose(0, 0, help, () => ({ type, run: (_, s) => read(s) }));
const nowTicks = (s: Surroundings): bigint => toTicks(1970, 1, 1)! + BigInt(Math.floor(s.now())) * 10_000n;

export const FUNCTIONS: Record<string, SqlFunction> = {
  // texts
  LEN: strict(1, 1, 'Counts the characters without blanks at the end.', ([t]) => ({ type: isText(t) && t.n === MAX ? BIGINT : INT, run: ([v]) => (isText(t) && t.n === MAX ? BigInt(text(v, t).trimEnd().length) : text(v, t).trimEnd().length) })),
  DATALENGTH: strict(1, 1, 'Counts the bytes of a value.', ([t], at) => ({ type: INT, run: ([v]) => (isText(t) ? text(v, t).length * (wide(t) ? 2 : 1) : ({ bit: 1, tinyint: 1, smallint: 2, int: 4, bigint: 8, float: 8, real: 4, datetime: 8, money: 8, date: 3, uniqueidentifier: 16 } as Record<string, number>)[t.k] ?? notYet(`DATALENGTH of ${t.k}`, at)) })),
  UPPER: textToText('Changes all letters to capital letters.', (s) => s.toUpperCase()),
  LOWER: textToText('Changes all letters to small letters.', (s) => s.toLowerCase()),
  REVERSE: textToText('Turns a text around.', (s) => [...s].reverse().join('')),
  LTRIM: strict(1, 2, 'Removes blanks, or other characters, at the start.', trimmer(true, false)),
  RTRIM: strict(1, 2, 'Removes blanks, or other characters, at the end.', trimmer(false, true)),
  TRIM: strict(1, 2, 'Removes blanks, or other characters, at both ends.', trimmer(true, true)),
  LEFT: strict(2, 2, 'Gives the first characters.', ([t, n]) => ({ type: sized(t, lengthOf(t)), run: ([v, count]) => text(v, t).slice(0, notNegative(int(count, n), 'left')) })),
  RIGHT: strict(2, 2, 'Gives the last characters.', ([t, n]) => ({
    type: sized(t, lengthOf(t)),
    run: ([v, count]) => {
      const s = text(v, t);
      return s.slice(Math.max(0, s.length - notNegative(int(count, n), 'right')));
    },
  })),
  SUBSTRING: strict(3, 3, 'Gives a part of a text: SUBSTRING(text, start, length). It starts to count at 1.', ([t, a, b]) => ({
    type: sized(t, lengthOf(t)),
    run: ([v, start, length]) => {
      const from = int(start, a);
      return text(v, t).slice(Math.max(0, from - 1), Math.max(0, from - 1 + notNegative(int(length, b), 'substring')));
    },
  })),
  CHARINDEX: strict(2, 3, 'Finds a text in another one: CHARINDEX(find, text, start). Gives 0 when it is not there.', ([a, b, c]) => ({
    type: INT,
    run: ([find, v, start]) => {
      const what = text(find, a).toLowerCase();
      return what === '' ? 0 : text(v, b).toLowerCase().indexOf(what, start === undefined ? 0 : Math.max(0, int(start, c) - 1)) + 1;
    },
  })),
  PATINDEX: strict(2, 2, 'Finds a pattern of LIKE in a text.', ([a, b]) => ({
    type: INT,
    run: ([pattern, v]) => {
      const p = text(pattern, a);
      const s = text(v, b);
      const isOpen = p.startsWith('%');
      const test = likePattern(isOpen ? p.slice(1) : p);
      if (!isOpen) return test.test(s) ? 1 : 0;
      for (let i = 0; i <= s.length; i++) if (test.test(s.slice(i))) return i + 1;
      return 0;
    },
  })),
  REPLACE: strict(3, 3, 'Puts another text in the place of each find.', ([t, a, b]) => ({
    type: sized(t, wide(t) ? 4000 : 8000),
    run: ([v, find, by]) => {
      const what = text(find, a);
      return what === '' ? text(v, t) : text(v, t).replace(new RegExp(quoteAll(what), 'giu'), () => text(by, b));
    },
  })),
  REPLICATE: strict(2, 2, 'Repeats a text.', ([t, n]) => ({
    type: sized(t, 8000),
    run: ([v, count]) => {
      const times = int(count, n);
      return times < 0 ? null : text(v, t).repeat(Math.min(times, 8000)).slice(0, 8000);
    },
  })),
  SPACE: strict(1, 1, 'Gives a number of blanks.', ([n]) => ({ type: varchar(8000), run: ([count]) => (int(count, n) < 0 ? null : ' '.repeat(Math.min(8000, int(count, n)))) })),
  STUFF: {
    ...loose(4, 4, 'Removes a part of a text and puts another one there: STUFF(text, start, length, new).', ([t, a, b, c]) => ({
      type: sized(t, 8000),
      run: ([v, start, length, by]) => {
        if (v === null || start === null || length === null) return null;
        const s = text(v, t);
        const from = int(start, a);
        const count = int(length, b);
        if (from <= 0 || from > s.length || count < 0) return null;
        return s.slice(0, from - 1) + (by === null ? '' : text(by, c)) + s.slice(from - 1 + count);
      },
    })),
  },
  CONCAT: loose(2, 254, 'Joins values to one text. NULL counts as an empty text.', (t) => ({ type: { k: wide(...t) ? 'nvarchar' : 'varchar', n: Math.min(8000, t.reduce((n, x) => n + lengthOf(x), 0)) }, run: (v) => v.map((x, i) => (x === null ? '' : text(x, t[i]))).join('') })),
  CONCAT_WS: loose(3, 254, 'Joins values with a separator between them. It leaves out NULL.', (t) => ({
    type: { k: wide(...t) ? 'nvarchar' : 'varchar', n: 8000 },
    run: ([separator, ...v]) => v.flatMap((x, i) => (x === null ? [] : [text(x, t[i + 1])])).join(separator === null ? '' : text(separator, t[0])),
  })),
  STR: strict(1, 3, 'Turns a number into text of a fixed length: STR(number, length, decimals).', ([t, a, b]) => ({
    type: varchar(8000),
    run: ([v, length, places]) => {
      const n = length === undefined ? 10 : int(length, a);
      const [whole, part = ''] = decimalText(rescale(toDec(convert(v, t, FLOAT), FLOAT), Math.max(0, Math.min(16, places === undefined ? 0 : int(places, b))))).split('.');
      if (whole.length > n) return '*'.repeat(n);
      const room = n - whole.length - 1;
      if (!part || room <= 0) return decimalText(rescale(toDec(convert(v, t, FLOAT), FLOAT), 0)).padStart(n);
      return decimalText(rescale(toDec(convert(v, t, FLOAT), FLOAT), Math.min(part.length, room))).padStart(n);
    },
  })),
  ASCII: strict(1, 1, 'Gives the number of the first character.', ([t]) => ({ type: INT, run: ([v]) => (text(v, t) === '' ? null : text(v, t).charCodeAt(0)) })),
  UNICODE: strict(1, 1, 'Gives the Unicode number of the first character.', ([t]) => ({ type: INT, run: ([v]) => text(v, t).charCodeAt(0) || null })),
  CHAR: strict(1, 1, 'Gives the character with a number. CHAR(13) + CHAR(10) starts a new line.', ([t]) => ({ type: { k: 'char', n: 1 }, run: ([v]) => (int(v, t) < 0 || int(v, t) > 255 ? null : String.fromCharCode(int(v, t))) })),
  NCHAR: strict(1, 1, 'Gives the character with a Unicode number.', ([t]) => ({ type: { k: 'nchar', n: 1 }, run: ([v]) => (int(v, t) < 0 || int(v, t) > 65535 ? null : String.fromCharCode(int(v, t))) })),
  QUOTENAME: strict(1, 2, 'Puts brackets around a name.', ([t]) => ({
    type: nvarchar(258),
    run: ([v, by]) => {
      const mark = by === undefined ? '[' : String(by)[0];
      const [open, close] = ({ '[': '[]', ']': '[]', "'": "''", '"': '""', '(': '()', ')': '()' } as Record<string, string>)[mark] ?? notYet(`QUOTENAME with ${mark}`);
      return open + text(v, t).split(close).join(close + close) + close;
    },
  })),
  TRANSLATE: strict(3, 3, 'Changes single characters into others.', ([t, a, b]) => ({
    type: sized(t, lengthOf(t)),
    run: ([v, from, to]) => {
      const [x, y] = [text(from, a), text(to, b)];
      if (x.length !== y.length) throw new SqlError(9828, 'The second and third arguments of the TRANSLATE built-in function must contain an equal number of characters.');
      return [...text(v, t)].map((c) => y[x.toLowerCase().indexOf(c.toLowerCase())] ?? c).join('');
    },
  })),
  FORMAT: strict(2, 3, "Formats a number or a date with a pattern: FORMAT(GETDATE(), 'dd.MM.yyyy').", ([t], at) => {
    if (isText(t)) throw new SqlError(8116, `Argument data type ${t.k} is invalid for argument 1 of format function.`, at);
    return {
      type: nvarchar(4000),
      run: ([v, pattern, culture]) => {
        if (culture !== undefined && !/^en-us$/i.test(String(culture))) notYet(`FORMAT for the culture ${String(culture)}`, at);
        if (isTime(t)) return t.k === 'time' ? notYet('FORMAT of a time', at) : formatDate(v as bigint, String(pattern));
        return formatNumber(toDec(v, t), String(pattern));
      },
    };
  }),

  // numbers
  ABS: numeric('Gives a number without its sign.', ({ m, s }) => ({ m: m < 0n ? -m : m, s }), Math.abs),
  CEILING: numeric('Gives the next whole number above.', (d) => wholePart(d, true), Math.ceil, true),
  FLOOR: numeric('Gives the next whole number below.', (d) => wholePart(d, false), Math.floor, true),
  SIGN: numeric('Gives 1, 0 or -1.', ({ m }) => ({ m: m > 0n ? 1n : m < 0n ? -1n : 0n, s: 0 }), Math.sign),
  ROUND: strict(2, 3, 'Rounds a number: ROUND(price, 2). A third value other than 0 cuts the digits instead.', ([t, n, c]) => {
    const type = isWhole(t) && t.k !== 'bigint' ? INT : isText(t) || t.k === 'null' ? FLOAT : t;
    return {
      type,
      run: ([v, count, mode]) => {
        const places = int(count, n);
        const isCut = mode !== undefined && int(mode, c) !== 0;
        if (type.k === 'float' || type.k === 'real') {
          const d = toDec(real(v, t), FLOAT);
          return toNumber(shorten(d, places, isCut));
        }
        return convert(shorten(toDec(v, t), places, isCut), { k: 'decimal', p: 38, s: 0 }, type);
      },
    };
  }),
  POWER: strict(2, 2, 'Multiplies a number with itself: POWER(2, 10) is 1024.', ([t, n]) => {
    const type = sameNumber(t);
    return {
      type,
      run: ([v, count]) => {
        const result = real(v, t) ** real(count, n);
        if (!Number.isFinite(result)) throw new SqlError(3623, 'An invalid floating point operation occurred.');
        if (type.k === 'decimal' && count !== null && Number.isInteger(real(count, n)) && real(count, n) >= 0) {
          const d = toDec(v, t);
          const times = BigInt(real(count, n));
          return convert({ m: d.m ** times, s: d.s * Number(times) }, type, type);
        }
        return convert(result, FLOAT, type);
      },
    };
  }),
  SQRT: floatFunction('Gives the square root.', Math.sqrt),
  SQUARE: floatFunction('Multiplies a number with itself once.', (n) => n * n),
  EXP: floatFunction('Gives e to the power of a number.', Math.exp),
  LOG10: floatFunction('Gives the logarithm to the base 10.', Math.log10),
  LOG: strict(1, 2, 'Gives the natural logarithm, or the one to another base.', ([t, b]) => ({
    type: FLOAT,
    run: ([v, base]) => {
      const result = Math.log(real(v, t)) / (base === undefined ? 1 : Math.log(real(base, b)));
      if (!Number.isFinite(result)) throw new SqlError(3623, 'An invalid floating point operation occurred.');
      return result;
    },
  })),
  SIN: floatFunction('Gives the sine.', Math.sin),
  COS: floatFunction('Gives the cosine.', Math.cos),
  TAN: floatFunction('Gives the tangent.', Math.tan),
  PI: fact(FLOAT, 'Gives 3.14159265358979.', () => Math.PI),
  RAND: loose(0, 1, 'Gives a number from 0 to 1. The same number for all rows of a statement.', ([t]) => ({ type: FLOAT, run: ([seed], s) => s.random(seed === undefined || seed === null ? undefined : int(seed, t)) })),
  ISNUMERIC: loose(1, 1, 'Gives 1 when a text can become a number.', ([t]) => ({ type: INT, run: ([v]) => (v === null ? 0 : isNumber(t) || (isText(t) && isNumeric(v as string)) ? 1 : 0) })),
  NEWID: fact({ k: 'uniqueidentifier' }, 'Gives a new unique value.', () => crypto.randomUUID().toUpperCase()),

  // dates
  GETDATE: fact(DATETIME, 'Gives the date and time of now. In the playground the server uses UTC.', (s) => convert(nowTicks(s), { k: 'datetime2', p: 7 }, DATETIME)),
  GETUTCDATE: fact(DATETIME, 'Gives the date and time of now in UTC.', (s) => convert(nowTicks(s), { k: 'datetime2', p: 7 }, DATETIME)),
  SYSDATETIME: fact({ k: 'datetime2', p: 7 }, 'Gives the date and time of now with more digits.', nowTicks),
  SYSUTCDATETIME: fact({ k: 'datetime2', p: 7 }, 'Gives the date and time of now in UTC with more digits.', nowTicks),
  DATEADD: strict(3, 3, 'Adds a number of parts to a date: DATEADD(month, 1, GETDATE()).', (t) => {
    const type = dated(t[2]);
    return {
      type,
      run: ([part, n, v]) => {
        const name = partOf(part, 'dateadd');
        if (type.k === 'date' && (LENGTHS[name] ?? TICKS_DAY) < TICKS_DAY) throw new SqlError(9810, `The datepart ${name} is not supported by date function dateadd for data type date.`);
        const result = dateAdd(name, int(n, t[1]), convert(v, t[2], dated(t[2])) as bigint);
        if (result < 0n || result >= 3_652_059n * TICKS_DAY) throw overflow();
        return convert(type.k === 'time' ? ((result % TICKS_DAY) + TICKS_DAY) % TICKS_DAY : result, type, type);
      },
    };
  }),
  DATEDIFF: diff(INT),
  DATEDIFF_BIG: diff(BIGINT),
  DATEPART: strict(2, 2, 'Gives a part of a date as a number: DATEPART(week, GETDATE()).', (t) => ({ type: INT, run: ([part, v]) => datePart(partOf(part, 'datepart'), ticksOf(v, t[1])) })),
  DATENAME: strict(2, 2, 'Gives a part of a date as text: DATENAME(month, GETDATE()).', (t) => ({
    type: nvarchar(30),
    run: ([part, v]) => {
      const name = partOf(part, 'datename');
      const n = datePart(name, ticksOf(v, t[1]));
      return name === 'month' ? SQL_MONTHS[n - 1] : name === 'weekday' ? WEEKDAYS[n - 1] : String(n);
    },
  })),
  DATETRUNC: strict(2, 2, 'Gives the start of the month, the year or another part: DATETRUNC(month, GETDATE()).', (t) => ({
    type: dated(t[1]),
    run: ([part, v]) => {
      const name = partOf(part, 'datetrunc');
      const ticks = ticksOf(v, t[1]);
      const p = toParts(ticks);
      if (name === 'year') return toTicks(p.year, 1, 1)!;
      if (name === 'quarter') return toTicks(p.year, Math.floor((p.month - 1) / 3) * 3 + 1, 1)!;
      if (name === 'month') return toTicks(p.year, p.month, 1)!;
      const day = ticks - (ticks % TICKS_DAY);
      if (name === 'week') return day - BigInt(weekdayOf(ticks)) * TICKS_DAY;
      if (name === 'iso_week') return day - BigInt((weekdayOf(ticks) + 6) % 7) * TICKS_DAY;
      return ticks - (ticks % (LENGTHS[name] ?? wrongPart(name, 'datetrunc')));
    },
  })),
  DAY: strict(1, 1, 'Gives the day of a date.', ([t]) => ({ type: INT, run: ([v]) => toParts(ticksOf(v, t)).day })),
  MONTH: strict(1, 1, 'Gives the month of a date as a number.', ([t]) => ({ type: INT, run: ([v]) => toParts(ticksOf(v, t)).month })),
  YEAR: strict(1, 1, 'Gives the year of a date.', ([t]) => ({ type: INT, run: ([v]) => toParts(ticksOf(v, t)).year })),
  EOMONTH: strict(1, 2, 'Gives the last day of the month, some months later when you want.', ([t, n]) => ({
    type: DATE,
    run: ([v, count]) => {
      const p = toParts(ticksOf(v, t));
      return dateAdd('month', (count === undefined ? 0 : int(count, n)) + 1, toTicks(p.year, p.month, 1)!) - TICKS_DAY;
    },
  })),
  DATEFROMPARTS: madeOf(DATE, ['year', 'month', 'day'], ([y, m, d]) => toTicks(y, m, d)),
  TIMEFROMPARTS: madeOf({ k: 'time', p: 7 }, ['hour', 'minute', 'seconds', 'fractions', 'precision'], ([h, m, s, f, p]) => toTicks(1900, 1, 1, h, m, s, f * 10 ** (7 - p))),
  DATETIMEFROMPARTS: madeOf(DATETIME, ['year', 'month', 'day', 'hour', 'minute', 'seconds', 'milliseconds'], ([y, mo, d, h, m, s, ms]) => toTicks(y, mo, d, h, m, s, ms * 10_000)),
  DATETIME2FROMPARTS: madeOf({ k: 'datetime2', p: 7 }, ['year', 'month', 'day', 'hour', 'minute', 'seconds', 'fractions', 'precision'], ([y, mo, d, h, m, s, f, p]) => toTicks(y, mo, d, h, m, s, f * 10 ** (7 - p))),
  ISDATE: loose(1, 1, 'Gives 1 when a text can become a datetime.', ([t], at) => {
    if (isTime(t) && t.k !== 'datetime') throw new SqlError(8116, `Argument data type ${t.k} is invalid for argument 1 of isdate function.`, at);
    return {
      type: INT,
      run: ([v]) => {
        if (v === null) return 0;
        const ticks = isText(t) && v !== '' ? parseTime(v as string) : undefined;
        return t.k === 'datetime' || (ticks !== undefined && ticks >= 639_905n * TICKS_DAY) ? 1 : 0;
      },
    };
  }),

  // the server and the last error
  DB_NAME: loose(0, 1, 'Gives the name of the database.', () => ({ type: nvarchar(128), run: () => 'AxDB' })),
  USER_NAME: loose(0, 1, 'Gives the name of the user.', () => ({ type: nvarchar(128), run: () => 'dbo' })),
  SUSER_SNAME: loose(0, 1, 'Gives the name of the login.', () => ({ type: nvarchar(128), run: (_, s) => s.user })),
  SCHEMA_NAME: loose(0, 1, 'Gives the name of the schema.', () => ({ type: nvarchar(128), run: () => 'dbo' })),
  OBJECT_ID: strict(1, 2, "Gives a number when a table or procedure exists: OBJECT_ID('dbo.Pet', 'U').", () => ({ type: INT, run: ([name, kind], s) => s.objectId(String(name), kind === undefined ? undefined : String(kind)) })),
  SCOPE_IDENTITY: fact({ k: 'decimal', p: 38, s: 0 }, 'Gives the last number that an IDENTITY column made.', (s) => (s.identity === null ? null : { m: s.identity, s: 0 })),
  ERROR_MESSAGE: fact(nvarchar(4000), 'Gives the text of the error, inside of CATCH.', (s) => s.error?.message ?? null),
  ERROR_NUMBER: fact(INT, 'Gives the number of the error, inside of CATCH.', (s) => s.error?.number ?? null),
  ERROR_SEVERITY: fact(INT, 'Gives how bad the error is, inside of CATCH.', (s) => s.error?.severity ?? null),
  ERROR_STATE: fact(INT, 'Gives the state of the error, inside of CATCH.', (s) => s.error?.state ?? null),
  ERROR_LINE: fact(INT, 'Gives the line of the error, inside of CATCH.', (s) => s.error?.line ?? null),
  ERROR_PROCEDURE: fact(nvarchar(128), 'Gives the procedure of the error, inside of CATCH.', (s) => s.error?.procedure ?? null),
  XACT_STATE: fact(INT, 'Gives 1 for an open transaction, -1 when it can only be rolled back, and 0 without one.', (s) => (s.isDoomed ? -1 : s.tran > 0 ? 1 : 0)),
};

/** The functions that the binder makes itself, with their help. */
export const SPECIAL: Record<string, string> = {
  ISNULL: 'Gives another value in the place of NULL: ISNULL(Name, \'none\').', COALESCE: 'Gives the first value that is not NULL.', NULLIF: 'Gives NULL when both values are the same.',
  IIF: 'Chooses one of two values: IIF(Qty > 0, \'yes\', \'no\').', CHOOSE: 'Chooses a value by its number.', CAST: 'Turns a value into another type: CAST(Qty AS int).', CONVERT: 'Turns a value into another type, with a style for dates: CONVERT(varchar(10), GETDATE(), 104).',
  TRY_CAST: 'Like CAST, but gives NULL instead of an error.', TRY_CONVERT: 'Like CONVERT, but gives NULL instead of an error.', GROUPING: 'Gives 1 when ROLLUP or CUBE made the row.',
};
export const AGGREGATES: Record<string, string> = {
  COUNT: 'Counts rows: COUNT(*), or values that are not NULL: COUNT(Name).', COUNT_BIG: 'Counts rows and gives a bigint.', SUM: 'Adds the values.', AVG: 'Gives the average. For int it is an int too.', MIN: 'Gives the smallest value.', MAX: 'Gives the largest value.',
  STDEV: 'Gives the standard deviation of a sample.', STDEVP: 'Gives the standard deviation of all values.', VAR: 'Gives the variance of a sample.', VARP: 'Gives the variance of all values.', STRING_AGG: "Joins texts: STRING_AGG(Name, ', ').",
};
export const WINDOWS: Record<string, string> = {
  ROW_NUMBER: 'Numbers the rows: ROW_NUMBER() OVER (ORDER BY Name).', RANK: 'Numbers the rows. Equal ones share a number, and the next numbers are left out.', DENSE_RANK: 'Numbers the rows. Equal ones share a number.', NTILE: 'Splits the rows into groups of the same size.',
  LAG: 'Gives a value of an earlier row.', LEAD: 'Gives a value of a later row.', FIRST_VALUE: 'Gives the value of the first row of the frame.', LAST_VALUE: 'Gives the value of the last row of the frame.', PERCENT_RANK: 'Gives the rank from 0 to 1.', CUME_DIST: 'Gives the share of rows up to this one.',
};
export const TABLE_FUNCTIONS: Record<string, string> = {
  STRING_SPLIT: "Splits a text into rows: SELECT value FROM STRING_SPLIT('a,b', ',').", GENERATE_SERIES: 'Gives numbers from start to stop as rows: SELECT value FROM GENERATE_SERIES(1, 10).',
};

const quoteAll = (s: string): string => [...s].map(quote).join('');

function trimmer(start: boolean, end: boolean): SqlFunction['make'] {
  return ([t, c]) => ({
    type: sized(t, lengthOf(t)),
    run: ([v, characters]) => {
      const set = characters === undefined ? ' ' : text(characters, c);
      const s = text(v, t);
      let [from, to] = [0, s.length];
      while (start && from < to && set.includes(s[from])) from++;
      while (end && to > from && set.includes(s[to - 1])) to--;
      return s.slice(from, to);
    },
  });
}

function notNegative(n: number, name: string): number {
  if (n < 0) throw new SqlError(537, `Invalid length parameter passed to the ${name === 'substring' ? 'LEFT or SUBSTRING' : name} function.`);
  return n;
}

function shorten(d: Dec, places: number, isCut: boolean): Dec {
  if (places >= d.s) return d;
  if (isCut) {
    const by = 10n ** BigInt(d.s - places);
    return { m: (d.m / by) * by, s: d.s };
  }
  const by = 10n ** BigInt(d.s - places);
  const half = by / 2n;
  return { m: ((d.m < 0n ? d.m - half : d.m + half) / by) * by, s: d.s };
}

/** The value of a column that has none: the empty date of Dynamics 365 is 1 January 1900. */
export const NO_DATE = FIRST_DAY_1900;
export { commonType };
