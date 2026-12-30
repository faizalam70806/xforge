// The collections of .NET, with and without < >.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.collections and system.collections.generic.
// The order of a Dictionary and a HashSet is that of their entries: a new one takes the place of the one that was removed last.

import { checkList, replaceIn, unsupported } from '../../runtime.ts';
import { clrType, define, splitType, type Clr, type Data, type Members } from '../types.ts';
import { clrCompare, clrEquals, fail, keyText, missing } from '../values.ts';
import { arrayOf, badIndex, ofRange, show } from './shared.ts';
import { upper } from './text.ts';

type Item = Clr | null;
/** The data of all collections with a row of items. */
interface Row {
  items: Item[];
  /** Goes up with each change, so that an enumerator notices it. */
  changes: number;
  capacity: number;
}
const row = (items: Item[] = [], capacity = items.length): Row => ({ items, changes: 0, capacity });

const MOST = 1_000_000;
const NOT_NEGATIVE = 'Non-negative number required.';
const changed = (o: Clr): void => {
  o.v.changes++;
  if ((o.v.items?.length ?? 0) > MOST) unsupported('a collection with more than 1 million elements');
};

// ---- the entries of a Dictionary, HashSet and Hashtable

interface Entry {
  key: Item;
  value: Item;
}
interface Table {
  slots: (Entry | undefined)[];
  /** The places of removed entries. The last one gets used first. */
  free: number[];
  index: Map<unknown, number>;
  changes: number;
  /** The keys do not count capital letters. */
  noCase?: boolean;
}
const table = (noCase = false): Table => ({ slots: [], free: [], index: new Map(), changes: 0, noCase });
const keyOf = (t: Table, key: Item): unknown => (key === null ? null : t.noCase ? upper(key.v as string) : (keyText(key) ?? (key.c === '$object' ? key.v : key)));
const entryOf = (t: Table, key: Item): Entry | undefined => {
  const at = t.index.get(keyOf(t, key));
  return at === undefined ? undefined : t.slots[at];
};
const entries = (t: Table): Entry[] => t.slots.filter((e): e is Entry => e !== undefined);

function insert(t: Table, key: Item, value: Item): void {
  if (t.index.size >= MOST) unsupported('a collection with more than 1 million elements');
  const at = t.free.pop() ?? t.slots.length;
  t.slots[at] = { key, value };
  t.index.set(keyOf(t, key), at);
  t.changes++;
}
function remove(t: Table, key: Item): boolean {
  const k = keyOf(t, key);
  const at = t.index.get(k);
  if (at === undefined) return false;
  t.index.delete(k);
  t.slots[at] = undefined;
  t.free.push(at);
  t.changes++;
  return true;
}
const clear = (t: Table): void => void Object.assign(t, { slots: [], free: [], index: new Map(), changes: t.changes + 1 });

// ---- going through a collection

const PAIR = 'System.Collections.Generic.KeyValuePair';
const args = (o: Clr): string[] => splitType(o.c).args;

/** The elements of anything that a program can go through. */
export function sorted(list: Item[]): Item[] {
  // .NET puts the error of the comparison into another one.
  if (new Set(list.flatMap((x) => (x === null ? [] : [x.c]))).size > 1) return fail('InvalidOperationException', 'Failed to compare two elements in the array.');
  return list.slice().sort(clrCompare);
}

export function elements(o: Clr): Item[] {
  if (o.c === 'System.String') return [...Array(o.v.length).keys()].map((i) => ({ c: 'System.Char', v: o.v[i] }));
  const name = splitType(o.c).name;
  if (name.endsWith('.Stack')) return o.v.items.slice().reverse();
  if (Array.isArray(o.v.items)) return o.v.items;
  if (name === 'System.Collections.Generic.HashSet') return entries(o.v).map((e) => e.key);
  if (name === 'System.Collections.Generic.Dictionary') return entries(o.v).map((e) => ({ c: `${PAIR}<${args(o).join(',')}>`, v: e }));
  if (name.endsWith('.KeyCollection') || name.endsWith('.ValueCollection')) return entries(o.v.of).map((e) => (name.endsWith('.KeyCollection') ? e.key : e.value));
  if (name === 'System.Collections.Hashtable') return inOrder(o).map((e) => ({ c: 'System.Collections.DictionaryEntry', v: e }));
  return unsupported(`going through a ${o.c}`);
}

/** A Hashtable has no order that a program can rely on: it comes from the hash codes of .NET. */
function inOrder(o: Clr): Entry[] {
  const list = entries(o.v);
  return list.length > 1 ? unsupported('the order of a Hashtable, which depends on the inner workings of .NET. Use a System.Collections.Generic.Dictionary') : list;
}

const ENUMERATOR = 'System.Collections.Generic.IEnumerator';
interface Walk { items: Item[]; at: number; source: { changes?: number }; changes?: number; isOpen: boolean }
export const walk = (o: Clr, type: string): Clr => {
  const source = o.v.of ?? (typeof o.v === 'object' ? o.v : {});
  return { c: type, v: { items: elements(o), at: -1, source, changes: source.changes, isOpen: type.includes('<') } satisfies Walk };
};
const step = ([o]: Clr[]): boolean => {
  const w = o.v as Walk;
  if (w.source.changes !== w.changes) fail('InvalidOperationException', 'Collection was modified; enumeration operation may not execute.');
  if (w.at < w.items.length) w.at++;
  return w.at < w.items.length;
};
const current = ([o]: Clr[]): Item => {
  const w = o.v as Walk;
  if (w.at >= 0 && w.at < w.items.length) return w.items[w.at];
  if (w.isOpen) return unsupported('Current of an enumerator that stands on no element');
  return fail('InvalidOperationException', w.at < 0 ? 'Enumeration has not started. Call MoveNext.' : 'Enumeration already finished.');
};
const WALKER: Members = {
  'bool MoveNext()': step,
  'void Reset()': ([o]) => void (o.v.at = -1),
};

define('System.Collections.IEnumerator', { kind: 'interface', help: 'Goes through a collection: MoveNext goes to the next element, Current reads it.', members: { ...WALKER, 'object Current { get; }': current } });
define('System.Collections.IDictionaryEnumerator', {
  kind: 'interface', interfaces: ['System.Collections.IEnumerator'], help: 'Goes through a Hashtable: Key and Value read the entry.',
  members: { 'object Key { get; }': (g, c, s) => (current as Data)(g, c, s)!.v.key, 'object Value { get; }': (g, c, s) => (current as Data)(g, c, s)!.v.value, 'DictionaryEntry Entry { get; }': (g) => current(g as Clr[])!.v },
});
define(ENUMERATOR, { kind: 'interface', params: ['T'], interfaces: ['System.Collections.IEnumerator', 'System.IDisposable'], help: 'Goes through a collection: MoveNext goes to the next element, Current reads it.', members: { 'T Current { get; }': current } });

const DONE: Members = { 'void Dispose()': () => undefined };
/** The enumerators of the generic collections are structs, and a member of a struct gets its data without the object around it. */
const ofStruct = (run: (g: Clr[]) => Data) => ([w]: Data[]): Data => run([{ c: '$walk', v: w }]);
const STRUCT_WALKER: Members = { 'bool MoveNext()': ofStruct(step), 'void Reset()': ofStruct(([o]) => void (o.v.at = -1)) };
const hiddenWalker = (name: string, params: string[], element: string): void =>
  define(name, { kind: 'struct', params, interfaces: [`${ENUMERATOR}<${element}>`], isNested: true, isHidden: true, zero: null, help: 'Goes through a collection.', members: { ...STRUCT_WALKER, ...DONE, [`${element} Current { get; }`]: ofStruct(current) } });

// ---- what all of them have

define('System.Collections.IEnumerable', { kind: 'interface', help: 'A collection that a program can go through.', members: { 'System.Collections.IEnumerator GetEnumerator()': ([o]) => walk(o, '$walk') } });
define('System.Collections.ICollection', {
  kind: 'interface', interfaces: ['System.Collections.IEnumerable'], help: 'A collection that knows how many elements it has.',
  members: { 'int Count { get; }': ([o]) => elements(o).length, 'void CopyTo(Array array, int index)': ([o, array, at]) => copyTo(elements(o), array, at) },
});
/** Each class has its own version of these. */
const below = ([o]: Clr[]): never => unsupported(`this member of a ${o.c}`);
define('System.Collections.IList', {
  kind: 'interface', interfaces: ['System.Collections.ICollection'], help: 'A collection whose elements have a position, from 0 on.',
  members: {
    'object get_Item(int index)': below, 'void set_Item(int index, object value)': below, 'int Add(object value)': below, 'bool Contains(object value)': below, 'int IndexOf(object value)': below, 'void Clear()': below,
    'void Insert(int index, object value)': below, 'void Remove(object value)': below, 'void RemoveAt(int index)': below,
  },
});
define('System.Collections.IDictionary', {
  kind: 'interface', interfaces: ['System.Collections.ICollection'], help: 'A collection of keys and their values.',
  members: { 'object get_Item(object key)': below, 'void set_Item(object key, object value)': below, 'void Add(object key, object value)': below, 'bool Contains(object key)': below, 'void Remove(object key)': below, 'void Clear()': below },
});
define('System.Collections.Generic.IEnumerable', { kind: 'interface', params: ['T'], interfaces: ['System.Collections.IEnumerable'], help: 'A collection of T that a program can go through.', members: { [`${ENUMERATOR}<T> GetEnumerator()`]: below } });
define('System.Collections.Generic.ICollection', {
  kind: 'interface', params: ['T'], interfaces: ['System.Collections.Generic.IEnumerable<T>'], help: 'A collection of T that knows how many elements it has.',
  members: { 'int Count { get; }': below, 'void Add(T item)': below, 'void Clear()': below, 'bool Contains(T item)': below, 'bool Remove(T item)': below },
});
define('System.Collections.Generic.IList', {
  kind: 'interface', params: ['T'], interfaces: ['System.Collections.Generic.ICollection<T>'], help: 'A collection of T whose elements have a position, from 0 on.',
  members: { 'T get_Item(int index)': below, 'void set_Item(int index, T value)': below, 'int IndexOf(T item)': below, 'void Insert(int index, T item)': below, 'void RemoveAt(int index)': below },
});
define('System.Collections.Generic.IDictionary', {
  kind: 'interface', params: ['K', 'V'], interfaces: ['System.Collections.Generic.IEnumerable<System.Collections.Generic.KeyValuePair<K,V>>'], help: 'A collection of keys and their values.',
  members: { 'int Count { get; }': below, 'V get_Item(K key)': below, 'void set_Item(K key, V value)': below, 'void Add(K key, V value)': below, 'bool ContainsKey(K key)': below, 'bool Remove(K key)': below, 'bool TryGetValue(K key, out V value)': below, 'void Clear()': below },
});

function copyTo(items: Item[], array: Clr | null, at: number): void {
  if (array === null) return missing('array');
  if (at < 0) ofRange('index', NOT_NEGATIVE);
  if (at + items.length > array.v.items.length) fail('ArgumentException', 'Destination array was not long enough. Check destIndex and length, and the array\'s lower bounds.');
  const { element } = clrType(array.c)!;
  if (element !== 'System.Object' && items.some((x) => x !== null && x.c !== element)) fail('InvalidCastException', 'At least one element in the source array could not be cast down to the destination array type.');
  replaceIn(array.v.items, at, items.length, items);
}

// ---- keys and values

const pairText = (v: Entry, context: Data): string => `[${show(v.key, context)}, ${show(v.value, context)}]`;
define(PAIR, {
  kind: 'struct', params: ['K', 'V'], zero: { key: null, value: null }, help: 'One entry of a Dictionary: its Key and its Value.',
  members: { 'new(K key, V value)': ([key, value]) => ({ key, value }), 'K Key { get; }': ([p]) => p.key, 'V Value { get; }': ([p]) => p.value, 'string ToString()': ([p], context) => pairText(p, context) },
});
define('System.Collections.DictionaryEntry', {
  kind: 'struct', zero: { key: null, value: null }, help: 'One entry of a Hashtable: its Key and its Value.',
  members: {
    'new(object key, object value)': ([key, value]) => ({ key, value }),
    'object Key { get; set; }': { get: ([p]) => p.key, set: ([p, key]) => ({ ...p, key }) },
    'object Value { get; set; }': { get: ([p]) => p.value, set: ([p, value]) => ({ ...p, value }) },
  },
});

// ---- List and ArrayList

const inside = (o: Clr, at: number): number => (at < 0 || at >= o.v.items.length ? badIndex() : at);
function grow(o: Clr, more: number): void {
  const need = o.v.items.length + more;
  checkList(need, 'list');
  if (o.v.capacity < need) o.v.capacity = Math.max(o.v.capacity === 0 ? 4 : o.v.capacity * 2, need);
}
function insertAt(o: Clr, at: number, items: Item[], message: string): void {
  if (at < 0 || at > o.v.items.length) ofRange('index', message);
  grow(o, items.length);
  replaceIn(o.v.items, at, 0, items);
  changed(o);
}
const find = (o: Clr, item: Item): number => o.v.items.findIndex((x: Item) => clrEquals(x, item));
const range = (o: Clr, from: number, count: number): void => {
  if (from < 0) ofRange('index', NOT_NEGATIVE);
  if (count < 0) ofRange('count', NOT_NEGATIVE);
  if (from + count > o.v.items.length) fail('ArgumentException', 'Offset and length were out of bounds for the array or count is greater than the number of elements from index to the end of the source collection.');
};
const given = (o: Clr | null, param = 'collection'): Item[] => (o === null ? missing(param) : elements(o).slice());
function put(o: Clr, items: Item[]): void {
  o.v.items = items.slice();
  changed(o);
}

/** The members that a List<T> and an ArrayList share. "any" is T or object. */
const listMembers = (any: string, add: string, within: string): Members => ({
  'int Count { get; }': ([o]) => o.v.items.length,
  'int Capacity { get; set; }': { get: ([o]) => o.v.capacity, set: ([o, n]) => void (n < o.v.items.length ? ofRange('value', 'capacity was less than the current size.') : (o.v.capacity = n)) },
  [`${any} get_Item(int index)`]: ([o, at]) => o.v.items[inside(o, at)],
  [`void set_Item(int index, ${any} value)`]: ([o, at, v]) => {
    o.v.items[inside(o, at)] = v;
    changed(o);
  },
  [`${add} Add(${any} item)`]: ([o, v]) => {
    grow(o, 1);
    o.v.items.push(v);
    changed(o);
    return o.v.items.length - 1;
  },
  [`void Insert(int index, ${any} item)`]: ([o, at, v]) => insertAt(o, at, [v], within),
  'void RemoveAt(int index)': ([o, at]) => {
    o.v.items.splice(inside(o, at), 1);
    changed(o);
  },
  'void RemoveRange(int index, int count)': ([o, from, count]) => {
    range(o, from, count);
    if (!count) return;
    o.v.items.splice(from, count);
    changed(o);
  },
  'void Clear()': ([o]) => put(o, []),
  [`bool Contains(${any} item)`]: ([o, v]) => find(o, v) >= 0,
  [`int IndexOf(${any} item)`]: ([o, v]) => find(o, v),
  [`int LastIndexOf(${any} item)`]: ([o, v]) => o.v.items.findLastIndex((x: Item) => clrEquals(x, v)),
  'void Sort()': ([o]) => put(o, sorted(o.v.items)),
  'void Reverse()': ([o]) => put(o, o.v.items.slice().reverse()),
});

const LIST = 'System.Collections.Generic.List';
hiddenWalker(`${LIST}.Enumerator`, ['T'], 'T');
define(LIST, {
  params: ['T'], interfaces: ['System.Collections.Generic.IList<T>', 'System.Collections.IList'], help: 'A list that grows. Its positions start at 0.',
  members: {
    'new()': (_, __, self) => ({ c: self, v: row() }),
    'new(int capacity)': ([n], _, self) => (n < 0 ? ofRange('capacity', NOT_NEGATIVE) : { c: self, v: row([], n) }),
    'new(System.Collections.Generic.IEnumerable<T> collection)': ([from], _, self) => ({ c: self, v: row(given(from)) }),
    ...listMembers('T', 'void', 'Index must be within the bounds of the List.'),
    'void AddRange(System.Collections.Generic.IEnumerable<T> collection)': ([o, from]) => insertAt(o, o.v.items.length, given(from), ''),
    'void InsertRange(int index, System.Collections.Generic.IEnumerable<T> collection)': ([o, at, from]) => insertAt(o, at, given(from), 'Index was out of range. Must be non-negative and less than the size of the collection.'),
    'bool Remove(T item)': ([o, v]) => {
      const at = find(o, v);
      if (at < 0) return false;
      o.v.items.splice(at, 1);
      changed(o);
      return true;
    },
    'void Reverse(int index, int count)': ([o, from, count]) => {
      range(o, from, count);
      put(o, [...o.v.items.slice(0, from), ...o.v.items.slice(from, from + count).reverse(), ...o.v.items.slice(from + count)]);
    },
    'int BinarySearch(T item)': ([o, v]) => search(o.v.items, v),
    [`${LIST}<T> GetRange(int index, int count)`]: ([o, from, count]) => (range(o, from, count), { c: o.c, v: row(o.v.items.slice(from, from + count)) }),
    'T[] ToArray()': ([o]) => arrayOf(args(o)[0], o.v.items.slice()),
    'void CopyTo(T[] array)': ([o, array]) => copyTo(o.v.items, array, 0),
    'void CopyTo(T[] array, int arrayIndex)': ([o, array, at]) => copyTo(o.v.items, array, at),
    'void TrimExcess()': ([o]) => void (o.v.items.length < Math.trunc(o.v.capacity * 0.9) && (o.v.capacity = o.v.items.length)),
    [`${LIST}.Enumerator<T> GetEnumerator()`]: ([o]) => walk(o, `${LIST}.Enumerator<${args(o)[0]}>`).v,
  },
});

function search(items: Item[], v: Item): number {
  let [low, high] = [0, items.length - 1];
  while (low <= high) {
    const middle = low + ((high - low) >> 1);
    const order = clrCompare(items[middle], v);
    if (order === 0) return middle;
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return ~low;
}

define('System.Collections.ArrayList', {
  interfaces: ['System.Collections.IList', 'System.ICloneable'], help: 'A list that takes values of all types. Its positions start at 0.',
  members: {
    'new()': () => ({ c: 'System.Collections.ArrayList', v: row() }),
    'new(int capacity)': ([n]) => (n < 0 ? ofRange('capacity', "'capacity' must be non-negative.") : { c: 'System.Collections.ArrayList', v: row([], n) }),
    'new(System.Collections.ICollection c)': ([from]) => ({ c: 'System.Collections.ArrayList', v: row(from === null ? fail('ArgumentNullException', 'Collection cannot be null.', 'c') : elements(from).slice()) }),
    ...listMembers('object', 'int', 'Insertion index was out of range. Must be non-negative and less than or equal to size.'),
    'void AddRange(System.Collections.ICollection c)': ([o, from]) => insertAt(o, o.v.items.length, from === null ? fail('ArgumentNullException', 'Collection cannot be null.', 'c') : elements(from).slice(), ''),
    'void Remove(object obj)': ([o, v]) => {
      const at = find(o, v);
      if (at < 0) return;
      o.v.items.splice(at, 1);
      changed(o);
    },
    'object Clone()': ([o]) => ({ c: o.c, v: row(o.v.items.slice(), o.v.items.length) }),
    'object[] ToArray()': ([o]) => arrayOf('System.Object', o.v.items.slice()),
    'Array ToArray(Type type)': ([o, type]) => {
      if (type === null) missing('type');
      const element = type.v.name ?? unsupported('an array of X++ values');
      const array = arrayOf(element, o.v.items.map(() => null));
      copyTo(o.v.items, array, 0);
      return array;
    },
    'void CopyTo(Array array)': ([o, array]) => copyTo(o.v.items, array, 0),
    'System.Collections.IEnumerator GetEnumerator()': ([o]) => walk(o, '$walk'),
  },
});

// ---- Dictionary, HashSet and Hashtable

define('System.Collections.Generic.IEqualityComparer', { kind: 'interface', params: ['T'], help: 'Decides which keys are the same.' });
const comparer = (noCase: boolean) => () => ({ c: 'System.StringComparer', v: { noCase } });
define('System.StringComparer', {
  interfaces: ['System.Collections.Generic.IEqualityComparer<System.String>'], help: 'Decides which texts are the same key of a Dictionary.',
  members: { 'static StringComparer Ordinal { get; }': comparer(false), 'static StringComparer OrdinalIgnoreCase { get; }': comparer(true), 'static StringComparer CurrentCulture { get; }': null, 'static StringComparer CurrentCultureIgnoreCase { get; }': null, 'static StringComparer InvariantCulture { get; }': null, 'static StringComparer InvariantCultureIgnoreCase { get; }': null },
});

const DICTIONARY = 'System.Collections.Generic.Dictionary';
const key = (k: Item): Item => k ?? missing('key');
const SAME_KEY = 'An item with the same key has already been added.';
for (const [part, element] of [['KeyCollection', 'K'], ['ValueCollection', 'V']] as const) {
  hiddenWalker(`${DICTIONARY}.${part}.Enumerator`, ['K', 'V'], element);
  define(`${DICTIONARY}.${part}`, {
    params: ['K', 'V'], interfaces: [`System.Collections.Generic.ICollection<${element}>`, 'System.Collections.ICollection'], isNested: true, isHidden: true, help: `All ${part === 'KeyCollection' ? 'keys' : 'values'} of a Dictionary.`,
    members: {
      'int Count { get; }': ([o]) => o.v.of.index.size,
      [`void CopyTo(${element}[] array, int index)`]: ([o, array, at]) => copyTo(elements(o), array, at),
      [`${DICTIONARY}.${part}.Enumerator<K,V> GetEnumerator()`]: ([o]) => walk(o, `${DICTIONARY}.${part}.Enumerator<${args(o).join(',')}>`).v,
    },
  });
}
define(`${DICTIONARY}.Enumerator`, { kind: 'struct', params: ['K', 'V'], interfaces: [`${ENUMERATOR}<${PAIR}<K,V>>`], isNested: true, isHidden: true, zero: null, help: 'Goes through a Dictionary.', members: { ...STRUCT_WALKER, ...DONE, [`${PAIR}<K,V> Current { get; }`]: (g) => (ofStruct(current)(g) as Clr).v } });
define(DICTIONARY, {
  params: ['K', 'V'], interfaces: ['System.Collections.Generic.IDictionary<K,V>', 'System.Collections.IDictionary'], help: 'Keeps a value for each key and finds it fast.',
  members: {
    'new()': (_, __, self) => ({ c: self, v: table() }),
    'new(int capacity)': ([n], _, self) => (n < 0 ? ofRange('capacity') : { c: self, v: table() }),
    'new(System.Collections.Generic.IDictionary<K,V> dictionary)': ([from], _, self) => {
      const t = table();
      if (from === null) missing('dictionary');
      for (const e of entries(from.v)) insert(t, e.key, e.value);
      return { c: self, v: t };
    },
    'new(System.Collections.Generic.IEqualityComparer<K> comparer)': ([c], _, self) => ({ c: self, v: table(c?.v.noCase) }),
    'int Count { get; }': ([o]) => o.v.index.size,
    'V get_Item(K key)': ([o, k]) => (entryOf(o.v, key(k)) ?? fail('Collections.Generic.KeyNotFoundException', 'The given key was not present in the dictionary.')).value,
    'void set_Item(K key, V value)': ([o, k, v]) => {
      const entry = entryOf(o.v, key(k));
      if (!entry) return insert(o.v, k, v);
      entry.value = v;
      o.v.changes++;
    },
    'void Add(K key, V value)': ([o, k, v]) => (entryOf(o.v, key(k)) ? fail('ArgumentException', SAME_KEY) : insert(o.v, k, v)),
    'bool Remove(K key)': ([o, k]) => remove(o.v, key(k)),
    'bool ContainsKey(K key)': ([o, k]) => entryOf(o.v, key(k)) !== undefined,
    'bool ContainsValue(V value)': ([o, v]) => entries(o.v).some((e) => clrEquals(e.value, v)),
    'bool TryGetValue(K key, out V value)': (list) => {
      const entry = entryOf(list[0].v, key(list[1]));
      list[2] = entry ? entry.value : zero(args(list[0])[1]);
      return entry !== undefined;
    },
    'void Clear()': ([o]) => clear(o.v),
    [`${DICTIONARY}.KeyCollection<K,V> Keys { get; }`]: ([o]) => ({ c: `${DICTIONARY}.KeyCollection<${args(o).join(',')}>`, v: { of: o.v } }),
    [`${DICTIONARY}.ValueCollection<K,V> Values { get; }`]: ([o]) => ({ c: `${DICTIONARY}.ValueCollection<${args(o).join(',')}>`, v: { of: o.v } }),
    [`${DICTIONARY}.Enumerator<K,V> GetEnumerator()`]: ([o]) => walk(o, `${DICTIONARY}.Enumerator<${args(o).join(',')}>`).v,
  },
});
const zero = (type: string): Item => {
  const t = clrType(type)!;
  return t.kind === 'struct' || t.kind === 'enum' ? { c: type, v: t.zero } : null;
};

const SET = 'System.Collections.Generic.HashSet';
hiddenWalker(`${SET}.Enumerator`, ['T'], 'T');
const drop = (t: Table, item: Item): boolean => {
  const isGone = remove(t, item);
  // An empty HashSet starts at its first place again, a Dictionary does not.
  if (isGone && !t.index.size) Object.assign(t, { slots: [], free: [] });
  return isGone;
};
const other = (o: Clr | null): Item[] => given(o, 'other');
const unique = (t: Table, items: Item[]): Map<unknown, Item> => new Map(items.map((x) => [keyOf(t, x), x]));
define(SET, {
  params: ['T'], interfaces: ['System.Collections.Generic.ICollection<T>'], assembly: 'System.Core', help: 'Keeps each value only once.',
  members: {
    'new()': (_, __, self) => ({ c: self, v: table() }),
    'new(System.Collections.Generic.IEnumerable<T> collection)': ([from], _, self) => {
      const t = table();
      for (const item of given(from)) if (!entryOf(t, item)) insert(t, item, null);
      return { c: self, v: t };
    },
    'new(System.Collections.Generic.IEqualityComparer<T> comparer)': ([c], _, self) => ({ c: self, v: table(c?.v.noCase) }),
    'int Count { get; }': ([o]) => o.v.index.size,
    'bool Add(T item)': ([o, v]) => (entryOf(o.v, v) ? false : (insert(o.v, v, null), true)),
    'bool Remove(T item)': ([o, v]) => drop(o.v, v),
    'bool Contains(T item)': ([o, v]) => entryOf(o.v, v) !== undefined,
    'void Clear()': ([o]) => clear(o.v),
    'void UnionWith(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => other(from).forEach((v) => entryOf(o.v, v) ?? insert(o.v, v, null)),
    'void ExceptWith(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => (o.v === from?.v ? clear(o.v) : other(from).forEach((v) => drop(o.v, v))),
    'void IntersectWith(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => {
      const keep = unique(o.v, other(from));
      for (const e of entries(o.v)) if (!keep.has(keyOf(o.v, e.key))) drop(o.v, e.key);
    },
    'bool Overlaps(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => other(from).some((v) => entryOf(o.v, v)),
    'bool SetEquals(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => {
      const list = unique(o.v, other(from));
      return list.size === o.v.index.size && [...list.values()].every((v) => entryOf(o.v, v));
    },
    'bool IsSubsetOf(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => {
      const list = unique(o.v, other(from));
      return entries(o.v).every((e) => list.has(keyOf(o.v, e.key)));
    },
    'bool IsSupersetOf(System.Collections.Generic.IEnumerable<T> other)': ([o, from]) => other(from).every((v) => entryOf(o.v, v)),
    'void CopyTo(T[] array)': ([o, array]) => copyTo(elements(o), array, 0),
    [`${SET}.Enumerator<T> GetEnumerator()`]: ([o]) => walk(o, `${SET}.Enumerator<${args(o)[0]}>`).v,
  },
});

const HASH = 'System.Collections.Hashtable';
const hashKey = (k: Item): Item => k ?? fail('ArgumentNullException', 'Key cannot be null.', 'key');
const hashList = (part: 'key' | 'value') => ([o]: Clr[]) => ({ c: 'System.Collections.ArrayList', v: row(inOrder(o).map((e) => e[part])) });
define(HASH, {
  interfaces: ['System.Collections.IDictionary', 'System.ICloneable'], help: 'Keeps a value of any type for each key.',
  members: {
    'new()': () => ({ c: HASH, v: table() }),
    'new(int capacity)': ([n]) => (n < 0 ? ofRange('capacity', NOT_NEGATIVE) : { c: HASH, v: table() }),
    'int Count { get; }': ([o]) => o.v.index.size,
    'object get_Item(object key)': ([o, k]) => entryOf(o.v, hashKey(k))?.value ?? null,
    'void set_Item(object key, object value)': ([o, k, v]) => {
      const entry = entryOf(o.v, hashKey(k));
      if (!entry) return insert(o.v, k, v);
      entry.value = v;
      o.v.changes++;
    },
    'void Add(object key, object value)': ([o, k, v], context) => {
      const entry = entryOf(o.v, hashKey(k));
      if (entry) fail('ArgumentException', `Item has already been added. Key in dictionary: '${show(entry.key, context)}'  Key being added: '${show(k, context)}'`);
      insert(o.v, k, v);
    },
    'void Remove(object key)': ([o, k]) => void remove(o.v, hashKey(k)),
    'bool Contains(object key)': ([o, k]) => entryOf(o.v, hashKey(k)) !== undefined,
    'bool ContainsKey(object key)': ([o, k]) => entryOf(o.v, hashKey(k)) !== undefined,
    'bool ContainsValue(object value)': ([o, v]) => entries(o.v).some((e) => clrEquals(e.value, v)),
    'void Clear()': ([o]) => clear(o.v),
    'System.Collections.ICollection Keys { get; }': hashList('key') as Data,
    'System.Collections.ICollection Values { get; }': hashList('value') as Data,
    'System.Collections.IDictionaryEnumerator GetEnumerator()': ([o]) => walk(o, '$walkEntries'),
  },
});

// ---- Queue and Stack

for (const isOpen of [true, false]) {
  const any = isOpen ? 'T' : 'object';
  const space = isOpen ? 'System.Collections.Generic' : 'System.Collections';
  const more = isOpen ? { params: ['T'], interfaces: ['System.Collections.Generic.IEnumerable<T>', 'System.Collections.ICollection'], assembly: 'System' as const } : { interfaces: ['System.Collections.ICollection'] };
  const shared = (name: string): Members => ({
    'new()': (_, __, self) => ({ c: self, v: row() }),
    'new(int capacity)': ([n], _, self) => (n < 0 ? ofRange('capacity', NOT_NEGATIVE) : { c: self, v: row() }),
    [isOpen ? 'new(System.Collections.Generic.IEnumerable<T> collection)' : 'new(System.Collections.ICollection col)']: ([from], _, self) => ({ c: self, v: row(given(from, isOpen ? 'collection' : 'col')) }),
    'int Count { get; }': ([o]) => o.v.items.length,
    'void Clear()': ([o]) => put(o, []),
    [`bool Contains(${any} item)`]: ([o, v]) => find(o, v) >= 0,
    [`${any}[] ToArray()`]: ([o]) => arrayOf(isOpen ? args(o)[0] : 'System.Object', elements(o).slice()),
    ...(isOpen ? { [`${space}.${name}.Enumerator<T> GetEnumerator()`]: ([o]: Clr[]) => walk(o, `${space}.${name}.Enumerator<${args(o)[0]}>`).v } : { 'System.Collections.IEnumerator GetEnumerator()': ([o]: Clr[]) => walk(o, '$walk') }),
  });
  const take = (o: Clr, atEnd: boolean, isTaken: boolean): Item => {
    const { items } = o.v as Row;
    if (!items.length) return fail('InvalidOperationException', atEnd ? 'Stack empty.' : 'Queue empty.');
    if (!isTaken) return atEnd ? items.at(-1)! : items[0];
    o.v.changes++;
    return atEnd ? items.pop()! : items.shift()!;
  };
  const push = ([o, v]: Data[]): void => {
    o.v.items.push(v);
    changed(o);
  };
  if (isOpen) for (const name of ['Queue', 'Stack']) hiddenWalker(`${space}.${name}.Enumerator`, ['T'], 'T');
  define(`${space}.Queue`, { ...more, help: 'A row where the first value that goes in comes out first.', members: { ...shared('Queue'), [`void Enqueue(${any} item)`]: push, [`${any} Dequeue()`]: ([o]) => take(o, false, true), [`${any} Peek()`]: ([o]) => take(o, false, false) } });
  define(`${space}.Stack`, { ...more, help: 'A pile where the last value that goes in comes out first.', members: { ...shared('Stack'), [`void Push(${any} item)`]: push, [`${any} Pop()`]: ([o]) => take(o, true, true), [`${any} Peek()`]: ([o]) => take(o, true, false) } });
}

