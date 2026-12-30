// The debugger: where a program pauses, how it goes on, and what its variables hold.
// A program that is started with it has an instruction HALT in front of each statement. Others do not, so they lose no time.

import type { FunctionCode, Program } from './bytecode.ts';
import type { Clr } from './clr/types.ts';
import { clrText } from './clr/values.ts';
import { elements } from './clr/library/collections.ts';
import { dateText, dateTimeText } from './dates.ts';
import { decToText } from './decimal.ts';
import { countOf, elementsOf, valuesOf } from './library/sorted.ts';
import { EMPTY_GUID, enumInfo, isBox, isClr, isCon, isDec, isObj, isRec, kindOf, type Arr, type Con, type Context, type Obj, type Rec, type Value } from './runtime.ts';
import { RECID, SYSTEM_FIELDS } from './tables.ts';
import { typeName, type Type } from './types.ts';
import type { Frame, VmState } from './vm.ts';

/** How a paused program goes on. */
export type Go =
  /** To the next breakpoint. */
  | 'run'
  /** To the next statement, also inside of a method that this one calls. */
  | 'into'
  /** To the next statement of this method, or of the one that called it. */
  | 'over'
  /** Until this method is done. */
  | 'out';

export interface Breakpoint {
  file: string;
  line: number;
}

/** What the VM looks at when it comes to a HALT. Plain data, like the rest of its state. */
export interface Debugging {
  go: Go;
  /** The number of open calls when the program went on. */
  depth: number;
  /** The breakpoints of each function, as offsets in its file. */
  breaks: Record<number, number[]>;
}

export function pausesAt({ go, depth, breaks }: Debugging, fn: number, offset: number, calls: number): boolean {
  if (go === 'into' || (go === 'over' && calls <= depth) || (go === 'out' && calls < depth)) return true;
  return breaks[fn]?.includes(offset) ?? false;
}

/** The lines of a file at which a program can pause. */
export function stopLines(functions: FunctionCode[], file: string, lineOf: (offset: number) => number): number[] {
  const lines = functions.filter((f) => f.file === file).flatMap((f) => (f.stops ?? []).map(lineOf));
  return [...new Set(lines)].sort((a, b) => a - b);
}

/** A breakpoint on a line without a statement belongs to the next one below it. */
export const nextStop = (lines: number[], line: number): number | undefined => lines.find((l) => l >= line);

export function placeBreaks(functions: FunctionCode[], points: Breakpoint[], lineOf: (file: string, offset: number) => number): Debugging['breaks'] {
  const found: Debugging['breaks'] = {};
  for (const [file, list] of Map.groupBy(points, (p) => p.file)) {
    const lines = stopLines(functions, file, (offset) => lineOf(file, offset));
    const wanted = new Set(list.flatMap((p) => nextStop(lines, p.line) ?? []));
    functions.forEach((fn, index) => {
      if (fn.file !== file || !fn.stops) return;
      // A line can hold several statements. The program pauses at the first one.
      const first = new Map<number, number>();
      for (const offset of fn.stops) {
        const line = lineOf(file, offset);
        if (wanted.has(line) && offset < (first.get(line) ?? Infinity)) first.set(line, offset);
      }
      if (first.size) found[index] = [...first.values()];
    });
  }
  // The statement breakpoint is always one.
  functions.forEach((fn, index) => {
    if (fn.pauses) found[index] = [...(found[index] ?? []), ...fn.pauses];
  });
  return found;
}

// ---- what the variables hold

/** One line of the list of variables. */
export interface Shown {
  name: string;
  type: string;
  text: string;
  /** There is something inside. This number asks for it. */
  ref?: number;
}

/** An open call, the innermost one first. */
export interface OpenCall {
  name: string;
  file: string;
  line: number;
  col: number;
  variables: Shown[];
}

export interface Stop {
  /** end: an error has ended the program, and this is what was left. */
  reason: 'breakpoint' | 'step' | 'end';
  calls: OpenCall[];
  /** Calls that are not in the list. */
  more: number;
}

const MAX_CALLS = 40;
const MAX_INSIDE = 200;
const MAX_TEXT = 200;

const cut = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
const count = (n: number, what = 'element'): string => (n === 0 ? 'empty' : n === 1 ? `one ${what}` : `${n.toLocaleString('en')} ${what}s`);

/** What the playground's own classes keep for themselves. */
const isInternal = ({ name }: { name: string }): boolean => /^playground/i.test(name);

/** The type of a value that only the value itself tells. */
const ANY: Type = { k: 'anytype' };

/** An array holds only the elements up to the last one that somebody has set. */
const whole = ({ a, size, zero }: Arr): Value[] => [...a, ...Array<Value>(Math.max(0, size - a.length)).fill(zero)];

/** Where the collections of the system keep their elements (library/collections.ts). */
const PARTS: Record<string, number> = { List: 1, Set: 1, Array: 1 };

export class Inspector {
  private readonly program: Program;
  private readonly state: VmState;
  private readonly context: Context;
  private readonly inner: { value: Value; type: Type }[] = [];

  constructor(program: Program, state: VmState) {
    this.program = program;
    this.state = state;
    this.context = { program, state, host: { log: () => undefined }, convert: (v) => v };
  }

  /** place: the file and line of an open call, or nothing when it is not code of the project. */
  stop(reason: Stop['reason'], place: (frame: Frame) => { file: string; line: number; col: number; offset: number } | undefined): Stop {
    const calls: OpenCall[] = [];
    let more = 0;
    for (const frame of [...this.state.frames].reverse()) {
      const at = place(frame);
      if (!at) continue;
      if (calls.length === MAX_CALLS) more++;
      else calls.push({ name: this.program.functions[frame.fn].name.replace('::', '.') || 'the program', file: at.file, line: at.line, col: at.col, variables: this.variables(frame, at.offset) });
    }
    return { reason, calls, more };
  }

  private variables(frame: Frame, offset: number): Shown[] {
    const { functions, classes } = this.program;
    const { frames } = this.state;
    const fn = functions[frame.fn];
    const own = this.slots(fn, frame.base, offset);
    // A function inside of a method also sees the variables of the method.
    const around = fn.isLocal ? frames.slice(0, frames.indexOf(frame)).findLast((f) => f.base === frame.outer && !functions[f.fn].isLocal) : undefined;
    const outer = around ? this.slots(functions[around.fn], around.base, offset) : [];
    const [cls, method] = fn.name.split('::');
    const shared = method ? (classes.find((c) => c.name === cls)?.shared ?? []) : [];
    return [...own, ...this.form(frame), ...outer, ...shared.map((s) => this.show(`${cls}::${s.name}`, this.state.statics[s.index], s.type))];
  }

  /** A button or a data source of a form also sees the variables of the form. */
  private form(frame: Frame): Shown[] {
    const self = this.program.functions[frame.fn].variables[0]?.name === 'this' ? this.state.stack[frame.base] : null;
    if (!isObj(self) || typeof self.cls === 'string') return [];
    const at = this.program.classes[self.cls].variables.findIndex((v) => v.name === 'playgroundForm');
    const form = at < 0 ? null : self.f[at];
    return isObj(form) ? [this.show('element', form, { k: 'class', name: this.program.classes[form.cls as number].name })] : [];
  }

  private slots(fn: FunctionCode, base: number, offset: number): Shown[] {
    return fn.variables.flatMap(({ name, type, from = 0, to = Infinity }, i) => (name && from <= offset && offset <= to ? [this.show(name, this.state.stack[base + i], type)] : []));
  }

  /** What is inside of a value of the list. */
  inside(ref: number): Shown[] {
    const found = this.inner[ref];
    if (!found) return [];
    const { value, type } = found;
    const list = (items: Value[], of: Type = ANY, from = 1): Shown[] => [
      ...items.slice(0, MAX_INSIDE).map((v, i) => this.show(`[${i + from}]`, v, of)),
      ...(items.length > MAX_INSIDE ? [{ name: '…', type: '', text: `${(items.length - MAX_INSIDE).toLocaleString('en')} more` }] : []),
    ];
    if (isCon(value)) return list(value.items);
    if (isClr(value)) return list(elements(value), ANY, 0);
    if (value !== null && typeof value === 'object' && 'a' in value) return list(whole(value), type.k === 'array' ? type.of : ANY);
    const object = value as Obj;
    if (typeof object.cls === 'string') {
      if (object.cls === 'Map') {
        const values = valuesOf(object.f[2]);
        return elementsOf(object.f[2]).slice(0, MAX_INSIDE).map((key, i) => this.show(`[${this.text(key, ANY)}]`, values[i], ANY));
      }
      if (object.cls === 'Struct') {
        const [names, , values] = object.f as Con[];
        return names.items.map((name, i) => this.show(String(name), values.items[i], ANY));
      }
      return list(elementsOf(object.f[PARTS[object.cls]]));
    }
    const { variables } = this.program.classes[object.cls];
    const all = variables.flatMap((v, i) => (isInternal(v) ? [] : [this.show(v.name, object.f[i], v.type)]));
    if (!isRec(object)) return all;
    // The fields of the table come before those that every table has.
    return [...all.slice(SYSTEM_FIELDS.length), all[RECID]];
  }

  private show(name: string, value: Value, type: Type): Shown {
    const v = value ?? null;
    const shown: Shown = { name, type: typeName(type), text: cut(this.text(v, type)) };
    if (type.k === 'array' && type.size) shown.type += ` (${type.size})`;
    if (this.hasInside(v)) shown.ref = this.inner.push({ value: v, type }) - 1;
    return shown;
  }

  private hasInside(v: Value): boolean {
    if (v === null || typeof v !== 'object' || isDec(v) || isBox(v)) return false;
    if (isCon(v)) return v.items.length > 0;
    if ('a' in v) return whole(v).length > 0;
    if (isClr(v)) return typeof v.v !== 'string' && this.netCount(v) > 0;
    if (!('cls' in v)) return false;
    if (typeof v.cls !== 'string') return !this.program.classes[v.cls].variables.every(isInternal);
    return this.systemCount(v) > 0;
  }

  private systemCount(o: Obj): number {
    const at = o.cls === 'Map' ? 2 : o.cls === 'Struct' ? 0 : PARTS[o.cls as string];
    return at === undefined ? -1 : countOf(o.f[at]);
  }

  /** -1 for something that is no collection. */
  private netCount(v: Clr): number {
    try {
      return typeof v.v === 'object' && v.v !== null ? elements(v).length : -1;
    } catch {
      return -1;
    }
  }

  private text(v: Value, type: Type): string {
    switch (typeof v) {
      case 'string':
        return type.k === 'guid' ? (v === EMPTY_GUID ? 'empty' : `{${v}}`) : JSON.stringify(v).replace(/\\"/g, '"');
      case 'boolean':
      case 'bigint':
        return String(v);
      case 'number':
        if (type.k === 'enum') return this.enumText(type.name, v);
        if (type.k === 'date') return v ? dateText(v) : 'empty';
        if (type.k === 'utcdatetime') return v ? dateTimeText(v) : 'empty';
        return String(v);
    }
    if (v === null) return type.k === 'anytype' ? 'empty' : 'null';
    if (isDec(v)) return decToText(v);
    if (isBox(v)) return v.t === 'enum' ? this.enumText(v.e!, v.v as number) : this.text(v.v, { k: v.t });
    if (isCon(v)) return v.packed ? `a packed ${v.packed}` : this.container(v);
    if ('a' in v) return count(whole(v).length);
    if (isClr(v)) return this.netText(v);
    if (isRec(v)) return this.recordText(v);
    if (kindOf(v) !== 'object' || !('cls' in v)) return '';
    if (typeof v.cls !== 'string') return this.objectText(v);
    const n = this.systemCount(v);
    return n < 0 ? v.cls : `${v.cls}, ${count(n)}`;
  }

  private enumText(name: string, value: number): string {
    const info = name ? enumInfo(this.program, name) : undefined;
    const element = info?.elements.find((e) => e.value === value);
    return element ? `${info!.name}::${element.name}` : String(value);
  }

  private container({ items }: Con): string {
    let text = '';
    for (const [i, item] of items.entries()) {
      if (text.length > 80) return `[${text}, … ${items.length} in total]`;
      text += (i ? ', ' : '') + (isCon(item) ? '[…]' : this.text(item, ANY));
    }
    return `[${text}]`;
  }

  /** The class, and the first variables that are not objects themselves. */
  private objectText(o: Obj): string {
    const { name, variables } = this.program.classes[o.cls as number];
    const plain = variables.flatMap((f, i) => {
      if (isInternal(f)) return [];
      const v = o.f[i] ?? null;
      return isDec(v) || isBox(v) || typeof v !== 'object' ? [`${f.name} ${this.text(v, f.type)}`] : [];
    });
    return plain.length ? `${name}, ${plain.slice(0, 3).join(', ')}${plain.length > 3 ? ', …' : ''}` : name;
  }

  /** The first fields tell which record it is. */
  private recordText(record: Rec): string {
    const { variables, name } = this.program.classes[record.cls as number];
    const own = variables.flatMap((f, i) => (i < SYSTEM_FIELDS.length || f.type.k === 'int64' ? [] : [`${f.name} ${this.text(record.f[i], f.type)}`])).slice(0, 2);
    return record.f[RECID] === 0n && !record.b.inserted ? `a new record of ${name}` : own.join(', ');
  }

  private netText(v: Clr): string {
    const n = this.netCount(v);
    if (n >= 0) return count(n);
    try {
      const text = clrText(v, this.context);
      return v.c === 'System.String' ? JSON.stringify(text) : text.split('\r\n')[0];
    } catch {
      return typeName({ k: 'clr', name: v.c });
    }
  }
}
