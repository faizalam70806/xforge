// All tables, views, procedures and functions that a script can name.

import { INT, isText, MAX, notYet, nvarchar, SqlError, typeText, varchar, type SqlType, type V } from './values.ts';
import { near } from '../near.ts';
import { OwnTable, type CodeObject, type Column, type Entry, type Journal, type SqlStore, type SqlTable } from './tables.ts';

export interface ProjectTables {
  names: string[];
  /** Nothing for a name that no table has. Stops for a table with mistakes. */
  get(name: string): SqlTable | undefined;
}

const DATABASE = 'AxDB';

export class Catalog {
  readonly own = new Map<string, OwnTable>();
  readonly temporary = new Map<string, OwnTable>();
  readonly code = new Map<string, CodeObject>();
  readonly journal: Journal;
  private readonly project: ProjectTables;
  /** Goes up with each change of a design, so that statements look at it again. */
  version = 0;
  private isRedesigned = false;

  constructor(project: ProjectTables, stored: SqlStore | undefined, journal: Journal) {
    this.project = project;
    this.journal = journal;
    for (const [key, table] of Object.entries(stored?.tables ?? {})) this.own.set(key, new OwnTable(table, journal));
    for (const [key, code] of Object.entries(stored?.code ?? {})) this.code.set(key, code);
  }

  /** The same tables without rows, to try a script out. */
  copy(): Catalog {
    const copy = new Catalog(this.project, undefined, []);
    const empty = (from: Map<string, OwnTable>, to: Map<string, OwnTable>): void => from.forEach((t, key) => to.set(key, new OwnTable({ ...t.design, rows: [] }, copy.journal)));
    empty(this.own, copy.own);
    empty(this.temporary, copy.temporary);
    this.code.forEach((c, key) => copy.code.set(key, c));
    return copy;
  }

  /** Is there something to store? Temporary tables end with the run. */
  get isChanged(): boolean {
    return this.isRedesigned || [...this.own.values()].some((t) => t.isTouched);
  }

  get store(): SqlStore {
    return { tables: Object.fromEntries([...this.own].map(([key, t]) => [key, t.data])), code: Object.fromEntries(this.code) };
  }

  /** The names of tables and views. */
  get names(): string[] {
    return [...this.project.names, ...[...this.own.values()].map((t) => t.name), ...[...this.temporary.values()].map((t) => t.name), ...[...this.code.values()].filter((c) => c.kind === 'view').map((c) => c.name)];
  }

  isProject(name: string): boolean {
    return this.project.names.some((n) => n.toLowerCase() === name.toLowerCase());
  }

  /** The last part of a name such as AxDB.dbo.CustTable, or an empty text when the front parts name something else. */
  plain(parts: string[]): string {
    const [name, schema, database] = [...parts].reverse();
    const isHere = (!schema || schema.toLowerCase() === 'dbo') && (!database || database.toLowerCase() === DATABASE.toLowerCase() || (name.startsWith('#') && database.toLowerCase() === 'tempdb'));
    return isHere && parts.length <= 3 ? name : '';
  }

  find(parts: string[], at?: number): SqlTable | CodeObject | undefined {
    const schema = parts.at(-2)?.toLowerCase();
    if (schema === 'information_schema') return this.schemaTable(parts.at(-1)!.toLowerCase());
    if (schema === 'sys') notYet(`sys.${parts.at(-1)}. INFORMATION_SCHEMA.TABLES and INFORMATION_SCHEMA.COLUMNS list the tables and their columns`, at);
    const name = this.plain(parts).toLowerCase();
    if (name.startsWith('#')) return this.temporary.get(name);
    return this.own.get(name) ?? this.code.get(name) ?? this.project.get(name);
  }

  table(parts: string[], at: number): SqlTable | CodeObject {
    const found = this.find(parts, at);
    if (!found || ('kind' in found && found.kind !== 'view')) throw new SqlError(208, `Invalid object name '${parts.join('.')}'.${near(parts.at(-1)!, this.names)}`, at);
    return found;
  }

  /** A table whose design a script may change. */
  ownTable(parts: string[], at: number): OwnTable {
    const table = this.find(parts, at);
    if (table instanceof OwnTable) return table;
    if (table && !('kind' in table)) notYet(`a change of ${table.name} with SQL. It is a table of the project, so change it in its table file`, at);
    throw new SqlError(4902, `Cannot find the object "${parts.join('.')}" because it does not exist or you do not have permissions.`, at);
  }

  private map(name: string): Map<string, OwnTable> {
    return name.startsWith('#') ? this.temporary : this.own;
  }

  /** Remembers a step back, and that something is new. */
  private changed(undo: () => void, isStored = true): void {
    this.version++;
    this.isRedesigned ||= isStored;
    this.journal.push(() => {
      this.version++;
      undo();
    });
  }

  add(table: OwnTable, at: number): void {
    const key = table.name.toLowerCase();
    if (this.find([table.name])) throw new SqlError(2714, `There is already an object named '${table.name}' in the database.`, at);
    const map = this.map(key);
    map.set(key, table);
    this.changed(() => map.delete(key), map === this.own);
  }

  remove(table: OwnTable): void {
    const key = table.name.toLowerCase();
    const map = this.map(key);
    map.delete(key);
    this.changed(() => map.set(key, table), map === this.own);
  }

  redesigned(): void {
    this.changed(() => undefined);
  }

  putCode(code: CodeObject, mayReplace: boolean, at: number): void {
    const key = code.name.toLowerCase();
    const old = this.find([code.name]);
    if (old && !('kind' in old && old.kind === code.kind && mayReplace)) throw new SqlError(2714, `There is already an object named '${code.name}' in the database.${mayReplace ? '' : ' CREATE OR ALTER replaces it.'}`, at);
    this.code.set(key, code);
    this.changed(() => (old && 'kind' in old ? this.code.set(key, old) : this.code.delete(key)));
  }

  removeCode(code: CodeObject): void {
    const key = code.name.toLowerCase();
    this.code.delete(key);
    this.changed(() => this.code.set(key, code));
  }

  private schemaTable(name: string): SqlTable | undefined {
    const tables = (): SqlTable[] => [...this.project.names.flatMap((n) => this.project.get(n) ?? []), ...this.own.values()];
    if (name === 'tables') {
      const text = ['TABLE_CATALOG', 'TABLE_SCHEMA', 'TABLE_NAME', 'TABLE_TYPE'].map((n) => column(n, n === 'TABLE_TYPE' ? varchar(10) : nvarchar(128)));
      return readOnly('INFORMATION_SCHEMA.TABLES', text, () => [
        ...tables().map((t) => [DATABASE, 'dbo', t.name, 'BASE TABLE']),
        ...[...this.code.values()].filter((c) => c.kind === 'view').map((c) => [DATABASE, 'dbo', c.name, 'VIEW']),
      ]);
    }
    if (name !== 'columns') return undefined;
    const names = [
      'TABLE_CATALOG', 'TABLE_SCHEMA', 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'COLUMN_DEFAULT', 'IS_NULLABLE', 'DATA_TYPE', 'CHARACTER_MAXIMUM_LENGTH', 'CHARACTER_OCTET_LENGTH',
      'NUMERIC_PRECISION', 'NUMERIC_PRECISION_RADIX', 'NUMERIC_SCALE', 'DATETIME_PRECISION',
    ];
    const numbers = new Set(['ORDINAL_POSITION', 'CHARACTER_MAXIMUM_LENGTH', 'CHARACTER_OCTET_LENGTH', 'NUMERIC_SCALE']);
    const small = new Set(['NUMERIC_PRECISION_RADIX', 'DATETIME_PRECISION']);
    const columns = names.map((n) => column(n, numbers.has(n) ? INT : small.has(n) ? { k: 'smallint' } : n === 'NUMERIC_PRECISION' ? { k: 'tinyint' } : n === 'IS_NULLABLE' ? varchar(3) : nvarchar(n === 'COLUMN_DEFAULT' ? 4000 : 128)));
    return readOnly('INFORMATION_SCHEMA.COLUMNS', columns, () => tables().flatMap((t) => t.columns.filter((c) => !c.hidden).map((c, i) => {
      const { type } = c;
      const size = isText(type) ? (type.n === MAX ? -1 : type.n) : null;
      const [precision, radix, scale] = NUMBERS[type.k] ?? (type.k === 'decimal' ? [type.p, 10, type.s] : [null, null, null]);
      const digits = type.k === 'datetime' ? 3 : type.k === 'date' || type.k === 'smalldatetime' ? 0 : type.k === 'time' || type.k === 'datetime2' ? type.p : null;
      return [
        DATABASE, 'dbo', t.name, c.name, i + 1, c.defaultText ? `(${c.defaultText})` : null, c.nullable ? 'YES' : 'NO', typeText(type).replace(/\(.*/, ''), size,
        size === null ? null : size === -1 ? -1 : type.k.startsWith('n') ? size * 2 : size, precision, radix, scale, digits,
      ];
    })));
  }
}

const NUMBERS: Record<string, [number, number, number | null]> = { tinyint: [3, 10, 0], smallint: [5, 10, 0], int: [10, 10, 0], bigint: [19, 10, 0], money: [19, 10, 4], float: [53, 2, null], real: [24, 2, null] };

const column = (name: string, type: SqlType): Column => ({ name, type, nullable: true });

function readOnly(name: string, columns: Column[], rows: () => V[][]): SqlTable {
  const refuse = (): never => {
    throw new SqlError(259, 'Ad hoc updates to system catalogs are not allowed.');
  };
  return { name, path: name, columns, rows: () => rows().map((row, i): Entry => [BigInt(i), row]), insert: refuse, update: refuse, remove: refuse };
}
