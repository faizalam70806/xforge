// Values in their order, for Set and Map. They lie in blocks: in one long array, each new value would move half of the others.

import { decCompare, type Dec } from '../decimal.ts';
import { aKind, compareText, isObj, kindOf, unsupported, type Box, type Con, type Value } from '../runtime.ts';

export interface Sorted {
  keys: Value[][];
  /** The values of a Map, each at the place of its key. */
  values?: Value[][];
  size: number;
  /** The block that at() has used last, and the position of its first key. */
  near: number;
  start: number;
  /** Objects have no order. This tells the block of each one. */
  homes?: Map<Value, Value[]>;
}

/** A block with so many keys becomes two. */
const MOST = 512;
/** A place in the blocks as one number: the block, and the position inside of it. */
const WIDTH = 1024;

export const newSorted = (isMap: boolean): Sorted => ({ keys: [], ...(isMap ? { values: [] } : {}), size: 0, near: 0, start: 0 });

/** Keys that are in order already. */
export function sortedOf(keys: Value[], values?: Value[]): Sorted {
  const result = newSorted(values !== undefined);
  for (let i = 0; i < keys.length; i += MOST / 2) {
    const block = keys.slice(i, i + MOST / 2);
    result.keys.push(block);
    if (values) result.values!.push(values.slice(i, i + MOST / 2));
    if (isObj(block[0])) for (const key of block) (result.homes ??= new Map()).set(key, block);
  }
  result.size = keys.length;
  return result;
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

/** The place of a key, or where it belongs, as -1 - place. */
export function find(sorted: Sorted, key: Value): number {
  const { keys, homes } = sorted;
  const last = Math.max(0, keys.length - 1);
  if (isObj(key)) {
    const block = homes?.get(key);
    return block ? keys.indexOf(block) * WIDTH + block.indexOf(key) : -1 - (last * WIDTH + (keys[last]?.length ?? 0));
  }
  let low = 0;
  let high = last;
  // The first block whose last key is not in front of this one.
  while (low < high) {
    const middle = (low + high) >> 1;
    const order = compare(keys[middle][keys[middle].length - 1], key);
    if (order === 0) return middle * WIDTH + keys[middle].length - 1;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  const at = low;
  const block = keys[at] ?? [];
  low = 0;
  high = block.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const order = compare(block[middle], key);
    if (order === 0) return at * WIDTH + middle;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  return -1 - (at * WIDTH + low);
}

export const keyAt = ({ keys }: Sorted, place: number): Value => keys[Math.floor(place / WIDTH)][place % WIDTH];
export const valueAt = ({ values }: Sorted, place: number): Value => values![Math.floor(place / WIDTH)][place % WIDTH];
export function replaceAt({ values }: Sorted, place: number, value: Value): void {
  values![Math.floor(place / WIDTH)][place % WIDTH] = value;
}

/** Puts a new key at the place that find gave. */
export function insertAt(sorted: Sorted, place: number, key: Value, value?: Value): void {
  const { keys, values } = sorted;
  let at = Math.floor(place / WIDTH);
  let inside = place % WIDTH;
  if (!keys.length) {
    keys.push([]);
    values?.push([]);
  }
  if (keys[at].length === MOST) {
    // Keys often come in their order. Then the full blocks stay full.
    const cut = at === keys.length - 1 && inside === MOST ? MOST : MOST / 2;
    const block = keys[at].splice(cut);
    keys.splice(at + 1, 0, block);
    values?.splice(at + 1, 0, values[at].splice(cut));
    if (sorted.homes) for (const k of block) sorted.homes.set(k, block);
    if (inside >= cut) {
      at++;
      inside -= cut;
    }
  }
  keys[at].splice(inside, 0, key);
  values?.[at].splice(inside, 0, value!);
  if (isObj(key)) (sorted.homes ??= new Map()).set(key, keys[at]);
  sorted.size++;
  sorted.near = sorted.start = 0;
}

export function removeAt(sorted: Sorted, place: number): void {
  const { keys, values } = sorted;
  const at = Math.floor(place / WIDTH);
  const [key] = keys[at].splice(place % WIDTH, 1);
  values?.[at].splice(place % WIDTH, 1);
  sorted.homes?.delete(key);
  if (!keys[at].length) {
    keys.splice(at, 1);
    values?.splice(at, 1);
  }
  sorted.size--;
  sorted.near = sorted.start = 0;
}

/** The place of the key at a position from 0 on. Quick for one that goes through all of them. */
export function placeAt(sorted: Sorted, position: number): number {
  const { keys } = sorted;
  if (position < sorted.start) sorted.near = sorted.start = 0;
  while (position >= sorted.start + keys[sorted.near].length) sorted.start += keys[sorted.near++].length;
  return sorted.near * WIDTH + position - sorted.start;
}

/** The position of a place. */
export function positionOf({ keys }: Sorted, place: number): number {
  let position = place % WIDTH;
  for (let i = Math.floor(place / WIDTH) - 1; i >= 0; i--) position += keys[i].length;
  return position;
}

export function copyOf({ keys, values, homes, size }: Sorted): Sorted {
  if (homes) return sortedOf(keys.flat(), values?.flat());
  const copy = newSorted(values !== undefined);
  return Object.assign(copy, { keys: keys.map((b) => b.slice()), size }, values && { values: values.map((b) => b.slice()) });
}

export const isSorted = (v: unknown): v is Sorted => typeof v === 'object' && v !== null && 'near' in v;

/** All elements of a List, Set or Array, or the keys of a Map. */
export const elementsOf = (part: Value | Sorted): Value[] => (isSorted(part) ? part.keys.flat() : (part as Con).items);
/** The values of a Map in the order of its keys. */
export const valuesOf = (part: Value | Sorted): Value[] => (part as unknown as Sorted).values!.flat();
/** Without making a list of them. */
export const countOf = (part: Value | Sorted): number => (isSorted(part) ? part.size : ((part as Con | undefined)?.items?.length ?? -1));
