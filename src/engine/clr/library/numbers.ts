// The numbers of .NET, Math, Convert and Random.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.math, .convert and .int32.

import { decAdd, decCompare, decDiv, decFromInt, decFromNumber, DecimalOverflow, decMul, decNeg, decParse, decRound, decSub, decToNumber, decTruncate, DEC_ZERO, type Dec } from '../../decimal.ts';
import { unsupported, type Context } from '../../runtime.ts';
import { fitsIn, readDate, readReal, readWhole } from '../format.ts';
import { clrType, define, fitWhole, isFloat, isNumberType, isWholeType, type Clr, type Data, type Members } from '../types.ts';
import { clrCompare, clrEquals, fail, missing, shortNameOf, toNumberType, wrongFormat } from '../values.ts';
import { bytes, bytesOf, cultureOf, show } from './shared.ts';

const WHOLE = ['SByte', 'Byte', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64'].map((n) => `System.${n}`);
const REAL = ['System.Single', 'System.Double', 'System.Decimal'];
const HELP: Record<string, string> = {
  'System.SByte': 'A whole number from -128 to 127.', 'System.Byte': 'A whole number from 0 to 255.', 'System.Int16': 'A whole number from -32,768 to 32,767.', 'System.UInt16': 'A whole number from 0 to 65,535.',
  'System.Int32': 'A whole number. The same as int in X++.', 'System.UInt32': 'A whole number from 0 to 4,294,967,295.', 'System.Int64': 'A large whole number. The same as int64 in X++.', 'System.UInt64': 'A large whole number from 0 on.',
  'System.Single': 'A number with about 7 digits, as binary fractions.', 'System.Double': 'A number with about 15 digits, as binary fractions.', 'System.Decimal': 'A number with 28 digits. The same as real in X++.',
};
const A_TYPE: Record<string, string> = {
  'System.SByte': 'a signed byte', 'System.Byte': 'an unsigned byte', 'System.Int16': 'an Int16', 'System.UInt16': 'a UInt16', 'System.Int32': 'an Int32', 'System.UInt32': 'a UInt32', 'System.Int64': 'an Int64', 'System.UInt64': 'a UInt64',
  'System.Decimal': 'a Decimal', 'System.Double': 'a Double', 'System.Single': 'a Single', 'System.Char': 'a character',
};
const tooLarge = (type: string): never => fail('OverflowException', `Value was either too large or too small for ${A_TYPE[type]}.`);

/** Runs a calculation with decimals. */
function decimal<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof DecimalOverflow) return tooLarge('System.Decimal');
    throw e;
  }
}

export function readNumber(text: string, type: string): Data | 'format' | 'range' {
  if (isWholeType(type)) return readWhole(text, type);
  const parts = readReal(text, type);
  if (parts === 'format') {
    if (/nan|infinity|∞/i.test(text)) unsupported(`reading the number "${text}"`);
    return 'format';
  }
  const { sign, whole, places, power } = parts;
  if (type === 'System.Decimal') {
    try {
      return decParse(`${sign === '-' ? '-' : ''}${whole}${places ? `.${places}` : ''}`);
    } catch (e) {
      if (e instanceof DecimalOverflow) return 'range';
      throw e;
    }
  }
  const number = Number(`${sign}${whole}.${places || 0}e${power}`);
  const value = type === 'System.Single' ? Math.fround(number) : number;
  return Number.isFinite(value) ? value : 'range';
}

function parse(text: string | null, type: string, param = 's'): Data {
  if (text === null) return missing(param);
  const value = readNumber(text, type);
  return value === 'format' ? wrongFormat() : value === 'range' ? tooLarge(type) : value;
}

for (const type of [...WHOLE, ...REAL]) {
  const t = type.slice(7);
  const zero = type.endsWith('64') ? 0n : type === 'System.Decimal' ? DEC_ZERO : 0;
  const compare = (a: Data, b: Data): number => clrCompare({ c: type, v: a }, { c: type, v: b });
  const text = (v: Data, context: Context, format: string | null = null, provider?: Clr | null): string => show({ c: type, v }, context, format, cultureOf(context, provider));
  const members: Members = {
    'string ToString()': ([v], context) => text(v, context),
    'string ToString(string format)': ([v, format], context) => text(v, context, format),
    'string ToString(IFormatProvider provider)': ([v, provider], context) => text(v, context, null, provider),
    'string ToString(string format, IFormatProvider provider)': ([v, format, provider], context) => text(v, context, format, provider),
    [`int CompareTo(${t} value)`]: ([a, b]) => compare(a, b),
    [`bool Equals(${t} obj)`]: ([a, b]) => clrEquals({ c: type, v: a }, { c: type, v: b }),
    [`static ${t} Parse(string s)`]: ([s]) => parse(s, type),
    [`static ${t} Parse(string s, IFormatProvider provider)`]: ([s]) => parse(s, type),
    [`static ${t} Parse(string s, System.Globalization.NumberStyles style)`]: null,
    [`static ${t} Parse(string s, System.Globalization.NumberStyles style, IFormatProvider provider)`]: null,
    [`static bool TryParse(string s, out ${t} result)`]: (given) => {
      const value = given[0] === null ? 'format' : readNumber(given[0], type);
      const isRead = value !== 'format' && value !== 'range';
      given[1] = isRead ? value : zero;
      return isRead;
    },
    [`static bool TryParse(string s, System.Globalization.NumberStyles style, IFormatProvider provider, out ${t} result)`]: null,
  };
  if (type === 'System.Decimal') {
    const two = (name: string, run: (a: Dec, b: Dec) => Dec): void => void (members[`static decimal ${name}(decimal d1, decimal d2)`] = ([a, b]) => decimal(() => run(a, b)));
    two('Add', decAdd);
    two('Subtract', decSub);
    two('Multiply', decMul);
    two('Divide', (a, b) => (b.m === 0n ? fail('DivideByZeroException', 'Attempted to divide by zero.') : decDiv(a, b)));
    two('Remainder', remainder);
    Object.assign(members, {
      'new(int value)': ([v]) => decFromInt(v), 'new(long value)': ([v]) => decFromInt(v), 'new(double value)': ([v]) => toNumberType(v, 'System.Double', type),
      'static decimal Negate(decimal d)': ([d]) => decNeg(d), 'static decimal Truncate(decimal d)': ([d]) => decFromInt(decTruncate(d)), 'static decimal Floor(decimal d)': ([d]) => floor(d), 'static decimal Ceiling(decimal d)': ([d]) => decNeg(floor(decNeg(d))),
      'static decimal Round(decimal d)': ([d]) => round(d, 0, 0), 'static decimal Round(decimal d, int decimals)': ([d, n]) => round(d, n, 0), 'static decimal Round(decimal d, int decimals, MidpointRounding mode)': ([d, n, mode]) => round(d, n, mode),
      'static int Compare(decimal d1, decimal d2)': ([a, b]) => decCompare(a, b), 'static int ToInt32(decimal d)': ([d]) => whole(decTruncate(d), 'System.Int32'), 'static long ToInt64(decimal d)': ([d]) => whole(decTruncate(d), 'System.Int64'), 'static double ToDouble(decimal d)': ([d]) => decToNumber(d),
      'static readonly decimal MaxValue': null, 'static readonly decimal MinValue': null, 'static readonly decimal Zero': null, 'static readonly decimal One': null, 'static readonly decimal MinusOne': null,
    } satisfies Members);
  } else {
    for (const name of ['MaxValue', 'MinValue', ...(isFloat(type) ? ['Epsilon', 'NaN', 'PositiveInfinity', 'NegativeInfinity'] : [])]) members[`const ${t} ${name}`] = null;
    if (isFloat(type)) {
      members[`static bool IsNaN(${t} value)`] = ([v]) => Number.isNaN(v);
      members[`static bool IsInfinity(${t} value)`] = ([v]) => v === Infinity || v === -Infinity;
      members[`static bool IsPositiveInfinity(${t} value)`] = ([v]) => v === Infinity;
      members[`static bool IsNegativeInfinity(${t} value)`] = ([v]) => v === -Infinity;
    }
  }
  define(type, { kind: 'struct', zero, interfaces: ['System.IComparable'], help: HELP[type], members });
}

// ---- Math

const abs = (d: Dec): Dec => (d.m < 0n ? decNeg(d) : d);
function floor(d: Dec): Dec {
  const cut = decFromInt(decTruncate(d));
  return decCompare(cut, d) > 0 ? decSub(cut, decFromInt(1)) : cut;
}
function remainder(a: Dec, b: Dec): Dec {
  if (b.m === 0n) return fail('DivideByZeroException', 'Attempted to divide by zero.');
  const s = Math.max(a.s, b.s);
  return { m: (a.m * 10n ** BigInt(s - a.s)) % (b.m * 10n ** BigInt(s - b.s)), s };
}

/** mode 0: the middle goes to the even neighbour, mode 1: away from zero. */
function round(d: Dec, places: number, mode: number): Dec {
  if (places < 0 || places > 28) return fail('ArgumentOutOfRangeException', 'Decimal can only round to between 0 and 28 digits of precision.', 'decimals');
  if (d.s <= places) return d;
  // decRound goes away from zero.
  if (mode === 1) return decRound(d, places);
  const unit = 10n ** BigInt(d.s - places);
  const isNegative = d.m < 0n;
  const m = isNegative ? -d.m : d.m;
  const rest = m % unit;
  let q = m / unit;
  if (rest * 2n > unit || (rest * 2n === unit && q % 2n === 1n)) q++;
  return { m: isNegative ? -q : q, s: places };
}

function roundFloat(v: number, places: number, mode: number): number {
  if (places < 0 || places > 15) return fail('ArgumentOutOfRangeException', 'Rounding digits must be between 0 and 15, inclusive.', 'digits');
  if (!Number.isFinite(v) || Math.abs(v) >= 1e16) return v;
  // As .NET Framework does it: v * 10^places, rounded, divided again.
  const power = 10 ** places;
  const x = v * power;
  const cut = Math.trunc(x);
  const rest = Math.abs(x - cut);
  if (mode === 1) return (rest >= 0.5 ? cut + Math.sign(x) : cut) / power;
  return (rest > 0.5 || (rest === 0.5 && cut % 2 !== 0) ? cut + Math.sign(x) : cut) / power;
}

const math: Members = {
  'const double PI': null,
  'const double E': null,
  'static decimal Round(decimal d)': ([d]) => round(d, 0, 0),
  'static decimal Round(decimal d, int decimals)': ([d, n]) => round(d, n, 0),
  'static decimal Round(decimal d, MidpointRounding mode)': ([d, mode]) => round(d, 0, mode),
  'static decimal Round(decimal d, int decimals, MidpointRounding mode)': ([d, n, mode]) => round(d, n, mode),
  'static double Round(double a)': ([v]) => roundFloat(v, 0, 0),
  'static double Round(double value, int digits)': ([v, n]) => roundFloat(v, n, 0),
  'static double Round(double value, MidpointRounding mode)': ([v, mode]) => roundFloat(v, 0, mode),
  'static double Round(double value, int digits, MidpointRounding mode)': ([v, n, mode]) => roundFloat(v, n, mode),
  'static decimal Floor(decimal d)': ([d]) => floor(d),
  'static double Floor(double d)': ([v]) => Math.floor(v),
  'static decimal Ceiling(decimal d)': ([d]) => decNeg(floor(decNeg(d))),
  'static double Ceiling(double a)': ([v]) => Math.ceil(v),
  'static decimal Truncate(decimal d)': ([d]) => decFromInt(decTruncate(d)),
  'static double Truncate(double d)': ([v]) => Math.trunc(v),
  'static double Pow(double x, double y)': ([x, y]) => (x === 1 || y === 0 ? unsureNan(x, y, 1) : x ** y),
  'static double Log(double a, double newBase)': ([a, b]) => Math.log(a) / Math.log(b),
  'static double Atan2(double y, double x)': ([y, x]) => Math.atan2(y, x),
  'static double IEEERemainder(double x, double y)': ([x, y]) => nearRemainder(x, y),
  'static int DivRem(int a, int b, out int result)': (given) => {
    const [a, b] = given;
    if (b === 0) fail('DivideByZeroException', 'Attempted to divide by zero.');
    given[2] = a % b;
    return Math.trunc(a / b);
  },
  'static long DivRem(long a, long b, out long result)': (given) => {
    const [a, b] = given;
    if (b === 0n) fail('DivideByZeroException', 'Attempted to divide by zero.');
    given[2] = a % b;
    return a / b;
  },
  'static long BigMul(int a, int b)': ([a, b]) => BigInt(a) * BigInt(b),
};
/** What is left after the nearest whole number of times, and after the even one in the middle. */
function nearRemainder(x: number, y: number): number {
  const rest = x % y;
  if (Number.isNaN(rest) || rest === 0) return rest;
  const other = rest - Math.abs(y) * Math.sign(x);
  if (Math.abs(other) !== Math.abs(rest)) return Math.abs(other) < Math.abs(rest) ? other : rest;
  return Math.trunc(x / y) % 2 === 0 ? rest : other;
}
const unsureNan = (x: number, y: number, value: number): number => (Number.isNaN(x) || Number.isNaN(y) ? unsupported('Pow with NaN') : value);
for (const name of ['Sqrt', 'Exp', 'Log', 'Log10', 'Sin', 'Cos', 'Tan', 'Asin', 'Acos', 'Atan', 'Sinh', 'Cosh', 'Tanh'] as const) {
  const run = Math[name.toLowerCase() as 'sqrt'];
  math[`static double ${name}(double ${name === 'Sin' || name === 'Cos' || name === 'Tan' ? 'a' : 'd'})`] = ([v]) => run(v);
}
for (const type of [...WHOLE, ...REAL]) {
  const t = type.slice(7);
  const isSmaller = (a: Data, b: Data): boolean => (type === 'System.Decimal' ? decCompare(a, b) < 0 : a < b);
  math[`static ${t} Max(${t} val1, ${t} val2)`] = ([a, b]) => (Number.isNaN(a) ? a : isSmaller(a, b) || Number.isNaN(b) ? b : a);
  math[`static ${t} Min(${t} val1, ${t} val2)`] = ([a, b]) => (Number.isNaN(a) ? a : isSmaller(b, a) || Number.isNaN(b) || (type === 'System.Decimal' && !isSmaller(a, b)) ? b : a);
  if (/^U|^Byte/.test(t)) continue;
  math[`static ${t} Abs(${t} value)`] = ([v]) => {
    if (type === 'System.Decimal') return abs(v);
    if (isFloat(type)) return Math.abs(v);
    const value = BigInt(v);
    if (value < 0n && !fitsIn(-value, type)) fail('OverflowException', 'Negating the minimum value of a twos complement number is invalid.');
    return fitWhole(value < 0n ? -value : value, type);
  };
  math[`static int Sign(${t} value)`] = ([v]) => {
    if (type === 'System.Decimal') return decCompare(v, DEC_ZERO);
    if (Number.isNaN(v)) return fail('ArithmeticException', 'Function does not accept floating point Not-a-Number values.');
    return v > 0 ? 1 : v < 0 ? -1 : 0;
  };
}
define('System.Math', { kind: 'static', help: 'Calculations: Abs, Max, Min, Round, Floor, Pow, Sqrt and others.', members: math });

// ---- Convert

const whole = (value: bigint, type: string): Data => (fitsIn(value, type) ? fitWhole(value, type) : tooLarge(type));

/** A number as another type of numbers. Convert rounds, and an exact half goes to the even neighbour. */
function convert(v: Data, from: string, to: string): Data {
  if (from === 'System.Boolean') return convert(v ? 1 : 0, 'System.Int32', to);
  if (isWholeType(to)) {
    if (isWholeType(from)) return whole(BigInt(v), to);
    if (from === 'System.Decimal') return whole(decTruncate(round(v, 0, 0)), to);
    return Number.isFinite(v) && Math.abs(v) < 2 ** 65 ? whole(BigInt(roundFloat(v, 0, 0)), to) : tooLarge(to);
  }
  return decimal(() => toNumberType(v, from, to));
}

const radix = (base: number): number => ([2, 8, 10, 16].includes(base) ? base : fail('ArgumentException', 'Invalid Base.'));

function fromRadix(text: string | null, base: number, type: string): Data {
  radix(base);
  if (text === null) return fitWhole(0n, type);
  if (base === 10) return parse(text, type);
  const digits = base === 16 ? text.replace(/^0[xX]/, '') : text;
  if (digits === '') return fail('ArgumentOutOfRangeException', 'Index was out of range. Must be non-negative and less than the size of the collection.', 'startIndex');
  if (![...digits].every((c) => parseInt(c, 36) < base)) return fail('FormatException', /^[0-9a-z]/i.test(digits) && parseInt(digits[0], 36) < base ? 'Additional non-parsable characters are at the end of the string.' : 'Could not find any recognizable digits.');
  const value = [...digits].reduce((n, c) => n * BigInt(base) + BigInt(parseInt(c, 36)), 0n);
  const bits = type.endsWith('64') ? 64n : type.endsWith('32') ? 32n : type.endsWith('16') ? 16n : 8n;
  return value >> bits ? tooLarge(type) : fitWhole(value, type);
}

function toRadix(v: number | bigint, base: number, bits: number): string {
  radix(base);
  return base === 10 ? String(v) : BigInt.asUintN(bits, BigInt(v)).toString(base);
}

/** Convert.ToInt32(object) and the like. */
function convertAny(v: Clr | null, to: string, context: Context): Data {
  if (v === null) return clrType(to)!.zero;
  if (v.c === to) return v.v;
  if (v.c === 'System.String') return parse(v.v, to, 'value');
  if (isNumberType(v.c) || v.c === 'System.Boolean') return convert(v.v, v.c, to);
  if (v.c === '$enum' || clrType(v.c)?.kind === 'enum') return convert(v.v, 'System.Int32', to);
  if (v.c === 'System.Char' && isWholeType(to)) return whole(BigInt((v.v as string).charCodeAt(0)), to);
  if (v.c.startsWith('$')) return unsupported(`${show(v, context)} as a ${to}`);
  return fail('InvalidCastException', v.c === 'System.DateTime' ? `Invalid cast from 'DateTime' to '${shortNameOf(to)}'.` : 'Unable to cast object of type \'' + v.c + '\' to type \'System.IConvertible\'.');
}

const toText = (v: Clr | null, context: Context, provider?: Clr | null): string => show(v, context, null, cultureOf(context, provider));
function base64(list: number[]): string {
  let text = '';
  for (let i = 0; i < list.length; i += 8192) text += String.fromCharCode(...list.slice(i, i + 8192));
  return btoa(text);
}
const convertMembers: Members = {
  'static string ToBase64String(byte[] inArray)': ([a]) => (a === null ? missing('inArray') : base64(bytesOf(a))),
  'static byte[] FromBase64String(string s)': ([s]) => {
    if (s === null) missing('s');
    const plain = (s as string).replace(/[ \t\r\n]/g, '');
    if (plain.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(plain)) fail('FormatException', plain.length % 4 ? 'Invalid length for a Base-64 char array or string.' : 'The input is not a valid Base-64 string as it contains a non-base 64 character, more than two padding characters, or an illegal character among the padding characters. ');
    return bytes(Array.from(atob(plain), (c) => c.charCodeAt(0)));
  },
  'static string ToString(string value)': ([v]) => v,
  'static string ToString(object value)': ([v], context) => toText(v, context),
  'static string ToString(object value, IFormatProvider provider)': ([v, provider], context) => toText(v, context, provider),
  'static string ToString(DateTime value)': ([v], context) => toText({ c: 'System.DateTime', v }, context),
  'static string ToString(char value)': ([v]) => v,
  'static string ToString(int value, int toBase)': ([v, base]) => toRadix(v, base, 32),
  'static string ToString(long value, int toBase)': ([v, base]) => toRadix(v, base, 64),
  'static string ToString(byte value, int toBase)': ([v, base]) => toRadix(v, base, 8),
  'static string ToString(short value, int toBase)': ([v, base]) => toRadix(v, base, 16),
  'static char ToChar(string value)': ([v]) => (v === null ? missing('value') : v.length === 1 ? v : fail('FormatException', 'String must be exactly one character long.')),
  'static char ToChar(char value)': ([v]) => v,
  'static bool ToBoolean(string value)': ([v]) => (v === null ? false : ({ true: true, false: false }[v.trim().toLowerCase() as 'true'] ?? fail('FormatException', 'String was not recognized as a valid Boolean.'))),
  'static bool ToBoolean(bool value)': ([v]) => v,
  'static bool ToBoolean(object value)': ([v], context) => (v === null ? false : v.c === 'System.Boolean' ? v.v : v.c === 'System.String' ? ({ true: true, false: false }[(v.v as string).trim().toLowerCase() as 'true'] ?? fail('FormatException', 'String was not recognized as a valid Boolean.')) : decCompare(convertAny(v, 'System.Decimal', context), DEC_ZERO) !== 0),
  'static DateTime ToDateTime(string value)': ([v]) => (v === null ? { t: 0n, k: 0 } : (readDate(v) ?? fail('FormatException', 'String was not recognized as a valid DateTime.'))),
  'static DateTime ToDateTime(DateTime value)': ([v]) => v,
  'static bool IsDBNull(object value)': ([v]) => v !== null && v.c === 'System.DBNull',
};
for (const from of [...WHOLE, ...REAL, 'System.Boolean']) {
  const f = from.slice(7);
  if (from !== 'System.Boolean') {
    convertMembers[`static bool ToBoolean(${f} value)`] = ([v]) => (from === 'System.Decimal' ? v.m !== 0n : Number(v) !== 0);
    if (isWholeType(from)) convertMembers[`static char ToChar(${f} value)`] = ([v]) => String.fromCharCode(Number(whole(BigInt(v), 'System.UInt16')));
  }
  convertMembers[`static string ToString(${f} value)`] = ([v], context) => toText({ c: from, v }, context);
  convertMembers[`static string ToString(${f} value, IFormatProvider provider)`] = ([v, provider], context) => toText({ c: from, v }, context, provider);
}
for (const to of [...WHOLE, ...REAL]) {
  const t = to.slice(7);
  const add = (from: string, more: string, run: Members[string]): void => void (convertMembers[`static ${t} To${t}(${from} value${more})`] = run);
  add('string', '', ([v]) => (v === null ? clrType(to)!.zero : parse(v, to)));
  add('string', ', IFormatProvider provider', ([v]) => (v === null ? clrType(to)!.zero : parse(v, to)));
  add('object', '', ([v], context) => convertAny(v, to, context));
  for (const from of [...WHOLE, ...REAL, 'System.Boolean']) add(from.slice(7), '', ([v]) => convert(v, from, to));
  if (!isWholeType(to)) continue;
  add('char', '', ([v]) => whole(BigInt((v as string).charCodeAt(0)), to));
  add('string', ', int fromBase', ([v, base]) => fromRadix(v, base, to));
}
define('System.Convert', { kind: 'static', help: 'Turns values into other types: ToString, ToInt32, ToDecimal, ToChar and others.', members: convertMembers });

// ---- Random

/** The numbers that .NET Framework makes for a start value: the subtractive method of Knuth, in the form of its source. */
function seeded(seed: number): { list: number[]; a: number; b: number } {
  const list = new Array<number>(56).fill(0);
  const max = 2147483647;
  let mj = 161803398 - (seed === -2147483648 ? max : Math.abs(seed));
  list[55] = mj;
  let mk = 1;
  for (let i = 1; i < 55; i++) {
    const at = (21 * i) % 55;
    list[at] = mk;
    mk = mj - mk;
    if (mk < 0) mk += max;
    mj = list[at];
  }
  for (let k = 1; k < 5; k++) {
    for (let i = 1; i < 56; i++) {
      list[i] = (list[i] - list[1 + ((i + 30) % 55)]) | 0;
      if (list[i] < 0) list[i] += max;
    }
  }
  return { list, a: 0, b: 21 };
}

function sample(o: Clr): number {
  const s = o.v as ReturnType<typeof seeded>;
  if (++s.a >= 56) s.a = 1;
  if (++s.b >= 56) s.b = 1;
  let n = (s.list[s.a] - s.list[s.b]) | 0;
  if (n === 2147483647) n--;
  if (n < 0) n += 2147483647;
  s.list[s.a] = n;
  return n;
}
const part = (o: Clr): number => sample(o) * (1 / 2147483647);

define('System.Random', {
  help: 'Makes random numbers. With a start value, they are the same each time.',
  members: {
    'new()': () => ({ c: 'System.Random', v: seeded(Math.floor(Math.random() * 2147483647)) }),
    'new(int Seed)': ([seed]) => ({ c: 'System.Random', v: seeded(seed) }),
    'int Next()': ([o]) => sample(o),
    'int Next(int maxValue)': ([o, max]) => (max < 0 ? fail('ArgumentOutOfRangeException', "'maxValue' must be greater than zero.", 'maxValue') : Math.trunc(part(o) * max)),
    'int Next(int minValue, int maxValue)': ([o, min, max]) => (min > max ? fail('ArgumentOutOfRangeException', "'minValue' cannot be greater than maxValue.", 'minValue') : max - min <= 2147483647 ? Math.trunc(part(o) * (max - min)) + min : unsupported('a random number from such a large range')),
    'double NextDouble()': ([o]) => part(o),
    'void NextBytes(byte[] buffer)': ([o, buffer]) => void (buffer.v.items = buffer.v.items.map(() => ({ c: 'System.Byte', v: sample(o) % 256 }))),
  },
});

export { convertAny, decFromNumber, tooLarge };
