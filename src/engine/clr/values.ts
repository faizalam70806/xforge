// .NET values while the program runs: boxes, conversions from and to X++ values, texts, and comparing.

import { dayNumber, DAY_SECONDS, MAX_DATE, ymd } from '../dates.ts';
import { decCompare, decFromNumber, decFromInt, DecimalOverflow, decToNumber, decTruncate, type Dec } from '../decimal.ts';
import type { Program } from '../bytecode.ts';
import {
  CLR_ERROR, className, EMPTY_CON, enumInfo, isClr, isInstance, isObj, isRec, RunError, toInt32, UNKNOWN_EXCEPTION, unsupported, type Box, type Con, type Context, type Obj, type Value,
} from '../runtime.ts';
import { formatNumber } from './format.ts';
import {
  clrType, fitWhole, isFloat, isNumberType, isStruct, isSubtype, isWholeType, lineage, splitType, zeroOf, type Clr, type ClrMember, type Data,
} from './types.ts';

/** Values whose data stands for itself. All others are objects: their Clr is what two variables share. */
export const isPlain = (type: string): boolean => type === 'System.String' || isStruct(type);

/** Makes a value out of what a member gives back. */
export function box(type: string, data: Data): Clr | null {
  if (type === 'void' || data === null || data === undefined) return null;
  if (!isPlain(type)) return data as Clr;
  return { c: type, v: type === 'System.Single' ? Math.fround(data as number) : data };
}

export const text = (v: string): Clr => ({ c: 'System.String', v });

// ---- exceptions

export interface ExceptionData {
  /** Missing when no source says which text it is. */
  message?: string;
  inner: Clr | null;
  /** The name behind "Parameter name:". */
  param?: string;
  /** Source and HelpLink, when the program gave them, and the name of the file that was not there. */
  source?: string;
  helpLink?: string;
  file?: string;
  /** It went through a throw, so its text also names methods. */
  thrown?: boolean;
  /** An error of the program for which no source names the .NET exception. */
  unsure?: boolean;
}

export function makeException(type: string, message?: string, inner: Clr | null = null, param?: string): Clr {
  const full = message === undefined || param === undefined ? message : `${message}\r\nParameter name: ${param}`;
  return { c: type, v: { message: full, inner, param } satisfies ExceptionData };
}

/** The exception that .NET puts around one from a method that it called. */
export const targetOf = (e: Clr | null): Clr => makeException('System.Reflection.TargetInvocationException', 'Exception has been thrown by the target of an invocation.', e);

/** The error that ends a program when no catch takes this exception. */
export function asError(exception: Clr, x = CLR_ERROR): RunError {
  const { message, unsure } = exception.v as ExceptionData;
  (exception.v as ExceptionData).thrown = true;
  const error = new RunError(unsure ? 'This exception is not caught.' : `${exception.c}: ${message ?? 'the program made a mistake here.'}`, 'error', x);
  error.clr = exception;
  return error;
}

export function fail(type: string, message?: string, param?: string): never {
  throw asError(makeException(`System.${type}`, message, null, param));
}

export const wrongFormat = (): never => fail('FormatException', 'Input string was not in a correct format.');
export const missing = (param: string): never => fail('ArgumentNullException', 'Value cannot be null.', param);

/** The object that a member works on. */
export function present(v: Value): Clr {
  if (v !== null) return v as Clr;
  // No source says if Exception::CLRError gets this one, so only a plain catch and a catch with a variable do.
  throw asError(makeException('System.NullReferenceException', 'Object reference not set to an instance of an object.'), UNKNOWN_EXCEPTION);
}

const wrongCast = (from: string, to: string): never => fail('InvalidCastException', `Unable to cast object of type '${from}' to type '${to}'.`);

// ---- from X++ to .NET

const TWINS: Record<string, string> = {
  int: 'System.Int32', int64: 'System.Int64', real: 'System.Decimal', str: 'System.String', boolean: 'System.Boolean', guid: 'System.Guid',
};
const BACK: Record<string, string> = Object.fromEntries(Object.entries(TWINS).map(([x, c]) => [c, x]));

/** The .NET type that is the same as a type of X++. */
export const twinOf = (kind: string): string | undefined => TWINS[kind];
/** The other way round. */
export const xppTwin = (type: string): string | undefined => BACK[type];

/** The value of a System.Object that holds this value. The key is that of its type, see typeKey (conformance pL12 to pL14). */
export function boxAny(v: Value, key: string, program: Program): Clr | null {
  const at = key.indexOf(':');
  const kind = at < 0 ? key : key.slice(0, at);
  if (kind === 'clr' || (v === null && kind !== 'str')) return v as Clr | null;
  if (kind === 'guid') return { c: 'System.Guid', v: (v as string).toLowerCase() };
  if (TWINS[kind]) return { c: TWINS[kind], v };
  switch (kind) {
    case 'date':
    case 'utcdatetime':
      return { c: `$${kind}`, v };
    case 'enum':
      return { c: '$enum', v, e: key.slice(at + 1) };
    case 'container':
      return { c: 'System.Object[]', v: { items: (v as Con).items.map((item) => boxElement(item, program)), sizes: [(v as Con).items.length] } };
    case 'class':
    case 'record':
      return { c: '$object', v };
    default:
      return unsupported(`${kind} as a System.Object`);
  }
}

/** The same for the value of an anytype. */
export function boxElement(v: Value, program: Program): Clr | null {
  if (v === null || isClr(v)) return v;
  switch (typeof v) {
    case 'number': return { c: 'System.Int32', v };
    case 'bigint': return { c: 'System.Int64', v };
    case 'string': return text(v);
    case 'boolean': return { c: 'System.Boolean', v };
  }
  if ('m' in v) return { c: 'System.Decimal', v };
  if ('t' in v) return boxAny(v.v, v.e ? `${v.t}:${v.e}` : v.t, program);
  if ('items' in v) return boxAny(v, 'container', program);
  return { c: '$object', v };
}

/** The ticks of 1 January 1900, where the dates of X++ start. A tick is 100 nanoseconds. */
export const TICKS_1900 = 599_266_080_000_000_000n;
export const SECOND = 10_000_000n;
export const DAY = 864_000_000_000n;

/** Unspecified, Utc and Local. UNSURE: no source says which one. */
export const [UNSPECIFIED, UTC, LOCAL, UNSURE] = [0, 1, 2, 3];
export interface DateData {
  t: bigint;
  k: number;
}

/** Turns a value into one that fits a variable or parameter of the type. */
export function toClr(v: Value, key: string, to: string, { program, state }: Context): Clr | null {
  if (key === 'anytype') return cast(boxElement(v, program), to);
  if (to === 'System.DateTime' && (key === 'date' || key === 'utcdatetime')) {
    // Conformance pL25 and pL33: an utcdatetime becomes Utc, but the one from newDateTime becomes Unspecified, and an utcdatetime does not show where it comes from.
    const seconds = BigInt(v as number) * (key === 'date' ? BigInt(DAY_SECONDS) : 1n);
    return { c: to, v: { t: TICKS_1900 + seconds * SECOND, k: key === 'date' ? UNSPECIFIED : state.net.madeDates ? UNSURE : UTC } satisfies DateData };
  }
  if (key.startsWith('enum:')) {
    if (clrType(to)?.kind === 'enum') return { c: to, v };
    if (isWholeType(to)) return { c: to, v: fitWhole(BigInt(v as number), to) };
  }
  return cast(boxAny(v, key, program), to);
}

/** A number in another type of numbers. */
export function toNumberType(v: Data, from: string, to: string): Data {
  if (from === to) return v;
  if (isWholeType(to)) {
    if (from === 'System.Decimal') return fitWhole(decTruncate(v as Dec), to);
    if (isFloat(from)) {
      if (!Number.isFinite(v) || Math.abs(v) >= 2 ** (to.endsWith('64') ? 63 : 31)) unsupported(`the number ${formatNumber(v, from)} as a ${to}`);
      return fitWhole(BigInt(Math.trunc(v as number)), to);
    }
    return fitWhole(BigInt(v as number | bigint), to);
  }
  if (to === 'System.Decimal') {
    if (!isFloat(from)) return decFromInt(v as number | bigint);
    try {
      return from === 'System.Single' ? decFromNumber(Number((v as number).toPrecision(7))) : decFromNumber(v as number);
    } catch (e) {
      if (e instanceof DecimalOverflow) fail('OverflowException', 'Value was either too large or too small for a Decimal.');
      throw e;
    }
  }
  const number = from === 'System.Decimal' ? decToNumber(v as Dec) : Number(v);
  return to === 'System.Single' ? Math.fround(number) : number;
}

/** A .NET value as another .NET type. The checker made sure that this can work. */
export function cast(v: Clr | null, to: string): Clr | null {
  if (v === null) return zeroOf(to);
  if (v.c === to || to === 'System.Object') return v;
  if (isNumberType(v.c) && isNumberType(to)) return { c: to, v: toNumberType(v.v, v.c, to) };
  if (v.c === 'System.Boolean' && isWholeType(to)) return { c: to, v: fitWhole(v.v ? 1n : 0n, to) };
  if (isNumberType(v.c) && to === 'System.Boolean') return { c: to, v: v.v !== 0 && v.v !== 0n && (v.c !== 'System.Decimal' || (v.v as Dec).m !== 0n) };
  const target = clrType(to);
  if (target?.kind === 'enum' && isWholeType(v.c)) return { c: to, v: toInt32(v.v as number | bigint) };
  if (clrType(v.c)?.kind === 'enum' && isWholeType(to)) return { c: to, v: fitWhole(BigInt(v.v as number), to) };
  if (clrType(v.c) && isSubtype(v.c, to)) return v;
  return wrongCast(v.c.startsWith('$') ? 'an X++ value' : fullNameOf(v.c), fullNameOf(to));
}

/** A System.Object as another type: a number has to be of exactly this type (.NET, unboxing). */
export function unbox(v: Clr | null, to: string): Clr | null {
  if (v !== null && isStruct(to) && v.c !== to) {
    if (v.c.startsWith('$')) unsupported(`an X++ value in a System.Object as the value of a ${to}`);
    return wrongCast(fullNameOf(v.c), fullNameOf(to));
  }
  if (v === null && isStruct(to)) return present(v);
  return cast(v, to);
}

// ---- from .NET to X++

const UNFIT = (v: Clr, key: string): never => unsupported(`a System.Object that holds ${aClr(v)} as the value of ${key.includes(':') ? key.slice(key.indexOf(':') + 1) : `the type ${key}`}`);
export const aClr = (v: Clr): string => (v.c.startsWith('$') ? 'an X++ value' : `a ${v.c}`);

/** Turns a .NET value into the X++ type with this key. */
export function fromClr(v: Clr | null, key: string, program: Program): Value {
  const at = key.indexOf(':');
  const kind = at < 0 ? key : key.slice(0, at);
  const detail = at < 0 ? '' : key.slice(at + 1);
  if (kind === 'anytype') return toAnytype(v);
  if (kind === 'clr') return unbox(v, detail);
  if (v === null) {
    if (kind === 'str') return '';
    if (kind === 'class') return null;
    if (kind === 'container') return EMPTY_CON;
    return unsupported(`a System.Object without a value as the value of the type ${detail || kind}`);
  }
  switch (kind) {
    case 'str':
      return v.c === 'System.String' ? (detail ? (v.v as string).slice(0, Number(detail)) : (v.v as string)) : (UNFIT(v, 'str') as never);
    case 'boolean':
      return v.c === 'System.Boolean' ? (v.v as boolean) : UNFIT(v, key);
    case 'guid':
      return v.c === 'System.Guid' ? (v.v as string).toUpperCase() : UNFIT(v, key);
    case 'int':
    case 'int64':
    case 'real':
      if (isNumberType(v.c)) return toNumberType(v.v, v.c, TWINS[kind]) as Value;
      if (v.c === 'System.Boolean' && kind !== 'real') return kind === 'int' ? Number(v.v) : BigInt(v.v);
      if (clrType(v.c)?.kind === 'enum' && kind !== 'real') return kind === 'int' ? (v.v as number) : BigInt(v.v as number);
      return UNFIT(v, key);
    case 'enum':
      if (v.c === '$enum' && v.e!.toLowerCase() === detail.toLowerCase()) return v.v as number;
      return clrType(v.c)?.kind === 'enum' ? (v.v as number) : UNFIT(v, key);
    case 'date':
    case 'utcdatetime': {
      if (v.c === `$${kind}`) return v.v as number;
      if (v.c !== 'System.DateTime') return UNFIT(v, key);
      const seconds = Number(((v.v as DateData).t - TICKS_1900) / SECOND);
      const day = Math.floor(seconds / DAY_SECONDS);
      if ((v.v as DateData).t < TICKS_1900 || day > MAX_DATE) unsupported(`a System.DateTime outside of the years 1900 to 2154 as the value of ${kind === 'date' ? 'a date' : 'an utcdatetime'}`);
      return kind === 'date' ? day : seconds;
    }
    case 'class':
      return v.c === '$object' && isObj(v.v as Value) && isInstance(v.v as Obj, detail.toLowerCase(), program) ? (v.v as Obj) : UNFIT(v, key);
    default:
      return UNFIT(v, key);
  }
}

/** The value of an anytype that gets a .NET value. A type that X++ has too becomes that type, and an enum its number (conformance pL11). */
export function toAnytype(v: Clr | null): Value {
  if (v === null) return null;
  if (v.c === 'System.Guid') return { t: 'guid', v: (v.v as string).toUpperCase() };
  if (BACK[v.c]) return v.v as Value;
  if (clrType(v.c)?.kind === 'enum') return v.v as number;
  if (v.c === '$enum') return { t: 'enum', v: v.v as number, e: v.e! } satisfies Box;
  if (v.c === '$date' || v.c === '$utcdatetime') return { t: v.c.slice(1) as Box['t'], v: v.v as number };
  return v.c === '$object' ? (v.v as Value) : v;
}

/** The value as a condition (conformance pB41, pB65, pB95 and pC43). */
export function clrTruth(v: Clr | null, type: string): boolean {
  if (v === null) return false;
  if (type === 'System.String') return v.v !== '';
  if (type === 'System.Boolean') return v.v as boolean;
  if (type === 'System.Decimal') return (v.v as Dec).m !== 0n;
  return isWholeType(type) ? v.v !== 0 && v.v !== 0n : true;
}

// ---- the names of types

const ASSEMBLIES: Record<string, string> = {
  mscorlib: 'mscorlib, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089', System: 'System, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089',
  'System.Core': 'System.Core, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089', 'System.Drawing': 'System.Drawing, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a',
};

/** Type.FullName. The types inside of < > come with their assembly (conformance pB81 to pB85). */
export function fullNameOf(name: string, withAssembly = true): string {
  const { name: plain, args, ranks } = splitType(name);
  const type = clrType(name);
  const head = type?.isNested ? plain.replace(/\.(?=\w+$)/, '+') : plain;
  const inner = args.map((a) => (withAssembly ? `[${fullNameOf(a)}, ${ASSEMBLIES[clrType(a)!.assembly] ?? unsupported(`the full name of ${name}`)}]` : fullNameOf(a, false)));
  return `${head}${args.length ? `\`${args.length}[${inner.join(',')}]` : ''}${ranks.map((r) => `[${','.repeat(r - 1)}]`).join('')}`;
}

/** Type.Name */
export function shortNameOf(name: string): string {
  const { name: plain, args, ranks } = splitType(name);
  return `${plain.slice(plain.lastIndexOf('.') + 1)}${args.length ? `\`${args.length}` : ''}${ranks.map((r) => `[${','.repeat(r - 1)}]`).join('')}`;
}

/** The data of a System.Type: a .NET type, or the name of an X++ type and its namespace when a source says it. */
export type TypeData = { name: string } | { xpp: string; space?: string };

export function typeOfValue(v: Clr, program: Program): TypeData {
  switch (v.c) {
    case '$date':
      return { xpp: 'Date' };
    case '$utcdatetime':
      return unsupported('the .NET type of an utcdatetime');
    case '$enum':
      return { xpp: enumInfo(program, v.e!).name };
    case '$object': {
      const o = v.v as Obj;
      return { xpp: className(o, program), space: typeof o.cls === 'string' ? 'Microsoft.Dynamics.Ax.Xpp' : undefined };
    }
    case '$walk':
    case '$walkEntries':
      return unsupported('the .NET type of an enumerator');
    default:
      if ((v.v as ExceptionData)?.unsure) unsupported('the .NET type of this error, for which the playground has no source');
      return { name: v.c };
  }
}

// ---- equal, smaller and larger

export const sameData = (a: DateData, b: DateData): boolean => a.t === b.t;

/** Object.Equals */
export function clrEquals(a: Clr | null, b: Clr | null): boolean {
  if (a === null || b === null) return a === b;
  if (a === b) return true;
  if (a.c !== b.c) return false;
  if (a.c === '$object') return a.v === b.v || (isRec(a.v as Value) ? unsupported('comparing records in a System.Object') : false);
  if (a.c === '$enum' || a.c === '$date' || a.c === '$utcdatetime') return a.v === b.v && a.e === b.e;
  if (a.c === 'System.Double' || a.c === 'System.Single') return a.v === b.v || (Number.isNaN(a.v) && Number.isNaN(b.v));
  if (a.c === 'System.Decimal') return decCompare(a.v as Dec, b.v as Dec) === 0;
  if (a.c === 'System.Type') return a.v.name === b.v.name && a.v.xpp === b.v.xpp;
  if (!isPlain(a.c)) return false;
  return typeof a.v === 'object' ? 't' in a.v ? a.v.t === b.v.t : JSON.stringify(a.v, plainJson) === JSON.stringify(b.v, plainJson) : a.v === b.v;
}

const plainJson = (_: string, v: unknown): unknown => (typeof v === 'bigint' ? `${v}n` : v);

/** A text that two values share when they are equal, for the keys of a Dictionary. Nothing for an object that is only equal to itself. */
export function keyText(v: Clr): string | undefined {
  if (v.c === 'System.Decimal') {
    const { m, s } = v.v as Dec;
    return `m${m === 0n ? 0 : Number(s) ? trimmed(m, s) : m}`;
  }
  if (typeof v.v === 'object' && v.v !== null && 't' in v.v && isStruct(v.c)) return `${v.c} ${v.v.t}`;
  if (v.c === '$object' || !(isPlain(v.c) || v.c.startsWith('$'))) return undefined;
  return `${v.c}${v.e ?? ''} ${typeof v.v === 'object' ? JSON.stringify(v.v, plainJson) : v.v}`;
}

function trimmed(m: bigint, s: number): string {
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s--;
  }
  return `${m}/${s}`;
}

const collator = new Intl.Collator('en-US');

/** Compares texts as .NET does with the rules of a language: a, A, b, B. */
export function compareWords(a: string, b: string, ignoreCase = false): number {
  if (a === b) return 0;
  // Windows and the browser order other signs differently.
  if (/[^A-Za-z0-9 À-ÖØ-öø-ÿ]/.test(a + b)) {
    const [x, y] = [a.toLowerCase(), b.toLowerCase()];
    if (x === y) return ignoreCase ? 0 : Math.sign(collator.compare(a, b));
    const at = [...x].findIndex((c, i) => c !== y[i]);
    const isClear = at >= 0 && at < y.length && /^[A-Za-z0-9]{2}$/.test(x[at] + y[at]) && !/[-'\u00AD]/.test(a + b);
    if (!isClear) unsupported('the order of texts with signs, because it depends on Windows');
  }
  return Math.sign(collator.compare(ignoreCase ? a.toLowerCase() : a, ignoreCase ? b.toLowerCase() : b));
}

/** Comparer.Default: -1, 0 or 1 */
export function clrCompare(a: Clr | null, b: Clr | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  if (a.c !== b.c) return fail('ArgumentException', a.c === 'System.String' || isNumberType(a.c) ? `Object must be of type ${shortNameOf(a.c)}.` : undefined);
  if (a.c === 'System.String') return compareWords(a.v as string, b.v as string);
  if (a.c === 'System.Decimal') return decCompare(a.v as Dec, b.v as Dec);
  if (a.c === 'System.Guid') return unsupported('the order of guids');
  const [x, y] = typeof a.v === 'object' && a.v !== null && 't' in a.v ? [a.v.t, b.v.t] : [a.v, b.v];
  if (typeof x === 'object') return fail('InvalidOperationException', 'Failed to compare two elements in the array.');
  if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) ? (Number.isNaN(y) ? 0 : -1) : 1;
  return x < y ? -1 : x > y ? 1 : 0;
}

// ---- calls

/** The version of a method that the type of the object itself has. */
const VIRTUAL = new Map<string, ClrMember>();

export function overrideOf(m: ClrMember, type: string): ClrMember {
  if (m.owner === type || type.startsWith('$')) return m;
  const key = `${type}|${m.owner}|${m.k}|${m.name}|${m.params.map((p) => p.type).join()}`;
  let found = VIRTUAL.get(key);
  if (!found) {
    const isMine = (o: ClrMember): boolean =>
      o.k !== 'new' && o.isStatic === m.isStatic && o.name === m.name && o.params.length === m.params.length && (o.k === 'property' || o.params.every((p, i) => p.type === m.params[i].type || p.isOpen || m.params[i].isOpen));
    found = lineage(type).flatMap((t) => t.members).find((o) => isMine(o) && (o.run || o.set)) ?? m;
    VIRTUAL.set(key, found);
  }
  return found;
}

/** Calls a member with values that have the types of its parameters. For an instance, the object comes first. */
export function callMember(called: ClrMember, values: Value[], context: Context, how: 'get' | 'set', self = called.owner): { result: Clr | null; given: Data[] } {
  let m = called;
  const given: Data[] = [];
  const isInstance = !called.isStatic;
  if (isInstance) {
    const o = present(values[0]);
    m = overrideOf(called, o.c);
    given.push(isPlain(m.owner) ? o.v : o);
    if (!o.c.startsWith('$')) self = o.c;
  }
  const offset = isInstance ? 1 : 0;
  const types = how === 'set' ? [{ type: m.returns, isOpen: m.isOpen }] : m.params;
  for (let i = offset; i < values.length; i++) {
    const v = values[i] as Clr | null;
    const p = types[i - offset];
    // A List<int> in a variable of the type IList: only an int fits.
    if (p.isOpen && m !== called && v !== null && !isSubtype(v.c, p.type)) unsupported(`${aClr(v)} in a ${self}`);
    given.push(!p.isOpen && isPlain(p.type) ? (v === null ? null : v.v) : v);
  }
  const run = how === 'set' ? m.set : m.run;
  if (!run) return unsupported(`the .NET member ${memberTitle(m)}`);
  const data = run(given, context, self);
  return { result: m.isOpen ? (data ?? null) : box(m.returns, data), given };
}

export const memberTitle = (m: ClrMember): string => `${splitType(m.owner).name}${m.k === 'new' ? '' : m.isStatic ? `::${m.name}` : `.${m.name}`}${m.k === 'new' ? ' with these values' : ''}`;

/** ToString of any value. */
export function clrText(v: Clr, context: Context): string {
  const method = lineage(v.c).flatMap((t) => t.members).find((m) => m.name === 'ToString' && !m.params.length && !m.isStatic)!;
  return callMember(method, [v], context, 'get').result?.v as string;
}

export { dayNumber, ymd };
