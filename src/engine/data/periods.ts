// The rows of tables with validity periods: which ones count at a moment, and how a change keeps their periods apart.
// https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/effects-of-valid-time-state-tables-on-read-and-write-operations
// https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-tools/date-effectivity
// What these pages leave open stops the program instead of giving a result that nobody has checked.

import { dateText, dateTimeText, secondsNow, todayOf } from '../dates.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { RunError, unsupported, type Context } from '../runtime.ts';
import { RECID, VALID_FROM, VALID_TO, type PeriodCode, type TableCode } from '../tables.ts';
import type { Row, Rows } from './store.ts';

const { ValidTimeStateUpdate } = SYSTEM_ENUM;

/** Today, or this second, in the form of the fields. */
export const currentMoment = ({ isDay }: PeriodCode, { host }: Context): number => (isDay ? todayOf(host.now?.()) : secondsNow(host.now?.()));

/** Does the period of the row have a moment between these two? For one moment, both are the same. */
export const isValid = (row: Row, { from, to }: PeriodCode, first: number, last: number): boolean => (row[from] as number) <= last && (row[to] as number) >= first;

const validRows = (rows: Row[], code: PeriodCode, first: number, last: number): Row[] => rows.filter((row) => isValid(row, code, first, last));

type KeyOf = (row: Row) => string;

const momentText = ({ isDay }: PeriodCode, moment: number): string => (isDay ? dateText(moment) : dateTimeText(moment));
const periodText = (code: PeriodCode, row: Row): string => `${momentText(code, row[code.from] as number)} to ${momentText(code, row[code.to] as number)}`;

/** The other rows about the same thing, by their time. */
function sisters(code: PeriodCode, rows: Iterable<Row>, row: Row, keyOf: KeyOf): Row[] {
  const key = keyOf(row);
  return [...rows].filter((r) => r[RECID] !== row[RECID] && keyOf(r) === key).sort((a, b) => (a[code.from] as number) - (b[code.from] as number));
}

function checkOrder(table: TableCode, code: PeriodCode, row: Row, verb: string): void {
  const missing = !row[code.from] ? VALID_FROM : !row[code.to] ? VALID_TO : undefined;
  if (missing) unsupported(`${verb} of a record of ${table.name} without a value in ${missing}`);
  if ((row[code.from] as number) > (row[code.to] as number)) throw new RunError(`${table.name}: The period ${periodText(code, row)} ends before it starts.`);
}

const hasHole = (code: PeriodCode, sorted: Row[]): boolean => sorted.some((row, i) => i > 0 && (sorted[i - 1][code.to] as number) + 1 !== row[code.from]);

export function checkNewPeriods(table: TableCode, code: PeriodCode, rows: Rows, added: Row[], keyOf: KeyOf): void {
  const all = [...rows.values()];
  for (const row of added) {
    checkOrder(table, code, row, 'insert');
    const others = sisters(code, all, row, keyOf);
    const [other] = validRows(others, code, row[code.from] as number, row[code.to] as number);
    if (other) {
      unsupported(`insert of the period ${periodText(code, row)} into ${table.name}, because it overlaps ${periodText(code, other)}. Change that record first, with update`);
    }
    if (!code.gaps && hasHole(code, [...others, row].sort((a, b) => (a[code.from] as number) - (b[code.from] as number)))) {
      unsupported(`insert of the period ${periodText(code, row)} into ${table.name}, because it leaves a gap and the table allows none`);
    }
    all.push(row);
  }
}

/** A delete that leaves a gap where the table allows none. */
export function checkRemovedPeriods(table: TableCode, code: PeriodCode, rows: Rows, removed: Row[], keyOf: KeyOf): void {
  if (code.gaps) return;
  const gone = new Set(removed.map((row) => row[RECID]));
  const rest = [...rows.values()].filter((row) => !gone.has(row[RECID]));
  for (const row of removed) if (hasHole(code, sisters(code, rest, row, keyOf))) unsupported(`delete of the period ${periodText(code, row)} from ${table.name}, because it leaves a gap and the table allows none`);
}

/** Does an update of this record keep the old values in a row of their own? */
export function makesNewPeriod(table: TableCode, code: PeriodCode, stored: Row, row: Row, mode: number, now: number, keyOf: KeyOf): boolean {
  const isCurrent = validRows([stored], code, now, now).length > 0;
  if (mode === ValidTimeStateUpdate.Correction || (mode === ValidTimeStateUpdate.EffectiveBased && !isCurrent)) return false;
  const refuse = (what: string): never => unsupported(`update with a new period for ${what} of ${table.name}. Use ValidTimeStateUpdate::Correction`);
  if (keyOf(stored) !== keyOf(row)) refuse('a record with changed key fields');
  if (stored[code.from] !== row[code.from] || stored[code.to] !== row[code.to]) refuse(`a record with a changed ${stored[code.from] !== row[code.from] ? VALID_FROM : VALID_TO}`);
  if (!isCurrent) refuse('a record that is not valid now');
  if (stored[code.from] === now) refuse(`a record that starts ${code.isDay ? 'today' : 'in this second'}`);
  return true;
}

/** The rows beside a changed one, with periods that end before it and start behind it. */
export function correctedRows(table: TableCode, code: PeriodCode, rows: Rows, stored: Row, row: Row, keyOf: KeyOf): Row[] {
  checkOrder(table, code, row, 'update');
  const { from, to } = code;
  const isMoved = keyOf(stored) !== keyOf(row);
  if (!isMoved && stored[from] === row[from] && stored[to] === row[to]) return [];
  const [first, last] = [row[from] as number, row[to] as number];
  const others = sisters(code, rows.values(), row, keyOf);
  const overlaps = new Set(validRows(others, code, first, last));
  if (isMoved && (overlaps.size || !code.gaps)) unsupported(`update of a key field of ${table.name} ${overlaps.size ? 'to values that have a record in this period' : 'when the table allows no gaps'}`);
  for (const other of overlaps) {
    const [start, end] = [other[from] as number, other[to] as number];
    if ((start >= first && end <= last) || (start < first && end > last)) unsupported(`update to the period ${periodText(code, row)}, because ${start >= first ? 'it covers' : 'it lies inside of'} the whole period ${periodText(code, other)} of ${table.name}`);
  }
  const changed = (other: Row | undefined, at: number, value: number): Row[] => {
    if (!other || other[at] === value || (code.gaps && !overlaps.has(other))) return [];
    const copy = other.slice();
    copy[at] = value;
    return [copy];
  };
  return [
    ...changed(others.findLast((r) => (r[from] as number) < first), to, first - 1),
    ...changed(others.find((r) => (r[from] as number) > first), from, last + 1),
  ];
}
