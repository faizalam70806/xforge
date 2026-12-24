// Helper functions of the class Global, and what the system classes written in X++ need from the engine.

import { fieldNumber } from '../data/query.ts';
import { realTable } from '../data/store.ts';
import { addMonths, dateText, daysInMonth, MAX_DATE, weekDay, ymd } from '../dates.ts';
import { decAdd, decCompare, decDiv, decFromInt, decMul, decTruncate, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { FIRST_CLASS, FIRST_ENUM } from '../ids.ts';
import { enumInfo, Invoke, kindOf, RunError, unsupported, type Con, type Context, type Obj, type Rec, type Value } from '../runtime.ts';
import { SYSTEM_FIELDS } from '../tables.ts';
import { CONTAINER, DATE, INT, INT64, REAL, STR, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { classType, VOID } from './objects.ts';
import { theTable } from './records.ts';

const { DateFlags, Types } = SYSTEM_ENUM;
const enumType = (name: string): Type => ({ k: 'enum', name });
const COMMON: Type = { k: 'record', name: 'Common', cls: -1 };

function fn(name: string, list: Builtin['params'], returns: Builtin['returns'], help: string, run: Builtin['run']): Builtin {
  return { name, global: true, params: list, returns, help, run };
}

// ---- dates

function ofDate(name: string, help: string, run: (date: number) => number): Builtin {
  return fn(name, params(['_transDate', DATE]), DATE, help, ([d]) => (d === 0 ? unsupported(`${name} for the empty date`) : run(d as number)));
}

/** The first day of the month that lies so many months before or after the one of the date. */
function firstOf(date: number, months = 0): number {
  return addMonths(date - ymd(date).day + 1, months);
}
const quarterStart = (d: number): number => firstOf(d, -((ymd(d).month - 1) % 3));
const yearStart = (d: number): number => firstOf(d, 1 - ymd(d).month);

const DATES: Builtin[] = [
  ofDate('dateStartWk', 'Gives the Monday of the week.', (d) => d - weekDay(d) + 1),
  ofDate('dateEndWk', 'Gives the Sunday of the week.', (d) => d - weekDay(d) + 7),
  ofDate('dateStartMth', 'Gives the first day of the month.', (d) => firstOf(d)),
  ofDate('dateEndMth', 'Gives the last day of the month.', (d) => d - ymd(d).day + daysInMonth(ymd(d).year, ymd(d).month)),
  ofDate('dateStartQtr', 'Gives the first day of the quarter.', quarterStart),
  ofDate('dateEndQtr', 'Gives the last day of the quarter.', (d) => firstOf(quarterStart(d), 3) - 1),
  ofDate('dateStartYr', 'Gives 1 January of the year.', yearStart),
  ofDate('dateEndYr', 'Gives 31 December of the year.', (d) => firstOf(yearStart(d), 12) - 1),
  fn('dateMthFwd', params(['_transDate', DATE], ['_months', INT]), DATE, 'Moves a date by a number of months.', ([d, n]) =>
    (d === 0 ? unsupported('dateMthFwd for the empty date') : addMonths(d as number, n as number))),
  fn('dateMax', [], DATE, 'Gives the last date there is, 31 December 2154.', () => MAX_DATE),
  fn('maxDate', [], DATE, 'Gives the last date there is, 31 December 2154.', () => MAX_DATE),
  fn('date2StrUsr', [...params(['_date', DATE]), { name: '_flags', type: enumType('DateFlags'), optional: true }], STR, 'Turns a date into text the way the user likes it. In the playground that is the form of strFmt.',
    ([d, flags]) => (flags === undefined || flags === DateFlags.FormatAll || flags === DateFlags.None ? dateText(d as number) : unsupported('date2StrUsr with these flags'))),
];

// ---- numbers

/** The reference shows only positive numbers, so the others stop. */
function rounding(name: string, help: string, up: boolean): Builtin {
  return fn(name, params(['_value', REAL], ['_unit', REAL]), REAL, help, ([v, unit]) => {
    const [value, step] = [v as Dec, unit as Dec];
    if (value.m < 0n || step.m <= 0n) unsupported(`${name} with a negative number, or with a unit that is not positive`);
    const down = decMul(decFromInt(decTruncate(decDiv(value, step))), step);
    return up && decCompare(down, value) < 0 ? decAdd(down, step) : down;
  });
}

const NUMBERS: Builtin[] = [
  rounding('roundUp', 'Rounds up to a multiple of the unit: roundUp(2.1, 1) is 3.', true),
  rounding('roundDown', 'Rounds down to a multiple of the unit: roundDown(2.9, 1) is 2.', false),
  fn('minInt', [], INT, 'Gives the smallest int, -2147483648.', () => -2_147_483_648),
];

// ---- lists and containers

const typeFor = (v: Value): number => {
  const kind = kindOf(v);
  const found: Partial<Record<ReturnType<typeof kindOf>, number>> = {
    str: Types.String, int: Types.Integer, int64: Types.Int64, real: Types.Real, date: Types.Date, utcdatetime: Types.UtcDateTime, enum: Types.Enum, guid: Types.Guid,
    container: Types.Container, boolean: Types.Enum,
  };
  return found[kind] ?? unsupported(`a list of ${kind}`);
};

/** A List is its type, its elements and how often it changed. */
const listOf = (type: number, items: Value[]): Obj => ({ cls: 'List', f: [type, { items }, 0] });

const LISTS: Builtin[] = [
  fn('strSplit', params(['_string', STR], ['_delimiters', STR]), classType('List'), 'Cuts a text at each of the delimiters and gives a List.', ([text, delimiters]) => {
    const cuts = new Set(delimiters as string);
    if (!cuts.size) unsupported('strSplit without a delimiter');
    const parts = [''];
    for (const c of text as string) {
      if (cuts.has(c)) parts.push('');
      else parts[parts.length - 1] += c;
    }
    if (parts.includes('')) unsupported('strSplit when a part is empty');
    return listOf(Types.String, parts);
  }),
  fn('con2List', params(['_container', CONTAINER]), classType('List'), 'Gives the elements of a container as a List.', ([c]) => {
    const { items } = c as Con;
    if (!items.length) unsupported('con2List with an empty container');
    const type = typeFor(items[0]);
    if (items.some((v) => typeFor(v) !== type)) unsupported('con2List with elements of different types');
    return listOf(type, items.slice());
  }),
  fn('list2Con', [{ name: '_list', type: classType('List') }], CONTAINER, 'Puts the elements of a List into a container.', ([list]) => {
    if (list === null) throw new RunError('list2Con needs a List, but this one is null.');
    return { items: ((list as Obj).f[1] as Con).items.slice() };
  }),
];

// ---- records and names

const RECORDS: Builtin[] = [
  fn('buf2Buf', [{ name: '_from', type: COMMON }, { name: '_to', type: COMMON }], VOID, 'Copies the values of all fields, except those of the system, into another record of the same table.', ([a, b], { program }) => {
    const [from, to] = [a as Rec, b as Rec];
    if (from.cls !== to.cls) unsupported('buf2Buf with records of two tables. Use buf2BufByName');
    realTable(program, from);
    from.f.forEach((v, i) => i >= SYSTEM_FIELDS.length && (to.f[i] = v));
    return null;
  }),
  fn('buf2BufByName', [{ name: '_from', type: COMMON }, { name: '_to', type: COMMON }], VOID, 'Copies the fields that have the same name and type in both tables.', ([a, b], { program }) => {
    const [from, to] = [a as Rec, b as Rec];
    const [source, target] = [realTable(program, from), realTable(program, to)];
    source.fields.forEach((field, i) => {
      const at = target.fields.findIndex((f) => f.name.toLowerCase() === field.name.toLowerCase());
      if (at < 0) return;
      if (target.fields[at].type.split(':')[0] !== field.type.split(':')[0]) unsupported(`buf2BufByName for the field ${field.name}, whose type differs`);
      to.f[SYSTEM_FIELDS.length + at] = from.f[SYSTEM_FIELDS.length + i];
    });
    return null;
  }),
  fn('exceptionTextFallThrough', [], VOID, 'Marks a catch that does nothing on purpose.', () => null),
  fn('enum2Symbol', params(['_enumId', INT], ['_value', INT]), STR, 'Gives the name of an element: enum2Symbol(enumNum(NoYes), 1).', ([id, value], context) => {
    const info = enumById(id, context);
    return info.elements.find((e) => e.value === value && !e.numberUnknown)?.name ?? unsupported(`enum2Symbol for the number ${value} of ${info.name}`);
  }),
  { name: 'tableId2PName', params: params(['_tableId', INT]), returns: STR, help: 'Gives the label of a table.', run: ([id], context) => theTable(id, context).label },
  {
    name: 'fieldId2PName', params: params(['_tableId', INT], ['_fieldId', INT]), returns: STR, help: 'Gives the label of a field.',
    run: ([id, field], context) => {
      const table = theTable(id, context);
      return table.fields[fieldNumber(table, field) - SYSTEM_FIELDS.length]?.label ?? unsupported('fieldId2PName for a field of the system');
    },
  },
  {
    name: 'indexName2Id', params: params(['_tableId', INT], ['_name', STR]), returns: INT, help: 'Gives the number of an index.',
    run: ([id, name], context) => {
      const at = theTable(id, context).indexes.findIndex((x) => x.name.toLowerCase() === (name as string).toLowerCase());
      return at < 0 ? unsupported(`indexName2Id for ${name}`) : at + 1;
    },
  },
  {
    name: 'indexId2Name', params: params(['_tableId', INT], ['_indexId', INT]), returns: STR, help: 'Gives the name of an index.',
    run: ([id, index], context) => theTable(id, context).indexes[(index as number) - 1]?.name ?? unsupported(`indexId2Name for the number ${index}`),
  },
];

export function enumById(id: Value, { program }: Context): ReturnType<typeof enumInfo> {
  const name = Object.keys(program.enums)[(id as number) - FIRST_ENUM];
  return name === undefined ? unsupported(`the enum with the number ${id}`) : enumInfo(program, name);
}

// ---- what the system classes written in X++ use. The editor does not suggest these.

function tool(name: string, list: Builtin['params'], returns: Type, help: string, run: Builtin['run']): Builtin {
  return { name, cls: 'PlaygroundTools', params: list, returns, help, run, elements: true };
}

const classAt = (name: string, { program }: Context): Context['program']['classes'][number] =>
  program.classes.find((c) => !c.table && c.name.toLowerCase() === name.toLowerCase()) ?? unsupported(`the class ${name || '""'} in this place`);

const TOOLS: Builtin[] = [
  tool('seed', [], INT64, 'Gives a number to start random numbers with.', (_, { host }) => BigInt(Math.floor((host.now?.() ?? Date.now()) % 2_147_483_647)) + BigInt(Math.floor(Math.random() * 1000))),
  tool('description', params(['_classId', INT]), STR, 'Gives what the static method description of a class returns, or its name.', ([id], { program }) => {
    const cls = program.classes[(id as number) - FIRST_CLASS] ?? unsupported('the description of a class of the system');
    const target = cls.statics.description;
    if (target === undefined) return cls.name;
    throw new Invoke(target, []);
  }),
  tool('split', params(['_text', STR], ['_separator', STR]), CONTAINER, 'Cuts a text at each separator.', ([text, separator]) => ({ items: (text as string).split(separator as string) })),
  tool('parameters', params(['_className', STR], ['_methodName', STR]), CONTAINER, 'Gives the name and class of each parameter of a service method.', ([cls, name], context) => {
    const { about } = classAt(cls as string, context);
    const list = about.parameters[(name as string).toLowerCase()] ?? unsupported(`the class ${cls} without a method ${name || '""'}`);
    return { items: list.map((p) => ({ items: [p.name, p.cls ?? unsupported(`the parameter ${p.name} of ${cls}.${name}, which is no data contract`)] })) };
  }),
  tool('members', params(['_classId', INT]), CONTAINER, 'Gives the data members of a contract.', ([id], { program }) => ({
    items: program.classes[(id as number) - FIRST_CLASS].about.members.map((m) => ({ items: [m.method, m.type, m.label, m.help] })),
  })),
];

export const GLOBALS: Builtin[] = [...DATES, ...NUMBERS, ...LISTS, ...RECORDS, ...TOOLS];
