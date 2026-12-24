// Date and time functions.

import { addMonths, DAY_NAMES, DAY_SECONDS, dayNumber, daysInMonth, isoText, isoWeek, MAX_DATE, MONTH_NAMES, secondsNow, timeText, two, weekDay, ymd } from '../dates.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { unsupported, type Context, type Value } from '../runtime.ts';
import { DATE, INT, INT64, STR, UTCDATETIME, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';

const int = (v: Value): number => v as number;
/** The day on which the clock of a computer starts. */
const UNIX_DAY = dayNumber(1970, 1, 1)!;
const enumType = (name: string): Type => ({ k: 'enum', name });
const { DateDay, DateMonth, DateYear, DateSeparator, DateFlags, TimeSeparator, TimeFormat } = SYSTEM_ENUM;

function clock({ host }: Context): Date {
  return new Date(host.now?.() ?? Date.now());
}

/** The date on the computer of the user. */
function today(context: Context): number {
  const now = clock(context);
  return dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate())!;
}

/** The order of day (1), month (2) and year (3): 321 is year, month, day. */
function sequenceOf(sequence: number): number[] {
  const digits = [...String(sequence)].map(Number);
  if ([...digits].sort().join('') !== '123') unsupported(`the order ${sequence} for a date. Use the digits 1 (day), 2 (month) and 3 (year)`);
  return digits;
}

/** The date in a text, or the empty date when the text holds none (reference, str2Date). */
export function parseDate(text: string, sequence: number): number {
  const order = sequenceOf(sequence);
  const parts = text.trim().split(/[^0-9A-Za-z]+/);
  if (parts.length !== 3) return 0;
  const [day, month, year] = [1, 2, 3].map((part) => parts[order.indexOf(part)]);
  const named = MONTH_NAMES.findIndex((name) => month.length >= 3 && name.toLowerCase().startsWith(month.toLowerCase())) + 1;
  if (!/^\d{1,2}$/.test(day) || !/^\d{4}$/.test(year) || !(named || /^\d{1,2}$/.test(month))) return 0;
  const date = dayNumber(Number(year), named || Number(month), Number(day)) ?? 0;
  return date < 0 || date > MAX_DATE ? 0 : date;
}

/** The seconds since midnight, or -1. */
export function parseTime(text: string): number {
  const match = /^\s*(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*(am|pm)?\s*$/i.exec(text);
  if (!match) return -1;
  let hour = Number(match[1]);
  const [minute, second] = [Number(match[2]), Number(match[3] ?? 0)];
  const half = match[4]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return -1;
    hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  }
  return hour > 23 || minute > 59 || second > 59 ? -1 : hour * 3600 + minute * 60 + second;
}

const SEPARATORS = new Map([
  [DateSeparator.None, ''], [DateSeparator.Space, ' '], [DateSeparator.Dot, '.'], [DateSeparator.Hyphen, '-'], [DateSeparator.Slash, '/'],
]);

/** A function with a date as its only value. */
function ofDate(name: string, returns: Type, help: string, run: (date: number) => Value): Builtin {
  return {
    name,
    params: params(['date', DATE]),
    returns,
    help,
    run: ([d]) => (int(d) === 0 ? unsupported(`${name} for the empty date`) : run(int(d))),
  };
}

/** A part of a utcdatetime. */
function ofDateTime(name: string, returns: Type, help: string, run: (value: number) => Value): Builtin {
  return { name, cls: 'DateTimeUtil', params: params(['_time', UTCDATETIME]), returns, help, run: ([u]) => run(int(u)) };
}

function add(name: string, seconds: number, help: string): Builtin {
  return {
    name,
    cls: 'DateTimeUtil',
    params: params(['_time', UTCDATETIME], ['_count', INT]),
    returns: UTCDATETIME,
    help,
    run: ([u, n]) => {
      const value = int(u) + int(n) * seconds;
      return int(u) === 0 || value <= 0 || value >= (MAX_DATE + 1) * DAY_SECONDS ? unsupported(`DateTimeUtil::${name} with this result`) : value;
    },
  };
}

/** Moves the date and keeps the time. */
function addCalendar(name: string, months: number, help: string): Builtin {
  return {
    name, cls: 'DateTimeUtil', params: params(['_time', UTCDATETIME], ['_count', INT]), returns: UTCDATETIME, help,
    run: ([u, n]) => {
      if (int(u) === 0) unsupported(`DateTimeUtil::${name} with this result`);
      return addMonths(Math.floor(int(u) / DAY_SECONDS), int(n) * months) * DAY_SECONDS + (int(u) % DAY_SECONDS);
    },
  };
}

const { IntvScale } = SYSTEM_ENUM;

/** The first day of the interval in which a date lies. */
function intervalStart(d: number, scale: number, name: string): number {
  const { year, month } = ymd(d);
  switch (scale) {
    case IntvScale.Day:
      return d;
    case IntvScale.Week:
    case IntvScale.YearWeek:
      return d - weekDay(d) + 1;
    case IntvScale.Month:
    case IntvScale.YearMonth:
      return dayNumber(year, month, 1)!;
    case IntvScale.Quarter:
    case IntvScale.YearQuarter:
      return dayNumber(year, month - ((month - 1) % 3), 1)!;
    case IntvScale.Year:
      return dayNumber(year, 1, 1)!;
    default:
      return unsupported(`${name} with this value of IntvScale. Day, Week, Month, Quarter and Year work`);
  }
}

/** How many intervals lie between two dates, counted by where the intervals begin. */
function intervals(input: number, ref: number, scale: number, name: string): number {
  if (!input || !ref) unsupported(`${name} for the empty date`);
  const [to, from] = [intervalStart(input, scale, name), intervalStart(ref, scale, name)];
  const [a, b] = [ymd(to), ymd(from)];
  const months = (a.year - b.year) * 12 + a.month - b.month;
  if (scale === IntvScale.Day) return to - from;
  if (scale === IntvScale.Week || scale === IntvScale.YearWeek) return (to - from) / 7;
  return scale === IntvScale.Year ? a.year - b.year : scale === IntvScale.Quarter || scale === IntvScale.YearQuarter ? months / 3 : months;
}

const interval = (name: string, returns: Type, help: string, run: (input: number, ref: number, scale: number) => Value): Builtin => ({
  name, params: params(['input_date', DATE], ['ref_date', DATE], ['func', enumType('IntvScale')]), returns, help, run: ([a, b, scale]) => run(int(a), int(b), int(scale)),
});

const INTERVALS: Builtin[] = [
  interval('intvNo', INT, 'Counts the intervals between two dates: intvNo(toDate, fromDate, IntvScale::Month).', (a, b, scale) => intervals(a, b, scale, 'intvNo')),
  interval('intvMax', INT, 'Counts the intervals that a period touches.', (a, b, scale) => intervals(a, b, scale, 'intvMax') + 1),
  interval('intvNorm', DATE, 'Gives the first day of the interval in which the second date lies.', (_, b, scale) => (b ? intervalStart(b, scale, 'intvNorm') : unsupported('intvNorm for the empty date'))),
  {
    name: 'intvName', params: params(['input_date', DATE], ['col', INT], ['func', enumType('IntvScale')]), returns: STR, help: 'Gives the name of the interval that lies so many intervals after the date.',
    run: ([d, n, scale]) => {
      if (int(d) === 0) unsupported('intvName for the empty date');
      if (scale === IntvScale.WeekDay) return DAY_NAMES[weekDay(int(d) + int(n)) - 1].slice(0, 3);
      return scale === IntvScale.Week ? String(isoWeek(int(d) + 7 * int(n))) : unsupported('intvName with this value of IntvScale. WeekDay and Week work');
    },
  },
];

const ALL: Builtin[] = [
  ...INTERVALS,
  { name: 'today', params: [], returns: DATE, help: 'Gives the date of today.', run: (_, context) => today(context) },
  { name: 'systemDateGet', params: [], returns: DATE, help: 'Gives the date of today.', run: (_, context) => today(context) },
  {
    name: 'timeNow',
    params: [],
    returns: INT,
    help: 'Gives the seconds since midnight.',
    run: (_, context) => {
      const now = clock(context);
      return now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    },
  },
  { name: 'dateNull', global: true, params: [], returns: DATE, help: 'Gives the empty date.', run: () => 0 },
  { name: 'utcDateTimeNull', global: true, params: [], returns: UTCDATETIME, help: 'Gives the empty date and time.', run: () => 0 },
  {
    name: 'mkDate',
    params: params(['day', INT], ['month', INT], ['year', INT]),
    returns: DATE,
    help: 'Makes a date from day, month and year. A day that does not exist gives the empty date.',
    run: ([d, m, y]) => {
      const date = dayNumber(int(y), int(m), int(d)) ?? 0;
      return date < 0 || date > MAX_DATE ? 0 : date;
    },
  },
  ofDate('dayOfMth', INT, 'Gives the day of the month, from 1 to 31.', (d) => ymd(d).day),
  ofDate('mthOfYr', INT, 'Gives the month, from 1 to 12.', (d) => ymd(d).month),
  ofDate('year', INT, 'Gives the year.', (d) => ymd(d).year),
  ofDate('dayOfWk', INT, 'Gives the day of the week: Monday is 1, Sunday is 7.', weekDay),
  ofDate('dayOfYr', INT, 'Counts the days since 1 January. 1 January is 1.', (d) => d - dayNumber(ymd(d).year, 1, 1)! + 1),
  ofDate('wkOfYr', INT, 'Gives the week of the year after ISO 8601.', isoWeek),
  ofDate('endMth', DATE, 'Gives the last day of the month.', (d) => d - ymd(d).day + daysInMonth(ymd(d).year, ymd(d).month)),
  ofDate('nextMth', DATE, 'Gives the same day of the next month, or its last day.', (d) => addMonths(d, 1)),
  ofDate('nextQtr', DATE, 'Gives the same day three months later.', (d) => addMonths(d, 3)),
  ofDate('nextYr', DATE, 'Gives the same day of the next year.', (d) => addMonths(d, 12)),
  ofDate('prevMth', DATE, 'Gives the same day of the month before, or its last day.', (d) => addMonths(d, -1)),
  ofDate('prevQtr', DATE, 'Gives the same day three months before.', (d) => addMonths(d, -3)),
  ofDate('prevYr', DATE, 'Gives the same day of the year before.', (d) => addMonths(d, -12)),
  {
    name: 'dayName',
    params: params(['number', INT]),
    returns: STR,
    help: 'Gives the name of a day of the week: 1 is Monday.',
    run: ([n]) => DAY_NAMES[int(n) - 1] ?? unsupported(`dayName for ${int(n)}`),
  },
  {
    name: 'mthName',
    params: params(['number', INT]),
    returns: STR,
    help: 'Gives the name of a month: 1 is January.',
    run: ([n]) => MONTH_NAMES[int(n) - 1] ?? unsupported(`mthName for ${int(n)}`),
  },
  { name: 'date2Num', params: params(['_date', DATE]), returns: INT, help: 'Counts the days since 1 January 1900.', run: ([d]) => d },
  {
    name: 'num2Date',
    params: params(['_days', INT]),
    returns: DATE,
    help: 'Gives the date that lies this number of days after 1 January 1900.',
    // The opposite of date2Num (conformance pG87). The reference is wrong by one day: it says that 366 gives 1 January 1901.
    run: ([n]) => (int(n) >= 365 && int(n) <= MAX_DATE ? n : unsupported(`num2Date for ${int(n)}`)),
  },
  {
    name: 'date2Str',
    params: params(
      ['date', DATE], ['sequence', INT], ['day', enumType('DateDay')], ['separator1', enumType('DateSeparator')],
      ['month', enumType('DateMonth')], ['separator2', enumType('DateSeparator')], ['year', enumType('DateYear')],
      ['flags?', enumType('DateFlags')],
    ),
    returns: STR,
    help: 'Turns a date into text. The order 123 is day, month, year.',
    run: ([d, sequence, dayForm, separator1, monthForm, separator2, yearForm, flags]) => {
      const order = sequenceOf(int(sequence));
      if (flags !== undefined && flags !== DateFlags.None) unsupported('date2Str with DateFlags::FormatAll');
      if (int(d) === 0 || int(d) > MAX_DATE) return '';
      const { day, month, year } = ymd(int(d));
      const days = new Map([[DateDay.None, ''], [DateDay.Digits1or2, String(day)], [DateDay.Digits2, two(day)]]);
      const name = MONTH_NAMES[month - 1];
      const months = new Map([
        [DateMonth.None, ''], [DateMonth.Digits1or2, String(month)], [DateMonth.Digits2, two(month)], [DateMonth.Short, name.slice(0, 3)],
        [DateMonth.Long, name],
      ]);
      const years = new Map([[DateYear.None, ''], [DateYear.Digits2, two(year % 100)], [DateYear.Digits4, String(year)]]);
      const parts = [days.get(int(dayForm)), months.get(int(monthForm)), years.get(int(yearForm))];
      if (parts.includes('')) unsupported('date2Str without the day, the month or the year');
      const [a, b, c] = order.map((part) => parts[part - 1]);
      return `${a}${SEPARATORS.get(int(separator1))}${b}${SEPARATORS.get(int(separator2))}${c}`;
    },
  },
  {
    name: 'str2Date',
    params: params(['_text', STR], ['_sequence', INT]),
    returns: DATE,
    help: 'Reads a date from a text. The order 123 is day, month, year. A wrong text gives the empty date.',
    run: ([t, sequence]) => (t === '' ? 0 : parseDate(t as string, int(sequence))),
  },
  {
    name: 'str2Time',
    params: params(['_text', STR]),
    returns: INT,
    help: 'Reads a time from a text and gives the seconds since midnight, or -1.',
    run: ([t]) => parseTime(t as string),
  },
  {
    name: 'time2Str',
    params: params(['_time', INT], ['_separator', enumType('TimeSeparator')], ['_timeFormat', enumType('TimeFormat')]),
    returns: STR,
    help: 'Turns the seconds since midnight into text.',
    run: ([t, separator, form]) => {
      if (int(t) < 0 || int(t) >= DAY_SECONDS) unsupported(`time2Str for ${int(t)}`);
      const between = new Map([[TimeSeparator.Auto, ':'], [TimeSeparator.Colon, ':'], [TimeSeparator.Dot, '.'], [TimeSeparator.Space, ' ']]);
      return timeText(int(t), between.get(int(separator))!, int(form) === TimeFormat.Hour24);
    },
  },
  {
    name: 'datetime2Str',
    params: params(['datetime', UTCDATETIME], ['flags?', enumType('DateFlags')]),
    returns: STR,
    help: 'Turns a date with time into text.',
    // The reference shows no result of this function, only that the empty value gives an empty text.
    run: ([u]) => (int(u) === 0 ? '' : unsupported('the text form of datetime2Str. Use strFmt or DateTimeUtil::toStr')),
  },
  {
    name: 'str2Datetime',
    params: params(['text', STR], ['sequence', INT]),
    returns: UTCDATETIME,
    help: 'Reads a date with time from a text. The order 321 is year, month, day.',
    run: ([t, sequence]) => {
      const match = /^(.*?)\s+(\d{1,2}:\S+(?:\s*[ap]m)?)$/i.exec((t as string).trim());
      const [date, time] = match ? [parseDate(match[1], int(sequence)), parseTime(match[2])] : [0, -1];
      return date === 0 || time < 0 ? unsupported('str2Datetime for this text') : date * DAY_SECONDS + time;
    },
  },

  {
    name: 'newDateTime',
    cls: 'DateTimeUtil',
    params: params(['_date', DATE], ['_time', INT]),
    returns: UTCDATETIME,
    help: 'Puts a date and the seconds since midnight together.',
    run: ([d, t]) => (int(t) < 0 || int(t) >= DAY_SECONDS ? unsupported(`DateTimeUtil::newDateTime with the time ${int(t)}`) : int(d) * DAY_SECONDS + int(t)),
  },
  {
    name: 'getToday',
    cls: 'DateTimeUtil',
    params: params(['_timezone', enumType('Timezone')]),
    returns: DATE,
    help: 'Gives the date of today in a time zone.',
    run: (_, context) => Math.floor(clock(context).getTime() / 86_400_000) + UNIX_DAY,
  },
  {
    name: 'utcNow',
    cls: 'DateTimeUtil',
    params: [],
    returns: UTCDATETIME,
    help: 'Gives the date and time of now, in UTC.',
    run: (_, context) => secondsNow(clock(context).getTime()),
  },
  {
    name: 'getUserPreferredTimeZone',
    cls: 'DateTimeUtil',
    params: [],
    returns: enumType('Timezone'),
    help: 'Gives the time zone of the user. In the playground this is always UTC.',
    run: () => 0,
  },
  ofDateTime('toStr', STR, 'Turns a date with time into text: 2020-01-02T03:04:05', isoText),
  ofDateTime('year', INT, 'Gives the year.', (u) => ymd(Math.floor(u / DAY_SECONDS)).year),
  ofDateTime('month', INT, 'Gives the month, from 1 to 12.', (u) => ymd(Math.floor(u / DAY_SECONDS)).month),
  ofDateTime('day', INT, 'Gives the day of the month.', (u) => ymd(Math.floor(u / DAY_SECONDS)).day),
  ofDateTime('hour', INT, 'Gives the hour, from 0 to 23.', (u) => Math.floor((u % DAY_SECONDS) / 3600)),
  ofDateTime('minute', INT, 'Gives the minute.', (u) => Math.floor((u % 3600) / 60)),
  ofDateTime('second', INT, 'Gives the second.', (u) => u % 60),
  ofDateTime('date', DATE, 'Gives the date without the time.', (u) => Math.floor(u / DAY_SECONDS)),
  ofDateTime('time', INT, 'Gives the seconds since midnight.', (u) => u % DAY_SECONDS),
  addCalendar('addMonths', 1, 'Adds months. A day that the month does not have becomes its last day.'),
  addCalendar('addYears', 12, 'Adds years.'),
  { name: 'minValue', cls: 'DateTimeUtil', params: [], returns: UTCDATETIME, help: 'Gives the smallest value, which is also the empty one.', run: () => 0 },
  { name: 'maxValue', cls: 'DateTimeUtil', params: [], returns: UTCDATETIME, help: 'Gives the largest value, 31 December 2154 at 23:59:59.', run: () => (MAX_DATE + 1) * DAY_SECONDS - 1 },
  {
    name: 'getSystemDateTime', cls: 'DateTimeUtil', params: [], returns: UTCDATETIME, help: 'Gives the date and time of now, in UTC.',
    run: (_, context) => secondsNow(clock(context).getTime()),
  },
  {
    name: 'getSystemDate', cls: 'DateTimeUtil', params: params(['_timezone', enumType('Timezone')]), returns: DATE, help: 'Gives the date of today in a time zone.',
    run: (_, context) => Math.floor(clock(context).getTime() / 86_400_000) + UNIX_DAY,
  },
  {
    name: 'getTimeNow', cls: 'DateTimeUtil', params: params(['_timezone', enumType('Timezone')]), returns: INT, help: 'Gives the seconds since midnight in a time zone.',
    run: (_, context) => secondsNow(clock(context).getTime()) % DAY_SECONDS,
  },
  { name: 'getCompanyTimeZone', cls: 'DateTimeUtil', params: [], returns: enumType('Timezone'), help: 'Gives the time zone of the company. In the playground this is always UTC.', run: () => 0 },
  {
    name: 'applyTimeZoneOffset', cls: 'DateTimeUtil', params: params(['_time', UTCDATETIME], ['_timezone', enumType('Timezone')]), returns: UTCDATETIME,
    help: 'Moves a time from UTC into a time zone. The playground knows only UTC, so nothing changes.', run: ([u]) => u,
  },
  {
    name: 'removeTimeZoneOffset', cls: 'DateTimeUtil', params: params(['_time', UTCDATETIME], ['_timezone', enumType('Timezone')]), returns: UTCDATETIME,
    help: 'Moves a time from a time zone to UTC. The playground knows only UTC, so nothing changes.', run: ([u]) => u,
  },
  {
    name: 'parse', cls: 'DateTimeUtil', params: params(['_text', STR]), returns: UTCDATETIME, help: 'Reads the form that toStr gives: 2020-01-02T03:04:05',
    run: ([t]) => {
      const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d:\d\d)$/.exec((t as string).trim());
      const date = match ? dayNumber(Number(match[1]), Number(match[2]), Number(match[3])) : undefined;
      const time = match ? parseTime(match[4]) : -1;
      return date === undefined || date < 0 || date > MAX_DATE || time < 0 ? unsupported('DateTimeUtil::parse for this text. Use the form 2020-01-02T03:04:05') : date * DAY_SECONDS + time;
    },
  },
  add('addDays', DAY_SECONDS, 'Adds days.'),
  add('addHours', 3600, 'Adds hours.'),
  add('addMinutes', 60, 'Adds minutes.'),
  add('addSeconds', 1, 'Adds seconds.'),
  {
    name: 'getDifference',
    cls: 'DateTimeUtil',
    params: params(['_time1', UTCDATETIME], ['_time2', UTCDATETIME]),
    returns: INT64,
    help: 'Gives the seconds from the second time to the first.',
    run: ([a, b]) => BigInt(int(a) - int(b)),
  },
];

/** After one of these, nobody knows the Kind of an utcdatetime that becomes a System.DateTime (conformance pL25 and pL33). */
export const DATES = ALL.map((b): Builtin => (b.cls !== 'DateTimeUtil' || b.returns !== UTCDATETIME ? b : {
  ...b,
  run: (given, context) => {
    context.state.net.madeDates = true;
    return b.run(given, context);
  },
}));
