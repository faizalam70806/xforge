// System.DateTime, TimeSpan and DateTimeOffset. The clock of the playground runs in UTC, as that of an F&O environment does.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.datetime and system.timespan.

import { unsupported, type Context } from '../../runtime.ts';
import { dateParts, formatDate, readDate, readDateExact, readSpan, ticksOf, TICKS_PER_DAY, type DateParts } from '../format.ts';
import { define, defineEnum, type Clr, type Data, type Members } from '../types.ts';
import { DAY, fail, LOCAL, missing, SECOND, TICKS_1900, UNSPECIFIED, UNSURE, UTC, type DateData } from '../values.ts';
import { cultureOf, ofRange, show } from './shared.ts';

defineEnum('System.DayOfWeek', { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 }, 'The days of the week. Sunday is 0.');
defineEnum('System.DateTimeKind', { Unspecified: 0, Utc: 1, Local: 2 }, 'Says if a DateTime is meant in UTC or in the time of the computer.');

const MS = 10_000n;
const MINUTE = 60n * SECOND;
const HOUR = 60n * MINUTE;
const FIRST = 0n;
const LAST = 3_155_378_975_999_999_999n;
const NOT_A_DATE = 'String was not recognized as a valid DateTime.';

const compare = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
const minus = (a: { t: bigint }, b: { t: bigint }): bigint => a.t - b.t;
const NO_RESULT = 'The added or subtracted value results in an un-representable DateTime.';
const moved = (d: DateData, t: bigint, param = 'value'): DateData => (t < FIRST || t > LAST ? ofRange(param, NO_RESULT) : { t, k: d.k });

/** DateTime.AddDays and the like round to milliseconds. */
function add(d: DateData, value: number, unit: number): DateData {
  const ms = Math.trunc(value * unit + (value >= 0 ? 0.5 : -0.5));
  if (!(Math.abs(ms) < 315_537_897_600_000)) return ofRange('value', 'Value to add was out of range.');
  return moved(d, d.t + BigInt(ms) * MS);
}

function addMonths(d: DateData, months: number): DateData {
  if (Math.abs(months) > 120_000) return ofRange('months', 'Months value must be between +/-120000.');
  const p = dateParts(d.t);
  const index = p.year * 12 + p.month - 1 + months;
  const [year, month] = [Math.floor(index / 12), (index % 12) + 1];
  if (year < 1 || year > 9999) return ofRange('months', NO_RESULT);
  const start = ticksOf(year, month, Math.min(p.day, daysIn(year, month)))!;
  return { t: start + (d.t % TICKS_PER_DAY), k: d.k };
}

/** The days since 30 December 1899, as in Excel. Before that day the hours count forward from the day. */
const OA_ZERO = 599_264_352_000_000_000n;
const toOADate = (t: bigint): number => {
  if (t === 0n) return 0;
  const ticks = t < DAY ? t + OA_ZERO : t;
  if (ticks < 31_241_376_000_000_000n) return fail('OverflowException', 'Not a legal OleAut date.');
  let ms = Number((ticks - OA_ZERO) / MS);
  if (ms < 0 && ms % 86_400_000 !== 0) ms -= (86_400_000 + (ms % 86_400_000)) * 2;
  return ms / 86_400_000;
};
const fromOADate = (value: number): bigint => {
  if (!(value < 2_958_466 && value > -657_435)) return fail('ArgumentException', 'Not a legal OleAut date.');
  let ms = Math.trunc(value * 86_400_000 + (value >= 0 ? 0.5 : -0.5));
  if (ms < 0) ms -= (ms % 86_400_000) * 2;
  return OA_ZERO + BigInt(ms) * MS;
};
/** Windows counts from the year 1601. */
const FILE_ZERO = 504_911_232_000_000_000n;
const NO_FILE_TIME = 'Not a valid Win32 FileTime.';
const fileTime = ([d]: DateData[]): bigint => (d.t < FILE_ZERO ? ofRange('time', NO_FILE_TIME) : d.t - FILE_ZERO);

const isLeap = (year: number): boolean => (year < 1 || year > 9999 ? ofRange('year', 'Year must be between 1 and 9999.') : year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
const daysIn = (year: number, month: number): number =>
  month < 1 || month > 12 ? ofRange('month', 'Month must be between one and twelve.') : month === 2 ? (isLeap(year) ? 29 : 28) : (isLeap(year), [4, 6, 9, 11].includes(month) ? 30 : 31);

function make([year, month, day, hour = 0, minute = 0, second = 0, ms = 0]: number[], k = UNSPECIFIED): DateData {
  const t = ticksOf(year, month, day);
  const wrong = (message: string, param?: string): never => fail('ArgumentOutOfRangeException', message, param);
  if (t === undefined) return wrong('Year, Month, and Day parameters describe an un-representable DateTime.');
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return wrong('Hour, Minute, and Second parameters describe an un-representable DateTime.');
  if (ms < 0 || ms > 999) return wrong('Valid values are between 0 and 999, inclusive.', 'millisecond');
  return { t: ticksOf(year, month, day, hour, minute, second, ms)!, k };
}

const now = ({ host }: Context): bigint => TICKS_1900 + BigInt(host.now?.() ?? Date.now()) * MS + 25_567n * DAY;
const read = (text: string | null, param = 's'): DateData => (text === null ? missing(param) : (readDate(text) ?? fail('FormatException', NOT_A_DATE)));
function exact(text: string | null, format: string | null, provider: Clr | null, context: Context): DateData | undefined {
  if (text === null) return missing('s');
  if (format === null) return missing('format');
  if (text === '') return undefined;
  if (format === '') return fail('FormatException', 'Format specifier was invalid.');
  return readDateExact(text, format, cultureOf(context, provider));
}
const plain = (style: number): void => void (style !== 0 && unsupported('reading a date with a DateTimeStyles other than None'));
const text = (d: DateData, context: Context, format: string | null = null, provider?: Clr | null): string => show({ c: 'System.DateTime', v: d }, context, format, cultureOf(context, provider));
const kindOf = (d: DateData): number => (d.k === UNSURE ? unsupported('the Kind of an utcdatetime that DateTimeUtil made. No source tells it') : d.k);

const part = (name: Exclude<keyof DateParts, 'ticks'>) => ([d]: DateData[]) => dateParts(d.t)[name];
define('System.DateTime', {
  kind: 'struct', zero: { t: 0n, k: 0 } satisfies DateData, interfaces: ['System.IComparable'], help: 'A date with a time, from the year 1 to 9999.',
  members: {
    'new(long ticks)': ([t]) => (t < FIRST || t > LAST ? ofRange('ticks', 'Ticks must be between DateTime.MinValue.Ticks and DateTime.MaxValue.Ticks.') : { t, k: 0 }),
    'new(long ticks, DateTimeKind kind)': ([t, k]) => (t < FIRST || t > LAST ? ofRange('ticks', 'Ticks must be between DateTime.MinValue.Ticks and DateTime.MaxValue.Ticks.') : { t, k }),
    'new(int year, int month, int day)': (given) => make(given),
    'new(int year, int month, int day, int hour, int minute, int second)': (given) => make(given),
    'new(int year, int month, int day, int hour, int minute, int second, DateTimeKind kind)': (given) => make(given.slice(0, 6), given[6]),
    'new(int year, int month, int day, int hour, int minute, int second, int millisecond)': (given) => make(given),
    'new(int year, int month, int day, int hour, int minute, int second, int millisecond, DateTimeKind kind)': (given) => make(given.slice(0, 7), given[7]),
    'static readonly DateTime MinValue': () => ({ t: FIRST, k: 0 }),
    'static readonly DateTime MaxValue': () => ({ t: LAST, k: 0 }),
    'static DateTime Now { get; }': (_, context) => ({ t: now(context), k: LOCAL }),
    'static DateTime UtcNow { get; }': (_, context) => ({ t: now(context), k: UTC }),
    'static DateTime Today { get; }': (_, context) => ({ t: (now(context) / DAY) * DAY, k: LOCAL }),
    'int Year { get; }': part('year'),
    'int Month { get; }': part('month'),
    'int Day { get; }': part('day'),
    'int Hour { get; }': part('hour'),
    'int Minute { get; }': part('minute'),
    'int Second { get; }': part('second'),
    'int Millisecond { get; }': ([d]) => Math.floor(dateParts(d.t).ticks / 10_000),
    'long Ticks { get; }': ([d]) => d.t,
    'DateTime Date { get; }': ([d]) => ({ t: (d.t / DAY) * DAY, k: d.k }),
    'TimeSpan TimeOfDay { get; }': ([d]) => ({ t: d.t % DAY }),
    'DayOfWeek DayOfWeek { get; }': part('weekDay'),
    'int DayOfYear { get; }': ([d]) => Number(d.t / DAY - ticksOf(dateParts(d.t).year, 1, 1)! / DAY) + 1,
    'DateTimeKind Kind { get; }': ([d]) => kindOf(d),
    'DateTime Add(TimeSpan value)': ([d, s]) => moved(d, d.t + s.t),
    'DateTime AddDays(double value)': ([d, n]) => add(d, n, 86_400_000),
    'DateTime AddHours(double value)': ([d, n]) => add(d, n, 3_600_000),
    'DateTime AddMinutes(double value)': ([d, n]) => add(d, n, 60_000),
    'DateTime AddSeconds(double value)': ([d, n]) => add(d, n, 1000),
    'DateTime AddMilliseconds(double value)': ([d, n]) => add(d, n, 1),
    'DateTime AddTicks(long value)': ([d, n]) => moved(d, d.t + n),
    'DateTime AddMonths(int months)': ([d, n]) => addMonths(d, n),
    'DateTime AddYears(int value)': ([d, n]) => (Math.abs(n) > 10_000 ? ofRange('years', 'Years value must be between +/-10000.') : addMonths(d, n * 12)),
    'TimeSpan Subtract(DateTime value)': ([a, b]) => ({ t: a.t - b.t }),
    'DateTime Subtract(TimeSpan value)': ([d, s]) => moved(d, minus(d, s)),
    'DateTime ToUniversalTime()': ([d]) => ({ t: d.t, k: UTC }),
    'DateTime ToLocalTime()': ([d]) => ({ t: d.t, k: LOCAL }),
    'int CompareTo(DateTime value)': ([a, b]) => compare(a.t, b.t),
    'bool Equals(DateTime value)': ([a, b]) => a.t === b.t,
    'string ToString()': ([d], context) => text(d, context),
    'string ToString(string format)': ([d, format], context) => text(d, context, format),
    'string ToString(IFormatProvider provider)': ([d, provider], context) => text(d, context, null, provider),
    'string ToString(string format, IFormatProvider provider)': ([d, format, provider], context) => text(d, context, format, provider),
    'string ToShortDateString()': ([d], context) => text(d, context, 'd'),
    'string ToLongDateString()': ([d], context) => text(d, context, 'D'),
    'string ToShortTimeString()': ([d], context) => text(d, context, 't'),
    'string ToLongTimeString()': ([d], context) => text(d, context, 'T'),
    'double ToOADate()': ([d]) => toOADate(d.t),
    'long ToFileTime()': fileTime,
    'long ToFileTimeUtc()': fileTime,
    'bool IsDaylightSavingTime()': ([d]) => (kindOf(d), false),
    'static DateTime FromOADate(double d)': ([n]) => ({ t: fromOADate(n), k: UNSPECIFIED }),
    'static DateTime FromFileTimeUtc(long fileTime)': ([n]) => (n < 0n || n > LAST - FILE_ZERO ? ofRange('fileTime', NO_FILE_TIME) : { t: n + FILE_ZERO, k: UTC }),
    'static int Compare(DateTime t1, DateTime t2)': ([a, b]) => compare(a.t, b.t),
    'static bool Equals(DateTime t1, DateTime t2)': ([a, b]) => a.t === b.t,
    'static int DaysInMonth(int year, int month)': ([year, month]) => daysIn(year, month),
    'static bool IsLeapYear(int year)': ([year]) => isLeap(year),
    'static DateTime SpecifyKind(DateTime value, DateTimeKind kind)': ([d, k]) => ({ t: d.t, k }),
    'static DateTime Parse(string s)': ([s]) => read(s),
    'static DateTime Parse(string s, IFormatProvider provider)': ([s]) => read(s),
    'static DateTime Parse(string s, IFormatProvider provider, System.Globalization.DateTimeStyles styles)': ([s, , style]) => (plain(style), read(s)),
    'static bool TryParse(string s, out DateTime result)': (given) => {
      const d = given[0] === null ? undefined : readDate(given[0]);
      given[1] = d ?? { t: 0n, k: 0 };
      return d !== undefined;
    },
    'static bool TryParse(string s, IFormatProvider provider, System.Globalization.DateTimeStyles styles, out DateTime result)': (given) => {
      plain(given[2]);
      const d = given[0] === null ? undefined : readDate(given[0]);
      given[3] = d ?? { t: 0n, k: 0 };
      return d !== undefined;
    },
    'static DateTime ParseExact(string s, string format, IFormatProvider provider)': ([s, format, provider], context) => exact(s, format, provider, context) ?? fail('FormatException', NOT_A_DATE),
    'static DateTime ParseExact(string s, string format, IFormatProvider provider, System.Globalization.DateTimeStyles style)': ([s, format, provider, style], context) => (plain(style), exact(s, format, provider, context) ?? fail('FormatException', NOT_A_DATE)),
    'static bool TryParseExact(string s, string format, IFormatProvider provider, System.Globalization.DateTimeStyles style, out DateTime result)': (given, context) => {
      plain(given[3]);
      const d = given[0] === null || !given[1] ? undefined : exact(given[0], given[1], given[2], context);
      given[4] = d ?? { t: 0n, k: 0 };
      return d !== undefined;
    },
    'static DateTime op_Addition(DateTime d, TimeSpan t)': ([d, s]) => moved(d, d.t + s.t, 't'),
    'static DateTime op_Subtraction(DateTime d, TimeSpan t)': ([d, s]) => moved(d, minus(d, s), 't'),
    'static TimeSpan op_Subtraction(DateTime d1, DateTime d2)': ([a, b]) => ({ t: a.t - b.t }),
  },
});
defineEnum('System.Globalization.DateTimeStyles', { None: 0, AllowLeadingWhite: 1, AllowTrailingWhite: 2, AllowInnerWhite: 4, AllowWhiteSpaces: 7, NoCurrentDateDefault: 8, AdjustToUniversal: 16, AssumeLocal: 32, AssumeUniversal: 64, RoundtripKind: 128 }, 'How exact a text has to be to become a date.', { isFlags: true });

// ---- TimeSpan

const [LEAST, MOST] = [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n];
const TOO_LONG = 'TimeSpan overflowed because the duration is too long.';
const span = (t: bigint, message = TOO_LONG): { t: bigint } => (t < LEAST || t > MOST ? fail('OverflowException', message) : { t });

function interval(value: number, unit: number): { t: bigint } {
  if (Number.isNaN(value)) return fail('ArgumentException', 'TimeSpan does not accept floating point Not-a-Number values.');
  const ms = value * unit + (value >= 0 ? 0.5 : -0.5);
  if (ms > 922_337_203_685_477 || ms < -922_337_203_685_477) return fail('OverflowException', TOO_LONG);
  return { t: BigInt(Math.trunc(ms)) * MS };
}
const made = (days: number, hours: number, minutes: number, seconds: number, ms = 0): { t: bigint } => {
  const total = (BigInt(days) * 86_400n + BigInt(hours) * 3600n + BigInt(minutes) * 60n + BigInt(seconds)) * 1000n + BigInt(ms);
  return total > 922_337_203_685_477n || total < -922_337_203_685_477n ? fail('ArgumentOutOfRangeException', TOO_LONG) : { t: total * MS };
};
const spanText = (s: Data, context: Context, format: string | null = null): string => show({ c: 'System.TimeSpan', v: s }, context, format);
const readTime = (s: string | null): { t: bigint } => (s === null ? missing('input') : { t: readSpan(s) ?? fail('FormatException', 'String was not recognized as a valid TimeSpan.') });

const spans: Members = {
  'new(long ticks)': ([t]) => ({ t }),
  'new(int hours, int minutes, int seconds)': ([h, m, s]) => made(0, h, m, s),
  'new(int days, int hours, int minutes, int seconds)': ([d, h, m, s]) => made(d, h, m, s),
  'new(int days, int hours, int minutes, int seconds, int milliseconds)': ([d, h, m, s, ms]) => made(d, h, m, s, ms),
  'static readonly TimeSpan Zero': () => ({ t: 0n }),
  'static readonly TimeSpan MinValue': () => ({ t: LEAST }),
  'static readonly TimeSpan MaxValue': () => ({ t: MOST }),
  'const long TicksPerDay': null, 'const long TicksPerHour': null, 'const long TicksPerMinute': null, 'const long TicksPerSecond': null, 'const long TicksPerMillisecond': null,
  'long Ticks { get; }': ([s]) => s.t,
  'int Days { get; }': ([s]) => Number(s.t / DAY),
  'int Hours { get; }': ([s]) => Number((s.t / HOUR) % 24n),
  'int Minutes { get; }': ([s]) => Number((s.t / MINUTE) % 60n),
  'int Seconds { get; }': ([s]) => Number((s.t / SECOND) % 60n),
  'int Milliseconds { get; }': ([s]) => Number((s.t / MS) % 1000n),
  'double TotalDays { get; }': ([s]) => Number(s.t) * (1 / Number(DAY)),
  'double TotalHours { get; }': ([s]) => Number(s.t) * (1 / Number(HOUR)),
  'double TotalMinutes { get; }': ([s]) => Number(s.t) * (1 / Number(MINUTE)),
  'double TotalSeconds { get; }': ([s]) => Number(s.t) * (1 / Number(SECOND)),
  'double TotalMilliseconds { get; }': ([s]) => Number(s.t) * (1 / Number(MS)),
  'TimeSpan Add(TimeSpan ts)': ([a, b]) => span(a.t + b.t),
  'TimeSpan Subtract(TimeSpan ts)': ([a, b]) => span(minus(a, b)),
  'TimeSpan Negate()': ([s]) => span(-(s.t as bigint), 'Negating the minimum value of a twos complement number is invalid.'),
  'TimeSpan Duration()': ([s]) => span((s.t < 0n ? -s.t : s.t) as bigint, 'The duration cannot be returned for TimeSpan.MinValue because the absolute value of TimeSpan.MinValue exceeds the value of TimeSpan.MaxValue.'),
  'int CompareTo(TimeSpan value)': ([a, b]) => compare(a.t, b.t),
  'bool Equals(TimeSpan obj)': ([a, b]) => a.t === b.t,
  'string ToString()': ([s], context) => spanText(s, context),
  'string ToString(string format)': ([s, format], context) => spanText(s, context, format),
  'static int Compare(TimeSpan t1, TimeSpan t2)': ([a, b]) => compare(a.t, b.t),
  'static TimeSpan FromTicks(long value)': ([t]) => ({ t }),
  'static TimeSpan Parse(string s)': ([s]) => readTime(s),
  'static bool TryParse(string s, out TimeSpan result)': (given) => {
    const t = given[0] === null ? undefined : readSpan(given[0]);
    given[1] = { t: t ?? 0n };
    return t !== undefined;
  },
  'static TimeSpan op_Addition(TimeSpan t1, TimeSpan t2)': ([a, b]) => span(a.t + b.t),
  'static TimeSpan op_Subtraction(TimeSpan t1, TimeSpan t2)': ([a, b]) => span(minus(a, b)),
};
for (const [name, unit] of [['Days', 86_400_000], ['Hours', 3_600_000], ['Minutes', 60_000], ['Seconds', 1000], ['Milliseconds', 1]] as const) spans[`static TimeSpan From${name}(double value)`] = ([n]) => interval(n, unit);
define('System.TimeSpan', { kind: 'struct', zero: { t: 0n }, interfaces: ['System.IComparable'], help: 'A length of time, such as 2 days and 3 hours.', members: spans });

// ---- DateTimeOffset

/** t: the ticks in UTC, o: the distance from UTC in ticks. */
interface OffsetData { t: bigint; o: bigint }
const offsetOf = (d: DateData): OffsetData => ({ t: d.t, o: 0n });
const offsetText = (d: OffsetData, format: string | null, context: Context, provider?: Clr | null): string => {
  const minutes = Number(d.o / MINUTE);
  const zone = `${minutes < 0 ? '-' : '+'}${String(Math.trunc(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
  const culture = cultureOf(context, provider);
  if (format === null || format === '') return `${formatDate(d.t + d.o, 0, null, culture)} ${zone}`;
  if (/^[oO]$/.test(format)) return formatDate(d.t + d.o, 0, 'o', culture) + zone;
  if (/^[dDtTfFgGmMyYs]$/.test(format)) return formatDate(d.t + d.o, 0, format, culture);
  if (format.length === 1 || /[zK]/.test(format)) return unsupported(`the format ${format} for a DateTimeOffset`);
  return formatDate(d.t + d.o, 0, format, culture);
};
const wholeMinutes = (s: { t: bigint }): void => void (s.t % MINUTE !== 0n && fail('ArgumentException', 'Offset must be specified in whole minutes.', 'offset'));
const offsetAt = (d: DateData, s: { t: bigint }): OffsetData => {
  if (s.t > 14n * HOUR || s.t < -14n * HOUR) ofRange('offset', 'Offset must be within plus or minus 14 hours.');
  if (d.t - s.t < FIRST || d.t - s.t > LAST) ofRange('offset', 'The UTC time represented when the offset is applied must be between year 0 and 10,000.');
  return { t: d.t - s.t, o: s.t };
};
const offsetPart = (name: Exclude<keyof DateParts, 'ticks'>) => ([d]: OffsetData[]) => dateParts(d.t + d.o)[name];
define('System.DateTimeOffset', {
  kind: 'struct', zero: { t: 0n, o: 0n } satisfies OffsetData, interfaces: ['System.IComparable'], help: 'A date with a time and its distance from UTC.',
  members: {
    'new(DateTime dateTime)': ([d]) => offsetOf(d),
    'new(DateTime dateTime, TimeSpan offset)': ([d, s]) => {
      wholeMinutes(s);
      if (d.k !== UNSPECIFIED && s.t !== 0n) fail('ArgumentException', d.k === UTC ? 'The UTC Offset for Utc DateTime instances must be 0.' : 'The UTC Offset of the local dateTime parameter does not match the offset argument.', 'offset');
      return offsetAt(d, s);
    },
    'new(int year, int month, int day, int hour, int minute, int second, TimeSpan offset)': (given) => {
      wholeMinutes(given[6]);
      return offsetAt(make(given.slice(0, 6)), given[6]);
    },
    'static readonly DateTimeOffset MinValue': () => ({ t: FIRST, o: 0n }),
    'static readonly DateTimeOffset MaxValue': () => ({ t: LAST, o: 0n }),
    'static DateTimeOffset Now { get; }': (_, context) => ({ t: now(context), o: 0n }),
    'static DateTimeOffset UtcNow { get; }': (_, context) => ({ t: now(context), o: 0n }),
    'static DateTimeOffset op_Implicit(DateTime dateTime)': ([d]) => offsetOf(d),
    'static DateTimeOffset FromUnixTimeSeconds(long seconds)': ([s]) => ({ t: 621_355_968_000_000_000n + s * SECOND, o: 0n }),
    'static DateTimeOffset FromUnixTimeMilliseconds(long milliseconds)': ([s]) => ({ t: 621_355_968_000_000_000n + s * MS, o: 0n }),
    'long ToUnixTimeSeconds()': ([d]) => (d.t - 621_355_968_000_000_000n - ((((d.t - 621_355_968_000_000_000n) % SECOND) + SECOND) % SECOND)) / SECOND,
    'long ToUnixTimeMilliseconds()': ([d]) => (d.t - 621_355_968_000_000_000n - ((((d.t - 621_355_968_000_000_000n) % MS) + MS) % MS)) / MS,
    'DateTime DateTime { get; }': ([d]) => ({ t: d.t + d.o, k: 0 }),
    'DateTime UtcDateTime { get; }': ([d]) => ({ t: d.t, k: UTC }),
    'DateTime LocalDateTime { get; }': ([d]) => ({ t: d.t, k: LOCAL }),
    'DateTime Date { get; }': ([d]) => ({ t: ((d.t + d.o) / DAY) * DAY, k: 0 }),
    'TimeSpan Offset { get; }': ([d]) => ({ t: d.o }),
    'TimeSpan TimeOfDay { get; }': ([d]) => ({ t: (d.t + d.o) % DAY }),
    'long Ticks { get; }': ([d]) => d.t + d.o,
    'int Year { get; }': offsetPart('year'),
    'int Month { get; }': offsetPart('month'),
    'int Day { get; }': offsetPart('day'),
    'int Hour { get; }': offsetPart('hour'),
    'int Minute { get; }': offsetPart('minute'),
    'int Second { get; }': offsetPart('second'),
    'DayOfWeek DayOfWeek { get; }': offsetPart('weekDay'),
    'DateTimeOffset ToOffset(TimeSpan offset)': ([d, s]) => (s.t % MINUTE !== 0n || s.t > 14n * HOUR || s.t < -14n * HOUR ? unsupported('this distance from UTC') : { t: d.t, o: s.t }),
    'DateTimeOffset ToUniversalTime()': ([d]) => ({ t: d.t, o: 0n }),
    'DateTimeOffset AddDays(double days)': ([d, n]) => ({ t: add({ t: d.t, k: 0 }, n, 86_400_000).t, o: d.o }),
    'DateTimeOffset AddHours(double hours)': ([d, n]) => ({ t: add({ t: d.t, k: 0 }, n, 3_600_000).t, o: d.o }),
    'DateTimeOffset AddMinutes(double minutes)': ([d, n]) => ({ t: add({ t: d.t, k: 0 }, n, 60_000).t, o: d.o }),
    'DateTimeOffset AddSeconds(double seconds)': ([d, n]) => ({ t: add({ t: d.t, k: 0 }, n, 1000).t, o: d.o }),
    'TimeSpan Subtract(DateTimeOffset value)': ([a, b]) => ({ t: a.t - b.t }),
    'int CompareTo(DateTimeOffset other)': ([a, b]) => compare(a.t, b.t),
    'bool Equals(DateTimeOffset other)': ([a, b]) => a.t === b.t,
    'string ToString()': ([d], context) => offsetText(d, null, context),
    'string ToString(string format)': ([d, format], context) => offsetText(d, format, context),
    'string ToString(string format, IFormatProvider provider)': ([d, format, provider], context) => offsetText(d, format, context, provider),
    'static DateTimeOffset Parse(string input)': null,
  },
});

