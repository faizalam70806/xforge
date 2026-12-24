// A date is the number of days since 1 January 1900, a utcdatetime the number of seconds since then.
// 0 is the empty value of both, as in X++ (conformance pF16 and pF20).

export interface Ymd {
  year: number;
  month: number;
  day: number;
}

const EPOCH = Date.UTC(1900, 0, 1);
const DAY_MS = 86_400_000;
export const DAY_SECONDS = 86_400;

/** 31 December 2154, the last date of X++. */
export const MAX_DATE = (Date.UTC(2154, 11, 31) - EPOCH) / DAY_MS;

/** The day number, or nothing when this day does not exist. */
export function dayNumber(year: number, month: number, day: number): number | undefined {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return undefined;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (date.getTime() - EPOCH) / DAY_MS;
}

export function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function ymd(day: number): Ymd {
  const date = new Date(EPOCH + day * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** A utcdatetime for the milliseconds that the clock of a computer counts. */
/** The date on the computer of the user. */
export function todayOf(milliseconds = Date.now()): number {
  const now = new Date(milliseconds);
  return dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate())!;
}

export function secondsNow(milliseconds = Date.now()): number {
  return Math.floor(milliseconds / 1000) - EPOCH / 1000;
}

/** Moves a date by whole months. A day that the new month does not have becomes its last day. */
export function addMonths(date: number, months: number): number {
  const { year, month, day } = ymd(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (((total % 12) + 12) % 12) + 1;
  return dayNumber(y, m, Math.min(day, daysInMonth(y, m)))!;
}

/** Monday is 1 and Sunday is 7. 1 January 1900 was a Monday. */
export function weekDay(day: number): number {
  return (((day % 7) + 7) % 7) + 1;
}

/** The week number of ISO 8601: week 1 holds the first Thursday of the year. */
export function isoWeek(day: number): number {
  const thursday = day - weekDay(day) + 4;
  const first = dayNumber(ymd(thursday).year, 1, 1)!;
  return Math.floor((thursday - first) / 7) + 1;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
];

export const two = (n: number): string => String(n).padStart(2, '0');

/** 01:01:01 am (conformance pF21) */
export function timeText(seconds: number, separator: string, hours24: boolean): string {
  const h = Math.floor(seconds / 3600);
  const rest = [Math.floor(seconds / 60) % 60, seconds % 60].map(two).join(separator);
  if (hours24) return `${two(h)}${separator}${rest}`;
  return `${two(h % 12 || 12)}${separator}${rest} ${h < 12 ? 'am' : 'pm'}`;
}

/** 2/1/2020 with the month first (conformance pF76). The empty date gives an empty text (pG49), and so does one after 2154 (reference). */
export function dateText(date: number): string {
  if (date === 0 || date > MAX_DATE) return '';
  const { year, month, day } = ymd(date);
  return `${month}/${day}/${year}`;
}

/** 1/2/2020 03:04:05 am (conformance pI05) */
export function dateTimeText(value: number): string {
  if (value === 0) return '';
  return `${dateText(Math.floor(value / DAY_SECONDS)) || '1/1/1900'} ${timeText(value % DAY_SECONDS, ':', false)}`;
}

/** 2020-01-02T03:04:05 (conformance pF18) */
export function isoText(value: number): string {
  const { year, month, day } = ymd(Math.floor(value / DAY_SECONDS));
  return `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T${timeText(value % DAY_SECONDS, ':', true)}`;
}
