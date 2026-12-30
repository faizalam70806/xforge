// The rows of all tables, in the memory of the worker. Every value here is plain data, and a row never changes:
// an update puts a new row in the place of the old one. So a search keeps the rows it found, and ttsabort is cheap.

import type { Program } from '../bytecode.ts';
import { secondsNow } from '../dates.ts';
import { decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import type { Disk } from './disk.ts';
import { checkNewPeriods, checkRemovedPeriods, correctedRows, currentMoment, makesNewPeriod } from './periods.ts';
import type { SqlStore } from '../sql/tables.ts';
import { finish, RunError, unsupported, type Context, type Rec, type Steps, type Value } from '../runtime.ts';
import {
  CREATEDBY, CREATEDDATETIME, DATAAREAID, MODIFIEDBY, MODIFIEDDATETIME, RECID, RECVERSION, SYSTEM_FIELDS, TABLEID, type TableCode,
} from '../tables.ts';

export type Row = Value[];
/** By RecId, in the order in which the rows were added. */
export type Rows = Map<bigint, Row>;

export interface Data {
  /** By the name of the table in lower case. */
  tables: Record<string, Rows>;
  nextRecId: bigint;
  /** The rows of temporary tables, by the key that their buffers have. */
  temporary: Record<string, Rows>;
  nextKey: number;
  /** The rows that the open transaction changed, by table, as they were before it. */
  before: Record<string, Before>;
  /** The number of the transaction. */
  transaction: number;
  /** Did the open transaction change a temporary table? */
  touched: boolean;
  /** Tables with changes that are not stored in the browser yet. */
  changed: Record<string, true>;
  /** Did the program change any table? A rollback gives back the rows, but not the RecIds. */
  isUsed: boolean;
  sql?: SqlStore;
  disk: Disk;
  /** The connections that a program has opened beside the main one, by their keys. Each one has a transaction of its own. */
  links: Record<string, Link>;
}

export interface Link {
  tts: number;
  /** Below 0, so that it is never the number of a transaction of the main connection. */
  transaction: number;
  before: Record<string, Before>;
}

export interface Before {
  /** By RecId. null for a row that was not there. */
  rows: Map<bigint, Row | null>;
  /** The RecIds in their old order, for a table in which they do not grow from row to row. */
  order?: bigint[];
  /** The tables that have changed. Several can have their rows together. */
  names: Set<string>;
}

/** The form in which rows leave the engine. Fields are found by their names, because a table can get new ones. */
export interface StoredTable {
  fields: string[];
  /** The type of each field. A field with another type than before starts empty. */
  types: string[];
  rows: Value[][];
}
export interface StoredData {
  nextRecId: bigint;
  tables: Record<string, StoredTable>;
  /** What the SQL scripts of the project made: tables, views, procedures and functions. */
  sql?: SqlStore;
  /** The text files of the project by their names. After a run only those that changed, and null for a deleted one. */
  files?: Record<string, string | null>;
}

/** RecIds in a real environment are large numbers too. */
export const FIRST_RECID = 5_637_144_576n;
/** The longest table. It keeps a runaway loop from filling the memory. */
const MAX_ROWS = 100_000;

const systemTypes = ['int64', 'int', 'str:4', 'int', 'utcdatetime', 'str:20', 'utcdatetime', 'str:20'];

export function loadData(program: Program, stored?: StoredData): Data {
  const data: Data = {
    tables: {}, nextRecId: stored?.nextRecId ?? FIRST_RECID, temporary: {}, nextKey: 1, before: {}, transaction: 0, touched: false, changed: {}, isUsed: false, links: {}, sql: stored?.sql,
    disk: Object.fromEntries(Object.entries(stored?.files ?? {}).map(([name, text]) => [name.toLowerCase(), { name, text: text ?? '' }])),
  };
  for (const [key, table] of Object.entries(stored?.tables ?? {})) {
    const cls = program.classes.find((c) => c.table?.name.toLowerCase() === key);
    if (!cls) continue;
    const names = [...SYSTEM_FIELDS.map((f) => f.name), ...cls.table!.fields.map((f) => f.name)].map((n) => n.toLowerCase());
    const types = [...systemTypes, ...cls.table!.fields.map((f) => f.type)];
    const from = names.map((name, i) => {
      const at = table.fields.findIndex((f) => f.toLowerCase() === name);
      return at >= 0 && fits(table.types[at], types[i]) ? at : -1;
    });
    const { root, id, relation } = cls.table!;
    const others = data.tables[root];
    const rows: Rows = others ?? new Map();
    for (const old of table.rows) {
      const row = from.map((at, i) => (at < 0 ? cls.fields[i] : cut(old[at], types[i])));
      row[TABLEID] = id;
      if (relation !== undefined) row[relation] = BigInt(id);
      rows.set(row[RECID] as bigint, row);
    }
    // Several tables have their rows here. RecIds grow, so they give back the old order.
    data.tables[root] = others ? new Map([...rows].sort(([a], [b]) => (a < b ? -1 : 1))) : rows;
  }
  return data;
}

const fits = (a: string, b: string): boolean => a === b || (a.startsWith('str') && b.startsWith('str'));
const cut = (v: Value, type: string): Value => (typeof v === 'string' && type.startsWith('str:') ? v.slice(0, Number(type.slice(4))) : v);

/** The rows of one table in the form for the browser. */
export function storeTable(program: Program, data: Data, key: string): StoredTable {
  const table = program.classes.find((c) => c.table?.name.toLowerCase() === key)!.table!;
  const rows = [...committedRows(data.tables[table.root] ?? new Map(), [data.before, ...Object.values(data.links).map((l) => l.before)].flatMap((b) => b[table.root] ?? [])).values()];
  return {
    fields: [...SYSTEM_FIELDS.map((f) => f.name), ...table.fields.map((f) => f.name)],
    types: [...systemTypes, ...table.fields.map((f) => f.type)],
    rows: table.kinds ? rows.filter((row) => row[TABLEID] === table.id) : rows,
  };
}

// ---- records

export function tableOf(program: Program, rec: Rec): TableCode {
  return program.classes[rec.cls as number].table!;
}

/** Common is the type of every record, but no table. */
export function realTable(program: Program, rec: Rec): TableCode {
  const table = tableOf(program, rec);
  if (table.name === 'Common') unsupported('a Common that holds no record of a table');
  return table;
}

/** The class of the variable: a select into it searches in this table. */
export const declaredOf = (rec: Rec): number => rec.b.declared ?? (rec.cls as number);

/** The rows of this table and of those that extend it, out of all rows of the inheritance. */
export const isKind = ({ kinds, root, name }: TableCode, row: Row): boolean => !kinds || root === name.toLowerCase() || kinds.includes(row[TABLEID] as number);

const CLASS_OF = new WeakMap<Program, Map<number, number>>();
/** The class for the number of a table. */
export function classOfTable(program: Program, id: number): number {
  let list = CLASS_OF.get(program);
  if (!list) CLASS_OF.set(program, (list = new Map(program.classes.flatMap((c, i) => (c.table ? [[c.table.id, i]] : [])))));
  return list.get(id)!;
}

export function newRecord(program: Program, cls: number): Rec {
  const { fields, arrays } = program.classes[cls];
  if (arrays.length) unsupported('a table with variables of its own');
  return { cls, f: fields.slice(), seen: 0, b: {} };
}

/** A record with the same values that shares nothing with the first one. */
export function copyRecord(rec: Rec): Rec {
  const { temp, declared, listed } = rec.b;
  return { cls: rec.cls, f: rec.f.slice(), seen: 0, b: { ...(temp ? { temp } : {}), ...(declared === undefined ? {} : { declared, listed }) } };
}

/** Empties a record. What the program told the variable, such as setTmp, stays. */
export function clearRecord(program: Program, rec: Rec): void {
  const { temp, forUpdate, skipMethods, periodMode, link } = rec.b;
  rec.cls = declaredOf(rec);
  rec.f = program.classes[rec.cls as number].fields.slice();
  rec.b = { temp, forUpdate, skipMethods, periodMode, ...(link === undefined ? {} : { link }) };
}

export function isTemporary(program: Program, rec: Rec): boolean {
  return rec.b.temp !== undefined || tableOf(program, rec).type !== 'Regular';
}

/** The rows that a record belongs to. Each variable of a temporary table has its own ones. */
export function rowsOf({ program, state: { data } }: Context, rec: Rec): Rows {
  if (isTemporary(program, rec)) return (data.temporary[temporaryKey(data, rec)] ??= new Map());
  return (data.tables[realTable(program, rec).root] ??= new Map());
}

/** The connection of a record that has another one than the program. */
function linkOf(data: Data, rec: Rec): Link | undefined {
  return rec.b.link === undefined ? undefined : (data.links[rec.b.link] ?? unsupported('a table variable after finalize of its UserConnection'));
}

/** The transaction that a record takes part in. */
export function transactionOf({ state }: Context, rec: Rec): { tts: number; transaction: number } {
  return linkOf(state.data, rec) ?? { tts: state.tts, transaction: state.data.transaction };
}

/** What the open transactions of the other connections changed in the table of a record. */
function othersOf({ program, state: { data } }: Context, rec: Rec): Before[] {
  const mine = linkOf(data, rec);
  const links = Object.values(data.links);
  if (!links.length || isTemporary(program, rec)) return [];
  const { root } = realTable(program, rec);
  return [...(mine ? [data.before] : []), ...links.filter((l) => l !== mine).map((l) => l.before)].flatMap((b) => (b[root]?.rows.size ? [b[root]] : []));
}

/** What a search finds. The database of Dynamics 365 reads committed rows (READ_COMMITTED_SNAPSHOT), so the open changes of another connection are not there. */
export function visibleRows(context: Context, rec: Rec): Rows {
  const rows = rowsOf(context, rec);
  const others = othersOf(context, rec);
  return others.length ? committedRows(rows, others) : rows;
}

/** In a database, the change of a row that another connection has changed waits for the end of that transaction. */
function checkLocks(context: Context, rec: Rec, list: Row[]): void {
  const others = othersOf(context, rec);
  if (others.some((before) => list.some((row) => before.rows.has(idOf(row))))) {
    unsupported(`a change of a record of ${realTable(context.program, rec).name} that another connection has changed in its open transaction`);
  }
}

export function openLink(data: Data): string {
  const key = `c${data.nextKey++}`;
  data.links[key] = { tts: 0, transaction: 0, before: {} };
  return key;
}

export function closeLink(data: Data, key: string): void {
  delete data.links[key];
}

export function changeLink(data: Data, key: string, op: 'begin' | 'commit' | 'abort'): void {
  const link = data.links[key] ?? unsupported('a UserConnection after its finalize');
  if (op === 'begin') {
    if (link.tts++ === 0) link.transaction = -data.nextKey++;
  } else if (link.tts === 0) {
    if (op === 'commit') unsupported('ttscommit of a UserConnection without its ttsbegin');
  } else if (op === 'abort') {
    link.tts = 0;
    takeAllBack(data, link.before);
    link.before = {};
  } else if (--link.tts === 0) {
    for (const { names } of Object.values(link.before)) for (const name of names) data.changed[name] = true;
    link.before = {};
  }
}

/** The end of a program closes its connections. What they did not commit goes back. */
export function closeLinks(data: Data): void {
  for (const [key, link] of Object.entries(data.links)) {
    takeAllBack(data, link.before);
    delete data.links[key];
  }
}

export function temporaryKey(data: Data, rec: Rec): string {
  return (rec.b.temp ??= `t${data.nextKey++}`);
}

// ---- what is known about the rows of a table

type Unique = Map<string, bigint>;

/** This can always be made again from the rows, so it does not belong to the state. All changes of rows go through putRows and removeRows, which keep it right. */
interface Known {
  table: TableCode;
  /** Which values the unique indexes hold. */
  unique: Unique[];
  /** For a field that searches ask for a value: the rows with each value, in the order of the table. */
  byValue: Map<number, Map<Value, Row[]>>;
  /** Do the RecIds grow from row to row? Nearly always. Without that, byValue stays empty. */
  inOrder: boolean;
  last: bigint;
}
const KNOWN = new WeakMap<Rows, Known>();

/** So many rows before the page gets its turn. */
export const PART = 512;

const looksAt = ({ kinds }: TableCode['unique'][number], row: Row): boolean => !kinds || kinds.includes(row[TABLEID] as number);
const idOf = (row: Row): bigint => row[RECID] as bigint;

function keyOf(row: Row, fields: number[], company: boolean): string {
  const part = (v: Value): string => {
    if (typeof v === 'string') return `s${v.toLowerCase()}`;
    if (typeof v === 'object' && v !== null && 'm' in v) return `r${decToText(v as Dec)}`;
    return typeof v === 'object' ? unsupported('a container in a unique index') : `${typeof v}${v}`;
  };
  return JSON.stringify([company ? row[DATAAREAID] : '', ...fields.map((at) => part(row[at]))]);
}

function* knowledge(table: TableCode, rows: Rows): Steps<Known> {
  let known = KNOWN.get(rows);
  if (known) return known;
  known = { table, unique: table.unique.map(() => new Map()), byValue: new Map(), inOrder: true, last: 0n };
  let n = 0;
  for (const [id, row] of rows) {
    table.unique.forEach((index, i) => looksAt(index, row) && known!.unique[i].set(keyOf(row, index.fields, table.company), id));
    if (id < known.last) known.inOrder = false;
    else known.last = id;
    if (++n % PART === 0) yield;
  }
  KNOWN.set(rows, known);
  return known;
}

/** Roughly the bytes of what is known about the rows. */
export function indexSize(rows: Rows): number {
  const known = KNOWN.get(rows);
  return known ? rows.size * (known.unique.length * 150 + known.byValue.size * 100) : 0;
}

/** What the first change of a long table needs. It comes before the change, so that the program can be stopped meanwhile. */
export function* prepareRows({ program, state: { data } }: Context, rec: Rec): Steps<void> {
  const table = tableOf(program, rec);
  const rows = rec.b.temp === undefined ? data.tables[table.root] : data.temporary[rec.b.temp];
  if (rows && !KNOWN.has(rows)) yield* knowledge(table, rows);
}

/** Texts that differ only in case are the same in a database. */
export const sameValue = (v: Value): Value => (typeof v === 'string' ? v.toLowerCase() : v);

/** The rows with a value in a field, or nothing when the table has no order for them. They can still have another company. */
export function* rowsWith(table: TableCode, rows: Rows, at: number, value: Value): Steps<Row[] | undefined> {
  if (at === RECID) {
    const row = rows.get(value as bigint);
    return row ? [row] : [];
  }
  const known = yield* knowledge(table, rows);
  if (!known.inOrder) return undefined;
  let index = known.byValue.get(at);
  if (!index) {
    index = new Map();
    let n = 0;
    for (const row of rows.values()) {
      const key = sameValue(row[at]);
      const list = index.get(key);
      if (list) list.push(row);
      else index.set(key, [row]);
      if (++n % PART === 0) yield;
    }
    known.byValue.set(at, index);
  }
  return index.get(sameValue(value)) ?? [];
}

/** Where a row with this RecId stands in a list, or belongs. */
function placeIn(list: Row[], id: bigint): number {
  let low = 0;
  let high = list.length;
  if (!high || idOf(list[high - 1]) < id) return high;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (idOf(list[middle]) < id) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Puts one row in the place of another one, adds it or takes it away. */
function exchange(rows: Rows, known: Known, old: Row | undefined, row: Row | undefined): void {
  const { table, unique, byValue } = known;
  const id = idOf((row ?? old)!);
  if (!row) rows.delete(id);
  else {
    rows.set(id, row);
    if (!old) {
      if (id < known.last) {
        known.inOrder = false;
        byValue.clear();
      } else known.last = id;
    }
  }
  unique.forEach((keys, i) => {
    const index = table.unique[i];
    const before = old && looksAt(index, old) ? keyOf(old, index.fields, table.company) : undefined;
    const after = row && looksAt(index, row) ? keyOf(row, index.fields, table.company) : undefined;
    if (before === after) return;
    // Another row of the same statement can have the old value already.
    if (before !== undefined && keys.get(before) === id) keys.delete(before);
    if (after !== undefined) keys.set(after, id);
  });
  for (const [at, index] of byValue) {
    const [before, after] = [old && sameValue(old[at]), row && sameValue(row[at])];
    if (old) {
      const list = index.get(before!)!;
      const place = placeIn(list, id);
      if (row && before === after) {
        list[place] = row;
        continue;
      }
      if (list.length > 1) list.splice(place, 1);
      else index.delete(before!);
    }
    if (row) {
      const list = index.get(after!);
      if (!list) index.set(after!, [row]);
      else if (idOf(list[list.length - 1]) < id) list.push(row);
      else list.splice(placeIn(list, id), 0, row);
    }
  }
}

/** Changes rows, all or none: when the program is stopped in the middle, the rows go back. */
function* exchangeAll(rows: Rows, known: Known, list: { old?: Row; row?: Row }[], before?: Before): Steps<void> {
  if (before && !known.inOrder && !before.rows.size) before.order = [...rows.keys()];
  // For so many rows it is quicker to make the lists again when somebody needs them.
  if (list.length > PART && list.length > rows.size / 8) known.byValue.clear();
  const order = known.inOrder ? undefined : [...rows.keys()];
  let done = 0;
  try {
    for (const { old, row } of list) {
      const id = idOf((row ?? old)!);
      if (before && !before.rows.has(id)) before.rows.set(id, old ?? null);
      exchange(rows, known, old, row);
      if (++done % PART === 0 && done < list.length) yield;
    }
  } finally {
    if (done < list.length) {
      for (const { old, row } of list.slice(0, done).reverse()) exchange(rows, known, row, old);
      putInOrder(rows, order);
    }
  }
}

/** Most of the rows are in order already. It is quicker to sort only the end. */
function byId(rows: Row[]): Row[] {
  let cut = 1;
  while (cut < rows.length && idOf(rows[cut - 1]) < idOf(rows[cut])) cut++;
  const end = rows.slice(cut).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  const result: Row[] = [];
  let next = 0;
  for (const row of rows.slice(0, cut)) {
    while (next < end.length && idOf(end[next]) < idOf(row)) result.push(end[next++]);
    result.push(row);
  }
  while (next < end.length) result.push(end[next++]);
  return result;
}

/** Rows that came back stand at the end. This puts all of them where they were. */
export function putInOrder(rows: Rows, order?: bigint[]): void {
  putAll(rows, order ? order.flatMap((id) => (rows.has(id) ? [rows.get(id)!] : [])) : byId([...rows.values()]));
}

function putAll(rows: Rows, list: Row[]): void {
  rows.clear();
  for (const row of list) rows.set(idOf(row), row);
  KNOWN.delete(rows);
}

/** Puts rows into a table, or none of them when one breaks a unique index. */
export function* putRows(table: TableCode, rows: Rows, list: Row[], before?: Before, others: Before[] = []): Steps<void> {
  const known = yield* knowledge(table, rows);
  const ids = new Set(list.map(idOf));
  let size = rows.size;
  for (const id of ids) if (!rows.has(id)) size++;
  if (size > MAX_ROWS && size > rows.size) throw new RunError(`The table ${table.name} is longer than the playground allows (${MAX_ROWS.toLocaleString('en')} rows).`, 'limit');
  for (const [i, index] of table.unique.entries()) {
    const { fields, name } = index;
    const mine = new Set<string>();
    let n = 0;
    for (const row of list) {
      if (++n % PART === 0) yield;
      if (!looksAt(index, row)) continue;
      const key = keyOf(row, fields, table.company);
      const other = known.unique[i].get(key);
      if (mine.has(key) || (other !== undefined && !ids.has(other))) {
        if (others.some((o) => o.rows.has(other!))) unsupported(`a record of ${table.name} with the same key as one that another connection has changed in its open transaction`);
        const values = fields.map((at) => fieldText(row[at])).join(', ');
        throw new RunError(`${table.name} has a record with ${fieldNames(table, fields)} ${values} already. The index ${name} is unique.`, 'error', SYSTEM_ENUM.Exception.DuplicateKeyException);
      }
      mine.add(key);
    }
  }
  yield* exchangeAll(rows, known, list.map((row) => ({ old: rows.get(idOf(row)), row })), before);
}

export function* removeRows(table: TableCode, rows: Rows, list: Row[], before?: Before): Steps<void> {
  yield* exchangeAll(rows, yield* knowledge(table, rows), list.map((old) => ({ old })), before);
}

const fieldNames = (table: TableCode, fields: number[]): string => fields.map((at) => fieldName(table, at)).join(', ');
export const fieldName = (table: TableCode, at: number): string => (at < SYSTEM_FIELDS.length ? SYSTEM_FIELDS[at].name : table.fields[at - SYSTEM_FIELDS.length].name);

function fieldText(v: Value): string {
  if (typeof v === 'object' && v !== null) return 'm' in v ? decToText(v as Dec) : '...';
  return String(v);
}

// ---- transactions

/** Notes that a table changes. Gives back where the old rows go. */
function change({ state }: Context, table: TableCode, rec: Rec, program: Program, rows?: Row[]): Before | undefined {
  const { data } = state;
  const link = linkOf(data, rec);
  if (isTemporary(program, rec)) {
    if (state.tts > 0) data.touched = true;
    return undefined;
  }
  if (table.view) throw new RunError(`${table.name} is a view. Its rows can only be read.`);
  // A statement for the base table can reach rows of the tables that extend it.
  const names = table.kinds && rows ? new Set(rows.map((row) => program.classes[classOfTable(program, row[TABLEID] as number)].name.toLowerCase())) : [table.name.toLowerCase()];
  return touch(data, table.root, (link ?? state).tts > 0, names, link?.before);
}

/** Where the old rows go, while a transaction is open. */
export function touch(data: Data, key: string, isOpen: boolean, names: Iterable<string> = [key], into = data.before): Before | undefined {
  data.isUsed = true;
  if (!isOpen) {
    for (const name of names) data.changed[name] = true;
    return undefined;
  }
  const before = (into[key] ??= { rows: new Map(), names: new Set() });
  for (const name of names) before.names.add(name);
  return before;
}

export function beginTransaction(data: Data): void {
  data.before = {};
  data.touched = false;
  data.transaction++;
}

/** What the SQL of a program did in the transaction ends with it too. */
export const transactionEnds = new WeakMap<Data, (isAborted: boolean) => void>();

export function commitTransaction(data: Data): void {
  for (const { names } of Object.values(data.before)) for (const name of names) data.changed[name] = true;
  data.before = {};
  transactionEnds.get(data)?.(false);
}

/** Puts back every table that the transaction changed. The numbers it used are gone, as in a real database. */
export function abortTransaction(data: Data): void {
  transactionEnds.get(data)?.(true);
  takeAllBack(data, data.before);
  data.before = {};
}

function takeAllBack(data: Data, all: Record<string, Before>): void {
  for (const [key, before] of Object.entries(all)) if (before.rows.size) takeBack(data.tables[key], before);
}

function takeBack(rows: Rows, { rows: before, order }: Before): void {
  const back: Row[] = [];
  for (const [id, old] of before) if (old && !rows.has(id)) back.push(old);
  if (back.length && !order) {
    // Deleted rows go between the others, so all of them are put in again.
    const all: Row[] = [];
    for (const [id, row] of rows) {
      const old = before.get(id);
      if (old !== null) all.push(old ?? row);
    }
    putAll(rows, byId([...all, ...back]));
    return;
  }
  // For many rows, the next search or change finds out everything again.
  const known = order || (before.size > PART && before.size > rows.size / 8) ? undefined : KNOWN.get(rows);
  if (!known) KNOWN.delete(rows);
  for (const [id, old] of before) {
    const row = rows.get(id);
    if (row === (old ?? undefined)) continue;
    if (known) exchange(rows, known, row, old ?? undefined);
    else if (old) rows.set(id, old);
    else rows.delete(id);
  }
  if (order) putInOrder(rows, order);
}

/** The rows without what open transactions did. */
function committedRows(rows: Rows, open: Before[]): Rows {
  if (!open.some((before) => before.rows.size)) return rows;
  const copy: Rows = new Map(rows);
  for (const before of open) {
    let isBack = false;
    for (const [id, old] of before.rows) {
      if (!old) copy.delete(id);
      else {
        if (!copy.has(id)) isBack = true;
        copy.set(id, old);
      }
    }
    if (isBack || before.order) putInOrder(copy, before.order);
  }
  return copy;
}

// ---- insert, update, delete

function stamp({ host }: Context, table: TableCode, row: Row, isNew: boolean): void {
  const now = secondsNow(host.now?.());
  if (table.created && isNew) {
    row[CREATEDDATETIME] = now;
    row[CREATEDBY] = 'Admin';
  }
  if (table.modified) {
    row[MODIFIEDDATETIME] = now;
    row[MODIFIEDBY] = 'Admin';
  }
}

export function* insertRecords(context: Context, target: Rec, list: Row[]): Steps<Row[]> {
  const { program, state } = context;
  const table = realTable(program, target);
  const rows = rowsOf(context, target);
  if (target.b.declared !== undefined) unsupported(`insert of a record that a select has found through ${program.classes[target.b.declared].name}. Use a new variable of the table ${table.name}`);
  if (table.isAbstract) throw new RunError(`The table ${table.name} is abstract, so only the tables that extend it have rows.`);
  const added: Row[] = [];
  for (const values of list) {
    const row = values.slice();
    row[TABLEID] = table.id;
    if (table.relation !== undefined) row[table.relation] = BigInt(table.id);
    row[RECID] = state.data.nextRecId++;
    row[DATAAREAID] = table.company ? state.company : '';
    row[RECVERSION] = 1;
    stamp(context, table, row, true);
    if (added.push(row) % PART === 0) yield;
  }
  if (table.periods) checkNewPeriods(table, table.periods, rows, added, periodKey(table));
  yield* putRows(table, rows, added, change(context, table, target, program), othersOf(context, target));
  return added;
}

const periodKey = (table: TableCode) => (row: Row): string => keyOf(row, table.periods!.key, table.company);

export function insertRecord(context: Context, rec: Rec): void {
  const [row] = finish(insertRecords(context, rec, [rec.f]));
  rec.f = row.slice();
  rec.b = { ...rec.b, orig: row, update: undefined, inserted: true };
}

/** Is this record allowed to change its row? The reference: it must be selected for update, inside of a transaction. */
function writable(context: Context, rec: Rec, verb: string): { table: TableCode; rows: Rows; stored: Row } {
  const { program } = context;
  const table = realTable(program, rec);
  const rows = rowsOf(context, rec);
  const stop = (message: string): never => {
    throw new RunError(`${table.name}: ${message}`);
  };
  if (!rec.f[RECID]) stop(`This record is empty, so there is nothing to ${verb}.`);
  if (rec.b.ofForm) unsupported(`${verb} of the record of a form in the code. Use ${table.name}_ds.${verb === 'update' ? 'write' : 'delete'}(), or select the row into another variable`);
  if (rec.b.update === undefined) {
    if (rec.b.forUpdate) unsupported(`${verb} of a record that was read before selectForUpdate`);
    if (rec.b.inserted) unsupported(`${verb} after insert without a new select forupdate`);
    stop(`This record was not selected for update. Write select forupdate before you ${verb} it.`);
  }
  if (rec.b.partial) unsupported(`${verb} of a record that was read with a list of fields`);
  const open = transactionOf(context, rec);
  if (open.tts === 0) {
    if (isTemporary(program, rec)) unsupported(`${verb} of a record of a temporary table outside of ttsbegin and ttscommit`);
    stop(`A record can only be ${verb === 'update' ? 'updated' : 'deleted'} between ttsbegin and ttscommit.`);
  }
  if (rec.b.pessimistic && rec.b.update !== open.transaction) stop('This record was selected in another transaction. Select it again in this one.');
  checkLocks(context, rec, [rec.f]);
  const stored = rows.get(rec.f[RECID] as bigint);
  if (!stored || stored[RECVERSION] !== rec.f[RECVERSION]) {
    throw new RunError(`${table.name}: Another ${verb} changed this record after it was selected.`, 'error', SYSTEM_ENUM.Exception.UpdateConflict);
  }
  return { table, rows, stored };
}

export function updateRecord(context: Context, rec: Rec): void {
  const { table, rows, stored } = writable(context, rec, 'update');
  const row = rec.f.slice();
  const beside = table.periods ? keepPeriods(context, table, rows, rec, stored, row) : [];
  if (!beside) return;
  const changed = [row, ...beside];
  for (const r of changed) {
    r[RECVERSION] = (r[RECVERSION] as number) + 1;
    stamp(context, table, r, false);
  }
  finish(putRows(table, rows, changed, change(context, table, rec, context.program), othersOf(context, rec)));
  rec.f = row.slice();
  rec.b.orig = row;
}

/** The rows beside this one that change with it. Without a list, the update has put the new values into a new row, for the time from now on. */
function keepPeriods(context: Context, table: TableCode, rows: Rows, rec: Rec, stored: Row, row: Row): Row[] | undefined {
  const periods = table.periods!;
  const now = currentMoment(periods, context);
  if (!makesNewPeriod(table, periods, stored, row, rec.b.periodMode ?? SYSTEM_ENUM.ValidTimeStateUpdate.Correction, now, periodKey(table))) return correctedRows(table, periods, rows, stored, row, periodKey(table));
  const old = stored.slice();
  old[periods.to] = now - 1;
  old[RECVERSION] = (old[RECVERSION] as number) + 1;
  stamp(context, table, old, false);
  row[periods.from] = now;
  row[RECID] = context.state.data.nextRecId++;
  row[RECVERSION] = 1;
  stamp(context, table, row, true);
  finish(putRows(table, rows, [old, row], change(context, table, rec, context.program)));
  rec.f = row.slice();
  rec.b = { ...rec.b, orig: row, update: undefined, inserted: true };
  return undefined;
}

export function deleteRecord(context: Context, rec: Rec): void {
  const { table, rows, stored } = writable(context, rec, 'delete');
  if (table.periods) checkRemovedPeriods(table, table.periods, rows, [stored], periodKey(table));
  finish(removeRows(table, rows, [stored], change(context, table, rec, context.program)));
  rec.b.update = undefined;
}

/** update_recordset and delete_from without a method of the table that has to run. */
export function* updateRows(context: Context, target: Rec, list: Row[]): Steps<void> {
  const table = realTable(context.program, target);
  const changed: Row[] = [];
  for (const values of list) {
    const row = values.slice();
    row[RECVERSION] = (row[RECVERSION] as number) + 1;
    stamp(context, table, row, false);
    if (changed.push(row) % PART === 0) yield;
  }
  checkLocks(context, target, list);
  yield* putRows(table, rowsOf(context, target), changed, change(context, table, target, context.program, list));
}

export function* deleteRows(context: Context, target: Rec, list: Row[]): Steps<void> {
  const table = realTable(context.program, target);
  const rows = rowsOf(context, target);
  checkLocks(context, target, list);
  if (table.periods) checkRemovedPeriods(table, table.periods, rows, list, periodKey(table));
  yield* removeRows(table, rows, list, change(context, table, target, context.program, list));
}
