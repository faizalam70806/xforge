// The parts of a T-SQL script.

import type { SqlType, V } from './values.ts';

interface Node {
  /** Where it starts in the text. */
  at: number;
}

export type Expr = Node &
  (
    | { k: 'literal'; type: SqlType; value: V; /** The digits of a whole number. */ digits?: number }
    | { k: 'column'; parts: string[] }
    | { k: 'variable'; name: string }
    | { k: 'system'; name: string }
    | { k: 'binary'; op: '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^'; a: Expr; b: Expr }
    | { k: 'compare'; op: Comparison; a: Expr; b: Expr }
    | { k: 'and' | 'or'; a: Expr; b: Expr }
    | { k: 'not' | 'minus' | 'invert'; a: Expr }
    | { k: 'isNull'; a: Expr; not: boolean }
    | { k: 'distinct'; a: Expr; b: Expr; not: boolean }
    | { k: 'between'; a: Expr; low: Expr; high: Expr; not: boolean }
    | { k: 'like'; a: Expr; pattern: Expr; escape?: Expr; not: boolean }
    | { k: 'in'; a: Expr; list?: Expr[]; query?: Query; not: boolean }
    | { k: 'exists'; query: Query }
    | { k: 'quantified'; op: Comparison; a: Expr; all: boolean; query: Query }
    | { k: 'case'; subject?: Expr; whens: { test: Expr; then: Expr }[]; other?: Expr }
    | { k: 'cast'; a: Expr; type: SqlType; style?: Expr; /** TRY_CAST gives NULL instead of an error. */ isTry: boolean }
    | { k: 'call'; name: string; schema?: string; args: Expr[]; distinct?: boolean; star?: boolean; within?: OrderItem[]; over?: Over }
    | { k: 'query'; query: Query }
    | { k: 'collate'; a: Expr; name: string }
  );

export type Comparison = '=' | '<>' | '<' | '<=' | '>' | '>=';

export interface OrderItem extends Node {
  e: Expr;
  desc: boolean;
}

export interface Over {
  partition: Expr[];
  order: OrderItem[];
  frame?: { unit: 'rows' | 'range'; from: number; to: number };
}

export interface SelectItem extends Node {
  /** SELECT t.* or SELECT * */
  star?: { table?: string };
  e?: Expr;
  alias?: string;
  /** SELECT @x = ... */
  variable?: string;
}

export type JoinKind = 'inner' | 'left' | 'right' | 'full' | 'cross' | 'cross apply' | 'outer apply';

export type Source = Node &
  (
    | { k: 'table'; name: string[]; alias?: string }
    | { k: 'variable'; name: string; alias?: string }
    | { k: 'derived'; query: Query; alias: string; columns?: string[] }
    | { k: 'function'; name: string; args: Expr[]; alias?: string; columns?: string[] }
    | { k: 'join'; kind: JoinKind; left: Source; right: Source; on?: Expr }
    | { k: 'pivot'; source: Source; call: Expr & { k: 'call' }; column: Expr; values: string[]; alias: string }
    | { k: 'unpivot'; source: Source; value: string; column: string; names: string[]; alias: string }
  );

export interface Select extends Node {
  k: 'select';
  distinct: boolean;
  top?: { count: Expr; percent: boolean; ties: boolean };
  items: SelectItem[];
  into?: string[];
  from?: Source;
  where?: Expr;
  /** Without GROUP BY there is none. ROLLUP and GROUPING SETS give more than one set. */
  group?: Expr[][];
  having?: Expr;
}

export type Body = Select | (Node & { k: 'values'; rows: Expr[][] }) | (Node & { k: 'set'; op: 'union' | 'union all' | 'except' | 'intersect'; a: Body; b: Body }) | (Node & { k: 'nested'; query: Query });

export interface Cte extends Node {
  name: string;
  columns?: string[];
  query: Query;
}

export interface Query extends Node {
  ctes?: Cte[];
  body: Body;
  order?: OrderItem[];
  offset?: Expr;
  fetch?: Expr;
  maxRecursion?: number;
}

export interface ColumnDef extends Node {
  name: string;
  type?: SqlType;
  nullable?: boolean;
  identity?: { seed: bigint; step: bigint };
  default?: Expr;
  defaultText?: string;
  computed?: Expr;
  computedText?: string;
}

export type Constraint = Node & { name?: string } & (
  | { k: 'primary' | 'unique'; columns: string[] }
  | { k: 'check'; test: Expr; text: string }
  | { k: 'foreign'; columns: string[]; table: string[]; others: string[]; onDelete: 'no action' | 'cascade' | 'set null' }
);

export interface TableBody {
  columns: ColumnDef[];
  constraints: Constraint[];
}

export interface Param extends Node {
  name: string;
  type: SqlType;
  default?: Expr;
  output: boolean;
}

export interface Argument extends Node {
  name?: string;
  e: Expr;
  output: boolean;
}

export interface Assignment extends Node {
  column?: string[];
  variable?: string;
  e: Expr;
}

export type OutputClause = { items: SelectItem[]; into?: { target: string[]; columns?: string[] } };

export type MergeAction =
  | { k: 'update'; set: Assignment[] }
  | { k: 'delete' }
  | { k: 'insert'; columns?: string[]; values: Expr[] };

export type Statement = Node & { end: number } & (
  | { k: 'select'; query: Query }
  | { k: 'insert'; target: string[]; columns?: string[]; ctes?: Cte[]; query?: Query; call?: Statement & { k: 'execute' }; output?: OutputClause }
  | { k: 'update'; target: string[]; top?: Expr; ctes?: Cte[]; set: Assignment[]; from?: Source; where?: Expr; output?: OutputClause }
  | { k: 'delete'; target: string[]; top?: Expr; ctes?: Cte[]; from?: Source; where?: Expr; output?: OutputClause }
  | { k: 'merge'; target: string[]; alias?: string; ctes?: Cte[]; source: Source; on: Expr; clauses: { when: 'matched' | 'target' | 'source'; and?: Expr; action: MergeAction }[]; output?: OutputClause }
  | { k: 'truncate'; target: string[] }
  | { k: 'createTable'; name: string[]; body: TableBody }
  | { k: 'alterTable'; name: string[]; add?: TableBody; drop?: { column?: string; constraint?: string }; alter?: ColumnDef }
  | { k: 'createIndex'; name: string; table: string[]; columns: string[]; unique: boolean }
  | { k: 'drop'; what: 'table' | 'view' | 'procedure' | 'function' | 'index'; names: string[][]; ifExists: boolean }
  | { k: 'createView'; name: string[]; columns?: string[]; query: Query; text: string; or: boolean }
  | { k: 'createProcedure'; name: string[]; params: Param[]; body: Statement[]; text: string; or: boolean }
  | { k: 'createFunction'; name: string[]; params: Param[]; returns: SqlType | 'table'; body: Statement[]; query?: Query; text: string; or: boolean }
  | { k: 'declare'; items: { name: string; type?: SqlType; table?: TableBody; init?: Expr; at: number }[] }
  | { k: 'set'; name: string; e: Expr }
  | { k: 'option'; name: string; on: boolean }
  | { k: 'identityInsert'; table: string[]; on: boolean }
  | { k: 'if'; test: Expr; then: Statement; other?: Statement }
  | { k: 'while'; test: Expr; body: Statement }
  | { k: 'block'; body: Statement[] }
  | { k: 'try'; body: Statement[]; handler: Statement[] }
  | { k: 'break' | 'continue' }
  | { k: 'return'; e?: Expr }
  | { k: 'print'; e: Expr }
  | { k: 'throw'; number?: Expr; message?: Expr; state?: Expr }
  | { k: 'raiserror'; message: Expr; severity: Expr; state: Expr; args: Expr[] }
  | { k: 'execute'; name?: string[]; text?: Expr; args: Argument[]; result?: string }
  | { k: 'begin' | 'commit' | 'rollback' | 'save'; name?: string }
  | { k: 'cursor'; name: string; query: Query; /** Can FETCH go back? */ scroll: boolean }
  | { k: 'open' | 'close' | 'deallocate'; name: string }
  | { k: 'fetch'; name: string; where: 'next' | 'prior' | 'first' | 'last'; into: string[] }
  | { k: 'use'; name: string }
);

/** What stands between two GO lines. */
export interface Batch extends Node {
  statements: Statement[];
  /** GO 5 runs it five times. */
  times: number;
}
