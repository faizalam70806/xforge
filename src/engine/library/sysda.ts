// What the SysDa classes need from the engine: their objects become the plan of a search. The classes themselves are in system/sysda.ts.

import { changeRecords, type ChangePlan } from '../data/change.ts';
import { fetch, fieldType, openCursor, type Aggregate, type JoinKind, type QueryPlan, type Term } from '../data/query.ts';
import { realTable } from '../data/store.ts';
import type { BinaryOp } from '../ast.ts';
import type { Program } from '../bytecode.ts';
import { aKind, enumInfo, fromAny, isBox, isCon, kindOf, RunError, unsupported, type Con, type Context, type Cursor, type Obj, type Rec, type Value } from '../runtime.ts';
import { SYSTEM_FIELDS, type TableCode } from '../tables.ts';
import { BOOLEAN, STR, type Type } from '../types.ts';
import { inParts, params, type Builtin } from './builtin.ts';
import { classType, VOID } from './objects.ts';

const OBJECT = classType('Object');

/** A part of a condition, with the key of its type. */
interface Typed {
  term: Term;
  type: string;
}

const JOINS: Record<string, JoinKind> = { InnerJoin: 'inner', OuterJoin: 'outer', ExistsJoin: 'exists', NotExistsJoin: 'notexists' };
const LIMITS: Record<string, number | undefined> = { None: undefined, FirstOnly1: 1, FirstOnly10: 10, FirstOnly100: 100, FirstOnly1000: 1000 };
/** Hints that would change what a program sees, and that nothing here follows. The others only help the database. */
const REFUSED = ['reverseHint', 'generateOnlyHint', 'noFetchHint'];
const NUMBERS = ['int', 'int64', 'real'];
const plain = (type: string): string => type.split(':')[0];

class Builder {
  readonly plan: QueryPlan = { sources: [], aggregates: [], group: [], order: [], companies: 'current', forUpdate: false, pessimistic: false };
  readonly params: Value[] = [];
  readonly buffers: Rec[] = [];
  private readonly program: Program;

  constructor(program: Program) {
    this.program = program;
  }

  get(o: Obj, name: string): Value {
    return o.f[this.program.classes[o.cls as number].variables.findIndex((v) => v.name === name)];
  }

  object(o: Obj, name: string, what: string): Obj {
    const found = this.get(o, name);
    if (found === null) throw new RunError(`${what} is null.`);
    return found as Obj;
  }

  /** The list that add fills: a word that says what it is, and a name or a value. */
  private parts(o: Obj, name: string): [string, Value][] {
    const parts = this.get(this.get(o, name) as Obj, 'playgroundParts') as Obj;
    return (parts.f[1] as Con).items.map((v) => (v as Con).items as [string, Value]);
  }

  private nameOf(enumName: string, value: Value): string {
    return enumInfo(this.program, enumName).elements.find((e) => e.value === value)!.name;
  }

  private field(table: TableCode, name: Value): number {
    const key = String(name).toLowerCase();
    const own = table.fields.findIndex((f) => f.name.toLowerCase() === key);
    const at = own >= 0 ? own + SYSTEM_FIELDS.length : SYSTEM_FIELDS.findIndex((f) => f.name.toLowerCase() === key);
    if (at < 0) throw new RunError(`The table ${table.name} has no field ${name}.`);
    return at;
  }

  private param(v: Value): Term {
    return { k: 'param', at: this.params.push(v) - 1 };
  }

  private value(v: Value): Typed {
    if (isBox(v) && v.t === 'enum') return { term: this.param(v.v), type: `enum:${v.e}` };
    const type = kindOf(v);
    if (!['str', 'int', 'int64', 'real', 'boolean', 'date', 'utcdatetime', 'guid'].includes(type)) unsupported(`${aKind(v)} in a SysDaValueExpression at this place`);
    return { term: this.param(fromAny(v, type, this.program)), type };
  }

  /** The type of an enum has a number in the database. Not all numbers are known. */
  private asNumber({ term, type }: Typed): Typed {
    if (plain(type) !== 'enum') return { term, type };
    const info = enumInfo(this.program, type.slice(5));
    if (info.elements.some((e) => e.numberUnknown)) unsupported(`${info.name} beside a number in a SysDa expression, because the numbers of this enum are not known`);
    return { term: { k: 'convert', from: type, to: 'int', x: term }, type: 'int' };
  }

  /** Both sides with the same type. X++ would not compile some pairs, and SysDa leaves them to the program: nobody knows what they give. */
  private pair(left: Typed, right: Typed, what: string): { left: Term; right: Term; type: string } {
    const no = (): never => unsupported(`${what} with the types ${plain(left.type)} and ${plain(right.type)}`);
    let [a, b] = [left, right];
    if (plain(a.type) === 'enum' && a.type.toLowerCase() === b.type.toLowerCase()) return { left: a.term, right: b.term, type: 'enum' };
    if (plain(a.type) === 'enum' || plain(b.type) === 'enum') {
      if (![a, b].some((x) => plain(x.type) === 'int')) no();
      [a, b] = [this.asNumber(a), this.asNumber(b)];
    }
    const [x, y] = [plain(a.type), plain(b.type)];
    if (x === y) return { left: a.term, right: b.term, type: x };
    if (!NUMBERS.includes(x) || !NUMBERS.includes(y)) return no();
    const type = NUMBERS[Math.max(NUMBERS.indexOf(x), NUMBERS.indexOf(y))];
    const as = (t: Typed): Term => (plain(t.type) === type ? t.term : { k: 'convert', from: plain(t.type), to: type, x: t.term });
    return { left: as(a), right: as(b), type };
  }

  /** The value for a field, as update_recordset and insert_recordset would store it. */
  valueFor(target: string, given: Typed, what: string): Term {
    const { type } = this.pair({ term: given.term, type: target }, given, what);
    if (plain(target) !== 'enum' && type !== plain(target)) unsupported(`${what} with the types ${plain(target)} and ${plain(given.type)}`);
    if (plain(target) === plain(given.type) && plain(target) !== 'str') return given.term;
    return { k: 'convert', from: plain(given.type) === 'str' ? 'str' : given.type, to: target, x: given.term };
  }

  expression(o: Obj): Typed {
    const kind = this.get(o, 'playgroundKind') as string;
    const side = (name: string): Obj => this.object(o, name, 'A part of a SysDa expression');
    switch (kind) {
      case 'field': {
        const table = this.get(o, 'playgroundTable') as Rec;
        const source = this.buffers.indexOf(table);
        const code = realTable(this.program, table);
        if (source < 0) unsupported(`a SysDaFieldExpression for ${code.name} at a place where the search has not read this table yet. Put the condition into the query object of the table that is joined last`);
        const at = this.field(code, this.get(o, 'playgroundValue'));
        return { term: { k: 'field', source, at }, type: fieldType(code, at) };
      }
      case 'value':
        return this.value(this.get(o, 'playgroundValue'));
      case 'not': {
        const x = this.expression(side('playgroundLeft'));
        return x.type === 'boolean' ? { term: { k: 'not', x: x.term }, type: 'boolean' } : unsupported('SysDaNotExpression for something that is no condition');
      }
      case 'in':
        return this.within(this.expression(side('playgroundLeft')), side('playgroundRight'));
    }
    const [left, right] = [this.expression(side('playgroundLeft')), this.expression(side('playgroundRight'))];
    const what = `a SysDa expression with ${kind}`;
    switch (kind) {
      case '&&':
      case '||':
        if (left.type !== 'boolean' || right.type !== 'boolean') unsupported(`${what} between parts that are no conditions`);
        return { term: { k: 'logic', op: kind, left: left.term, right: right.term }, type: 'boolean' };
      case 'like':
        if (plain(left.type) !== 'str' || plain(right.type) !== 'str') unsupported(`${what} with the types ${plain(left.type)} and ${plain(right.type)}`);
        return { term: { k: 'like', left: left.term, right: right.term }, type: 'boolean' };
      case '+':
      case '-':
      case '*':
      case '/':
      case 'mod': {
        const both = this.pair(left, right, what);
        if (!NUMBERS.includes(both.type)) unsupported(`${what} with the types ${plain(left.type)} and ${plain(right.type)}`);
        if (kind === '/' && both.type !== 'real') unsupported('SysDaDivideExpression with whole numbers');
        if (kind === 'mod' && both.type === 'real') unsupported('SysDaModExpression with a real');
        return { term: { k: 'math', op: kind === '/' ? 'div' : kind, type: both.type, left: both.left, right: both.right }, type: both.type };
      }
    }
    const both = this.pair(left, right, what);
    if ((both.type === 'guid' || both.type === 'boolean') && !['==', '!='].includes(kind)) unsupported(`${what} for the type ${both.type}`);
    return { term: { k: 'compare', op: kind as BinaryOp, ...both }, type: 'boolean' };
  }

  /** Microsoft's page gives it the container of Array.pack, the code of the interpreter a container with the values. */
  private within(x: Typed, right: Obj): Typed {
    const given = this.get(right, 'playgroundKind') === 'value' ? this.get(right, 'playgroundValue') : null;
    if (!isCon(given) || (given.packed && given.packed !== 'Array')) return unsupported('SysDaInExpression without a container or Array.pack on the right side');
    const list = given.packed ? ((given.items[0] as Obj).f[1] as Con).items : given.items;
    const type = plain(x.type) === 'str' ? 'str' : x.type;
    const items = list.map((v) => {
      const entry = this.value(v);
      if (plain(entry.type) !== plain(type) && !(plain(type) === 'enum' && entry.type === 'int')) unsupported(`SysDaInExpression with the types ${plain(type)} and ${plain(entry.type)}`);
      if (entry.type === 'int' && plain(type) === 'enum') this.asNumber(x);
      return fromAny(v, type, this.program);
    });
    return { term: { k: 'in', x: x.term, at: this.params.push({ items: items.map((v) => (plain(type) === 'enum' ? { t: 'enum', e: type.slice(5), v } : v)) as Value[] }) - 1, type }, type: 'boolean' };
  }

  private condition(o: Obj): Term | undefined {
    const where = this.get(o, 'playgroundWhere') as Obj | null;
    if (!where) return undefined;
    const { term, type } = this.expression(where);
    return type === 'boolean' ? term : unsupported('a whereClause that is no condition');
  }

  private add(table: Value, what: string): { source: number; code: TableCode } {
    const buffer = table as Rec;
    if (this.buffers.includes(buffer)) unsupported(`the same variable twice in ${what}`);
    return { source: this.buffers.push(buffer) - 1, code: realTable(this.program, buffer) };
  }

  /** A query object with everything that is joined to it. Gives back the values of the projection for an insert. */
  query(first: Obj, forInsert = false): Typed[] {
    const values: Typed[] = [];
    let join: JoinKind = 'inner';
    for (let o: Obj | null = first; o; o = this.get(o, 'playgroundJoined') as Obj | null) {
      const { source, code } = this.add(this.get(o, 'playgroundTable'), 'a SysDa query');
      for (const hint of REFUSED) if (this.get(o, hint)) unsupported(`the ${hint} of a SysDaQueryObject`);
      const fields: number[] = [];
      let hasValue = false;
      for (const [kind, name] of this.parts(o, 'playgroundProjection')) {
        if (kind === 'value') {
          hasValue = true;
          values.push(this.value(name));
          continue;
        }
        const at = this.field(code, name);
        if (kind === 'field') {
          fields.push(at);
          values.push({ term: { k: 'field', source, at }, type: fieldType(code, at) });
        } else this.plan.aggregates.push({ source, at, fn: kind as Aggregate });
      }
      if (hasValue && !forInsert) unsupported('addValue in the projection of a search');
      this.plan.sources.push({ join, fields: fields.length ? fields : undefined, where: this.condition(o) });
      for (const [, name] of this.parts(o, 'playgroundGroup')) this.plan.group.push({ source, at: this.field(code, name) });
      for (const [kind, name] of this.parts(o, 'playgroundOrder')) this.plan.order.push({ source, at: this.field(code, name), desc: kind === 'down' });
      const limit = LIMITS[this.nameOf('SysDaFirstOnlyHint', this.get(o, 'firstOnlyHint'))];
      if (limit && source > 0) unsupported('firstOnlyHint of a joined SysDaQueryObject');
      if (limit) this.plan.first = limit;
      if (['forUpdateHint', 'optimisticLockHint', 'pessimisticLockHint'].some((hint) => this.get(o!, hint))) {
        if (source > 0) unsupported('forUpdateHint and the hints for locks of a joined SysDaQueryObject');
        this.plan.forUpdate = true;
        this.plan.pessimistic = this.get(o, 'pessimisticLockHint') as boolean;
      }
      join = JOINS[this.nameOf('SysDaJoinKind', this.get(o, 'playgroundJoinKind'))];
    }
    const { group, aggregates, order } = this.plan;
    if (group.length || aggregates.length) {
      if (forInsert) unsupported('totals and groups in the query of a SysDaInsertObject');
      if (order.some((x) => !group.some((g) => g.source === x.source && g.at === x.at))) unsupported('a SysDa query with groups that is ordered by a field outside of them');
    }
    return values;
  }

  search(o: Obj): void {
    this.query(this.object(o, 'playgroundQuery', 'The query of this SysDaSearchObject'));
    const company = this.get(o, 'playgroundCompany') as Obj | null;
    if (company) {
      const list = this.get(company, 'playgroundCompanies') as Con;
      this.plan.companies = list.items.length ? this.params.push(list) - 1 : 'all';
    }
    const period = this.get(o, 'playgroundPeriod') as Obj | null;
    if (!period) return;
    const moments = [this.get(period, 'playgroundFrom'), this.get(period, 'playgroundTo')].map((v) => this.value(v));
    for (const buffer of this.buffers) {
      const { periods, name } = realTable(this.program, buffer);
      if (periods && periods.isDay !== (moments[0].type === 'date')) unsupported(`validTimeState with the type ${moments[0].type} for ${name}, whose validity periods have the type ${periods.isDay ? 'date' : 'utcdatetime'}`);
    }
    this.plan.validTime = moments.map(({ term }) => (term as Extract<Term, { k: 'param' }>).at) as [number, number];
  }

  change(kind: ChangePlan['kind'], o: Obj): ChangePlan {
    const change: ChangePlan = { kind, fields: [], values: [] };
    if (kind === 'insert') {
      const target = this.get(o, 'playgroundTable') as Rec;
      const code = realTable(this.program, target);
      change.fields = this.parts(o, 'playgroundFields').map(([, name]) => this.stored(code, name));
      const values = this.query(this.object(o, 'playgroundQuery', 'The query of this SysDaInsertObject'), true);
      if (values.length !== change.fields.length) throw new RunError(`This SysDaInsertObject has ${change.fields.length} fields, but its query gives ${values.length}.`);
      if (this.buffers.includes(target)) unsupported('the same variable as target and source of a SysDaInsertObject');
      change.values = values.map((v, i) => this.valueFor(fieldType(code, change.fields[i]), v, `a value for ${code.name}.${this.nameAt(code, change.fields[i])}`));
      this.buffers.unshift(target);
      return change;
    }
    if (kind === 'delete') {
      this.query(this.object(o, 'playgroundQuery', 'The query of this SysDaDeleteObject'));
      if (this.plan.aggregates.length || this.plan.group.length || this.plan.first || this.plan.order.length) unsupported('a SysDaDeleteObject whose query has an order, groups, totals or firstOnlyHint');
      return change;
    }
    // An update has no projection, and its joined tables are query objects.
    const { code } = this.add(this.get(o, 'playgroundTable'), 'a SysDaUpdateObject');
    this.plan.sources.push({ join: 'inner', where: this.condition(o) });
    const joined = this.get(o, 'playgroundJoined') as Obj | null;
    if (joined) {
      this.query(joined);
      this.plan.sources[1].join = JOINS[this.nameOf('SysDaJoinKind', this.get(o, 'playgroundJoinKind'))];
      if (this.plan.aggregates.length || this.plan.group.length || this.plan.first || this.plan.order.length) unsupported('a SysDaUpdateObject whose joined query has an order, groups, totals or firstOnlyHint');
    }
    const settings = this.get(o, 'playgroundSettings') as Obj;
    const terms = ((this.get(settings, 'playgroundTerms') as Obj).f[1] as Con).items as Obj[];
    this.parts(o, 'playgroundSettings').forEach(([, name], i) => {
      const at = this.stored(code, name);
      change.fields.push(at);
      if (terms[i] === null) throw new RunError(`The expression for ${name} is null.`);
      change.values.push(this.valueFor(fieldType(code, at), this.expression(terms[i]), `a value for ${code.name}.${name}`));
    });
    if (!change.fields.length) unsupported('a SysDaUpdateObject without a settingClause');
    return change;
  }

  private nameAt(code: TableCode, at: number): string {
    return code.fields[at - SYSTEM_FIELDS.length].name;
  }

  private stored(code: TableCode, name: Value): number {
    const at = this.field(code, name);
    return at < SYSTEM_FIELDS.length ? unsupported(`a value for the field ${SYSTEM_FIELDS[at].name}, which the system fills`) : at;
  }
}

const tool = (name: string, list: Builtin['params'], returns: Type, help: string): Omit<Builtin, 'run' | 'steps'> => ({ name, cls: 'PlaygroundTools', params: list, returns, help });

export const SYSDA: Builtin[] = [
  { ...tool('refuse', params(['_what', STR]), VOID, 'Says that something is not supported yet.'), run: ([what]) => unsupported(what as string) },
  inParts(tool('sysDaNext', params(['_searchObject', OBJECT]), BOOLEAN, 'Reads the next record of a SysDaSearchObject.'), function* ([o], context: Context) {
    if (o === null) throw new RunError('The search object is null.');
    const at = context.program.classes[(o as Obj).cls as number].variables.findIndex((v) => v.name === 'playgroundCursor');
    let cursor = (o as Obj).f[at] as Cursor | null;
    if (!cursor) {
      const builder = new Builder(context.program);
      builder.search(o as Obj);
      cursor = yield* openCursor(builder.plan, builder.params, builder.buffers, context);
      (o as Obj).f[at] = cursor;
    } else if (cursor.buffers[0].b.cursor !== cursor) unsupported('another select into the variable of a SysDaSearchObject before its search is over');
    return fetch(cursor, context);
  }),
  inParts(tool('sysDaChange', params(['_kind', STR], ['_object', OBJECT]), VOID, 'Runs a SysDa statement that changes records.'), function* ([kind, o], context: Context) {
    if (o === null) throw new RunError(`The object for this ${kind} is null.`);
    const builder = new Builder(context.program);
    const change = builder.change(kind as ChangePlan['kind'], o as Obj);
    const single = yield* changeRecords(change, builder.plan, builder.params, builder.buffers, context);
    if (single.length) unsupported(`a SysDa statement for ${realTable(context.program, builder.buffers[0]).name}, which has its own method ${kind} or a handler for it. Use ${{ insert: 'insert_recordset', update: 'update_recordset', delete: 'delete_from' }[kind as ChangePlan['kind']]}`);
    return null;
  }),
];
