// Turns a query into functions that run for each row. Names and types are settled first, so a wrong name stops the
// statement before it changes anything.

import type { Body, Cte, Expr, OrderItem, Query, Select, SelectItem, Source } from './ast.ts';
import { AGGREGATES, FUNCTIONS, likePattern, SPECIAL, TABLE_FUNCTIONS, WINDOWS, type Surroundings } from './functions.ts';
import { near } from '../near.ts';
import type { Entry, SqlTable } from './tables.ts';
import {
  arithmetic, BIGINT, commonType, compare, convert, FLOAT, INT, isNumber, isText, isWhole, keyOf, MAX, notYet, NULL, nvarchar, SqlError, textOf, toDec, toNumber, typeText, varchar,
  type SqlType, type V,
} from './values.ts';

export interface Env {
  row: V[];
  aggs?: V[];
  wins?: V[];
  /** Which columns of GROUP BY the set of this row leaves out. */
  left?: boolean[];
  up?: Env;
}
export type Run = (env: Env) => V;
type Test = (env: Env) => boolean | null;

export interface Bound {
  type: SqlType;
  run: Run;
  /** The digits of a whole number that stands in the code. */
  digits?: number;
}
export interface Col {
  name: string;
  type: SqlType;
  table?: string;
  hidden?: boolean;
  /** The number of the row, for a statement that changes it. */
  isId?: boolean;
  /** The table and the place in it that the values come from. */
  base?: { table: SqlTable; column: number };
}
export interface Plan {
  cols: Col[];
  run(up?: Env): V[][];
}

/** What the binder needs from the session. */
export interface World {
  surroundings: Surroundings;
  /** Goes up with each statement that runs. A result that is the same for all rows is kept that long. */
  epoch: number;
  table(parts: string[], at: number): SqlTable | View;
  tableVariable(name: string, at: number): SqlTable;
  variable(name: string, at: number): { type: SqlType; get(): V };
  assign(name: string, from: SqlType, at: number): (v: V) => void;
  system(name: string, at: number): Bound;
  scalar(name: string, args: Bound[], at: number): Bound;
  isFunction(name: string): boolean;
  tableFunction(name: string, at: number): { params: { name: string; type: SqlType; default?: Expr }[]; query: Query } | undefined;
  /** Something that a result needs to be understood. */
  note(text: string): void;
  /** Counts the work, so that a huge join stops with a message. */
  work(n: number): void;
}

export interface View {
  name: string;
  query: Query;
  columns?: string[];
}

interface Aggregate {
  key: string;
  type: SqlType;
  compute(rows: Env[]): V;
}
interface Window {
  key: string;
  compute(rows: Env[], put: (env: Env, v: V) => void): void;
}
interface Grouping {
  base: Scope;
  keys: { key: string; type: SqlType; name: string }[];
  aggs: Aggregate[];
}

export class Scope {
  readonly cols: Col[];
  readonly up?: Scope;
  group?: Grouping;
  /** Where window functions may stand. */
  windows?: Window[];
  /** The columns that an expression used, while somebody wants to know. */
  used?: Set<number>;
  hits = 0;

  constructor(cols: Col[], up?: Scope) {
    this.cols = cols;
    this.up = up;
  }

  /** How often something from here or further out was used. */
  get allHits(): number {
    return this.hits + (this.up?.allHits ?? 0);
  }

  find(parts: string[]): number[] {
    const name = parts.at(-1)!.toLowerCase();
    const table = parts.at(-2)?.toLowerCase();
    const found: number[] = [];
    this.cols.forEach((c, i) => {
      if (!c.isId && c.name.toLowerCase() === name && (table === undefined || c.table?.toLowerCase() === table)) found.push(i);
    });
    return found;
  }
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// ---- aggregates

interface Counter {
  add(v: V): void;
  result(): V;
}

function counter(name: string, t: SqlType, at: number): { type: SqlType; make(): Counter } {
  const wrong = (): never => {
    throw new SqlError(8117, `Operand data type ${t.k === 'null' ? 'NULL' : t.k} is invalid for ${name.toLowerCase()} operator.`, at);
  };
  switch (name) {
    case 'COUNT':
    case 'COUNT_BIG': {
      const isBig = name === 'COUNT_BIG';
      return {
        type: isBig ? BIGINT : INT,
        make: () => {
          let n = 0;
          return { add: () => n++, result: () => (isBig ? BigInt(n) : n) };
        },
      };
    }
    case 'MIN':
    case 'MAX': {
      if (t.k === 'bit') wrong();
      const sign = name === 'MIN' ? 1 : -1;
      return {
        type: t,
        make: () => {
          let best: V = null;
          return { add: (v) => (best = best === null || compare(t, v, best) * sign < 0 ? v : best), result: () => best };
        },
      };
    }
    case 'SUM':
    case 'AVG': {
      if (!isNumber(t) || t.k === 'bit') return wrong();
      const isAverage = name === 'AVG';
      if (t.k === 'float' || t.k === 'real') {
        return {
          type: FLOAT,
          make: () => {
            let [sum, n] = [0, 0];
            return { add: (v) => ((sum += v as number), n++), result: () => (n ? (isAverage ? sum / n : sum) : null) };
          },
        };
      }
      const s = t.k === 'decimal' ? t.s : t.k === 'money' ? 4 : 0;
      const type: SqlType = t.k === 'decimal' ? { k: 'decimal', p: 38, s: isAverage ? Math.max(s, 6) : s } : t.k === 'money' || t.k === 'bigint' ? t : INT;
      return {
        type,
        make: () => {
          let [sum, n] = [0n, 0n];
          return {
            add: (v) => ((sum += toDec(v, t).m), n++),
            result: () => {
              if (!n) return null;
              const more = isAverage && type.k === 'decimal' ? type.s - s : 0;
              const m = isAverage ? (sum * 10n ** BigInt(more)) / n : sum;
              return convert({ m, s: s + more }, { k: 'decimal', p: 38, s: 0 }, type);
            },
          };
        },
      };
    }
    default: {
      if (!isNumber(t) || t.k === 'bit') return wrong();
      const isSample = !name.endsWith('P');
      return {
        type: FLOAT,
        make: () => {
          let [n, mean, squares] = [0, 0, 0];
          return {
            add: (v) => {
              const x = toNumber(v);
              n++;
              const before = x - mean;
              mean += before / n;
              squares += before * (x - mean);
            },
            result: () => {
              if (n === 0 || (isSample && n === 1)) return isSample || n === 0 ? null : 0;
              const variance = squares / (isSample ? n - 1 : n);
              return name.startsWith('STDEV') ? Math.sqrt(variance) : variance;
            },
          };
        },
      };
    }
  }
}

type Sort = { b: Bound; desc: boolean };

/** NULL comes before all other values. */
function order(list: Sort[]): (a: V[], b: V[]) => number {
  return (a, b) => {
    for (let i = 0; i < list.length; i++) {
      const [x, y] = [a[i], b[i]];
      const o = x === null ? (y === null ? 0 : -1) : y === null ? 1 : compare(list[i].b.type, x, y);
      if (o) return list[i].desc ? -o : o;
    }
    return 0;
  };
}

function sorted<T>(rows: T[], keys: (row: T) => V[], by: Sort[]): T[] {
  const compareRows = order(by);
  return rows.map((row) => ({ row, k: keys(row) })).sort((a, b) => compareRows(a.k, b.k)).map((x) => x.row);
}

// ---- the binder

const HOLDS: Record<string, (o: number) => boolean> = { '=': (o) => o === 0, '<>': (o) => o !== 0, '<': (o) => o < 0, '<=': (o) => o <= 0, '>': (o) => o > 0, '>=': (o) => o >= 0 };
const PREDICATES = new Set<Expr['k']>(['compare', 'and', 'or', 'not', 'isNull', 'distinct', 'between', 'like', 'in', 'exists', 'quantified']);
const EMPTY: Env = { row: [] };

interface CteDef {
  name: string;
  cols: Col[];
  /** The rows of the last round, while a recursive one runs. */
  rows(): V[][];
}

export class Binder {
  private readonly world: World;
  private readonly ctes: CteDef[];
  maxRecursion = 100;
  /** Do the results of plain queries tell which row they come from? DELETE through a CTE needs it. */
  keepIds = false;

  constructor(world: World, ctes: CteDef[] = []) {
    this.world = world;
    this.ctes = ctes;
  }

  // ---- names

  private column(parts: string[], scope: Scope | undefined, at: number): Bound {
    let depth = 0;
    for (let s = scope; s; s = s.up, depth++) {
      const { group } = s;
      const found = (group?.base ?? s).find(parts);
      if (found.length > 1) throw new SqlError(209, `Ambiguous column name '${parts.at(-1)}'. More than one table has it, so write the name of the table in front.`, at);
      if (!found.length) continue;
      const [i] = found;
      s.hits++;
      if (group) {
        const slot = group.keys.findIndex((k) => k.key === `#${i}`);
        if (slot < 0) {
          const col = group.base.cols[i];
          throw new SqlError(8120, `Column '${col.table ? `${col.table}.` : ''}${col.name}' is invalid here because it is not contained in either an aggregate function or the GROUP BY clause.`, at);
        }
        return { type: group.keys[slot].type, run: reach(depth, (env) => env.row[slot]) };
      }
      s.used?.add(i);
      this.remark(s.cols[i]);
      return { type: s.cols[i].type, run: reach(depth, (env) => env.row[i]) };
    }
    const names = scope ? allNames(scope) : [];
    if (parts.length > 1) {
      const isKnown = scope && hasTable(scope, parts.at(-2)!);
      if (!isKnown) throw new SqlError(4104, `The multi-part identifier "${parts.join('.')}" could not be bound. FROM has no table or alias ${parts.at(-2)}.`, at);
    }
    throw new SqlError(207, `Invalid column name '${parts.at(-1)}'.${near(parts.at(-1)!, names)}`, at);
  }

  private remark({ base }: Col): void {
    const text = base && base.column >= 0 ? base.table.remark?.(base.column) : undefined;
    if (text) this.world.note(text);
  }

  /** The same text for the same expression, so that SELECT finds what GROUP BY names. */
  private key(e: Expr, scope: Scope): string {
    if (e.k === 'column') {
      const found = scope.find(e.parts);
      return found.length === 1 ? `#${found[0]}` : `?${e.parts.join('.').toLowerCase()}`;
    }
    return JSON.stringify(e, (name, value: unknown) => {
      if (name === 'at') return undefined;
      if (typeof value === 'bigint') return String(value);
      if (value && typeof value === 'object' && 'k' in value && value.k === 'column' && value !== e) return this.key(value as Expr, scope);
      return value;
    });
  }

  // ---- conditions

  test(e: Expr, scope?: Scope): Test {
    switch (e.k) {
      case 'and': {
        const [a, b] = [this.test(e.a, scope), this.test(e.b, scope)];
        return (env) => {
          const x = a(env);
          if (x === false) return false;
          const y = b(env);
          return y === false ? false : x === null || y === null ? null : true;
        };
      }
      case 'or': {
        const [a, b] = [this.test(e.a, scope), this.test(e.b, scope)];
        return (env) => {
          const x = a(env);
          if (x === true) return true;
          const y = b(env);
          return y === true ? true : x === null || y === null ? null : false;
        };
      }
      case 'not':
        return not(this.test(e.a, scope));
      case 'compare':
        return this.comparison(e.op, this.value(e.a, scope), this.value(e.b, scope), e.at);
      case 'isNull': {
        const a = this.value(e.a, scope);
        return (env) => (a.run(env) === null) !== e.not;
      }
      case 'distinct': {
        const [a, b] = [this.value(e.a, scope), this.value(e.b, scope)];
        const type = commonType(a.type, b.type, e.at);
        const [x, y] = [into(a, type), into(b, type)];
        return (env) => (keyOf(type, x(env)) !== keyOf(type, y(env))) !== e.not;
      }
      case 'between': {
        const a = this.value(e.a, scope);
        const low = this.comparison('>=', a, this.value(e.low, scope), e.at);
        const high = this.comparison('<=', a, this.value(e.high, scope), e.at);
        const both: Test = (env) => {
          const [x, y] = [low(env), high(env)];
          return x === false || y === false ? false : x === null || y === null ? null : true;
        };
        return e.not ? not(both) : both;
      }
      case 'like': {
        const [a, p] = [this.value(e.a, scope), this.value(e.pattern, scope)];
        const escape = e.escape && this.value(e.escape, scope);
        let last: { p: string; test: RegExp } | undefined;
        const test: Test = (env) => {
          const [v, pattern] = [a.run(env), p.run(env)];
          if (v === null || pattern === null) return null;
          const text = textOf(pattern, p.type);
          if (last?.p !== text) last = { p: text, test: likePattern(text, escape ? String(escape.run(env)) : undefined) };
          return last.test.test(textOf(v, a.type));
        };
        return e.not ? not(test) : test;
      }
      case 'in':
        return e.not ? not(this.membership(e, scope)) : this.membership(e, scope);
      case 'exists': {
        const plan = this.subquery(e.query, scope, true);
        return (env) => plan.run(env).length > 0;
      }
      case 'quantified': {
        const plan = this.subquery(e.query, scope);
        oneColumn(plan, e.at);
        const a = this.value(e.a, scope);
        const type = commonType(a.type, plan.cols[0].type, e.at);
        const x = into(a, type);
        return (env) => {
          const v = x(env);
          let result: boolean | null = e.all;
          for (const [w] of plan.run(env)) {
            const other = convert(w, plan.cols[0].type, type);
            const holds = v === null || other === null ? null : HOLDS[e.op](compare(type, v, other));
            if (holds === !e.all) return holds;
            if (holds === null) result = null;
          }
          return result;
        };
      }
      default:
        throw new SqlError(4145, 'An expression of non-boolean type specified in a context where a condition is expected. Compare it with something, such as = 1.', e.at);
    }
  }

  private comparison(op: string, a: Bound, b: Bound, at: number): Test {
    const type = commonType(a.type, b.type, at);
    const [x, y] = [into(a, type), into(b, type)];
    const holds = HOLDS[op];
    return (env) => {
      const v = x(env);
      if (v === null) return null;
      const w = y(env);
      return w === null ? null : holds(compare(type, v, w));
    };
  }

  private membership(e: Expr & { k: 'in' }, scope?: Scope): Test {
    const a = this.value(e.a, scope);
    if (e.list) {
      const list = e.list.map((x) => this.value(x, scope));
      const type = [a, ...list].reduce((t, x) => commonType(t, x.type, e.at), NULL);
      const x = into(a, type);
      const others = list.map((o) => into(o, type));
      return (env) => {
        const v = x(env);
        if (v === null) return null;
        let result: boolean | null = false;
        for (const other of others) {
          const w = other(env);
          if (w === null) result = null;
          else if (compare(type, v, w) === 0) return true;
        }
        return result;
      };
    }
    const plan = this.subquery(e.query!, scope);
    oneColumn(plan, e.at);
    const type = commonType(a.type, plan.cols[0].type, e.at);
    const x = into(a, type);
    let known: { rows: V[][]; keys: Set<string>; hasNull: boolean } | undefined;
    return (env) => {
      const rows = plan.run(env);
      if (known?.rows !== rows) {
        const keys = new Set(rows.map(([v]) => keyOf(type, convert(v, plan.cols[0].type, type))));
        known = { rows, keys, hasNull: keys.has('-') };
      }
      if (!rows.length) return false;
      const v = x(env);
      if (v === null) return null;
      return known.keys.has(keyOf(type, v)) || (known.hasNull ? null : false);
    };
  }

  // ---- values

  value(e: Expr, scope?: Scope): Bound {
    if (scope?.group && e.k !== 'column' && e.k !== 'literal') {
      const key = this.key(e, scope.group.base);
      const slot = scope.group.keys.findIndex((k) => k.key === key);
      if (slot >= 0) return { type: scope.group.keys[slot].type, run: (env) => env.row[slot] };
    }
    if (PREDICATES.has(e.k)) throw new SqlError(102, 'A condition cannot be a value here. Use IIF(condition, 1, 0) or CASE WHEN.', e.at, 15);
    switch (e.k) {
      case 'literal':
        return { type: e.type, run: () => e.value, digits: e.digits };
      case 'column':
        return this.column(e.parts, scope, e.at);
      case 'variable': {
        const { type, get } = this.world.variable(e.name, e.at);
        return { type, run: get };
      }
      case 'system':
        if (e.name === 'default') throw new SqlError(156, "Incorrect syntax near the keyword 'DEFAULT'.", e.at, 15);
        return this.world.system(e.name, e.at);
      case 'binary': {
        const [a, b] = [this.value(e.a, scope), this.value(e.b, scope)];
        const { type, run } = arithmetic(e.op, a.type, b.type, e.at, [a.digits, b.digits]);
        return { type, run: placed(e.at, (env) => run(a.run(env), b.run(env))) };
      }
      case 'minus': {
        const a = this.value(e.a, scope);
        if (a.type.k === 'decimal' || a.type.k === 'money') return { type: a.type, run: (env) => ((v) => (v === null ? null : { m: -(v as { m: bigint; s: number }).m, s: (v as { m: bigint; s: number }).s }))(a.run(env)) };
        const { type, run } = arithmetic('-', INT, isText(a.type) ? INT : a.type, e.at);
        return { type, run: placed(e.at, (env) => run(0, isText(a.type) ? convert(a.run(env), a.type, INT) : a.run(env))), digits: a.digits };
      }
      case 'invert': {
        const a = this.value(e.a, scope);
        if (!isWhole(a.type)) throw new SqlError(8117, `Operand data type ${a.type.k} is invalid for '~' operator.`, e.at);
        return { type: a.type, run: (env) => ((v) => (v === null ? null : a.type.k === 'bit' ? 1 - (v as number) : typeof v === 'bigint' ? ~v : a.type.k === 'tinyint' ? 255 - (v as number) : ~(v as number)))(a.run(env)) };
      }
      case 'case': {
        const subject = e.subject && this.value(e.subject, scope);
        const tests = e.whens.map((w) => (subject ? this.comparison('=', subject, this.value(w.test, scope), w.test.at) : this.test(w.test, scope)));
        return this.choose(tests, e.whens.map((w) => this.value(w.then, scope)), e.other && this.value(e.other, scope), e.at);
      }
      case 'cast': {
        const a = this.value(e.a, scope);
        const style = e.style && this.value(e.style, scope);
        const run: Run = (env) => {
          const v = a.run(env);
          const s = style?.run(env);
          return s === null ? null : convert(v, a.type, e.type, { style: s === undefined ? undefined : Number(s) });
        };
        if (!e.isTry) return { type: e.type, run: placed(e.at, run) };
        return {
          type: e.type,
          run: (env) => {
            try {
              return run(env);
            } catch (error) {
              if (error instanceof SqlError && !error.isOurs && error.number !== 206) return null;
              throw error;
            }
          },
        };
      }
      case 'query': {
        const plan = this.subquery(e.query, scope);
        oneColumn(plan, e.at);
        return {
          type: plan.cols[0].type,
          run: (env) => {
            const rows = plan.run(env);
            if (rows.length > 1) {
              throw new SqlError(512, 'Subquery returned more than 1 value. This is not permitted when the subquery follows =, !=, <, <= , >, >= or when the subquery is used as an expression.', e.at);
            }
            return rows[0]?.[0] ?? null;
          },
        };
      }
      case 'collate':
        if (!/^(database_default|catalog_default|.*_ci_as(_.*)?)$/i.test(e.name)) notYet(`COLLATE ${e.name}`, e.at);
        return this.value(e.a, scope);
      case 'call':
        return this.call(e, scope);
      default:
        throw new SqlError(102, 'Incorrect syntax.', e.at, 15);
    }
  }

  private choose(tests: Test[], values: Bound[], other: Bound | undefined, at: number): Bound {
    const all = other ? [...values, other] : values;
    if (all.every((v) => v.type.k === 'null')) throw new SqlError(8133, 'At least one of the result expressions in a CASE specification must be an expression other than the NULL constant.', at);
    const type = all.reduce((t, v) => commonType(t, v.type, at), NULL);
    const runs = values.map((v) => into(v, type));
    const last = other && into(other, type);
    return {
      type,
      run: (env) => {
        const i = tests.findIndex((t) => t(env) === true);
        return i >= 0 ? runs[i](env) : (last?.(env) ?? null);
      },
    };
  }

  private call(e: Expr & { k: 'call' }, scope?: Scope): Bound {
    const name = e.name.toUpperCase();
    const { args, at } = e;
    const count = (min: number, max = min): void => {
      if (args.length < min || args.length > max) throw new SqlError(174, `The ${e.name.toLowerCase()} function requires ${min === max ? min : `${min} to ${max}`} argument(s).`, at, 15);
    };
    if (e.over) return this.window(e, name, scope);
    if (!e.schema && name in AGGREGATES) return this.aggregate(e, name, scope);
    if (!e.schema && name in WINDOWS) throw new SqlError(10753, `The function '${e.name}' must have an OVER clause.`, at, 15);
    if (!e.schema && !(name in FUNCTIONS || name in SPECIAL)) {
      const hint = this.world.isFunction(e.name) ? ` Write dbo.${e.name}: a function of your own needs its schema.` : near(e.name, [...Object.keys(FUNCTIONS), ...Object.keys(SPECIAL), ...Object.keys(AGGREGATES)]);
      throw new SqlError(195, `'${e.name}' is not a recognized built-in function name.${hint}`, at, 15);
    }
    if (e.schema) return this.world.scalar(e.name, args.map((a) => this.value(a, scope)), at);
    switch (name) {
      case 'ISNULL': {
        count(2);
        const [a, b] = args.map((x) => this.value(x, scope));
        const type = a.type.k === 'null' ? b.type : a.type;
        const other = placed(at, (env) => convert(b.run(env), b.type, type));
        return { type, run: (env) => a.run(env) ?? other(env) };
      }
      case 'COALESCE': {
        count(1, 254);
        const list = args.map((x) => this.value(x, scope));
        if (list.every((v) => v.type.k === 'null')) throw new SqlError(4127, 'At least one of the arguments to COALESCE must be an expression that is not the NULL constant.', at);
        const type = list.reduce((t, v) => commonType(t, v.type, at), NULL);
        const runs = list.map((v) => into(v, type));
        return {
          type,
          run: (env) => {
            for (const run of runs) {
              const v = run(env);
              if (v !== null) return v;
            }
            return null;
          },
        };
      }
      case 'NULLIF': {
        count(2);
        const [a, b] = args.map((x) => this.value(x, scope));
        const equal = this.comparison('=', a, b, at);
        return { type: a.type, run: (env) => (equal(env) ? null : a.run(env)) };
      }
      case 'IIF':
        count(3);
        return this.choose([this.test(args[0], scope)], [this.value(args[1], scope)], this.value(args[2], scope), at);
      case 'CHOOSE': {
        count(2, 255);
        const index = this.value(args[0], scope);
        const list = args.slice(1).map((x) => this.value(x, scope));
        const type = list.reduce((t, v) => commonType(t, v.type, at), NULL);
        const runs = list.map((v) => into(v, type));
        return { type, run: (env) => runs[Number(convert(index.run(env), index.type, INT) ?? 0) - 1]?.(env) ?? null };
      }
      case 'GROUPING': {
        count(1);
        const slot = scope?.group ? scope.group.keys.findIndex((k) => k.key === this.key(args[0], scope.group!.base)) : -1;
        if (slot < 0) throw new SqlError(8161, 'Argument 1 of the GROUPING function does not match any of the expressions in the GROUP BY clause.', at);
        return { type: { k: 'tinyint' }, run: (env) => (env.left?.[slot] ? 1 : 0) };
      }
    }
    const f = FUNCTIONS[name];
    count(f.min, f.max);
    const list = args.map((x) => this.value(x, scope));
    const { type, run } = f.make(list.map((x) => x.type), at);
    const { surroundings } = this.world;
    if (name === 'RAND' && !list.length) {
      // It gives one number per statement, the same for each row.
      let last: { epoch: number; v: V } | undefined;
      return { type, run: () => (last?.epoch === this.world.epoch ? last : (last = { epoch: this.world.epoch, v: run([], surroundings) })).v };
    }
    return {
      type,
      run: placed(at, (env) => {
        const values = list.map((x) => x.run(env));
        return !f.takesNull && values.includes(null) ? null : run(values, surroundings);
      }),
    };
  }

  /** What an aggregate calculates from the rows of a group. */
  private reducer(e: Expr & { k: 'call' }, name: string, scope: Scope | undefined): { type: SqlType; compute(rows: Env[]): V; running?: { make(): Counter; arg?: Bound } } {
    const { args, at } = e;
    if (e.star) {
      if (name !== 'COUNT' && name !== 'COUNT_BIG') throw new SqlError(102, `Incorrect syntax near '*'. Only COUNT(*) can count rows.`, at, 15);
      const isBig = name === 'COUNT_BIG';
      return { type: isBig ? BIGINT : INT, compute: (rows) => (isBig ? BigInt(rows.length) : rows.length), running: { make: counter(name, INT, at).make } };
    }
    const wanted = name === 'STRING_AGG' ? 2 : 1;
    if (args.length !== wanted) throw new SqlError(174, `The ${name.toLowerCase()} function requires ${wanted} argument(s).`, at, 15);
    const arg = this.value(args[0], scope);
    if (name === 'STRING_AGG') {
      const separator = this.value(args[1], scope);
      const by = (e.within ?? []).map((o): Sort => ({ b: this.value(o.e, scope), desc: o.desc }));
      return {
        type: { k: arg.type.k === 'nvarchar' || arg.type.k === 'nchar' || !isText(arg.type) ? 'nvarchar' : 'varchar', n: isText(arg.type) && arg.type.n === MAX ? MAX : isText(arg.type) && arg.type.k.startsWith('n') ? 4000 : 8000 },
        compute: (rows) => {
          const list = by.length ? sorted(rows, (env) => by.map((o) => o.b.run(env)), by) : rows;
          const texts = list.map((env) => arg.run(env)).filter((v) => v !== null).map((v) => textOf(v, arg.type));
          return texts.length ? texts.join(textOf(separator.run(list[0]) ?? '', separator.type)) : null;
        },
      };
    }
    const { type, make } = counter(name, arg.type, at);
    return {
      type,
      running: e.distinct ? undefined : { make, arg },
      compute: placedRows(at, (rows) => {
        const total = make();
        const seen = new Set<string>();
        for (const env of rows) {
          const v = arg.run(env);
          if (v === null) continue;
          if (e.distinct) {
            const key = keyOf(arg.type, v);
            if (seen.has(key)) continue;
            seen.add(key);
          }
          total.add(v);
        }
        return total.result();
      }),
    };
  }

  private aggregate(e: Expr & { k: 'call' }, name: string, scope?: Scope): Bound {
    const group = scope?.group;
    if (!group) {
      throw new SqlError(147, `An aggregate such as ${name} may not appear in WHERE, ON or inside of another aggregate. Use HAVING for a condition on a group.`, e.at, 15);
    }
    const key = this.key(e, group.base);
    let slot = group.aggs.findIndex((a) => a.key === key);
    if (slot < 0) {
      const { type, compute } = this.reducer(e, name, group.base);
      slot = group.aggs.push({ key, type, compute }) - 1;
    }
    return { type: group.aggs[slot].type, run: (env) => env.aggs![slot] };
  }

  // ---- windows

  private window(e: Expr & { k: 'call' }, name: string, scope?: Scope): Bound {
    const { at } = e;
    if (!scope?.windows) throw new SqlError(4108, 'Windowed functions can only appear in the SELECT or ORDER BY clauses. Put the query into a CTE and filter outside of it.', at, 15);
    const { windows } = scope;
    // A window inside of a window is not allowed.
    scope.windows = undefined;
    try {
      const over = e.over!;
      const partition = over.partition.map((x) => this.value(x, scope));
      const by = over.order.map((o): Sort => ({ b: this.value(o.e, scope), desc: o.desc }));
      const made = this.windowFunction(e, name, scope, by);
      const slot = windows.length;
      windows.push({
        key: '',
        compute: (rows) => {
          const parts = new Map<string, Env[]>();
          for (const env of rows) {
            const key = JSON.stringify(partition.map((p) => keyOf(p.type, p.run(env))));
            const list = parts.get(key);
            if (list) list.push(env);
            else parts.set(key, [env]);
          }
          const compareKeys = order(by);
          for (const list of parts.values()) {
            const keyed = list.map((env) => ({ env, k: by.map((o) => o.b.run(env)) })).sort((a, b) => compareKeys(a.k, b.k));
            const isPeer = (a: number, b: number): boolean => compareKeys(keyed[a].k, keyed[b].k) === 0;
            this.world.work(list.length);
            made.run(keyed.map((x) => x.env), isPeer, (i, v) => ((keyed[i].env.wins ??= [])[slot] = v));
          }
        },
      });
      return { type: made.type, run: (env) => env.wins![slot] };
    } finally {
      scope.windows = windows;
    }
  }

  private windowFunction(e: Expr & { k: 'call' }, name: string, scope: Scope, by: Sort[]): { type: SqlType; run(rows: Env[], isPeer: (a: number, b: number) => boolean, put: (i: number, v: V) => void): void } {
    const { args, at } = e;
    const over = e.over!;
    const needsOrder = (): void => {
      if (!by.length) throw new SqlError(4112, `The function '${name}' must have an OVER clause with ORDER BY.`, at, 15);
    };
    const noFrame = (): void => {
      if (over.frame) throw new SqlError(10752, `The function '${name}' may not have a window frame.`, at, 15);
    };
    switch (name) {
      case 'ROW_NUMBER':
        needsOrder();
        noFrame();
        return { type: BIGINT, run: (rows, _, put) => rows.forEach((__, i) => put(i, BigInt(i + 1))) };
      case 'RANK':
      case 'DENSE_RANK':
      case 'PERCENT_RANK':
      case 'CUME_DIST':
        needsOrder();
        noFrame();
        return {
          type: name.endsWith('RANK') && !name.startsWith('PERCENT') ? BIGINT : FLOAT,
          run: (rows, isPeer, put) => {
            let [first, dense] = [0, 0];
            for (let i = 0; i < rows.length; i++) {
              if (i === 0 || !isPeer(i - 1, i)) {
                first = i;
                dense++;
              }
              if (name === 'RANK') put(i, BigInt(first + 1));
              else if (name === 'DENSE_RANK') put(i, BigInt(dense));
              else if (name === 'PERCENT_RANK') put(i, rows.length === 1 ? 0 : first / (rows.length - 1));
              else {
                let last = i;
                while (last + 1 < rows.length && isPeer(last + 1, i)) last++;
                put(i, (last + 1) / rows.length);
              }
            }
          },
        };
      case 'NTILE': {
        needsOrder();
        const n = this.value(args[0] ?? this.missing(name, at), scope);
        return {
          type: BIGINT,
          run: (rows, _, put) => {
            const count = Number(n.run(rows[0]));
            if (!(count > 0)) throw new SqlError(4116, "The function 'ntile' takes only a positive int or bigint expression as its input.", at);
            const [size, more] = [Math.floor(rows.length / count), rows.length % count];
            const large = more * (size + 1);
            rows.forEach((__, i) => put(i, BigInt(i < large ? Math.floor(i / (size + 1)) + 1 : more + Math.floor((i - large) / size) + 1)));
          },
        };
      }
      case 'LAG':
      case 'LEAD': {
        needsOrder();
        noFrame();
        const v = this.value(args[0] ?? this.missing(name, at), scope);
        const by1 = args[1] && this.value(args[1], scope);
        const other = args[2] && this.value(args[2], scope);
        return {
          type: v.type,
          run: (rows, _, put) => rows.forEach((env, i) => {
            const distance = by1 ? Number(convert(by1.run(env), by1.type, INT)) : 1;
            const target = rows[name === 'LAG' ? i - distance : i + distance];
            put(i, target ? v.run(target) : other ? convert(other.run(env), other.type, v.type) : null);
          }),
        };
      }
      case 'FIRST_VALUE':
      case 'LAST_VALUE': {
        needsOrder();
        const v = this.value(args[0] ?? this.missing(name, at), scope);
        return { type: v.type, run: (rows, isPeer, put) => rows.forEach((_, i) => {
          const [from, to] = frame(over.frame, i, rows.length, isPeer, true);
          put(i, from > to ? null : v.run(rows[name === 'FIRST_VALUE' ? from : to]));
        }) };
      }
    }
    if (!(name in AGGREGATES) || name === 'STRING_AGG') throw new SqlError(156, `The function '${name}' cannot have an OVER clause.`, at, 15);
    if (e.distinct) throw new SqlError(10759, 'Use of DISTINCT is not allowed with the OVER clause.', at, 15);
    if (over.frame && !by.length) throw new SqlError(10756, 'Window frame with ROWS or RANGE must have an ORDER BY clause.', at, 15);
    const { type, compute, running } = this.reducer(e, name, scope);
    return {
      type,
      run: (rows, isPeer, put) => {
        if (!by.length) {
          const v = compute(rows);
          rows.forEach((_, i) => put(i, v));
          return;
        }
        if (running && (over.frame?.from ?? -Infinity) === -Infinity) {
          // The frame only grows, so one total runs along.
          const total = running.make();
          let next = 0;
          for (let i = 0; i < rows.length; i++) {
            const [, to] = frame(over.frame, i, rows.length, isPeer, true);
            for (; next <= to; next++) {
              const v = running.arg ? running.arg.run(rows[next]) : 1;
              if (v !== null) total.add(v);
            }
            put(i, total.result());
          }
          return;
        }
        rows.forEach((_, i) => {
          const [from, to] = frame(over.frame, i, rows.length, isPeer, true);
          this.world.work(Math.max(0, to - from));
          put(i, compute(rows.slice(from, to + 1)));
        });
      },
    };
  }

  private missing(name: string, at: number): never {
    throw new SqlError(174, `The ${name.toLowerCase()} function requires an argument.`, at, 15);
  }

  // ---- FROM

  /** A table with the number of each row behind its columns. */
  tableSource(table: SqlTable, alias: string): Source2 {
    const cols: Col[] = [
      ...table.columns.map((c, column) => ({ name: c.name, type: c.type, table: alias, hidden: c.hidden, base: { table, column } })),
      { name: '', type: BIGINT, table: alias, hidden: true, isId: true, base: { table, column: -1 } },
    ];
    const computed = table.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.computed);
    const own = new Scope(cols);
    const runs = computed.map(({ c, i }) => ({ i, b: this.value(c.computed!, own) }));
    const full = ([id, row]: Entry): V[] => {
      const values = [...row, id];
      for (const { i, b } of runs) values[i] = b.run({ row: values });
      return values;
    };
    return {
      cols: runs.length ? cols.map((c, i) => ((r) => (r ? { ...c, type: r.b.type } : c))(runs.find((r) => r.i === i))) : cols,
      rows: () => {
        const rows = table.rows();
        this.world.work(rows.length);
        return rows.map(full);
      },
      full,
    };
  }

  source(s: Source, up?: Scope): Source2 {
    switch (s.k) {
      case 'table': {
        const name = s.name.at(-1)!;
        const alias = s.alias ?? name;
        const cte = s.name.length === 1 ? this.ctes.findLast((c) => same(c.name, name)) : undefined;
        if (cte) return { cols: cte.cols.map((c) => ({ ...c, table: alias })), rows: () => cte.rows() };
        const table = this.world.table(s.name, s.at);
        if (!('query' in table)) return this.tableSource(table, alias);
        const plan = this.viewPlan(table);
        return { cols: renamed(plan.cols, table.columns, alias, s.at), rows: () => plan.run() };
      }
      case 'variable':
        return this.tableSource(this.world.tableVariable(s.name, s.at), s.alias ?? s.name);
      case 'derived': {
        const plan = this.subquery(s.query, up, false, true);
        return { cols: renamed(plan.cols, s.columns, s.alias, s.at), rows: (env) => plan.run(env) };
      }
      case 'function':
        return this.functionSource(s, up);
      case 'pivot':
        return this.pivot(s, up);
      case 'unpivot': {
        const inner = this.source(s.source, up);
        const scope = new Scope(inner.cols, up);
        const list = s.names.map((n) => ({ n, i: scope.find([n])[0] ?? this.unknown(n, scope, s.at) }));
        const rest = inner.cols.map((c, i) => ({ c, i })).filter(({ c, i }) => !c.isId && !c.hidden && !list.some((x) => x.i === i));
        const type = list.reduce((t, x) => commonType(t, inner.cols[x.i].type, s.at), NULL);
        return {
          cols: [...rest.map(({ c }) => ({ name: c.name, type: c.type, table: s.alias })), { name: s.value, type, table: s.alias }, { name: s.column, type: nvarchar(128), table: s.alias }],
          rows: (env) => inner.rows(env).flatMap((row) => list.filter((x) => row[x.i] !== null).map((x) => [...rest.map(({ i }) => row[i]), convert(row[x.i], inner.cols[x.i].type, type), x.n])),
        };
      }
      case 'join':
        return this.join(s, up);
    }
  }

  private unknown(name: string, scope: Scope, at: number): never {
    throw new SqlError(207, `Invalid column name '${name}'.${near(name, allNames(scope))}`, at);
  }

  private viewPlan({ query }: View): Plan {
    const binder = new Binder(this.world);
    binder.keepIds = this.keepIds;
    return binder.query(query);
  }

  private functionSource(s: Source & { k: 'function' }, up?: Scope): Source2 {
    const name = s.name.toUpperCase();
    const alias = s.alias ?? s.name;
    const args = s.args.map((a) => this.value(a, up));
    if (!(name in TABLE_FUNCTIONS)) {
      const f = this.world.tableFunction(s.name, s.at);
      if (!f) throw new SqlError(208, `Invalid object name '${s.name}'.`, s.at);
      if (args.length !== f.params.length) throw new SqlError(313, `An insufficient number of arguments were supplied for the procedure or function ${s.name}.`, s.at);
      // The parameters are values that change with each call.
      const values = new Map<string, V>();
      const inner: World = Object.create(this.world, {
        variable: { value: (n: string, at: number) => {
          const p = f.params.find((x) => x.name === n);
          if (!p) throw new SqlError(137, `Must declare the scalar variable "${n}".`, at, 15);
          return { type: p.type, get: () => values.get(n) ?? null };
        } },
      }) as World;
      const plan = new Binder(inner).plan(f.query, undefined);
      return {
        cols: renamed(plan.cols, s.columns, alias, s.at),
        rows: (env) => {
          f.params.forEach((p, i) => values.set(p.name, convert(args[i].run(env ?? EMPTY), args[i].type, p.type)));
          return plan.run();
        },
      };
    }
    const table = (cols: Col[], rows: (v: V[]) => V[][]): Source2 => ({
      cols: renamed(cols, s.columns, alias, s.at),
      rows: (env) => rows(args.map((a) => a.run(env ?? EMPTY))),
    });
    if (name === 'STRING_SPLIT') {
      if (args.length < 2 || args.length > 3) throw new SqlError(174, 'The string_split function requires 2 to 3 argument(s).', s.at, 15);
      const hasOrdinal = args.length === 3 && Number(args[2].run(EMPTY)) === 1;
      const cols: Col[] = [{ name: 'value', type: isText(args[0].type) ? args[0].type : varchar(8000) }];
      if (hasOrdinal) cols.push({ name: 'ordinal', type: BIGINT });
      return table(cols, ([text, separator]) => {
        if (text === null) return [];
        if (separator === null || String(separator).length !== 1) throw new SqlError(214, "Procedure expects parameter 'separator' of type 'nchar(1)/nvarchar(1)'.", s.at);
        return textOf(text, args[0].type).split(String(separator)).map((v, i) => (hasOrdinal ? [v, BigInt(i + 1)] : [v]));
      });
    }
    if (args.length < 2 || args.length > 3) throw new SqlError(174, 'The generate_series function requires 2 to 3 argument(s).', s.at, 15);
    const type = args.slice(0, 2).reduce((t, a) => commonType(t, a.type, s.at), NULL);
    if (!isWhole(type)) notYet(`GENERATE_SERIES with ${typeText(type)}`, s.at);
    return table([{ name: 'value', type }], ([a, b, c]) => {
      if (a === null || b === null || c === null) return [];
      const [start, stop] = [BigInt(a as number), BigInt(b as number)];
      const step = c === undefined ? (start <= stop ? 1n : -1n) : BigInt(c as number);
      if (step === 0n) throw new SqlError(4199, "Argument value 0 is invalid for argument 3 of generate_series function.", s.at);
      const rows: V[][] = [];
      for (let n = start; step > 0n ? n <= stop : n >= stop; n += step) {
        if (rows.length >= 1_000_000) notYet('GENERATE_SERIES with more than a million rows', s.at);
        rows.push([type.k === 'bigint' ? n : Number(n)]);
      }
      return rows;
    });
  }

  private pivot(s: Source & { k: 'pivot' }, up?: Scope): Source2 {
    const inner = this.source(s.source, up);
    const scope = new Scope(inner.cols, up);
    const name = s.call.name.toUpperCase();
    if (!(name in AGGREGATES)) throw new SqlError(195, `'${s.call.name}' is not a recognized aggregate function.`, s.at);
    scope.used = new Set();
    const { type, compute } = this.reducer(s.call, name, scope);
    const column = this.value(s.column, scope);
    const { used } = scope;
    scope.used = undefined;
    const rest = inner.cols.map((c, i) => ({ c, i })).filter(({ c, i }) => !c.isId && !c.hidden && !used.has(i));
    return {
      cols: [...rest.map(({ c }) => ({ name: c.name, type: c.type, table: s.alias })), ...s.values.map((v) => ({ name: v, type, table: s.alias }))],
      rows: (env) => {
        const groups = new Map<string, V[][]>();
        for (const row of inner.rows(env)) {
          const key = JSON.stringify(rest.map(({ c, i }) => keyOf(c.type, row[i])));
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        const wanted = s.values.map((v) => keyOf(column.type, convert(v, nvarchar(v.length), column.type)));
        return [...groups.values()].map((rows) => {
          const envs = rows.map((row): Env => ({ row, up: env }));
          const keys = envs.map((x) => keyOf(column.type, column.run(x)));
          return [...rest.map(({ i }) => rows[0][i]), ...wanted.map((w) => compute(envs.filter((_, i) => keys[i] === w)))];
        });
      },
    };
  }

  private join(s: Source & { k: 'join' }, up?: Scope): Source2 {
    if (s.kind === 'inner' || s.kind === 'cross') return this.innerJoins(s, undefined, up);
    const left = this.source(s.left, up);
    if (s.kind === 'cross apply' || s.kind === 'outer apply') {
      const scope = new Scope(left.cols, up);
      const right = this.source(s.right, scope);
      const cols = distinctTables(left.cols, right.cols, s.at);
      return {
        cols,
        rows: (env) => left.rows(env).flatMap((row) => {
          const more = right.rows({ row, up: env });
          this.world.work(more.length + 1);
          return more.length ? more.map((r) => [...row, ...r]) : s.kind === 'outer apply' ? [[...row, ...right.cols.map(() => null)]] : [];
        }),
      };
    }
    const right = this.source(s.right, up);
    const cols = distinctTables(left.cols, right.cols, s.at);
    const scope = new Scope(cols, up);
    const parts = this.conditions(s.on ? [s.on] : [], scope, left.cols.length);
    return {
      cols,
      rows: (env) => {
        const [a, b] = [left.rows(env), right.rows(env)];
        const met = new Set<V[]>();
        const result: V[][] = [];
        const pairs = this.matcher(b, left.cols.length, parts, env);
        for (const row of a) {
          let found = false;
          for (const [full, other] of pairs(row)) {
            found = true;
            met.add(other);
            result.push(full);
          }
          if (!found && s.kind !== 'right') result.push([...row, ...right.cols.map(() => null)]);
        }
        if (s.kind !== 'left') for (const row of b) if (!met.has(row)) result.push([...left.cols.map(() => null), ...row]);
        return result;
      },
    };
  }

  /** Splits conditions at AND, and finds those of the form left = right that a lookup can answer. */
  private conditions(list: Expr[], scope: Scope, border: number): Conditions {
    const equal: Conditions['equal'] = [];
    const tests: Test[] = [];
    for (const e of list.flatMap(splitAnd)) {
      if (e.k === 'compare' && e.op === '=') {
        const [a, b] = [this.used(e.a, scope), this.used(e.b, scope)];
        const isLeft = (u: Set<number>): boolean => u.size > 0 && [...u].every((i) => i < border);
        const isRight = (u: Set<number>): boolean => u.size > 0 && [...u].every((i) => i >= border);
        const type = commonType(a.b.type, b.b.type, e.at);
        if (isLeft(a.used) && isRight(b.used)) {
          equal.push({ type, left: into(a.b, type), right: into(b.b, type) });
          continue;
        }
        if (isRight(a.used) && isLeft(b.used)) {
          equal.push({ type, left: into(b.b, type), right: into(a.b, type) });
          continue;
        }
      }
      tests.push(this.test(e, scope));
    }
    return { equal, tests };
  }

  private used(e: Expr, scope: Scope): { b: Bound; used: Set<number> } {
    const before = scope.used;
    const used = (scope.used = new Set<number>());
    const b = this.value(e, scope);
    scope.used = before;
    before && used.forEach((i) => before.add(i));
    return { b, used };
  }

  /** Gives the rows of the right side that belong to a row of the left side. */
  private matcher(right: V[][], width: number, { equal, tests }: Conditions, up?: Env): (row: V[]) => Iterable<[V[], V[]]> {
    const holds = (row: V[]): boolean => tests.every((t) => t({ row, up }) === true);
    if (!equal.length) {
      return (left) => {
        this.world.work(right.length);
        const found: [V[], V[]][] = [];
        for (const other of right) {
          const row = [...left, ...other];
          if (holds(row)) found.push([row, other]);
        }
        this.world.work(found.length * 4);
        return found;
      };
    }
    const index = new Map<string, V[][]>();
    const padding: V[] = new Array(width).fill(null);
    for (const other of right) {
      const env: Env = { row: [...padding, ...other], up };
      const values = equal.map((c) => c.right(env));
      if (values.includes(null)) continue;
      const key = JSON.stringify(values.map((v, i) => keyOf(equal[i].type, v)));
      const list = index.get(key);
      if (list) list.push(other);
      else index.set(key, [other]);
    }
    return (left) => {
      const env: Env = { row: left, up };
      const values = equal.map((c) => c.left(env));
      if (values.includes(null)) return [];
      const list = index.get(JSON.stringify(values.map((v, i) => keyOf(equal[i].type, v)))) ?? [];
      this.world.work(list.length + 1);
      const found: [V[], V[]][] = [];
      for (const other of list) {
        const row = [...left, ...other];
        if (holds(row)) found.push([row, other]);
      }
      return found;
    };
  }

  /** All inner joins of a FROM together with its WHERE. A condition runs as soon as its columns are there. */
  innerJoins(s: Source, where: Expr | undefined, up?: Scope): Source2 {
    const leaves: Source2[] = [];
    const conditions: Expr[] = [];
    const flatten = (x: Source): void => {
      if (x.k === 'join' && (x.kind === 'inner' || x.kind === 'cross')) {
        flatten(x.left);
        flatten(x.right);
        if (x.on) conditions.push(x.on);
      } else leaves.push(this.source(x, up));
    };
    flatten(s);
    if (where) conditions.push(where);
    let cols: Col[] = [];
    const ends = leaves.map((leaf) => (cols = distinctTables(cols, leaf.cols, s.at)).length);
    const scope = new Scope(cols, up);
    // Each condition belongs to the first step at which all of its columns are there.
    const steps = leaves.map((): Expr[] => []);
    for (const e of conditions.flatMap(splitAnd)) {
      scope.used = new Set();
      this.test(e, scope);
      const most = Math.max(-1, ...scope.used);
      scope.used = undefined;
      steps[Math.max(0, ends.findIndex((end) => most < end))].push(e);
    }
    const parts = leaves.map((_, i) => this.conditions(steps[i], scope, ends[i - 1] ?? 0));
    return {
      cols,
      rows: (env) => {
        let rows = leaves[0].rows(env).filter((row) => parts[0].tests.every((t) => t({ row, up: env }) === true));
        for (let i = 1; i < leaves.length; i++) {
          const pairs = this.matcher(leaves[i].rows(env), ends[i - 1], parts[i], env);
          const next: V[][] = [];
          for (const row of rows) for (const [full] of pairs(row)) next.push(full);
          rows = next;
        }
        return rows;
      },
    };
  }

  // ---- queries

  /** A query inside of another one. When it uses nothing from outside, it runs once per statement. */
  subquery(q: Query, up?: Scope, isTest = false, isSource = false): Plan {
    if (this.keepIds && !isSource) return new Binder(this.world, this.ctes).subquery(q, up, isTest);
    if (q.order && !q.offset && !isTopSelect(q.body)) {
      throw new SqlError(1033, 'The ORDER BY clause is invalid in views, inline functions, derived tables, subqueries, and common table expressions, unless TOP, OFFSET or FOR XML is also specified.', q.order[0].at, 15);
    }
    const before = up?.allHits ?? 0;
    const plan = this.plan(q, up, isTest);
    if ((up?.allHits ?? 0) !== before) return plan;
    let known: { epoch: number; rows: V[][] } | undefined;
    // A recursive query changes what its own name means in each round.
    const isStable = !this.ctes.length;
    return {
      cols: plan.cols,
      run: (env) => {
        if (known?.epoch !== this.world.epoch || !isStable) known = { epoch: this.world.epoch, rows: plan.run(env) };
        return known.rows;
      },
    };
  }

  query(q: Query): Plan {
    return this.plan(q, undefined);
  }

  plan(q: Query, up?: Scope, isTest = false): Plan {
    if (q.maxRecursion !== undefined) this.maxRecursion = q.maxRecursion;
    const binder = q.ctes ? this.withCtes(q.ctes) : this;
    return binder.body(q.body, up, q, isTest);
  }

  withCtes(list: Cte[]): Binder {
    const ctes = [...this.ctes];
    const binder = new Binder(this.world, ctes);
    binder.maxRecursion = this.maxRecursion;
    binder.keepIds = this.keepIds;
    for (const cte of list) ctes.push(binder.cte(cte, ctes));
    return binder;
  }

  private cte(cte: Cte, before: CteDef[]): CteDef {
    const { body } = cte.query;
    const isRecursive = body.k === 'set' && uses(body.b, cte.name);
    const own = new Binder(this.world, [...before]);
    own.keepIds = this.keepIds && body.k === 'select';
    if (!isRecursive) {
      if (cte.query.order && !cte.query.offset && !isTopSelect(body)) own.subquery(cte.query);
      const plan = own.plan(cte.query);
      let known: { epoch: number; rows: V[][] } | undefined;
      return {
        name: cte.name, cols: renamed(plan.cols, cte.columns, cte.name, cte.at),
        rows: () => (known?.epoch === this.world.epoch ? known : (known = { epoch: this.world.epoch, rows: plan.run() })).rows,
      };
    }
    if (body.op !== 'union all') throw new SqlError(252, `Recursive common table expression '${cte.name}' does not contain a top-level UNION ALL operator.`, cte.at);
    const anchor = own.body(body.a, undefined, { body: body.a, at: cte.at });
    const cols = renamed(anchor.cols, cte.columns, cte.name, cte.at);
    let current: V[][] = [];
    const inner = new Binder(this.world, [...before, { name: cte.name, cols, rows: () => current }]);
    const step = inner.body(body.b, undefined, { body: body.b, at: cte.at });
    if (step.cols.length !== cols.length) throw unequal('UNION', cte.at);
    step.cols.forEach((c, i) => {
      if (c.type.k !== 'null' && typeText(c.type) !== typeText(cols[i].type)) {
        throw new SqlError(240, `Types don't match between the anchor and the recursive part in column "${cols[i].name}" of recursive query "${cte.name}": ${typeText(cols[i].type)} and ${typeText(c.type)}. Use CAST to give both the same type.`, cte.at);
      }
    });
    const most = this.maxRecursion;
    let known: { epoch: number; rows: V[][] } | undefined;
    return {
      name: cte.name, cols,
      rows: () => {
        if (known?.epoch === this.world.epoch) return known.rows;
        const all = (current = anchor.run());
        const rows = [...all];
        for (let round = 0; current.length; round++) {
          const next = step.run();
          if (next.length && most > 0 && round >= most) throw new SqlError(530, `The statement terminated. The maximum recursion ${most} has been exhausted before statement completion.`, cte.at);
          this.world.work(next.length + 1);
          for (const row of next) rows.push(row);
          current = next;
        }
        known = { epoch: this.world.epoch, rows };
        return rows;
      },
    };
  }

  private body(body: Body, up: Scope | undefined, q: Query, isTest = false): Plan {
    if (body.k === 'select') return this.select(body, up, q, isTest);
    let plan: Plan;
    if (body.k === 'nested') plan = this.plan(body.query, up);
    else if (body.k === 'values') {
      const rows = body.rows.map((row) => row.map((e) => this.value(e, up)));
      const types = rows[0].map((_, i) => rows.reduce((t, row) => commonType(t, row[i].type, body.rows[0][i].at), NULL));
      const runs = rows.map((row) => row.map((v, i) => into(v, types[i])));
      plan = { cols: types.map((type) => ({ name: '', type })), run: (env) => runs.map((row) => row.map((run) => run(env ? { row: env.row, aggs: env.aggs, up: env.up } : EMPTY))) };
    } else plan = this.set(body, up);
    return this.ordered(plan, q, up);
  }

  private set(body: Body & { k: 'set' }, up?: Scope): Plan {
    if (this.keepIds) return new Binder(this.world, this.ctes).set(body, up);
    const [a, b] = [this.body(body.a, up, { body: body.a, at: body.at }), this.body(body.b, up, { body: body.b, at: body.at })];
    if (a.cols.length !== b.cols.length) throw unequal(body.op.split(' ')[0].toUpperCase(), body.at);
    const cols = a.cols.map((c, i): Col => ({ name: c.name, type: commonType(c.type, b.cols[i].type, body.at) }));
    const fit = (rows: V[][], from: Col[]): V[][] => rows.map((row) => row.map((v, i) => convert(v, from[i].type, cols[i].type)));
    const keyed = (rows: V[][]): Map<string, V[]> => {
      const map = new Map<string, V[]>();
      for (const row of rows) {
        const key = JSON.stringify(row.map((v, i) => keyOf(cols[i].type, v)));
        if (!map.has(key)) map.set(key, row);
      }
      return map;
    };
    return {
      cols,
      run: (env) => {
        const [x, y] = [fit(a.run(env), a.cols), fit(b.run(env), b.cols)];
        if (body.op === 'union all') return [...x, ...y];
        if (body.op === 'union') return [...keyed([...x, ...y]).values()];
        const other = keyed(y);
        return [...keyed(x)].filter(([key]) => other.has(key) === (body.op === 'intersect')).map(([, row]) => row);
      },
    };
  }

  /** ORDER BY and OFFSET for a UNION or VALUES, which know only the columns of the result. */
  private ordered(plan: Plan, q: Query, up?: Scope): Plan {
    if (!q.order) return plan;
    const scope = new Scope(plan.cols, up);
    const by = q.order.map((o): Sort => ({ b: this.ordinal(o, plan.cols) ?? this.value(o.e, scope), desc: o.desc }));
    const cut = this.offset(q, up);
    return { cols: plan.cols, run: (env) => cut(sorted(plan.run(env), (row) => by.map((o) => o.b.run({ row, up: env })), by), env) };
  }

  /** ORDER BY 2 means the second column. */
  private ordinal({ e }: OrderItem, cols: Col[]): Bound | undefined {
    if (e.k !== 'literal' || e.digits === undefined) return undefined;
    const i = (e.value as number) - 1;
    if (!cols[i]) throw new SqlError(108, `The ORDER BY position number ${i + 1} is out of range of the number of items in the select list.`, e.at);
    return { type: cols[i].type, run: (env) => env.row[i] };
  }

  private offset(q: Query, up?: Scope): (rows: V[][], env?: Env) => V[][] {
    if (!q.offset) return (rows) => rows;
    const [offset, count] = [this.value(q.offset, up), q.fetch && this.value(q.fetch, up)];
    return (rows, env = EMPTY) => {
      const from = Number(offset.run(env));
      const n = count ? Number(count.run(env)) : Infinity;
      if (from < 0) throw new SqlError(10742, 'The offset specified in a OFFSET clause may not be negative.', q.offset!.at);
      if (n < 1) throw new SqlError(10744, 'The number of rows provided for a FETCH clause must be greater then zero.', q.fetch!.at);
      return rows.slice(from, from + n);
    };
  }

  private select(s: Select, up: Scope | undefined, q: Query, isTest: boolean): Plan {
    const from: Source2 = s.from
      ? this.innerJoins(s.from, s.where, up)
      : { cols: [], rows: s.where ? ((test) => (env) => (test({ row: [], up: env }) === true ? [[]] : []))(this.test(s.where, new Scope([], up))) : () => [[]] };
    const base = new Scope(from.cols, up);
    const isGrouped = Boolean(s.group) || Boolean(s.having) || s.items.some((i) => i.e && hasAggregate(i.e)) || Boolean(q.order?.some((o) => hasAggregate(o.e)));
    const windows: Window[] = [];
    let scope = base;
    let sets: { keys: Bound[]; slots: number[] }[] = [];
    if (isGrouped) {
      const group: Grouping = { base, keys: [], aggs: [] };
      const known = new Map<string, Bound>();
      sets = (s.group ?? [[]]).map((set) => {
        const slots: number[] = [];
        for (const e of set) {
          if (e.k === 'literal') throw new SqlError(164, 'Each GROUP BY expression must contain at least one column that is not an outer reference.', e.at, 15);
          const key = this.key(e, base);
          let slot = group.keys.findIndex((k) => k.key === key);
          if (slot < 0) {
            const b = this.value(e, base);
            known.set(key, b);
            slot = group.keys.push({ key, type: b.type, name: e.k === 'column' ? e.parts.at(-1)! : '' }) - 1;
          }
          if (!slots.includes(slot)) slots.push(slot);
        }
        return { keys: [], slots };
      });
      sets.forEach((set) => (set.keys = group.keys.map((k) => known.get(k.key)!)));
      scope = new Scope([], up);
      scope.group = group;
    }
    const having = s.having && this.test(s.having, scope);
    scope.windows = windows;

    // The list of SELECT
    const items: { col: Col; b: Bound; key: string; alias?: string }[] = [];
    for (const item of s.items) {
      if (item.star) {
        if (!s.from) throw new SqlError(263, 'Must specify table to select from.', item.at, 15);
        const wanted = from.cols.map((c, i) => ({ c, i })).filter(({ c }) => !c.hidden && (item.star!.table === undefined || (c.table !== undefined && same(c.table, item.star!.table))));
        if (!wanted.length && item.star.table) throw new SqlError(107, `The column prefix '${item.star.table}' does not match with a table name or alias name used in the query.`, item.at);
        for (const { c, i } of wanted) {
          this.remark(c);
          const e: Expr = { k: 'column', parts: c.table ? [c.table, c.name] : [c.name], at: item.at };
          items.push({ col: { name: c.name, type: c.type, base: c.base }, b: isGrouped ? this.value(e, scope) : { type: c.type, run: (env) => env.row[i] }, key: `#${i}` });
        }
        continue;
      }
      const e = item.e!;
      const b = this.value(e, scope);
      const origin = e.k === 'column' && !isGrouped ? from.cols[base.find(e.parts)[0]]?.base : undefined;
      items.push({ col: { name: item.alias ?? (e.k === 'column' ? e.parts.at(-1)! : ''), type: b.type, base: origin }, b, key: this.key(e, base), alias: item.alias });
    }
    if (this.keepIds && !isGrouped && !s.distinct) from.cols.forEach((c, i) => c.isId && items.push({ col: { ...c }, b: { type: c.type, run: (env) => env.row[i] }, key: `#${i}` }));
    const cols = items.map((i) => i.col);
    const assigns = s.items.map((i) => i.variable);
    const isAssignment = assigns.some((v) => v !== undefined);
    if (isAssignment && assigns.includes(undefined)) throw new SqlError(141, 'A SELECT statement that assigns a value to a variable must not be combined with data-retrieval operations.', s.at, 15);
    if (isAssignment && s.distinct) notYet('SELECT DISTINCT with a variable', s.at);
    const assign = isAssignment ? items.map((i, n) => this.world.assign(assigns[n]!, i.b.type, s.items[n].at)) : [];

    // ORDER BY knows the names of the result and the columns of the tables.
    const by = (q.order ?? []).map((o): Sort & { slot?: number } => {
      const { e } = o;
      if (e.k === 'literal' && e.digits !== undefined) {
        this.ordinal(o, cols);
        const slot = (e.value as number) - 1;
        return { b: items[slot].b, desc: o.desc, slot };
      }
      if (e.k === 'column' && e.parts.length === 1) {
        const matches = items.map((item, i) => ({ item, i })).filter(({ item }) => item.alias !== undefined && same(item.alias, e.parts[0]));
        if (matches.length > 1) throw new SqlError(209, `Ambiguous column name '${e.parts[0]}'.`, e.at);
        if (matches.length) return { b: matches[0].item.b, desc: o.desc, slot: matches[0].i };
      }
      const slot = items.findIndex((i) => i.key === this.key(e, base));
      if (slot >= 0) return { b: items[slot].b, desc: o.desc, slot };
      if (s.distinct) throw new SqlError(145, 'ORDER BY items must appear in the select list if SELECT DISTINCT is specified.', e.at, 15);
      return { b: this.value(e, scope), desc: o.desc };
    });
    scope.windows = undefined;
    const { top } = s;
    const topCount = s.top && this.value(s.top.count, up);
    if (top?.ties && !by.length) throw new SqlError(1062, 'The TOP N WITH TIES clause is not allowed without a corresponding ORDER BY clause.', s.at, 15);
    if (q.offset && top) throw new SqlError(10741, 'A TOP can not be used in the same query or sub-query as a OFFSET.', s.at, 15);
    const cut = this.offset(q, up);
    const compareRows = order(by);

    return {
      cols,
      run: (env) => {
        const rows = from.rows(env);
        if (isTest && !isGrouped && !s.top && !q.offset) return rows.length ? [[]] : [];
        let envs: Env[] = isGrouped ? this.groups(rows, sets, scope.group!, Boolean(s.group), env) : rows.map((row) => ({ row, up: env }));
        if (having) envs = envs.filter((x) => having(x) === true);
        for (const w of windows) w.compute(envs, () => undefined);
        const values = (x: Env): V[] => items.map((i) => i.b.run(x));
        let list = envs.map((x) => ({ x, out: isAssignment ? [] : values(x), k: [] as V[] }));
        if (s.distinct) {
          const seen = new Set<string>();
          list = list.filter(({ out }) => {
            const key = JSON.stringify(out.map((v, i) => keyOf(cols[i].type, v)));
            return !seen.has(key) && Boolean(seen.add(key));
          });
        }
        if (by.length) {
          for (const l of list) l.k = by.map((o) => (o.slot === undefined || isAssignment ? o.b.run(l.x) : l.out[o.slot]));
          list.sort((a, b) => compareRows(a.k, b.k));
        }
        if (topCount) {
          const v = topCount.run(env ?? EMPTY);
          const n = s.top!.percent ? Math.ceil((list.length * toNumber(v)) / 100) : Number(convert(v, topCount.type, BIGINT));
          if (v === null || n < 0) throw new SqlError(1014, 'A TOP or FETCH clause contains an invalid value.', s.at);
          let end = Math.min(n, list.length);
          if (s.top!.ties && end > 0) while (end < list.length && compareRows(list[end].k, list[n - 1].k) === 0) end++;
          list = list.slice(0, end);
        }
        // Row by row, because SELECT @text += Name sees what the row before has made.
        if (isAssignment) for (const l of list) items.forEach((i, n) => assign[n]((l.out[n] = i.b.run(l.x))));
        return cut(list.map((l) => l.out), env);
      },
    };
  }

  private groups(rows: V[][], sets: { keys: Bound[]; slots: number[] }[], group: Grouping, hasGroupBy: boolean, up?: Env): Env[] {
    const envs = rows.map((row): Env => ({ row, up }));
    return sets.flatMap(({ keys, slots }) => {
      const map = new Map<string, { row: V[]; envs: Env[] }>();
      for (const env of envs) {
        const values = keys.map((k, i) => (slots.includes(i) ? k.run(env) : null));
        const key = JSON.stringify(values.map((v, i) => keyOf(keys[i].type, v)));
        const found = map.get(key);
        if (found) found.envs.push(env);
        else map.set(key, { row: values, envs: [env] });
      }
      // Without GROUP BY, an empty table still gives one row. So does the total of ROLLUP.
      if (!map.size && !hasGroupBy) map.set('', { row: [], envs: [] });
      const left = keys.map((_, i) => !slots.includes(i));
      return [...map.values()].map((g): Env => ({ row: g.row, aggs: group.aggs.map((a) => a.compute(g.envs)), left, up }));
    });
  }

  /** The expressions of an OUTPUT clause and the like, for rows of a known form. */
  items(list: SelectItem[], scope: Scope): { cols: Col[]; run(env: Env): V[] } {
    const items = list.flatMap((item): { col: Col; b: Bound }[] => {
      if (item.star) {
        return scope.cols.flatMap((c, i) => (c.hidden || (item.star!.table && !same(c.table ?? '', item.star!.table)) ? [] : [{ col: { name: c.name, type: c.type }, b: { type: c.type, run: (env: Env) => env.row[i] } }]));
      }
      const b = this.value(item.e!, scope);
      return [{ col: { name: item.alias ?? (item.e!.k === 'column' ? item.e!.parts.at(-1)! : ''), type: b.type }, b }];
    });
    return { cols: items.map((i) => i.col), run: (env) => items.map((i) => i.b.run(env)) };
  }
}

export interface Source2 {
  cols: Col[];
  rows(up?: Env): V[][];
  /** A row of a table with its number and its computed columns. */
  full?(entry: Entry): V[];
}
interface Conditions {
  equal: { type: SqlType; left: Run; right: Run }[];
  tests: Test[];
}

// ---- small parts

function reach(depth: number, run: Run): Run {
  if (depth === 0) return run;
  if (depth === 1) return (env) => run(env.up!);
  return (env) => {
    let e = env;
    for (let i = 0; i < depth; i++) e = e.up!;
    return run(e);
  };
}

export const into = (b: Bound, type: SqlType): Run => (typeText(b.type) === typeText(type) && b.type.k === type.k ? b.run : (env) => convert(b.run(env), b.type, type));

/** An error in here belongs to this place in the code. */
function placed(at: number, run: Run): Run {
  return (env) => {
    try {
      return run(env);
    } catch (e) {
      if (e instanceof SqlError) e.at ??= at;
      throw e;
    }
  };
}
const placedRows = (at: number, run: (rows: Env[]) => V) => (rows: Env[]): V => {
  try {
    return run(rows);
  } catch (e) {
    if (e instanceof SqlError) e.at ??= at;
    throw e;
  }
};

const not = (t: Test): Test => (env) => {
  const v = t(env);
  return v === null ? null : !v;
};

export const splitAnd = (e: Expr): Expr[] => (e.k === 'and' ? [...splitAnd(e.a), ...splitAnd(e.b)] : [e]);

function oneColumn(plan: Plan, at: number): void {
  if (plan.cols.length !== 1) throw new SqlError(116, 'Only one expression can be specified in the select list when the subquery is not introduced with EXISTS.', at);
}

const unequal = (op: string, at: number): SqlError => new SqlError(205, `All queries combined using a ${op}, INTERSECT or EXCEPT operator must have an equal number of expressions in their target lists.`.replace(/(\w+), INTERSECT or EXCEPT/, 'UNION, INTERSECT or EXCEPT'), at);

function renamed(cols: Col[], names: string[] | undefined, table: string, at: number): Col[] {
  const count = cols.filter((c) => !c.isId).length;
  if (names && names.length !== count) throw new SqlError(8158, `'${table}' has ${names.length < count ? 'more' : 'fewer'} columns than were specified in the column list.`, at);
  return cols.map((c, i) => {
    if (c.isId) return { ...c, table };
    const name = names?.[i] ?? c.name;
    if (!name) throw new SqlError(8155, `No column name was specified for column ${i + 1} of '${table}'. Give it one with AS.`, at);
    return { name, type: c.type.k === 'null' ? INT : c.type, table, base: c.base };
  });
}

function distinctTables(a: Col[], b: Col[], at: number): Col[] {
  const names = new Set(a.map((c) => c.table?.toLowerCase()));
  const twice = b.find((c) => c.table !== undefined && names.has(c.table.toLowerCase()));
  if (twice) throw new SqlError(1013, `The objects "${twice.table}" and "${twice.table}" in the FROM clause have the same exposed names. Use correlation names to distinguish them.`, at);
  return [...a, ...b];
}

const isTopSelect = (b: Body): boolean => b.k === 'select' && b.top !== undefined;

function allNames(scope: Scope): string[] {
  const cols = scope.group?.base.cols ?? scope.cols;
  return [...cols.filter((c) => c.name).map((c) => c.name), ...(scope.up ? allNames(scope.up) : [])];
}
function hasTable(scope: Scope, table: string): boolean {
  const cols = scope.group?.base.cols ?? scope.cols;
  return cols.some((c) => c.table !== undefined && same(c.table, table)) || (scope.up !== undefined && hasTable(scope.up, table));
}

/** Is there an aggregate that belongs to this query, and not to a window or to an inner query? */
function hasAggregate(e: Expr): boolean {
  if (e.k === 'call') {
    if (!e.over && !e.schema && e.name.toUpperCase() in AGGREGATES) return true;
    return [...e.args, ...(e.over ? [...e.over.partition, ...e.over.order.map((o) => o.e)] : [])].some(hasAggregate);
  }
  return Object.entries(e).some(([name, v]) => name !== 'query' && name !== 'type' && name !== 'value' && childrenOf(v).some(hasAggregate));
}
function childrenOf(v: unknown): Expr[] {
  if (Array.isArray(v)) return v.flatMap(childrenOf);
  if (!v || typeof v !== 'object') return [];
  if ('k' in v && 'at' in v) return [v as Expr];
  return Object.values(v).flatMap(childrenOf);
}

/** Does a part of a query read from this name? */
function uses(node: unknown, name: string): boolean {
  if (Array.isArray(node)) return node.some((n) => uses(n, name));
  if (!node || typeof node !== 'object') return false;
  if ('k' in node && node.k === 'table' && 'name' in node && Array.isArray(node.name)) return node.name.length === 1 && same(node.name[0] as string, name);
  return Object.values(node).some((n) => uses(n, name));
}

/** The first and the last row of the frame of a row. */
function frame(f: { unit: 'rows' | 'range'; from: number; to: number } | undefined, i: number, count: number, isPeer: (a: number, b: number) => boolean, hasOrder: boolean): [number, number] {
  const { unit, from, to } = f ?? { unit: 'range', from: -Infinity, to: hasOrder ? 0 : Infinity };
  let first = Math.max(0, from === -Infinity ? 0 : i + from);
  let last = Math.min(count - 1, to === Infinity ? count - 1 : i + to);
  if (unit === 'range') {
    // The current row stands for all rows with the same place in the order.
    if (from === 0) while (first > 0 && isPeer(first - 1, i)) first--;
    if (to === 0) while (last < count - 1 && isPeer(last + 1, i)) last++;
  }
  return [first, last];
}
