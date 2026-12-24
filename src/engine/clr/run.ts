// What the VM does for a node { k: 'clr' } of the checker. The text says what to do and with which types (see check.ts).

import { RunError, unsupported, type Context, type Thrown, type Value } from '../runtime.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { clrType, isException, isSubtype, memberAt, membersOf, zeroOf, type Clr, type Data } from './types.ts';
import { aClr, asError, box, callMember, cast, clrCompare, clrEquals, clrTruth, fail, fromClr, makeException, present, targetOf, toClr, unbox } from './values.ts';
import './library/index.ts';

type Action = (values: Value[], context: Context) => Value;

/** The longest .NET array, as for the arrays of X++. */
const MAX_ELEMENTS = 1_000_000;

const COMPARE: Record<string, (order: number) => boolean> = {
  '==': (n) => n === 0, '!=': (n) => n !== 0, '<': (n) => n < 0, '<=': (n) => n <= 0, '>': (n) => n > 0, '>=': (n) => n >= 0,
};
const FLOAT: Record<string, (a: number, b: number) => number | boolean> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
  '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};
const FLAGS: Record<string, (a: number, b: number) => number> = { '|': (a, b) => a | b, '&': (a, b) => a & b, '^': (a, b) => a ^ b };

const net = (v: Value): Clr | null => v as Clr | null;

function isOfType(v: Clr | null, type: string): boolean {
  if (v === null) return false;
  if (type === 'System.Object') return true;
  if (v.c.startsWith('$')) return unsupported(`the .NET type of ${aClr(v)}`);
  return isSubtype(v.c, type);
}

function newArray(type: string, sizes: number[]): Clr {
  if (sizes.some((n) => n < 0)) fail('OverflowException', 'Arithmetic operation resulted in an overflow.');
  const length = sizes.reduce((a, b) => a * b, 1);
  if (length > MAX_ELEMENTS) throw new RunError('This array is longer than the playground allows (1 million elements).', 'limit');
  return { c: type, v: { items: new Array<Clr | null>(length).fill(zeroOf(clrType(type)!.element!)), sizes } };
}

const ACTIONS: Record<string, (...words: string[]) => Action> = {
  enum: (type, number) => {
    const value: Clr = { c: type, v: Number(number) };
    return () => value;
  },
  call(key, from, arrayType) {
    const m = memberAt(key);
    const offset = m.isStatic ? 0 : 1;
    const outs = m.params.flatMap((p, i) => (p.byref ? [i] : []));
    return (values, context) => {
      if (arrayType !== undefined) {
        const items = values.splice(offset + Number(from));
        values.push({ c: arrayType, v: { items, sizes: [items.length] } });
      }
      const { result, given } = callMember(m, values, context, 'get');
      return outs.length ? { items: [result, ...outs.map((i) => box(m.params[i].type, given[offset + i]))] } : result;
    };
  },
  set(key) {
    const m = memberAt(key);
    return (values, context) => (callMember(m, values, context, 'set'), null);
  },
  /** The property of a struct: the result is the new value of the variable. */
  put(key) {
    const m = memberAt(key);
    return ([self, value], context) => ({ c: m.owner, v: m.set!([net(self)!.v, m.isOpen ? value : net(value)!.v], context, m.owner) });
  },
  array: (type) => (sizes) => newArray(type, sizes as number[]),
  zero: (type) => () => zeroOf(type),
  to: (key, type) => ([v], context) => toClr(v, key, type, context),
  cast: (type) => ([v]) => cast(net(v), type),
  unbox: (type) => ([v]) => unbox(net(v), type),
  from: (_type, key) => ([v], { program }) => fromClr(net(v), key, program),
  truth: (type) => ([v]) => clrTruth(net(v), type),
  isNull: (op) => ([v]) => (v === null) === (op === '=='),
  float(op, type) {
    const run = FLOAT[op];
    return ([a, b]) => {
      const result = run(net(a)!.v as number, net(b)!.v as number);
      return typeof result === 'boolean' ? result : box(type, result);
    };
  },
  compare(op) {
    const test = COMPARE[op];
    return ([a, b]) => test(clrCompare(net(a), net(b)));
  },
  flags: (op, type) => ([a, b]) => ({ c: type, v: FLAGS[op](net(a)!.v as number, net(b)!.v as number) }),
  same: (op) => ([a, b]) => clrEquals(net(a), net(b)) === (op === '=='),
  is: (type) => ([v]) => isOfType(net(v), type),
  as: (type) => ([v]) => (isOfType(net(v), type) ? v : null),
  throw: () => ([v]) => {
    throw asError(present(v));
  },
  dispose: () => ([v], context) => {
    if (v !== null) callMember(membersOf(net(v)!.c, 'Dispose', false)[0], [v], context, 'get');
    return null;
  },
  /** The exception of the catch that runs now. */
  caught: () => (_values, { state }) => exceptionOf(state.handlers.findLast((h) => h.caught)!.caught!),
};

const READY = new Map<string, Action>();

export function runClr(does: string, values: Value[], context: Context): Value {
  let action = READY.get(does);
  if (!action) {
    const [what, ...words] = does.split('\t');
    READY.set(does, (action = ACTIONS[what](...words)));
  }
  return action(values, context);
}

// ---- exceptions

const XPP_ERROR = 'Microsoft.Dynamics.Ax.Xpp.ErrorException';

/** The .NET object of an exception. throw error("...") becomes an ErrorException (conformance pB80). */
export function exceptionOf(thrown: Thrown): Clr {
  if (!thrown.clr) {
    thrown.clr = makeException(thrown.x === SYSTEM_ENUM.Exception.Error ? XPP_ERROR : 'System.Exception');
    (thrown.clr.v as Data).unsure = thrown.x !== SYSTEM_ENUM.Exception.Error;
  }
  return thrown.clr;
}

/** Does catch (e) take this exception? Nothing when no source says it. */
export function catches(type: string, thrown: Thrown): boolean | undefined {
  if (type === 'System.Exception') return true;
  const exception = exceptionOf(thrown);
  return (exception.v as Data).unsure ? undefined : isException(exception.c) && isSubtype(exception.c, type);
}

/** What CLRInterop::getLastException gives: the exception inside of another one (conformance pB30, pB79 and pC30). */
export function rememberException(state: { net: { last?: Clr } }, exception: Clr): void {
  if ((exception.v as Data).unsure) return;
  state.net.last = targetOf(exception);
}


