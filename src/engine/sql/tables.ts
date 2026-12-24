// The tables of the database: those of the project, which X++ uses too, and those that a script makes with CREATE TABLE.
// Each change leaves a step in the journal that takes it back, so ROLLBACK and a failed statement leave nothing behind.

import type { Program } from '../bytecode.ts';
import { putRows, removeRows, touch, type Data, type Row } from '../data/store.ts';
import type { Dec } from '../decimal.ts';
import { RunError, type Value } from '../runtime.ts';
import { CREATEDBY, CREATEDDATETIME, DATAAREAID, MODIFIEDBY, MODIFIEDDATETIME, RECID, RECVERSION, SYSTEM_FIELDS, type TableCode } from '../tables.ts';
import type { Constraint, Expr } from './ast.ts';
import { BIGINT, convert, FIRST_DAY_1900, INT, isText, keyOf, MAX, notYet, nvarchar, SqlError, textOf, TICKS_DAY, type SqlType, type V } from './values.ts';

export interface Column {
  name: string;
  type: SqlType;
  nullable: boolean;
  identity?: { seed: bigint; step: bigint };
  default?: Expr;
  defaultText?: string;
  computed?: Expr;
  computedText?: string;
  /** SELECT * leaves it out. */
  hidden?: boolean;
}

export type Entry = [bigint, V[]];

export interface SqlTable {
  name: string;
  /** The name as error messages have it. */
  path: string;
  columns: Column[];
  rows(): Entry[];
  /** The rows have a value for each column. */
  insert(rows: V[][]): Entry[];
  update(list: Entry[]): void;
  remove(ids: bigint[]): void;
  /** What somebody who reads this column must know. */
  remark?(column: number): string | undefined;
  /** The value of a column that an INSERT does not name, when it is no expression. */
  missing?(column: number): V;
}

/** How to take a step back. The rows of the project have a way of their own when X++ ends its transaction. */
export interface Undo {
  (): void;
  isProject?: boolean;
}
export type Journal = Undo[];

export interface OwnIndex {
  name: string;
  columns: number[];
  isConstraint: boolean;
}
/** Everything about a table of a script, as plain data. */
export interface OwnTableData {
  name: string;
  columns: Column[];
  primary?: OwnIndex;
  unique: OwnIndex[];
  checks: { name: string; test: Expr; text: string }[];
  foreign: { name: string; columns: number[]; table: string; others: number[]; onDelete: (Constraint & { k: 'foreign' })['onDelete'] }[];
  /** Names of indexes that only make a real database faster. */
  others?: string[];
  rows: V[][];
  nextIdentity?: bigint;
}

export interface CodeObject {
  kind: 'view' | 'procedure' | 'function';
  name: string;
  /** The whole statement. */
  text: string;
}
export interface SqlStore {
  tables: Record<string, OwnTableData>;
  code: Record<string, CodeObject>;
}

const MAX_ROWS = 100_000;

/** A table made by a script. */
export class OwnTable implements SqlTable {
  design: Omit<OwnTableData, 'rows' | 'nextIdentity'>;
  nextIdentity: bigint;
  isTouched = false;
  private list: Map<bigint, V[]>;
  private nextId = 1n;
  private keys: Map<string, bigint>[] | undefined;
  private readonly journal: Journal | undefined;

  constructor(data: OwnTableData, journal?: Journal) {
    const { rows, nextIdentity, ...design } = data;
    this.design = design;
    this.journal = journal;
    this.list = new Map(rows.map((row) => [this.nextId++, row]));
    this.nextIdentity = nextIdentity ?? design.columns.find((c) => c.identity)?.identity!.seed ?? 1n;
  }

  get name(): string {
    return this.design.name;
  }

  get path(): string {
    return this.name.startsWith('@') ? this.name : this.name.startsWith('#') ? `tempdb.dbo.${this.name}` : `AxDB.dbo.${this.name}`;
  }

  get columns(): Column[] {
    return this.design.columns;
  }

  private get short(): string {
    return this.path.replace('AxDB.', '').replace('tempdb.', '');
  }

  get data(): OwnTableData {
    return { ...this.design, rows: [...this.list.values()], nextIdentity: this.nextIdentity };
  }

  rows(): Entry[] {
    return [...this.list];
  }

  get size(): number {
    return this.list.size;
  }

  private get indexes(): OwnIndex[] {
    const { primary, unique } = this.design;
    return primary ? [primary, ...unique] : unique;
  }

  private keyOf(row: V[], index: OwnIndex): string {
    return JSON.stringify(index.columns.map((c) => keyOf(this.columns[c].type, row[c])));
  }

  /** Changes the rows and forgets what is known about the unique values when something is taken back. */
  private put(list: Entry[], old: (V[] | undefined)[]): void {
    this.isTouched = true;
    list.forEach(([id, row]) => this.list.set(id, row));
    this.journal?.push(() => {
      this.keys = undefined;
      list.forEach(([id], i) => (old[i] ? this.list.set(id, old[i]) : this.list.delete(id)));
    });
  }

  private check(list: Entry[], what: 'INSERT' | 'UPDATE'): void {
    if (this.list.size + list.length > MAX_ROWS) notYet('a table with more than 100,000 rows');
    for (const [, row] of list) {
      this.columns.forEach((c, i) => {
        if (row[i] === null && !c.nullable && !c.computed) throw noNull(c.name, this, what);
      });
    }
    this.keys ??= this.indexes.map((index) => new Map([...this.list].map(([id, row]) => [this.keyOf(row, index), id])));
    const changed = new Set(list.map(([id]) => id));
    this.indexes.forEach((index, i) => {
      const mine = new Set<string>();
      for (const [, row] of list) {
        const key = this.keyOf(row, index);
        const other = this.keys![i].get(key);
        if (mine.has(key) || (other !== undefined && !changed.has(other))) {
          const values = index.columns.map((c) => (row[c] === null ? '<NULL>' : textOf(row[c], this.columns[c].type))).join(', ');
          throw index.isConstraint
            ? new SqlError(2627, `Violation of ${index === this.design.primary ? 'PRIMARY KEY' : 'UNIQUE KEY'} constraint '${index.name}'. Cannot insert duplicate key in object '${this.short}'. The duplicate key value is (${values}).`, undefined, 14)
            : new SqlError(2601, `Cannot insert duplicate key row in object '${this.short}' with unique index '${index.name}'. The duplicate key value is (${values}).`, undefined, 14);
        }
        mine.add(key);
      }
    });
  }

  private index(list: Entry[], old: (V[] | undefined)[]): void {
    this.indexes.forEach((index, i) => {
      for (const row of old) if (row) this.keys![i].delete(this.keyOf(row, index));
      for (const [id, row] of list) this.keys![i].set(this.keyOf(row, index), id);
    });
  }

  insert(rows: V[][]): Entry[] {
    const list = rows.map((row): Entry => [this.nextId++, row]);
    this.check(list, 'INSERT');
    this.index(list, []);
    this.put(list, []);
    return list;
  }

  update(list: Entry[]): void {
    this.check(list, 'UPDATE');
    const old = list.map(([id]) => this.list.get(id));
    this.index(list, old);
    this.put(list, old);
  }

  remove(ids: bigint[]): void {
    const before = this.list;
    this.isTouched = true;
    this.list = new Map(before);
    this.keys = undefined;
    ids.forEach((id) => this.list.delete(id));
    this.journal?.push(() => {
      this.keys = undefined;
      this.list = before;
    });
  }

  /** Changes the design, and with it each row. */
  redesign(design: OwnTable['design'], change: (row: V[]) => V[]): void {
    const { design: oldDesign, list } = this;
    this.design = design;
    this.list = new Map([...list].map(([id, row]) => [id, change(row)]));
    this.keys = undefined;
    const undo = (): void => {
      this.design = oldDesign;
      this.list = list;
      this.keys = undefined;
    };
    try {
      this.checkAll();
    } catch (e) {
      undo();
      throw e;
    }
    this.journal?.push(undo);
  }

  /** New rules must hold for the rows that are there already. */
  private checkAll(): void {
    const rows = this.rows();
    this.indexes.forEach((index) => {
      const seen = new Set<string>();
      for (const [, row] of rows) {
        const key = this.keyOf(row, index);
        if (seen.has(key)) throw new SqlError(1505, `The CREATE UNIQUE INDEX statement terminated because a duplicate key was found for the object name '${this.short}' and the index name '${index.name}'. The duplicate key value is (${index.columns.map((c) => (row[c] === null ? '<NULL>' : textOf(row[c], this.columns[c].type))).join(', ')}).`);
        seen.add(key);
      }
    });
    for (const [, row] of rows) {
      this.columns.forEach((c, i) => {
        if (row[i] === null && !c.nullable && !c.computed) throw noNull(c.name, this, 'UPDATE');
      });
    }
  }
}

const noNull = (column: string, table: SqlTable, what: 'INSERT' | 'UPDATE'): SqlError => new SqlError(515, `Cannot insert the value NULL into column '${column}', table '${table.path}'; column does not allow nulls. ${what} fails.`);

// ---- the tables of the project

const PARTITION = 5_637_144_576n;
const REAL: SqlType = { k: 'decimal', p: 32, s: 6 };
const DAY = (v: Value): bigint => FIRST_DAY_1900 + BigInt(v as number) * TICKS_DAY;

interface Field {
  /** The place in the row of X++. */
  at: number;
  type: SqlType;
  key: string;
}

function sqlType(key: string): SqlType {
  const [kind, detail] = key.split(':');
  switch (kind) {
    case 'str':
      return nvarchar(detail ? Number(detail) : MAX);
    case 'int64':
      return BIGINT;
    case 'real':
      return REAL;
    case 'date':
    case 'utcdatetime':
      return { k: 'datetime' };
    case 'guid':
      return { k: 'uniqueidentifier' };
    default:
      return INT;
  }
}

/** A table of the project as Dynamics 365 has it in its database. No column allows NULL there. */
export class ProjectTable implements SqlTable {
  readonly columns: Column[];
  private readonly fields: Field[] = [];
  private readonly table: TableCode;
  private readonly program: Program;
  private readonly data: Data;
  private readonly journal: Journal;
  private readonly isOpen: () => boolean;

  constructor(table: TableCode, program: Program, data: Data, journal: Journal, isOpen: () => boolean) {
    this.table = table;
    this.program = program;
    this.data = data;
    this.journal = journal;
    this.isOpen = isOpen;
    const add = (at: number, name: string, key: string): void => {
      const type = sqlType(key);
      this.fields.push({ at, type, key });
      this.columns.push({ name, type, nullable: false });
    };
    this.columns = [];
    table.fields.forEach((f, i) => add(i + SYSTEM_FIELDS.length, f.name, f.type));
    if (table.created) {
      add(CREATEDDATETIME, 'CreatedDateTime', 'utcdatetime');
      add(CREATEDBY, 'CreatedBy', 'str:20');
    }
    if (table.modified) {
      add(MODIFIEDDATETIME, 'ModifiedDateTime', 'utcdatetime');
      add(MODIFIEDBY, 'ModifiedBy', 'str:20');
    }
    if (table.company) add(DATAAREAID, 'DataAreaId', 'str:4');
    add(RECVERSION, 'RecVersion', 'int');
    add(RECID, 'RecId', 'int64');
    this.columns.push({ name: 'Partition', type: BIGINT, nullable: false, hidden: true });
  }

  get name(): string {
    return this.table.name;
  }

  get path(): string {
    return `AxDB.dbo.${this.name}`;
  }

  private get list(): Map<bigint, Row> {
    return (this.data.tables[this.table.name.toLowerCase()] ??= new Map());
  }

  private toSql(v: Value, { key }: Field): V {
    const [kind] = key.split(':');
    switch (kind) {
      case 'str':
      case 'int':
      case 'int64':
      case 'guid':
        return v as V;
      case 'real':
        return convert(v as Dec, { k: 'decimal', p: 38, s: 0 }, REAL);
      case 'boolean':
        return v ? 1 : 0;
      case 'date':
        return DAY(v);
      case 'utcdatetime':
        return FIRST_DAY_1900 + BigInt(v as number) * 10_000_000n;
      case 'enum':
        return v as number;
      default:
        return notYet(`a column of the type ${kind}`);
    }
  }

  private toXpp(v: V, { key }: Field): Value {
    switch (key.split(':')[0]) {
      case 'boolean':
        return v !== 0;
      case 'date':
        return Number(((v as bigint) - FIRST_DAY_1900) / TICKS_DAY);
      case 'utcdatetime':
        return Number(((v as bigint) - FIRST_DAY_1900) / 10_000_000n);
      default:
        return v as Value;
    }
  }

  rows(): Entry[] {
    return [...this.list].map(([id, row]) => [id, [...this.fields.map((f) => this.toSql(row[f.at], f)), PARTITION]]);
  }

  remark(column: number): string | undefined {
    const [kind, name] = this.fields[column]?.key.split(':') ?? [];
    const info = kind === 'enum' ? this.program.enums[name.toLowerCase()] : undefined;
    return info?.elements.some((e) => e.numberUnknown) ? `No source confirms the numbers of the enum ${info.name}, so ${this.name}.${this.columns[column].name} may have other numbers in a real database.` : undefined;
  }

  missing(column: number): V {
    const field = this.fields[column];
    if (!field) return PARTITION;
    if (field.at === RECID) return null;
    if (field.at === RECVERSION) return 1;
    if (field.at === DATAAREAID) return 'dat';
    return isText(field.type) ? '' : field.type.k === 'datetime' ? FIRST_DAY_1900 : field.type.k === 'decimal' ? { m: 0n, s: 6 } : field.type.k === 'bigint' ? 0n : field.type.k === 'uniqueidentifier' ? '00000000-0000-0000-0000-000000000000' : 0;
  }

  private undo(step: Undo): void {
    step.isProject = true;
    this.journal.push(step);
  }

  /** The rows as X++ has them. A value that did not change keeps all of its digits. */
  private convert(id: bigint, row: V[], old?: Row): Row {
    const result: Row = old ? old.slice() : this.program.classes.find((c) => c.table === this.table)!.fields.slice();
    this.fields.forEach((f, i) => {
      if (row[i] === null) throw noNull(this.columns[i].name, this, old ? 'UPDATE' : 'INSERT');
      if (old && keyOf(f.type, this.toSql(old[f.at], f)) === keyOf(f.type, row[i]) && (!isText(f.type) || old[f.at] === row[i])) return;
      result[f.at] = this.toXpp(row[i], f);
    });
    result[RECID] = id;
    return result;
  }

  private put(list: Row[]): void {
    const rows = this.list;
    touch(this.data, this.name.toLowerCase(), this.isOpen());
    const old = list.map((row) => rows.get(row[RECID] as bigint));
    try {
      putRows(this.table, rows, list);
    } catch (e) {
      if (!(e instanceof RunError) || e.kind !== 'error') throw e;
      const index = /The index (\w+)/.exec(e.message)?.[1] ?? '';
      const values = /with [^]*? already/.exec(e.message)?.[0].replace(/^with (\w+, )*\w+ | already$/g, '') ?? '';
      throw new SqlError(2601, `Cannot insert duplicate key row in object 'dbo.${this.name}' with unique index '${index}'. The duplicate key value is (${values}).`, undefined, 14);
    }
    this.undo(() => {
      const added = list.filter((_, i) => !old[i]);
      if (added.length) removeRows(this.table, rows, added);
      const changed = old.filter((row) => row !== undefined);
      if (changed.length) putRows(this.table, rows, changed);
    });
  }

  insert(rows: V[][]): Entry[] {
    const at = this.fields.findIndex((f) => f.at === RECID);
    const list = rows.map((row): Entry => {
      const id = (row[at] as bigint | null) ?? this.data.nextRecId++;
      if (id >= this.data.nextRecId) this.data.nextRecId = id + 1n;
      if (this.list.has(id)) throw new SqlError(2601, `Cannot insert duplicate key row in object 'dbo.${this.name}' with unique index 'RecId'. The duplicate key value is (${id}).`, undefined, 14);
      return [id, row.map((v, i) => (i === at ? id : v))];
    });
    this.put(list.map(([id, row]) => this.convert(id, row)));
    return list;
  }

  update(list: Entry[]): void {
    const at = this.fields.findIndex((f) => f.at === RECID);
    if (list.some(([id, row]) => row[at] !== id)) notYet('an UPDATE of RecId');
    this.put(list.map(([id, row]) => this.convert(id, row, this.list.get(id))));
  }

  remove(ids: bigint[]): void {
    const rows = this.list;
    touch(this.data, this.name.toLowerCase(), this.isOpen());
    const old = ids.map((id) => rows.get(id)!);
    const order = [...rows.keys()];
    removeRows(this.table, rows, old);
    this.undo(() => {
      putRows(this.table, rows, old);
      // The rows go back to their old places.
      const back = order.map((id): [bigint, Row] => [id, rows.get(id)!]);
      rows.clear();
      for (const [id, row] of back) rows.set(id, row);
    });
  }
}
