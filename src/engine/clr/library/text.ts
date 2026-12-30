// System.Char, System.String, System.Text.StringBuilder and System.Text.Encoding.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.string and system.text.stringbuilder.

import { checkLength, checkList, unsupported, type Context } from '../../runtime.ts';
import { define, type Clr, type Members } from '../types.ts';
import { compareWords, fail, missing } from '../values.ts';
import { elements } from './collections.ts';
import { bytes, bytesOf, cultureOf, formatText, itemsOf, ofRange, present, show, texts } from './shared.ts';

const SPACE = '[\\t-\\r \\x85\\xA0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]';
const START = new RegExp(`^${SPACE}+`);
const END = new RegExp(`${SPACE}+$`);

/** A letter keeps its place: .NET never makes two letters out of one. */
const byLetter = (text: string, change: (c: string) => string): string => {
  const whole = change(text);
  if (whole.length === text.length && !/[^\0-\u00FF]/.test(text)) return whole;
  return Array.from({ length: text.length }, (_, i) => text[i]).map((c) => (change(c).length === 1 ? change(c) : c)).join('');
};
export const upper = (text: string): string => byLetter(text, (c) => c.toUpperCase());
export const lower = (text: string): string => byLetter(text, (c) => c.toLowerCase());

/** Signs that a comparison by the rules of a language passes over. */
const ODD = /[\0-\x08\x0E-\x1F\x7F\u00AD\u0300-\u036F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF\uD800-\uDFFF]/;
const clean = (...list: string[]): void => void (list.some((t) => ODD.test(t)) && unsupported('comparing texts with control characters or accents of their own by the rules of a language. Use System.StringComparison::Ordinal'));

const IGNORES = [false, true, false, true, false, true];
const isOrdinal = (how: number): boolean => how >= 4;
function forSearch(text: string, part: string, how: number): [string, string] {
  if (!isOrdinal(how)) clean(text, part);
  return IGNORES[how] ? [upper(text), upper(part)] : [text, part];
}

/** String.Compare */
export function compareTexts(a: string | null, b: string | null, how = 0): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  if (!isOrdinal(how)) {
    clean(a, b);
    return compareWords(a, b, IGNORES[how]);
  }
  const [x, y] = IGNORES[how] ? [upper(a), upper(b)] : [a, b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x.charCodeAt(i) - y.charCodeAt(i);
  return x.length - y.length;
}
export const sameTexts = (a: string | null, b: string | null, how: number): boolean => (a === null || b === null ? a === b : a === b || (IGNORES[how] || !isOrdinal(how) ? compareTexts(a, b, how) === 0 : false));

// ---- Char

const TESTS: Record<string, RegExp> = {
  IsLetter: /\p{L}/u, IsDigit: /\p{Nd}/u, IsLetterOrDigit: /[\p{L}\p{Nd}]/u, IsNumber: /\p{N}/u, IsWhiteSpace: new RegExp(SPACE), IsUpper: /\p{Lu}/u, IsLower: /\p{Ll}/u, IsPunctuation: /\p{P}/u, IsSymbol: /\p{S}/u, IsSeparator: /\p{Z}/u, IsControl: /\p{Cc}/u,
};
const CHAR: Members = {
  'const char MaxValue': null,
  'const char MinValue': null,
  'string ToString()': ([c]) => c,
  'int CompareTo(char value)': ([a, b]) => a.charCodeAt(0) - b.charCodeAt(0),
  'bool Equals(char obj)': ([a, b]) => a === b,
  'static string ToString(char c)': ([c]) => c,
  'static char ToUpper(char c)': ([c]) => upper(c),
  'static char ToLower(char c)': ([c]) => lower(c),
  'static char ToUpperInvariant(char c)': ([c]) => upper(c),
  'static char ToLowerInvariant(char c)': ([c]) => lower(c),
  'static char Parse(string s)': ([s]) => (s === null ? missing('s') : s.length === 1 ? s : fail('FormatException', 'String must be exactly one character long.')),
  'static bool TryParse(string s, out char result)': (given) => {
    const isOne = given[0]?.length === 1;
    given[1] = isOne ? given[0] : '\0';
    return isOne;
  },
  'static double GetNumericValue(char c)': ([c]) => (/[0-9]/.test(c) ? Number(c) : /\p{N}/u.test(c) ? unsupported('the value of this sign') : -1),
};
for (const [name, test] of Object.entries(TESTS)) {
  CHAR[`static bool ${name}(char c)`] = ([c]) => test.test(c);
  CHAR[`static bool ${name}(string s, int index)`] = ([s, i]) => (s === null ? missing('s') : i < 0 || i >= s.length ? ofRange('index') : test.test(s[i]));
}
define('System.Char', { kind: 'struct', zero: '\0', interfaces: ['System.IComparable'], help: 'One character. System.Convert::ToChar("a") makes one.', members: CHAR });

// ---- String

const NOT_ONE = 'Index was out of range. Must be non-negative and less than the size of the collection.';
const start = (s: string, at: number, param = 'startIndex'): number => (at < 0 || at > s.length ? ofRange(param, NOT_ONE) : at);

function indexOf(s: string, part: string | null, from = 0, count = s.length - from, how = 0, param = 'value'): number {
  if (part === null) return missing(param);
  start(s, from);
  if (count < 0 || from + count > s.length) return ofRange('count', 'Count must be positive and count must refer to a location within the string/array/collection.');
  const [x, y] = forSearch(s.slice(from, from + count), part, how);
  const at = x.indexOf(y);
  return at < 0 ? -1 : at + from;
}

function lastIndexOf(s: string, part: string | null, how = 0): number {
  if (part === null) return missing('value');
  if (part === '') return unsupported('LastIndexOf with an empty text');
  const [x, y] = forSearch(s, part, how);
  return x.lastIndexOf(y);
}

function substring(s: string, from: number, count?: number): string {
  if (from < 0) return ofRange('startIndex', 'StartIndex cannot be less than zero.');
  if (from > s.length) return ofRange('startIndex', 'startIndex cannot be larger than length of string.');
  if (count === undefined) return s.slice(from);
  if (count < 0) return ofRange('length', 'Length cannot be less than zero.');
  if (from + count > s.length) return ofRange('length', 'Index and length must refer to a location within the string.');
  return s.slice(from, from + count);
}

function split(s: string, separators: (string | null)[] | null, count: number, options: number): (string | null)[] {
  if (count < 0) return ofRange('count', 'Count cannot be less than zero.');
  if (count === 0) return [];
  const wanted = (separators ?? []).filter((x): x is string => x !== null && x !== '');
  const isSpace = !separators?.length;
  const skipEmpty = (options & 1) === 1;
  if (count === 1) return skipEmpty && s === '' ? [] : [s];
  if (!isSpace && !wanted.length) return skipEmpty && s === '' ? [] : [s];
  const parts: string[] = [];
  let from = 0;
  // With several texts, the first one in the list wins, not the longest.
  const separator = isSpace ? new RegExp(SPACE, 'g') : new RegExp(wanted.map((w) => w.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'), 'g');
  for (let m; (m = separator.exec(s)); ) {
    if (!skipEmpty || m.index > from) parts.push(s.slice(from, m.index));
    from = m.index + m[0].length;
    if (parts.length === count - 1) break;
  }
  if (skipEmpty) {
    // The last part begins behind the separators that stand in a row.
    for (let length = 1; parts.length === count - 1 && length; from += length) length = isSpace ? (from < s.length && TESTS.IsWhiteSpace.test(s[from]) ? 1 : 0) : (wanted.find((w) => s.startsWith(w, from))?.length ?? 0);
  }
  if (!skipEmpty || from < s.length) parts.push(s.slice(from));
  return parts;
}

function trim(s: string, chars: Clr | null | undefined, where: 'both' | 'start' | 'end'): string {
  const list = chars ? (itemsOf(chars) as string[]) : [];
  const isOut = list.length ? (c: string) => list.includes(c) : (c: string) => TESTS.IsWhiteSpace.test(c);
  let [a, b] = [0, s.length];
  if (where !== 'end') while (a < b && isOut(s[a])) a++;
  if (where !== 'start') while (b > a && isOut(s[b - 1])) b--;
  return s.slice(a, b);
}

function replace(s: string, from: string | null, to: string | null): string {
  if (from === null) return missing('oldValue');
  if (from === '') return fail('ArgumentException', 'String cannot be of zero length.', 'oldValue');
  const result = s.split(from).join(to ?? '');
  checkLength(result.length);
  return result;
}

function pad(s: string, width: number, c: string, atStart: boolean): string {
  if (width < 0) return ofRange('totalWidth', 'Non-negative number required.');
  checkLength(width);
  return atStart ? s.padStart(width, c) : s.padEnd(width, c);
}

function join(separator: string | null, parts: string[]): string {
  const result = parts.join(separator ?? '');
  checkLength(result.length);
  return result;
}

const STRING: Members = {
  'new(char c, int count)': ([c, n]) => (n < 0 ? ofRange('count', "'count' must be non-negative.") : (checkLength(n), (c as string).repeat(n))),
  'new(char[] value)': ([a]) => (a === null ? '' : itemsOf(a).join('')),
  'new(char[] value, int startIndex, int length)': ([a, from, n]) => {
    const text = itemsOf(present(a, 'value') as Clr).join('');
    return from < 0 ? ofRange('startIndex', 'StartIndex cannot be less than zero.') : n < 0 ? ofRange('length', 'Length cannot be less than zero.') : from + n > text.length ? ofRange('startIndex', NOT_ONE) : text.slice(from, from + n);
  },
  'static readonly string Empty': () => '',
  'int Length { get; }': ([s]) => s.length,
  'char get_Chars(int index)': ([s, i]) => s[i] ?? fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.'),
  'string ToString()': ([s]) => s,
  'string ToString(IFormatProvider provider)': ([s]) => s,
  'object Clone()': ([s]) => ({ c: 'System.String', v: s }),
  'bool Equals(string value)': ([a, b]) => a === b,
  'bool Equals(string value, StringComparison comparisonType)': ([a, b, how]) => sameTexts(a, b, how),
  'int CompareTo(string strB)': ([a, b]) => Math.sign(compareTexts(a, b)),
  'bool Contains(string value)': ([s, part]) => (part === null ? missing('value') : s.includes(part)),
  'string Insert(int startIndex, string value)': ([s, at, part]) => (part === null ? missing('value') : at < 0 || at > s.length ? ofRange('startIndex') : (checkLength(s.length + part.length), s.slice(0, at) + part + s.slice(at))),
  'string Remove(int startIndex)': ([s, at]) => (at < 0 ? ofRange('startIndex', 'StartIndex cannot be less than zero.') : at >= s.length ? ofRange('startIndex', 'startIndex must be less than length of string.') : s.slice(0, at)),
  'string Remove(int startIndex, int count)': ([s, at, n]) =>
    at < 0 ? ofRange('startIndex', 'StartIndex cannot be less than zero.') : n < 0 ? ofRange('count', 'Count cannot be less than zero.') : at + n > s.length ? ofRange('count', 'Index and count must refer to a location within the string.') : s.slice(0, at) + s.slice(at + n),
  'string Replace(char oldChar, char newChar)': ([s, a, b]) => s.replaceAll(a, () => b),
  'string Replace(string oldValue, string newValue)': ([s, a, b]) => replace(s, a, b),
  'string Substring(int startIndex)': ([s, from]) => substring(s, from),
  'string Substring(int startIndex, int length)': ([s, from, n]) => substring(s, from, n),
  'string ToLower()': ([s]) => lower(s),
  'string ToUpper()': ([s]) => upper(s),
  'string ToLowerInvariant()': ([s]) => lower(s),
  'string ToUpperInvariant()': ([s]) => upper(s),
  'string Trim()': ([s]) => s.replace(START, '').replace(END, ''),
  'string Trim(params char[] trimChars)': ([s, chars]) => trim(s, chars, 'both'),
  'string TrimStart(params char[] trimChars)': ([s, chars]) => trim(s, chars, 'start'),
  'string TrimEnd(params char[] trimChars)': ([s, chars]) => trim(s, chars, 'end'),
  'string PadLeft(int totalWidth)': ([s, n]) => pad(s, n, ' ', true),
  'string PadLeft(int totalWidth, char paddingChar)': ([s, n, c]) => pad(s, n, c, true),
  'string PadRight(int totalWidth)': ([s, n]) => pad(s, n, ' ', false),
  'string PadRight(int totalWidth, char paddingChar)': ([s, n, c]) => pad(s, n, c, false),
  'char[] ToCharArray()': ([s]) => chars(s),
  'char[] ToCharArray(int startIndex, int length)': ([s, from, n]) => (from < 0 || from > s.length ? ofRange('startIndex', NOT_ONE) : n < 0 || from + n > s.length ? ofRange('length', NOT_ONE) : chars(s.slice(from, from + n))),
  'string[] Split(params char[] separator)': ([s, list]) => texts(split(s, list && itemsOf(list), 2147483647, 0)),
  'string[] Split(char[] separator, int count)': ([s, list, n]) => texts(split(s, list && itemsOf(list), n, 0)),
  'string[] Split(char[] separator, StringSplitOptions options)': ([s, list, options]) => texts(split(s, list && itemsOf(list), 2147483647, options)),
  'string[] Split(char[] separator, int count, StringSplitOptions options)': ([s, list, n, options]) => texts(split(s, list && itemsOf(list), n, options)),
  'string[] Split(string[] separator, StringSplitOptions options)': ([s, list, options]) => texts(split(s, list && itemsOf(list), 2147483647, options)),
  'string[] Split(string[] separator, int count, StringSplitOptions options)': ([s, list, n, options]) => texts(split(s, list && itemsOf(list), n, options)),
  'int IndexOf(char value)': ([s, c]) => s.indexOf(c),
  'int IndexOf(char value, int startIndex)': ([s, c, from]) => s.indexOf(c, start(s, from)),
  'int IndexOf(char value, int startIndex, int count)': ([s, c, from, n]) => indexOf(s, c, from, n, 4),
  'int IndexOf(string value)': ([s, part]) => indexOf(s, part),
  'int IndexOf(string value, int startIndex)': ([s, part, from]) => indexOf(s, part, from),
  'int IndexOf(string value, int startIndex, int count)': ([s, part, from, n]) => indexOf(s, part, from, n),
  'int IndexOf(string value, StringComparison comparisonType)': ([s, part, how]) => indexOf(s, part, 0, s.length, how),
  'int IndexOf(string value, int startIndex, StringComparison comparisonType)': ([s, part, from, how]) => indexOf(s, part, from, undefined, how),
  'int IndexOfAny(char[] anyOf)': ([s, list]) => [...Array(s.length).keys()].find((i) => itemsOf(present(list, 'anyOf') as Clr).includes(s[i])) ?? -1,
  'int LastIndexOf(char value)': ([s, c]) => s.lastIndexOf(c),
  'int LastIndexOf(string value)': ([s, part]) => lastIndexOf(s, part),
  'int LastIndexOf(string value, StringComparison comparisonType)': ([s, part, how]) => lastIndexOf(s, part, how),
  'int LastIndexOf(string value, int startIndex)': null,
  'int LastIndexOf(char value, int startIndex)': null,
  'bool StartsWith(string value)': ([s, part]) => starts(s, part, 0),
  'bool StartsWith(string value, StringComparison comparisonType)': ([s, part, how]) => starts(s, part, how),
  'bool EndsWith(string value)': ([s, part]) => ends(s, part, 0),
  'bool EndsWith(string value, StringComparison comparisonType)': ([s, part, how]) => ends(s, part, how),
  'string Normalize()': null,
  'static int Compare(string strA, string strB)': ([a, b]) => Math.sign(compareTexts(a, b)),
  'static int Compare(string strA, string strB, bool ignoreCase)': ([a, b, ignore]) => Math.sign(compareTexts(a, b, ignore ? 1 : 0)),
  'static int Compare(string strA, string strB, StringComparison comparisonType)': ([a, b, how]) => compareTexts(a, b, how),
  'static int CompareOrdinal(string strA, string strB)': ([a, b]) => compareTexts(a, b, 4),
  'static bool Equals(string a, string b)': ([a, b]) => a === b,
  'static bool Equals(string a, string b, StringComparison comparisonType)': ([a, b, how]) => sameTexts(a, b, how),
  'static bool IsNullOrEmpty(string value)': ([s]) => s === null || s === '',
  'static bool IsNullOrWhiteSpace(string value)': ([s]) => s === null || s.replace(START, '') === '',
  'static string Copy(string str)': ([s]) => s ?? missing('str'),
  'static string Concat(object arg0)': ([a], context) => show(a, context),
  'static string Concat(object arg0, object arg1)': (list, context) => join('', list.map((v) => show(v, context))),
  'static string Concat(object arg0, object arg1, object arg2)': (list, context) => join('', list.map((v) => show(v, context))),
  'static string Concat(params object[] args)': ([a], context) => join('', (present(a, 'args') as Clr).v.items.map((v: Clr | null) => show(v, context))),
  'static string Concat(string str0, string str1)': (list) => join('', list),
  'static string Concat(string str0, string str1, string str2)': (list) => join('', list),
  'static string Concat(string str0, string str1, string str2, string str3)': (list) => join('', list),
  'static string Concat(params string[] values)': ([a]) => join('', itemsOf(present(a, 'values') as Clr)),
  'static string Format(string format, object arg0)': ([format, ...list], context) => formatText(format, list, context),
  'static string Format(string format, object arg0, object arg1)': ([format, ...list], context) => formatText(format, list, context),
  'static string Format(string format, object arg0, object arg1, object arg2)': ([format, ...list], context) => formatText(format, list, context),
  'static string Format(string format, params object[] args)': ([format, a], context) => formatText(format, (present(a, format === null ? 'format' : 'args') as Clr).v.items, context),
  'static string Format(IFormatProvider provider, string format, params object[] args)': ([provider, format, a], context) => formatText(format, (present(a, format === null ? 'format' : 'args') as Clr).v.items, context, cultureOf(context, provider)),
  'static string Join(string separator, params string[] value)': ([separator, a]) => join(separator, itemsOf(present(a, 'value') as Clr)),
  'static string Join(string separator, params object[] values)': ([separator, a], context) => joinObjects(separator, present(a, 'values') as Clr, context),
  'static string Join(string separator, System.Collections.Generic.IEnumerable<string> values)': ([separator, a]) => join(separator, elements(present(a, 'values') as Clr).map((x) => x && x.v)),
  'static string Join(string separator, string[] value, int startIndex, int count)': ([separator, a, from, n]) => {
    const list = itemsOf(present(a, 'value') as Clr);
    if (from < 0) ofRange('startIndex', 'StartIndex cannot be less than zero.');
    if (n < 0) ofRange('count', 'Count cannot be less than zero.');
    if (from + n > list.length) ofRange('startIndex', 'Index and count must refer to a location within the buffer.');
    return join(separator, list.slice(from, from + n));
  },
};
const CHARS = new Map<string, Clr>();
function charOf(v: string): Clr {
  let c = CHARS.get(v);
  if (!c) CHARS.set(v, (c = { c: 'System.Char', v }));
  return c;
}
const chars = (s: string): Clr => (checkList(s.length, 'array'), { c: 'System.Char[]', v: { items: Array.from({ length: s.length }, (_, i) => charOf(s[i])), sizes: [s.length] } });
/** .NET Framework gives an empty text when the first value is null. */
function joinObjects(separator: string | null, a: Clr, context: Context): string {
  const items = a.v.items as (Clr | null)[];
  return items.length && items[0] === null ? '' : join(separator, items.map((v) => show(v, context)));
}
function starts(s: string, part: string | null, how: number): boolean {
  if (part === null) return missing('value');
  const [x, y] = forSearch(s, part, how);
  return x.startsWith(y);
}
function ends(s: string, part: string | null, how: number): boolean {
  if (part === null) return missing('value');
  const [x, y] = forSearch(s, part, how);
  return x.endsWith(y);
}
define('System.String', { interfaces: ['System.IComparable', 'System.ICloneable', 'System.Collections.IEnumerable'], help: 'A text. The same as str in X++, with the methods of .NET.', members: STRING });

// ---- StringBuilder

interface Builder {
  s: string;
  /** Missing when a change makes it depend on the inner workings of .NET. */
  capacity?: number;
}
const BUILDER = 'System.Text.StringBuilder';
const builder = (s: string, capacity: number): Clr => ({ c: BUILDER, v: { s, capacity } satisfies Builder });

function grow(o: Clr, text: string): Clr {
  const b = o.v as Builder;
  const length = b.s.length + text.length;
  checkLength(length);
  // The rule of its source: a new block has the size of all blocks before it, at most 8,000, or what the text needs.
  if (b.capacity !== undefined && length > b.capacity) b.capacity += Math.max(length - b.capacity, Math.min(b.capacity, 8000));
  b.s += text;
  return o;
}

function put(o: Clr, at: number, text: string): Clr {
  const b = o.v as Builder;
  if (at < 0 || at > b.s.length) return ofRange('index');
  checkLength(b.s.length + text.length);
  if (text) Object.assign(b, { s: b.s.slice(0, at) + text + b.s.slice(at), capacity: undefined });
  return o;
}

function part(b: Builder, from: number, n: number): void {
  if (from < 0) ofRange('startIndex');
  if (n < 0) ofRange('count', 'Non-negative number required.');
  if (from + n > b.s.length) ofRange('startIndex', 'Index was out of range. Must be non-negative and less than or equal to the size of the collection.');
}

const appended: Members = {};
const NUMBERS = ['sbyte', 'byte', 'short', 'ushort', 'int', 'uint', 'long', 'ulong', 'float', 'double', 'decimal'];
const FULL: Record<string, string> = {
  sbyte: 'SByte', byte: 'Byte', short: 'Int16', ushort: 'UInt16', int: 'Int32', uint: 'UInt32', long: 'Int64', ulong: 'UInt64', float: 'Single', double: 'Double', decimal: 'Decimal', bool: 'Boolean',
};
for (const t of [...NUMBERS, 'bool']) {
  appended[`StringBuilder Append(${t} value)`] = ([o, v], context) => grow(o, show({ c: `System.${FULL[t]}`, v }, context));
  appended[`StringBuilder Insert(int index, ${t} value)`] = ([o, at, v], context) => put(o, at, show({ c: `System.${FULL[t]}`, v }, context));
}
define(BUILDER, {
  help: 'Builds a long text piece by piece, faster than + does.',
  members: {
    'new()': () => builder('', 16),
    'new(int capacity)': ([n]) => (n < 0 ? ofRange('capacity', "'capacity' must be greater than zero.") : builder('', n || 16)),
    'new(string value)': ([s]) => builder(s ?? '', Math.max(16, s?.length ?? 0)),
    'new(string value, int capacity)': ([s, n]) => (n < 0 ? ofRange('capacity', "'capacity' must be greater than zero.") : builder(s ?? '', Math.max(n || 16, s?.length ?? 0))),
    'new(string value, int startIndex, int length, int capacity)': ([s, from, n, capacity]) => {
      if (capacity < 0) ofRange('capacity', "'capacity' must be greater than zero.");
      if (n < 0) ofRange('length', "'length' must be non-negative.");
      if (from < 0) ofRange('startIndex', 'StartIndex cannot be less than zero.');
      if (from + n > (s ?? '').length) ofRange('length', 'Index and length must refer to a location within the string.');
      return builder((s ?? '').slice(from, from + n), Math.max(capacity || 16, n));
    },
    'new(int capacity, int maxCapacity)': null,
    'int Length { get; set; }': {
      get: ([o]) => o.v.s.length,
      set: ([o, n]) => {
        if (n < 0) ofRange('value', 'Length cannot be less than zero.');
        const b = o.v as Builder;
        if (n > b.s.length) grow(o, '\0'.repeat(n - b.s.length));
        else b.s = b.s.slice(0, n);
      },
    },
    'int Capacity { get; set; }': {
      get: ([o]) => o.v.capacity ?? unsupported('the Capacity of a StringBuilder after Insert, Remove or Replace'),
      set: ([o, n]) => void (n < 0 ? ofRange('value', 'Capacity must be positive.') : n < o.v.s.length ? ofRange('value', 'capacity was less than the current size.') : (o.v.capacity = n)),
    },
    'int MaxCapacity { get; }': () => 2147483647,
    'char get_Chars(int index)': ([o, i]) => o.v.s[i] ?? fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.'),
    'void set_Chars(int index, char value)': ([o, i, c]) => void (i < 0 || i >= o.v.s.length ? ofRange('index', NOT_ONE) : (o.v.s = o.v.s.slice(0, i) + c + o.v.s.slice(i + 1))),
    ...appended,
    'StringBuilder Append(string value)': ([o, s]) => grow(o, s ?? ''),
    'StringBuilder Append(char value)': ([o, c]) => grow(o, c),
    'StringBuilder Append(object value)': ([o, v], context) => grow(o, show(v, context)),
    'StringBuilder Append(char[] value)': ([o, a]) => grow(o, a === null ? '' : itemsOf(a).join('')),
    'StringBuilder Append(char value, int repeatCount)': ([o, c, n]) => (n < 0 ? ofRange('repeatCount', 'Count cannot be less than zero.') : (checkLength(n), grow(o, (c as string).repeat(n)))),
    'StringBuilder Append(string value, int startIndex, int count)': ([o, s, from, n]) => {
      if (s === null) return from === 0 && n === 0 ? o : missing('value');
      if (n < 0) ofRange('count', NOT_ONE);
      if (from < 0 || from + n > s.length) ofRange('startIndex', NOT_ONE);
      return grow(o, s.slice(from, from + n));
    },
    'StringBuilder AppendLine()': ([o]) => grow(o, '\r\n'),
    'StringBuilder AppendLine(string value)': ([o, s]) => grow(grow(o, s ?? ''), '\r\n'),
    'StringBuilder AppendFormat(string format, object arg0)': ([o, format, ...list], context) => grow(o, formatText(format, list, context)),
    'StringBuilder AppendFormat(string format, object arg0, object arg1)': ([o, format, ...list], context) => grow(o, formatText(format, list, context)),
    'StringBuilder AppendFormat(string format, object arg0, object arg1, object arg2)': ([o, format, ...list], context) => grow(o, formatText(format, list, context)),
    'StringBuilder AppendFormat(string format, params object[] args)': ([o, format, a], context) => grow(o, formatText(format, (present(a, format === null ? 'format' : 'args') as Clr).v.items, context)),
    'StringBuilder AppendFormat(IFormatProvider provider, string format, params object[] args)': ([o, provider, format, a], context) => grow(o, formatText(format, (present(a, format === null ? 'format' : 'args') as Clr).v.items, context, cultureOf(context, provider))),
    'StringBuilder Insert(int index, string value)': ([o, at, s]) => put(o, at, s ?? ''),
    'StringBuilder Insert(int index, char value)': ([o, at, c]) => put(o, at, c),
    'StringBuilder Insert(int index, object value)': ([o, at, v], context) => put(o, at, show(v, context)),
    'StringBuilder Insert(int index, string value, int count)': ([o, at, s, n]) => (n < 0 ? ofRange('count', 'Non-negative number required.') : (checkLength((s ?? '').length * n), put(o, at, (s ?? '').repeat(n)))),
    'StringBuilder Remove(int startIndex, int length)': ([o, from, n]) => {
      const b = o.v as Builder;
      if (n < 0) ofRange('length', 'Length cannot be less than zero.');
      if (from < 0) ofRange('startIndex', 'StartIndex cannot be less than zero.');
      if (n > b.s.length - from) ofRange('index', NOT_ONE);
      if (n) Object.assign(b, { s: b.s.slice(0, from) + b.s.slice(from + n), capacity: undefined });
      return o;
    },
    'StringBuilder Replace(char oldChar, char newChar)': ([o, a, b]) => (Object.assign(o.v, { s: o.v.s.replaceAll(a, () => b) }), o),
    'StringBuilder Replace(string oldValue, string newValue)': ([o, a, b]) => {
      const s = replace(o.v.s, a, b);
      if (s !== o.v.s) Object.assign(o.v, { s, capacity: undefined });
      return o;
    },
    'StringBuilder Replace(string oldValue, string newValue, int startIndex, int count)': ([o, a, b, from, n]) => {
      part(o.v, from, n);
      const s = o.v.s.slice(0, from) + replace(o.v.s.slice(from, from + n), a, b) + o.v.s.slice(from + n);
      if (s !== o.v.s) Object.assign(o.v, { s, capacity: undefined });
      return o;
    },
    'StringBuilder Clear()': ([o]) => (Object.assign(o.v, { s: '' }), o),
    'int EnsureCapacity(int capacity)': ([o, n]) => (n < 0 ? ofRange('capacity', 'Capacity must be positive.') : (o.v.capacity = Math.max(n, o.v.capacity ?? unsupported('the Capacity of a StringBuilder after Insert, Remove or Replace')))),
    'bool Equals(StringBuilder sb)': ([a, b]) => b !== null && a.v.s === b.v.s && (a.v.capacity ?? unsupported('Equals of a StringBuilder after Insert, Remove or Replace')) === (b.v.capacity ?? unsupported('Equals of a StringBuilder after Insert, Remove or Replace')),
    'string ToString()': ([o]) => o.v.s,
    'string ToString(int startIndex, int length)': ([o, from, n]) => {
      const { s } = o.v as Builder;
      if (from < 0) ofRange('startIndex', 'StartIndex cannot be less than zero.');
      if (from > s.length) ofRange('startIndex', 'startIndex cannot be larger than length of string.');
      if (n < 0) ofRange('length', 'Length cannot be less than zero.');
      if (from + n > s.length) ofRange('length', 'Index and length must refer to a location within the string.');
      return s.slice(from, from + n);
    },
  },
});

// ---- Encoding

const ENCODINGS: Record<string, { name: string; web: string; page: number }> = {
  UTF8: { name: 'Unicode (UTF-8)', web: 'utf-8', page: 65001 }, ASCII: { name: 'US-ASCII', web: 'us-ascii', page: 20127 }, Unicode: { name: 'Unicode', web: 'utf-16', page: 1200 },
  BigEndianUnicode: { name: 'Unicode (Big-Endian)', web: 'utf-16BE', page: 1201 }, UTF32: { name: 'Unicode (UTF-32)', web: 'utf-32', page: 12000 }, Latin1: { name: 'Western European (ISO)', web: 'iso-8859-1', page: 28591 },
};
const ENCODING = 'System.Text.Encoding';
const encoding = (key: string): Clr => ({ c: ENCODING, v: { key } });

export function encode(text: string, e: Clr): number[] {
  switch (e.v.key) {
    case 'UTF8': return Array.from(new TextEncoder().encode(text));
    case 'ASCII': return Array.from({ length: text.length }, (_, i) => (text.charCodeAt(i) < 128 ? text.charCodeAt(i) : 63));
    // A letter outside of the 256 becomes one that looks like it, and no source has the list.
    case 'Latin1': return Array.from({ length: text.length }, (_, i) => (text.charCodeAt(i) < 256 ? text.charCodeAt(i) : unsupported(`the character ${text[i]} in the encoding iso-8859-1`)));
    case 'UTF32': return Array.from(text, (c) => {
      const n = c.codePointAt(0)!;
      const code = n >= 0xd800 && n < 0xe000 ? 0xfffd : n;
      return [code & 255, (code >> 8) & 255, code >> 16, 0];
    }).flat();
    case 'BigEndianUnicode': return Array.from({ length: text.length }, (_, i) => [text.charCodeAt(i) >> 8, text.charCodeAt(i) & 255]).flat();
    default: return Array.from({ length: text.length }, (_, i) => [text.charCodeAt(i) & 255, text.charCodeAt(i) >> 8]).flat();
  }
}
export function decode(list: number[], e: Clr): string {
  switch (e.v.key) {
    // GetString keeps the mark at the start of a file, and TextDecoder would take it away.
    case 'UTF8': return new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(list));
    case 'ASCII': return list.map((b) => (b < 128 ? String.fromCharCode(b) : '?')).join('');
    case 'Latin1': return list.map((b) => String.fromCharCode(b)).join('');
    case 'UTF32': {
      if (list.length % 4) unsupported('half a character in the encoding utf-32');
      return Array.from({ length: list.length / 4 }, (_, i) => {
        const code = list[i * 4] + list[i * 4 + 1] * 256 + list[i * 4 + 2] * 65_536 + list[i * 4 + 3] * 16_777_216;
        return String.fromCodePoint(code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? 0xfffd : code);
      }).join('');
    }
    case 'BigEndianUnicode': return new TextDecoder('utf-16be', { ignoreBOM: true }).decode(Uint8Array.from(list));
    default: return new TextDecoder('utf-16le', { ignoreBOM: true }).decode(Uint8Array.from(list));
  }
}
const byName = (name: string | null): Clr => {
  if (name === null) return missing('name');
  const known: Record<string, string> = { 'utf-8': 'UTF8', 'us-ascii': 'ASCII', ascii: 'ASCII', 'utf-16': 'Unicode', unicode: 'Unicode', 'utf-16be': 'BigEndianUnicode', 'utf-32': 'UTF32', 'iso-8859-1': 'Latin1' };
  return encoding(known[name.toLowerCase()] ?? unsupported(`the encoding ${name}`));
};
define(ENCODING, {
  help: 'Turns text into bytes and back.',
  members: {
    'static Encoding UTF8 { get; }': () => encoding('UTF8'),
    'static Encoding ASCII { get; }': () => encoding('ASCII'),
    'static Encoding Unicode { get; }': () => encoding('Unicode'),
    'static Encoding Default { get; }': null,
    'static Encoding UTF7 { get; }': null,
    'static Encoding UTF32 { get; }': () => encoding('UTF32'),
    'static Encoding BigEndianUnicode { get; }': () => encoding('BigEndianUnicode'),
    'static Encoding GetEncoding(string name)': ([name]) => byName(name),
    'static Encoding GetEncoding(int codepage)': ([page]) => encoding(Object.keys(ENCODINGS).find((k) => ENCODINGS[k].page === page) ?? unsupported(`the encoding with the number ${page}`)),
    'string WebName { get; }': ([e]) => ENCODINGS[e.v.key].web,
    'string EncodingName { get; }': ([e]) => ENCODINGS[e.v.key].name,
    'int CodePage { get; }': ([e]) => ENCODINGS[e.v.key].page,
    'byte[] GetBytes(string s)': ([e, s]) => (s === null ? missing('s') : (checkList(s.length, 'array'), bytes(encode(s, e)))),
    'byte[] GetBytes(char[] chars)': ([e, a]) => bytes(encode(itemsOf(present(a, 'chars') as Clr).join(''), e)),
    'int GetByteCount(string s)': ([e, s]) => (s === null ? missing('s') : encode(s, e).length),
    'string GetString(byte[] bytes)': ([e, a]) => decode(bytesOf(present(a, 'bytes') as Clr), e),
    'string GetString(byte[] bytes, int index, int count)': ([e, a, from, n]) => {
      const list = bytesOf(present(a, 'bytes') as Clr);
      if (from < 0 || n < 0) ofRange(from < 0 ? 'index' : 'count', 'Non-negative number required.');
      if (from + n > list.length) ofRange('bytes', 'Index and count must refer to a location within the buffer.');
      return decode(list.slice(from, from + n), e);
    },
  },
});

