// Query, its data sources and ranges, and QueryRun: a search that the program puts together while it runs.

import { fetch, fieldNumber, fieldType, openCursor, rangeTest, type JoinKind, type QueryPlan, type Term } from '../data/query.ts';
import { decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { enumInfo, kindOf, RunError, unsupported, type Box, type Con, type Context, type Cursor, type Obj, type Rec, type Value } from '../runtime.ts';
import { ANYTYPE, BOOLEAN, INT, STR, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { classType, create, method, VOID } from './objects.ts';
import { recordOf, theTable } from './records.ts';

const { SortOrder, JoinMode, QueryFetchMode } = SYSTEM_ENUM;
const enumType = (name: string): Type => ({ k: 'enum', name });
const items = (v: Value): Obj[] => (v as Con).items as Obj[];
const empty = (): Con => ({ items: [] });

const DATASOURCE = classType('QueryBuildDataSource');
const RANGE = classType('QueryBuildRange');

// The variables of the objects:
// Query: data sources in their order, all companies
// QueryBuildDataSource: table, name, ranges, order (field, desc), parent, links (parent field, field), join mode, fetch mode, for update, query
// QueryBuildRange: field, value, data source
// QueryRun: query, cursor, records

function source(query: Obj, table: Value, name: Value | undefined, parent: Obj | null, context: Context): Obj {
  const made: Obj = {
    cls: 'QueryBuildDataSource',
    f: [theTable(table, context).id, name ?? `${theTable(table, context).name}_${items(query.f[0]).length + 1}`, empty(), empty(), parent, empty(), JoinMode.InnerJoin, null, false, query],
  };
  items(query.f[0]).push(made);
  return made;
}

function numbered(list: Obj[], n: Value, what: string): Obj {
  return list[(n as number) - 1] ?? unsupported(`${what} with the number ${n}`);
}

const QUERY: Builtin[] = [
  create('Query', [], 'A search that the program puts together.', () => [empty(), false]),
  { ...method('Query', 'addDataSource', params(['_table', INT], ['_name?', STR]), DATASOURCE, 'Adds a table: query.addDataSource(tableNum(CustTable)).', () => null), run: ([self, table, name], context) => {
    if (items((self as Obj).f[0]).length) unsupported('a second data source beside the first one. Use addDataSource of the first one');
    return source(self as Obj, table, name, null, context);
  } },
  method('Query', 'dataSourceCount', [], INT, 'Counts the tables.', (f) => items(f[0]).length),
  method('Query', 'dataSourceNo', params(['_number', INT]), DATASOURCE, 'Gives a data source. The first one is 1.', (f, [n]) => numbered(items(f[0]), n, 'dataSourceNo')),
  method('Query', 'dataSourceTable', params(['_table', INT]), DATASOURCE, 'Gives the first data source of a table.', (f, [table]) => items(f[0]).find((d) => d.f[0] === table) ?? null),
  method('Query', 'allowCrossCompany', params(['_value?', BOOLEAN]), BOOLEAN, 'With true, the query finds the records of all companies.', (f, [on]) => (on === undefined ? f[1] : (f[1] = on))),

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
  method('QueryBuildRange', 'field', [], INT, 'Gives the number of the field.', (f) => f[0]),
];

// ---- running it

const KINDS: [number, JoinKind][] = [[JoinMode.InnerJoin, 'inner'], [JoinMode.OuterJoin, 'outer'], [JoinMode.ExistsJoin, 'exists'], [JoinMode.NoExistsJoin, 'notexists']];

function build(query: Obj, context: Context): { plan: QueryPlan; records: Rec[] } {
  const sources = items(query.f[0]);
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
      if (parent !== i - 1) unsupported('two data sources below the same one');
      if ((f[6] === JoinMode.InnerJoin || f[6] === JoinMode.OuterJoin) && f[7] !== QueryFetchMode.One2One) unsupported('a joined data source without fetchMode(QueryFetchMode::One2One)');
      if (!(f[5] as Con).items.length) unsupported('a joined data source without addLink');
      for (const link of items(f[5])) {
        const [above, id] = (link as unknown as Con).items;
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
      plan.order.push({ source: i, at: fieldNumber(table, id), desc: desc as boolean });
    }
  });
  return { plan, records };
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
  create('QueryRun', [{ name: '_query', type: classType('Query') }], 'Runs a query: while (queryRun.next())', ([query]) => {
    if (query === null) throw new RunError('QueryRun needs a query, but this one is null.');
    return [query, null, null];
  }),
  method('QueryRun', 'next', [], BOOLEAN, 'Reads the next record.', (f, _, context) => {
    if (f[1] === null) {
      const { plan, records } = build(f[0] as Obj, context);
      f[1] = openCursor(plan, [], records, context);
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
  helper('valueEmptyString', [], 'Gives the range for an empty text.', () => '""'),
];
