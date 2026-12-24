// Turns the text of a script into batches of statements. T-SQL does not need a semicolon between two statements, so each part
// ends at the first word that cannot belong to it.

import type {
  Argument, Assignment, Batch, Body, ColumnDef, Comparison, Constraint, Cte, Expr, JoinKind, MergeAction, OrderItem, OutputClause, Over, Param, Query, Select, SelectItem, Source, Statement, TableBody,
} from './ast.ts';
import { readSql, type Token } from './lexer.ts';
import { INT, MAX, notYet, NULL, nvarchar, SqlError, varchar, type SqlType } from './values.ts';

/** Nobody can use these as a name without brackets. */
export const RESERVED = new Set(`
ADD ALL ALTER AND ANY AS ASC AUTHORIZATION BACKUP BEGIN BETWEEN BREAK BROWSE BULK BY CASCADE CASE CHECK CHECKPOINT CLOSE CLUSTERED COALESCE COLLATE COLUMN COMMIT COMPUTE
CONSTRAINT CONTAINS CONTAINSTABLE CONTINUE CONVERT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER CURSOR DATABASE DBCC DEALLOCATE DECLARE
DEFAULT DELETE DENY DESC DISK DISTINCT DISTRIBUTED DOUBLE DROP DUMP ELSE END ERRLVL ESCAPE EXCEPT EXEC EXECUTE EXISTS EXIT EXTERNAL FETCH FILE FILLFACTOR FOR FOREIGN FREETEXT
FREETEXTTABLE FROM FULL FUNCTION GOTO GRANT GROUP HAVING HOLDLOCK IDENTITY IDENTITY_INSERT IDENTITYCOL IF IN INDEX INNER INSERT INTERSECT INTO IS JOIN KEY KILL LEFT LIKE
LINENO LOAD MERGE NATIONAL NOCHECK NONCLUSTERED NOT NULL NULLIF OF OFF OFFSETS ON OPEN OPENDATASOURCE OPENQUERY OPENROWSET OPENXML OPTION OR ORDER OUTER OVER PERCENT PIVOT
PLAN PRECISION PRIMARY PRINT PROC PROCEDURE PUBLIC RAISERROR READ READTEXT RECONFIGURE REFERENCES REPLICATION RESTORE RESTRICT RETURN REVERT REVOKE RIGHT ROLLBACK ROWCOUNT
ROWGUIDCOL RULE SAVE SCHEMA SECURITYAUDIT SELECT SESSION_USER SET SETUSER SHUTDOWN SOME STATISTICS SYSTEM_USER TABLE TABLESAMPLE TEXTSIZE THEN TO TOP TRAN TRANSACTION TRIGGER
TRUNCATE TRY_CONVERT TSEQUAL UNION UNIQUE UNPIVOT UPDATE UPDATETEXT USE USER VALUES VARYING VIEW WAITFOR WHEN WHERE WHILE WITH WITHIN WRITETEXT
`.trim().split(/\s+/));

/** These start a statement, though they are allowed as a name. */
const STARTERS = new Set(['THROW', 'GO']);
const DATE_PARTS = new Set(['DATEADD', 'DATEDIFF', 'DATEDIFF_BIG', 'DATEPART', 'DATENAME', 'DATETRUNC', 'DATE_BUCKET']);

export function parseSql(text: string): Batch[] {
  const batches: Batch[] = [];
  // GO is no statement: it stands alone in its line and tells the tool to send what stands above it.
  let start = 0;
  const go = /^[ \t]*GO(?:[ \t]+(\d+))?[ \t]*(?:--.*)?\r?$/gim;
  const hidden = hiddenParts(text);
  const add = (end: number, times: number): void => {
    const part = text.slice(start, end);
    batches.push({ at: start, statements: new Parser(part, start).script(), times });
  };
  for (let match = go.exec(text); match; match = go.exec(text)) {
    if (hidden.some(([a, b]) => match.index > a && match.index < b)) continue;
    add(match.index, Number(match[1] ?? 1));
    start = go.lastIndex;
  }
  add(text.length, 1);
  return batches.filter((b) => b.statements.length);
}

/** Where comments and texts that go over several lines are. A GO inside of them means nothing. */
function hiddenParts(text: string): [number, number][] {
  return [...text.matchAll(/--[^\n]*|\/\*[^]*?\*\/|'(?:[^']|'')*'/g)].map((m) => [m.index, m.index + m[0].length]);
}

/** One expression, such as the default of a column that was stored as text. */
export function parseExpr(text: string): Expr {
  return new Parser(text, 0).only((p) => p.expr());
}
export function parseQuery(text: string): Query {
  return new Parser(text, 0).only((p) => p.query());
}

const COMPOUND = ['+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='];

class Parser {
  private readonly text: string;
  private readonly base: number;
  private readonly tokens: Token[];
  private i = 0;

  constructor(text: string, base: number) {
    this.text = text;
    this.base = base;
    try {
      this.tokens = readSql(text);
    } catch (e) {
      if (e instanceof SqlError && e.at !== undefined) e.at += base;
      throw e;
    }
  }

  only<T>(read: (p: Parser) => T): T {
    const result = read(this);
    if (this.now.k !== 'end') this.wrong();
    return result;
  }

  // ---- words

  private get now(): Token {
    return this.tokens[this.i];
  }

  private get at(): number {
    return this.now.at + this.base;
  }

  private peek(n = 1): Token {
    return this.tokens[Math.min(this.i + n, this.tokens.length - 1)];
  }

  private is(...words: string[]): boolean {
    return words.every((w, n) => {
      const { k, t } = this.peek(n);
      return k === 'word' && t === w;
    });
  }

  private isSign(sign: string, n = 0): boolean {
    const { k, t } = this.peek(n);
    return k === 'sign' && t === sign;
  }

  private take(...words: string[]): boolean {
    if (!this.is(...words)) return false;
    this.i += words.length;
    return true;
  }

  private takeSign(sign: string): boolean {
    if (!this.isSign(sign)) return false;
    this.i++;
    return true;
  }

  private oneOf(...words: string[]): string | undefined {
    const word = words.find((w) => this.is(w));
    if (word) this.i++;
    return word;
  }

  private need(...words: string[]): void {
    for (const w of words) if (!this.take(w)) this.wrong(w);
  }

  private needSign(sign: string): void {
    if (!this.takeSign(sign)) this.wrong(sign);
  }

  private wrong(expected?: string): never {
    const { k, raw } = this.now;
    const more = expected ? ` Expecting ${expected}.` : '';
    if (k === 'end') {
      const last = this.tokens[Math.max(0, this.i - 1)];
      throw new SqlError(102, `Incorrect syntax near '${last.raw || 'the end'}'. The statement is not complete.${more}`, last.at + this.base, 15);
    }
    const isKeyword = k === 'word' && RESERVED.has(this.now.t);
    throw new SqlError(isKeyword ? 156 : 102, `Incorrect syntax near ${isKeyword ? 'the keyword ' : ''}'${raw.length > 40 ? `${raw.slice(0, 40)}...` : raw}'.${more}`, this.at, 15);
  }

  private get isName(): boolean {
    const { k, t } = this.now;
    return k === 'name' || (k === 'word' && !RESERVED.has(t));
  }

  private name(): string {
    if (!this.isName) this.wrong('a name');
    const { k, t, raw } = this.now;
    this.i++;
    return k === 'name' ? t : raw;
  }

  /** dbo.Table or AxDB..Table */
  private longName(): string[] {
    const parts = [this.name()];
    while (this.isSign('.')) {
      this.i++;
      while (this.takeSign('.')) parts.push('');
      parts.push(this.name());
    }
    return parts;
  }

  private names(): string[] {
    this.needSign('(');
    const list = [this.name()];
    this.sortWord();
    while (this.takeSign(',')) {
      list.push(this.name());
      this.sortWord();
    }
    this.needSign(')');
    return list;
  }

  private sortWord(): void {
    if (!this.take('ASC')) this.take('DESC');
  }

  private list<T>(read: () => T): T[] {
    const list = [read()];
    while (this.takeSign(',')) list.push(read());
    return list;
  }

  private variable(): string {
    if (this.now.k !== 'variable' || this.now.t.startsWith('@@')) this.wrong('a variable such as @count');
    return this.tokens[this.i++].t;
  }

  private whole(): bigint {
    const isMinus = this.takeSign('-');
    const { k, t } = this.now;
    if (k !== 'number' || !/^\d+$/.test(t)) this.wrong('a whole number');
    this.i++;
    return isMinus ? -BigInt(t) : BigInt(t);
  }

  // ---- types

  private type(): SqlType {
    const { at } = this;
    const name = this.longName().at(-1)!.toLowerCase();
    const sizes: (number | 'max')[] = [];
    if (this.takeSign('(')) {
      do sizes.push(this.take('MAX') ? 'max' : Number(this.whole()));
      while (this.takeSign(','));
      this.needSign(')');
    }
    const [size] = sizes;
    const digits = size === 'max' ? 7 : (size ?? 7);
    switch (name) {
      case 'int':
      case 'integer':
        return INT;
      case 'bit':
      case 'tinyint':
      case 'smallint':
      case 'bigint':
      case 'money':
      case 'real':
      case 'uniqueidentifier':
      case 'date':
      case 'smalldatetime':
      case 'datetime':
        return { k: name };
      case 'smallmoney':
        return { k: 'money' };
      case 'float':
        return typeof size === 'number' && size <= 24 ? { k: 'real' } : { k: 'float' };
      case 'double':
        this.take('PRECISION');
        return { k: 'float' };
      case 'decimal':
      case 'numeric':
      case 'dec': {
        const p = typeof size === 'number' ? size : 18;
        const s = typeof sizes[1] === 'number' ? sizes[1] : 0;
        if (p < 1 || p > 38 || s > p) throw new SqlError(2750, `Column or parameter: Specified column precision ${p} is greater than the maximum precision of 38, or its scale is larger than its precision.`, at);
        return { k: 'decimal', p, s };
      }
      case 'time':
      case 'datetime2':
        return { k: name, p: digits };
      case 'char':
      case 'character':
      case 'nchar':
        return { k: name === 'nchar' ? 'nchar' : 'char', n: size === 'max' ? MAX : (size ?? 1) };
      case 'varchar':
      case 'nvarchar':
        return { k: name, n: size === 'max' ? MAX : (size ?? 1) };
      case 'sysname':
        return nvarchar(128);
      case 'text':
        return varchar(MAX);
      case 'ntext':
        return nvarchar(MAX);
      default:
        if (['binary', 'varbinary', 'image', 'xml', 'sql_variant', 'datetimeoffset', 'geography', 'geometry', 'hierarchyid', 'rowversion', 'timestamp', 'json'].includes(name)) notYet(`the type ${name}`, at);
        throw new SqlError(2715, `Cannot find data type ${name}.`, at);
    }
  }

  /** varchar without a length has 30 characters in CAST and CONVERT, and 1 everywhere else. */
  private castType(): SqlType {
    const start = this.i;
    const type = this.type();
    const isPlain = !this.tokens.slice(start, this.i).some((t) => t.t === '(');
    return isPlain && 'n' in type && type.n === 1 ? { k: type.k, n: 30 } : type;
  }

  // ---- expressions

  expr(): Expr {
    let a = this.andExpr();
    while (this.is('OR')) {
      const { at } = this;
      this.i++;
      a = { k: 'or', a, b: this.andExpr(), at };
    }
    return a;
  }

  private andExpr(): Expr {
    let a = this.notExpr();
    while (this.is('AND')) {
      const { at } = this;
      this.i++;
      a = { k: 'and', a, b: this.notExpr(), at };
    }
    return a;
  }

  private notExpr(): Expr {
    const { at } = this;
    if (this.take('NOT')) return { k: 'not', a: this.notExpr(), at };
    if (this.is('EXISTS')) {
      this.i++;
      this.needSign('(');
      const query = this.query();
      this.needSign(')');
      return { k: 'exists', query, at };
    }
    return this.predicate();
  }

  private predicate(): Expr {
    let a = this.sum();
    for (;;) {
      const { at } = this;
      const sign = ['=', '<>', '<', '<=', '>', '>='].find((s) => this.isSign(s)) as Comparison | undefined;
      if (sign) {
        this.i++;
        const every = this.oneOf('ALL', 'ANY', 'SOME');
        if (every) {
          this.needSign('(');
          a = { k: 'quantified', op: sign, a, all: every === 'ALL', query: this.query(), at };
          this.needSign(')');
        } else a = { k: 'compare', op: sign, a, b: this.sum(), at };
        continue;
      }
      if (this.take('IS')) {
        const not = this.take('NOT');
        if (this.take('NULL')) a = { k: 'isNull', a, not, at };
        else {
          this.need('DISTINCT', 'FROM');
          a = { k: 'distinct', a, b: this.sum(), not, at };
        }
        continue;
      }
      const not = this.is('NOT') && ['IN', 'LIKE', 'BETWEEN'].includes(this.peek().t);
      if (not) this.i++;
      if (this.take('BETWEEN')) {
        const low = this.sum();
        this.need('AND');
        a = { k: 'between', a, low, high: this.sum(), not, at };
      } else if (this.take('LIKE')) {
        const pattern = this.sum();
        a = { k: 'like', a, pattern, escape: this.take('ESCAPE') ? this.sum() : undefined, not, at };
      } else if (this.take('IN')) {
        this.needSign('(');
        if (this.is('SELECT') || this.is('WITH')) a = { k: 'in', a, query: this.query(), not, at };
        else a = { k: 'in', a, list: this.list(() => this.expr()), not, at };
        this.needSign(')');
      } else return a;
    }
  }

  private sum(): Expr {
    let a = this.product();
    for (;;) {
      const op = (['+', '-', '&', '|', '^'] as const).find((s) => this.isSign(s));
      if (!op) return a;
      const { at } = this;
      this.i++;
      a = { k: 'binary', op, a, b: this.product(), at };
    }
  }

  private product(): Expr {
    let a = this.unary();
    for (;;) {
      const op = (['*', '/', '%'] as const).find((s) => this.isSign(s));
      if (!op) return a;
      const { at } = this;
      this.i++;
      a = { k: 'binary', op, a, b: this.unary(), at };
    }
  }

  private unary(): Expr {
    const { at } = this;
    if (this.takeSign('-')) return { k: 'minus', a: this.unary(), at };
    if (this.takeSign('+')) return this.unary();
    if (this.takeSign('~')) return { k: 'invert', a: this.unary(), at };
    let e = this.primary();
    while (this.is('COLLATE')) {
      this.i++;
      e = { k: 'collate', a: e, name: this.name(), at: e.at };
    }
    return e;
  }

  private primary(): Expr {
    const { at } = this;
    const { k, t, isWide } = this.now;
    if (k === 'number') {
      this.i++;
      return number(t, at);
    }
    if (k === 'text') {
      this.i++;
      return { k: 'literal', type: isWide ? nvarchar(Math.max(1, t.length)) : varchar(Math.max(1, t.length)), value: t, at };
    }
    if (k === 'variable') {
      this.i++;
      return t.startsWith('@@') ? { k: 'system', name: t, at } : { k: 'variable', name: t, at };
    }
    if (this.takeSign('(')) {
      let e: Expr;
      if (this.is('SELECT') || this.is('WITH')) e = { k: 'query', query: this.query(), at };
      else e = this.expr();
      this.needSign(')');
      return e;
    }
    if (k === 'word') {
      switch (t) {
        case 'NULL':
          this.i++;
          return { k: 'literal', type: NULL, value: null, at };
        case 'CASE':
          return this.caseExpr();
        case 'CAST':
        case 'TRY_CAST': {
          if (!this.isSign('(', 1)) break;
          this.i += 2;
          const a = this.expr();
          this.need('AS');
          const type = this.castType();
          this.needSign(')');
          return { k: 'cast', a, type, isTry: t === 'TRY_CAST', at };
        }
        case 'CONVERT':
        case 'TRY_CONVERT': {
          this.i++;
          this.needSign('(');
          const type = this.castType();
          this.needSign(',');
          const a = this.expr();
          const style = this.takeSign(',') ? this.expr() : undefined;
          this.needSign(')');
          return { k: 'cast', a, type, style, isTry: t === 'TRY_CONVERT', at };
        }
        case 'CURRENT_TIMESTAMP':
          this.i++;
          return { k: 'call', name: 'GETDATE', args: [], at };
        case 'CURRENT_USER':
        case 'SESSION_USER':
        case 'SYSTEM_USER':
        case 'USER':
          this.i++;
          return { k: 'call', name: 'USER_NAME', args: [], at };
        // These functions have the name of a reserved word.
        case 'LEFT':
        case 'RIGHT':
        case 'COALESCE':
        case 'NULLIF':
          if (this.isSign('(', 1)) return this.call(at);
      }
    }
    if (this.isName) {
      if (this.isSign('(', 1)) return this.call(at);
      const parts = [this.name()];
      while (this.isSign('.') && (this.peek().k === 'name' || this.peek().k === 'word' || this.isSign('.', 1))) {
        this.i++;
        if (this.isSign('.')) {
          parts.push('');
          continue;
        }
        // Behind a point, a function of the project: dbo.Total(1)
        if (this.isSign('(', 1)) return this.call(at, parts.at(-1));
        const { k: kind, t: word, raw } = this.now;
        parts.push(kind === 'name' ? word : raw);
        this.i++;
      }
      return { k: 'column', parts, at };
    }
    return this.wrong();
  }

  private caseExpr(): Expr {
    const { at } = this;
    this.i++;
    const subject = this.is('WHEN') ? undefined : this.expr();
    const whens: { test: Expr; then: Expr }[] = [];
    while (this.take('WHEN')) {
      const test = this.expr();
      this.need('THEN');
      whens.push({ test, then: this.expr() });
    }
    if (!whens.length) this.wrong('WHEN');
    const other = this.take('ELSE') ? this.expr() : undefined;
    this.need('END');
    return { k: 'case', subject, whens, other, at };
  }

  private call(at: number, schema?: string): Expr {
    const { k, t, raw } = this.now;
    const name = k === 'word' ? t : raw;
    this.i += 2;
    const e: Expr & { k: 'call' } = { k: 'call', name, schema, args: [], at };
    if (this.takeSign('*')) e.star = true;
    else if (!this.isSign(')')) {
      e.distinct = this.take('DISTINCT') || undefined;
      if (!e.distinct) this.take('ALL');
      if (DATE_PARTS.has(name) && this.now.k === 'word') {
        const { t: part } = this.now;
        e.args.push({ k: 'literal', type: varchar(20), value: part.toLowerCase(), at: this.at });
        this.i++;
        if (this.takeSign(',')) e.args.push(...this.list(() => this.expr()));
      } else if (name === 'TRIM') {
        // TRIM('x' FROM 'xxabcxx')
        const first = this.expr();
        e.args.push(first);
        if (this.take('FROM')) e.args.unshift(this.expr());
      } else e.args = this.list(() => this.expr());
    }
    this.needSign(')');
    if (this.take('WITHIN', 'GROUP')) {
      this.needSign('(');
      e.within = this.order();
      this.needSign(')');
    }
    if (this.take('OVER')) e.over = this.over();
    return e;
  }

  private over(): Over {
    this.needSign('(');
    const over: Over = { partition: [], order: [] };
    if (this.take('PARTITION', 'BY')) over.partition = this.list(() => this.expr());
    if (this.is('ORDER')) over.order = this.order();
    const unit = this.oneOf('ROWS', 'RANGE');
    if (unit) {
      const isBetween = this.take('BETWEEN');
      const from = this.bound();
      let to = 0;
      if (isBetween) {
        this.need('AND');
        to = this.bound();
      }
      over.frame = { unit: unit.toLowerCase() as 'rows' | 'range', from, to };
      if (unit === 'RANGE' && [from, to].some((n) => n !== 0 && Number.isFinite(n))) throw new SqlError(4194, 'RANGE is only supported with UNBOUNDED and CURRENT ROW window frame delimiters.', this.at);
    }
    this.needSign(')');
    return over;
  }

  private bound(): number {
    if (this.take('CURRENT', 'ROW')) return 0;
    const n = this.take('UNBOUNDED') ? Infinity : Number(this.whole());
    if (this.take('PRECEDING')) return -n;
    this.need('FOLLOWING');
    return n;
  }

  private order(): OrderItem[] {
    this.need('ORDER', 'BY');
    return this.list(() => {
      const { at } = this;
      const e = this.expr();
      const desc = this.take('DESC');
      if (!desc) this.take('ASC');
      return { e, desc, at };
    });
  }

  // ---- queries

  query(): Query {
    const { at } = this;
    const ctes = this.is('WITH') ? this.ctes() : undefined;
    const query: Query = { ctes, body: this.unions(), at };
    if (this.is('ORDER')) {
      query.order = this.order();
      if (this.take('OFFSET')) {
        query.offset = this.sum();
        if (!this.take('ROWS')) this.need('ROW');
        if (this.take('FETCH')) {
          if (!this.take('NEXT')) this.need('FIRST');
          query.fetch = this.sum();
          if (!this.take('ROWS')) this.need('ROW');
          this.need('ONLY');
        }
      }
    }
    if (this.is('FOR')) notYet(`FOR ${this.peek().raw} behind a SELECT`, this.at);
    if (this.take('OPTION')) {
      this.needSign('(');
      do {
        if (this.take('MAXRECURSION')) query.maxRecursion = Number(this.whole());
        else while (!this.isSign(',') && !this.isSign(')') && this.now.k !== 'end') this.i++;
      } while (this.takeSign(','));
      this.needSign(')');
    }
    return query;
  }

  private ctes(): Cte[] {
    this.need('WITH');
    return this.list(() => {
      const { at } = this;
      const name = this.name();
      const columns = this.isSign('(') ? this.names() : undefined;
      this.need('AS');
      this.needSign('(');
      const query = this.query();
      this.needSign(')');
      return { name, columns, query, at };
    });
  }

  private unions(): Body {
    let a = this.intersections();
    for (;;) {
      const { at } = this;
      const op = this.take('UNION') ? (this.take('ALL') ? 'union all' : 'union') : this.take('EXCEPT') ? 'except' : undefined;
      if (!op) return a;
      a = { k: 'set', op, a, b: this.intersections(), at };
    }
  }

  private intersections(): Body {
    let a = this.body();
    while (this.is('INTERSECT')) {
      const { at } = this;
      this.i++;
      a = { k: 'set', op: 'intersect', a, b: this.body(), at };
    }
    return a;
  }

  private body(): Body {
    const { at } = this;
    if (this.takeSign('(')) {
      const query = this.query();
      this.needSign(')');
      return { k: 'nested', query, at };
    }
    if (this.is('VALUES')) return this.values();
    return this.select();
  }

  private values(): Body {
    const { at } = this;
    this.need('VALUES');
    const rows = this.list(() => {
      this.needSign('(');
      const row = this.list(() => (this.is('DEFAULT') ? this.defaultWord() : this.expr()));
      this.needSign(')');
      return row;
    });
    if (rows.some((r) => r.length !== rows[0].length)) throw new SqlError(10709, 'The number of columns for each row in a table value constructor must be the same.', at);
    return { k: 'values', rows, at };
  }

  /** DEFAULT in VALUES. The statement INSERT puts the default of the column in its place. */
  private defaultWord(): Expr {
    const { at } = this;
    this.i++;
    return { k: 'system', name: 'default', at };
  }

  private select(): Select {
    const { at } = this;
    this.need('SELECT');
    const select: Select = { k: 'select', distinct: this.take('DISTINCT'), items: [], at };
    if (!select.distinct) this.take('ALL');
    if (this.take('TOP')) {
      let count: Expr;
      if (this.takeSign('(')) {
        count = this.expr();
        this.needSign(')');
      } else count = this.primary();
      const percent = this.take('PERCENT');
      select.top = { count, percent, ties: this.take('WITH', 'TIES') };
    }
    select.items = this.list(() => this.item());
    if (this.take('INTO')) select.into = this.longName();
    if (this.take('FROM')) select.from = this.sources();
    if (this.take('WHERE')) select.where = this.expr();
    if (this.take('GROUP', 'BY')) select.group = this.groups();
    if (this.take('HAVING')) select.having = this.expr();
    return select;
  }

  private item(): SelectItem {
    const { at } = this;
    if (this.takeSign('*')) return { star: {}, at };
    if (this.isName && this.isSign('.', 1) && this.isSign('*', 2)) {
      const table = this.name();
      this.i += 2;
      return { star: { table }, at };
    }
    if (this.now.k === 'variable' && this.isSign('=', 1)) {
      const variable = this.variable();
      this.i++;
      return { variable, e: this.expr(), at };
    }
    const op = this.now.k === 'variable' ? COMPOUND.find((s) => this.isSign(s, 1)) : undefined;
    if (op) {
      const variable = this.variable();
      this.i++;
      return { variable, e: { k: 'binary', op: op[0] as '+', a: { k: 'variable', name: variable, at }, b: this.expr(), at }, at };
    }
    // Total = SUM(x)
    if ((this.isName || this.now.k === 'text') && this.isSign('=', 1)) {
      const alias = this.now.k === 'text' ? this.tokens[this.i++].t : this.name();
      this.i++;
      return { alias, e: this.expr(), at };
    }
    const e = this.expr();
    const alias = this.take('AS') ? this.alias() : this.isAlias || this.now.k === 'text' ? this.alias() : undefined;
    return { e, alias, at };
  }

  private get isAlias(): boolean {
    return this.isName && !(this.now.k === 'word' && STARTERS.has(this.now.t));
  }

  private alias(): string {
    return this.now.k === 'text' ? this.tokens[this.i++].t : this.name();
  }

  /** GROUP BY a, b or ROLLUP, CUBE and GROUPING SETS. Each gives a list of sets. */
  private groups(): Expr[][] {
    let sets: Expr[][] = [[]];
    do {
      const { at } = this;
      const kind = this.isSign('(', 1) ? this.oneOf('ROLLUP', 'CUBE') : undefined;
      let more: Expr[][];
      if (kind) {
        this.needSign('(');
        const parts = this.list(() => this.groupPart());
        this.needSign(')');
        if (kind === 'ROLLUP') more = [...parts.keys(), parts.length].reverse().map((n) => parts.slice(0, n).flat());
        else {
          if (parts.length > 10) notYet('CUBE with more than 10 columns', at);
          more = [...Array(2 ** parts.length).keys()].reverse().map((bits) => parts.filter((_, i) => bits & (1 << (parts.length - 1 - i))).flat());
        }
      } else if (this.take('GROUPING', 'SETS')) {
        this.needSign('(');
        more = this.list(() => this.groupPart());
        this.needSign(')');
      } else more = [[this.expr()]];
      sets = sets.flatMap((s) => more.map((m) => [...s, ...m]));
    } while (this.takeSign(','));
    return sets;
  }

  private groupPart(): Expr[] {
    if (!this.isSign('(')) return [this.expr()];
    this.i++;
    if (this.takeSign(')')) return [];
    const list = this.list(() => this.expr());
    this.needSign(')');
    return list;
  }

  private sources(): Source {
    let left = this.joined();
    while (this.isSign(',')) {
      const { at } = this;
      this.i++;
      left = { k: 'join', kind: 'cross', left, right: this.joined(), at };
    }
    return left;
  }

  private joined(): Source {
    let left = this.source();
    for (;;) {
      const { at } = this;
      let kind: JoinKind | undefined;
      if (this.take('CROSS', 'JOIN')) kind = 'cross';
      else if (this.take('CROSS', 'APPLY')) kind = 'cross apply';
      else if (this.take('OUTER', 'APPLY')) kind = 'outer apply';
      else if (this.take('JOIN') || this.take('INNER', 'JOIN')) kind = 'inner';
      else {
        const side = this.oneOf('LEFT', 'RIGHT', 'FULL');
        if (!side) return left;
        this.take('OUTER');
        this.need('JOIN');
        kind = side.toLowerCase() as JoinKind;
      }
      const isPlain = kind === 'cross' || kind.endsWith('apply');
      // a JOIN b JOIN c ON ... ON ...: the second join belongs to the right side.
      let right = this.source();
      if (!isPlain && !this.is('ON') && ['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER'].some((w) => this.is(w))) right = this.joinedTo(right);
      let on: Expr | undefined;
      if (!isPlain) {
        this.need('ON');
        on = this.expr();
      }
      left = { k: 'join', kind, left, right, on, at };
    }
  }

  private joinedTo(left: Source): Source {
    const { at } = this;
    const side = this.oneOf('LEFT', 'RIGHT', 'FULL', 'INNER');
    if (side && side !== 'INNER') this.take('OUTER');
    this.need('JOIN');
    let right = this.source();
    if (!this.is('ON')) right = this.joinedTo(right);
    this.need('ON');
    return { k: 'join', kind: side ? (side.toLowerCase() as JoinKind) : 'inner', left, right, on: this.expr(), at };
  }

  private source(): Source {
    let source = this.plainSource();
    for (;;) {
      const { at } = this;
      if (this.take('PIVOT')) {
        this.needSign('(');
        const call = this.primary();
        if (call.k !== 'call') this.wrong('SUM, COUNT or another aggregate');
        this.need('FOR');
        const column: Expr = { k: 'column', parts: this.longName(), at: this.at };
        this.need('IN');
        const values = this.names();
        this.needSign(')');
        source = { k: 'pivot', source, call: call as Expr & { k: 'call' }, column, values, alias: this.tableAlias() ?? this.wrong('a name'), at };
      } else if (this.take('UNPIVOT')) {
        this.needSign('(');
        const value = this.name();
        this.need('FOR');
        const column = this.name();
        this.need('IN');
        const names = this.names();
        this.needSign(')');
        source = { k: 'unpivot', source, value, column, names, alias: this.tableAlias() ?? this.wrong('a name'), at };
      } else return source;
    }
  }

  private tableAlias(): string | undefined {
    if (this.take('AS')) return this.name();
    return this.isAlias ? this.name() : undefined;
  }

  private plainSource(): Source {
    const { at } = this;
    if (this.takeSign('(')) {
      if (this.is('SELECT') || this.is('WITH') || this.is('VALUES') || (this.isSign('(') && this.peek().t === 'SELECT')) {
        const query = this.query();
        this.needSign(')');
        const alias = this.tableAlias() ?? this.wrong('a name for the inner SELECT');
        return { k: 'derived', query, alias, columns: this.isSign('(') ? this.names() : undefined, at };
      }
      const inner = this.sources();
      this.needSign(')');
      return inner;
    }
    if (this.now.k === 'variable') {
      const name = this.variable();
      return { k: 'variable', name, alias: this.tableAlias(), at };
    }
    const name = this.longName();
    if (this.isSign('(') && !this.isHint()) {
      this.i++;
      const args = this.isSign(')') ? [] : this.list(() => this.expr());
      this.needSign(')');
      const alias = this.tableAlias();
      return { k: 'function', name: name.at(-1)!, args, alias, columns: alias && this.isSign('(') ? this.names() : undefined, at };
    }
    this.hints();
    const alias = this.tableAlias();
    this.hints();
    return { k: 'table', name, alias, at };
  }

  private isHint(): boolean {
    return this.isSign('(') && /^(NOLOCK|READUNCOMMITTED|UPDLOCK|HOLDLOCK|ROWLOCK|TABLOCK|TABLOCKX|READPAST|INDEX)$/.test(this.peek().t) && (this.isSign(')', 2) || this.isSign(',', 2));
  }

  /** WITH (NOLOCK) changes nothing here, because nobody else works with the tables. */
  private hints(): void {
    if (this.is('WITH') && this.isSign('(', 1)) this.i++;
    else if (!this.isHint()) return;
    this.needSign('(');
    let depth = 1;
    while (depth && this.now.k !== 'end') {
      if (this.isSign('(')) depth++;
      if (this.isSign(')')) depth--;
      this.i++;
    }
  }

  // ---- statements

  script(): Statement[] {
    const list = this.statements();
    if (this.now.k !== 'end') this.wrong();
    return list;
  }

  /** Reads until a word that ends the block. */
  private statements(): Statement[] {
    const list: Statement[] = [];
    for (;;) {
      while (this.takeSign(';'));
      if (this.now.k === 'end' || this.is('END')) return list;
      list.push(this.statement());
    }
  }

  private statement(): Statement {
    const { at } = this;
    const start = this.i;
    const made = this.make();
    this.takeSign(';');
    const last = this.tokens[Math.max(start, this.i - 1)];
    return { ...made, at, end: last.at + last.raw.length + this.base } as Statement;
  }

  /** A statement without its place. */
  private make(): Record<string, unknown> & { k: string } {
    const { k, t } = this.now;
    if (k === 'sign' && t === '(') return { k: 'select', query: this.query() };
    if (k !== 'word') this.wrong();
    switch (t) {
      case 'WITH': {
        const start = this.i;
        const ctes = this.ctes();
        if (this.is('INSERT') || this.is('UPDATE') || this.is('DELETE') || this.is('MERGE')) return { ...this.make(), ctes };
        this.i = start;
        return { k: 'select', query: this.query() };
      }
      case 'SELECT':
        return { k: 'select', query: this.query() };
      case 'INSERT':
        return this.insert();
      case 'UPDATE':
        return this.update();
      case 'DELETE':
        return this.remove();
      case 'MERGE':
        return this.merge();
      case 'TRUNCATE':
        this.i++;
        this.need('TABLE');
        return { k: 'truncate', target: this.longName() };
      case 'CREATE':
        return this.create();
      case 'ALTER':
        return this.alter();
      case 'DROP':
        return this.drop();
      case 'DECLARE':
        return this.variables();
      case 'SET':
        return this.setStatement();
      case 'IF': {
        this.i++;
        const test = this.expr();
        const then = this.statement();
        return { k: 'if', test, then, other: this.take('ELSE') ? this.statement() : undefined };
      }
      case 'WHILE': {
        this.i++;
        const test = this.expr();
        return { k: 'while', test, body: this.statement() };
      }
      case 'BEGIN':
        return this.begin();
      case 'BREAK':
      case 'CONTINUE':
        this.i++;
        return { k: t.toLowerCase() };
      case 'RETURN':
        this.i++;
        return { k: 'return', e: this.startsExpr ? this.expr() : undefined };
      case 'PRINT':
        this.i++;
        return { k: 'print', e: this.expr() };
      case 'THROW': {
        this.i++;
        if (!this.startsExpr) return { k: 'throw' };
        const number = this.expr();
        this.needSign(',');
        const message = this.expr();
        this.needSign(',');
        return { k: 'throw', number, message, state: this.expr() };
      }
      case 'RAISERROR': {
        this.i++;
        this.needSign('(');
        const [message, severity, state, ...args] = this.list(() => this.expr());
        this.needSign(')');
        if (!state) this.wrong('a message, a severity and a state');
        if (this.take('WITH')) this.list(() => this.name());
        return { k: 'raiserror', message, severity, state, args };
      }
      case 'EXEC':
      case 'EXECUTE':
        return this.execute();
      case 'COMMIT':
      case 'ROLLBACK':
      case 'SAVE': {
        this.i++;
        if (!this.take('TRANSACTION') && !this.take('TRAN')) this.take('WORK');
        return { k: t.toLowerCase(), name: this.isAlias ? this.name() : undefined };
      }
      case 'OPEN':
      case 'CLOSE':
      case 'DEALLOCATE':
        this.i++;
        return { k: t.toLowerCase(), name: this.name() };
      case 'FETCH': {
        this.i++;
        const where = (this.oneOf('NEXT', 'PRIOR', 'FIRST', 'LAST') ?? 'NEXT').toLowerCase();
        this.take('FROM');
        const name = this.name();
        return { k: 'fetch', name, where, into: this.take('INTO') ? this.list(() => this.variable()) : [] };
      }
      case 'USE':
        this.i++;
        return { k: 'use', name: this.name() };
      case 'GRANT':
      case 'DENY':
      case 'REVOKE':
      case 'BACKUP':
      case 'RESTORE':
      case 'DBCC':
      case 'WAITFOR':
      case 'GOTO':
      case 'KILL':
      case 'BULK':
        return notYet(t, this.at);
      default:
        // At the start of a batch, a name alone calls a procedure.
        if (this.i === 0 && this.isName && (this.peek().k !== 'sign' || this.isSign('.', 1))) return this.procedureCall();
        return this.wrong();
    }
  }

  private get startsExpr(): boolean {
    const { k, t } = this.now;
    return k === 'number' || k === 'text' || k === 'variable' || k === 'name' || (k === 'sign' && ['(', '-', '+', '~'].includes(t))
      || (k === 'word' && ((!RESERVED.has(t) && !STARTERS.has(t)) || ['CASE', 'CONVERT', 'COALESCE', 'NULLIF', 'LEFT', 'RIGHT', 'NULL', 'CURRENT_TIMESTAMP'].includes(t)));
  }

  private output(): OutputClause | undefined {
    if (!this.take('OUTPUT')) return undefined;
    const items = this.list(() => this.item());
    if (!this.take('INTO')) return { items };
    const target = this.now.k === 'variable' ? [this.variable()] : this.longName();
    return { items, into: { target, columns: this.isSign('(') ? this.names() : undefined } };
  }

  private target(): string[] {
    const name = this.now.k === 'variable' ? [this.variable()] : this.longName();
    this.hints();
    return name;
  }

  private top(): Expr | undefined {
    if (!this.take('TOP')) return undefined;
    this.needSign('(');
    const e = this.expr();
    this.needSign(')');
    if (this.is('PERCENT')) notYet('TOP with PERCENT in a statement that changes rows', this.at);
    return e;
  }

  private insert(): Record<string, unknown> & { k: string } {
    this.i++;
    if (this.is('TOP')) notYet('INSERT TOP', this.at);
    this.take('INTO');
    const target = this.target();
    const columns = this.isSign('(') && this.peek().t !== 'SELECT' ? this.names() : undefined;
    const output = this.output();
    if (this.take('DEFAULT', 'VALUES')) return { k: 'insert', target, columns, output };
    if (this.is('EXEC') || this.is('EXECUTE')) return { k: 'insert', target, columns, output, call: this.statement() };
    if (this.is('VALUES')) {
      const { at } = this;
      return { k: 'insert', target, columns, output, query: { body: this.values(), at } };
    }
    if (!this.is('SELECT') && !this.is('WITH') && !this.isSign('(')) this.wrong('VALUES or SELECT');
    return { k: 'insert', target, columns, output, query: this.query() };
  }

  private assignment(): Assignment {
    const { at } = this;
    const assigned: { column?: string[]; variable?: string } = this.now.k === 'variable' ? { variable: this.variable() } : { column: this.longName() };
    const old: Expr = assigned.variable ? { k: 'variable', name: assigned.variable, at } : { k: 'column', parts: assigned.column!, at };
    const op = COMPOUND.find((s) => this.isSign(s));
    if (op) {
      this.i++;
      return { ...assigned, e: { k: 'binary', op: op[0] as '+', a: old, b: this.expr(), at }, at };
    }
    this.needSign('=');
    return { ...assigned, e: this.is('DEFAULT') ? this.defaultWord() : this.expr(), at };
  }

  private update(): Record<string, unknown> & { k: string } {
    this.i++;
    const top = this.top();
    const target = this.target();
    this.need('SET');
    const set = this.list(() => this.assignment());
    const output = this.output();
    const from = this.take('FROM') ? this.sources() : undefined;
    return { k: 'update', target, top, set, output, from, where: this.where() };
  }

  private where(): Expr | undefined {
    if (!this.take('WHERE')) return undefined;
    if (this.is('CURRENT', 'OF')) notYet('WHERE CURRENT OF', this.at);
    return this.expr();
  }

  private remove(): Record<string, unknown> & { k: string } {
    this.i++;
    const top = this.top();
    this.take('FROM');
    const target = this.target();
    const output = this.output();
    const from = this.take('FROM') ? this.sources() : undefined;
    return { k: 'delete', target, top, output, from, where: this.where() };
  }

  private merge(): Record<string, unknown> & { k: string } {
    const { at } = this;
    this.i++;
    this.take('INTO');
    const target = this.target();
    const alias = this.is('USING') ? undefined : this.tableAlias();
    this.need('USING');
    const source = this.source();
    this.need('ON');
    const on = this.expr();
    const clauses: { when: string; and?: Expr; action: MergeAction }[] = [];
    while (this.take('WHEN')) {
      const not = this.take('NOT');
      this.need('MATCHED');
      const when = !not ? 'matched' : this.take('BY') ? (this.take('SOURCE') ? 'source' : (this.need('TARGET'), 'target')) : 'target';
      const and = this.take('AND') ? this.expr() : undefined;
      this.need('THEN');
      let action: MergeAction;
      if (this.take('UPDATE')) {
        this.need('SET');
        action = { k: 'update', set: this.list(() => this.assignment()) };
      } else if (this.take('DELETE')) action = { k: 'delete' };
      else {
        this.need('INSERT');
        const columns = this.isSign('(') ? this.names() : undefined;
        const values = this.values() as Body & { k: 'values' };
        action = { k: 'insert', columns, values: values.rows[0] };
      }
      clauses.push({ when, and, action });
    }
    const output = this.output();
    if (!this.isSign(';')) throw new SqlError(10713, 'A MERGE statement must be terminated by a semi-colon (;).', at);
    return { k: 'merge', target, alias, source, on, clauses, output };
  }

  // ---- tables and other objects

  private create(): Record<string, unknown> & { k: string } {
    const start = this.now.at;
    this.i++;
    const or = this.take('OR', 'ALTER');
    if (this.take('TABLE')) return { k: 'createTable', name: this.longName(), body: this.tableBody() };
    return this.createCode(start, or);
  }

  private createCode(start: number, or: boolean): Record<string, unknown> & { k: string } {
    const unique = this.take('UNIQUE');
    if (!this.take('CLUSTERED')) this.take('NONCLUSTERED');
    if (this.take('INDEX')) {
      const name = this.name();
      this.need('ON');
      const table = this.longName();
      const columns = this.names();
      if (this.take('INCLUDE')) this.names();
      if (this.is('WHERE')) notYet('an index with WHERE', this.at);
      if (this.is('WITH') && this.isSign('(', 1)) this.hints();
      return { k: 'createIndex', name, table, columns, unique };
    }
    if (this.take('VIEW')) {
      const name = this.longName();
      const columns = this.isSign('(') ? this.names() : undefined;
      this.need('AS');
      const query = this.query();
      return { k: 'createView', name, columns, query, text: this.textFrom(start), or };
    }
    if (this.take('PROCEDURE') || this.take('PROC')) {
      const name = this.longName();
      const isWrapped = this.takeSign('(');
      const params = this.now.k === 'variable' ? this.list(() => this.param()) : [];
      if (isWrapped) this.needSign(')');
      if (this.take('WITH')) this.list(() => this.name());
      this.need('AS');
      return { k: 'createProcedure', name, params, body: this.statements(), text: this.textFrom(start), or };
    }
    if (this.take('FUNCTION')) {
      const name = this.longName();
      this.needSign('(');
      const params = this.now.k === 'variable' ? this.list(() => this.param()) : [];
      this.needSign(')');
      this.need('RETURNS');
      if (this.now.k === 'variable') notYet('a function with a table variable as its result', this.at);
      if (this.take('TABLE')) {
        this.take('AS');
        this.need('RETURN');
        const isWrapped = this.isSign('(');
        if (isWrapped) this.i++;
        const query = this.query();
        if (isWrapped) this.needSign(')');
        return { k: 'createFunction', name, params, returns: 'table', body: [], query, text: this.textFrom(start), or };
      }
      const returns = this.type();
      if (this.take('WITH')) this.list(() => this.name());
      this.take('AS');
      this.need('BEGIN');
      const body = this.statements();
      this.need('END');
      return { k: 'createFunction', name, params, returns, body, text: this.textFrom(start), or };
    }
    return notYet(`CREATE ${this.now.raw}`, this.at);
  }

  private textFrom(start: number): string {
    const last = this.tokens[this.i - 1];
    return this.text.slice(start, last.at + last.raw.length);
  }

  private param(): Param {
    const { at } = this;
    const name = this.variable();
    this.take('AS');
    const type = this.type();
    const init = this.takeSign('=') ? this.expr() : undefined;
    const output = this.take('OUTPUT') || this.take('OUT');
    return { name, type, default: init, output, at };
  }

  private tableBody(): TableBody {
    this.needSign('(');
    const body: TableBody = { columns: [], constraints: [] };
    do {
      if (this.isSign(')')) break;
      this.tablePart(body);
    } while (this.takeSign(','));
    this.needSign(')');
    return body;
  }

  private tablePart(body: TableBody): void {
    const { at } = this;
    if (['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN'].some((w) => this.is(w))) {
      const name = this.take('CONSTRAINT') ? this.name() : undefined;
      const constraint = this.constraint(name);
      if (!constraint) this.wrong('PRIMARY KEY, UNIQUE, CHECK or FOREIGN KEY');
      body.constraints.push(constraint!);
      return;
    }
    if (this.is('INDEX')) {
      this.i++;
      this.name();
      this.names();
      return;
    }
    body.columns.push(this.column(body, at));
  }

  private column(body: TableBody, at: number): ColumnDef {
    const column: ColumnDef = { name: this.name(), at };
    if (this.take('AS')) {
      const start = this.now.at;
      column.computed = this.expr();
      column.computedText = this.text.slice(start, this.now.at).trim();
      this.take('PERSISTED');
      return column;
    }
    column.type = this.type();
    for (;;) {
      const name = this.take('CONSTRAINT') ? this.name() : undefined;
      if (this.take('NOT', 'NULL')) column.nullable = false;
      else if (this.take('NULL')) column.nullable = true;
      else if (this.take('IDENTITY')) {
        column.identity = { seed: 1n, step: 1n };
        if (this.takeSign('(')) {
          const seed = this.whole();
          this.needSign(',');
          column.identity = { seed, step: this.whole() };
          this.needSign(')');
        }
      } else if (this.take('DEFAULT')) {
        const start = this.now.at;
        column.default = this.sum();
        column.defaultText = this.text.slice(start, this.now.at).trim();
      }
      else if (this.take('COLLATE')) this.name();
      else {
        const constraint = this.constraint(name, column.name);
        if (!constraint) return column;
        body.constraints.push(constraint);
      }
    }
  }

  private constraint(name: string | undefined, column?: string): Constraint | undefined {
    const { at } = this;
    const own = (): string[] => {
      if (!this.take('CLUSTERED')) this.take('NONCLUSTERED');
      return this.isSign('(') ? this.names() : column ? [column] : this.wrong('(');
    };
    if (this.take('PRIMARY', 'KEY')) return { k: 'primary', name, columns: own(), at };
    if (this.take('UNIQUE')) return { k: 'unique', name, columns: own(), at };
    if (this.take('CHECK')) {
      this.needSign('(');
      const start = this.now.at;
      const test = this.expr();
      const text = this.text.slice(start, this.now.at).trim();
      this.needSign(')');
      return { k: 'check', name, test, text, at };
    }
    if (this.is('FOREIGN') || this.is('REFERENCES')) {
      const columns = this.take('FOREIGN', 'KEY') ? this.names() : [column!];
      this.need('REFERENCES');
      const table = this.longName();
      const others = this.isSign('(') ? this.names() : [];
      let onDelete: 'no action' | 'cascade' | 'set null' = 'no action';
      while (this.take('ON')) {
        const isDelete = this.take('DELETE');
        if (!isDelete) this.need('UPDATE');
        const rule = this.take('CASCADE') ? 'cascade' : this.take('SET', 'NULL') ? 'set null' : (this.need('NO', 'ACTION'), 'no action');
        if (isDelete) onDelete = rule as typeof onDelete;
        else if (rule !== 'no action') notYet('ON UPDATE CASCADE', at);
      }
      return { k: 'foreign', name, columns, table, others, onDelete, at };
    }
    return undefined;
  }

  private alter(): Record<string, unknown> & { k: string } {
    const start = this.now.at;
    this.i++;
    if (!this.take('TABLE')) return this.createCode(start, true);
    const name = this.longName();
    if (this.take('WITH')) this.i++;
    if (this.take('ADD')) {
      const body: TableBody = { columns: [], constraints: [] };
      do this.tablePart(body);
      while (this.takeSign(','));
      if (body.columns.some((c) => c.name.toUpperCase() === 'DEFAULT')) this.wrong();
      return { k: 'alterTable', name, add: body };
    }
    if (this.take('DROP')) {
      if (this.take('COLUMN')) return { k: 'alterTable', name, drop: { column: this.name() } };
      this.need('CONSTRAINT');
      return { k: 'alterTable', name, drop: { constraint: this.name() } };
    }
    this.need('ALTER', 'COLUMN');
    const { at } = this;
    return { k: 'alterTable', name, alter: this.column({ columns: [], constraints: [] }, at) };
  }

  private drop(): Record<string, unknown> & { k: string } {
    this.i++;
    const what = this.oneOf('TABLE', 'VIEW', 'PROCEDURE', 'PROC', 'FUNCTION', 'INDEX');
    if (!what) notYet(`DROP ${this.now.raw}`, this.at);
    const ifExists = this.take('IF', 'EXISTS');
    const names = this.list(() => this.longName());
    if (what === 'INDEX' && this.take('ON')) names[0] = [...this.longName(), names[0].at(-1)!];
    return { k: 'drop', what: what === 'PROC' ? 'procedure' : what!.toLowerCase(), names, ifExists };
  }

  // ---- the rest

  private variables(): Record<string, unknown> & { k: string } {
    this.i++;
    if (this.isName) {
      const name = this.name();
      const options = new Set<string>();
      for (; !this.is('CURSOR') && this.isName; this.i++) options.add(this.now.t);
      this.need('CURSOR');
      for (; this.isName; this.i++) options.add(this.now.t);
      this.need('FOR');
      const query = this.query();
      return { k: 'cursor', name, query, scroll: options.has('SCROLL') || (!options.has('FORWARD_ONLY') && ['STATIC', 'KEYSET', 'DYNAMIC'].some((o) => options.has(o))) };
    }
    const items = this.list(() => {
      const { at } = this;
      const name = this.variable();
      this.take('AS');
      if (this.take('TABLE')) return { name, table: this.tableBody(), at };
      const type = this.type();
      return { name, type, init: this.takeSign('=') ? this.expr() : undefined, at };
    });
    return { k: 'declare', items };
  }

  private setStatement(): Record<string, unknown> & { k: string } {
    this.i++;
    if (this.now.k === 'variable') {
      const { variable, e } = this.assignment();
      return { k: 'set', name: variable, e };
    }
    if (this.take('IDENTITY_INSERT')) {
      const table = this.longName();
      const on = this.take('ON');
      if (!on) this.need('OFF');
      return { k: 'identityInsert', table, on };
    }
    if (this.take('TRANSACTION')) {
      while (this.now.k === 'word' && ['ISOLATION', 'LEVEL', 'READ', 'COMMITTED', 'UNCOMMITTED', 'REPEATABLE', 'SERIALIZABLE', 'SNAPSHOT'].includes(this.now.t)) this.i++;
      return { k: 'option', name: 'TRANSACTION', on: true };
    }
    const options = ['NOCOUNT', 'XACT_ABORT', 'ANSI_NULLS', 'QUOTED_IDENTIFIER', 'ANSI_WARNINGS', 'ANSI_PADDING', 'ARITHABORT', 'CONCAT_NULL_YIELDS_NULL', 'NUMERIC_ROUNDABORT'];
    const { at } = this;
    const name = this.oneOf(...options);
    if (!name) notYet(`SET ${this.now.raw}`, at);
    while (this.takeSign(',')) if (!this.oneOf(...options)) this.wrong();
    const on = this.take('ON');
    if (!on) this.need('OFF');
    if (!on && name !== 'NOCOUNT' && name !== 'XACT_ABORT' && name !== 'NUMERIC_ROUNDABORT') notYet(`SET ${name} OFF`, at);
    return { k: 'option', name, on };
  }

  private begin(): Record<string, unknown> & { k: string } {
    this.i++;
    if (this.take('TRANSACTION') || this.take('TRAN')) return { k: 'begin', name: this.isAlias ? this.name() : undefined };
    if (this.take('TRY')) {
      const body = this.statements();
      this.need('END', 'TRY');
      this.takeSign(';');
      this.need('BEGIN', 'CATCH');
      const handler = this.statements();
      this.need('END', 'CATCH');
      return { k: 'try', body, handler };
    }
    const body = this.statements();
    if (!body.length) this.wrong('a statement');
    this.need('END');
    return { k: 'block', body };
  }

  private execute(): Record<string, unknown> & { k: string } {
    this.i++;
    if (this.takeSign('(')) {
      const text = this.expr();
      this.needSign(')');
      return { k: 'execute', text, args: [] };
    }
    let result: string | undefined;
    if (this.now.k === 'variable') {
      result = this.variable();
      this.needSign('=');
    }
    return { ...this.procedureCall(), result };
  }

  private procedureCall(): Record<string, unknown> & { k: string } {
    const name = this.longName();
    const args: Argument[] = [];
    if (this.startsExpr || this.is('DEFAULT')) {
      do {
        const { at } = this;
        const named = this.now.k === 'variable' && this.isSign('=', 1) ? this.variable() : undefined;
        if (named) this.i++;
        const e = this.is('DEFAULT') ? this.defaultWord() : this.isName && !this.isSign('(', 1) ? this.bareText() : this.expr();
        args.push({ name: named, e, output: this.take('OUTPUT') || this.take('OUT'), at });
      } while (this.takeSign(','));
    }
    return { k: 'execute', name, args };
  }

  /** EXEC sp_help CustTable: a word without quotes is a text. */
  private bareText(): Expr {
    const { at } = this;
    const value = this.longName().join('.');
    return { k: 'literal', type: nvarchar(Math.max(1, value.length)), value, at };
  }
}

function number(t: string, at: number): Expr {
  if (/^0x/i.test(t)) notYet('binary values', at);
  if (t.startsWith('$')) {
    const [whole, part = ''] = t.slice(1).split('.');
    return { k: 'literal', type: { k: 'money' }, value: { m: BigInt(whole + part.padEnd(4, '0').slice(0, 4)), s: 4 }, at };
  }
  if (/e/i.test(t)) return { k: 'literal', type: { k: 'float' }, value: Number(t), at };
  if (/^\d+$/.test(t)) {
    const digits = t.replace(/^0+(?=\d)/, '').length;
    if (BigInt(t) <= 2147483647n) return { k: 'literal', type: INT, value: Number(t), digits, at };
    if (digits > 38) throw new SqlError(1007, `The number '${t}' is out of the range for numeric representation (maximum precision 38).`, at, 15);
    // A whole number that is too large for an int is a decimal.
    return { k: 'literal', type: { k: 'decimal', p: digits, s: 0 }, value: { m: BigInt(t), s: 0 }, at };
  }
  const [whole, part = ''] = t.split('.');
  const digits = whole.replace(/^0+/, '') + part;
  return { k: 'literal', type: { k: 'decimal', p: Math.max(digits.length, part.length, 1), s: part.length }, value: { m: BigInt((whole + part) || 0), s: part.length }, at };
}
