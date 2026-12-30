// Query, its data sources and ranges, and QueryRun: a search that the program puts together while it runs.

import { fetch, fieldNumber, fieldType, openCursor, rangeTest, type Aggregate, type JoinKind, type QueryPlan, type Term } from '../data/query.ts';
import { decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { aKind, enumInfo, isCon, isObj, kindOf, RunError, there, unsupported, type Box, type Con, type Context, type Cursor, type Obj, type Rec, type Value } from '../runtime.ts';
import { RELATIONS } from '../practice/relations.ts';
import { fieldId, RECID, type TableCode } from '../tables.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, DATE, INT, INT64, STR, UTCDATETIME, type Type } from '../types.ts';
import { inParts, params, type Builtin } from './builtin.ts';
import { classType, create, method, VOID } from './objects.ts';
import { recordOf, theTable } from './records.ts';

const { SortOrder, JoinMode, OrderMode, QueryFetchMode, SelectionField } = SYSTEM_ENUM;
const enumType = (name: string): Type => ({ k: 'enum', name });
const items = (v: Value): Obj[] => (v as Con).items as Obj[];
const empty = (): Con => ({ items: [] });

const DATASOURCE = classType('QueryBuildDataSource');
const RANGE = classType('QueryBuildRange');

// The variables of the objects:
// Query: data sources in their order, all companies, first and last moment of the validity periods with their type
// QueryBuildDataSource: table, name, ranges, order (field, desc), parent, links (parent field, field), join mode, fetch mode, for update, query,
//   enabled, first only, order mode, group by (fields), selection (field, function), relations of the tables
// QueryBuildRange: field, value, data source
// QueryRun: query, cursor, records

function source(query: Obj, table: Value, name: Value | undefined, parent: Obj | null, context: Context): Obj {
  const made: Obj = {
    cls: 'QueryBuildDataSource',
    f: [theTable(table, context).id, name ?? `${theTable(table, context).name}_${items(query.f[0]).length + 1}`, empty(), empty(), parent, empty(), JoinMode.InnerJoin, null, false, query, true, false, OrderMode.OrderBy, empty(), empty(), false],
  };
  items(query.f[0]).push(made);
  return made;
}

function numbered(list: Obj[], n: Value, what: string): Obj {
  return list[(n as number) - 1] ?? unsupported(`${what} with the number ${n}`);
}

/**
 * The container of pack has no form that a source describes, so only a new Query or QueryRun can read it.
 * Inside there are plain values: the place of a data source stands for the source itself.
 */
function packQuery(query: Obj, owner: 'Query' | 'QueryRun'): Con {
  const list = items(query.f[0]);
  const flat = (v: Value): Value => (typeof v === 'object' && v !== null && 'items' in v ? { items: v.items.map(flat) } : v);
  const sources = list.map(({ f }) => ({ items: f.map((v, i) => (i === 2 ? { items: items(v).map((r) => ({ items: r.f.slice() })) } : i === 4 ? (v === null ? -1 : list.indexOf(v as Obj)) : i === 9 ? null : flat(v))) }));
  return { items: [{ cls: owner, f: [query.f[1], flat(query.f[2]), { items: sources }] }], packed: owner };
}

function unpackQuery(c: Con, owner: 'Query' | 'QueryRun'): Obj {
  if (c.packed !== owner) unsupported(`new ${owner} with a container that does not come from ${owner}.pack`);
  const [crossCompany, moments, sources] = (c.items[0] as Obj).f;
  const flat = (v: Value): Value => (typeof v === 'object' && v !== null && 'items' in v ? { items: v.items.map(flat) } : v);
  const query: Obj = { cls: 'Query', f: [empty(), crossCompany, flat(moments)] };
  const list = items(query.f[0]);
  for (const entry of (sources as Con).items) {
    const f = (entry as Con).items.map((v, i) => (i === 2 ? { items: (v as Con).items.map((r): Obj => ({ cls: 'QueryBuildRange', f: (r as Con).items.slice() })) as Value[] } : flat(v)));
    f[4] = f[4] === -1 ? null : list[f[4] as number];
    f[9] = query;
    list.push({ cls: 'QueryBuildDataSource', f });
  }
  return query;
}

const QUERY: Builtin[] = [
  create('Query', params(['_packed?', CONTAINER]), 'A search that the program puts together. With the container of pack, it is the same search again.', ([packed]) => (packed === undefined ? [empty(), false, null] : unpackQuery(packed as Con, 'Query').f)),
  { ...method('Query', 'pack', [], CONTAINER, 'Puts the query into a container that new Query(...) can read.', () => null), run: ([self]) => packQuery(there(self), 'Query') },
  { ...method('Query', 'addDataSource', params(['_table', INT], ['_name?', STR]), DATASOURCE, 'Adds a table: query.addDataSource(tableNum(CustTable)).', () => null), run: ([self, table, name], context) => {
    if (items((self as Obj).f[0]).length) unsupported('a second data source beside the first one. Use addDataSource of the first one');
    return source(self as Obj, table, name, null, context);
  } },
  method('Query', 'dataSourceCount', [], INT, 'Counts the tables.', (f) => items(f[0]).length),
  method('Query', 'dataSourceNo', params(['_number', INT]), DATASOURCE, 'Gives a data source. The first one is 1.', (f, [n]) => numbered(items(f[0]), n, 'dataSourceNo')),
  method('Query', 'dataSourceTable', params(['_table', INT]), DATASOURCE, 'Gives the first data source of a table.', (f, [table]) => items(f[0]).find((d) => d.f[0] === table) ?? null),
  method('Query', 'allowCrossCompany', params(['_value?', BOOLEAN]), BOOLEAN, 'With true, the query finds the records of all companies.', (f, [on]) => (on === undefined ? f[1] : (f[1] = on))),

  ...([['AsOfDate', 'DateRange', DATE, 'day'], ['AsOfDateTime', 'DateTimeRange', UTCDATETIME, 'moment']] as const).flatMap(([one, two, type, word]) => [
    method('Query', `validTimeState${one}`, [{ name: '_asOf', type }], VOID, `The query finds the records that are valid at this ${word}.`, (f, [at]) => ((f[2] = { items: [at, at, type.k] }), null)),
    method('Query', `validTimeState${two}`, [{ name: '_from', type }, { name: '_to', type }], VOID, `The query finds the records that are valid at some ${word} between these two.`, (f, [from, to]) => ((f[2] = { items: [from, to, type.k] }), null)),
  ]),

  { ...method('QueryBuildDataSource', 'addDataSource', params(['_table', INT], ['_name?', STR]), DATASOURCE, 'Joins another table.', () => null), run: ([self, table, name], context) =>
    source((self as Obj).f[9] as Obj, table, name, self as Obj, context) },
  method('QueryBuildDataSource', 'table', [], INT, 'Gives the number of the table.', (f) => f[0]),
  method('QueryBuildDataSource', 'name', [], STR, 'Gives the name of the data source.', (f) => f[1]),
  method('QueryBuildDataSource', 'addRange', params(['_field', INT]), RANGE, 'Adds a condition for a field. Give it a value: addRange(...).value("a..b").', (f, [id], context) => {
    fieldNumber(theTable(f[0], context), id);
    const range: Obj = { cls: 'QueryBuildRange', f: [id, ''] };
    items(f[2]).push(range);
    return range;
  }),
  method('QueryBuildDataSource', 'findRange', params(['_field', INT]), RANGE, 'Gives the first condition for a field, or null.', (f, [id]) => items(f[2]).find((r) => r.f[0] === id) ?? null),
  method('QueryBuildDataSource', 'rangeCount', [], INT, 'Counts the conditions.', (f) => items(f[2]).length),
  method('QueryBuildDataSource', 'range', params(['_number', INT]), RANGE, 'Gives a condition. The first one is 1.', (f, [n]) => numbered(items(f[2]), n, 'range')),
  method('QueryBuildDataSource', 'clearRanges', [], VOID, 'Removes all conditions.', (f) => ((f[2] = empty()), null)),
  method('QueryBuildDataSource', 'addSortField', [...params(['_field', INT]), { name: '_direction', type: enumType('SortOrder'), optional: true }], VOID, 'Orders by a field.', (f, [id, direction], context) => {
    fieldNumber(theTable(f[0], context), id);
    (f[3] as Con).items.push({ items: [id, direction === SortOrder.Descending] });
    return null;
  }),
  method('QueryBuildDataSource', 'addOrderByField', [...params(['_field', INT]), { name: '_direction', type: enumType('SortOrder'), optional: true }], VOID, 'Orders by a field.', (f, [id, direction], context) => {
    fieldNumber(theTable(f[0], context), id);
    (f[3] as Con).items.push({ items: [id, direction === SortOrder.Descending] });
    return null;
  }),
  method('QueryBuildDataSource', 'addGroupByField', params(['_field', INT]), VOID, 'Gives one record per value of the field.', (f, [id], context) => {
    fieldNumber(theTable(f[0], context), id);
    (f[13] as Con).items.push(id);
    return null;
  }),
  method('QueryBuildDataSource', 'orderMode', [{ name: '_mode', type: enumType('OrderMode'), optional: true }], enumType('OrderMode'), 'With GroupBy, the fields of addSortField make groups.', (f, [mode]) => (mode === undefined ? f[12] : (f[12] = mode))),
  method('QueryBuildDataSource', 'addSelectionField', [...params(['_field', INT]), { name: '_selection', type: enumType('SelectionField'), optional: true }], VOID,
    'Reads a field, or a result such as SelectionField::Sum.', (f, [id, fn = SelectionField.Database], context) => {
      fieldNumber(theTable(f[0], context), id);
      (f[14] as Con).items.push({ items: [id, fn] });
      return null;
    }),
  method('QueryBuildDataSource', 'relations', params(['_relations?', BOOLEAN]), BOOLEAN, 'With true, the tables are joined over the fields that belong together. The playground knows these for the practice tables.', (f, [on]) => (on === undefined ? f[15] : (f[15] = on))),
  method('QueryBuildDataSource', 'enabled', params(['_enabled?', BOOLEAN]), BOOLEAN, 'With false, the query leaves out this table and those below it.', (f, [on]) => (on === undefined ? f[10] : (f[10] = on))),
  method('QueryBuildDataSource', 'firstOnly', params(['_firstOnly?', BOOLEAN]), BOOLEAN, 'With true, the query gives at most one record.', (f, [on]) => (on === undefined ? f[11] : (f[11] = on))),
  method('QueryBuildDataSource', 'firstFast', params(['_firstFast', BOOLEAN]), BOOLEAN, 'Asks for the first records quickly. It does not change the result.', (_, [on]) => on),
  method('QueryBuildDataSource', 'clearLinks', [], VOID, 'Removes what addLink added.', (f) => ((f[5] = empty()), null)),
  method('QueryBuildDataSource', 'sortClear', [], VOID, 'Removes the order.', (f) => ((f[3] = empty()), null)),
  method('QueryBuildDataSource', 'parentDataSource', [], DATASOURCE, 'Gives the data source above this one, or null.', (f) => f[4]),
  method('QueryBuildDataSource', 'addLink', params(['_parentField', INT], ['_field', INT]), VOID, 'Says which field of the table above belongs to which field of this one.', (f, [above, id], context) => {
    const parent = (f[4] as Obj | null) ?? unsupported('addLink for the first data source');
    fieldNumber(theTable(parent.f[0], context), above);
    fieldNumber(theTable(f[0], context), id);
    (f[5] as Con).items.push({ items: [above, id] });
    return null;
  }),
  method('QueryBuildDataSource', 'joinMode', [{ name: '_mode', type: enumType('JoinMode'), optional: true }], enumType('JoinMode'), 'Says how the table is joined.', (f, [mode]) => (mode === undefined ? f[6] : (f[6] = mode))),
  method('QueryBuildDataSource', 'fetchMode', [{ name: '_mode', type: enumType('QueryFetchMode') }], enumType('QueryFetchMode'), 'One2One joins the tables in one search.', (f, [mode]) => (f[7] = mode)),
  method('QueryBuildDataSource', 'update', params(['_update', BOOLEAN]), BOOLEAN, 'With true, the records are read for update.', (f, [on]) => (f[8] = on)),

  method('QueryBuildRange', 'value', params(['_value?', STR]), STR, 'The condition, such as a or a,b or a..b or !a or >a or a*.', (f, [v]) => (v === undefined ? f[1] : (f[1] = v))),
  method('QueryBuildRange', 'status', [{ name: '_status' }], ANYTYPE, 'Says whether the user can see the condition. Only a form shows it.', (_, [v]) => v),
  method('QueryBuildRange', 'field', [], INT, 'Gives the number of the field.', (f) => f[0]),
];

// ---- running it

const FUNCTIONS: [number, Aggregate][] = [
  [SelectionField.Sum, 'sum'], [SelectionField.Avg, 'avg'], [SelectionField.Max, 'maxof'], [SelectionField.Min, 'minof'], [SelectionField.Count, 'count'],
];

function relation(above: TableCode, table: TableCode): Value[] | undefined {
  const id = (t: TableCode, name: string): number => (name === 'RecId' ? fieldId(RECID) : t.fields.find((f) => f.name === name)!.id);
  for (const [one, key, many, reference] of RELATIONS) {
    if (above.name === one && table.name === many) return [id(above, key), id(table, reference)];
    if (above.name === many && table.name === one) return [id(above, reference), id(table, key)];
  }
  return undefined;
}

const KINDS: [number, JoinKind][] = [[JoinMode.InnerJoin, 'inner'], [JoinMode.OuterJoin, 'outer'], [JoinMode.ExistsJoin, 'exists'], [JoinMode.NoExistsJoin, 'notexists']];

function build(query: Obj, context: Context): { plan: QueryPlan; params: Value[]; records: Rec[] } {
  const isOn = ({ f }: Obj): boolean => f[10] === true && (f[4] === null || isOn(f[4] as Obj));
  const sources = items(query.f[0]).filter(isOn);
  if (!sources.length) throw new RunError('This query has no data source.');
  const plan: QueryPlan = { sources: [], aggregates: [], group: [], order: [], companies: query.f[1] ? 'all' : 'current', forUpdate: false, pessimistic: false };
  const records = sources.map(({ f }) => {
    const record = recordOf(f[0], context);
    if (f[8]) record.b.forUpdate = true;
    return record;
  });
  sources.forEach(({ f }, i) => {
    const table = theTable(f[0], context);
    const terms: Term[] = [];
    if (i > 0) {
      const parent = sources.indexOf(f[4] as Obj);
      const isTest = (d: Obj): boolean => d.f[6] !== JoinMode.InnerJoin && d.f[6] !== JoinMode.OuterJoin;
      // One chain of tables gives the same records either way. Two tables below the same one do so only in one search.
      if (parent !== i - 1 && !isTest(sources[i]) && sources.some((d) => d !== sources[i] && d.f[4] === f[4] && !isTest(d)) && f[7] !== QueryFetchMode.One2One) {
        unsupported('two data sources below the same one without fetchMode(QueryFetchMode::One2One)');
      }
      if (f[7] === QueryFetchMode.One2Many) unsupported('fetchMode(QueryFetchMode::One2Many)');
      const known = f[15] ? relation(theTable(sources[parent].f[0], context), table) : undefined;
      const links = items(f[5]).map((link) => (link as unknown as Con).items);
      if (known) links.push(known);
      else if (f[15] && !links.length) unsupported(`relations(true) between ${theTable(sources[parent].f[0], context).name} and ${table.name}. Use addLink`);
      if (!links.length) unsupported('a joined data source without addLink or relations(true)');
      for (const [above, id] of links) {
        const at = fieldNumber(table, id);
        const aboveAt = fieldNumber(theTable(sources[parent].f[0], context), above);
        const type = fieldType(table, at).split(':')[0];
        if (type !== fieldType(theTable(sources[parent].f[0], context), aboveAt).split(':')[0]) unsupported('addLink between fields of different types');
        terms.push({ k: 'compare', op: '==', type, left: { k: 'field', source: i, at }, right: { k: 'field', source: parent, at: aboveAt } });
      }
    }
    // Two conditions for the same field: one of them must hold. For different fields: all of them.
    const byField = new Map<number, Term>();
    for (const { f: [id, value] } of items(f[2])) {
      if (value === '') continue;
      const at = fieldNumber(table, id);
      const type = fieldType(table, at);
      rangeTest(value as string, type, context.program);
      const term: Term = { k: 'range', x: { k: 'field', source: i, at }, type, text: value as string };
      const before = byField.get(at);
      byField.set(at, before ? { k: 'logic', op: '||', left: before, right: term } : term);
    }
    terms.push(...byField.values());
    plan.sources.push({
      join: i === 0 ? 'inner' : KINDS.find(([mode]) => mode === f[6])![1],
      where: terms.length ? terms.reduce((left, right) => ({ k: 'logic', op: '&&', left, right })) : undefined,
    });
    for (const entry of items(f[3])) {
      const [id, desc] = (entry as unknown as Con).items;
      const at = fieldNumber(table, id);
      if (f[12] === OrderMode.GroupBy) plan.group.push({ source: i, at });
      else plan.order.push({ source: i, at, desc: desc as boolean });
    }
    for (const id of (f[13] as Con).items) plan.group.push({ source: i, at: fieldNumber(table, id) });
    for (const entry of items(f[14])) {
      const [id, fn] = (entry as unknown as Con).items;
      const name = FUNCTIONS.find(([value]) => value === fn)?.[1];
      if (name) plan.aggregates.push({ source: i, at: fieldNumber(table, id), fn: name });
    }
    if (f[11]) plan.first = 1;
  });
  if (plan.aggregates.length || plan.group.length) {
    const wrong = plan.order.find((o) => !plan.group.some((g) => g.source === o.source && g.at === o.at));
    if (wrong) unsupported('a query with groups that is ordered by a field outside of them');
  }
  const params = (query.f[2] as Con | null)?.items ?? [];
  if (params.length) {
    plan.validTime = [0, 1];
    for (const { f } of sources) {
      const table = theTable(f[0], context);
      if (table.periods && table.periods.isDay !== (params[2] === 'date')) unsupported(`this method for ${table.name}, whose validity periods have the type ${table.periods.isDay ? 'date' : 'utcdatetime'}`);
    }
  }
  return { plan, params, records };
}

/** The text of a value in a range (conformance pG36). */
function rangeValue(v: Value, { program }: Context): string {
  switch (kindOf(v)) {
    case 'str':
      if (v === '') unsupported('an empty text in a range. Use SysQuery::valueEmptyString()');
      if (/[,*?!<>"\\()]|\.\./.test(v as string)) unsupported(`the text ${v} in a range, because it has a character with a meaning of its own`);
      return v as string;
    case 'int':
    case 'int64':
      return String(v);
    case 'real':
      return decToText(v as Dec);
    case 'enum': {
      const { e, v: number } = v as Box;
      const element = enumInfo(program, e!).elements.find((x) => x.value === number);
      return element && !element.numberUnknown ? String(number) : unsupported(`a value of the enum ${e} in queryValue, because its number is not known. Use enum2Symbol or the name in quotes`);
    }
    default:
      return unsupported(`${kindOf(v)} in a range`);
  }
}

const RUN: Builtin[] = [
  create('QueryRun', [{ name: '_query' }], 'Runs a query: while (queryRun.next()). The container of pack gives the same query again.', ([query]) => {
    if (query === null) throw new RunError('QueryRun needs a query, but this one is null.');
    if (isCon(query)) return [unpackQuery(query, 'QueryRun'), null, null];
    if (!isObj(query) || query.cls !== 'Query') unsupported(`new QueryRun with ${aKind(query)}. Give it a Query or the container of QueryRun.pack`);
    return [query, null, null];
  }),
  method('QueryRun', 'pack', [], CONTAINER, 'Puts the query into a container that new QueryRun(...) can read.', (f) => packQuery(f[0] as Obj, 'QueryRun')),
  inParts(method('QueryRun', 'next', [], BOOLEAN, 'Reads the next record.', () => null), function* ([self], context) {
    const { f } = there(self);
    if (f[1] === null) {
      const { plan, params: moments, records } = build(f[0] as Obj, context);
      f[1] = yield* openCursor(plan, moments, records, context);
      f[2] = { items: records };
    }
    return fetch(f[1] as Cursor, context);
  }),
  method('QueryRun', 'get', params(['_table', INT]), { k: 'record', name: 'Common', cls: -1 }, 'Gives the record of a table.', (f, [id], context) => {
    if (f[1] === null) unsupported('QueryRun.get before next');
    const at = items((f[0] as Obj).f[0]).findIndex((d) => d.f[0] === id);
    if (at < 0) throw new RunError(`This query does not read the table ${theTable(id, context).name}.`);
    return part(f, at);
  }),
  method('QueryRun', 'getNo', params(['_number', INT]), { k: 'record', name: 'Common', cls: -1 }, 'Gives the record of a data source. The first one is 1.', (f, [n]) => {
    if (f[1] === null || !(f[2] as Con).items[(n as number) - 1]) unsupported('QueryRun.getNo before next, or with this number');
    return part(f, (n as number) - 1);
  }),
  method('QueryRun', 'query', [], classType('Query'), 'Gives the query.', (f) => f[0]),
];

/** The program gets a record of its own, so that next does not change it. */
function part(f: Value[], at: number): Rec {
  const rec = (f[2] as Con).items[at] as Rec;
  return { cls: rec.cls, f: rec.f.slice(), b: { ...rec.b, cursor: undefined } };
}

const helper = (name: string, list: Builtin['params'], help: string, run: Builtin['run']): Builtin => ({ name, cls: 'SysQuery', params: list, returns: STR, help, run });

export const QUERIES: Builtin[] = [
  ...QUERY,
  ...RUN,
  { name: 'queryValue', global: true, params: params(['_value', ANYTYPE]), returns: STR, help: 'Gives the text of a value for a range.', run: ([v], context) => rangeValue(v, context) },
  helper('value', params(['_value', ANYTYPE]), 'Gives the text of a value for a range.', ([v], context) => rangeValue(v, context)),
  helper('range', params(['_from', ANYTYPE], ['_to', ANYTYPE]), 'Gives a range from one value to another: 1..2', ([a, b], context) => `${rangeValue(a, context)}..${rangeValue(b, context)}`),
  helper('valueNot', params(['_value', ANYTYPE]), 'Gives the range for all other values: !10', ([v], context) => `!${rangeValue(v, context)}`),
  helper('valueUnlimited', [], 'Gives the range for all values, an empty text.', () => ''),
  helper('valueNotEmptyString', [], 'Gives the range for all texts that are not empty.', () => '!""'),
  {
    name: 'findOrCreateDataSource', cls: 'SysQuery', params: [{ name: '_query', type: classType('Query') }, ...params(['_table', INT])], returns: DATASOURCE,
    help: 'Gives the data source of a table, and adds it when it is missing.',
    run: ([query, table], context) => {
      const found = items(there(query).f[0]).find((d) => d.f[0] === table);
      if (!found && items(there(query).f[0]).length) unsupported('findOrCreateDataSource for a second table');
      return found ?? source(there(query), table, undefined, null, context);
    },
  },
  {
    name: 'findOrCreateRange', cls: 'SysQuery', params: [{ name: '_dataSource', type: DATASOURCE }, ...params(['_field', INT])], returns: RANGE,
    help: 'Gives the condition for a field, and adds it when it is missing.',
    run: ([owner, id], context) => {
      const { f } = there(owner);
      fieldNumber(theTable(f[0], context), id);
      const found = items(f[2]).find((r) => r.f[0] === id);
      if (found) return found;
      const range: Obj = { cls: 'QueryBuildRange', f: [id, ''] };
      items(f[2]).push(range);
      return range;
    },
  },
  inParts({ name: 'countTotal', cls: 'SysQuery', params: [{ name: '_queryRun', type: classType('QueryRun') }], returns: INT64, help: 'Counts the records that a query finds.' }, function* ([run], context) {
    const { plan, params: moments, records } = build(there(run).f[0] as Obj, context);
    return BigInt((yield* openCursor(plan, moments, records, context)).rows.length);
  }),
  { name: 'queryRange', global: true, params: params(['_from', ANYTYPE], ['_to', ANYTYPE]), returns: STR, help: 'Gives a range from one value to another: 1..2', run: ([a, b], context) => `${rangeValue(a, context)}..${rangeValue(b, context)}` },
  { name: 'queryNotValue', global: true, params: params(['_value', ANYTYPE]), returns: STR, help: 'Gives the range for all other values: !10', run: ([v], context) => `!${rangeValue(v, context)}` },
  {
    name: 'queryRangeConcat', global: true, params: params(['_range', STR], ['_value', ANYTYPE]), returns: STR, help: 'Adds a value to a range: 10,20',
    run: ([range, v], context) => (range === '' ? rangeValue(v, context) : `${range},${rangeValue(v, context)}`),
  },
  {
    name: 'isPackedOk', cls: 'SysQuery', params: params(['_packed', CONTAINER]), returns: BOOLEAN, help: 'Says whether a container holds a packed query.',
    run: ([c]) => {
      const { packed, items: list } = c as Con;
      if (packed === 'Query' || packed === 'QueryRun') return true;
      // The programs of XppTools use it to find out whether there is a packed query at all.
      return list.length === 0 ? false : unsupported('SysQuery::isPackedOk with a container that holds something else');
    },
  },
  helper('valueEmptyString', [], 'Gives the range for an empty text.', () => '""'),
];
