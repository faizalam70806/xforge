// The virtual machine. Its whole state is plain data and it runs in slices, so it can stop,
// wait for an answer or be looked at between any two instructions.

import type { BinaryOp } from './ast.ts';
import { anyBinary, divisionByZero } from './anytype.ts';
import { BUILTINS, type Builtin } from './builtins.ts';
import { ANY_OPERATORS, GOES_ON_THROWING, placeOf, sourceOffset, type ArrayStart, type FunctionCode, type Program } from './bytecode.ts';
import { systemMember } from './classes.ts';
import { pausesAt, type Breakpoint, type Debugging, type Go } from './debug.ts';
import { catches, rememberException, runClr } from './clr/run.ts';
import type { Clr } from './clr/types.ts';
import { changeRecords } from './data/change.ts';
import { fetch, fieldNumber, fieldType, openCursor } from './data/query.ts';
import { abortTransaction, beginTransaction, closeLinks, commitTransaction, loadData, newRecord, realTable, type Data, type StoredData } from './data/store.ts';
import { answerValue, type Answer, type Question } from './library/dialogs.ts';
import { countMemory, newMemory, weigh, weighJoin, type Memory } from './memory.ts';
import { decAdd, decCompare, decDiv, decFromInt, DecimalOverflow, decMul, decNeg, decSub, decTruncate, type Dec } from './decimal.ts';
import { SYSTEM_ENUM } from './enums.ts';
import {
  Ask, checkLength, className, CLR_ERROR, compareText, cutMessages, element, EMPTY_GUID, enumNumber, fitRecord, fromAny, Invoke, isInstance, isLike, isRec, join, MAX_ELEMENTS, mustHold, numberToEnum, RunError, there, sameContainer, stored, toAny, truthOf, UNKNOWN_EXCEPTION, UNNAMED_EXCEPTION,
  unsupported, type Arr, type Box, type Con, type Context, type Cursor, type Host, type Obj, type Rec, type RunErrorKind, type Steps, type Thrown, type Value,
} from './runtime.ts';
import { SYSTEM_FIELDS } from './tables.ts';
import { typeKey } from './types.ts';

export interface Frame {
  fn: number;
  ip: number;
  /** Where the variables of this call start on the stack. */
  base: number;
  /** How many values the caller gave, with the object of a method. */
  passed: number;
  /** For a function inside of a method: where the variables of the method start. */
  outer: number;
  /** The caller found the method while the program runs and wants the result as an anytype. */
  late?: boolean;
  /** What setPrefix put in front of the messages of this call. */
  prefix?: string;
}

/** A try that is still open. */
export interface Handler {
  /** Position in the list of the function that contains it. */
  index: number;
  /** Number of open calls and height of the stack when it began. */
  depth: number;
  height: number;
  /** Level of the transaction, company and number of messages when it began. */
  tts: number;
  company: string;
  messages: number;
  retries: number;
  /** The exception, while the code of a catch runs. */
  caught?: Thrown;
}

export interface Failure {
  message: string;
  kind: RunErrorKind;
  file: string;
  offset: number;
}

export interface VmState {
  /** A test that waits for an exception, with the message that must come. An assertion that fails takes this away. */
  expects?: { message: string };
  /** A program that waits goes on after answer(), one that is paused after goOn(). */
  status: 'running' | 'waiting' | 'paused' | 'done' | 'failed';
  frames: Frame[];
  stack: Value[];
  /** Instructions so far. */
  steps: number;
  result: Value;
  failure?: Failure;
  handlers: Handler[];
  statics: Value[];
  /** Level of the transaction, and where it was opened. */
  tts: number;
  ttsAt?: { file: string; offset: number };
  company: string;
  /** The messages of this run: how many, and the texts of the latest ones. */
  messages: { count: number; texts: string[]; levels: number[] };
  /** The rows of all tables. */
  data: Data;
  /** Objects that belong to the session, such as the global cache. */
  shared: { cache?: Obj; objectCache?: Obj };
  /** For .NET: what CLRInterop::getLastException gives, if a function made an utcdatetime, and the language that the program chose. */
  net: { last?: Clr; madeDates?: boolean; culture?: string };
  /** What the program wants to know while it waits, and the object for the answer. */
  question?: { question: Question; target: Value };
  /** Set when the program runs with the debugger. */
  debug?: Debugging;
  memory: Memory;
  /** The rest of an instruction that did not get ready in its slice, such as a long select. */
  work?: Steps<Value>;
  /** The function sleep waits until this time of performance.now(). */
  sleeps?: number;
  /** The rest of a count of the memory. */
  count?: Steps<void>;
}

export interface StartOptions {
  /** The company the program starts in. */
  company?: string;
  /** The rows that the tables start with. */
  data?: StoredData;
  /** Runs the program with the debugger. step: it pauses at its first statement. */
  debug?: { step: boolean; breaks: Breakpoint[] };
  /** So many bytes may the program hold. */
  memory?: number;
}

/** They need no stack of the browser: 50,000 calls take some 20 MB. */
const MAX_CALLS = 50_000;
const INT64_MIN = -(1n << 63n);

export function startState(program: Program, fn: number, options: StartOptions = {}): VmState {
  const statics = program.statics.slice();
  for (const array of program.staticArrays) statics[array.index] = fresh(program, array);
  return {
    status: 'running', frames: [{ fn, ip: 0, base: 0, passed: 0, outer: 0 }], stack: program.functions[fn].initial.slice(), steps: 0,
    result: null, handlers: [], statics, tts: 0, company: options.company ?? 'dat', messages: { count: 0, texts: [], levels: [] }, shared: {}, net: {},
    data: loadData(program, options.data), memory: newMemory(options.memory),
  };
}

/** Opens a call: the values lie on the stack already, the other variables get their start values. */
function open(program: Program, frames: Frame[], stack: Value[], height: number, fn: number, passed: number, outer: number): Frame {
  if (frames.length >= MAX_CALLS) {
    throw new RunError(`More than ${MAX_CALLS.toLocaleString('en')} calls are open at once. Does a method call itself without an end?`, 'limit');
  }
  const { initial } = program.functions[fn];
  for (let i = passed; i < initial.length; i++) stack[height + i - passed] = initial[i];
  const frame: Frame = { fn, ip: 0, base: height - passed, passed, outer };
  frames.push(frame);
  return frame;
}

function fresh(program: Program, { size, zero, record }: ArrayStart): Value {
  return record === undefined ? { a: [], size, zero } : newRecord(program, record);
}

const LATER = Symbol('later');

/** Goes on with a long operation. LATER when the time is up before the end. */
function advance(state: VmState, steps: Steps<Value>, until: number): Value | typeof LATER {
  state.work = undefined;
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    // While the program sleeps, the page can do the same.
    if (performance.now() >= until || (state.sleeps !== undefined && until < Infinity)) {
      state.work = steps;
      return LATER;
    }
  }
}

function* changeInParts(...values: Parameters<typeof changeRecords>): Steps<Value> {
  return { cls: 'records', f: yield* changeRecords(...values) };
}

/** Counts the memory. false when the time is up before the end. */
function counted(program: Program, state: VmState, until: number): boolean {
  const steps = state.count ?? countMemory(program, state);
  state.count = undefined;
  while (!steps.next().done) {
    if (performance.now() >= until) {
      state.count = steps;
      return false;
    }
  }
  return true;
}

/** Something so long that one instruction needs milliseconds for it. */
const isLong = (v: Value): boolean => (typeof v === 'string' ? v.length > 50_000 : typeof v === 'object' && v !== null && 'items' in v && !v.shares && v.items.length > 5000);

/** After so many instructions that can take long, a slice looks at the clock. */
const PATIENCE = 8;

/**
 * Runs up to the given number of instructions, or up to a time of performance.now().
 * The status tells whether there is more to do.
 */
export function runSlice(program: Program, state: VmState, host: Host, budget: number, until = Infinity): VmState['status'] {
  if (state.status !== 'running') return state.status;
  const { frames, stack, memory } = state;
  let frame = frames[frames.length - 1];
  let fn: FunctionCode = program.functions[frame.fn];
  let code = fn.code;
  let ip = frame.ip;
  let base = frame.base;
  let sp = stack.length;
  let left = budget;
  // The bytes that an instruction has made. An instruction that can take long sets it too.
  let made = 0;
  let patience = PATIENCE;
  const context: Context = { host, state, program, convert: (value, key) => fromAny(value, key, program) };

  // Each round of this loop ends with the slice, the program or an exception.
  for (;;) try {
    if (state.count && !counted(program, state, until)) return 'running';
    while (left > 0) {
      left--;
      // The numbers are those of Op in bytecode.ts. Written as numbers, the engine of the
      // browser turns the switch into a jump table. A test compares the names with Op.
      switch (code[ip++]) {
        case 0 /* LOAD */:
          stack[sp++] = stack[base + code[ip++]];
          break;
        case 1 /* STORE */:
          stack[base + code[ip++]] = stack[--sp];
          break;
        case 2 /* CONST */:
          stack[sp++] = fn.constants[code[ip++]];
          break;
        case 3 /* INT */:
          stack[sp++] = code[ip++];
          break;
        case 4 /* JUMP */:
          ip = code[ip];
          break;
        case 5 /* JUMP_FALSE */:
          ip = stack[--sp] ? ip + 1 : code[ip];
          break;
        case 6 /* JUMP_TRUE */:
          ip = stack[--sp] ? code[ip] : ip + 1;
          break;
        case 7 /* LT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) < (stack[sp] as number);
          break;
        case 8 /* LE */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) <= (stack[sp] as number);
          break;
        case 9 /* GT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) > (stack[sp] as number);
          break;
        case 10 /* GE */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) >= (stack[sp] as number);
          break;
        case 11 /* EQ */:
          sp--;
          stack[sp - 1] = stack[sp - 1] === stack[sp];
          break;
        case 12 /* NE */:
          sp--;
          stack[sp - 1] = stack[sp - 1] !== stack[sp];
          break;
        case 13 /* ADD_INT */:
          sp--;
          stack[sp - 1] = ((stack[sp - 1] as number) + (stack[sp] as number)) | 0;
          break;
        case 14 /* SUB_INT */:
          sp--;
          stack[sp - 1] = ((stack[sp - 1] as number) - (stack[sp] as number)) | 0;
          break;
        case 15 /* MUL_INT */:
          sp--;
          stack[sp - 1] = Math.imul(stack[sp - 1] as number, stack[sp] as number);
          break;
        case 16 /* STEP_INT */: {
          const slot = base + code[ip++];
          stack[slot] = ((stack[slot] as number) + code[ip++]) | 0;
          break;
        }
        case 17 /* POP */:
          sp--;
          break;
        case 18 /* CALL */: {
          frame.ip = ip + 2;
          frame = open(program, frames, stack, sp, code[ip], code[ip + 1], 0);
          fn = program.functions[frame.fn];
          code = fn.code;
          base = frame.base;
          sp = base + fn.initial.length;
          ip = 0;
          break;
        }
        case 19 /* CALL_BUILTIN */: {
          const { run, steps } = BUILTINS[code[ip++]];
          const passed = code[ip++];
          sp -= passed;
          if (passed && isLong(stack[sp])) patience = 0;
          if (steps) {
            const value = advance(state, state.work ?? steps(stack.slice(sp, sp + passed), context), until);
            if (value === LATER) {
              sp += passed;
              ip -= 3;
              budget -= left + 1;
              left = 0;
              break;
            }
            stack[sp] = value;
          } else stack[sp] = run(stack.slice(sp, sp + passed), context);
          made = weigh(stack[sp]);
          sp++;
          break;
        }
        case 20 /* RETURN */: {
          const result = stack[--sp];
          const { late } = frames.pop()!;
          if (frames.length === 0) {
            if (state.tts > 0) {
              state.steps += budget - left;
              return fail(state, new RunError('The program ends inside a transaction: this ttsbegin has no ttscommit.'), state.ttsAt!);
            }
            closeLinks(state.data);
            state.status = 'done';
            state.result = result;
            stack.length = 0;
            state.steps += budget - left;
            return 'done';
          }
          sp = base;
          const { returns } = fn;
          frame = frames[frames.length - 1];
          fn = program.functions[frame.fn];
          code = fn.code;
          ip = frame.ip;
          base = frame.base;
          stack[sp++] = late ? toAny(result, returns) : result;
          break;
        }
        case 21 /* NOT */:
          stack[sp - 1] = !stack[sp - 1];
          break;

        case 22 /* DIV_INT */: {
          sp--;
          const [a, b] = [stack[sp - 1] as number, stack[sp] as number];
          if (b === 0) divisionByZero();
          if (b === -1 && a === -2147483648) unsupported('the smallest int divided by -1');
          stack[sp - 1] = (a / b) | 0;
          break;
        }
        case 23 /* MOD_INT */: {
          sp--;
          const [a, b] = [stack[sp - 1] as number, stack[sp] as number];
          if (b === 0) divisionByZero();
          if (b === -1 && a === -2147483648) unsupported('the smallest int divided by -1');
          stack[sp - 1] = (a % b) | 0;
          break;
        }
        case 24 /* NEG_INT */:
          stack[sp - 1] = -(stack[sp - 1] as number) | 0;
          break;
        case 25 /* BITNOT_INT */:
          stack[sp - 1] = ~(stack[sp - 1] as number);
          break;
        case 26 /* AND_INT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) & (stack[sp] as number);
          break;
        case 27 /* OR_INT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) | (stack[sp] as number);
          break;
        case 28 /* XOR_INT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) ^ (stack[sp] as number);
          break;
        case 29 /* SHL_INT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) << (stack[sp] as number);
          break;
        case 30 /* SHR_INT */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as number) >> (stack[sp] as number);
          break;

        case 31 /* ADD_LONG */:
          sp--;
          stack[sp - 1] = BigInt.asIntN(64, (stack[sp - 1] as bigint) + (stack[sp] as bigint));
          break;
        case 32 /* SUB_LONG */:
          sp--;
          stack[sp - 1] = BigInt.asIntN(64, (stack[sp - 1] as bigint) - (stack[sp] as bigint));
          break;
        case 33 /* MUL_LONG */:
          sp--;
          stack[sp - 1] = BigInt.asIntN(64, (stack[sp - 1] as bigint) * (stack[sp] as bigint));
          break;
        case 34 /* DIV_LONG */: {
          sp--;
          const [a, b] = [stack[sp - 1] as bigint, stack[sp] as bigint];
          if (b === 0n) divisionByZero();
          if (b === -1n && a === INT64_MIN) unsupported('the smallest int64 divided by -1');
          stack[sp - 1] = a / b;
          break;
        }
        case 35 /* MOD_LONG */: {
          sp--;
          const [a, b] = [stack[sp - 1] as bigint, stack[sp] as bigint];
          if (b === 0n) divisionByZero();
          if (b === -1n && a === INT64_MIN) unsupported('the smallest int64 divided by -1');
          stack[sp - 1] = a % b;
          break;
        }
        case 36 /* NEG_LONG */:
          stack[sp - 1] = BigInt.asIntN(64, -(stack[sp - 1] as bigint));
          break;
        case 37 /* BITNOT_LONG */:
          stack[sp - 1] = ~(stack[sp - 1] as bigint);
          break;
        case 38 /* AND_LONG */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as bigint) & (stack[sp] as bigint);
          break;
        case 39 /* OR_LONG */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as bigint) | (stack[sp] as bigint);
          break;
        case 40 /* XOR_LONG */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as bigint) ^ (stack[sp] as bigint);
          break;
        case 41 /* SHL_LONG */:
          sp--;
          stack[sp - 1] = BigInt.asIntN(64, (stack[sp - 1] as bigint) << BigInt((stack[sp] as number) & 63));
          break;
        case 42 /* SHR_LONG */:
          sp--;
          stack[sp - 1] = (stack[sp - 1] as bigint) >> BigInt((stack[sp] as number) & 63);
          break;
        case 43 /* STEP_LONG */: {
          const slot = base + code[ip++];
          stack[slot] = BigInt.asIntN(64, (stack[slot] as bigint) + BigInt(code[ip++]));
          break;
        }

        case 44 /* ADD_REAL */:
          sp--;
          stack[sp - 1] = decAdd(stack[sp - 1] as Dec, stack[sp] as Dec);
          break;
        case 45 /* SUB_REAL */:
          sp--;
          stack[sp - 1] = decSub(stack[sp - 1] as Dec, stack[sp] as Dec);
          break;
        case 46 /* MUL_REAL */:
          sp--;
          stack[sp - 1] = decMul(stack[sp - 1] as Dec, stack[sp] as Dec);
          break;
        case 47 /* DIV_REAL */:
          sp--;
          if ((stack[sp] as Dec).m === 0n) divisionByZero();
          stack[sp - 1] = decDiv(stack[sp - 1] as Dec, stack[sp] as Dec);
          break;
        case 48 /* NEG_REAL */:
          stack[sp - 1] = decNeg(stack[sp - 1] as Dec);
          break;
        case 49 /* COMPARE_REAL */:
          sp--;
          stack[sp - 1] = decCompare(stack[sp - 1] as Dec, stack[sp] as Dec);
          break;

        case 50 /* CONCAT */: {
          sp--;
          const [a, b] = [stack[sp - 1] as string, stack[sp] as string];
          checkLength(a.length + b.length);
          stack[sp - 1] = a + b;
          // JavaScript does not copy the longer one.
          made = 32 + Math.min(a.length, b.length);
          break;
        }
        case 51 /* COMPARE_TEXT */:
          sp--;
          if (isLong(stack[sp])) patience = 0;
          stack[sp - 1] = compareText(stack[sp - 1] as string, stack[sp] as string);
          made = 1;
          break;
        case 52 /* FIT_TEXT */: {
          const length = code[ip++];
          const text = stack[sp - 1] as string;
          if (text.length > length) stack[sp - 1] = text.slice(0, length);
          break;
        }

        case 53 /* INT_TO_LONG */:
          stack[sp - 1] = BigInt(stack[sp - 1] as number);
          break;
        case 54 /* INT_TO_REAL */:
        case 56 /* LONG_TO_REAL */:
          stack[sp - 1] = decFromInt(stack[sp - 1] as number | bigint);
          break;
        case 55 /* LONG_TO_INT */:
          stack[sp - 1] = Number(BigInt.asIntN(32, stack[sp - 1] as bigint));
          break;
        case 57 /* REAL_TO_INT */: {
          const whole = decTruncate(stack[sp - 1] as Dec);
          if (BigInt.asIntN(32, whole) !== whole) unsupported('a real that is too large for an int');
          stack[sp - 1] = Number(whole);
          break;
        }
        case 58 /* REAL_TO_LONG */: {
          const whole = decTruncate(stack[sp - 1] as Dec);
          if (BigInt.asIntN(64, whole) !== whole) unsupported('a real that is too large for an int64');
          stack[sp - 1] = whole;
          break;
        }
        case 59 /* NUMBER_TO_BOOL */:
          stack[sp - 1] = Boolean(stack[sp - 1]);
          break;
        case 60 /* REAL_TO_BOOL */:
          stack[sp - 1] = (stack[sp - 1] as Dec).m !== 0n;
          break;
        case 61 /* TEXT_TO_BOOL */:
          stack[sp - 1] = stack[sp - 1] !== '';
          break;
        case 62 /* BOOL_TO_INT */:
          stack[sp - 1] = stack[sp - 1] ? 1 : 0;
          break;
        case 63 /* TRUTH */:
          stack[sp - 1] = stack[sp - 1] !== EMPTY_GUID && truthOf(stack[sp - 1]);
          break;
        case 64 /* ENUM_TO_INT */:
          stack[sp - 1] = enumNumber(program, fn.constants[code[ip++]] as string, stack[sp - 1] as number);
          break;
        case 65 /* INT_TO_ENUM */:
          stack[sp - 1] = numberToEnum(program, fn.constants[code[ip++]] as string, stack[sp - 1] as number);
          break;
        case 66 /* BOX */: {
          const [t, e] = (fn.constants[code[ip++]] as string).split(':');
          const box: Box = { t: t as Box['t'], v: stack[sp - 1] as number | string };
          if (e) box.e = e;
          stack[sp - 1] = box;
          break;
        }
        case 67 /* FROM_ANY */:
          stack[sp - 1] = fromAny(stack[sp - 1], fn.constants[code[ip++]] as string, program);
          break;

        case 68 /* LOAD_OUTER */:
          stack[sp++] = stack[frame.outer + code[ip++]];
          break;
        case 69 /* STORE_OUTER */:
          stack[frame.outer + code[ip++]] = stack[--sp];
          break;
        case 70 /* LOAD_STATIC */:
          stack[sp++] = state.statics[code[ip++]];
          break;
        case 71 /* STORE_STATIC */:
          state.statics[code[ip++]] = stack[--sp];
          break;
        case 72 /* LOAD_FIELD */:
          stack[sp - 1] = there(stack[sp - 1]).f[code[ip++]];
          break;
        case 73 /* STORE_FIELD */:
          sp -= 2;
          there(stack[sp]).f[code[ip++]] = stack[sp + 1];
          break;
        case 74 /* LOAD_INDEX */:
          sp--;
          stack[sp - 1] = loadIndex(stack[sp - 1] as Arr, stack[sp] as number);
          break;
        case 75 /* STORE_INDEX */:
          made = 16;
          sp -= 3;
          storeIndex(stack[sp] as Arr, stack[sp + 1] as number, stack[sp + 2]);
          break;
        case 76 /* DUP */:
          stack[sp] = stack[sp - 1];
          sp++;
          break;
        case 77 /* DUP2 */:
          stack[sp] = stack[sp - 2];
          stack[sp + 1] = stack[sp - 1];
          sp += 2;
          break;
        case 78 /* NEW_ARRAY */:
          stack[sp++] = { a: [], size: code[ip++], zero: fn.constants[code[ip++]] };
          break;
        case 79 /* NEW_OBJECT */: {
          const cls = code[ip++];
          const f = program.classes[cls].fields.slice();
          for (const array of program.classes[cls].arrays) f[array.index] = fresh(program, array);
          stack[sp++] = { cls, f, seen: 0 };
          made = 80 + f.length * 12;
          break;
        }

        case 80 /* CONTAINER */: {
          const count = code[ip++];
          sp -= count;
          stack[sp] = { items: stack.slice(sp, sp + count).map(stored) };
          made = 80 + count * 12;
          sp++;
          break;
        }
        case 81 /* ELEMENT */:
          stack[sp - 1] = element((stack[sp - 1] as Con).items[code[ip++] - 1] ?? null);
          break;
        case 82 /* JOIN */: {
          sp--;
          const { length } = (stack[sp] as Con).items;
          stack[sp - 1] = join(stack[sp - 1] as Con, stack[sp] as Con);
          made = weighJoin(stack[sp - 1] as Con, length);
          break;
        }
        case 83 /* SAME_CONTAINER */:
          sp--;
          if (isLong(stack[sp])) patience = 0;
          stack[sp - 1] = sameContainer(stack[sp - 1] as Con, stack[sp] as Con, program);
          made = 1;
          break;
        case 84 /* LIKE */:
          sp--;
          if (isLong(stack[sp - 1])) patience = 0;
          stack[sp - 1] = isLike(stack[sp - 1] as string, stack[sp] as string);
          made = 1;
          break;
        case 85 /* ANY_BINARY */:
          sp--;
          stack[sp - 1] = anyBinary(ANY_OPERATORS[code[ip++]] as BinaryOp, stack[sp - 1], stack[sp], program);
          made = weigh(stack[sp - 1]);
          break;

        case 86 /* CALL_LOCAL */: {
          frame.ip = ip + 3;
          frame = open(program, frames, stack, sp, code[ip], code[ip + 1], code[ip + 2] ? frame.outer : base);
          fn = program.functions[frame.fn];
          code = fn.code;
          base = frame.base;
          sp = base + fn.initial.length;
          ip = 0;
          break;
        }
        case 87 /* SEND */: {
          const passed = code[ip + 1] + 1;
          const { cls } = there(stack[sp - passed]);
          const name = fn.constants[code[ip]] as string;
          const target = typeof cls === 'number' ? program.classes[cls].methods[name] : undefined;
          if (target === undefined) {
            // A method of the class of the system that this class comes from.
            const { run, steps } = systemMethod(program, cls, name);
            ip += 2;
            sp -= passed;
            if (steps) {
              const value = advance(state, state.work ?? steps(stack.slice(sp, sp + passed), context), until);
              if (value === LATER) {
                sp += passed;
                ip -= 3;
                budget -= left + 1;
                left = 0;
                break;
              }
              stack[sp] = value;
            } else stack[sp] = run(stack.slice(sp, sp + passed), context);
            made = weigh(stack[sp]);
            sp++;
            break;
          }
          frame.ip = ip + 2;
          frame = open(program, frames, stack, sp, target, passed, 0);
          fn = program.functions[frame.fn];
          code = fn.code;
          base = frame.base;
          sp = base + fn.initial.length;
          ip = 0;
          break;
        }
        case 88 /* SKIP_PASSED */:
          ip = code[ip] < frame.passed ? code[ip + 1] : ip + 2;
          break;
        case 89 /* IS_DEFAULT */:
          stack[sp++] = code[ip++] < frame.passed ? 0 : 1;
          break;

        case 90 /* TRY */:
          state.handlers.push({
            index: code[ip++], depth: frames.length, height: sp, tts: state.tts, company: state.company, messages: state.messages.count,
            retries: 0,
          });
          break;
        case 91 /* END_TRY */:
          state.handlers.pop();
          break;
        case 92 /* THROW */:
          throw new RunError('', 'error', stack[--sp] as number);
        case 93 /* RETHROW */:
          throw new Again(state.handlers.findLast((h) => h.caught)!.caught!);
        case 94 /* THROW_AGAIN */:
          throw new Again(stack[--sp] as Thrown);
        case 95 /* RETRY */: {
          const handler = state.handlers.at(-1)!;
          handler.caught = undefined;
          handler.retries++;
          state.tts = handler.tts;
          state.company = handler.company;
          // The reference: retry removes the messages that were written since the try began.
          cutMessages(context, handler.messages);
          ip = code[ip];
          break;
        }
        case 96 /* TTS */: {
          const kind = code[ip++];
          if (kind === 0) {
            if (state.tts++ === 0) {
              state.ttsAt = { file: fn.file, offset: sourceOffset(fn, ip - 1) };
              beginTransaction(state.data);
            }
          } else if (kind === 2) {
            if (state.tts > 0 && state.data.touched) unsupported(ABORT_TEMPORARY);
            if (state.tts > 0) abortTransaction(state.data);
            state.tts = 0;
          } else if (state.tts > 0) {
            if (--state.tts === 0) commitTransaction(state.data);
          } else {
            throw new RunError('This ttscommit has no ttsbegin.');
          }
          break;
        }
        case 97 /* ENTER_COMPANY */: {
          const company = (stack[--sp] as string).toLowerCase();
          if (!/^\w{1,4}$/.test(company)) unsupported(`changecompany to "${company}"`);
          stack[base + code[ip++]] = state.company;
          state.company = company;
          break;
        }
        case 98 /* LEAVE_COMPANY */:
          state.company = stack[base + code[ip++]] as string;
          break;

        case 99 /* SEND_LATE */: {
          const passed = code[ip + 1] + 1;
          const { cls } = there(stack[sp - passed]);
          const name = fn.constants[code[ip]] as string;
          const target = typeof cls === 'number' ? program.classes[cls].methods[name.toLowerCase()] : undefined;
          if (target === undefined) {
            const method = systemMethod(program, cls, name);
            const { params, variadic, returns } = method;
            const values = stack.slice(sp - passed, sp);
            if (passed - 1 < params.filter((p) => !p.optional).length || (!variadic && passed - 1 > params.length)) wrongValues(name, passed - 1);
            for (let i = 1; i < passed; i++) {
              const { type } = params[i - 1] ?? {};
              if (type) values[i] = fromAny(values[i], typeKey(type), program);
            }
            ip += 2;
            sp -= passed;
            const value = method.steps ? advance(state, state.work ?? method.steps(values, context), until) : method.run(values, context);
            if (value === LATER) {
              sp += passed;
              ip -= 3;
              budget -= left + 1;
              left = 0;
              break;
            }
            stack[sp++] = toAny(value, typeof returns === 'function' ? 'anytype' : typeKey(returns));
            made = weigh(value);
            break;
          }
          const { types } = program.functions[target];
          if (passed - 1 > types.length) wrongValues(name, passed - 1);
          for (let i = 0; i < passed - 1; i++) stack[sp - passed + 1 + i] = fromAny(stack[sp - passed + 1 + i], types[i], program);
          frame.ip = ip + 2;
          frame = open(program, frames, stack, sp, target, passed, 0);
          frame.late = true;
          fn = program.functions[frame.fn];
          code = fn.code;
          base = frame.base;
          sp = base + fn.initial.length;
          ip = 0;
          break;
        }
        case 100 /* IS_A */: {
          const o = stack[sp - 1] as Obj | null;
          const name = nameOf(fn.constants[code[ip++]] as string).toLowerCase();
          stack[sp - 1] = o !== null && isInstance(o, name, program);
          break;
        }
        case 101 /* AS_A */: {
          const o = stack[sp - 1] as Obj | null;
          const name = nameOf(fn.constants[code[ip]] as string);
          if (isRec(o)) {
            if (code[ip + 1]) fitRecord(o, name, program);
            if (code[ip + 1] === 2 && o.b.listed) throw new RunError(`The select has read a list of fields of the base table, so this record has no fields of ${name}. Leave out the list.`);
            else if (!isInstance(o, name.toLowerCase(), program)) unsupported(`as ${name} with a record of the table ${className(o, program)}`);
          } else if (o !== null && !isInstance(o, name.toLowerCase(), program)) {
            // The reference: without as, the program ends with an InvalidCastException of .NET.
            if (code[ip + 1]) throw new RunError(`This object is of the class ${className(o, program)}, so it does not fit a variable of the class ${name}.`, 'error', CLR_ERROR);
            stack[sp - 1] = null;
          }
          ip += 2;
          break;
        }
        case 102 /* MAKE_HANDLER */: {
          const kind = code[ip];
          const self = kind === 0 ? null : there(stack[--sp]);
          const target = kind === 2 ? program.classes[self!.cls as number].methods[fn.constants[code[ip + 1]] as string] : code[ip + 1];
          stack[sp++] = { cls: 'handler', f: [self, target] };
          ip += 2;
          break;
        }
        case 103 /* SUBSCRIBE */: {
          const handler = stack[--sp] as Obj;
          const list = (stack[sp - 1] as Obj | null)?.f ?? [];
          if (code[ip++]) {
            stack[sp - 1] = { cls: 'handlers', f: [...list, handler] };
          } else {
            const at = list.findLastIndex((h) => (h as Obj).f[0] === handler.f[0] && (h as Obj).f[1] === handler.f[1]);
            stack[sp - 1] = { cls: 'handlers', f: list.filter((_, i) => i !== at) };
          }
          break;
        }
        case 104 /* NEXT_HANDLER */: {
          const list = (stack[--sp] as Obj | null)?.f ?? [];
          const at = stack[base + code[ip]] as number;
          if (at >= list.length) {
            ip = code[ip + 2];
            break;
          }
          stack[base + code[ip]] = at + 1;
          const [self, target] = (list[at] as Obj).f;
          const count = code[ip + 1];
          const from = base + fn.params - count;
          if (self !== null) stack[sp++] = self;
          for (let i = 0; i < count; i++) stack[sp++] = stack[from + i];
          frame.ip = ip + 3;
          frame = open(program, frames, stack, sp, target as number, count + (self === null ? 0 : 1), 0);
          fn = program.functions[frame.fn];
          code = fn.code;
          base = frame.base;
          sp = base + fn.initial.length;
          ip = 0;
          break;
        }
        case 105 /* NOT_NULL */:
          there(stack[sp - 1]);
          break;

        case 106 /* NEW_RECORD */:
          stack[sp] = newRecord(program, code[ip++]);
          made = weigh(stack[sp++]);
          break;
        case 107 /* RECORD */:
          stack[sp - 1] ??= newRecord(program, code[ip]);
          ip++;
          break;
        case 108 /* LOAD_ID */: {
          sp--;
          const rec = stack[sp - 1] as Rec;
          const table = realTable(program, rec);
          const at = fieldNumber(table, stack[sp]);
          stack[sp - 1] = toAny(rec.f[at], fieldType(table, at));
          break;
        }
        case 109 /* STORE_ID */: {
          sp -= 3;
          const rec = stack[sp] as Rec;
          const table = realTable(program, rec);
          const at = fieldNumber(table, stack[sp + 1]);
          if (at < SYSTEM_FIELDS.length) unsupported(`a value for the field ${SYSTEM_FIELDS[at].name}, which the system fills`);
          rec.f[at] = fromAny(stack[sp + 2], fieldType(table, at), program);
          break;
        }
        case 110 /* SEARCH */:
        case 113 /* CHANGE */: {
          const { plan, change, buffers } = fn.searches[code[ip]];
          const count = code[ip + 1];
          ip += 2;
          sp -= count + buffers;
          let steps = state.work;
          if (!steps) {
            const records = stack.slice(sp, sp + buffers) as Rec[];
            const params = stack.slice(sp + buffers, sp + buffers + count);
            steps = change ? changeInParts(change, plan, params, records, context) : openCursor(plan, params, records, context);
          }
          const value = advance(state, steps, until);
          if (value === LATER) {
            sp += count + buffers;
            ip -= 3;
            budget -= left + 1;
            left = 0;
            break;
          }
          stack[sp] = value;
          made = change ? 1 : 100 + (value as Cursor).rows.length * 50;
          sp++;
          break;
        }
        case 111 /* FETCH */: {
          const cursor = stack[sp - 1] as Cursor;
          if (code[ip++] && cursor.at > 0 && cursor.buffers[0].b.cursor !== cursor) unsupported('another select into the variable of a while select, inside of its loop');
          stack[sp - 1] = fetch(cursor, context);
          break;
        }
        case 112 /* NEXT_RECORD */: {
          const { cursor } = (stack[--sp] as Rec).b;
          if (!cursor) throw new RunError('next needs a select with this variable before it.');
          fetch(cursor, context);
          break;
        }
        case 114 /* NEXT_CHANGE */: {
          const { f } = stack[base + code[ip]] as Obj;
          if (f.length) {
            stack[sp++] = f.shift()!;
            ip += 2;
          } else ip = code[ip + 1];
          break;
        }

        case 115 /* CLR */: {
          const passed = code[ip + 1];
          sp -= passed;
          const does = fn.constants[code[ip]] as string;
          ip += 2;
          stack[sp] = runClr(does, stack.slice(sp, sp + passed), context);
          made = weigh(stack[sp]);
          sp++;
          break;
        }

        case 117 /* HOLDS */: {
          mustHold(stack[sp - 1], fn.constants[code[ip++]] as string);
          break;
        }

        case 116 /* HALT */: {
          const offset = code[ip++];
          if (!state.debug || !pausesAt(state.debug, frame.fn, offset, frames.length)) break;
          frame.ip = ip;
          stack.length = sp;
          state.steps += budget - left;
          return (state.status = 'paused');
        }

        default:
          throw new Error(`Unknown instruction ${code[ip - 1]} in ${fn.name}`);
      }
      if (made !== 0) {
        memory.used += made;
        made = 0;
        let isOver = false;
        if (--patience <= 0) {
          patience = PATIENCE;
          isOver = performance.now() >= until;
        }
        if (memory.used > memory.next) {
          // The count looks at the stack up to its length.
          frame.ip = ip;
          stack.length = sp;
          isOver = !counted(program, state, until) || isOver;
        }
        if (isOver) {
          budget -= left;
          left = 0;
        }
      }
    }

    frame.ip = ip;
    // The next slice finds the top of the stack by its length.
    stack.length = sp;
    state.steps += budget;
    return 'running';
  } catch (e) {
    if (e instanceof Ask) {
      frame.ip = ip;
      stack.length = sp;
      state.steps += budget - left;
      state.question = { question: e.question, target: e.target };
      state.status = 'waiting';
      return 'waiting';
    }
    if (e instanceof Invoke) {
      e.values.forEach((v, i) => (stack[sp + i] = v));
      const target = program.functions[e.fn];
      sp += e.values.length;
      if (e.values.length >= target.required && e.values.length <= target.params) {
        const self = target.params - target.types.length;
        for (let i = self; i < e.values.length; i++) stack[sp - e.values.length + i] = fromAny(stack[sp - e.values.length + i], target.types[i - self], program);
        frame.ip = ip;
        frame = open(program, frames, stack, sp, e.fn, e.values.length, 0);
        frame.late = true;
        fn = target;
        code = fn.code;
        base = frame.base;
        sp = base + fn.initial.length;
        ip = 0;
        continue;
      }
      e = new RunError(`${target.name} does not take ${e.values.length} ${e.values.length === 1 ? 'value' : 'values'}.`);
    }
    const failure = e instanceof DecimalOverflow ? new RunError('This result is too large for a real.')
      : e instanceof RangeError ? new RunError(`This step is too large for the playground (${e.message}).`, 'limit') : e;
    if (!(failure instanceof RunError)) throw e;
    frame.ip = ip;
    const place = placeOf(program, frames);
    if (failure.kind !== 'error') {
      state.steps += budget - left;
      return fail(state, failure, place);
    }
    const thrown = failure instanceof Again ? failure.thrown : { x: failure.exception, message: failure.message, clr: failure.clr, ...place };
    if (failure.clr) rememberException(state, failure.clr);
    const height = raise(program, state, thrown);
    if (height === undefined) {
      state.steps += budget - left;
      const message = thrown.message || uncaught(program, thrown.x);
      return fail(state, new RunError(message), thrown);
    }
    if (height < 0) {
      state.steps += budget - left;
      const what = height === -2 ? ABORT_TEMPORARY : `a catch with a type for this error. Use a plain catch (${thrown.message})`;
      return fail(state, new RunError(what, 'unsupported'), thrown);
    }
    sp = height;
    frame = frames[frames.length - 1];
    fn = program.functions[frame.fn];
    code = fn.code;
    ip = frame.ip;
    base = frame.base;
  }
}

/** Lets a paused program go on. */
export function goOn(state: VmState, go: Go): void {
  Object.assign(state.debug!, { go, depth: state.frames.length });
  state.status = 'running';
}

/** Lets a waiting program go on. */
export function answer(state: VmState, given: Answer): void {
  const { question, target } = state.question!;
  state.stack.push(answerValue(question, target, given));
  state.question = undefined;
  state.status = 'running';
}

/** An exception that is on its way already. */
class Again extends RunError {
  readonly thrown: Thrown;

  constructor(thrown: Thrown) {
    super(thrown.message, 'error', thrown.x);
    this.thrown = thrown;
  }
}

const ABORT_TEMPORARY = 'the end of a transaction by ttsabort or an exception, after it changed a temporary table';

/** The name in a key such as class:Shop or record:CustTable. */
const nameOf = (key: string): string => key.slice(key.indexOf(':') + 1);

function fail(state: VmState, error: RunError, at: { file: string; offset: number }): 'failed' {
  state.status = 'failed';
  if (state.tts > 0) abortTransaction(state.data);
  closeLinks(state.data);
  state.failure = { message: error.message, kind: error.kind, file: at.file, offset: at.offset };
  return 'failed';
}

function uncaught(program: Program, exception: number): string {
  const name = program.enums.exception.elements.find((e) => e.value === exception)?.name;
  return `Exception::${name} is thrown, and no catch takes it.`;
}

const IN_TRANSACTION = [SYSTEM_ENUM.Exception.UpdateConflict, SYSTEM_ENUM.Exception.DuplicateKeyException];
/** The types of catch that do not get an UNNAMED_EXCEPTION. */
const NOT_FOR_IT = [SYSTEM_ENUM.Exception.Error, SYSTEM_ENUM.Exception.Internal, SYSTEM_ENUM.Exception.CLRError];

/**
 * Finds the catch or finally for an exception and moves the program there. Gives back the height
 * of the stack, nothing when no try is left, or -1 when no source says which catch takes it.
 * -2 stands for a transaction that the playground cannot take back.
 */
function raise(program: Program, state: VmState, thrown: Thrown): number | undefined {
  const { frames, handlers } = state;
  for (let handler = handlers.at(-1); handler; handler = handlers.at(-1)) {
    const frame = frames[handler.depth - 1];
    const info = program.functions[frame.fn].tries[handler.index];
    let target: number | undefined;
    if (!handler.caught) {
      for (const c of info.catches) {
        if (handler.tts > 0) {
          // Inside a transaction, only these two reach a catch, and only one that names them (conformance pH43 to pI58).
          if (c.exception === thrown.x && IN_TRANSACTION.includes(thrown.x)) target = c.target;
        } else if (c.clr !== undefined) {
          const takes = catches(c.clr, thrown);
          if (takes === undefined) return -1;
          if (takes) target = c.target;
        } else if (c.exception === undefined || c.exception === thrown.x) {
          target = c.target;
        } else if (thrown.x === UNKNOWN_EXCEPTION || (thrown.x === UNNAMED_EXCEPTION && !NOT_FOR_IT.includes(c.exception))) {
          return -1;
        }
        if (target !== undefined) break;
      }
    }
    if (target !== undefined) {
      handler.caught = thrown;
    } else {
      handlers.pop();
      if (info.finally === undefined) continue;
      target = info.finally;
      state.stack[frame.base + info.slot] = GOES_ON_THROWING;
      state.stack[frame.base + info.slot + 1] = thrown;
    }
    frames.length = handler.depth;
    frame.ip = target;
    if (handler.tts === 0 && state.tts > 0) {
      // The reference: an exception that leaves a transaction takes back everything it did.
      if (state.data.touched) return -2;
      abortTransaction(state.data);
    }
    state.tts = handler.tts;
    state.company = handler.company;
    return handler.height;
  }
  return undefined;
}

/** A method that no class of the project has. */
function systemMethod(program: Program, cls: number | string, name: string): Builtin {
  const system = typeof cls === 'number' ? program.classes[cls].system : cls;
  const index = systemMember(system, name);
  if (index !== undefined && BUILTINS[index].instance) return BUILTINS[index];
  const title = typeof cls === 'number' ? program.classes[cls].name : cls;
  if (system !== 'Object') unsupported(`the method ${title}.${name}`);
  throw new RunError(`The class ${title} has no method ${name}.`);
}

function wrongValues(name: string, count: number): never {
  throw new RunError(`The method ${name} does not take ${count} ${count === 1 ? 'value' : 'values'}.`);
}

function outside(array: Arr, position: number): never {
  throw new RunError(`The position ${position} is outside of the array${array.size ? `, which has ${array.size} elements` : ''}.`);
}

function loadIndex(array: Arr, position: number): Value {
  if (position === 0) unsupported('reading the element 0 of an array');
  if (position < 0 || (array.size && position > array.size)) outside(array, position);
  return array.a[position - 1] ?? array.zero;
}

function storeIndex(array: Arr, position: number, value: Value): void {
  if (position === 0) {
    // a[0] = 0 clears the array (conformance pF36).
    if (!same(value, array.zero)) unsupported('another value than the empty one for the element 0 of an array');
    array.a.length = 0;
    array.cleared = true;
    return;
  }
  if (position < 0 || (array.size && position > array.size)) outside(array, position);
  if (position > MAX_ELEMENTS) throw new RunError('This array is longer than the playground allows (1 million elements).', 'limit');
  // No holes: the array stays a simple list.
  while (array.a.length < position - 1) array.a.push(array.zero);
  array.a[position - 1] = value;
}

function same(a: Value, b: Value): boolean {
  if (typeof a === 'object' && a !== null && 'm' in a) return a.m === 0n;
  if (typeof a === 'object' && a !== null && 'items' in a) return a.items.length === 0;
  return a === b;
}
