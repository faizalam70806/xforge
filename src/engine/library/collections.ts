// Array, List, Map, Set, Struct and what walks through them. An object keeps its elements as plain data in f.

import { decCompare, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import {
  aKind, compareText, element as ownRecord, isObj, kindOf, RunError, there, unsupported, type Box, type Con, type Kind, type Obj, type Value,
} from '../runtime.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import type { Builtin, BuiltinParameter } from './builtin.ts';

const { Types } = SYSTEM_ENUM;
const TYPES: Type = { k: 'enum', name: 'Types' };
const VOID: Type = { k: 'void' };
const cls = (name: string): Type => ({ k: 'class', name });

const FITS: Record<number, Kind[]> = {
  [Types.String]: ['str'], [Types.Integer]: ['int'], [Types.Int64]: ['int64'], [Types.Real]: ['real'], [Types.Date]: ['date'],
  [Types.UtcDateTime]: ['utcdatetime'], [Types.Enum]: ['enum', 'boolean'], [Types.Guid]: ['guid'], [Types.Container]: ['container'],
  [Types.Class]: ['object', 'null'], [Types.Record]: ['record'],
};
const WORDS: Record<string, number> = {
  str: Types.String, int: Types.Integer, int64: Types.Int64, real: Types.Real, date: Types.Date, utcdatetime: Types.UtcDateTime, guid: Types.Guid,
  container: Types.Container,
};
const EMPTY: Partial<Record<number, Value>> = { [Types.String]: '', [Types.Integer]: 0, [Types.Int64]: 0n, [Types.Real]: { m: 0n, s: 0 }, [Types.Class]: null };

export function typesName(type: number): string {
  return Object.entries(Types).find(([, value]) => value === type)![0];
}

/** Collections take only values of their type (reference, collection classes). Of a record they keep a copy, as a container does (conformance pM88). */
function element(type: number, v: Value, isKey = false): Value {
  // The reference: null is neither an element of a Set nor a key of a Map.
  if (isKey && v === null) throw new RunError('null cannot be an element of a Set or a key of a Map.');
  if (type === Types.AnyType || FITS[type]?.includes(kindOf(v))) return ownRecord(v);
  return unsupported(`${aKind(v)} in a collection of Types::${typesName(type)}`);
}

/** The usual order of the type (SetIterator in the reference). Objects have none, so they stay in the order they came in. */
function compare(a: Value, b: Value): number {
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return unsupported(`${aKind(a)} and ${aKind(b)} as elements of the same Set or keys of the same Map`);
  switch (kind) {
    case 'int':
    case 'int64':
      return (a as number) < (b as number) ? -1 : a === b ? 0 : 1;
    case 'real':
      return decCompare(a as Dec, b as Dec);
    case 'str': {
      const order = compareText(a as string, b as string);
      return order === 0 && a !== b ? unsupported(`the texts ${a} and ${b}, which differ only in case, in the same Set or Map`) : order;
    }
    case 'boolean':
      return Number(a) - Number(b);
    case 'date':
    case 'utcdatetime':
    case 'enum':
      return ((a as Box).v as number) - ((b as Box).v as number);
    case 'guid':
      return (a as Box).v === (b as Box).v ? 0 : unsupported('the order of guids in a Set or Map');
    default:
      return unsupported(`${aKind(a)} as an element of a Set or a key of a Map`);
  }
}

const list = (o: Obj, at: number): Value[] => (o.f[at] as Con).items;
const newList = (items: Value[] = []): Con => ({ items });

/** The position of a key, or where it belongs, as -1 - position. */
function search(keys: Value[], key: Value): number {
  if (isObj(key)) {
    const at = keys.indexOf(key);
    return at < 0 ? -1 - keys.length : at;
  }
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const order = compare(keys[middle], key);
    if (order === 0) return middle;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  return -1 - low;
}

function quoted(v: Value, title: string): string {
  if (typeof v === 'string') return `"${v}"`;
  if (typeof v === 'number') return String(v);
  return unsupported(`${title} with ${aKind(v)}`);
}

const method = (
  owner: string, name: string, params: BuiltinParameter[], returns: Type, help: string, run: (self: Obj, args: Value[]) => Value, isStatic = false,
): Builtin => ({
  name, cls: owner, instance: !isStatic, params, returns, help, elements: true,
  run: isStatic ? (args) => run(null!, args) : ([self, ...args]) => ownRecord(run(there(self), args)),
});
const create = (owner: string, params: BuiltinParameter[], help: string, run: (args: Value[]) => Value[]): Builtin =>
  ({ name: 'new', cls: owner, params, returns: cls(owner), help, elements: true, run: (args) => ({ cls: owner, f: run(args) }) });

const VALUE: BuiltinParameter = { name: '_value' };
const SETS: BuiltinParameter = { name: '_value', optional: true };
const TYPE: BuiltinParameter = { name: '_type', type: TYPES };
const INDEX: BuiltinParameter = { name: '_index', type: INT };
const NAME: BuiltinParameter = { name: '_name', type: STR };
const other = (name: string, type: string): BuiltinParameter => ({ name, type: cls(type) });

/** The container of pack has no form that a source describes. Only create can read it. */
function packing(owner: string, copy: (o: Obj) => Value[]): Builtin[] {
  return [
    method(owner, 'pack', [], CONTAINER, 'Puts all elements into a container that create can read.', (o) => {
      const parts = copy(o);
      const holds = (v: Value): boolean => (kindOf(v) === 'container' ? (v as Con).items.some(holds) : kindOf(v) === 'object' || kindOf(v) === 'record');
      if (parts.some(holds)) unsupported(`pack of ${/^[AEIOU]/.test(owner) ? 'an' : 'a'} ${owner} with objects`);
      return { items: [{ cls: owner, f: parts }], packed: owner };
    }),
    method(owner, 'create', [{ name: '_packed', type: CONTAINER }], cls(owner), 'Reads a container that pack has made.', (_, [c]) => {
      const { packed, items } = c as Con;
      if (packed !== owner) unsupported(`${owner}::create with a container that does not come from ${owner}.pack`);
      return { cls: owner, f: copy(items[0] as Obj) };
    }, true),
  ];
}

const copyList = (at: number) => (o: Obj): Value[] => o.f.map((v, i) => (i >= at && typeof v === 'object' && v !== null && 'items' in v ? newList([...v.items]) : v));

// ---- enumerators and iterators

/** f of an enumerator: the collection, the position, and how often the collection had changed. */
const changes = (o: Obj): number => o.f.at(-1) as number;
const changed = (o: Obj): void => {
  o.f[o.f.length - 1] = changes(o) + 1;
};

function current(e: Obj, at: number): Value {
  const source = e.f[0] as Obj;
  const items = list(source, at);
  const position = e.f[1] as number;
  unchanged(e);
  if (position < 0 || position >= items.length) throw new RunError(`This ${e.cls} does not stand on an element. Check ${/Iterator$/.test(String(e.cls)) ? 'more' : 'moveNext'}() first.`);
  return items[position];
}

function unchanged(e: Obj): void {
  const source = e.f[0] as Obj;
  if (changes(source) === e.f[2]) return;
  // The reference says this about iterators. Nothing is known about enumerators.
  if (/Iterator$/.test(String(e.cls)) && source.cls !== 'List') throw new RunError(`The ${source.cls} has changed since this ${e.cls} was made. Make a new one.`);
  unsupported(`a change of the ${source.cls} while ${/^[AEIOU]/.test(String(e.cls)) ? 'an' : 'a'} ${e.cls} runs`);
}

function enumerator(owner: string, values: [name: string, at: number, help: string][]): Builtin[] {
  const name = `${owner}Enumerator`;
  const make = (o: Value): Value[] => [o, -1, changes(o as Obj)];
  return [
    create(name, [other(`_${owner.toLowerCase()}`, owner)], `Goes through the elements of a ${owner}.`, ([o]) => make(there(o))),
    method(owner, 'getEnumerator', [], cls(name), 'Gives an object that goes through the elements.', (o) => ({ cls: name, f: make(o) })),
    method(name, 'moveNext', [], BOOLEAN, 'Goes to the next element. It is false behind the last one.', (e) => {
      unchanged(e);
      const count = list(e.f[0] as Obj, values[0][1]).length;
      e.f[1] = Math.min((e.f[1] as number) + 1, count);
      return (e.f[1] as number) < count;
    }),
    method(name, 'reset', [], VOID, 'Goes back to the start, in front of the first element.', (e) => ((e.f[1] = -1), null)),
    ...values.map(([title, at, help]) => method(name, title, [], ANYTYPE, help, (e) => current(e, at))),
  ];
}

function iterator(owner: string, values: [name: string, at: number, help: string][], remove: (o: Obj, at: number) => void): Builtin[] {
  const name = `${owner}Iterator`;
  const count = (e: Obj): number => list(e.f[0] as Obj, values[0][1]).length;
  return [
    create(name, [other(`_${owner.toLowerCase()}`, owner)], `Goes through the elements of a ${owner} and starts at the first one.`, ([o]) => [there(o), 0, changes(o as Obj)]),
    method(name, 'more', [], BOOLEAN, 'Tells whether the iterator stands on an element.', (e) => (unchanged(e), (e.f[1] as number) < count(e))),
    method(name, 'next', [], BOOLEAN, 'Goes to the next element.', (e) => {
      unchanged(e);
      e.f[1] = Math.min((e.f[1] as number) + 1, count(e));
      return (e.f[1] as number) < count(e);
    }),
    method(name, 'begin', [], BOOLEAN, 'Goes to the first element.', (e) => (unchanged(e), (e.f[1] = 0), count(e) > 0)),
    method(name, 'end', [], VOID, 'Goes behind the last element.', (e) => (unchanged(e), (e.f[1] = count(e)), null)),
    method(name, 'delete', [], VOID, 'Removes the element. The iterator then stands on the next one.', (e) => {
      current(e, values[0][1]);
      remove(e.f[0] as Obj, e.f[1] as number);
      e.f[2] = changes(e.f[0] as Obj);
      return null;
    }),
    ...values.map(([title, at, help]) => method(name, title, [], ANYTYPE, help, (e) => current(e, at))),
  ];
}

// ---- List: type, elements, changes

const LIST: Builtin[] = [
  create('List', [TYPE], 'Makes a list for values of one type.', ([type]) => [type, newList(), 0]),
  method('List', 'addEnd', [VALUE], BOOLEAN, 'Adds a value at the end.', (o, [v]) => (list(o, 1).push(element(o.f[0] as number, v)), changed(o), true)),
  method('List', 'addStart', [VALUE], BOOLEAN, 'Adds a value at the start.', (o, [v]) => (list(o, 1).unshift(element(o.f[0] as number, v)), changed(o), true)),
  method('List', 'elements', [], INT, 'Counts the elements.', (o) => list(o, 1).length),
  method('List', 'empty', [], BOOLEAN, 'Tells whether there are no elements.', (o) => list(o, 1).length === 0),
  method('List', 'typeId', [], TYPES, 'Gives the type of the elements.', (o) => o.f[0]),
  method('List', 'toString', [], STR, 'Shows all elements in a text.', (o) => `<${list(o, 1).map((v) => quoted(v, 'List.toString')).join(', ')}>`),
  method('List', 'appendList', [other('_list', 'List')], VOID, 'Adds all elements of another list at the end.', (o, [b]) => {
    list(o, 1).push(...list(there(b), 1).map((v) => element(o.f[0] as number, v)));
    changed(o);
    return null;
  }),
  method('List', 'merge', [other('_list1', 'List'), other('_list2', 'List')], cls('List'), 'Makes a new list from two lists of the same type.', (_, [a, b]) => {
    const [x, y] = [there(a), there(b)];
    if (x.f[0] !== y.f[0]) throw new RunError('List::merge needs two lists of the same type.');
    return { cls: 'List', f: [x.f[0], newList([...list(x, 1), ...list(y, 1)]), 0] };
  }, true),
  ...packing('List', copyList(1)),
  ...enumerator('List', [['current', 1, 'Gives the element.']]),
  ...iterator('List', [['value', 1, 'Gives the element.']], (o, at) => (list(o, 1).splice(at, 1), changed(o))),
];

// ---- Set: type, elements in order, changes

function inSet(o: Obj, v: Value): number {
  return search(list(o, 1), element(o.f[0] as number, v, true));
}

function addTo(o: Obj, v: Value): boolean {
  const at = inSet(o, v);
  if (at >= 0) return false;
  list(o, 1).splice(-1 - at, 0, v);
  changed(o);
  return true;
}

function setOf(type: Value, values: Value[]): Obj {
  const set: Obj = { cls: 'Set', f: [type, newList(), 0] };
  for (const v of values) addTo(set, v);
  return set;
}

function combine(name: string, help: string, pick: (a: Obj, b: Obj) => Value[]): Builtin {
  return method('Set', name, [other('_set1', 'Set'), other('_set2', 'Set')], cls('Set'), help, (_, [a, b]) => setOf(there(a).f[0], pick(there(a), there(b))), true);
}

const SET: Builtin[] = [
  create('Set', [TYPE], 'Makes a set, which holds each value once.', ([type]) => [type, newList(), 0]),
  method('Set', 'add', [VALUE], BOOLEAN, 'Adds a value that is not there yet.', (o, [v]) => addTo(o, v)),
  method('Set', 'in', [VALUE], BOOLEAN, 'Tells whether the value is in the set.', (o, [v]) => inSet(o, v) >= 0),
  method('Set', 'remove', [VALUE], BOOLEAN, 'Removes a value.', (o, [v]) => {
    const at = inSet(o, v);
    if (at < 0) return false;
    list(o, 1).splice(at, 1);
    changed(o);
    return true;
  }),
  method('Set', 'elements', [], INT, 'Counts the elements.', (o) => list(o, 1).length),
  method('Set', 'empty', [], BOOLEAN, 'Tells whether there are no elements.', (o) => list(o, 1).length === 0),
  method('Set', 'typeId', [], TYPES, 'Gives the type of the elements.', (o) => o.f[0]),
  combine('union', 'Gives the values that are in one of the two sets.', (a, b) => [...list(a, 1), ...list(b, 1)]),
  combine('intersection', 'Gives the values that are in both sets.', (a, b) => list(a, 1).filter((v) => inSet(b, v) >= 0)),
  combine('difference', 'Gives the values of the first set that are not in the second one.', (a, b) => list(a, 1).filter((v) => inSet(b, v) < 0)),
  ...packing('Set', copyList(1)),
  ...enumerator('Set', [['current', 1, 'Gives the element.']]),
  ...iterator('Set', [['value', 1, 'Gives the element.']], (o, at) => (list(o, 1).splice(at, 1), changed(o))),
];

// ---- Map: types of keys and values, keys in order, values, changes

const inMap = (o: Obj, key: Value): number => search(list(o, 2), element(o.f[0] as number, key, true));
const KEY: BuiltinParameter = { name: '_key' };
const SHORT: Partial<Record<number, string>> = { [Types.String]: 'str', [Types.Integer]: 'int' };

const MAP: Builtin[] = [
  create('Map', [{ name: '_keyType', type: TYPES }, { name: '_valueType', type: TYPES }], 'Makes a map, which finds a value by its key.', ([key, value]) => [key, value, newList(), newList(), 0]),
  ...['insert', 'add'].map((name) => method('Map', name, [KEY, VALUE], BOOLEAN, 'Puts a value behind a key. It replaces the value that was there.', (o, [key, v]) => {
    const at = inMap(o, key);
    const value = element(o.f[1] as number, v);
    if (at >= 0) list(o, 3)[at] = value;
    else {
      list(o, 2).splice(-1 - at, 0, key);
      list(o, 3).splice(-1 - at, 0, value);
      changed(o);
    }
    return at < 0;
  })),
  method('Map', 'lookup', [KEY], ANYTYPE, 'Gives the value behind a key. Check exists first: a missing key is an error.', (o, [key]) => {
    const at = inMap(o, key);
    if (at < 0) throw new RunError(`The map has no key ${typeof key === 'string' || typeof key === 'number' ? key : 'of this value'}. Check exists first.`);
    return list(o, 3)[at];
  }),
  method('Map', 'exists', [KEY], BOOLEAN, 'Tells whether there is a value behind this key.', (o, [key]) => inMap(o, key) >= 0),
  method('Map', 'remove', [KEY], BOOLEAN, 'Removes a key and its value.', (o, [key]) => {
    const at = inMap(o, key);
    if (at < 0) return false;
    removeKey(o, at);
    return true;
  }),
  method('Map', 'elements', [], INT, 'Counts the keys.', (o) => list(o, 2).length),
  // Conformance pI27. How the pairs of a full map look is not shown there.
  method('Map', 'toString', [], STR, 'Gives a text for an empty map: [].', (o) => (list(o, 2).length ? unsupported('toString of a map that is not empty') : '[]')),
  method('Map', 'empty', [], BOOLEAN, 'Tells whether there are no keys.', (o) => list(o, 2).length === 0),
  method('Map', 'keyType', [], TYPES, 'Gives the type of the keys.', (o) => o.f[0]),
  method('Map', 'valueType', [], TYPES, 'Gives the type of the values.', (o) => o.f[1]),
  method('Map', 'keySet', [], cls('Set'), 'Gives a set with all keys.', (o) => setOf(o.f[0], list(o, 2))),
  method('Map', 'valueSet', [], cls('Set'), 'Gives a set with all values.', (o) => setOf(o.f[1], list(o, 3))),
  method('Map', 'definitionString', [], STR, 'Tells the types, such as [str -> int].', (o) => {
    const [key, value] = [SHORT[o.f[0] as number], SHORT[o.f[1] as number]];
    return key && value ? `[${key} -> ${value}]` : unsupported('Map.definitionString with these types');
  }),
  ...packing('Map', copyList(2)),
  ...enumerator('Map', [['currentKey', 2, 'Gives the key.'], ['currentValue', 3, 'Gives the value behind the key.']]),
  ...iterator('Map', [['key', 2, 'Gives the key.'], ['value', 3, 'Gives the value behind the key.'], ['domainValue', 2, 'Gives the key.'], ['rangeValue', 3, 'Gives the value.']], removeKey),
  method('MapIterator', 'find', [KEY], BOOLEAN, 'Goes to a key.', (e, [key]) => {
    unchanged(e);
    const at = inMap(e.f[0] as Obj, key);
    if (at >= 0) e.f[1] = at;
    return at >= 0;
  }),
  method('MapIterator', 'valuePair', [], CONTAINER, 'Gives a container with the key and the value.', (e) => ({ items: [current(e, 2), current(e, 3)] })),
];

function removeKey(o: Obj, at: number): void {
  list(o, 2).splice(at, 1);
  list(o, 3).splice(at, 1);
  changed(o);
}

// ---- Array: type, elements

const ARRAY: Builtin[] = [
  create('Array', [TYPE], 'Makes an array for values of one type. It grows when it has to.', ([type]) => [type, newList()]),
  method('Array', 'value', [INDEX, SETS], ANYTYPE, 'Gives the element at a position from 1 on, or replaces it.', (o, [index, v]) => {
    const at = index as number;
    const items = list(o, 1);
    if (at < 1) throw new RunError(`The position ${at} is outside of the array. The first one is 1.`);
    if (at > 1_000_000) throw new RunError('This array is longer than the playground allows (1 million elements).', 'limit');
    if (v !== undefined) {
      const value = element(o.f[0] as number, v);
      while (items.length < at - 1) items.push(emptyOf(o.f[0] as number));
      items[at - 1] = value;
      return value;
    }
    return at <= items.length ? items[at - 1] : unsupported('reading an element of an Array behind the last one');
  }),
  method('Array', 'exists', [INDEX], BOOLEAN, 'Tells whether the position is not behind the last element.', (o, [at]) => (at as number) >= 1 && (at as number) <= list(o, 1).length),
  method('Array', 'lastIndex', [], INT, 'Gives the highest position that has a value.', (o) => list(o, 1).length),
  method('Array', 'typeId', [], TYPES, 'Gives the type of the elements.', (o) => o.f[0]),
  ...packing('Array', copyList(1)),
];

function emptyOf(type: number): Value {
  return EMPTY[type] ?? (type === Types.Class ? null : unsupported(`an empty element of Types::${typesName(type)}`));
}

// ---- Struct: names in alphabetical order, types, values

function place(o: Obj, name: Value): number {
  const at = list(o, 0).findIndex((n) => compareText(n as string, name as string) === 0);
  if (at < 0) throw new RunError(`The struct has no field ${name}.`);
  return at;
}

function addField(o: Obj, name: string, type: number, value: Value): boolean {
  const names = list(o, 0);
  if (names.some((n) => compareText(n as string, name) === 0)) return false;
  // The reference: the items are arranged in alphabetical order.
  const at = names.filter((n) => compareText(n as string, name) < 0).length;
  names.splice(at, 0, name);
  list(o, 1).splice(at, 0, type);
  list(o, 2).splice(at, 0, value);
  return true;
}

function atIndex(o: Obj, index: Value): number {
  const at = index as number;
  if (at < 1 || at > list(o, 0).length) throw new RunError(`The struct has ${list(o, 0).length} fields, but no field ${at}.`);
  return at - 1;
}

function change(o: Obj, at: number, v: Value | undefined): Value {
  if (v !== undefined) list(o, 2)[at] = element(list(o, 1)[at] as number, v);
  return list(o, 2)[at];
}

const STRUCT: Builtin[] = [
  {
    ...create('Struct', [{ name: '_definition' }], "Makes a group of named values, such as new Struct('int age; str name').", (args) => {
      const o: Obj = { cls: 'Struct', f: [newList(), newList(), newList()] };
      if (args.length === 1 && typeof args[0] === 'string') {
        for (const part of args[0].split(';').filter((p) => p.trim())) {
          const [, word, name] = /^\s*(\w+)\s+(\w+)\s*$/.exec(part) ?? [];
          const type = WORDS[word?.toLowerCase()];
          if (type === undefined) unsupported(`a Struct with "${part.trim()}"`);
          addField(o, name, type, emptyOf(type));
        }
      } else {
        if (args.length % 2) throw new RunError('new Struct needs a type and a name for each field.');
        for (let i = 0; i < args.length; i += 2) {
          const type = args[i] as Box;
          if (kindOf(type) !== 'enum' || typeof args[i + 1] !== 'string') unsupported('new Struct with something else than pairs of a type and a name');
          addField(o, args[i + 1] as string, type.v as number, emptyOf(type.v as number));
        }
      }
      return o.f;
    }),
    variadic: true,
  },
  method('Struct', 'value', [NAME, SETS], ANYTYPE, 'Gives the value of a field, or replaces it.', (o, [name, v]) => change(o, place(o, name), v)),
  method('Struct', 'valueIndex', [INDEX, SETS], ANYTYPE, 'Gives the value at a position from 1 on, or replaces it.', (o, [index, v]) => change(o, atIndex(o, index), v)),
  method('Struct', 'add', [NAME, VALUE], BOOLEAN, 'Adds a field with a value. It is false when the name is there already.', (o, [name, v]) => {
    const type = Number(Object.entries(FITS).find(([, kinds]) => kinds.includes(kindOf(v)))?.[0]);
    return addField(o, name as string, type, ownRecord(v));
  }),
  method('Struct', 'exists', [NAME], BOOLEAN, 'Tells whether there is a field with this name.', (o, [name]) => list(o, 0).some((n) => compareText(n as string, name as string) === 0)),
  method('Struct', 'fields', [], INT, 'Counts the fields.', (o) => list(o, 0).length),
  method('Struct', 'fieldName', [INDEX], STR, 'Gives the name of the field at a position. The fields are in alphabetical order.', (o, [index]) => list(o, 0)[atIndex(o, index)]),
  method('Struct', 'fieldType', [INDEX], TYPES, 'Gives the type of the field at a position.', (o, [index]) => list(o, 1)[atIndex(o, index)]),
  method('Struct', 'index', [NAME], INT, 'Gives the position of a field.', (o, [name]) => place(o, name) + 1),
  method('Struct', 'remove', [NAME], BOOLEAN, 'Removes a field.', (o, [name]) => {
    const at = list(o, 0).findIndex((n) => compareText(n as string, name as string) === 0);
    if (at < 0) return false;
    for (const part of [0, 1, 2]) list(o, part).splice(at, 1);
    return true;
  }),
  method('Struct', 'toString', [], STR, 'Shows all fields in a text.', (o) => `(${list(o, 0).map((n, i) => `${n}:${quoted(list(o, 2)[i], 'Struct.toString')}`).join('; ')})`),
  ...packing('Struct', copyList(0)),
];

export const COLLECTIONS: Builtin[] = [...LIST, ...SET, ...MAP, ...ARRAY, ...STRUCT];
