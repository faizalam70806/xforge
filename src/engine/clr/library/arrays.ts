// System.Array: an array of .NET, such as new System.String[2]().
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.array.

import { replaceIn, unsupported } from '../../runtime.ts';
import { clrType, define, isStruct, zeroOf, type Clr } from '../types.ts';
import { clrEquals, fail, missing } from '../values.ts';
import { known } from './basic.ts';
import { sorted, walk } from './collections.ts';
import { arrayOf } from './shared.ts';

interface ArrayData { items: (Clr | null)[]; sizes: number[] }

function place({ sizes }: ArrayData, at: number[]): number {
  if (at.length !== sizes.length) return fail('ArgumentException', sizes.length === 1 ? 'Array was not a one-dimensional array.' : sizes.length === 2 ? 'Array was not a two-dimensional array.' : 'Indices length does not match the array rank.');
  let index = 0;
  at.forEach((n, i) => {
    if (n < 0 || n >= sizes[i]) fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.');
    index = index * sizes[i] + n;
  });
  return index;
}

/** SetValue takes a value that fits the elements, and makes a small whole number larger. */
function setItem(array: Clr, value: Clr | null, at: number[]): void {
  const { element } = clrType(array.c)!;
  const index = place(array.v, at);
  if (value === null) return void (array.v.items[index] = zeroOf(element!));
  if (value.c !== element && element !== 'System.Object') {
    const type = clrType(value.c);
    const isBelow = type && !isStruct(element!) && (clrType(element!)!.kind === 'interface' ? unsupported(`a value in an array of ${element}`) : lineageHas(value.c, element!));
    if (!isBelow) {
      if (isStruct(element!) && type && isStruct(value.c)) unsupported(`a ${value.c} in an array of ${element}`);
      return fail('InvalidCastException', 'Object cannot be stored in an array of this type.');
    }
  }
  array.v.items[index] = value;
}
const lineageHas = (name: string, base: string): boolean => {
  for (let t = clrType(name); t; t = t.base ? clrType(t.base) : undefined) if (t.name === base) return true;
  return false;
};

const oneDimension = (a: Clr): (Clr | null)[] => (a.v.sizes.length === 1 ? a.v.items : fail('RankException', 'Only single dimension arrays are supported here.'));

define('System.Array', {
  interfaces: ['System.ICloneable', 'System.Collections.IList', 'System.Collections.ICollection', 'System.Collections.IEnumerable'], help: 'An array of .NET. Its positions start at 0. GetValue reads one, SetValue writes it.',
  members: {
    'int Length { get; }': ([a]) => a.v.items.length,
    'long LongLength { get; }': ([a]) => BigInt(a.v.items.length),
    'int Count { get; }': null,
    'int Rank { get; }': ([a]) => a.v.sizes.length,
    'object GetValue(int index)': ([a, i]) => a.v.items[place(a.v, [i])],
    'object GetValue(int index1, int index2)': ([a, i, j]) => a.v.items[place(a.v, [i, j])],
    'object GetValue(int index1, int index2, int index3)': ([a, i, j, k]) => a.v.items[place(a.v, [i, j, k])],
    'void SetValue(object value, int index)': ([a, v, i]) => setItem(a, v, [i]),
    'void SetValue(object value, int index1, int index2)': ([a, v, i, j]) => setItem(a, v, [i, j]),
    'void SetValue(object value, int index1, int index2, int index3)': ([a, v, i, j, k]) => setItem(a, v, [i, j, k]),
    'int GetLength(int dimension)': ([a, n]) => a.v.sizes[n] ?? fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.'),
    'int GetLowerBound(int dimension)': ([a, n]) => (n in a.v.sizes ? 0 : fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.')),
    'int GetUpperBound(int dimension)': ([a, n]) => (n in a.v.sizes ? a.v.sizes[n] - 1 : fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.')),
    'object Clone()': ([a]: Clr[]) => ({ c: a.c, v: { items: a.v.items.slice(), sizes: a.v.sizes } }),
    'void CopyTo(Array array, int index)': ([a, b, at]) => copyItems(a, 0, b, at, a.v.items.length),
    'System.Collections.IEnumerator GetEnumerator()': ([a]) => walk(a, '$walk'),
    'static void Sort(Array array)': ([a]) => {
      if (a === null) missing('array');
      replaceIn(a.v.items, 0, a.v.items.length, sorted(oneDimension(a)));
    },
    'static void Reverse(Array array)': ([a]) => void (a === null ? missing('array') : oneDimension(a).reverse()),
    'static int IndexOf(Array array, object value)': ([a, v]) => (a === null ? missing('array') : oneDimension(a).findIndex((x) => clrEquals(x, v))),
    'static int LastIndexOf(Array array, object value)': ([a, v]) => (a === null ? missing('array') : oneDimension(a).findLastIndex((x) => clrEquals(x, v))),
    'static void Clear(Array array, int index, int length)': ([a, from, count]) => {
      if (a === null) missing('array');
      if (from < 0 || count < 0 || from + count > a.v.items.length) fail('IndexOutOfRangeException', 'Index was outside the bounds of the array.');
      a.v.items.fill(zeroOf(clrType(a.c)!.element!), from, from + count);
    },
    'static void Copy(Array sourceArray, Array destinationArray, int length)': ([a, b, count]) => copyItems(a, 0, b, 0, count),
    'static void Copy(Array sourceArray, int sourceIndex, Array destinationArray, int destinationIndex, int length)': ([a, from, b, to, count]) => copyItems(a, from, b, to, count),
    'static Array CreateInstance(Type elementType, int length)': ([type, length]) => {
      if (length < 0) fail('ArgumentOutOfRangeException', 'Non-negative number required.', 'length');
      if (length > 1_000_000) unsupported('an array with more than 1 million elements');
      return arrayOf(known(type), new Array(length).fill(zeroOf(known(type))));
    },
    'static int BinarySearch(Array array, object value)': null,
  },
});

function copyItems(a: Clr | null, from: number, b: Clr | null, to: number, count: number): void {
  if (a === null || b === null) return missing(a === null ? 'sourceArray' : 'destinationArray');
  if (a.c !== b.c) unsupported('copying between arrays with different types');
  if (count < 0) fail('ArgumentOutOfRangeException', 'Non-negative number required.', 'length');
  if (from < 0 || to < 0) unsupported('copying an array from a position below 0');
  if (from + count > a.v.items.length) fail('ArgumentException', 'Source array was not long enough. Check srcIndex and length, and the array\'s lower bounds.');
  if (to + count > b.v.items.length) fail('ArgumentException', 'Destination array was not long enough. Check destIndex and length, and the array\'s lower bounds.');
  replaceIn(b.v.items, to, count, a.v.items.slice(from, from + count));
}
