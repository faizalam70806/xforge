// How much memory a program holds. JavaScript does not tell it, so the VM adds up roughly what the program makes.
// When that is a lot, it counts what the program can still reach. Only this number is compared with the budget.

import type { Program } from './bytecode.ts';
import { ownRowsSize } from './sql/run.ts';
import { indexSize, type Rows } from './data/store.ts';
import { isSorted, type Sorted } from './library/sorted.ts';
import { isShared, RunError, type Arr, type Con, type Cursor, type Obj, type Rec, type Steps, type Value } from './runtime.ts';
import type { VmState } from './vm.ts';
import type { Clr } from './clr/types.ts';

export interface Memory {
  /** So many bytes may be reachable. */
  budget: number;
  /** The bytes at the last count, and everything that was made since then. */
  used: number;
  /** When used is higher than this, it is time to count. */
  next: number;
  /** The number of the last count. An object keeps it to tell that it has been counted. */
  count: number;
}

const MB = 2 ** 20;
/** For a computer. The page gives a smaller one to phones. With twice as much, the browser needs up to 0.4 s to tidy up its memory, and meanwhile it hears no Stop. */
const BUDGET = 256 * MB;

export const newMemory = (budget = BUDGET): Memory => ({ budget, used: 0, next: budget / 2, count: 0 });

// Bytes in the engine of Node, a little too many for a browser. tests/stress.ts compares them with the real memory.
const SLOT = 12;
const LIST = 32;
const TEXT = 24;
const NUMBER = 56;
const FIRST_ROOM = 16;
/** Shorter texts are not worth the search for a second place that has the same one. */
const SHORT_TEXT = 256;

/** Roughly what a new value adds. */
export function weigh(v: Value | undefined): number {
  if (typeof v === 'string') return TEXT + v.length;
  if (typeof v !== 'object' || v === null) return 16;
  if ('items' in v && !v.shares) return LIST * 2 + v.items.length * SLOT;
  if ('f' in v) return weighObject(v);
  if ('c' in v) return typeof v.v === 'string' ? TEXT + LIST + v.v.length : LIST * 2 + (Array.isArray(v.v?.items) ? v.v.items.length * SLOT : 0);
  return NUMBER;
}

/** What a longer container adds. Often it takes over the list of the shorter one. */
export const weighJoin = ({ items }: Con, more: number): number => LIST * 2 + (isShared(items) ? more : items.length) * SLOT;

function weighObject({ f }: Obj): number {
  let size = LIST * 2 + f.length * SLOT;
  // A List, Set or Map keeps its elements in the part before the last one.
  const part = f[f.length - 2] as Value | Sorted | undefined;
  if (typeof part === 'object' && part !== null) size += isSorted(part) ? part.size * SLOT * 2 : 'items' in part ? part.items.length * SLOT : 0;
  return size;
}

interface Holder {
  /** Such as: a List, the table CustTable */
  name: string;
  count: number;
  /** Such as: elements, rows */
  what: string;
}

/** Counts what the program can reach. An error when that is more than the budget. */
export function* countMemory(program: Program, state: VmState): Steps<void> {
  const { memory, data } = state;
  const count = ++memory.count;
  const todo: object[] = [];
  const seen = new Set<object>();
  const texts = new Set<string>();
  const objects = new Map<number | string, number>();
  let largest: Holder = { name: '', count: 0, what: '' };
  let total = 0;
  let inTexts = 0;
  let work = 0;

  const holds = (name: string, size: number, what = 'elements'): void => {
    if (size > largest.count) largest = { name, count: size, what };
  };
  /** Counts a value. What is inside of an object comes later. */
  const look = (v: unknown): void => {
    work++;
    if (typeof v === 'string') {
      if (v.length > SHORT_TEXT) {
        if (texts.has(v)) return;
        texts.add(v);
      }
      total += TEXT + v.length;
      inTexts += v.length;
    } else if (typeof v === 'bigint') total += TEXT;
    else if (typeof v === 'object' && v !== null) {
      if ('m' in v || 't' in v) total += NUMBER;
      else todo.push(v);
    }
  };
  const long: { list: readonly unknown[]; from: number }[] = [];
  const all = (list: readonly unknown[]): void => {
    total += LIST + list.length * SLOT;
    if (list.length > PART) long.push({ list, from: 0 });
    else for (const v of list) look(v);
  };
  /** The same list or object is counted once. */
  const isNew = (o: object): boolean => !seen.has(o) && seen.add(o) !== undefined;

  const inside = (o: object): void => {
    if ('c' in o && 'v' in o) {
      const { c, v } = o as Clr;
      if (!isNew(o)) return;
      total += LIST;
      if (typeof v === 'object' && v !== null && Array.isArray(v.items)) {
        if (!isNew(v)) return;
        const { items, ...others } = v as { items: unknown[] };
        if (isNew(items)) {
          const name = c.replace(/^[\w.]*\.(?=\w)/, '');
          holds(`${/^[AEIO]/.test(name) ? 'an' : 'a'} ${name}`, items.length);
          all(items);
        }
        all(Object.values(others));
      } else look(v);
    } else if ('items' in o) {
      const con = o as Con;
      total += LIST;
      const list = con.shares ?? con.items;
      // A short one without anything inside is counted for each place that has it.
      if (con.shares || isShared(list) || list.length > 8 || list.some((v) => typeof v === 'object' && v !== null)) {
        if (!isNew(list)) return;
        holds('a container', list.length);
      }
      all(list);
    } else if ('f' in o) {
      const object = o as Obj;
      if (object.seen === count) return;
      object.seen = count;
      const { cls, f } = object;
      total += LIST;
      objects.set(cls, (objects.get(cls) ?? 0) + 1);
      all(f);
      if (typeof cls === 'string') {
        const part = f[f.length - 2] as Value | Sorted | undefined;
        if (isSorted(part)) holds(`a ${cls}`, part.size, cls === 'Map' ? 'keys' : 'elements');
        else if (part !== undefined && cls === 'List') {
          const { length } = (part as Con).items;
          holds('a List', length);
          // JavaScript keeps room for the first elements.
          total += Math.max(0, FIRST_ROOM - length) * SLOT;
        }
      }
      if ('b' in o) {
        const { orig, cursor } = (o as Rec).b;
        total += LIST * 3 + (orig ? orig.length * SLOT : 0);
        if (cursor) todo.push(cursor);
      }
    } else if ('a' in o && 'zero' in o) {
      const array = o as Arr;
      if (!isNew(array)) return;
      holds('an array', array.a.length);
      all(array.a);
    } else if (isSorted(o)) {
      total += (o.homes ? o.homes.size * LIST * 2 : 0) + LIST;
      for (const block of o.keys) all(block);
      for (const block of o.values ?? []) all(block);
    } else if ('buffers' in o) {
      const { rows, buffers } = o as Cursor;
      if (!isNew(o)) return;
      holds('a select', rows.length, 'records');
      total += rows.length * (LIST + SLOT * buffers.length);
      for (const rec of buffers) todo.push(rec);
    } else if (isNew(o)) {
      // Something of .NET, or a part of it.
      if (Array.isArray(o)) {
        holds('a collection of .NET', o.length);
        all(o);
      } else if (o instanceof Map) {
        holds('a collection of .NET', o.size);
        for (const [key, value] of o) (look(key), look(value));
        total += o.size * SLOT * 4;
      } else all(Object.values(o));
    }
  };
  const allRows = function* (name: string, rows: Rows): Steps<void> {
    holds(name, rows.size, 'rows');
    total += indexSize(rows);
    for (const row of rows.values()) {
      all(row);
      total += SLOT * 4;
      if (work > PART) yield* check();
    }
  };
  /** Gives the page its turn, and stops as soon as it is clear that there is too much. */
  function* check(): Steps<void> {
    work = 0;
    if (total > memory.budget) throw new RunError(`The program fills the memory of the playground (${Math.round(memory.budget / MB)} MB).${cause()}`, 'limit');
    yield;
  }
  const cause = (): string => {
    const number = (n: number): string => n.toLocaleString('en');
    const [cls, most] = [...objects].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [number | string, number]);
    let likely = '';
    if (inTexts > total / 2) likely = `very long texts, ${number(inTexts)} characters together`;
    else if (most > largest.count) likely = `${number(most)} ${typeof cls === 'number' && program.classes[cls].table ? 'records' : 'objects'} of ${typeof cls === 'number' ? program.classes[cls].name : cls}`;
    else if (largest.count) likely = `${largest.name} with ${number(largest.count)} ${largest.what}`;
    return likely && ` The likely cause: ${likely}. Does a loop go on without an end?`;
  };

  all(state.stack);
  all(state.statics);
  todo.push(...[state.shared.cache, state.shared.objectCache, state.net.last].filter((o) => o !== undefined));
  for (const h of state.handlers) if (h.caught?.clr) todo.push(h.caught.clr);
  for (const text of state.messages.texts) look(text);
  for (const file of Object.values(data.disk)) look(file.text);
  total += ownRowsSize(data) + state.frames.length * SLOT * 8;
  while (todo.length || long.length) {
    const next = long.pop();
    if (next) {
      const to = Math.min(next.from + PART, next.list.length);
      for (let i = next.from; i < to; i++) look(next.list[i]);
      if (to < next.list.length) long.push({ ...next, from: to });
    } else inside(todo.pop()!);
    if (work > PART) yield* check();
  }
  for (const [key, rows] of Object.entries(data.tables)) yield* allRows(`the table ${program.classes.find((c) => c.table?.root === key)?.name ?? key}`, rows);
  for (const rows of Object.values(data.temporary)) yield* allRows('a temporary table', rows);
  for (const { rows } of Object.values(data.before)) total += rows.size * SLOT * 40;
  yield* check();
  memory.used = total;
  memory.next = total + Math.max(memory.budget / 8, (memory.budget - total) / 2);
}

/** So many values before the page gets its turn. */
const PART = 10_000;
