// Searches in tables. A plan says what a select statement or a Query wants. It is plain data: the values
// that do not depend on a row are calculated before the search starts and come as parameters.

import { anyBinary } from '../anytype.ts';
import type { BinaryOp } from '../ast.ts';
import type { Program } from '../bytecode.ts';
import { decAdd, decCompare, decDiv, decFromInt, decMul, decNeg, decSub, type Dec } from '../decimal.ts';
import {
  compareText, fromAny, RunError, toAny, truthOf, unsupported, type Con, type Context, type Cursor, type Rec, type Steps, type Value,
} from '../runtime.ts';
import { DATAAREAID, fieldAt, RECID, RECVERSION, TABLEID, type TableCode } from '../tables.ts';
import { currentMoment, isValid } from './periods.ts';
import { classOfTable, clearRecord, declaredOf, isKind, isTemporary, newRecord, PART, realTable, rowsWith, sameValue, transactionOf, visibleRows, type Row, type Rows } from './store.ts';

/** A calculation over the rows of a search. Types are those of typeKey, without the length of a text. */
export type Term =
  | { k: 'param'; at: number }
  | { k: 'field'; source: number; at: number }
  /** A field whose number is a parameter. Its value has the form of an anytype. */
  | { k: 'byId'; source: number; id: number }
  | { k: 'math'; op: '+' | '-' | '*' | 'div' | 'mod'; type: string; left: Term; right: Term }
  | { k: 'minus'; type: string; x: Term }
  | { k: 'compare'; op: BinaryOp; type: string; left: Term; right: Term }
  | { k: 'logic'; op: '&&' | '||'; left: Term; right: Term }
  | { k: 'not'; x: Term }
  | { k: 'like'; left: Term; right: Term }
  /** The value of an enum field is one of those in a container. */
  | { k: 'in'; x: Term; at: number; type: string }
  | { k: 'truth'; x: Term }
  | { k: 'convert'; from: string; to: string; x: Term }
  /** The ranges of a Query, see library/query.ts. */
  | { k: 'range'; x: Term; type: string; text: string };

export type JoinKind = 'inner' | 'outer' | 'exists' | 'notexists';
export type Aggregate = 'count' | 'sum' | 'avg' | 'minof' | 'maxof';

export interface PlanField {
  source: number;
  at: number;
}

export interface QueryPlan {
  sources: { join: JoinKind; /** The class of the variable, for a table of an inheritance. */ table?: number; /** The fields that the program reads. Missing for all. */ fields?: number[]; where?: Term; /** join forupdate */ forUpdate?: boolean }[];
  aggregates: (PlanField & { fn: Aggregate })[];
  group: PlanField[];
  order: (PlanField & { desc: boolean })[];
  /** At most so many records. */
  first?: number;
  /** Only records of the company the program works in, those of all companies, or those of the companies in a parameter. */
  companies: 'current' | 'all' | number;
  /** For tables with validity periods: the parameters with the first and the last moment, or all rows. Without it, only the rows that are valid now count. */
  validTime?: 'all' | [number, number];
  forUpdate: boolean;
  pessimistic: boolean;
}

type Tuple = (Row | null)[];

/** How many records a search can look at. It keeps a join of large tables from running for minutes. */
const MAX_WORK = 30_000_000;

// ---- text in a database

/** The order of letters in a database: case does not matter, an accent does. */
const ORDER = new Intl.Collator('en-US', { sensitivity: 'accent' });

/** Upper and lower case are the same (conformance pM14). */
export function compareStored(a: string, b: string): number {
  return a === b ? 0 : compareText(a, b) === 0 ? 0 : ORDER.compare(a, b) || compareText(a, b);
}

/** like in a where: only * and ? have a meaning, % and _ do not (conformance pM15). */
export function storedLike(pattern: string): (text: string) => boolean {
  if (pattern.includes('\\')) unsupported('a \\ in the text behind like in a where');
  const source = [...pattern].map((c) => (c === '*' ? '[^]*' : c === '?' ? '[^]' : c.replace(/[.+^${}()|[\]\\/]/g, '\\$&'))).join('');
  const test = new RegExp(`^${source.replace(/(?:\[\^\]\*)+/g, '[^]*')}$`, 'iu');
  return (text) => test.test(text);
}

export function compareValues(type: string, a: Value, b: Value): number {
  if (type === 'str') return compareStored(a as string, b as string);
  if (type === 'real') return decCompare(a as Dec, b as Dec);
  return a === b ? 0 : (a as number) < (b as number) ? -1 : 1;
}

/** The type of a field without its details: str, int, enum. */
export function fieldType(table: TableCode, at: number): string {
  return SYSTEM_TYPES[at] ?? table.fields[at - SYSTEM_TYPES.length].type;
}
const SYSTEM_TYPES = ['int64', 'int', 'str', 'int', 'utcdatetime', 'str', 'utcdatetime', 'str'];
const plain = (type: string): string => type.split(':')[0];

// ---- terms

type Eval = (rows: Tuple) => Value;

const HOLDS: Partial<Record<BinaryOp, (order: number) => boolean>> = {
  '==': (o) => o === 0, '!=': (o) => o !== 0, '<': (o) => o < 0, '<=': (o) => o <= 0, '>': (o) => o > 0, '>=': (o) => o >= 0,
};

function whole(value: number | bigint, type: string): Value {
  if (type === 'int') return Number.isSafeInteger(Number(value)) && (Number(value) | 0) === Number(value) ? Number(value) : unsupported('a number in a where that is too large for an int');
  return BigInt.asIntN(64, value as bigint) === value ? value : unsupported('a number in a where that is too large for an int64');
}

/** Turns a term into a function. The parameters are known here. */
function prepare(term: Term, params: Value[], tables: TableCode[], program: Program): Eval {
  const make = (t: Term): Eval => prepare(t, params, tables, program);
  switch (term.k) {
    case 'param': {
      const value = params[term.at];
      return () => value;
    }
    case 'field': {
      const { source, at } = term;
      return (rows) => rows[source]![at];
    }
    case 'byId': {
      const at = fieldNumber(tables[term.source], params[term.id]);
      const type = fieldType(tables[term.source], at);
      return (rows) => toAny(rows[term.source]![at], type);
    }
    case 'math': {
      const { op, type } = term;
      const [a, b] = [make(term.left), make(term.right)];
      if (type === 'str') return (rows) => (a(rows) as string) + (b(rows) as string);
      if (type === 'real') {
        const by = op === 'mod' ? unsupported('mod with a real in a where') : { '+': decAdd, '-': decSub, '*': decMul, div: decDiv }[op];
        return (rows) => by(a(rows) as Dec, b(rows) as Dec);
      }
      return (rows) => {
        // A calculation with numbers of the type int64 works like one with the type int.
        const [x, y] = [a(rows) as number, b(rows) as number];
        if (op === 'div' || op === 'mod') {
          if (Number(y) === 0) throw new RunError('A where divides by zero.');
          // The rest has the sign of the first number, in SQL as in X++.
          if (op === 'mod') return (typeof x === 'bigint' ? x % (y as unknown as bigint) : (x % y) + 0) as Value;
          return typeof x === 'bigint' ? x / (y as unknown as bigint) : Math.trunc(x / y);
        }
        return whole(op === '+' ? x + y : op === '-' ? x - y : x * y, type);
      };
    }
    case 'minus': {
      const x = make(term.x);
      return term.type === 'real' ? (rows) => decNeg(x(rows) as Dec) : (rows) => whole(-(x(rows) as number), term.type);
    }
    case 'compare': {
      const { type, op } = term;
      const [a, b] = [make(term.left), make(term.right)];
      const holds = HOLDS[op]!;
      if (type !== 'anytype') return (rows) => holds(compareValues(type, a(rows), b(rows)));
      return (rows) => {
        const [x, y] = [a(rows), b(rows)];
        return typeof x === 'string' && typeof y === 'string' ? holds(compareStored(x, y)) : anyBinary(op, x, y, program);
      };
    }
    case 'logic': {
      const [a, b] = [make(term.left), make(term.right)];
      return term.op === '&&' ? (rows) => Boolean(a(rows)) && Boolean(b(rows)) : (rows) => Boolean(a(rows)) || Boolean(b(rows));
    }
    case 'not': {
      const x = make(term.x);
      return (rows) => !x(rows);
    }
    case 'like': {
      const a = make(term.left);
      if (term.right.k === 'param') {
        const test = storedLike(params[term.right.at] as string);
        return (rows) => test(a(rows) as string);
      }
      const b = make(term.right);
      return (rows) => storedLike(b(rows) as string)(a(rows) as string);
    }
    case 'in': {
      const x = make(term.x);
      const list = new Set((params[term.at] as Con).items.map((v) => fromAny(v, term.type, program)));
      return (rows) => list.has(x(rows));
    }
    case 'truth': {
      const x = make(term.x);
      return (rows) => truthOf(x(rows));
    }
    case 'convert': {
      const x = make(term.x);
      const [from, to] = [plain(term.from), plain(term.to)];
      if (term.from === 'anytype') return (rows) => fromAny(x(rows), term.to, program);
      if (term.to === 'anytype') return (rows) => toAny(x(rows), term.from);
      if (from === to || (to === 'int' && (from === 'enum' || from === 'boolean')) || (to === 'enum' && from === 'int')) {
        if (from === 'boolean' && to === 'int') return (rows) => (x(rows) ? 1 : 0);
        const length = to === 'str' ? Number(term.to.split(':')[1] ?? 0) : 0;
        return length ? (rows) => (x(rows) as string).slice(0, length) : x;
      }
      if (to === 'int64') return (rows) => BigInt(x(rows) as number);
      if (to === 'real') return (rows) => decFromInt(x(rows) as number | bigint);
      return (rows) => fromAny(toAny(x(rows), term.from), term.to, program);
    }
    case 'range': {
      const x = make(term.x);
      const test = rangeTest(term.text, term.type, program);
      return (rows) => test(x(rows));
    }
  }
}

export function fieldNumber(table: TableCode, id: Value): number {
  const at = fieldAt(id as number, table.fields.length + SYSTEM_TYPES.length);
  if (at < 0) throw new RunError(`The table ${table.name} has no field with the number ${id}.`);
  return at;
}

// ---- ranges of a Query

/** a, b  a..b  !a  >a  <a  a*  "" : the texts that a range of a Query can have. */
export function rangeTest(text: string, type: string, program: Program): (v: Value) => boolean {
  if (/^\s*\(\(/.test(text) || /^\s*\(\w/.test(text)) unsupported('a range with an expression or a function in ( )');
  const kind = plain(type);
  const read = (part: string): Value => {
    const word = part.trim() === '""' ? '' : part.trim();
    switch (kind) {
      case 'str':
        return word;
      case 'int':
      case 'int64':
      case 'real':
        if (!/^-?\d+(\.\d+)?$/.test(word)) unsupported(`the range ${text} for a number`);
        return fromAny(word, kind, program);
      case 'enum': {
        const info = program.enums[type.slice(5).toLowerCase()];
        const element = info.elements.find((e) => [e.name.toLowerCase(), e.label.toLowerCase()].includes(word.toLowerCase()) || (/^\d+$/.test(word) && !e.numberUnknown && e.value === Number(word)));
        if (!element) throw new RunError(`The range ${text} does not name a value of the enum ${info.name}.`);
        return element.value;
      }
      default:
        return unsupported(`a range for a field of the type ${kind}`);
    }
  };
  const one = (part: string): { not: boolean; test: (v: Value) => boolean } => {
    const p = part.trim();
    if (p.startsWith('!')) return { not: true, test: one(p.slice(1)).test };
    const between = /^(.*?)\.\.(.*)$/.exec(p);
    const order = (v: Value, other: Value): number => compareValues(kind, v, other);
    if (between) {
      const [low, high] = [between[1], between[2]].map((x) => (x.trim() === '' ? undefined : read(x)));
      return { not: false, test: (v) => (low === undefined || order(v, low) >= 0) && (high === undefined || order(v, high) <= 0) };
    }
    if (/^[<>]/.test(p)) {
      // The reference of queries has only > and <. What >= means there is not known.
      if (p[1] === '=') unsupported(`the range ${text}. Use a..b`);
      const limit = read(p.slice(1));
      return { not: false, test: (v) => (p[0] === '>' ? order(v, limit) > 0 : order(v, limit) < 0) };
    }
    if (kind === 'str' && /[*?]/.test(p)) {
      const like = storedLike(p);
      return { not: false, test: (v) => like(v as string) };
    }
    const value = read(p);
    return { not: false, test: (v) => order(v, value) === 0 };
  };
  const parts = splitRange(text).map(one);
  const [without, within] = [parts.filter((p) => p.not), parts.filter((p) => !p.not)];
  return (v) => without.every((p) => !p.test(v)) && (!within.length || within.some((p) => p.test(v)));
}

/** A comma separates two values. A \ in front makes it a part of the text. */
function splitRange(text: string): string[] {
  if (text.includes('\\')) unsupported('a \\ in a range');
  return text.split(',');
}

// ---- running a plan

/** Does this term use a source? Then it is not known before the row of that source is. */
function uses(term: Term, source: number): boolean {
  switch (term.k) {
    case 'param':
      return false;
    case 'field':
    case 'byId':
      return term.source === source;
    case 'math':
    case 'compare':
    case 'logic':
    case 'like':
      return uses(term.left, source) || uses(term.right, source);
    default:
      return uses(term.x, source);
  }
}

const parts = (term: Term): Term[] => (term.k === 'logic' && term.op === '&&' ? [...parts(term.left), ...parts(term.right)] : [term]);

/** field == something that is known already: then the rows can be found without looking at all of them. */
function lookup(term: Term, source: number): { at: number; type: string; other: Term } | undefined {
  if (term.k !== 'compare' || term.op !== '==' || term.type === 'anytype') return undefined;
  for (const [mine, other] of [[term.left, term.right], [term.right, term.left]]) {
    if (mine.k === 'field' && mine.source === source && !uses(other, source)) return { at: mine.at, type: term.type, other };
  }
  return undefined;
}

/** The table that a select into this variable looks at. */
function searched(program: Program, rec: Rec): TableCode {
  return rec.b.declared === undefined ? realTable(program, rec) : program.classes[rec.b.declared].table!;
}

/** The types whose values an index can find. Two reals can be the same with another number of places. */
const HAS_INDEX = new Set(['str', 'int', 'int64', 'enum', 'date', 'utcdatetime']);
/** So many rows are looked at faster than an index is made. */
const FEW = 8;

const TUPLE_BYTES = 56;

/** Where a search finds the rows of one of its tables. */
interface Source {
  join: JoinKind;
  /** The rows of the table, or those of a view. */
  rows: { readonly size: number; values(): Iterable<Row> };
  /** Set when an index can find rows. */
  table?: { code: TableCode; rows: Rows };
  /** Does the row count at all: is it of this table, valid now, and of the right company? */
  takes?: (row: Row) => boolean;
  /** All rows that count. Made when the search needs them a second time. */
  all?: Row[];
  test?: Eval;
  find: { at: number; value: Eval }[];
  /** The outer joins that the where of this one looks at. */
  outer: number[];
}

/** Finds all records that a plan wants, in their order. */
export function* search(plan: QueryPlan, params: Value[], buffers: Rec[], context: Context, totals?: Groups): Steps<Tuple[]> {
  const { program, state } = context;
  const tables = buffers.map((b) => searched(program, b));
  plan.sources.forEach(({ table }, i) => {
    if (table !== undefined && declaredOf(buffers[i]) !== table) unsupported(`a select into a variable of the table ${program.classes[table].name} that holds a record of ${tables[i].name}. Use another variable`);
  });
  const { companies } = plan;
  const wanted = typeof companies === 'number' ? new Set((params[companies] as Con).items.map((v) => String(v).toLowerCase())) : undefined;
  const sources: Source[] = [];
  for (const [i, { join, where }] of plan.sources.entries()) {
    const table = tables[i];
    const isView = table.view !== undefined && !isTemporary(program, buffers[i]);
    const rows = isView ? yield* viewRows(table, context) : visibleRows(context, buffers[i]);
    const takes: ((row: Row) => boolean)[] = [];
    if (table.kinds) takes.push((row) => isKind(table, row));
    const { periods } = table;
    if (periods && plan.validTime !== 'all') {
      const now = currentMoment(periods, context);
      const [first, last] = plan.validTime?.map((at) => params[at] as number) ?? [now, now];
      takes.push((row) => isValid(row, periods, first, last));
    }
    if (table.company && companies !== 'all') takes.push(wanted ? (row) => wanted.has(row[DATAAREAID] as string) : (row) => row[DATAAREAID] === state.company);
    const terms = where ? parts(where) : [];
    sources.push({
      join, rows: isView ? { size: (rows as Row[]).length, values: () => rows as Row[] } : (rows as Rows),
      table: isView ? undefined : { code: table, rows: rows as Rows },
      takes: takes.length > 1 ? (row) => takes.every((t) => t(row)) : takes[0],
      test: where && prepare(where, params, tables, program),
      find: terms.flatMap((t) => {
        const known = lookup(t, i);
        return known && HAS_INDEX.has(plain(known.type)) ? [{ at: known.at, value: prepare(known.other, params, tables, program) }] : [];
      }),
      outer: plan.sources.flatMap((s, j) => (s.join === 'outer' && j < i && terms.some((t) => uses(t, j)) ? [j] : [])),
    });
  }

  let work = 0;
  /** The rows that an index finds, or nothing when all rows have to be looked at. */
  function* byIndex({ find, rows, outer, table }: Source, tuple: Tuple): Steps<Row[] | undefined> {
    // A condition on a record that an outer join did not find never holds.
    if (outer.some((j) => tuple[j] === null)) return [];
    if (!table || rows.size <= FEW) return undefined;
    let best: Row[] | undefined;
    for (const { at, value } of find) {
      let wanted: Value;
      try {
        wanted = value(tuple);
      } catch {
        // The where can have a condition in front of this one that keeps the error from happening.
        continue;
      }
      const list = yield* rowsWith(table.code, table.rows, at, wanted);
      if (list && (!best || list.length < best.length)) best = list;
      if (best && best.length <= FEW) return best;
    }
    return best;
  }
  const found: Tuple[] = [];
  const isGrouped = plan.aggregates.length > 0 || plan.group.length > 0;
  // Totals need no list of what they add up.
  const groups = totals ?? (isGrouped ? new Groups((t) => plan.group.map(({ source, at }) => t[source]?.[at] ?? null), plan.aggregates, tables) : undefined);
  const add = (t: Tuple): void => void (groups ? groups.add(t) : found.push(t.slice()));
  const enough = plan.order.length || groups ? Infinity : (plan.first ?? Infinity);
  const tuple: Tuple = buffers.map(() => null);
  // They may fill a quarter of the memory that a program has.
  const most = Math.floor(state.memory.budget / 4 / (TUPLE_BYTES + 8 * buffers.length));

  /** Goes through the rows of a source. Gives back whether one of them led to a record. */
  function* visit(i: number): Steps<boolean> {
    const source = sources[i];
    const { join, test, takes } = source;
    const isLast = i === sources.length - 1;
    const isExists = join === 'exists' || join === 'notexists';
    let any = false;
    let isWhole = true;
    const some = yield* byIndex(source, tuple);
    const isKnown = !some && source.all !== undefined;
    // The rows that count, for the next time that this goes through all of them.
    const all: Row[] | undefined = i > 0 && takes && !some && !isKnown ? [] : undefined;
    for (const row of some ?? source.all ?? source.rows.values()) {
      if (++work % PART === 0) {
        if (work > MAX_WORK) throw new RunError('This search looks at more records than the playground allows (30 million). Does a join need a where?', 'limit');
        if ((groups?.all.size ?? found.length) > most) throw new RunError(`This search finds more records than the playground can hold (${most.toLocaleString('en')}). Does a join need a where?`, 'limit');
        yield;
      }
      if (takes && !isKnown && !takes(row)) continue;
      all?.push(row);
      tuple[i] = row;
      if (test && !test(tuple)) continue;
      if (isExists) {
        // What follows an exists join belongs to it.
        if (isLast || (yield* visit(i + 1))) {
          any = true;
          isWhole = false;
          break;
        }
        continue;
      }
      if (isLast) {
        add(tuple);
        any = true;
      } else if (yield* step(i + 1)) any = true;
      if (found.length >= enough) {
        isWhole = false;
        break;
      }
    }
    if (all && isWhole) source.all = all;
    tuple[i] = null;
    if (join === 'notexists') return !any;
    if (join === 'outer' && !any) return yield* step(i + 1);
    return any;
  }
  function* step(i: number): Steps<boolean> {
    const next = sources[i]?.join;
    if (next !== undefined && next !== 'exists' && next !== 'notexists') return yield* visit(i);
    if (next !== undefined && !(yield* visit(i))) return false;
    add(tuple);
    return true;
  }
  yield* step(0);

  let records = isGrouped ? yield* recordsOf(groups!, plan, buffers, program) : found;
  if (plan.order.length) {
    const order = plan.order.map((o) => ({ ...o, type: plain(fieldType(tables[o.source], o.at)), empty: program.classes[declaredOf(buffers[o.source])].fields[o.at] }));
    records = yield* sortInParts(records, (a, b) => {
      for (const { source, at, desc, type, empty } of order) {
        const [x, y] = [a[source], b[source]].map((row) => (row ? row[at] : empty));
        // A database puts the records without a partner first.
        const result = a[source] === null || b[source] === null ? Number(a[source] !== null) - Number(b[source] !== null) : compareValues(type, x, y);
        if (result) return desc ? -result : result;
      }
      return 0;
    });
  }
  return plan.first !== undefined && records.length > plan.first ? records.slice(0, plan.first) : records;
}

/** Sorts without changing the order of equal elements, in parts. */
export function* sortInParts<T>(list: T[], compare: (a: T, b: T) => number): Steps<T[]> {
  if (list.length <= PART) return list.sort(compare);
  let runs: T[][] = [];
  for (let i = 0; i < list.length; i += PART) {
    runs.push(list.slice(i, i + PART).sort(compare));
    yield;
  }
  while (runs.length > 1) {
    const next: T[][] = [];
    for (let i = 0; i < runs.length; i += 2) {
      const [a, b] = [runs[i], runs[i + 1] ?? []];
      const result: T[] = [];
      let x = 0;
      let y = 0;
      while (x < a.length && y < b.length) {
        result.push(compare(a[x], b[y]) <= 0 ? a[x++] : b[y++]);
        if (result.length % PART === 0) yield;
      }
      while (x < a.length) result.push(a[x++]);
      while (y < b.length) result.push(b[y++]);
      next.push(result);
    }
    runs = next;
  }
  return runs[0];
}

/** Rows with the same key are in the same group. */
const groupKey = (values: Value[]): string => JSON.stringify(values.map((v) => (typeof v === 'object' && v !== null && 'm' in v ? `${v.m}e${v.s}` : typeof v === 'object' ? null : `${typeof v} ${sameValue(v)}`)));

interface Group {
  first?: Tuple;
  /** For each total: how many values there are, and their sum or the smallest or largest one. */
  counts: number[];
  values: Value[];
}

/** Adds up what a search finds, group by group. */
class Groups {
  readonly all = new Map<string, Group>();
  private readonly keyOf: (tuple: Tuple) => Value[];
  private readonly totals: { source: number; at: number; fn: Aggregate; type: string }[];

  constructor(keyOf: (tuple: Tuple) => Value[], totals: (PlanField & { fn: Aggregate })[], tables: TableCode[]) {
    this.keyOf = keyOf;
    this.totals = totals.map((t) => ({ ...t, type: plain(fieldType(tables[t.source], t.at)) }));
  }

  /** Without records, count still gives 0. */
  addEmpty(): void {
    this.all.set('', { counts: this.totals.map(() => 0), values: this.totals.map(() => null) });
  }

  add(tuple: Tuple): void {
    const key = groupKey(this.keyOf(tuple));
    let group = this.all.get(key);
    if (!group) this.all.set(key, (group = { first: tuple.slice(), counts: this.totals.map(() => 0), values: this.totals.map(() => null) }));
    const { counts, values } = group;
    for (let i = 0; i < counts.length; i++) {
      const { source, at, fn, type } = this.totals[i];
      const row = tuple[source];
      if (!row) continue;
      const v = row[at];
      if (counts[i]++ === 0) values[i] = fn === 'count' ? null : fn === 'minof' || fn === 'maxof' || type === 'real' ? v : BigInt(v as number | bigint);
      else if (fn === 'minof' || fn === 'maxof') {
        if (compareValues(type, values[i], v) * (fn === 'minof' ? 1 : -1) > 0) values[i] = v;
      } else if (fn !== 'count') values[i] = type === 'real' ? decAdd(values[i] as Dec, v as Dec) : (values[i] as bigint) + BigInt(v as number | bigint);
    }
  }

  /** The total with this number, or a value for a group without any. */
  total({ counts, values }: Group, i: number, empty: Value): Value {
    const { fn, type } = this.totals[i];
    const count = counts[i];
    if (fn === 'count') return type === 'int64' ? BigInt(count) : type === 'int' ? count : decFromInt(count);
    if (!count) return empty;
    if (fn === 'minof' || fn === 'maxof') return values[i];
    if (type === 'real') return fn === 'sum' ? values[i] : decDiv(values[i] as Dec, decFromInt(count));
    const result = fn === 'sum' ? (values[i] as bigint) : (values[i] as bigint) / BigInt(count);
    return whole(type === 'int' ? Number(result) : result, type);
  }
}

/** The number that F&O gives each row of a view with totals. */
const TOTAL_RECID = 1010n;

/** The rows of a view, for all companies. The tables behind it can be views too. */
export function* viewRows({ id, view, company }: TableCode, context: Context): Steps<Row[]> {
  const { program } = context;
  const { sources, fields } = view!;
  const plan: QueryPlan = { sources: sources.map(({ where }) => ({ join: 'inner', where })), aggregates: [], group: [], order: [], companies: 'all', validTime: 'all', forUpdate: false, pessimistic: false };
  const buffers = sources.map(({ cls }) => newRecord(program, cls));
  const own = (recId: Value, area: Value, values: Value[]): Row => [recId, id, area, 1, 0, '', 0, '', ...values];
  const areaOf = ([first]: Tuple): Value => (company ? first![DATAAREAID] : '');
  const totals = fields.flatMap(({ source, at, fn }) => (fn ? [{ source, at, fn }] : []));
  if (!totals.length) return (yield* search(plan, [], buffers, context)).map((tuple) => own(tuple[0]![RECID], areaOf(tuple), fields.map(({ source, at }) => tuple[source]![at])));
  const groups = new Groups((tuple) => [areaOf(tuple), ...fields.flatMap(({ source, at, fn }) => (fn ? [] : [tuple[source]![at]]))], totals, sources.map(({ cls }) => program.classes[cls].table!));
  yield* search(plan, [], buffers, context, groups);
  return [...groups.all.values()].map((group) => {
    let n = 0;
    return own(TOTAL_RECID, areaOf(group.first!), fields.map(({ source, at, fn }) => (fn ? groups.total(group, n++, null) : group.first![source]![at])));
  });
}

/** One record per group. It has only the fields of the group and the results. */
function* recordsOf(groups: Groups, plan: QueryPlan, buffers: Rec[], program: Program): Steps<Tuple[]> {
  // The reference: the other functions then give no record.
  if (!groups.all.size && !plan.group.length && plan.aggregates.some((a) => a.fn === 'count')) groups.addEmpty();
  const records: Tuple[] = [];
  for (const group of groups.all.values()) {
    const result = buffers.map((b) => program.classes[declaredOf(b)].fields.slice());
    for (const { source, at } of plan.group) result[source][at] = group.first?.[source]?.[at] ?? result[source][at];
    plan.aggregates.forEach(({ source, at }, i) => (result[source][at] = groups.total(group, i, result[source][at])));
    if (records.push(result) % PART === 0) yield;
  }
  return records;
}

// ---- cursors: the records that a program goes through

export function* openCursor(plan: QueryPlan, params: Value[], buffers: Rec[], context: Context): Steps<Cursor> {
  const cursor: Cursor = {
    rows: yield* search(plan, params, buffers, context), at: 0, buffers,
    fields: plan.aggregates.length || plan.group.length ? buffers.map(() => undefined) : plan.sources.map((s) => s.fields),
    update: plan.forUpdate, pessimistic: plan.pessimistic, ...(plan.sources.some((s) => s.forUpdate) ? { updates: plan.sources.map((s) => s.forUpdate ?? false) } : {}),
  };
  buffers[0].b.cursor = cursor;
  return cursor;
}

/** Puts the next record into its variables, or empties them when there is none. */
export function fetch(cursor: Cursor, context: Context): boolean {
  const { program } = context;
  const tuple = cursor.rows[cursor.at++];
  cursor.buffers.forEach((rec, i) => {
    const row = tuple?.[i];
    clearRecord(program, rec);
    if (row) {
      const fields = cursor.fields[i];
      const { id, kinds } = realTable(program, rec);
      if (kinds && row[TABLEID] !== id) {
        // The record is of the table that its row belongs to (conformance pM32).
        const declared = rec.cls as number;
        rec.cls = classOfTable(program, row[TABLEID] as number);
        rec.f = program.classes[rec.cls].fields.slice();
        rec.b.declared = declared;
        if (fields) rec.b.listed = true;
      }
      if (fields) for (const at of [RECID, TABLEID, DATAAREAID, RECVERSION, ...fields]) rec.f[at] = row[at];
      else rec.f = row.slice();
      rec.b.orig = rec.f.slice();
      if (cursor.update || cursor.updates?.[i] || rec.b.forUpdate) {
        rec.b.update = transactionOf(context, rec).transaction;
        if (cursor.pessimistic) rec.b.pessimistic = true;
        if (fields) rec.b.partial = true;
      }
    }
  });
  cursor.buffers[0].b.cursor = cursor;
  return tuple !== undefined;
}

/** The value of a term for a found record, for the statements that change many records at once. */
export function evaluator(terms: Term[], params: Value[], buffers: Rec[], context: Context): (tuple: Tuple) => Value[] {
  const tables = buffers.map((b) => searched(context.program, b));
  const list = terms.map((t) => prepare(t, params, tables, context.program));
  const empty = buffers.map((b) => context.program.classes[declaredOf(b)].fields);
  return (tuple) => {
    const rows = tuple.map((row, i) => row ?? empty[i]);
    return list.map((f) => f(rows));
  };
}
