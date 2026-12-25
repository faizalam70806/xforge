// The rows of all tables, in the memory of the worker. Every value here is plain data, and a row never changes:
// an update puts a new row in the place of the old one. So a search keeps the rows it found, and ttsabort is cheap.

import type { Program } from '../bytecode.ts';
import { secondsNow } from '../dates.ts';
import { decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import type { Disk } from './disk.ts';
import { checkNewPeriods, checkRemovedPeriods, correctedRows, currentMoment, makesNewPeriod } from './periods.ts';
import type { SqlStore } from '../sql/tables.ts';
import { RunError, unsupported, type Context, type Rec, type Value } from '../runtime.ts';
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
  /** How a table was before the open transaction changed it. */
  before: Record<string, Rows>;
  /** The number of the transaction. */
  transaction: number;
  /** Did the open transaction change a temporary table? */
  touched: boolean;
  /** Tables with changes that are not stored in the browser yet. */
  changed: Record<string, true>;
  sql?: SqlStore;
  disk: Disk;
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
    tables: {}, nextRecId: stored?.nextRecId ?? FIRST_RECID, temporary: {}, nextKey: 1, before: {}, transaction: 0, touched: false, changed: {}, sql: stored?.sql,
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
  const rows = [...(data.before[table.root] ?? data.tables[table.root] ?? new Map<bigint, Row>()).values()];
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
  return { cls, f: fields.slice(), b: {} };
}

/** A record with the same values that shares nothing with the first one. */
export function copyRecord(rec: Rec): Rec {
  const { temp, declared, listed } = rec.b;
  return { cls: rec.cls, f: rec.f.slice(), b: { ...(temp ? { temp } : {}), ...(declared === undefined ? {} : { declared, listed }) } };
}

/** Empties a record. What the program told the variable, such as setTmp, stays. */
export function clearRecord(program: Program, rec: Rec): void {
  const { temp, forUpdate, skipMethods, periodMode } = rec.b;
  rec.cls = declaredOf(rec);
  rec.f = program.classes[rec.cls as number].fields.slice();
  rec.b = { temp, forUpdate, skipMethods, periodMode };
}

export function isTemporary(program: Program, rec: Rec): boolean {
  return rec.b.temp !== undefined || tableOf(program, rec).type !== 'Regular';
}

/** The rows that a record belongs to. Each variable of a temporary table has its own ones. */
export function rowsOf({ program, state: { data } }: Context, rec: Rec): Rows {
  if (isTemporary(program, rec)) return (data.temporary[temporaryKey(data, rec)] ??= new Map());
  return (data.tables[realTable(program, rec).root] ??= new Map());
}

export function temporaryKey(data: Data, rec: Rec): string {
  return (rec.b.temp ??= `t${data.nextKey++}`);
}

// ---- unique indexes

type Unique = Map<string, bigint>;
const looksAt = ({ kinds }: TableCode['unique'][number], row: Row): boolean => !kinds || kinds.includes(row[TABLEID] as number);
/** Which values the unique indexes hold. This can always be made again, so it does not belong to the state. */
const UNIQUE = new WeakMap<Rows, Unique[]>();

function keyOf(row: Row, fields: number[], company: boolean): string {
  const part = (v: Value): string => {
    if (typeof v === 'string') return `s${v.toLowerCase()}`;
    if (typeof v === 'object' && v !== null && 'm' in v) return `r${decToText(v as Dec)}`;
    return typeof v === 'object' ? unsupported('a container in a unique index') : `${typeof v}${v}`;
  };
  return JSON.stringify([company ? row[DATAAREAID] : '', ...fields.map((at) => part(row[at]))]);
}

function uniqueKeys(table: TableCode, rows: Rows): Unique[] {
  let keys = UNIQUE.get(rows);
  if (!keys) {
    keys = table.unique.map((index) => new Map([...rows].flatMap(([id, row]) => (looksAt(index, row) ? [[keyOf(row, index.fields, table.company), id]] : []))));
    UNIQUE.set(rows, keys);
  }
  return keys;
}

/** Puts rows into a table, or none of them when one breaks a unique index. */
export function putRows(table: TableCode, rows: Rows, list: Row[]): void {
  const { unique, company } = table;
  const keys = uniqueKeys(table, rows);
  const ids = new Set(list.map((row) => row[RECID]));
  if (rows.size + list.length > MAX_ROWS + ids.size) throw new RunError(`The table ${table.name} is longer than the playground allows (100,000 rows).`, 'limit');
  unique.forEach((index, i) => {
    const { fields, name } = index;
    const mine = new Set<string>();
    for (const row of list) {
      if (!looksAt(index, row)) continue;
      const key = keyOf(row, fields, company);
      const other = keys[i].get(key);
      if (mine.has(key) || (other !== undefined && !ids.has(other))) {
        const values = fields.map((at) => fieldText(row[at])).join(', ');
        throw new RunError(`${table.name} has a record with ${fieldNames(table, fields)} ${values} already. The index ${name} is unique.`, 'error', SYSTEM_ENUM.Exception.DuplicateKeyException);
      }
      mine.add(key);
    }
  });
  forget(table, keys, list.map((row) => rows.get(row[RECID] as bigint)).filter((row) => row !== undefined));
  for (const row of list) {
    rows.set(row[RECID] as bigint, row);
    unique.forEach((index, i) => looksAt(index, row) && keys[i].set(keyOf(row, index.fields, company), row[RECID] as bigint));
  }
}

function forget(table: TableCode, keys: Unique[], list: Row[]): void {
  for (const row of list) table.unique.forEach((index, i) => looksAt(index, row) && keys[i].delete(keyOf(row, index.fields, table.company)));
}

const fieldNames = (table: TableCode, fields: number[]): string => fields.map((at) => fieldName(table, at)).join(', ');
export const fieldName = (table: TableCode, at: number): string => (at < SYSTEM_FIELDS.length ? SYSTEM_FIELDS[at].name : table.fields[at - SYSTEM_FIELDS.length].name);

function fieldText(v: Value): string {
  if (typeof v === 'object' && v !== null) return 'm' in v ? decToText(v as Dec) : '...';
  return String(v);
}

// ---- transactions

/** Remembers how a table is before the open transaction changes it for the first time. */
function change({ state }: Context, table: TableCode, rec: Rec, program: Program, rows?: Row[]): void {
  const { data } = state;
  if (isTemporary(program, rec)) {
    if (state.tts > 0) data.touched = true;
    return;
  }
  if (table.view) throw new RunError(`${table.name} is a view. Its rows can only be read.`);
  // A statement for the base table can reach rows of the tables that extend it.
  const names = table.kinds && rows ? new Set(rows.map((row) => program.classes[classOfTable(program, row[TABLEID] as number)].name.toLowerCase())) : [table.name.toLowerCase()];
  touch(data, table.root, state.tts > 0, names);
}

export function touch(data: Data, key: string, isOpen: boolean, names: Iterable<string> = [key]): void {
  for (const name of names) data.changed[name] = true;
  if (isOpen && !(key in data.before)) data.before[key] = new Map(data.tables[key]);
}

export function beginTransaction(data: Data): void {
  data.before = {};
  data.touched = false;
  data.transaction++;
}

/** What the SQL of a program did in the transaction ends with it too. */
export const transactionEnds = new WeakMap<Data, (isAborted: boolean) => void>();

export function commitTransaction(data: Data): void {
  data.before = {};
  transactionEnds.get(data)?.(false);
}

/** Puts back every table that the transaction changed. The numbers it used are gone, as in a real database. */
export function abortTransaction(data: Data): void {
  transactionEnds.get(data)?.(true);
  Object.assign(data.tables, data.before);
  data.before = {};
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

export function insertRecords(context: Context, target: Rec, list: Row[]): Row[] {
  const { program, state } = context;
  const table = realTable(program, target);
  const rows = rowsOf(context, target);
  if (target.b.declared !== undefined) unsupported(`insert of a record that a select has found through ${program.classes[target.b.declared].name}. Use a new variable of the table ${table.name}`);
  if (table.isAbstract) throw new RunError(`The table ${table.name} is abstract, so only the tables that extend it have rows.`);
  const added = list.map((values) => {
    const row = values.slice();
    row[TABLEID] = table.id;
    if (table.relation !== undefined) row[table.relation] = BigInt(table.id);
    row[RECID] = state.data.nextRecId++;
    row[DATAAREAID] = table.company ? state.company : '';
    row[RECVERSION] = 1;
    stamp(context, table, row, true);
    return row;
  });
  if (table.periods) checkNewPeriods(table, table.periods, rows, added, periodKey(table));
  change(context, table, target, program);
  putRows(table, rows, added);
  return added;
}

const periodKey = (table: TableCode) => (row: Row): string => keyOf(row, table.periods!.key, table.company);

export function insertRecord(context: Context, rec: Rec): void {
  const [row] = insertRecords(context, rec, [rec.f]);
  rec.f = row.slice();
  rec.b = { ...rec.b, orig: row, update: undefined, inserted: true };
}

/** Is this record allowed to change its row? The reference: it must be selected for update, inside of a transaction. */
function writable(context: Context, rec: Rec, verb: string): { table: TableCode; rows: Rows; stored: Row } {
  const { program, state } = context;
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
  if (state.tts === 0) {
    if (isTemporary(program, rec)) unsupported(`${verb} of a record of a temporary table outside of ttsbegin and ttscommit`);
    stop(`A record can only be ${verb === 'update' ? 'updated' : 'deleted'} between ttsbegin and ttscommit.`);
  }
  if (rec.b.pessimistic && rec.b.update !== state.data.transaction) stop('This record was selected in another transaction. Select it again in this one.');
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
  change(context, table, rec, context.program);
  putRows(table, rows, changed);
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
  change(context, table, rec, context.program);
  putRows(table, rows, [old, row]);
  rec.f = row.slice();
  rec.b = { ...rec.b, orig: row, update: undefined, inserted: true };
  return undefined;
}

export function deleteRecord(context: Context, rec: Rec): void {
  const { table, rows, stored } = writable(context, rec, 'delete');
  if (table.periods) checkRemovedPeriods(table, table.periods, rows, [stored], periodKey(table));
  change(context, table, rec, context.program);
  removeRows(table, rows, [stored]);
  rec.b.update = undefined;
}

export function removeRows(table: TableCode, rows: Rows, list: Row[]): void {
  forget(table, uniqueKeys(table, rows), list);
  for (const row of list) rows.delete(row[RECID] as bigint);
}

/** update_recordset and delete_from without a method of the table that has to run. */
export function updateRows(context: Context, target: Rec, list: Row[]): void {
  const table = realTable(context.program, target);
  const changed = list.map((values) => {
    const row = values.slice();
    row[RECVERSION] = (row[RECVERSION] as number) + 1;
    stamp(context, table, row, false);
    return row;
  });
  change(context, table, target, context.program, list);
  putRows(table, rowsOf(context, target), changed);
}

export function deleteRows(context: Context, target: Rec, list: Row[]): void {
  const table = realTable(context.program, target);
  if (table.periods) checkRemovedPeriods(table, table.periods, rowsOf(context, target), list, periodKey(table));
  change(context, table, target, context.program, list);
  removeRows(table, rowsOf(context, target), list);
}
