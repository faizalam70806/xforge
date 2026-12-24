// Runs a script, one statement after the other: variables, transactions, errors, procedures and cursors.
// A statement is bound first and runs then. The check while somebody types binds everything and runs nothing.

import type { Argument, Assignment, Batch, Body, Constraint, Cte, Expr, OutputClause, Param, Query, Select, Source, Statement, TableBody } from './ast.ts';
import { Binder, into, Scope, type Bound, type Col, type Env, type Plan, type Source2, type View, type World } from './bind.ts';
import type { Catalog } from './catalog.ts';
import type { Surroundings } from './functions.ts';
import { near } from '../near.ts';
import { parseSql } from './parser.ts';
import { OwnTable, ProjectTable, type CodeObject, type Column, type Entry, type OwnIndex, type OwnTableData, type SqlTable } from './tables.ts';
import { BIGINT, commonType, convert, INT, isNumber, isText, isWhole, keyOf, notYet, NULL, nvarchar, showValue, SqlError, textOf, toNumber, typeText, type SqlType, type V } from './values.ts';

export interface Grid {
  columns: { name: string; type: string; isNumber: boolean }[];
  /** Nothing in a cell means NULL. */
  rows: (string | null)[][];
  /** All rows, also those that are left out here. */
  total: number;
}
export type SqlItem =
  | { k: 'text'; text: string; at?: number }
  | { k: 'warning'; text: string; at?: number }
  | { k: 'error'; number: number; severity: number; state: number; text: string; at?: number; procedure?: string; line?: number; isOurs: boolean }
  | { k: 'grid'; grid: Grid; at: number };

export interface SqlHost {
  show(item: SqlItem): void;
  /** Milliseconds since 1970. */
  now(): number;
  random(): number;
  company: string;
  user: string;
}

export interface SqlResult {
  cols: Col[];
  rows: V[][];
}
/** A value for @name, which a program sends with its SQL. */
export interface SqlParameter {
  name: string;
  type: SqlType;
  value: V;
}

const GRID_ROWS = 5000;
const MOST_WORK = 30_000_000;
const MOST_LEVELS = 32;
const EMPTY: Env = { row: [] };

type Cell = { type: SqlType; value: V } | { table: OwnTable };
interface Frame {
  vars: Map<string, Cell>;
  /** The text of the batch or procedure, and where it starts in it. */
  text: string;
  from: number;
  procedure?: string;
  /** The call in the script that led here. */
  at?: number;
  temporary: OwnTable[];
  returns?: SqlType;
}
type Signal = 'break' | 'continue' | { value: V } | undefined;
type Run = Generator<void, Signal>;
type Step = () => void;

interface Cursor {
  plan: Plan;
  scroll: boolean;
  rows?: V[][];
  at: number;
}

/** The rest of the batch does not run. The message is on the screen already. */
class Abort extends Error {}

/** Errors in names and types, which SQL Server finds before a statement starts. */
const NAMES = new Set([102, 107, 108, 109, 110, 116, 130, 137, 141, 145, 147, 156, 164, 174, 195, 205, 206, 207, 208, 209, 213, 240, 252, 257, 263, 264, 271, 313, 402, 1013, 1033, 1062, 4104, 4108, 4112, 4121, 4145, 8117, 8120, 8133, 8155, 8156, 8158, 8161, 10741, 10753]);
/** After these errors, the rest of the batch does not run and an open transaction ends. */
const FATAL = new Set([241, 242, 244, 245, 248, 295, 8114, 8169, 9803, 235, 530]);
/** Only a run can tell these: the script itself may make or drop the object before. */
const LATER = new Set([208, 2714, 3701, 2812, 4902, 1767]);

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const lineOf = (text: string, from: number, at: number): number => text.slice(from, at).split('\n').length - (from > 0 && text.slice(from, at).includes('\n') ? 1 : 0);

export class Session implements World {
  epoch = 0;
  readonly surroundings: Surroundings;
  readonly catalog: Catalog;
  /** Table variables do not take part in transactions, but a failed statement does not change them. */
  private readonly scratch: (() => void)[] = [];
  host: SqlHost;
  private readonly isDry: boolean;
  /** Is there a transaction of the X++ program that runs this SQL? */
  private readonly isOuterOpen: (() => boolean) | undefined;
  private frame: Frame = { vars: new Map(), text: '', from: 0, temporary: [] };
  private clock = 0;
  private seed: number | undefined;
  private steps = 0;
  private spent = 0;
  private tries = 0;
  private level = 0;
  private rowcount = 0;
  private lastError = 0;
  private fetchStatus = 0;
  private lastIdentity: bigint | null = null;
  private noCount = false;
  private xactAbort = false;
  private identityInsert: SqlTable | undefined;
  private readonly savepoints = new Map<string, number>();
  private readonly cursors = new Map<string, Cursor>();
  private readonly parsed = new Map<string, Statement>();
  private cache = new WeakMap<object, { version: number; frame?: Frame; made: unknown }>();
  /** Did the last statement read a table variable? Its plan belongs to one call then. */
  private usesVariable = false;
  /** INSERT ... EXEC takes the results. */
  private capture: SqlResult[] | undefined;
  private shown = 0;
  private params: SqlParameter[] = [];
  /** A program gets its results with their values and not as texts. */
  results: SqlResult[] | undefined;
  /** How many rows each statement gave or changed. */
  readonly counts: number[] = [];
  private pending: (() => void)[] = [];
  private depth = 0;
  /** The tables that this batch makes itself. */
  private readonly fresh = new Set<string>();
  private noted = new Set<string>();

  constructor(catalog: Catalog, host: SqlHost, isDry = false, isOuterOpen?: () => boolean) {
    this.catalog = catalog;
    this.isOuterOpen = isOuterOpen;
    this.host = host;
    this.isDry = isDry;
    this.surroundings = {
      now: () => this.clock,
      random: (seed) => this.random(seed),
      company: host.company,
      user: host.user,
      tran: 0,
      isDoomed: false,
      identity: null,
      objectId: (name, kind) => this.objectId(name, kind),
    };
  }

  // ---- what the binder asks for

  work(n: number): void {
    if ((this.spent += n) > MOST_WORK) throw new SqlError(0, 'The playground stops this query, because it needs too much work. Is there a join without its condition?', undefined, 16, 1, true);
  }

  table(parts: string[], at: number): SqlTable | View {
    const found = this.catalog.table(parts, at);
    if (!('kind' in found)) return found;
    const view = this.code(found) as Statement & { k: 'createView' };
    return { name: found.name, query: view.query, columns: view.columns };
  }

  tableVariable(name: string, at: number): SqlTable {
    this.usesVariable = true;
    const cell = this.frame.vars.get(name);
    if (!cell) throw new SqlError(1087, `Must declare the table variable "${name}".${near(name, [...this.frame.vars.keys()])}`, at, 15);
    if (!('table' in cell)) throw new SqlError(1087, `Must declare the table variable "${name}". It holds a single value and no table.`, at, 15);
    return cell.table;
  }

  variable(name: string, at: number): { type: SqlType; get(): V } {
    const cell = this.frame.vars.get(name);
    if (!cell || 'table' in cell) throw new SqlError(137, `Must declare the scalar variable "${name}".${near(name, [...this.frame.vars.keys()])}`, at, 15);
    return { type: cell.type, get: () => (this.frame.vars.get(name) as { value: V }).value };
  }

  assign(name: string, from: SqlType, at: number): (v: V) => void {
    const { type } = this.variable(name, at);
    commonType(from, type, at);
    return (v) => ((this.frame.vars.get(name) as { value: V }).value = convert(v, from, type, { isCast: true }));
  }

  system(name: string, at: number): Bound {
    const int = (run: () => number): Bound => ({ type: INT, run });
    switch (name) {
      case '@@rowcount':
        return int(() => this.rowcount);
      case '@@error':
        return int(() => this.lastError);
      case '@@trancount':
        return int(() => this.surroundings.tran);
      case '@@fetch_status':
        return int(() => this.fetchStatus);
      case '@@nestlevel':
        return int(() => this.level);
      case '@@identity':
        return { type: { k: 'decimal', p: 38, s: 0 }, run: () => (this.lastIdentity === null ? null : { m: this.lastIdentity, s: 0 }) };
      default:
        return notYet(name, at);
    }
  }

  isFunction(name: string): boolean {
    const found = this.catalog.find([name]);
    return found !== undefined && 'kind' in found && found.kind === 'function';
  }

  scalar(name: string, args: Bound[], at: number): Bound {
    const found = this.catalog.find([name]);
    if (!found || !('kind' in found) || found.kind !== 'function') {
      const names = [...this.catalog.code.values()].filter((c) => c.kind === 'function').map((c) => c.name);
      throw new SqlError(4121, `Cannot find either column "dbo" or the user-defined function or aggregate "dbo.${name}", or the name is ambiguous.${near(name, names)}`, at);
    }
    const f = this.code(found) as Statement & { k: 'createFunction' };
    if (f.returns === 'table') throw new SqlError(4121, `The function dbo.${name} gives a table. Use it behind FROM.`, at);
    if (args.length !== f.params.length) throw new SqlError(args.length < f.params.length ? 313 : 8144, args.length < f.params.length ? `An insufficient number of arguments were supplied for the procedure or function dbo.${found.name}.` : `Procedure or function dbo.${found.name} has too many arguments specified.`, at);
    const { returns } = f;
    const runs = args.map((a, i) => into(a, f.params[i].type));
    return { type: returns, run: (env) => this.callFunction(found, f, runs.map((run) => run(env)), returns, at) };
  }

  tableFunction(name: string): { params: Param[]; query: Query } | undefined {
    const found = this.catalog.find([name]);
    if (!found || !('kind' in found) || found.kind !== 'function') return undefined;
    const f = this.code(found) as Statement & { k: 'createFunction' };
    return f.query && { params: f.params, query: f.query };
  }

  private code({ text }: CodeObject): Statement {
    let code = this.parsed.get(text);
    if (!code) this.parsed.set(text, (code = parseSql(text)[0].statements[0]));
    return code;
  }

  private callFunction(object: CodeObject, f: Statement & { k: 'createFunction' }, values: V[], returns: SqlType, at: number): V {
    this.work(20);
    const vars = new Map<string, Cell>(f.params.map((p, i) => [p.name, { type: p.type, value: values[i] }]));
    const { rowcount, clock } = this;
    this.tries++;
    const run = this.inside({ vars, text: object.text, from: 0, procedure: object.name, at, temporary: [], returns }, f.body, at);
    try {
      for (;;) {
        const { done, value } = run.next();
        if (!done) continue;
        return typeof value === 'object' ? value.value : null;
      }
    } finally {
      this.tries--;
      this.rowcount = rowcount;
      this.clock = clock;
    }
  }

  private random(seed?: number): number {
    if (seed === undefined && this.seed === undefined) return this.host.random();
    // The numbers behind a seed are the same each time, but they are not those of SQL Server.
    if (seed !== undefined) this.note('RAND with a seed gives the same number each time, as in SQL Server. The number itself is another one than there.');
    let x = seed ?? this.seed!;
    x = Math.imul(x ^ 0x5bd1e995, 0x2545f491) >>> 0;
    this.seed = (x ^ (x >>> 13)) >>> 0;
    return this.seed / 2 ** 32;
  }

  /** Something about the playground that a result needs, once per run. */
  note(text: string): void {
    if (this.isDry || this.noted.has(text)) return;
    this.noted.add(text);
    this.host.show({ k: 'warning', text });
  }

  private objectId(text: string, kind?: string): number | null {
    const parts = text.replace(/[[\]"]/g, '').split('.').filter((p, i, all) => p || i < all.length - 1);
    const found = this.catalog.find(parts.filter(Boolean));
    if (!found) return null;
    const is = 'kind' in found ? { view: ['V'], procedure: ['P'], function: ['FN', 'IF'] }[found.kind] : ['U'];
    if (kind !== undefined && !is.includes(kind.trim().toUpperCase())) return null;
    let id = 7;
    for (const c of found.name.toLowerCase()) id = (Math.imul(id, 31) + c.charCodeAt(0)) & 0x3fffffff;
    return id;
  }

  // ---- the script

  /** Gives control back again and again, so that Stop works. */
  *script(text: string, params: SqlParameter[] = []): Generator<void, void> {
    this.params = params;
    let batches: Batch[];
    try {
      batches = parseSql(text);
    } catch (e) {
      if (!(e instanceof SqlError)) throw e;
      return this.showError(e);
    }
    for (const batch of batches) {
      for (let i = 0; i < batch.times; i++) {
        const wrong = new Session(this.catalog.copy(), this.host, true).prove(batch, params).filter((e) => !LATER.has(e.number));
        if (wrong.length) {
          wrong.forEach((e) => this.showError(e));
          break;
        }
        if (!(yield* this.batch(batch, text))) return;
      }
    }
    if (this.surroundings.tran) {
      this.host.show({ k: 'warning', text: 'The transaction is still open: COMMIT is missing. The playground takes its changes back, as a database does when the connection ends.' });
      this.rollback();
    }
    if (!this.shown) this.host.show({ k: 'text', text: 'Commands completed successfully.' });
  }

  /** Gives false when the playground does not know how the script goes on. */
  private *batch({ statements, at }: Batch, text: string): Generator<void, boolean> {
    this.frame = { vars: cells(this.params), text, from: at, temporary: [] };
    this.tries = 0;
    try {
      this.hoist(statements);
      yield* this.list(statements);
    } catch (e) {
      if (!(e instanceof Abort)) {
        if (!(e instanceof SqlError)) throw e;
        this.showError(e);
        if (e.isOurs) {
          if (this.surroundings.tran) this.rollback();
          return false;
        }
      }
    }
    if (this.surroundings.isDoomed) {
      this.rollback();
      this.showError(new SqlError(3998, 'Uncommittable transaction is detected at the end of the batch. The transaction is rolled back.'));
    }
    return true;
  }

  /** All variables of a batch exist from its start. */
  private hoist(statements: Statement[]): void {
    for (const s of statements) {
      if (s.k === 'declare') s.items.forEach((item) => this.addVariable(item));
      this.hoist(inner(s));
    }
  }

  private addVariable({ name, type, table, at }: (Statement & { k: 'declare' })['items'][number]): void {
    if (this.frame.vars.has(name)) throw new SqlError(134, `The variable name '${name}' has already been declared. Variable names must be unique within a query batch or stored procedure.`, at, 15);
    this.frame.vars.set(name, table ? { table: this.design(name, table, this.scratch) } : { type: type!, value: null });
  }

  private *list(statements: Statement[]): Run {
    for (const s of statements) {
      const signal = yield* this.one(s);
      if (signal) return signal;
    }
    return undefined;
  }

  private *one(s: Statement): Run {
    if (++this.steps % 200 === 0) yield;
    this.spent = 0;
    switch (s.k) {
      case 'block':
        return yield* this.list(s.body);
      case 'if': {
        const holds = this.guard(s, () => this.condition(s, s.test));
        if (holds === undefined) return undefined;
        this.rowcount = 0;
        return holds ? yield* this.one(s.then) : s.other ? yield* this.one(s.other) : undefined;
      }
      case 'while':
        for (;;) {
          if (!this.guard(s, () => this.condition(s, s.test))) return undefined;
          const signal = yield* this.one(s.body);
          if (signal === 'break') return undefined;
          if (typeof signal === 'object') return signal;
          if (++this.steps % 200 === 0) yield;
        }
      case 'try':
        return yield* this.attempt(s);
      case 'break':
      case 'continue':
        return s.k;
      case 'return': {
        const { returns } = this.frame;
        const value = s.e ? this.guard(s, () => ({ value: this.made(s, () => into(new Binder(this).value(s.e!), returns ?? INT))(EMPTY) })) : { value: this.frame.procedure && !returns ? 0 : null };
        return value ?? { value: null };
      }
      case 'execute':
        return yield* this.execute(s);
      case 'insert':
        if (s.call) return yield* this.insertCall(s, s.call);
        break;
    }
    this.guard(s, () => {
      this.made(s, () => this.compile(s))();
      return true;
    });
    return undefined;
  }

  /** Runs a part that either happens as a whole or not at all. */
  private guard<T>(s: Statement, run: () => T): T | undefined {
    const { journal } = this.catalog;
    const mark = journal.length;
    this.scratch.length = 0;
    this.epoch++;
    this.clock = this.host.now();
    const { rowcount } = this;
    try {
      const result = run();
      this.lastError = 0;
      if (!this.surroundings.tran && !this.isOuterOpen?.()) journal.length = 0;
      return result;
    } catch (e) {
      const error = asSqlError(e);
      this.undoTo(mark);
      while (this.scratch.length) this.scratch.pop()!();
      this.rowcount = s.k === 'if' || s.k === 'while' ? rowcount : 0;
      return this.failed(error, s.at);
    }
  }

  private failed(e: SqlError, at: number): undefined {
    const { frame } = this;
    e.at ??= at;
    const known = e as SqlError & { line?: number; frame?: Frame; place?: number };
    if (!known.frame) {
      known.frame = frame;
      known.line = lineOf(frame.text, frame.from, e.at);
      e.procedure = frame.procedure;
      known.place = frame.at ?? e.at;
    }
    this.lastError = e.number;
    if (e.isOurs || this.tries > 0) throw e;
    this.showError(e);
    const isRaised = e.number === 50000 && 'raised' in e;
    if (!isRaised && (this.xactAbort || FATAL.has(e.number)) && this.surroundings.tran) this.rollback();
    if (!isRaised && (this.xactAbort || FATAL.has(e.number) || NAMES.has(e.number) || 'thrown' in e)) throw new Abort();
    if (ENDS.has(e.number)) this.host.show({ k: 'text', text: 'The statement has been terminated.' });
    return undefined;
  }

  private *attempt(s: Statement & { k: 'try' }): Run {
    const { frame, tries, level } = this;
    this.tries++;
    let error: SqlError & { frame?: Frame };
    try {
      const signal = yield* this.list(s.body);
      this.tries = tries;
      return signal;
    } catch (e) {
      this.tries = tries;
      if (!(e instanceof SqlError) || e.isOurs) throw e;
      error = e;
    }
    this.frame = frame;
    this.level = level;
    // A wrong name in the same batch is no error that CATCH gets.
    if (NAMES.has(error.number) && error.frame === frame) {
      if (tries > 0) throw error;
      this.showError(error);
      throw new Abort();
    }
    const { surroundings } = this;
    if (surroundings.tran && (this.xactAbort || FATAL.has(error.number))) surroundings.isDoomed = true;
    const before = surroundings.error;
    surroundings.error = error;
    this.lastError = error.number;
    try {
      return yield* this.list(s.handler);
    } finally {
      surroundings.error = before;
    }
  }

  private condition(s: Statement, test: Expr): boolean {
    return this.made(s, () => new Binder(this).test(test))(EMPTY) === true;
  }

  /** What a statement was bound to, while the tables have the same design. */
  private made<T>(key: object, make: () => T): T {
    const { version } = this.catalog;
    const known = this.cache.get(key);
    if (known && known.version === version && (!known.frame || known.frame === this.frame)) return known.made as T;
    this.usesVariable = false;
    const made = make();
    this.cache.set(key, { version, made, frame: this.usesVariable ? this.frame : undefined });
    return made;
  }

  private showError(e: SqlError & { line?: number; place?: number }): void {
    this.shown++;
    this.host.show({ k: 'error', number: e.number, severity: e.severity, state: e.state, text: e.message, at: e.place ?? e.at, procedure: e.procedure, line: e.procedure ? e.line : undefined, isOurs: e.isOurs });
  }

  private count(n: number): void {
    this.rowcount = n;
    if (!this.frame.returns) this.counts.push(n);
    if (this.noCount || this.isDry || this.frame.returns) return;
    this.shown++;
    this.host.show({ k: 'text', text: `(${n} row${n === 1 ? '' : 's'} affected)` });
  }

  private grid(cols: Col[], rows: V[][], at: number): void {
    const taker = this.capture ?? this.results;
    if (taker) {
      taker.push({ cols, rows });
      return;
    }
    this.shown++;
    this.host.show({
      k: 'grid', at: this.frame.at ?? at,
      grid: {
        columns: cols.map((c) => ({ name: c.name, type: typeText(c.type.k === 'null' ? INT : c.type), isNumber: isNumber(c.type) })),
        rows: rows.slice(0, GRID_ROWS).map((row) => row.map((v, i) => showValue(v, cols[i].type))),
        total: rows.length,
      },
    });
  }

  // ---- transactions

  private undoTo(mark: number): void {
    const { journal } = this.catalog;
    while (journal.length > mark) journal.pop()!();
  }

  private rollback(): void {
    this.undoTo(0);
    this.surroundings.tran = 0;
    this.surroundings.isDoomed = false;
    this.savepoints.clear();
  }

  private writable(): void {
    if (this.surroundings.isDoomed) throw new SqlError(3930, 'The current transaction cannot be committed and cannot support operations that write to the log file. Roll back the transaction.');
  }

  private transaction(s: Statement & { k: 'begin' | 'commit' | 'rollback' | 'save' }): Step {
    const { surroundings, savepoints } = this;
    switch (s.k) {
      case 'begin':
        return () => {
          if (this.isOuterOpen?.()) notYet('BEGIN TRANSACTION in the SQL of a program that has a ttsbegin open');
          surroundings.tran++;
        };
      case 'commit':
        return () => {
          if (!surroundings.tran) throw new SqlError(3902, 'The COMMIT TRANSACTION request has no corresponding BEGIN TRANSACTION.');
          this.writable();
          if (--surroundings.tran === 0) savepoints.clear();
        };
      case 'save':
        return () => {
          if (!surroundings.tran) throw new SqlError(628, 'Cannot issue SAVE TRANSACTION when there is no active transaction.');
          this.writable();
          savepoints.set(s.name ?? '', this.catalog.journal.length);
        };
      default:
        return () => {
          if (!surroundings.tran) throw new SqlError(3903, 'The ROLLBACK TRANSACTION request has no corresponding BEGIN TRANSACTION.');
          const mark = s.name === undefined ? undefined : savepoints.get(s.name);
          if (mark === undefined) return this.rollback();
          this.writable();
          this.undoTo(mark);
        };
    }
  }

  // ---- the statements

  private compile(s: Statement): Step {
    const binder = new Binder(this);
    switch (s.k) {
      case 'select':
        return this.select(s.query, s.at);
      case 'insert':
        return this.insert(s, this.source(s.query, s.ctes, this.target(s.target, s.at), s.columns, s.at));
      case 'update':
      case 'delete':
        return this.change(s);
      case 'merge':
        return this.merge(s);
      case 'truncate': {
        const table = this.target(s.target, s.at);
        return () => {
          this.writable();
          if (table instanceof OwnTable) {
            if (this.children(table).length) throw new SqlError(4712, `Cannot truncate table '${table.name}' because it is being referenced by a FOREIGN KEY constraint.`);
            const old = table.nextIdentity;
            table.nextIdentity = table.columns.find((c) => c.identity)?.identity!.seed ?? 1n;
            this.catalog.journal.push(() => (table.nextIdentity = old));
          }
          table.remove(table.rows().map(([id]) => id));
        };
      }
      case 'declare': {
        const sets = s.items.filter((i) => i.init).map((i) => {
          const b = binder.value(i.init!);
          const put = this.assign(i.name, b.type, i.at);
          return () => put(b.run(EMPTY));
        });
        return () => sets.forEach((set) => set());
      }
      case 'set': {
        const b = binder.value(s.e);
        const put = this.assign(s.name, b.type, s.at);
        return () => {
          put(b.run(EMPTY));
          this.rowcount = 1;
        };
      }
      case 'print': {
        const b = binder.value(s.e);
        return () => {
          const v = b.run(EMPTY);
          this.shown++;
          this.host.show({ k: 'text', text: v === null ? '' : textOf(v, b.type), at: this.frame.at ?? s.at });
          this.rowcount = 0;
        };
      }
      case 'throw':
        return this.throwing(s);
      case 'raiserror':
        return this.raising(s);
      case 'option':
        return () => {
          if (s.name === 'NOCOUNT') this.noCount = s.on;
          if (s.name === 'XACT_ABORT') this.xactAbort = s.on;
        };
      case 'identityInsert': {
        const table = this.catalog.ownTable(s.table, s.at);
        return () => {
          if (!table.columns.some((c) => c.identity)) throw new SqlError(8106, `Table '${table.name}' does not have the identity property. Cannot perform SET operation.`);
          if (s.on && this.identityInsert && this.identityInsert !== table) throw new SqlError(8107, `IDENTITY_INSERT is already ON for table '${this.identityInsert.path}'. Cannot perform SET operation for table '${table.name}'.`);
          this.identityInsert = s.on ? table : undefined;
          this.catalog.version++;
        };
      }
      case 'begin':
      case 'commit':
      case 'rollback':
      case 'save':
        return this.transaction(s);
      case 'cursor':
      case 'open':
      case 'close':
      case 'deallocate':
      case 'fetch':
        return this.cursor(s);
      case 'use':
        return () => {
          if (!same(s.name, 'AxDB')) throw new SqlError(911, `Database '${s.name}' does not exist. Make sure that the name is entered correctly. The database of the playground is AxDB.`);
        };
      case 'createTable':
        return () => {
          this.writable();
          const name = this.newName(s.name, s.at);
          this.make(this.design(name, s.body, this.catalog.journal), s.at);
        };
      case 'alterTable':
        return () => {
          this.writable();
          this.alter(s);
        };
      case 'createIndex':
        return () => {
          this.writable();
          this.createIndex(s);
        };
      case 'drop':
        return () => {
          this.writable();
          s.names.forEach((name) => this.drop(s, name));
        };
      case 'createView':
      case 'createProcedure':
      case 'createFunction':
        return () => {
          this.writable();
          const kind = s.k === 'createView' ? 'view' : s.k === 'createProcedure' ? 'procedure' : 'function';
          this.catalog.putCode({ kind, name: this.newName(s.name, s.at), text: s.text }, s.or, s.at);
        };
      default:
        return notYet(s.k, s.at);
    }
  }

  private newName(parts: string[], at: number): string {
    const name = this.catalog.plain(parts);
    if (!name) throw new SqlError(2760, `The specified schema name "${parts.at(-2)}" either does not exist or you do not have permission to use it. The playground has the schema dbo.`, at);
    if (name.startsWith('##')) notYet('a global temporary table', at);
    return name;
  }

  private make(table: OwnTable, at: number): void {
    this.catalog.add(table, at);
    if (table.name.startsWith('#')) this.frame.temporary.push(table);
  }

  private select(query: Query, at: number): Step {
    const plan = new Binder(this).query(query);
    const first = firstSelect(query.body);
    const isAssignment = first.items.some((i) => i.variable !== undefined);
    const { into: name } = first;
    if (!name) {
      return () => {
        const rows = plan.run();
        if (isAssignment) {
          this.rowcount = rows.length;
          return;
        }
        this.grid(plan.cols, rows, at);
        this.count(rows.length);
      };
    }
    const seen = new Set<string>();
    const columns = plan.cols.map((c, i): Column => {
      if (!c.name) throw new SqlError(1038, `An object or column name is missing or empty. For SELECT INTO statements, verify each column has a name. Column ${i + 1} needs one: give it with AS.`, at, 15);
      if (seen.has(c.name.toLowerCase())) throw new SqlError(2705, `Column names in each table must be unique. Column name '${c.name}' in table '${name.at(-1)}' is specified more than once.`, at);
      seen.add(c.name.toLowerCase());
      const from = c.base && c.base.table.columns[c.base.column];
      return { name: c.name, type: c.type.k === 'null' ? INT : c.type, nullable: from?.nullable ?? true, identity: first.from?.k === 'table' ? from?.identity : undefined };
    });
    return () => {
      this.writable();
      const table = new OwnTable({ name: this.newName(name, at), columns, unique: [], checks: [], foreign: [], rows: [] }, this.catalog.journal);
      this.make(table, at);
      if (this.isDry) return;
      const rows = plan.run();
      table.insert(rows);
      const identity = columns.findIndex((c) => c.identity);
      if (identity >= 0) for (const row of rows) this.passIdentity(table, row[identity]);
      this.count(rows.length);
    };
  }

  private target(parts: string[], at: number): SqlTable {
    if (parts[0].startsWith('@')) return this.tableVariable(parts[0], at);
    const table = this.table(parts, at);
    if ('query' in table) return notYet('a change of rows through a view', at);
    return table;
  }

  // ---- INSERT

  /** The rows that an INSERT brings, as a function for each column. */
  private source(query: Query | undefined, ctes: Cte[] | undefined, table: SqlTable, names: string[] | undefined, at: number): Feed {
    const columns = this.insertColumns(table, names, at);
    if (!query) return { columns: [], rows: () => [[]], types: [] };
    const plain = new Binder(this);
    plain.maxRecursion = query.maxRecursion ?? plain.maxRecursion;
    const binder = ctes ? plain.withCtes(ctes) : plain;
    const { body } = query;
    if (body.k === 'values' && !query.ctes) {
      const rows = body.rows.map((row) => row.map((e) => (isDefault(e) ? undefined : binder.value(e))));
      checkCount(rows[0].length, columns.length, names !== undefined, at);
      const types = rows[0].map((_, i) => rows.reduce((t, row, r) => (row[i] ? commonType(t, row[i].type, body.rows[r][i].at) : t), NULL));
      const runs = rows.map((row) => row.map((b, i) => b && into(b, types[i])));
      return { columns, types, rows: () => runs.map((row) => row.map((run) => run?.(EMPTY))) };
    }
    const plan = binder.query(query);
    checkCount(plan.cols.length, columns.length, names !== undefined, at);
    return { columns, types: plan.cols.map((c) => c.type), rows: () => plan.run() };
  }

  private insertColumns(table: SqlTable, names: string[] | undefined, at: number): number[] {
    const { columns } = table;
    const isOpen = this.identityInsert === table;
    if (!names) return columns.flatMap((c, i) => (c.computed || c.hidden || (c.identity && !isOpen) ? [] : [i]));
    const found = names.map((name) => this.columnOf(table, name, at));
    found.forEach((i, n) => {
      if (found.indexOf(i) !== n) throw new SqlError(264, `The column name '${columns[i].name}' is specified more than once in the SET clause or column list of an INSERT.`, at);
      if (columns[i].computed) throw new SqlError(271, `The column "${columns[i].name}" cannot be modified because it is either a computed column or is the result of a UNION operator.`, at);
    });
    return found;
  }

  private columnOf(table: SqlTable, name: string, at: number): number {
    const i = table.columns.findIndex((c) => same(c.name, name));
    if (i < 0) throw new SqlError(207, `Invalid column name '${name}'.${near(name, table.columns.map((c) => c.name))}`, at);
    return i;
  }

  private insert(s: Statement & { k: 'insert' }, feed: Feed): Step {
    const table = this.target(s.target, s.at);
    const put = this.inserter(table, feed);
    const output = s.output && this.output(s.output, table, []);
    return () => {
      const entries = put(feed.rows());
      output?.(entries.map((e) => ({ inserted: e })));
      this.count(entries.length);
    };
  }

  private inserter(table: SqlTable, { columns, types }: Pick<Feed, 'columns' | 'types'>): (rows: (V | undefined)[][]) => Entry[] {
    const binder = new Binder(this);
    const stores = columns.map((c, i) => this.store(table, c, types[i]));
    const defaults = table.columns.map((c) => c.default && into(binder.value(c.default), c.type));
    const identity = table.columns.findIndex((c) => c.identity);
    const isExplicit = identity >= 0 && columns.includes(identity);
    const after = this.rules(table, 'INSERT');
    return (rows) => {
      this.writable();
      if (isExplicit && this.identityInsert !== table) throw new SqlError(544, `Cannot insert explicit value for identity column in table '${table.name}' when IDENTITY_INSERT is set to OFF.`);
      if (!isExplicit && identity >= 0 && this.identityInsert === table) throw new SqlError(545, `Explicit value must be specified for identity column in table '${table.name}' either when IDENTITY_INSERT is set to ON or when a replication user is inserting into a NOT FOR REPLICATION identity column.`);
      const start = (i: number): V => defaults[i]?.(EMPTY) ?? (table.missing ? table.missing(i) : null);
      const list = rows.map((row) => {
        const full = table.columns.map((_, i): V => (columns.includes(i) || i === identity ? null : start(i)));
        row.forEach((v, i) => (full[columns[i]] = v === undefined ? start(columns[i]) : stores[i](v)));
        if (identity >= 0 && table instanceof OwnTable) {
          if (isExplicit) this.passIdentity(table, full[identity]);
          else {
            const { type, identity: rule } = table.columns[identity];
            const next = table.nextIdentity;
            table.nextIdentity += rule!.step;
            full[identity] = convert(next, BIGINT, type);
            this.lastIdentity = this.surroundings.identity = next;
          }
        }
        return full;
      });
      const entries = table.insert(list);
      after(entries);
      return entries;
    };
  }

  private passIdentity(table: OwnTable, v: V): void {
    if (v === null) return;
    const n = typeof v === 'object' ? v.m : BigInt(v);
    const { step } = table.columns.find((c) => c.identity)!.identity!;
    if (step > 0n ? n >= table.nextIdentity : n <= table.nextIdentity) table.nextIdentity = n + step;
    this.lastIdentity = this.surroundings.identity = n;
  }

  /** A column does not cut a text that is too long, as CAST does. */
  private store(table: Pick<SqlTable, 'path' | 'columns'>, column: number, from: SqlType): (v: V) => V {
    const { name, type } = table.columns[column];
    commonType(from, type);
    return (v) => {
      if (v !== null && isText(type) && isText(from) && (v as string).trimEnd().length > type.n) {
        throw new SqlError(2628, `String or binary data would be truncated in table '${table.path}', column '${name}'. Truncated value: '${(v as string).slice(0, Math.min(type.n, 100))}'.`);
      }
      return convert(v, from, type);
    };
  }

  /** INSERT INTO ... EXEC takes the rows that a procedure selects. */
  private *insertCall(s: Statement & { k: 'insert' }, call: Statement & { k: 'execute' }): Run {
    if (this.capture) return this.guard(s, () => { throw new SqlError(8164, 'An INSERT EXEC statement cannot be nested.'); });
    const taken: SqlResult[] = (this.capture = []);
    const { noCount } = this;
    this.noCount = true;
    try {
      yield* this.execute(call);
    } finally {
      this.capture = undefined;
      this.noCount = noCount;
    }
    this.guard(s, () => {
      const table = this.target(s.target, s.at);
      const columns = this.insertColumns(table, s.columns, s.at);
      const entries = taken.flatMap(({ cols, rows }) => {
        if (cols.length !== columns.length) throw new SqlError(213, 'Column name or number of supplied values does not match table definition.', s.at);
        return this.inserter(table, { columns, types: cols.map((c) => c.type) })(rows);
      });
      this.count(entries.length);
    });
    return undefined;
  }

  // ---- UPDATE and DELETE

  private change(s: Statement & { k: 'update' | 'delete' }): Step {
    const binder = new Binder(this);
    binder.keepIds = true;
    const own = s.ctes ? binder.withCtes(s.ctes) : binder;
    const { source, name } = this.changed(s, own);
    const from = own.innerJoins(source, s.where);
    const ids = from.cols.map((c, i) => ({ c, i })).filter(({ c }) => c.isId && same(c.table!, name));
    const verb = s.k === 'update' ? 'Update' : 'Delete';
    if (!ids.length) throw new SqlError(4406, `${verb} of view or function '${name}' failed because it contains a derived or constant field, a GROUP BY or a DISTINCT.`, s.at);
    if (s.k === 'delete' && ids.length > 1) throw new SqlError(4405, `View or function '${name}' is not updatable because the modification affects multiple base tables.`, s.at);
    const scope = new Scope(from.cols);
    const plain = new Binder(this, s.ctes ? (own as unknown as { ctes: [] }).ctes : []);
    const top = s.top && plain.value(s.top);

    const sets = s.k === 'update' ? s.set.map((a) => this.assignment(a, plain, scope, from.cols, name)) : [];
    const table = (sets.find((x) => x.base)?.base ?? ids[0].c.base!).table;
    if (sets.some((x) => x.base && x.base.table !== table)) throw new SqlError(4405, `View or function '${name}' is not updatable because the modification affects multiple base tables.`, s.at);
    if (!(table instanceof OwnTable) && !(table instanceof ProjectTable)) table.update([]);
    const names = sets.flatMap((x) => (x.base ? [x.base.column] : []));
    if (new Set(names).size !== names.length) throw new SqlError(264, 'The same column is assigned more than one value in the SET clause or column list of an UPDATE.', s.at);
    const idAt = ids.find(({ c }) => c.base!.table === table)!.i;
    const after = this.rules(table, s.k === 'update' ? 'UPDATE' : 'DELETE');
    const output = s.output && this.output(s.output, table, s.from ? from.cols : []);

    return () => {
      this.writable();
      const old = new Map(table.rows());
      const chosen = new Map<bigint, V[]>();
      for (const row of from.rows()) {
        const id = row[idAt] as bigint | null;
        // The first row of a join wins when more than one belongs to a row of the table.
        if (id !== null && !chosen.has(id)) chosen.set(id, row);
      }
      let list = [...chosen];
      if (top) list = list.slice(0, Math.max(0, Math.trunc(toNumber(top.run(EMPTY)))));
      const changes = list.map(([id, row]) => {
        const before = old.get(id)!;
        const next = before.slice();
        for (const { base, run, variable } of sets) {
          const v = run({ row });
          if (base) next[base.column] = v;
          variable?.(v);
        }
        return { id, before, next, row };
      });
      if (s.k === 'update') {
        if (changes.length) table.update(changes.map(({ id, next }): Entry => [id, next]));
        after(changes.map(({ id, next }): Entry => [id, next]), changes.map(({ id, before }): Entry => [id, before]));
      } else {
        if (changes.length) table.remove(changes.map(({ id }) => id));
        after([], changes.map(({ id, before }): Entry => [id, before]));
      }
      output?.(changes.map(({ id, before, next, row }) => ({ deleted: [id, before], inserted: s.k === 'update' ? [id, next] : undefined, row })));
      this.count(changes.length);
    };
  }

  /** The tables that UPDATE and DELETE read, and the name that their target has there. */
  private changed(s: Statement & { k: 'update' | 'delete' }, binder: Binder): { source: Source; name: string } {
    const [first] = s.target;
    const own: Source = first.startsWith('@') ? { k: 'variable', name: first, at: s.at } : { k: 'table', name: s.target, at: s.at };
    const last = s.target.at(-1)!;
    if (!s.from) return { source: own, name: last };
    const ids = binder.source(s.from).cols.filter((c) => c.isId);
    if (s.target.length === 1 && ids.some((c) => same(c.table!, last))) return { source: s.from, name: last };
    const aliases = ids.filter((c) => same(c.base!.table.name, last));
    if (aliases.length === 1) return { source: s.from, name: aliases[0].table! };
    if (aliases.length > 1) throw new SqlError(8154, `The table '${last}' is ambiguous.`, s.at);
    return { source: { k: 'join', kind: 'cross', left: own, right: s.from, at: s.at }, name: last };
  }

  private assignment(a: Assignment, binder: Binder, scope: Scope, cols: Col[], name: string): { base?: { table: SqlTable; column: number }; run(env: Env): V; variable?: (v: V) => void } {
    if (a.variable) {
      const b = binder.value(a.e, scope);
      return { run: b.run, variable: this.assign(a.variable, b.type, a.at) };
    }
    const column = a.column!.at(-1)!;
    const col = cols.find((c) => !c.isId && c.table !== undefined && same(c.table, name) && same(c.name, column));
    if (!col) throw new SqlError(207, `Invalid column name '${column}'.${near(column, cols.filter((c) => c.table && same(c.table, name)).map((c) => c.name))}`, a.at);
    if (!col.base) throw new SqlError(4406, `Update or insert of view or function '${name}' failed because it contains a derived or constant field.`, a.at);
    const { table, column: at } = col.base;
    const design = table.columns[at];
    if (design.computed) throw new SqlError(271, `The column "${design.name}" cannot be modified because it is either a computed column or is the result of a UNION operator.`, a.at);
    if (design.identity) throw new SqlError(8102, `Cannot update identity column '${design.name}'.`, a.at);
    if (isDefault(a.e)) {
      const start = design.default && into(binder.value(design.default), design.type);
      return { base: col.base, run: () => start?.(EMPTY) ?? (table.missing ? table.missing(at) : null) };
    }
    const b = binder.value(a.e, scope);
    const store = this.store(table, at, b.type);
    return { base: col.base, run: (env) => store(b.run(env)) };
  }

  // ---- MERGE

  private merge(s: Statement & { k: 'merge' }): Step {
    const table = this.target(s.target, s.at);
    const plain = new Binder(this);
    const binder = s.ctes ? plain.withCtes(s.ctes) : plain;
    const alias = s.alias ?? s.target.at(-1)!;
    const target = binder.tableSource(table, alias);
    const source = binder.source(s.source);
    const width = target.cols.length;
    const cols = [...target.cols, ...source.cols];
    const both = new Scope(cols);
    const on = binder.test(s.on, both);
    const clauses = s.clauses.map((c) => {
      const scope = c.when === 'target' ? new Scope(source.cols) : c.when === 'source' ? new Scope(target.cols) : both;
      const and = c.and && binder.test(c.and, scope);
      const { action } = c;
      if ((action.k === 'insert') !== (c.when === 'target')) throw new SqlError(10711, `An action of type '${action.k.toUpperCase()}' is not allowed in the 'WHEN ${c.when === 'matched' ? 'MATCHED' : c.when === 'target' ? 'NOT MATCHED' : 'NOT MATCHED BY SOURCE'}' clause of a MERGE statement.`, s.at, 15);
      const sets = action.k === 'update' ? action.set.map((a) => this.assignment(a, binder, scope, target.cols, alias)) : [];
      let insert: { columns: number[]; types: SqlType[]; run(env: Env): (V | undefined)[] } | undefined;
      if (action.k === 'insert') {
        const columns = this.insertColumns(table, action.columns, s.at);
        checkCount(action.values.length, columns.length, action.columns !== undefined, s.at);
        const values = action.values.map((e) => (isDefault(e) ? undefined : binder.value(e, scope)));
        insert = { columns, types: values.map((v) => v?.type ?? NULL), run: (env) => values.map((v) => v?.run(env)) };
      }
      return { when: c.when, and, kind: action.k, sets, insert, put: insert && this.inserter(table, insert) };
    });
    const [afterUpdate, afterDelete] = [this.rules(table, 'UPDATE'), this.rules(table, 'DELETE')];
    const output = s.output && this.output(s.output, table, source.cols, true);

    return () => {
      this.writable();
      const [mine, others] = [target.rows(), source.rows()];
      const old = new Map(table.rows());
      const matched = new Map<V[], V[]>();
      const updates: { id: bigint; next: V[]; row: V[] }[] = [];
      const deletes: { id: bigint; row: V[] }[] = [];
      const inserts = new Map<(typeof clauses)[number], V[][]>();
      const act = (when: string, env: Env, id: bigint | undefined, row: V[]): void => {
        const clause = clauses.find((c) => c.when === when && (!c.and || c.and(env) === true));
        if (!clause) return;
        if (clause.kind === 'delete') deletes.push({ id: id!, row });
        else if (clause.kind === 'update') {
          const next = old.get(id!)!.slice();
          for (const { base, run } of clause.sets) if (base) next[base.column] = run(env);
          updates.push({ id: id!, next, row });
        } else inserts.set(clause, [...(inserts.get(clause) ?? []), row]);
      };
      this.work(mine.length * others.length);
      for (const other of others) {
        let found = false;
        for (const row of mine) {
          const full = [...row, ...other];
          if (on({ row: full }) !== true) continue;
          found = true;
          if (matched.has(row)) throw new SqlError(8672, 'The MERGE statement attempted to UPDATE or DELETE the same row more than once. This happens when a target row matches more than one source row. A MERGE statement cannot UPDATE/DELETE the same row of the target table multiple times. Refine the ON clause to ensure a target row matches at most one source row, or use the GROUP BY clause to group the source rows.');
          matched.set(row, other);
          act('matched', { row: full }, row[width - 1] as bigint, other);
        }
        if (!found) act('target', { row: other }, undefined, other);
      }
      const nothing = source.cols.map(() => null);
      for (const row of mine) if (!matched.has(row)) act('source', { row }, row[width - 1] as bigint, nothing);

      const done: Changed[] = [];
      const before = (id: bigint): Entry => [id, old.get(id)!];
      if (deletes.length) table.remove(deletes.map((d) => d.id));
      if (updates.length) table.update(updates.map((u): Entry => [u.id, u.next]));
      for (const d of deletes) done.push({ action: 'DELETE', deleted: before(d.id), row: d.row });
      for (const u of updates) done.push({ action: 'UPDATE', deleted: before(u.id), inserted: [u.id, u.next], row: u.row });
      for (const [clause, rows] of inserts) clause.put!(rows.map((row) => clause.insert!.run({ row }))).forEach((e, i) => done.push({ action: 'INSERT', inserted: e, row: rows[i] }));
      afterDelete([], deletes.map((d) => before(d.id)));
      afterUpdate(updates.map((u): Entry => [u.id, u.next]), updates.map((u) => before(u.id)));
      output?.(done);
      this.count(done.length);
    };
  }

  // ---- OUTPUT

  private output(clause: OutputClause, table: SqlTable, more: Col[], hasAction = false): (list: Changed[]) => void {
    const binder = new Binder(this);
    const side = (name: string): Source2 => binder.tableSource(table, name);
    const [inserted, deleted] = [side('inserted'), side('deleted')];
    const action: Col[] = hasAction ? [{ name: '$action', type: nvarchar(10) }] : [];
    const scope = new Scope([...inserted.cols, ...deleted.cols, ...more, ...action]);
    const items = binder.items(clause.items, scope);
    const none = inserted.cols.map(() => null);
    const read = (list: Changed[]): V[][] => list.map((c) => items.run({ row: [...(c.inserted ? inserted.full!(c.inserted) : none), ...(c.deleted ? deleted.full!(c.deleted) : none), ...(more.length ? c.row! : []), ...(hasAction ? [c.action!] : [])] }));
    if (!clause.into) return (list) => this.grid(items.cols, read(list), 0);
    const target = this.target(clause.into.target, clause.items[0].at);
    const columns = this.insertColumns(target, clause.into.columns, clause.items[0].at);
    checkCount(items.cols.length, columns.length, clause.into.columns !== undefined, clause.items[0].at);
    const put = this.inserter(target, { columns, types: items.cols.map((c) => c.type) });
    return (list) => void put(read(list));
  }

  // ---- CHECK and FOREIGN KEY

  private children(parent: OwnTable): { table: OwnTable; key: OwnTableData['foreign'][number] }[] {
    return [...this.catalog.own.values()].flatMap((table) => table.design.foreign.filter((key) => same(key.table, parent.name)).map((key) => ({ table, key })));
  }

  private rules(table: SqlTable, what: 'INSERT' | 'UPDATE' | 'DELETE'): (now: Entry[], before?: Entry[]) => void {
    if (!(table instanceof OwnTable)) return () => undefined;
    const binder = new Binder(this);
    const source = binder.tableSource(table, table.name);
    const scope = new Scope(source.cols);
    const checks = what === 'DELETE' ? [] : table.design.checks.map((c) => ({ ...c, holds: binder.test(c.test, scope) }));
    const conflict = (kind: string, name: string, other: OwnTable, columns: number[]): SqlError =>
      new SqlError(547, `The ${what} statement conflicted with the ${kind} constraint "${name}". The conflict occurred in database "${other.name.startsWith('#') ? 'tempdb' : 'AxDB'}", table "dbo.${other.name}"${columns.length === 1 ? `, column '${other.columns[columns[0]].name}'` : ''}.`);
    const key = (of: OwnTable, row: V[], columns: number[]): string | undefined => {
      const values = columns.map((c) => row[c]);
      return values.includes(null) ? undefined : JSON.stringify(values.map((v, i) => keyOf(of.columns[columns[i]].type, v)));
    };
    const keys = (of: OwnTable, columns: number[]): Set<string | undefined> => new Set(of.rows().map(([, row]) => key(of, row, columns)));
    return (now, before = []) => {
      if (now.length) {
        for (const check of checks) {
          const wrong = now.some((e) => check.holds({ row: source.full!(e) }) === false);
          if (wrong) throw conflict('CHECK', check.name, table, columnsIn(check.test, table));
        }
        for (const f of table.design.foreign) {
          const parent = this.catalog.own.get(f.table.toLowerCase());
          if (!parent) continue;
          const known = keys(parent, f.others);
          for (const [, row] of now) {
            const wanted = key(table, row, f.columns);
            if (wanted !== undefined && !known.has(wanted)) throw conflict(same(parent.name, table.name) ? 'FOREIGN KEY SAME TABLE' : 'FOREIGN KEY', f.name, parent, f.others);
          }
        }
      }
      if (!before.length) return;
      for (const { table: child, key: f } of this.children(table)) {
        const known = keys(table, f.others);
        const gone = new Set(before.map(([, row]) => key(table, row, f.others)).filter((k) => k !== undefined && !known.has(k)));
        if (!gone.size) continue;
        const left = child.rows().filter(([, row]) => gone.has(key(child, row, f.columns)));
        if (!left.length) continue;
        if (what !== 'DELETE' || f.onDelete === 'no action') throw conflict('REFERENCE', f.name, child, f.columns);
        if (f.onDelete === 'cascade') {
          child.remove(left.map(([id]) => id));
          this.rules(child, 'DELETE')([], left);
        } else child.update(left.map(([id, row]): Entry => [id, row.map((v, i) => (f.columns.includes(i) ? null : v))]));
      }
    };
  }

  // ---- tables

  /** Makes a table from what stands between the brackets of CREATE TABLE. */
  private design(name: string, body: TableBody, journal: (() => void)[]): OwnTable {
    const design: OwnTableData = { name, columns: [], unique: [], checks: [], foreign: [], rows: [] };
    this.addColumns(design, body);
    if (!design.columns.length) throw new SqlError(173, 'The definition for a table must include at least one column.');
    for (const c of body.constraints) this.constrain(design, c);
    return new OwnTable(design, journal);
  }

  private addColumns(design: OwnTableData, { columns, constraints }: TableBody): void {
    const primary = constraints.find((c) => c.k === 'primary');
    for (const c of columns) {
      if (design.columns.some((x) => same(x.name, c.name))) throw new SqlError(2705, `Column names in each table must be unique. Column name '${c.name}' in table '${design.name}' is specified more than once.`, c.at);
      if (design.columns.filter((x) => x.identity).length && c.identity) throw new SqlError(2744, `Multiple identity columns specified for table '${design.name}'. Only one identity column per table is allowed.`, c.at);
      if (c.identity && !(isWhole(c.type!) && c.type!.k !== 'bit') && !(c.type!.k === 'decimal' && c.type!.s === 0)) throw new SqlError(2749, `Identity column '${c.name}' must be of data type int, bigint, smallint, tinyint, or decimal or numeric with a scale of 0, and constrained to be nonnullable.`, c.at);
      const inKey = primary?.k === 'primary' && primary.columns.some((n) => same(n, c.name));
      if (inKey && c.nullable) throw new SqlError(8111, `Cannot define PRIMARY KEY constraint on nullable column in table '${design.name}'.`, c.at);
      if (c.default) into(new Binder(this).value(c.default), c.type!);
      design.columns.push({ name: c.name, type: c.type ?? INT, nullable: c.nullable ?? !(inKey || c.identity), identity: c.identity, default: c.default, defaultText: c.defaultText, computed: c.computed, computedText: c.computedText });
    }
    // A computed column has the type of its expression.
    const scope = new Scope(design.columns.map((c) => ({ name: c.name, type: c.type, table: design.name })));
    for (const c of design.columns) if (c.computed) c.type = new Binder(this).value(c.computed, scope).type;
  }

  private constrain(design: OwnTableData, c: Constraint): void {
    const find = (names: string[]): number[] => names.map((n) => {
      const i = design.columns.findIndex((x) => same(x.name, n));
      if (i < 0) throw new SqlError(1911, `Column name '${n}' does not exist in the target table or view.${near(n, design.columns.map((x) => x.name))}`, c.at);
      return i;
    });
    const taken = [design.primary, ...design.unique, ...design.checks, ...design.foreign].flatMap((x) => (x ? [x.name.toLowerCase()] : []));
    const named = (kind: string): string => {
      if (c.name) {
        if (taken.includes(c.name.toLowerCase())) throw new SqlError(2714, `There is already an object named '${c.name}' in the database.`, c.at);
        return c.name;
      }
      for (let i = 1; ; i++) {
        const name = `${kind}__${design.name.replace(/^[@#]/, '')}${i === 1 ? '' : `__${i}`}`;
        if (!taken.includes(name.toLowerCase())) return name;
      }
    };
    switch (c.k) {
      case 'primary':
        if (design.primary) throw new SqlError(8110, `Cannot add multiple PRIMARY KEY constraints to table '${design.name}'.`, c.at);
        design.primary = { name: named('PK'), columns: find(c.columns), isConstraint: true };
        for (const i of design.primary.columns) if (!design.columns[i].nullable || !design.rows.length) design.columns[i] = { ...design.columns[i], nullable: false };
        return;
      case 'unique':
        design.unique = [...design.unique, { name: named('UQ'), columns: find(c.columns), isConstraint: true }];
        return;
      case 'check': {
        const scope = new Scope(design.columns.map((x) => ({ name: x.name, type: x.type, table: design.name })));
        new Binder(this).test(c.test, scope);
        design.checks = [...design.checks, { name: named('CK'), test: c.test, text: c.text }];
        return;
      }
      case 'foreign': {
        if (/^[#@]/.test(design.name)) return;
        const columns = find(c.columns);
        const parentName = this.catalog.plain(c.table) || c.table.join('.');
        const name = named('FK');
        const parent = same(parentName, design.name) ? design : this.catalog.own.get(parentName.toLowerCase())?.design;
        if (!parent) {
          if (this.catalog.isProject(parentName)) notYet(`a FOREIGN KEY to ${parentName}, which is a table of the project`, c.at);
          throw new SqlError(1767, `Foreign key '${name}' references invalid table '${parentName}'.`, c.at);
        }
        const others = c.others.length ? c.others.map((n) => {
          const i = parent.columns.findIndex((x) => same(x.name, n));
          if (i < 0) throw new SqlError(1770, `Foreign key '${name}' references invalid column '${n}' in referenced table '${parent.name}'.`, c.at);
          return i;
        }) : (parent.primary?.columns ?? []);
        if (others.length !== columns.length) throw new SqlError(8139, `Number of referencing columns in foreign key differs from number of referenced columns, table '${design.name}'.`, c.at);
        const isKey = [parent.primary, ...parent.unique].some((k) => k && k.columns.length === others.length && k.columns.every((i) => others.includes(i)));
        if (!isKey) throw new SqlError(1776, `There are no primary or candidate keys in the referenced table '${parent.name}' that match the referencing column list in the foreign key '${name}'.`, c.at);
        columns.forEach((i, n) => {
          const [a, b] = [design.columns[i], parent.columns[others[n]]];
          if (typeText(a.type) !== typeText(b.type) && !(isText(a.type) && isText(b.type) && a.type.k === b.type.k)) throw new SqlError(1778, `Column '${parent.name}.${b.name}' is not the same data type as referencing column '${design.name}.${a.name}' in foreign key '${name}'.`, c.at);
        });
        design.foreign = [...design.foreign, { name, columns, table: parent.name, others, onDelete: c.onDelete }];
      }
    }
  }

  private alter(s: Statement & { k: 'alterTable' }): void {
    const table = this.catalog.ownTable(s.name, s.at);
    const { data } = table;
    const next: OwnTableData = { ...data, columns: [...data.columns], unique: [...data.unique], checks: [...data.checks], foreign: [...data.foreign] };
    let change = (row: V[]): V[] => row;
    if (s.add) {
      const old = next.columns.length;
      this.addColumns(next, s.add);
      const added = next.columns.slice(old);
      const starts = added.map((c) => {
        const start = c.default && into(new Binder(this).value(c.default), c.type);
        if (!c.nullable && !start && !c.identity && !c.computed && data.rows.length) {
          throw new SqlError(4901, `ALTER TABLE only allows columns to be added that can contain nulls, or have a DEFAULT definition specified, or the column being added is an identity or timestamp column, or alternatively if none of the previous conditions are satisfied the table must be empty to allow addition of this column. Column '${c.name}' cannot be added to non-empty table '${table.name}' because it does not satisfy these conditions.`, s.at);
        }
        if (c.identity) {
          table.nextIdentity = c.identity.seed;
          return (): V => {
            const v = convert(table.nextIdentity, BIGINT, c.type);
            table.nextIdentity += c.identity!.step;
            return v;
          };
        }
        // The rows that are there get the default only when the column does not allow NULL.
        return (): V => (!c.nullable && start ? start(EMPTY) : null);
      });
      change = (row) => [...row, ...starts.map((start) => start())];
      for (const c of s.add.constraints) this.constrain(next, c);
    } else if (s.drop?.column) {
      const at = this.columnOf(table, s.drop.column, s.at);
      const uses = [next.primary, ...next.unique, ...next.foreign, ...next.checks.map((c) => ({ name: c.name, columns: columnsIn(c.test, table) }))].find((x) => x?.columns.includes(at));
      const parent = this.children(table).find((c) => c.key.others.includes(at))?.key;
      if (uses ?? parent) throw new SqlError(5074, `The object '${(uses ?? parent)!.name}' is dependent on column '${next.columns[at].name}'. ALTER TABLE DROP COLUMN ${next.columns[at].name} failed because one or more objects access this column.`, s.at);
      if (next.columns.length === 1) throw new SqlError(4923, `ALTER TABLE DROP COLUMN failed because '${next.columns[at].name}' is the only data column in table '${table.name}'. A table must have at least one data column.`, s.at);
      const move = (list: number[]): number[] => list.map((i) => (i > at ? i - 1 : i));
      next.columns.splice(at, 1);
      if (next.primary) next.primary = { ...next.primary, columns: move(next.primary.columns) };
      next.unique = next.unique.map((u) => ({ ...u, columns: move(u.columns) }));
      next.foreign = next.foreign.map((f) => ({ ...f, columns: move(f.columns), others: same(f.table, table.name) ? move(f.others) : f.others }));
      const children = this.children(table).filter((c) => c.table !== table).map((c) => ({ ...c, moved: { ...c.key, others: move(c.key.others) } }));
      for (const c of children) c.table.redesign({ ...c.table.design, foreign: c.table.design.foreign.map((f) => (f === c.key ? c.moved : f)) }, (row) => row);
      change = (row) => row.filter((_, i) => i !== at);
    } else if (s.drop?.constraint) {
      const { constraint } = s.drop;
      const is = (x: { name: string }): boolean => same(x.name, constraint);
      const key = [next.primary, ...next.unique].find((x) => x?.isConstraint && is(x));
      if (!key && !next.checks.some(is) && !next.foreign.some(is)) throw new SqlError(3728, `'${constraint}' is not a constraint.`, s.at);
      const child = key && this.children(table).find((c) => c.key.others.length === key.columns.length && c.key.others.every((i) => key.columns.includes(i)));
      if (child) throw new SqlError(3725, `The constraint '${constraint}' is being referenced by table '${child.table.name}', foreign key constraint '${child.key.name}'.`, s.at);
      if (next.primary && is(next.primary)) next.primary = undefined;
      next.unique = next.unique.filter((x) => !is(x));
      next.checks = next.checks.filter((x) => !is(x));
      next.foreign = next.foreign.filter((x) => !is(x));
    } else {
      const def = s.alter!;
      const at = this.columnOf(table, def.name, s.at);
      const old = next.columns[at];
      if (old.computed) throw new SqlError(4928, `Cannot alter column '${old.name}' because it is 'COMPUTED'.`, s.at);
      next.columns[at] = { ...old, type: def.type!, nullable: def.nullable ?? !next.primary?.columns.includes(at) };
      const store = this.store({ path: table.path, columns: next.columns }, at, old.type);
      change = (row) => row.map((v, i) => (i === at ? store(v) : v));
    }
    const { rows: _, nextIdentity: __, ...design } = next;
    table.redesign(design, change);
    this.rules(table, 'INSERT')(table.rows());
    this.catalog.redesigned();
  }

  private createIndex(s: Statement & { k: 'createIndex' }): void {
    const table = this.catalog.ownTable(s.table, s.at);
    const { design } = table;
    const columns = s.columns.map((n) => {
      const i = design.columns.findIndex((c) => same(c.name, n));
      if (i < 0) throw new SqlError(1911, `Column name '${n}' does not exist in the target table or view.${near(n, design.columns.map((c) => c.name))}`, s.at);
      return i;
    });
    if ([design.primary, ...design.unique, ...(design.others ?? []).map((name) => ({ name }))].some((x) => x && same(x.name, s.name))) throw new SqlError(1913, `The operation failed because an index or statistics with name '${s.name}' already exists on table '${table.name}'.`, s.at);
    const index: OwnIndex = { name: s.name, columns, isConstraint: false };
    table.redesign(s.unique ? { ...design, unique: [...design.unique, index] } : { ...design, others: [...(design.others ?? []), s.name] }, (row) => row);
    this.catalog.redesigned();
  }

  private drop(s: Statement & { k: 'drop' }, name: string[]): void {
    const plain = name.at(-1)!;
    const missing = (): void => {
      if (!s.ifExists) throw new SqlError(3701, `Cannot drop the ${s.what} '${plain}', because it does not exist or you do not have permission.`, s.at, 11, 5);
    };
    if (s.what === 'index') {
      if (name.length < 2) throw new SqlError(159, 'Must specify the table name and index name for the DROP INDEX statement.', s.at, 15);
      const table = this.catalog.ownTable(name.slice(0, -1), s.at);
      const { design } = table;
      if ([design.primary, ...design.unique].some((x) => x?.isConstraint && same(x.name, plain))) throw new SqlError(3723, `An explicit DROP INDEX is not allowed on index '${table.name}.${plain}'. It is being used for a constraint.`, s.at);
      const next = { ...design, unique: design.unique.filter((x) => !same(x.name, plain)), others: design.others?.filter((n) => !same(n, plain)) };
      if (next.unique.length === design.unique.length && next.others?.length === design.others?.length) return missing();
      table.redesign(next, (row) => row);
      return this.catalog.redesigned();
    }
    const found = this.catalog.find(name, s.at);
    if (s.what === 'table') {
      if (!found || 'kind' in found) return missing();
      if (!(found instanceof OwnTable)) return notYet(`DROP TABLE ${found.name}. It is a table of the project, so delete its table file`, s.at);
      if (this.children(found).some((c) => c.table !== found)) throw new SqlError(3726, `Could not drop object '${plain}' because it is referenced by a FOREIGN KEY constraint.`, s.at);
      return this.catalog.remove(found);
    }
    if (!found || !('kind' in found) || found.kind !== s.what) return missing();
    this.catalog.removeCode(found);
  }

  // ---- errors that a script makes

  private throwing(s: Statement & { k: 'throw' }): Step {
    if (!s.number) {
      return () => {
        const { error } = this.surroundings;
        if (!error) throw new SqlError(10704, 'To rethrow an error, a THROW statement must be used inside a CATCH block.', s.at, 15);
        throw Object.assign(error, { thrown: true });
      };
    }
    const binder = new Binder(this);
    const [number, message, state] = [binder.value(s.number), binder.value(s.message!), binder.value(s.state!)];
    return () => {
      const n = toNumber(number.run(EMPTY));
      if (n < 50000 || n > 2147483647) throw new SqlError(35100, `Error number ${n} in the THROW statement is outside the valid range. Specify an error number in the valid range of 50000 to 2147483647.`, s.at);
      throw Object.assign(new SqlError(n, textOf(message.run(EMPTY) ?? '', message.type), s.at, 16, toNumber(state.run(EMPTY))), { thrown: true });
    };
  }

  private raising(s: Statement & { k: 'raiserror' }): Step {
    const binder = new Binder(this);
    const [message, severity, state, ...args] = [s.message, s.severity, s.state, ...s.args].map((e) => binder.value(e));
    if (!isText(message.type)) notYet('RAISERROR with the number of a message', s.at);
    return () => {
      const level = toNumber(severity.run(EMPTY));
      const values = args.map((a) => ({ v: a.run(EMPTY), type: a.type }));
      const text = String(message.run(EMPTY) ?? '').replace(/%(-?)(0?)(\d*)([sdiuxXo%])/g, (all, left: string, zero: string, width: string, kind: string) => {
        if (kind === '%') return '%';
        const next = values.shift();
        if (!next) return all.endsWith('s') ? '(null)' : all;
        const { v, type } = next;
        if (kind === 's' ? !isText(type) && v !== null : !isWhole(type) && v !== null) throw new SqlError(2786, `The data type of substitution parameter ${args.length - values.length} does not match the expected type of the format specification.`, s.at);
        const part = v === null ? '(null)' : kind === 'x' ? Number(v).toString(16) : kind === 'X' ? Number(v).toString(16).toUpperCase() : kind === 'o' ? Number(v).toString(8) : textOf(v, type);
        return left ? part.padEnd(Number(width)) : part.padStart(Number(width || 0), zero || ' ');
      });
      if (level > 18) throw new SqlError(2754, 'Error severity levels greater than 18 can only be specified by members of the sysadmin role, using the WITH LOG option.', s.at);
      if (level > 10) throw Object.assign(new SqlError(50000, text, s.at, level, toNumber(state.run(EMPTY))), { raised: true });
      this.shown++;
      this.host.show({ k: 'text', text, at: this.frame.at ?? s.at });
    };
  }

  // ---- cursors

  private cursor(s: Statement & { k: 'cursor' | 'open' | 'close' | 'deallocate' | 'fetch' }): Step {
    const name = s.name.toLowerCase();
    const { cursors } = this;
    if (s.k === 'cursor') {
      return () => {
        if (cursors.has(name)) throw new SqlError(16915, `A cursor with the name '${s.name}' already exists.`);
        // The query sees the variables as they are now, not as they are at OPEN.
        const now = new Map([...this.frame.vars].map(([k, c]) => [k, 'value' in c ? c.value : null]));
        const world = Object.create(this, { variable: { value: (n: string, at: number) => ({ type: this.variable(n, at).type, get: () => now.get(n) ?? null }) } }) as World;
        cursors.set(name, { plan: new Binder(world).query(s.query), scroll: s.scroll, at: -1 });
      };
    }
    const find = (): Cursor => {
      const cursor = cursors.get(name);
      if (!cursor) throw new SqlError(16916, `A cursor with the name '${s.name}' does not exist.`);
      return cursor;
    };
    const opened = (): Cursor => {
      const cursor = find();
      if (!cursor.rows) throw new SqlError(16917, 'Cursor is not open.');
      return cursor;
    };
    switch (s.k) {
      case 'open':
        return () => {
          const cursor = find();
          if (cursor.rows) throw new SqlError(16905, 'The cursor is already open.');
          cursor.rows = cursor.plan.run();
          cursor.at = -1;
        };
      case 'close':
        return () => void (opened().rows = undefined);
      case 'deallocate':
        return () => {
          find();
          cursors.delete(name);
        };
    }
    const types = s.into.map((v) => this.variable(v, s.at).type);
    return () => {
      const cursor = opened();
      const rows = cursor.rows!;
      if (s.where !== 'next' && !cursor.scroll) throw new SqlError(16911, `fetch: The fetch type ${s.where} cannot be used with forward only cursors. Declare it with SCROLL.`);
      cursor.at = s.where === 'next' ? Math.min(cursor.at + 1, rows.length) : s.where === 'prior' ? Math.max(cursor.at - 1, -1) : s.where === 'first' ? 0 : rows.length - 1;
      const row = rows[cursor.at];
      this.fetchStatus = row ? 0 : -1;
      this.rowcount = row ? 1 : 0;
      const { cols } = cursor.plan;
      if (!s.into.length) return this.grid(cols, row ? [row] : [], s.at);
      if (s.into.length !== cols.length) throw new SqlError(16924, 'Cursorfetch: The number of variables declared in the INTO list must match that of selected columns.');
      if (row) s.into.forEach((v, i) => ((this.frame.vars.get(v) as { value: V }).value = convert(row[i], cols[i].type, types[i], { isCast: true })));
    };
  }

  // ---- procedures

  private *execute(s: Statement & { k: 'execute' }): Run {
    if (s.text) {
      const text = this.guard(s, () => {
        const b = new Binder(this).value(s.text!);
        return { text: textOf(b.run(EMPTY) ?? '', b.type) };
      });
      if (text) yield* this.dynamic(s, text.text, new Map());
      return undefined;
    }
    const name = s.name!.at(-1)!;
    if (same(name, 'sp_executesql')) return yield* this.executeSql(s);
    const call = this.guard(s, () => {
      const found = this.procedure(s, name);
      const code = this.code(found) as Statement & { k: 'createProcedure' };
      return { found, code, ...this.arguments(s, code.params, s.args, found.name) };
    });
    if (!call) return undefined;
    const { found, code, vars, back } = call;
    const signal = yield* this.inside({ vars, text: found.text, from: 0, procedure: found.name, at: this.frame.at ?? s.at, temporary: [] }, code.body, s.at);
    back(vars);
    if (s.result) (this.frame.vars.get(s.result) as { value: V }).value = typeof signal === 'object' ? signal.value : 0;
    return undefined;
  }

  private procedure(s: Statement & { k: 'execute' }, name: string): CodeObject {
    const found = s.name!.length > 1 && !this.catalog.plain(s.name!) ? undefined : this.catalog.find([name]);
    if (found && 'kind' in found && found.kind === 'procedure') return found;
    if (/^(sp|xp)_/i.test(name)) notYet(`the system procedure ${name}`, s.at);
    throw new SqlError(2812, `Could not find stored procedure '${s.name!.join('.')}'.${near(name, [...this.catalog.code.values()].filter((c) => c.kind === 'procedure').map((c) => c.name)) || near(name, STARTS)}`, s.at);
  }

  /** Binds the values of a call to parameters, and gives a function that writes the OUTPUT values back. */
  private arguments(s: Statement & { k: 'execute' }, params: Param[], args: Argument[], name: string): { vars: Map<string, Cell>; back(vars: Map<string, Cell>): void } {
    const binder = new Binder(this);
    if (s.result) this.variable(s.result, s.at);
    const vars = new Map<string, Cell>(params.map((p) => [p.name, { type: p.type, value: null }]));
    const given = new Set<string>();
    const outputs: { from: Param; to: string }[] = [];
    args.forEach((a, i) => {
      const p = a.name ? params.find((x) => x.name === a.name) : params[i];
      if (!p) throw a.name ? new SqlError(8145, `${a.name} is not a parameter for procedure ${name}.${near(a.name, params.map((x) => x.name))}`, a.at) : new SqlError(8144, `Procedure or function ${name} has too many arguments specified.`, a.at);
      if (given.has(p.name)) throw new SqlError(8143, `Parameter '${p.name}' was supplied multiple times.`, a.at);
      if (isDefault(a.e)) return;
      given.add(p.name);
      const b = binder.value(a.e);
      (vars.get(p.name) as { value: V }).value = convert(b.run(EMPTY), b.type, p.type, { isCast: true });
      if (!a.output) return;
      if (!p.output) throw new SqlError(8162, `The formal parameter "${p.name}" was not declared as an OUTPUT parameter, but the actual parameter passed in requested output.`, a.at);
      if (a.e.k !== 'variable') throw new SqlError(179, 'Cannot use the OUTPUT option when passing a constant to a stored procedure.', a.at, 15);
      outputs.push({ from: p, to: a.e.name });
    });
    for (const p of params) {
      if (given.has(p.name)) continue;
      if (!p.default) throw new SqlError(201, `Procedure or function '${name}' expects parameter '${p.name}', which was not supplied.`, s.at);
      const b = p.default.k === 'column' ? undefined : binder.value(p.default);
      (vars.get(p.name) as { value: V }).value = b ? convert(b.run(EMPTY), b.type, p.type, { isCast: true }) : notYet('a default without quotes', p.at);
    }
    return {
      vars,
      back: (after) => outputs.forEach(({ from, to }) => {
        const cell = this.frame.vars.get(to) as { type: SqlType; value: V };
        cell.value = convert((after.get(from.name) as { value: V }).value, from.type, cell.type, { isCast: true });
      }),
    };
  }

  /** Runs statements with variables of their own. */
  private *inside(frame: Frame, body: Statement[], at: number): Run {
    if (this.level >= MOST_LEVELS) throw this.nested(at);
    const { frame: outer, noCount, xactAbort } = this;
    this.frame = frame;
    this.level++;
    try {
      this.hoist(body);
      return yield* this.list(body);
    } finally {
      this.level--;
      // SET inside of a procedure ends with the procedure.
      this.noCount = noCount;
      this.xactAbort = xactAbort;
      for (const table of frame.temporary) if (this.catalog.temporary.get(table.name.toLowerCase()) === table) this.catalog.remove(table);
      this.frame = outer;
    }
  }

  private nested(at: number): SqlError {
    const e = new SqlError(217, `Maximum stored procedure, function, trigger, or view nesting level exceeded (limit ${MOST_LEVELS}).`, at);
    return Object.assign(e, { thrown: true, frame: this.frame, place: this.frame.at ?? at, line: 0 });
  }

  private *executeSql(s: Statement & { k: 'execute' }): Run {
    const call = this.guard(s, () => {
      const binder = new Binder(this);
      const [text, design, ...args] = s.args;
      if (!text) throw new SqlError(201, "Procedure or function 'sp_executesql' expects parameter '@statement', which was not supplied.", s.at);
      const read = (a: Argument, what: string): string => {
        const b = binder.value(a.e);
        if (b.type.k !== 'nvarchar' && b.type.k !== 'nchar') throw new SqlError(214, `Procedure expects parameter '${what}' of type 'ntext/nchar/nvarchar'. Write N in front of the text: N'SELECT 1'.`, a.at);
        return String(b.run(EMPTY) ?? '');
      };
      const statement = read(text, '@statement');
      const params = design ? (parseSql(`CREATE PROCEDURE p ${read(design, '@params')} AS RETURN`)[0].statements[0] as Statement & { k: 'createProcedure' }).params : [];
      return { statement, ...this.arguments(s, params, args, 'sp_executesql') };
    });
    if (!call) return undefined;
    yield* this.dynamic(s, call.statement, call.vars);
    call.back(call.vars);
    return undefined;
  }

  /** EXEC (@text): the text is a batch of its own. */
  private *dynamic(s: Statement, text: string, vars: Map<string, Cell>): Generator<void, void> {
    const at = this.frame.at ?? s.at;
    const frame: Frame = { vars, text, from: 0, at, temporary: [] };
    const outer = this.frame;
    const batch = this.guard(s, () => {
      this.frame = frame;
      try {
        return parseSql(text)[0] ?? { statements: [], at: 0, times: 1 };
      } catch (e) {
        if (e instanceof SqlError) Object.assign(e, { frame, place: at, line: lineOf(text, 0, e.at ?? 0) });
        throw e;
      } finally {
        this.frame = outer;
      }
    });
    if (batch) yield* this.inside(frame, batch.statements, s.at);
  }

  // ---- the check

  /** Looks for mistakes in names and types without running anything. */
  prove(batch: Batch, params: SqlParameter[] = []): SqlError[] {
    const found: SqlError[] = [];
    this.fresh.clear();
    this.frame = { vars: cells(params), text: '', from: batch.at, temporary: [] };
    const alone = batch.statements.find((s) => s.k === 'createView' || s.k === 'createProcedure' || s.k === 'createFunction');
    if (alone && batch.statements.length > 1) {
      const what = alone.k === 'createView' ? 'VIEW' : alone.k === 'createProcedure' ? 'PROCEDURE' : 'FUNCTION';
      found.push(new SqlError(111, `'CREATE ${what}' must be the only statement in a query batch. Write GO in a line of its own between it and the other statements.`, alone.at, 15));
    }
    this.proveList(batch.statements, found);
    this.pending.forEach((run) => attemptTo(run, []));
    this.pending = [];
    return found;
  }

  private proveList(statements: Statement[], found: SqlError[]): void {
    for (const s of statements) attemptTo(() => this.proveOne(s, found), found, s.at);
  }

  private proveOne(s: Statement, found: SqlError[]): void {
    const within = (body: Statement[]): void => {
      this.depth++;
      this.proveList(body, found);
      this.depth--;
    };
    switch (s.k) {
      case 'block':
        return this.proveList(s.body, found);
      case 'if':
      case 'while':
        attemptTo(() => new Binder(this).test(s.test), found, s.at);
        return within(inner(s));
      case 'try':
        this.proveList(s.body, found);
        return within(s.handler);
      case 'break':
      case 'continue':
        if (!this.depth) throw new SqlError(135, `Cannot use a ${s.k.toUpperCase()} statement outside the scope of a WHILE statement.`, s.at, 15);
        return;
      case 'return':
        if (!s.e) return;
        if (!this.frame.procedure) throw new SqlError(178, 'A RETURN statement with a return value cannot be used in this context.', s.at, 15);
        return void into(new Binder(this).value(s.e), this.frame.returns ?? INT);
      case 'declare':
        for (const item of s.items) {
          const b = item.init && new Binder(this).value(item.init);
          this.addVariable(item);
          if (b) this.assign(item.name, b.type, item.at);
        }
        return;
      case 'execute':
        return this.proveCall(s);
      case 'insert':
        if (!s.call) break;
        this.insertColumns(this.target(s.target, s.at), s.columns, s.at);
        return this.proveCall(s.call);
      case 'cursor':
        new Binder(this).query(s.query);
        return;
      case 'drop':
        // Inside of an IF, nobody knows if it happens.
        if (!this.depth) s.names.forEach((name) => attemptTo(() => this.drop({ ...s, ifExists: true }, name), []));
        return;
      case 'createTable': {
        const old = this.catalog.find(s.name);
        if (old instanceof OwnTable) this.catalog.remove(old);
        this.fresh.add(s.name.at(-1)!.toLowerCase());
        return this.compile(s)();
      }
      case 'alterTable':
      case 'createIndex': {
        const run = this.compile(s);
        // A table that was there before the batch has its new columns only behind the next GO.
        const name = s.k === 'alterTable' ? s.name : s.table;
        if (this.fresh.has(name.at(-1)!.toLowerCase()) || !this.catalog.find(name)) return run();
        attemptTo(() => this.proveAlter(s), found, s.at);
        this.pending.push(run);
        return;
      }
      case 'createView':
        new Binder(this).subquery(s.query);
        new Binder(this).source({ k: 'derived', query: s.query, columns: s.columns, alias: s.name.at(-1)!, at: s.at });
        return this.compile({ ...s, or: true })();
      case 'createProcedure':
      case 'createFunction':
        this.proveCode(s, found);
        return this.compile({ ...s, or: true })();
      case 'select':
        this.select(s.query, s.at);
        if (firstSelect(s.query.body).into) {
          const old = this.catalog.find(firstSelect(s.query.body).into!);
          if (old instanceof OwnTable) this.catalog.remove(old);
          this.fresh.add(firstSelect(s.query.body).into!.at(-1)!.toLowerCase());
          this.select(s.query, s.at)();
        }
        return;
      case 'identityInsert':
        return this.compile(s)();
    }
    this.compile(s);
  }

  private proveAlter(s: Statement & { k: 'alterTable' | 'createIndex' }): void {
    const { catalog } = this;
    const copy = new Session(catalog.copy(), this.host, true);
    copy.compile(s)();
  }

  private proveCall(s: Statement & { k: 'execute' }): void {
    if (s.result) this.variable(s.result, s.at);
    const binder = new Binder(this);
    if (s.text) return void binder.value(s.text);
    s.args.forEach((a) => isDefault(a.e) || binder.value(a.e));
    const name = s.name!.at(-1)!;
    if (/^(sp|xp)_/i.test(name)) return;
    this.arguments(s, (this.code(this.procedure(s, name)) as Statement & { k: 'createProcedure' }).params, s.args, name);
  }

  private proveCode(s: Statement & { k: 'createProcedure' | 'createFunction' }, found: SqlError[]): void {
    const copy = new Session(this.catalog.copy(), this.host, true);
    const returns = s.k === 'createFunction' && s.returns !== 'table' ? s.returns : undefined;
    copy.frame = { vars: new Map(s.params.map((p) => [p.name, { type: p.type, value: null }])), text: '', from: 0, procedure: s.name.at(-1), temporary: [], returns };
    // The function may call itself.
    copy.compile({ ...s, or: true })();
    if (s.k === 'createFunction') {
      if (s.query) {
        const query = s.query;
        attemptTo(() => new Binder(copy).source({ k: 'derived', query, alias: s.name.at(-1)!, at: s.at }), found, s.at);
        return;
      }
      s.body.forEach((x) => copy.isPure(x, found));
      if (s.body.at(-1)?.k !== 'return') found.push(new SqlError(455, 'The last statement included within a function must be a return statement.', s.at));
    }
    copy.proveList(s.body, found);
  }

  /** A function may read tables but it must not change them. */
  private isPure(s: Statement, found: SqlError[]): void {
    const target = 'target' in s ? s.target[0] : '@';
    const allowed = ['declare', 'set', 'if', 'while', 'block', 'return', 'break', 'continue', 'cursor', 'open', 'close', 'deallocate', 'fetch'].includes(s.k) || ((s.k === 'insert' || s.k === 'update' || s.k === 'delete') && target.startsWith('@'));
    if (s.k === 'select') {
      if (firstSelect(s.query.body).items.some((i) => i.variable === undefined)) found.push(new SqlError(444, 'Select statements included within a function cannot return data to a client.', s.at));
    } else if (!allowed) found.push(new SqlError(443, `Invalid use of a side-effecting operator '${s.k.toUpperCase()}' within a function.`, s.at));
    inner(s).forEach((x) => this.isPure(x, found));
  }
}

/** The words that a statement can start with. SQL Server takes another word for the name of a procedure. */
const STARTS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'CREATE', 'ALTER', 'DROP', 'DECLARE', 'PRINT', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRUNCATE', 'WITH', 'WHILE'];

const cells = (params: SqlParameter[]): Map<string, Cell> => new Map(params.map((p) => [p.name, { type: p.type, value: p.value }]));

interface Feed {
  columns: number[];
  types: SqlType[];
  /** A value that is missing stands for DEFAULT. */
  rows(): (V | undefined)[][];
}
interface Changed {
  inserted?: Entry;
  deleted?: Entry;
  row?: V[];
  action?: string;
}

/** SQL Server adds a line of its own behind these errors. */
const ENDS = new Set([515, 547, 2601, 2627, 2628, 220, 8115, 512, 544].filter((n) => ![8115, 512, 544].includes(n)));

const isDefault = (e: Expr): boolean => e.k === 'system' && e.name === 'default';

/** The statements inside of a statement. */
function inner(s: Statement): Statement[] {
  switch (s.k) {
    case 'block':
      return s.body;
    case 'if':
      return s.other ? [s.then, s.other] : [s.then];
    case 'while':
      return [s.body];
    case 'try':
      return [...s.body, ...s.handler];
    default:
      return [];
  }
}

function firstSelect(body: Body): Pick<Select, 'items' | 'into' | 'from'> {
  if (body.k === 'select') return body;
  if (body.k === 'set') return firstSelect(body.a);
  if (body.k === 'nested') return firstSelect(body.query.body);
  return { items: [] };
}

function checkCount(given: number, wanted: number, hasNames: boolean, at: number): void {
  if (given === wanted) return;
  if (!hasNames) throw new SqlError(213, `Column name or number of supplied values does not match table definition. The table wants ${wanted} and gets ${given}.`, at);
  throw given < wanted
    ? new SqlError(109, 'There are more columns in the INSERT statement than values specified in the VALUES clause. The number of values in the VALUES clause must match the number of columns specified in the INSERT statement.', at, 15)
    : new SqlError(110, 'There are fewer columns in the INSERT statement than values specified in the VALUES clause. The number of values in the VALUES clause must match the number of columns specified in the INSERT statement.', at, 15);
}

function columnsIn(e: unknown, table: OwnTable): number[] {
  if (Array.isArray(e)) return e.flatMap((x) => columnsIn(x, table));
  if (!e || typeof e !== 'object') return [];
  if ('k' in e && e.k === 'column' && 'parts' in e) {
    const i = table.columns.findIndex((c) => same(c.name, (e.parts as string[]).at(-1)!));
    return i < 0 ? [] : [i];
  }
  return [...new Set(Object.values(e).flatMap((x) => columnsIn(x, table)))];
}

function attemptTo(run: () => void, found: SqlError[], at?: number): void {
  try {
    run();
  } catch (e) {
    const error = asSqlError(e);
    error.at ??= at;
    found.push(error);
  }
}

function asSqlError(e: unknown): SqlError {
  if (e instanceof SqlError) return e;
  if (e instanceof RangeError && /call stack/i.test(e.message)) return new SqlError(0, 'This query is nested too deeply for the playground.', undefined, 16, 1, true);
  // The tables of the project have limits of their own.
  if (e instanceof Error && 'kind' in e && e.kind === 'limit') return new SqlError(0, e.message, undefined, 16, 1, true);
  throw e;
}

/** All mistakes in a script that can be found without running it. */
export function checkSql(text: string, catalog: Catalog, host: SqlHost): SqlError[] {
  let batches: Batch[];
  try {
    batches = parseSql(text);
  } catch (e) {
    return [asSqlError(e)];
  }
  const session = new Session(catalog.copy(), host, true);
  // Whether a table is there when the script starts may change with each run, so only wrong names count.
  return batches.flatMap((batch) => session.prove(batch)).filter((e) => e.number === 208 || e.number === 2812 || !LATER.has(e.number));
}
