// Runtime values, their text form, and the errors a running program can end with.

import type { Program } from './bytecode.ts';
import type { Clr } from './clr/types.ts';
import { boxElement, cast, toAnytype } from './clr/values.ts';
import { dateText, dateTimeText } from './dates.ts';
import { decCompare, decFromInt, decIsWhole, decParse, decToFixed, decToText, decTruncate, type Dec } from './decimal.ts';
import { SYSTEM_ENUM, type EnumInfo } from './enums.ts';
import { parentOf } from './ids.ts';
import type { Question } from './library/dialogs.ts';
import { copyRecord, newRecord } from './data/store.ts';
import { RECID } from './tables.ts';
import type { VmState } from './vm.ts';

/** A value of an anytype whose form alone does not tell its type: a date is a plain number, for example. */
export interface Box {
  t: 'date' | 'utcdatetime' | 'guid' | 'enum';
  v: number | string;
  /** The name of the enum. */
  e?: string;
}

export interface Con {
  items: Value[];
  /** The class whose method pack made it. Only create of this class can read it. */
  packed?: string;
  /** Set while the elements still lie in the list of a longer container, see join. Reading items makes a list of its own. */
  shares?: Value[];
}

export interface Arr {
  a: Value[];
  /** 0 for an array that grows. */
  size: number;
  zero: Value;
  /** Set after a[0] = 0. No source says how large an array that grows is then. */
  cleared?: boolean;
}

export interface Obj {
  /** Position in the class table, or the name of a class of the system. */
  cls: number | string;
  /** The variables of the object. */
  f: Value[];
  /** The last count of the memory that has met it, see memory.ts. */
  seen?: number;
}

/** What a record knows besides its values. */
export interface Buffer {
  /** The values as they were read. */
  orig?: Value[];
  /** The transaction in which the record was selected for update. */
  update?: number;
  pessimistic?: boolean;
  /** Only some of its fields were read. */
  partial?: boolean;
  /** A select into a variable of the base table has found a record of a table that extends it. This is the class of the variable. */
  declared?: number;
  /** That select had a list of fields. */
  listed?: boolean;
  /** It came into the table through insert, not through a select. */
  inserted?: boolean;
  /** selectForUpdate(true): every select into this variable is one for update. */
  forUpdate?: boolean;
  /** The key of its rows, for a temporary table. */
  temp?: string;
  /** The key of its connection, for a record with setConnection. */
  link?: string;
  /** Where next goes on. */
  cursor?: Cursor;
  /** The records that the last statement for many records changed. */
  count?: number;
  /** skipDataMethods(true) */
  skipMethods?: boolean;
  /** validTimeStateUpdateMode: what an update does with the periods. */
  periodMode?: number;
  /** The record of a form. Its data source reads and saves it. */
  ofForm?: boolean;
}

/** A record of a table. cls is always a number, and f has the fields of the system first. */
export interface Rec extends Obj {
  b: Buffer;
}

/** The records that a select statement found, and how far the program is. */
export interface Cursor {
  rows: (Value[] | null)[][];
  at: number;
  buffers: Rec[];
  /** The fields that each variable gets. Missing for all. */
  fields: (number[] | undefined)[];
  update: boolean;
  /** join forupdate: the variables that are read for update alone. */
  updates?: boolean[];
  pessimistic: boolean;
}

/** An exception on its way to a catch. */
export interface Thrown {
  /** The value of the enum Exception, or UNKNOWN_EXCEPTION. */
  x: number;
  message: string;
  file: string;
  offset: number;
  /** The .NET exception. An error of X++ gets one when a program asks for it. */
  clr?: Clr;
}

/**
 * int, enum, date and utcdatetime are numbers, int64 a bigint, real a Dec, guid a text,
 * and null stands for an object that is not set or an anytype without a value.
 * Everything is plain data: the state of a program can be copied, stored and inspected.
 */
export type Value = number | bigint | string | boolean | Dec | Box | Con | Arr | Obj | Cursor | Thrown | Clr | null;

/**
 * Work that can take long, in parts: after each one the caller can look at the clock. The next call of next() goes on.
 * return() ends it early, and then it leaves nothing behind that is only half done.
 */
export type Steps<T> = Generator<undefined, T, undefined>;

/** Does all of it at once. */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value as T;
  }
}

export type RunErrorKind =
  /** An error of the program, such as a division by zero. A catch can handle it. */
  | 'error'
  /** A limit of the playground, such as too many nested calls. */
  | 'limit'
  /** The playground does not know the right result. */
  | 'unsupported';

/** No source says which value of the enum Exception this error has. A plain catch gets it. */
export const UNKNOWN_EXCEPTION = -1;
/** An exception that neither Error nor Internal nor CLRError gets (conformance pL01 to pL03). Nobody knows about the others. */
export const UNNAMED_EXCEPTION = -2;
export const CLR_ERROR = SYSTEM_ENUM.Exception.CLRError;

export class RunError extends Error {
  readonly kind: RunErrorKind;
  readonly exception: number;
  clr?: Clr;

  constructor(message: string, kind: RunErrorKind = 'error', exception = UNKNOWN_EXCEPTION) {
    super(kind === 'unsupported' ? `Not supported yet: ${message}` : message);
    this.kind = kind;
    this.exception = exception;
  }
}

export function unsupported(what: string): never {
  throw new RunError(what, 'unsupported');
}

/** A function of the system wants to know something from the user. The program waits for the answer. */
export class Ask {
  readonly question: Question;
  /** The object that keeps the answer. */
  readonly target: Value;

  constructor(question: Question, target: Value) {
    this.question = question;
    this.target = target;
  }
}

/** A function of the system wants a function of the program to run in its place. */
export class Invoke {
  readonly fn: number;
  readonly values: Value[];

  constructor(fn: number, values: Value[]) {
    this.fn = fn;
    this.values = values;
  }
}

export type LogLevel = 'info' | 'warning' | 'error';

/** A place in the code that belongs to a message. */
export interface Place {
  file: string;
  line: number;
  col: number;
}

/** What a program can reach outside of itself. */
export interface Host {
  /** path: what setPrefix put in front, from the outside to the inside. */
  log(level: LogLevel, text: string, at?: Place, path?: string[]): void;
  /** Keeps only the first messages of this run. infolog.clear and retry need it. */
  cutLog?(count: number): void;
  /** The clock of the computer, in milliseconds. */
  now?(): number;
  /** The line of a place in the code. The engine adds this itself. */
  placeOf?(file: string, offset: number): Place;
}

/** What a function of the system can use. */
export interface Context {
  host: Host;
  state: VmState;
  program: Program;
  /** The method runs for a handler already, so it raises no events of its own. */
  isRaw?: boolean;
  /** Turns the value of an anytype into a type. */
  convert(value: Value, key: string): Value;
}

/** Writes a message and remembers it for infolog.text. */
/** What setPrefix put in front of the messages, from the outside to the inside. */
export function prefixes({ state }: Context): string[] {
  const list: string[] = [];
  for (const { prefix } of state.frames) if (prefix) list.push(prefix);
  return list;
}

const LEVELS: LogLevel[] = ['info', 'warning', 'error'];

export function say(context: Context, level: LogLevel, text: string): void {
  const { messages } = context.state;
  const path = prefixes(context);
  messages.count++;
  messages.texts.push([...path, text].join('\t'));
  messages.levels.push(LEVELS.indexOf(level));
  if (messages.texts.length > 2000) {
    messages.texts.splice(0, 1000);
    messages.levels.splice(0, 1000);
  }
  if (path.length) context.host.log(level, text, undefined, path);
  else context.host.log(level, text);
}

export function cutMessages({ state, host }: Context, count: number): void {
  const { messages } = state;
  if (count >= messages.count) return;
  messages.texts.length = messages.levels.length = Math.max(0, messages.texts.length - (messages.count - count));
  messages.count = count;
  host.cutLog?.(count);
}

/** The longest text a program can build. It keeps a runaway loop from filling the memory. */
export const MAX_TEXT = 16_000_000;

export function checkLength(length: number): void {
  if (length > MAX_TEXT) throw new RunError('This text is longer than the playground allows (16 million characters).', 'limit');
}

/** The longest array and container. They keep a runaway loop from filling the memory. */
export const MAX_ELEMENTS = 1_000_000;
/** The same for a List, which grows without a copy. */
const MAX_LIST = 5_000_000;

export function checkList(length: number, name: string): void {
  if (length > MAX_LIST) throw new RunError(`This ${name} is longer than the playground allows (5 million elements).${name === 'array' ? '' : ' Does a loop go on without an end?'}`, 'limit');
}

/** Like splice, but JavaScript cannot take a long list as the arguments of a call. */
export function replaceIn<T>(list: T[], at: number, count: number, items: readonly T[]): void {
  if (items.length < 10_000) list.splice(at, count, ...items);
  else if (items.length === count) items.forEach((v, i) => (list[at + i] = v));
  else {
    const rest = list.slice(at + count);
    list.length = at;
    for (const v of items) list.push(v);
    for (const v of rest) list.push(v);
  }
}

// ---- containers

/** From this length on, a container does not copy its elements when something comes behind them. */
const SHARED_FROM = 64;
/** Lists of elements that join has made. Only the container that has the whole list may add to it. */
const GROWING = new WeakSet<Value[]>();

/**
 * Two containers behind each other. A container never changes, but c += x in a loop would copy all elements each time.
 * So the result takes over the list of a long one and adds to it, and the old container copies its part only if somebody still needs it.
 */
export function join(a: Con, b: Con): Con {
  const { items } = a;
  const { length } = items;
  const more = b.items;
  if (length + more.length > MAX_ELEMENTS) throw new RunError('This container is longer than the playground allows (1 million elements).', 'limit');
  if (length < SHARED_FROM || !GROWING.has(items) || more === items) {
    const list = items.concat(more);
    if (list.length >= SHARED_FROM) GROWING.add(list);
    return { items: list };
  }
  const own = (value: Value[]): PropertyDescriptor => ({ value, writable: true, enumerable: true, configurable: true });
  Object.defineProperties(a, {
    items: {
      get: () => {
        const list = items.slice(0, length);
        Object.defineProperties(a, { items: own(list), shares: { value: undefined, configurable: true } });
        return list;
      },
      enumerable: true, configurable: true,
    },
    shares: { value: items, configurable: true },
  });
  for (const v of more) items.push(v);
  return { items };
}

/** Is this list the one of several containers? */
export const isShared = (items: Value[]): boolean => GROWING.has(items);

// ---- what a value is

export const isDec = (v: Value): v is Dec => typeof v === 'object' && v !== null && 'm' in v;
export const isBox = (v: Value): v is Box => typeof v === 'object' && v !== null && 't' in v;
export const isCon = (v: Value): v is Con => typeof v === 'object' && v !== null && 'items' in v;
export const isObj = (v: Value): v is Obj => typeof v === 'object' && v !== null && 'f' in v && !('b' in v);
export const isClr = (v: Value): v is Clr => typeof v === 'object' && v !== null && 'c' in v;
export const isRec = (v: Value): v is Rec => typeof v === 'object' && v !== null && 'b' in v;

export const EMPTY_CON: Con = { items: [] };
export const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

export type Kind = 'null' | 'int' | 'int64' | 'real' | 'str' | 'boolean' | 'container' | 'object' | 'record' | 'clr' | Box['t'];

/** The type a value of an anytype has. */
export function kindOf(v: Value): Kind {
  switch (typeof v) {
    case 'number':
      return 'int';
    case 'bigint':
      return 'int64';
    case 'string':
      return 'str';
    case 'boolean':
      return 'boolean';
  }
  if (v === null) return 'null';
  if ('m' in v) return 'real';
  if ('t' in v) return v.t;
  if ('items' in v) return 'container';
  if ('c' in v) return 'clr';
  return 'b' in v ? 'record' : 'object';
}

const KIND_NAMES: Partial<Record<Kind, string>> = { null: 'an empty anytype', object: 'an object', clr: 'a .NET object' };

export function aKind(v: Value): string {
  const kind = kindOf(v);
  return KIND_NAMES[kind] ?? `${/^([aeio]|un)/.test(kind) ? 'an' : 'a'} ${kind}`;
}

/** The object that a method works on. */
export function there(o: Value): Obj {
  if (o === null) throw new RunError('This object is null. It needs new before its members can be used.');
  return o as Obj;
}

// ---- text

export function enumLabel(program: Program, name: string, value: number): string {
  const element = enumInfo(program, name).elements.find((e) => e.value === value);
  if (!element) return unsupported(`the text of the value ${value}, which ${name} has no element for`);
  if (element.labelUnknown) unsupported(`the label of ${name}::${element.name}. Use enum2Symbol for its name`);
  return element.label;
}

export function enumInfo(program: Program, name: string): EnumInfo {
  return program.enums[name.toLowerCase()];
}

/** The number of an enum value. For some enums of the system no source confirms it. */
export function enumNumber(program: Program, name: string, value: number): number {
  const element = enumInfo(program, name).elements.find((e) => e.value === value);
  if (element?.numberUnknown) unsupported(`the number of ${name}::${element.name}`);
  return value;
}

/** The form strFmt gives a value: a real gets two decimal places and commas (conformance pA03 and pG66). */
export function formatValue(value: Value, program: Program): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
      return value.toString();
    case 'boolean':
      return value ? 'true' : 'false';
  }
  if (value === null) return '';
  if ('m' in value) return decToFixed(value, 2, ',');
  if ('t' in value) {
    switch (value.t) {
      case 'date':
        return dateText(value.v as number);
      case 'utcdatetime':
        return dateTimeText(value.v as number);
      case 'guid':
        return `{${value.v}}`;
      case 'enum':
        return enumLabel(program, value.e!, value.v as number);
    }
  }
  return unsupported(`${aKind(value)} in strFmt`);
}

/** X++ compares text without case. */
export function compareText(a: string, b: string): number {
  if (a === b) return 0;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y ? 0 : x < y ? -1 : 1;
}

/** The operator like: * stands for any text and ? for one character. A \ in front takes the meaning away (conformance pE07). */
export function isLike(text: string, pattern: string): boolean {
  const t = text.toLowerCase();
  const parts: { any: boolean; one: boolean; c: string }[] = [];
  const p = pattern.toLowerCase();
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '\\' && i + 1 < p.length && '*?\\'.includes(p[i + 1])) parts.push({ any: false, one: false, c: p[++i] });
    else parts.push({ any: p[i] === '*', one: p[i] === '?', c: p[i] });
  }
  let at = 0;
  let next = 0;
  let star = -1;
  let from = 0;
  while (at < t.length) {
    const part = parts[next];
    if (part?.any) {
      star = next++;
      from = at;
    } else if (part && (part.one || part.c === t[at])) {
      next++;
      at++;
    } else if (star >= 0) {
      next = star + 1;
      at = ++from;
    } else {
      return false;
    }
  }
  while (parts[next]?.any) next++;
  return next === parts.length;
}

// ---- conversions of an anytype

export function toInt32(value: bigint | number): number {
  return Number(BigInt.asIntN(32, BigInt(value)));
}

function wholeOf(v: Value, program: Program, type: string): bigint {
  switch (kindOf(v)) {
    case 'null':
      return 0n;
    case 'int':
    case 'int64':
      return BigInt(v as number | bigint);
    case 'boolean':
      return v ? 1n : 0n;
    case 'enum':
      return BigInt(enumNumber(program, (v as Box).e!, (v as Box).v as number));
    case 'real':
      // The reference shows only a whole number, 5.34e2.
      if (!decIsWhole(v as Dec)) unsupported(`an anytype with the real ${decToText(v as Dec)} as the value of an ${type}`);
      return decTruncate(v as Dec);
    case 'str': {
      const text = (v as string).trim();
      if (/^[+-]?\d+$/.test(text)) return BigInt(text);
      // Conformance pI29: the text a gives 0.
      if (!/^[+-]?\d/.test(text)) return 0n;
      return unsupported(`the text ${text} as the value of an ${type}`);
    }
    default:
      return unsupported(`${aKind(v)} as the value of an ${type}`);
  }
}

export function anyToInt(v: Value, program: Program): number {
  const whole = wholeOf(v, program, 'int');
  if (BigInt.asIntN(32, whole) !== whole && kindOf(v) !== 'int64') unsupported(`the number ${whole} as the value of an int`);
  return toInt32(whole);
}

export function anyToInt64(v: Value, program: Program): bigint {
  const whole = wholeOf(v, program, 'int64');
  if (BigInt.asIntN(64, whole) !== whole) unsupported(`the number ${whole} as the value of an int64`);
  return whole;
}

export function anyToReal(v: Value, program: Program): Dec {
  if (isDec(v)) return v;
  if (typeof v === 'string') return textToReal(v);
  return decFromInt(wholeOf(v, program, 'real'));
}

/** Reads from the left and ends at the first character that does not belong to a number (reference, str2Num). */
export function textToReal(text: string): Dec {
  const match = /^\s*([+-]?)(\d*)(?:\.(\d*)(?:[eE]([+-]?\d+))?)?/.exec(text)!;
  if (!match[2] && !match[3]) return { m: 0n, s: 0 };
  return decParse(`${match[1]}${match[2] || '0'}.${match[3] || '0'}${match[4] ? `e${match[4]}` : ''}`);
}

export function anyToText(v: Value, program: Program): string {
  switch (kindOf(v)) {
    case 'null':
      return '';
    case 'str':
      return v as string;
    case 'int':
    case 'int64':
      return String(v);
    case 'real':
      return decToText(v as Dec);
    case 'enum':
      // The reference: any2Str of NoYes::Yes is 1.
      return String(enumNumber(program, (v as Box).e!, (v as Box).v as number));
    default:
      return unsupported(`${aKind(v)} as the value of a str`);
  }
}

/** ? : with an anytype and a value with a type. No source tells which type the result has, so both must have the same one. */
export function mustHold(v: Value, key: string): void {
  const [kind, name] = key.split(':');
  const held = kindOf(v);
  if (held === kind && (kind !== 'enum' || (v as Box).e === name)) return;
  unsupported(`? : with an anytype that holds ${held === 'null' ? 'nothing' : aKind(v)}, beside the type ${name || kind}. Put the anytype into a variable with a type first`);
}

export function truthOf(v: Value): boolean {
  switch (typeof v) {
    case 'string':
      return v !== '';
    case 'object':
      if (v === null) return false;
      if ('m' in v) return v.m !== 0n;
      if ('t' in v) return v.v !== 0 && v.v !== EMPTY_GUID;
      if ('items' in v) return v.items.length > 0;
      // A record is true when it is one of a table (conformance pG90).
      return isRec(v) ? v.f[RECID] !== 0n : true;
    default:
      return Boolean(v);
  }
}

/** A new guid in small letters. */
export const newGuid = (): string => {
  const digits = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16));
  digits[12] = 4;
  digits[16] = 8 + (digits[16] % 4);
  return digits.map((d) => d.toString(16)).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
};

/** The text of a guid without braces and in upper case, or the empty guid (reference, guid). */
export function parseGuid(text: string): string {
  const match = /^(\{?)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\}?)$/i.exec(text.trim());
  return match && Boolean(match[1]) === Boolean(match[3]) ? match[2].toUpperCase() : EMPTY_GUID;
}

/** The value of an enum that a number stands for. */
export function numberToEnum(program: Program, name: string, value: number): number {
  const info = enumInfo(program, name);
  if (info.elements.some((e) => e.numberUnknown) && info.elements.find((e) => e.value === value)?.numberUnknown !== undefined) {
    unsupported(`the number ${value} as the value of ${info.name}`);
  }
  return value;
}

/** Turns the value of an anytype into the type with this key. */
export function fromAny(v: Value, key: string, program: Program): Value {
  const colon = key.indexOf(':');
  const kind = colon < 0 ? key : key.slice(0, colon);
  const detail = colon < 0 ? '' : key.slice(colon + 1);
  switch (kind) {
    case 'anytype':
      return v;
    case 'clr':
      return cast(boxElement(v, program), detail);
    case 'int':
      return anyToInt(v, program);
    case 'int64':
      return anyToInt64(v, program);
    case 'real':
      return anyToReal(v, program);
    case 'str': {
      const text = anyToText(v, program);
      return detail ? text.slice(0, Number(detail)) : text;
    }
    case 'boolean':
      return truthOf(v);
    case 'date':
    case 'utcdatetime':
      if (v === null) return 0;
      if (isBox(v) && v.t === kind) return v.v;
      if (kind === 'date' && typeof v === 'number') return v;
      break;
    case 'guid':
      if (v === null) return EMPTY_GUID;
      if (isBox(v) && v.t === 'guid') return v.v;
      break;
    case 'enum':
      if (v === null) return 0;
      if (isBox(v) && v.t === 'enum' && v.e!.toLowerCase() === detail.toLowerCase()) return v.v;
      if (typeof v === 'number') return numberToEnum(program, detail, v);
      break;
    case 'container':
      if (v === null) return EMPTY_CON;
      if (isCon(v)) return v;
      break;
    case 'record':
      if (v === null) return newRecord(program, program.classes.findIndex((c) => c.name === detail));
      if (isRec(v)) return fitRecord(v, detail, program);
      break;
    case 'class':
      if (v === null) return null;
      if (isObj(v) && isInstance(v, detail.toLowerCase(), program)) return v;
      break;
  }
  return unsupported(`${aKind(v)} as the value of ${detail || `a ${kind}`}`);
}

/** The value of a variable of a table. A record of another table is an error (conformance pJ19). */
export function fitRecord(rec: Rec, name: string, program: Program): Rec {
  if (name === 'Common' || isInstance(rec, name.toLowerCase(), program)) return rec;
  throw new RunError(`This is a record of the table ${className(rec, program)}, so it does not fit a variable of the table ${name}.`);
}

/** The form a value has in an anytype. */
export function toAny(value: Value, key: string): Value {
  const [t, e] = key.split(':');
  if (t === 'clr') return toAnytype(value as Clr | null);
  if (t !== 'date' && t !== 'utcdatetime' && t !== 'guid' && t !== 'enum') return value;
  return e ? { t, v: value as number, e } : { t, v: value as number | string };
}

/** Is this object of the class with this name, or of one that comes from it? The name is in lower case. */
export function isInstance(o: Obj, name: string, program: Program): boolean {
  if (name === 'object') return true;
  if (typeof o.cls === 'string') {
    for (let c: string | undefined = o.cls; c; c = parentOf(c)) if (c.toLowerCase() === name) return true;
    return false;
  }
  const { kinds, system } = program.classes[o.cls];
  return kinds.includes(name) || system.toLowerCase() === name;
}

export function className(o: Obj, program: Program): string {
  return typeof o.cls === 'string' ? o.cls : program.classes[o.cls].name;
}

/** A value that a program puts into a container. An object of X++ in an anytype is refused only here (reference, containers). */
export function stored(v: Value): Value {
  if (isObj(v)) throw new RunError('An object cannot be added to a container. If its class has pack, add object.pack().');
  return element(v);
}

/** A container keeps a copy of a record (conformance pM88). */
export const element = (v: Value): Value => (isRec(v) ? copyRecord(v) : v);

// ---- comparing anytypes and containers

/** Two elements of containers. Where the answer is not known, the program stops. */
export function sameElement(a: Value, b: Value, program: Program): boolean {
  const [x, y] = [kindOf(a), kindOf(b)];
  if (x !== y) {
    const numbers = ['int', 'int64', 'real', 'enum', 'boolean'];
    if (numbers.includes(x) && numbers.includes(y) && decCompare(anyToReal(a, program), anyToReal(b, program)) === 0) {
      return unsupported(`comparing ${aKind(a)} with ${aKind(b)} in a container`);
    }
    return false;
  }
  switch (x) {
    case 'str':
      if (a !== b && compareText(a as string, b as string) === 0) return unsupported('texts in a container that differ only in case');
      return a === b;
    case 'real':
      return decCompare(a as Dec, b as Dec) === 0;
    case 'container':
      return sameContainer(a as Con, b as Con, program);
    case 'date':
    case 'utcdatetime':
    case 'guid':
      return (a as Box).v === (b as Box).v;
    case 'enum':
      return (a as Box).v === (b as Box).v && (a as Box).e === (b as Box).e;
    case 'record':
      return unsupported('comparing records in a container');
    case 'clr':
      return a === b || unsupported('comparing .NET objects in a container');
    default:
      return a === b;
  }
}

export function sameContainer(a: Con, b: Con, program: Program): boolean {
  return a.items.length === b.items.length && a.items.every((v, i) => sameElement(v, b.items[i], program));
}
