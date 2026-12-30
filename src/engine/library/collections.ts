// Array, List, Map, Set, Struct and what walks through them. An object keeps its elements as plain data in f.

import { SYSTEM_ENUM } from '../enums.ts';
import {
  aKind, checkLength, checkList, compareText, element as ownRecord, kindOf, MAX_ELEMENTS, RunError, there, unsupported, type Box, type Con, type Kind, type Obj, type Steps, type Value,
} from '../runtime.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import { inParts, type Builtin, type BuiltinParameter } from './builtin.ts';
import { countOf, elementsOf, find, insertAt, isSorted, keyAt, newSorted, placeAt, positionOf, removeAt, replaceAt, copyOf, valueAt, valuesOf, type Sorted } from './sorted.ts';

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

const list = (o: Obj, at: number): Value[] => (o.f[at] as Con).items;
/** The elements of a List that gets one more. */
function room(o: Obj, more = 1): Value[] {
  const items = list(o, 1);
  checkList(items.length + more, 'List');
  return items;
}
const newList = (items: Value[] = []): Con => ({ items });

/** The elements of a Set or the pairs of a Map. */
const sorted = (o: Obj): Sorted => o.f[o.f.length - 2] as unknown as Sorted;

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
/** A method whose work grows with the collections. It gives the page its turn in between. */
const long = (
  owner: string, name: string, params: BuiltinParameter[], returns: Type, help: string, steps: (self: Obj, args: Value[]) => Steps<Value>, isStatic = false,
): Builtin => inParts({ name, cls: owner, instance: !isStatic, params, returns, help, elements: true }, (args) => (isStatic ? steps(null!, args) : steps(there(args[0]), args.slice(1))));
/** So many elements before the page gets its turn. */
const PART = 1024;
const create = (owner: string, params: BuiltinParameter[], help: string, run: (args: Value[]) => Value[]): Builtin =>
  ({ name: 'new', cls: owner, params, returns: cls(owner), help, elements: true, run: (args) => ({ cls: owner, f: run(args) }) });

const VALUE: BuiltinParameter = { name: '_value' };
const SETS: BuiltinParameter = { name: '_value', optional: true };
const TYPE: BuiltinParameter = { name: '_type', type: TYPES };
const INDEX: BuiltinParameter = { name: '_index', type: INT };
const NAME: BuiltinParameter = { name: '_name', type: STR };
const other = (name: string, type: string): BuiltinParameter => ({ name, type: cls(type) });

/** The container of pack has no form that a source describes. Only create can read it. */
function packing(owner: string): Builtin[] {
  return [
    method(owner, 'pack', [], CONTAINER, 'Puts all elements into a container that create can read.', (o) => {
      const holds = (v: Value): boolean => (kindOf(v) === 'container' ? (v as Con).items.some(holds) : kindOf(v) === 'object' || kindOf(v) === 'record');
      if (o.f.some((v) => typeof v === 'object' && v !== null && partsOf(v).some((part) => part.some(holds)))) unsupported(`pack of ${/^[AEIOU]/.test(owner) ? 'an' : 'a'} ${owner} with objects`);
      return { items: [{ cls: owner, f: o.f.map(copyPart) }], packed: owner };
    }),
    method(owner, 'create', [{ name: '_packed', type: CONTAINER }], cls(owner), 'Reads a container that pack has made.', (_, [c]) => {
      const { packed, items } = c as Con;
      if (packed !== owner) unsupported(`${owner}::create with a container that does not come from ${owner}.pack`);
      return { cls: owner, f: (items[0] as Obj).f.map(copyPart) };
    }, true),
  ];
}

const partsOf = (part: Value): Value[][] => (isSorted(part) ? [...part.keys, ...(part.values ?? [])] : [elementsOf(part)]);
function copyPart(v: Value): Value {
  if (isSorted(v)) return copyOf(v) as unknown as Value;
  return typeof v === 'object' && v !== null && 'items' in v ? newList(v.items.slice()) : v;
}

// ---- enumerators and iterators

/** f of an enumerator: the collection, the position, and how often the collection had changed. */
const changes = (o: Obj): number => o.f.at(-1) as number;
const changed = (o: Obj): void => {
  o.f[o.f.length - 1] = changes(o) + 1;
};

/** What an enumerator gives: a key of a Set or Map or an element of a List, or the value behind the key. */
type Side = 'key' | 'value';
type Shown = [name: string, side: Side, help: string];

const count = (o: Obj): number => countOf(o.f[o.f.length - 2]);

function current(e: Obj, side: Side): Value {
  const source = e.f[0] as Obj;
  const position = e.f[1] as number;
  unchanged(e);
  if (position < 0 || position >= count(source)) throw new RunError(`This ${e.cls} does not stand on an element. Check ${/Iterator$/.test(String(e.cls)) ? 'more' : 'moveNext'}() first.`);
  if (source.cls === 'List') return list(source, 1)[position];
  const place = placeAt(sorted(source), position);
  return side === 'key' ? keyAt(sorted(source), place) : valueAt(sorted(source), place);
}

function unchanged(e: Obj): void {
  const source = e.f[0] as Obj;
  if (changes(source) === e.f[2]) return;
  // The reference says this about iterators. Nothing is known about enumerators.
  if (/Iterator$/.test(String(e.cls)) && source.cls !== 'List') throw new RunError(`The ${source.cls} has changed since this ${e.cls} was made. Make a new one.`);
  unsupported(`a change of the ${source.cls} while ${/^[AEIOU]/.test(String(e.cls)) ? 'an' : 'a'} ${e.cls} runs`);
}

function enumerator(owner: string, values: Shown[]): Builtin[] {
  const name = `${owner}Enumerator`;
  const make = (o: Value): Value[] => [o, -1, changes(o as Obj)];
  return [
    create(name, [other(`_${owner.toLowerCase()}`, owner)], `Goes through the elements of a ${owner}.`, ([o]) => make(there(o))),
    method(owner, 'getEnumerator', [], cls(name), 'Gives an object that goes through the elements.', (o) => ({ cls: name, f: make(o) })),
    method(name, 'moveNext', [], BOOLEAN, 'Goes to the next element. It is false behind the last one.', (e) => {
      unchanged(e);
      const size = count(e.f[0] as Obj);
      e.f[1] = Math.min((e.f[1] as number) + 1, size);
      return (e.f[1] as number) < size;
    }),
    method(name, 'reset', [], VOID, 'Goes back to the start, in front of the first element.', (e) => ((e.f[1] = -1), null)),
    ...values.map(([title, side, help]) => method(name, title, [], ANYTYPE, help, (e) => current(e, side))),
  ];
}

function iterator(owner: string, values: Shown[], remove: (o: Obj, position: number) => void): Builtin[] {
  const name = `${owner}Iterator`;
  const size = (e: Obj): number => count(e.f[0] as Obj);
  return [
    create(name, [other(`_${owner.toLowerCase()}`, owner)], `Goes through the elements of a ${owner} and starts at the first one.`, ([o]) => [there(o), 0, changes(o as Obj)]),
    method(name, 'more', [], BOOLEAN, 'Tells whether the iterator stands on an element.', (e) => (unchanged(e), (e.f[1] as number) < size(e))),
    method(name, 'next', [], BOOLEAN, 'Goes to the next element.', (e) => {
      unchanged(e);
      e.f[1] = Math.min((e.f[1] as number) + 1, size(e));
      return (e.f[1] as number) < size(e);
    }),
    method(name, 'begin', [], BOOLEAN, 'Goes to the first element.', (e) => (unchanged(e), (e.f[1] = 0), size(e) > 0)),
    method(name, 'end', [], VOID, 'Goes behind the last element.', (e) => (unchanged(e), (e.f[1] = size(e)), null)),
    method(name, 'delete', [], VOID, 'Removes the element. The iterator then stands on the next one.', (e) => {
      current(e, 'key');
      remove(e.f[0] as Obj, e.f[1] as number);
      e.f[2] = changes(e.f[0] as Obj);
      return null;
    }),
    ...values.map(([title, side, help]) => method(name, title, [], ANYTYPE, help, (e) => current(e, side))),
  ];
}

// ---- List: type, elements, changes

const LIST: Builtin[] = [
  create('List', [TYPE], 'Makes a list for values of one type.', ([type]) => [type, newList(), 0]),
  method('List', 'addEnd', [VALUE], BOOLEAN, 'Adds a value at the end.', (o, [v]) => (room(o).push(element(o.f[0] as number, v)), changed(o), true)),
  method('List', 'addStart', [VALUE], BOOLEAN, 'Adds a value at the start.', (o, [v]) => (room(o).unshift(element(o.f[0] as number, v)), changed(o), true)),
  method('List', 'elements', [], INT, 'Counts the elements.', (o) => list(o, 1).length),
  method('List', 'empty', [], BOOLEAN, 'Tells whether there are no elements.', (o) => list(o, 1).length === 0),
  method('List', 'typeId', [], TYPES, 'Gives the type of the elements.', (o) => o.f[0]),
  long('List', 'toString', [], STR, 'Shows all elements in a text.', function* (o) {
    const texts: string[] = [];
    let length = 2;
    for (const v of list(o, 1)) {
      const part = quoted(v, 'List.toString');
      checkLength((length += part.length + 2));
      if (texts.push(part) % PART === 0) yield;
    }
    return `<${texts.join(', ')}>`;
  }),
  long('List', 'appendList', [other('_list', 'List')], VOID, 'Adds all elements of another list at the end.', function* (o, [b]) {
    const more = list(there(b), 1);
    const { length } = more;
    const items = room(o, length);
    const added: Value[] = [];
    for (let i = 0; i < length; i++) {
      added.push(element(o.f[0] as number, more[i]));
      if (i % PART === PART - 1) yield;
    }
    for (const v of added) items.push(v);
    changed(o);
    return null;
  }),
  method('List', 'merge', [other('_list1', 'List'), other('_list2', 'List')], cls('List'), 'Makes a new list from two lists of the same type.', (_, [a, b]) => {
    const [x, y] = [there(a), there(b)];
    if (x.f[0] !== y.f[0]) throw new RunError('List::merge needs two lists of the same type.');
    return { cls: 'List', f: [x.f[0], newList(list(x, 1).concat(list(y, 1))), 0] };
  }, true),
  ...packing('List'),
  ...enumerator('List', [['current', 'key', 'Gives the element.']]),
  ...iterator('List', [['value', 'key', 'Gives the element.']], (o, at) => (list(o, 1).splice(at, 1), changed(o))),
];

// ---- Set: type, elements in order, changes

const inside = (o: Obj, v: Value): number => find(sorted(o), element(o.f[0] as number, v, true));

function addTo(o: Obj, v: Value): boolean {
  const place = inside(o, v);
  if (place >= 0) return false;
  insertAt(sorted(o), -1 - place, v);
  changed(o);
  return true;
}

function removeFrom(o: Obj, v: Value): boolean {
  const place = inside(o, v);
  if (place < 0) return false;
  removeAt(sorted(o), place);
  changed(o);
  return true;
}

function removePosition(o: Obj, position: number): void {
  removeAt(sorted(o), placeAt(sorted(o), position));
  changed(o);
}

const newSet = (type: Value): Value[] => [type, newSorted(false) as unknown as Value, 0];

function* setOf(type: Value, values: Value[], takes: (v: Value) => boolean = () => true): Steps<Obj> {
  const set: Obj = { cls: 'Set', f: newSet(type) };
  for (let i = 0; i < values.length; i++) {
    if (takes(values[i])) addTo(set, values[i]);
    if (i % PART === PART - 1) yield;
  }
  return set;
}

const both = (name: string, help: string, steps: (a: Obj, b: Obj) => Steps<Value>): Builtin =>
  long('Set', name, [other('_set1', 'Set'), other('_set2', 'Set')], cls('Set'), help, (_, [a, b]) => steps(there(a), there(b)), true);
const all = (set: Obj): Value[] => elementsOf(sorted(set));

const SET: Builtin[] = [
  create('Set', [TYPE], 'Makes a set, which holds each value once.', ([type]) => newSet(type)),
  method('Set', 'add', [VALUE], BOOLEAN, 'Adds a value that is not there yet.', (o, [v]) => addTo(o, v)),
  method('Set', 'in', [VALUE], BOOLEAN, 'Tells whether the value is in the set.', (o, [v]) => inside(o, v) >= 0),
  method('Set', 'remove', [VALUE], BOOLEAN, 'Removes a value.', (o, [v]) => removeFrom(o, v)),
  method('Set', 'elements', [], INT, 'Counts the elements.', (o) => count(o)),
  method('Set', 'empty', [], BOOLEAN, 'Tells whether there are no elements.', (o) => count(o) === 0),
  method('Set', 'typeId', [], TYPES, 'Gives the type of the elements.', (o) => o.f[0]),
  both('union', 'Gives the values that are in one of the two sets.', (a, b) => setOf(a.f[0], [...all(a), ...all(b)])),
  both('intersection', 'Gives the values that are in both sets.', (a, b) => setOf(a.f[0], all(a), (v) => inside(b, v) >= 0)),
  both('difference', 'Gives the values of the first set that are not in the second one.', (a, b) => setOf(a.f[0], all(a), (v) => inside(b, v) < 0)),
  ...packing('Set'),
  ...enumerator('Set', [['current', 'key', 'Gives the element.']]),
  ...iterator('Set', [['value', 'key', 'Gives the element.']], removePosition),
];

// ---- Map: types of keys and values, pairs in the order of the keys, changes

const KEY: BuiltinParameter = { name: '_key' };
const SHORT: Partial<Record<number, string>> = { [Types.String]: 'str', [Types.Integer]: 'int' };

const MAP: Builtin[] = [
  create('Map', [{ name: '_keyType', type: TYPES }, { name: '_valueType', type: TYPES }], 'Makes a map, which finds a value by its key.', ([key, value]) => [key, value, newSorted(true) as unknown as Value, 0]),
  ...['insert', 'add'].map((name) => method('Map', name, [KEY, VALUE], BOOLEAN, 'Puts a value behind a key. It replaces the value that was there.', (o, [key, v]) => {
    const place = inside(o, key);
    const value = element(o.f[1] as number, v);
    if (place >= 0) replaceAt(sorted(o), place, value);
    else {
      insertAt(sorted(o), -1 - place, key, value);
      changed(o);
    }
    return place < 0;
  })),
  method('Map', 'lookup', [KEY], ANYTYPE, 'Gives the value behind a key. Check exists first: a missing key is an error.', (o, [key]) => {
    const place = inside(o, key);
    if (place < 0) throw new RunError(`The map has no key ${typeof key === 'string' || typeof key === 'number' ? key : 'of this value'}. Check exists first.`);
    return valueAt(sorted(o), place);
  }),
  method('Map', 'exists', [KEY], BOOLEAN, 'Tells whether there is a value behind this key.', (o, [key]) => inside(o, key) >= 0),
  method('Map', 'remove', [KEY], BOOLEAN, 'Removes a key and its value.', (o, [key]) => removeFrom(o, key)),
  method('Map', 'elements', [], INT, 'Counts the keys.', (o) => count(o)),
  // Conformance pI27. How the pairs of a full map look is not shown there.
  method('Map', 'toString', [], STR, 'Gives a text for an empty map: [].', (o) => (count(o) ? unsupported('toString of a map that is not empty') : '[]')),
  method('Map', 'empty', [], BOOLEAN, 'Tells whether there are no keys.', (o) => count(o) === 0),
  method('Map', 'keyType', [], TYPES, 'Gives the type of the keys.', (o) => o.f[0]),
  method('Map', 'valueType', [], TYPES, 'Gives the type of the values.', (o) => o.f[1]),
  long('Map', 'keySet', [], cls('Set'), 'Gives a set with all keys.', (o) => setOf(o.f[0], elementsOf(sorted(o)))),
  long('Map', 'valueSet', [], cls('Set'), 'Gives a set with all values.', (o) => setOf(o.f[1], valuesOf(sorted(o)))),
  method('Map', 'definitionString', [], STR, 'Tells the types, such as [str -> int].', (o) => {
    const [key, value] = [SHORT[o.f[0] as number], SHORT[o.f[1] as number]];
    return key && value ? `[${key} -> ${value}]` : unsupported('Map.definitionString with these types');
  }),
  ...packing('Map'),
  ...enumerator('Map', [['currentKey', 'key', 'Gives the key.'], ['currentValue', 'value', 'Gives the value behind the key.']]),
  ...iterator('Map', [['key', 'key', 'Gives the key.'], ['value', 'value', 'Gives the value behind the key.'], ['domainValue', 'key', 'Gives the key.'], ['rangeValue', 'value', 'Gives the value.']], removePosition),
  method('MapIterator', 'find', [KEY], BOOLEAN, 'Goes to a key.', (e, [key]) => {
    unchanged(e);
    const map = e.f[0] as Obj;
    const place = inside(map, key);
    if (place >= 0) e.f[1] = positionOf(sorted(map), place);
    return place >= 0;
  }),
  method('MapIterator', 'valuePair', [], CONTAINER, 'Gives a container with the key and the value.', (e) => ({ items: [current(e, 'key'), current(e, 'value')] })),
];

// ---- Array: type, elements

const ARRAY: Builtin[] = [
  create('Array', [TYPE], 'Makes an array for values of one type. It grows when it has to.', ([type]) => [type, newList()]),
  method('Array', 'value', [INDEX, SETS], ANYTYPE, 'Gives the element at a position from 1 on, or replaces it.', (o, [index, v]) => {
    const at = index as number;
    const items = list(o, 1);
    if (at < 1) throw new RunError(`The position ${at} is outside of the array. The first one is 1.`);
    if (at > MAX_ELEMENTS) throw new RunError('This array is longer than the playground allows (1 million elements).', 'limit');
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
  ...packing('Array'),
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
  ...packing('Struct'),
];

export const COLLECTIONS: Builtin[] = [...LIST, ...SET, ...MAP, ...ARRAY, ...STRUCT];
