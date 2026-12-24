// The rows of all tables, in the memory of the worker. Every value here is plain data, and a row never changes:
// an update puts a new row in the place of the old one. So a search keeps the rows it found, and ttsabort is cheap.

import type { Program } from '../bytecode.ts';
import { secondsNow } from '../dates.ts';
import { decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import type { Disk } from './disk.ts';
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
    const rows: Rows = new Map();
    for (const old of table.rows) {
      const row = from.map((at, i) => (at < 0 ? cls.fields[i] : cut(old[at], types[i])));
      row[TABLEID] = cls.table!.id;
      rows.set(row[RECID] as bigint, row);
    }
    data.tables[key] = rows;
  }
  return data;
}

const fits = (a: string, b: string): boolean => a === b || (a.startsWith('str') && b.startsWith('str'));
const cut = (v: Value, type: string): Value => (typeof v === 'string' && type.startsWith('str:') ? v.slice(0, Number(type.slice(4))) : v);

/** The rows of one table in the form for the browser. */
export function storeTable(program: Program, data: Data, key: string): StoredTable {
  const table = program.classes.find((c) => c.table?.name.toLowerCase() === key)!.table!;
  return {
    fields: [...SYSTEM_FIELDS.map((f) => f.name), ...table.fields.map((f) => f.name)],
    types: [...systemTypes, ...table.fields.map((f) => f.type)],
    rows: [...(data.before[key] ?? data.tables[key] ?? new Map<bigint, Row>()).values()],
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

export function newRecord(program: Program, cls: number): Rec {
  const { fields, arrays } = program.classes[cls];
  if (arrays.length) unsupported('a table with variables of its own');
  return { cls, f: fields.slice(), b: {} };
}

/** A record with the same values that shares nothing with the first one. */
export function copyRecord(rec: Rec): Rec {
  return { cls: rec.cls, f: rec.f.slice(), b: rec.b.temp ? { temp: rec.b.temp } : {} };
}

/** Empties a record. What the program told the variable, such as setTmp, stays. */
export function clearRecord(program: Program, rec: Rec): void {
  const { temp, forUpdate, skipMethods } = rec.b;
  rec.f = program.classes[rec.cls as number].fields.slice();
  rec.b = { temp, forUpdate, skipMethods };
}

export function isTemporary(program: Program, rec: Rec): boolean {
  return rec.b.temp !== undefined || tableOf(program, rec).type !== 'Regular';
}

/** The rows that a record belongs to. Each variable of a temporary table has its own ones. */
export function rowsOf({ program, state: { data } }: Context, rec: Rec): Rows {
  if (isTemporary(program, rec)) return (data.temporary[temporaryKey(data, rec)] ??= new Map());
  return (data.tables[realTable(program, rec).name.toLowerCase()] ??= new Map());
}

export function temporaryKey(data: Data, rec: Rec): string {
  return (rec.b.temp ??= `t${data.nextKey++}`);
}

// ---- unique indexes

type Unique = Map<string, bigint>;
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
    keys = table.indexes.map(({ unique, fields }) => new Map(unique ? [...rows].map(([id, row]) => [keyOf(row, fields, table.company), id]) : []));
    UNIQUE.set(rows, keys);
  }
  return keys;
}

/** Puts rows into a table, or none of them when one breaks a unique index. */
export function putRows(table: TableCode, rows: Rows, list: Row[]): void {
  const { indexes, company } = table;
  const keys = uniqueKeys(table, rows);
  const ids = new Set(list.map((row) => row[RECID]));
  if (rows.size + list.length > MAX_ROWS + ids.size) throw new RunError(`The table ${table.name} is longer than the playground allows (100,000 rows).`, 'limit');
  indexes.forEach(({ unique, fields, name }, i) => {
    if (!unique) return;
    const mine = new Set<string>();
    for (const row of list) {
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
    indexes.forEach(({ unique, fields }, i) => unique && keys[i].set(keyOf(row, fields, company), row[RECID] as bigint));
  }
}

function forget(table: TableCode, keys: Unique[], list: Row[]): void {
  for (const row of list) table.indexes.forEach(({ unique, fields }, i) => unique && keys[i].delete(keyOf(row, fields, table.company)));
}

const fieldNames = (table: TableCode, fields: number[]): string => fields.map((at) => fieldName(table, at)).join(', ');
export const fieldName = (table: TableCode, at: number): string => (at < SYSTEM_FIELDS.length ? SYSTEM_FIELDS[at].name : table.fields[at - SYSTEM_FIELDS.length].name);

function fieldText(v: Value): string {
  if (typeof v === 'object' && v !== null) return 'm' in v ? decToText(v as Dec) : '...';
  return String(v);
}

// ---- transactions

/** Remembers how a table is before the open transaction changes it for the first time. */
function change({ state }: Context, table: TableCode, rec: Rec, program: Program): void {
  const { data } = state;
  if (isTemporary(program, rec)) {
    if (state.tts > 0) data.touched = true;
    return;
  }
  touch(data, table.name.toLowerCase(), state.tts > 0);
}

export function touch(data: Data, key: string, isOpen: boolean): void {
  data.changed[key] = true;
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
  const added = list.map((values) => {
    const row = values.slice();
    row[RECID] = state.data.nextRecId++;
    row[DATAAREAID] = table.company ? state.company : '';
    row[RECVERSION] = 1;
    stamp(context, table, row, true);
    return row;
  });
  change(context, table, target, program);
  putRows(table, rows, added);
  return added;
}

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
  const { table, rows } = writable(context, rec, 'update');
  const row = rec.f.slice();
  row[RECVERSION] = (row[RECVERSION] as number) + 1;
  stamp(context, table, row, false);
  change(context, table, rec, context.program);
  putRows(table, rows, [row]);
  rec.f = row.slice();
  rec.b.orig = row;
}

export function deleteRecord(context: Context, rec: Rec): void {
  const { table, rows, stored } = writable(context, rec, 'delete');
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
  change(context, table, target, context.program);
  putRows(table, rowsOf(context, target), changed);
}

export function deleteRows(context: Context, target: Rec, list: Row[]): void {
  const table = realTable(context.program, target);
  change(context, table, target, context.program);
  removeRows(table, rowsOf(context, target), list);
}
