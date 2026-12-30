// Checks the statements that read and change tables, and makes the plan of a search from them.

import type { Change, Expr, FieldRef, Query } from './ast.ts';
import type { FileChecker } from './checker.ts';
import { findField, tableIndexes, type ClassSymbol, type FieldSymbol } from './classes.ts';
import type { PlanField, QueryPlan, Term } from './data/query.ts';
import { SYSTEM_FIELDS } from './tables.ts';
import { ANYTYPE, aType, BOOLEAN, CONTAINER, DATE, ERROR, isNumber, typeKey, UTCDATETIME } from './types.ts';

interface Place {
  start: number;
  end: number;
}

/** One table of a select: the variable that gets its records. */
interface Table {
  name: string;
  cls: ClassSymbol;
  buffer: Expr;
}

const NOT_IN_WHERE = 'This works on a field of the search, and the playground knows no source for its result';

export class QueryChecker {
  private readonly checker: FileChecker;
  /** The tables whose fields are columns while a where is checked. */
  private tables: Table[] = [];
  private params: Expr[] = [];
  /** True inside of a comparison. */
  private compares = false;

  constructor(checker: FileChecker) {
    this.checker = checker;
  }

  /** Is this name one of the tables that the search looks at? */
  private source(name: string): number {
    return this.tables.findIndex((t) => t.name.toLowerCase() === name.toLowerCase());
  }

  /** cg.Name inside of a where, when cg is a table of the search. */
  column(e: Extract<Expr, { k: 'member' }>): Expr | undefined {
    if (e.x.k !== 'name') return undefined;
    const source = this.source(e.x.name);
    if (source < 0) return undefined;
    const field = this.field(this.tables[source].cls, e.name, { start: e.nameStart, end: e.end });
    const { start, end } = e;
    return field ? { k: 'column', source, at: field.index, type: field.type, start, end } : { ...e, type: ERROR };
  }

  /** cg.(id) inside of a where. The id is checked already. */
  columnById(x: Expr, id: Expr, { start, end }: Place): Expr | undefined {
    const source = x.k === 'name' ? this.source(x.name) : -1;
    return source < 0 ? undefined : { k: 'columnById', source, id, type: ANYTYPE, start, end };
  }

  get isSearching(): boolean {
    return this.tables.length > 0;
  }

  private field(cls: ClassSymbol, name: string, at: Place): FieldSymbol | undefined {
    return this.checker.tableField(cls, name, at);
  }

  // ---- a select

  /** Checks a select and writes its plan into the tree. A select in ( ) names tables, all others name variables. */
  query(q: Query, inExpression = false): Table[] | undefined {
    const { checker } = this;
    const found = q.sources.map((s) => (inExpression ? this.hidden(s) : this.variable(s)));
    const tables = found.filter((t) => t !== undefined);
    if (tables.length < found.length) return undefined;
    for (const [i, t] of tables.entries()) {
      if (tables.findIndex((other) => other.name.toLowerCase() === t.name.toLowerCase()) < i) {
        checker.report('name', `${t.name} is in this statement twice. Each table of a join needs its own variable.`, q.sources[i]);
        return undefined;
      }
    }
    this.params = [];
    q.buffers = tables.map((t) => t.buffer);
    q.plan = this.plan(q, tables);
    q.params = this.params;
    return tables;
  }

  private variable(s: { name: string } & Place): Table | undefined {
    const { checker } = this;
    const { start, end } = s;
    const table = checker.tableOf(s.name);
    if (table && !checker.isVariable(s.name)) {
      const example = s.name[0].toLowerCase() + s.name.slice(1);
      checker.report('name', `A select needs a variable. Declare one first, such as ${table.name} ${example === s.name ? `my${table.name}` : example};`, s);
      return undefined;
    }
    const buffer = checker.value({ k: 'name', name: s.name, start, end });
    const type = buffer.type!;
    if (type.k === 'error') return undefined;
    if (checker.isPartOfForm(buffer, s.name)) {
      checker.unsupported(`a search with ${s.name}, which is the record that the form shows. Declare another variable, such as ${type.k === 'record' ? type.name : 'CustTable'} found`, s);
      return undefined;
    }
    const cls = type.k === 'record' ? checker.tableOf(type.name) : undefined;
    if (!cls) {
      checker.report('type', `A select needs a variable of a table, but ${s.name} is ${aType(type)}.`, s);
      return undefined;
    }
    return { name: s.name, cls, buffer };
  }

  private hidden(s: { name: string } & Place): Table | undefined {
    const cls = this.checker.tableOf(s.name);
    if (!cls) {
      // Conformance pM44.
      this.checker.report('name', `There is no table ${s.name}. A select in ( ) needs the name of a table, not that of a variable.`, s);
      return undefined;
    }
    const type = this.checker.recordType(cls);
    return { name: s.name, cls, buffer: { k: 'name', name: '', slot: this.checker.hiddenSlot(type), type, start: s.start, end: s.end } };
  }

  private plan(q: Query, tables: Table[]): QueryPlan {
    const { checker } = this;
    const plan: QueryPlan = {
      sources: [], aggregates: [], group: [], order: [], first: q.first, companies: 'current', forUpdate: q.forUpdate, pessimistic: q.pessimistic,
    };
    const place = (ref: FieldRef, own: number): (PlanField & { field: FieldSymbol }) | undefined => {
      const source = ref.buffer === undefined ? own : tables.findIndex((t) => t.name.toLowerCase() === ref.buffer!.toLowerCase());
      if (source < 0) {
        checker.report('name', `${ref.buffer} is not a table of this statement.`, ref);
        return undefined;
      }
      const field = this.field(tables[source].cls, ref.name, ref);
      return field && { source, at: field.index, field };
    };
    tables.forEach(({ cls }, i) => {
      if ((q.forUpdate || q.sources[i].forUpdate) && cls.table?.view) checker.unsupported(`forupdate with ${cls.name}, because it is a view`, q.sources[i]);
    });
    const isGrouped = q.sources.some((s) => s.group.length || s.fields?.some((f) => f.aggregate));
    for (const [i, s] of q.sources.entries()) {
      for (const ref of s.group) {
        const p = place(ref, i);
        if (p && this.sortable(p.field, ref)) plan.group.push({ source: p.source, at: p.at });
      }
    }
    q.sources.forEach((s, i) => {
      const fields: number[] = [];
      for (const ref of s.fields ?? []) {
        const p = place(ref, i);
        if (!p) continue;
        const { source, at, field } = p;
        if (ref.aggregate) {
          if (this.countable(ref, field)) plan.aggregates.push({ source, at, fn: ref.aggregate });
        } else if (isGrouped && !plan.group.some((g) => g.source === source && g.at === at)) {
          checker.unsupported(`the field ${field.name} in a select with groups, without group by ${field.name}`, ref);
        } else fields.push(at);
      }
      plan.sources.push({ join: s.join, table: tables[i].cls.isInherited ? tables[i].cls.index : undefined, fields: s.fields && !isGrouped ? fields : undefined, ...(s.forUpdate ? { forUpdate: true } : {}) });
      for (const ref of s.order) {
        const p = place(ref, i);
        if (!p || !this.sortable(p.field, ref)) continue;
        const same = (g: PlanField): boolean => g.source === p.source && g.at === p.at;
        if (isGrouped && !plan.group.some(same) && !plan.aggregates.some(same)) {
          checker.unsupported(`order by ${p.field.name} in a select with groups, without group by ${p.field.name}`, ref);
        } else plan.order.push({ source: p.source, at: p.at, desc: Boolean(ref.desc) !== q.reverse });
      }
    });
    this.byIndex(q, tables, plan);
    if (q.companies === true) plan.companies = 'all';
    else if (q.companies) plan.companies = this.param(checker.assignable(checker.value(q.companies), CONTAINER, 'crosscompany needs the companies as a container, and this is'));
    if (q.validTime) this.validTime(q, tables, plan);
    q.sources.forEach((s, i) => {
      if (s.where) plan.sources[i].where = this.where(s.where, tables.slice(0, i + 1));
    });
    this.fromCache(plan, tables);
    return plan;
  }

  /** validTimeState(day) or validTimeState(first, last). It belongs to all tables of the select that have validity periods. */
  private validTime(q: Query, tables: Table[], plan: QueryPlan): void {
    const { checker } = this;
    const types = new Set(tables.flatMap(({ cls }) => (cls.table?.periods ? [cls.table.periods.type] : [])));
    if (!types.size) return checker.unsupported('validTimeState in a select without a table that has validity periods', q.validTime![0]);
    if (types.size > 1) return checker.unsupported('validTimeState for tables with days and tables with times', q.validTime![0]);
    const type = types.has('Date') ? DATE : UTCDATETIME;
    const [first, last = first] = q.validTime!.map((e) => {
      const value = checker.value(e);
      if (value.type!.k !== type.k && value.type!.k !== 'error') checker.report('type', `The validity periods of this table have the type ${type.k}, but this is ${aType(value.type!)}.`, e);
      return this.param(value);
    });
    plan.validTime = [first, last];
  }

  /** index Name and index hint Name order by the fields of the index. An order by wins (conformance pM78). */
  private byIndex(q: Query, tables: Table[], plan: QueryPlan): void {
    const { checker } = this;
    q.sources.forEach(({ index }, i) => {
      if (!index) return;
      const { cls } = tables[i];
      const design = tableIndexes(cls).find((x) => x.name.toLowerCase() === index.name.toLowerCase());
      if (!design) {
        const names = tableIndexes(cls).map((x) => x.name);
        checker.report('name', `The table ${cls.name} has no index ${index.name}.${names.length ? ` It has: ${names.join(', ')}.` : ''}`, index);
      } else if (i === 0 && !plan.order.length && !plan.group.length && !plan.aggregates.length) {
        plan.order = design.fields.map((name) => ({ source: 0, at: findField(cls, name)!.index, desc: q.reverse }));
      }
    });
    if (q.reverse && !plan.order.length) checker.unsupported('reverse without order by or index', q);
  }

  /** Conformance pM24: a search for one record over a unique index gives the whole record of the cache. */
  private fromCache(plan: QueryPlan, tables: Table[]): void {
    const [{ cls }] = tables;
    const [source] = plan.sources;
    if (tables.length > 1 || !cls.table!.cached || !source.fields || !source.where) return;
    const equal = new Set<number>();
    const look = (t: Term): void => {
      if (t.k === 'logic' && t.op === '&&') [t.left, t.right].forEach(look);
      else if (t.k === 'compare' && t.op === '==') for (const [a, b] of [[t.left, t.right], [t.right, t.left]]) if (a.k === 'field' && b.k === 'param') equal.add(a.at);
    };
    look(source.where);
    const isWhole = (fields: string[]): boolean => fields.every((name) => equal.has(findField(cls, name)!.index));
    if (tableIndexes(cls).some((x) => x.unique && isWhole(x.fields))) source.fields = undefined;
  }

  private sortable({ type, name }: FieldSymbol, at: Place): boolean {
    if (type.k !== 'container' && type.k !== 'guid') return true;
    this.checker.report('type', `${name} is ${aType(type)}, so the records cannot be sorted or grouped by it.`, at);
    return false;
  }

  private countable(ref: FieldRef, { type, name }: FieldSymbol): boolean {
    const { checker } = this;
    if (type.k === 'error') return false;
    if (ref.aggregate === 'count' ? isNumber(type) : ref.aggregate === 'sum' || ref.aggregate === 'avg' ? isNumber(type) : !['container', 'guid', 'boolean'].includes(type.k)) return true;
    if (ref.aggregate === 'count') checker.unsupported(`count for ${name}, which is ${aType(type)}. Use count(RecId)`, ref);
    else checker.report('type', `${ref.aggregate} does not work for ${name}, which is ${aType(type)}.`, ref);
    return false;
  }

  /** The records that an expression in ( ) finds. */
  expression(e: Extract<Expr, { k: 'selectExpr' }>): Expr {
    e.type = ERROR;
    if (this.isSearching) {
      const known = e.query.sources.every((s) => this.checker.tableOf(s.name));
      if (known) this.checker.unsupported('a select inside of a where', e);
      else this.hidden(e.query.sources.find((s) => !this.checker.tableOf(s.name))!);
      return e;
    }
    const before = this.params;
    const tables = this.query(e.query, true);
    this.params = before;
    if (tables) e.type = tables[0].buffer.type;
    return e;
  }

  // ---- update_recordset, delete_from, insert_recordset

  change(c: Change): void {
    const { checker } = this;
    const { query: q } = c;
    if (c.kind === 'insert') return this.insert(c);
    const tables = this.query(q);
    if (!tables) return;
    const [{ cls }] = tables;
    this.real(cls, q.sources[0]);
    // The reference: these two statements work with all rows, also with those that are not valid now.
    if (q.plan) q.plan.validTime = 'all';
    tables.slice(1).forEach((t, i) => t.cls.table?.periods && checker.unsupported(`a join with ${t.cls.name} in this statement, because that table has validity periods`, q.sources[i + 1]));
    const fields: number[] = [];
    const values: Term[] = [];
    c.fields.forEach((ref, i) => {
      const field = this.target(cls, ref);
      const value = this.searching(tables, () => checker.value(c.values[i]));
      if (!field || value.type!.k === 'error') return;
      if (fields.includes(field.index)) return checker.report('name', `${field.name} gets two values in this statement.`, ref);
      const { periods, indexes = [] } = cls.table ?? {};
      if (periods && indexes.find((x) => x.name.toLowerCase() === periods.index.toLowerCase())?.fields.some((name) => findField(cls, name) === field)) {
        return checker.unsupported(`update_recordset for ${field.name}, which belongs to the key of the validity periods`, ref);
      }
      fields.push(field.index);
      values.push(this.term(checker.assignable(value, field.type, `The field ${field.name} is`)));
    });
    q.params = this.params;
    c.plan = { kind: c.kind, fields, values };
  }

  private insert(c: Change): void {
    const { checker } = this;
    const { query: q } = c;
    const target = this.variable(c.target!);
    // The list can also have variables of the program (conformance pG15). They are no fields of the search.
    const list: { ref: FieldRef; source: number }[] = q.sources.flatMap((s, source) => (s.fields ?? []).map((ref) => ({ ref, source })));
    const isVariable = ({ ref, source }: { ref: FieldRef; source: number }): boolean => {
      const own = checker.recordOf(q.sources[source].name);
      return !ref.aggregate && !ref.buffer && own !== undefined && !findField(own, ref.name) && checker.isVariable(ref.name);
    };
    const variables = list.filter(isVariable);
    for (const s of q.sources) if (s.fields) s.fields = s.fields.filter((ref) => !variables.some((v) => v.ref === ref));
    const tables = this.query(q);
    if (!target || !tables) return;
    this.real(target.cls, c.target!);
    if (list.length !== c.fields.length) {
      const count = (n: number): string => `${n} ${n === 1 ? 'field' : 'fields'}`;
      return checker.report('type', `insert_recordset fills ${count(c.fields.length)}, but the select gives ${count(list.length)}.`, c);
    }
    const fields: number[] = [];
    const values: Term[] = [];
    c.fields.forEach((ref, i) => {
      const field = this.target(target.cls, ref);
      const { ref: from, source } = list[i];
      const { start, end } = from;
      let value: Expr;
      if (variables.some((v) => v.ref === from)) value = checker.value({ k: 'name', name: from.name, start, end });
      else {
        const found = findField(tables[from.buffer ? tables.findIndex((t) => t.name.toLowerCase() === from.buffer!.toLowerCase()) : source]?.cls ?? target.cls, from.name);
        if (!found) return;
        value = { k: 'column', source, at: found.index, type: found.type, start, end };
      }
      if (!field || value.type!.k === 'error') return;
      if (fields.includes(field.index)) return checker.report('name', `${field.name} gets two values in this statement.`, ref);
      fields.push(field.index);
      values.push(this.term(checker.assignable(value, field.type, `The field ${field.name} is`)));
    });
    q.params = this.params;
    q.buffers = [target.buffer, ...q.buffers!];
    c.plan = { kind: 'insert', fields, values };
  }

  /** A field that gets a value. */
  private target(cls: ClassSymbol, ref: FieldRef): FieldSymbol | undefined {
    const field = this.field(cls, ref.name, ref);
    if (field && field.index < SYSTEM_FIELDS.length) {
      this.checker.unsupported(`a value for the field ${field.name}, which the system fills`, ref);
      return undefined;
    }
    return field;
  }

  private real(cls: ClassSymbol, at: Place): void {
    if (cls.table?.view) this.checker.report('name', `${cls.name} is a view. Its rows can only be read.`, at);
    if (cls.name === 'Common') this.checker.unsupported('this statement with a variable of Common', at);
  }

  // ---- the conditions

  private searching<T>(tables: Table[], run: () => T): T {
    this.tables = tables;
    const result = run();
    this.tables = [];
    return result;
  }

  private where(e: Expr, tables: Table[]): Term | undefined {
    const checked = this.searching(tables, () => this.checker.condition(e));
    return checked.type!.k === 'error' ? undefined : this.term(checked);
  }

  private param(e: Expr): number {
    return this.params.push(e) - 1;
  }

  private refuse(what: string, at: Expr): Term {
    this.checker.unsupported(`${what} in this place. ${NOT_IN_WHERE}`, at);
    return { k: 'param', at: 0 };
  }

  /** A part without a field of the search becomes a value that the program calculates once, before the search (conformance pM31). */
  private term(e: Expr): Term {
    if (!usesColumn(e)) return { k: 'param', at: this.param(e) };
    switch (e.k) {
      case 'column':
        return { k: 'field', source: e.source, at: e.at };
      case 'columnById':
        return { k: 'byId', source: e.source, id: this.param(e.id) };
      case 'convert':
        if (e.type!.k === 'boolean') return this.unclear(e.x) ?? { k: 'truth', x: this.term(e.x) };
        if (e.x.type!.k === 'boolean' && e.type!.k !== 'int') return this.refuse('a boolean as another type', e);
        if (e.x.type!.k === 'enum' && isNumber(e.type!) && this.checker.numbersUnknown(e.x.type!)) return this.refuse(`the number of a value of the enum ${(e.x.type as { name: string }).name}`, e);
        return { k: 'convert', from: typeKey(e.x.type!), to: typeKey(e.type!), x: this.term(e.x) };
      case 'unary':
        if (e.op === '!') return { k: 'not', x: this.term(e.x) };
        return e.op === '-' ? { k: 'minus', type: e.type!.k, x: this.term(e.x) } : this.refuse('~', e);
      case 'anyBinary':
        return ['==', '!=', '<', '<=', '>', '>='].includes(e.op) ? { k: 'compare', op: e.op, type: 'anytype', left: this.term(e.left), right: this.term(e.right) } : this.refuse(`${e.op} with an anytype`, e);
      case 'inList':
        return { k: 'in', x: this.term(e.x), at: this.param(e.list), type: typeKey(e.x.type!) };
      case 'binary':
        return this.binary(e);
      default:
        return this.refuse('a function or method', e);
    }
  }

  /** A value of an enum alone means "not 0". That needs the numbers of its values. */
  private unclear(x: Expr): Term | undefined {
    return x.type!.k === 'enum' && this.checker.numbersUnknown(x.type!) ? this.refuse(`a value of the enum ${(x.type as { name: string }).name} without a comparison`, x) : undefined;
  }

  private binary(e: Extract<Expr, { k: 'binary' }>): Term {
    const { op } = e;
    const both = (): { left: Term; right: Term } => ({ left: this.term(e.left), right: this.term(e.right) });
    if (op === '&&' || op === '||') return { k: 'logic', op, ...both() };
    if (op === 'like') return { k: 'like', ...both() };
    const type = e.left.type!;
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) {
      if (type.k === 'container') return this.refuse('comparing containers', e);
      this.compares = true;
      if (type.k === 'enum' && op !== '==' && op !== '!=' && this.checker.numbersUnknown(type)) return this.refuse(`${op} between values of the enum ${type.name}`, e);
      const { left, right } = both();
      this.compares = false;
      if (!divides(left) && !divides(right)) return { k: 'compare', op, type: type.k, left, right };
      // The database divides with decimals: 15 div 10 is 1.5 there (conformance pM52).
      return { k: 'compare', op, type: 'real', left: asReal(left, type.k), right: asReal(right, type.k) };
    }
    const result = e.type!.k === 'date' ? 'int' : e.type!.k;
    if (op === 'div' && !this.compares) return this.refuse('div', e);
    if (op === '+' || op === '-' || op === '*' || op === 'div') return { k: 'math', op, type: result, ...both() };
    if (op === '/') return { k: 'math', op: 'div', type: 'real', ...both() };
    // Conformance pM53: compiled X++ stops with an internal error.
    return this.refuse(op === 'mod' ? 'mod' : op, e);
  }

  /** field in container */
  isIn(e: Extract<Expr, { k: 'binary' }>): Expr {
    const { checker } = this;
    e.left = checker.value(e.left);
    e.right = checker.value(e.right);
    const [a, b] = [e.left.type!, e.right.type!];
    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') return e;
    if (b.k !== 'container' || a.k !== 'enum') {
      // Conformance pH73. The reference: in works with a field of an enum.
      checker.report('type', `in needs a field of an enum and a container, but this is ${aType(a)} and ${aType(b)}.`, e);
      return e;
    }
    if (e.left.k !== 'column') {
      checker.unsupported('in outside of a where', e);
      return e;
    }
    return { k: 'inList', x: e.left, list: e.right, type: BOOLEAN, start: e.start, end: e.end };
  }
}

const divides = (t: Term): boolean => (t.k === 'math' && (t.op === 'div' || divides(t.left) || divides(t.right))) || ((t.k === 'minus' || t.k === 'convert') && divides(t.x));

/** The same calculation with decimals. */
function asReal(t: Term, type: string): Term {
  if (type === 'real') return t;
  if (t.k === 'math') return { ...t, type: 'real', left: asReal(t.left, type), right: asReal(t.right, type) };
  if (t.k === 'minus') return { ...t, type: 'real', x: asReal(t.x, type) };
  return { k: 'convert', from: type, to: 'real', x: t };
}

/** Does the value depend on the record that the search looks at? */
function usesColumn(e: Expr): boolean {
  if (e.k === 'column' || e.k === 'columnById') return true;
  const inside = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(inside);
    return typeof v === 'object' && v !== null && 'k' in v && 'start' in v && usesColumn(v as Expr);
  };
  return Object.entries(e).some(([key, v]) => key !== 'method' && key !== 'type' && key !== 'creator' && key !== 'inits' && inside(v));
}
