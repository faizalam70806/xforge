// The virtual machine. Its whole state is plain data and it runs in slices, so it can stop,
// wait for an answer or be looked at between any two instructions.

import { BUILTINS } from './builtins.ts';
import { sourceOffset, type FunctionCode, type Program } from './bytecode.ts';
import { decAdd, decCompare, decDiv, decFromInt, DecimalOverflow, decMul, decNeg, decSub, decTruncate, type Dec } from './decimal.ts';
import { checkLength, compareText, RunError, type Host, type RunErrorKind, type Value } from './runtime.ts';

export interface Frame {
  fn: number;
  ip: number;
  /** Where the variables of this call start on the stack. */
  base: number;
}

export interface Failure {
  message: string;
  kind: RunErrorKind;
  file: string;
  offset: number;
}

export interface VmState {
  status: 'running' | 'done' | 'failed';
  frames: Frame[];
  stack: Value[];
  /** Instructions so far. */
  steps: number;
  result: Value;
  failure?: Failure;
}

const MAX_CALLS = 5000;
const INT64_MIN = -(1n << 63n);

export function startState(program: Program, fn: number, args: Value[] = []): VmState {
  const { initial } = program.functions[fn];
  const stack = initial.slice();
  args.forEach((a, i) => (stack[i] = a));
  return { status: 'running', frames: [{ fn, ip: 0, base: 0 }], stack, steps: 0, result: null };
}

/** Runs up to the given number of instructions. The status tells whether there is more to do. */
export function runSlice(program: Program, state: VmState, host: Host, budget: number): VmState['status'] {
  if (state.status !== 'running') return state.status;
  const { frames, stack } = state;
  let frame = frames[frames.length - 1];
  let fn: FunctionCode = program.functions[frame.fn];
  let code = fn.code;
  let ip = frame.ip;
  let base = frame.base;
  let sp = stack.length;
  let left = budget;

  try {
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
          const target = code[ip++];
          const passed = code[ip++];
          if (frames.length >= MAX_CALLS) {
            throw new RunError(`More than ${MAX_CALLS} calls are open at once. Does a method call itself without an end?`, 'limit');
          }
          frame.ip = ip;
          fn = program.functions[target];
          code = fn.code;
          base = sp - passed;
          for (let i = passed; i < fn.initial.length; i++) stack[sp++] = fn.initial[i];
          ip = 0;
          frame = { fn: target, ip, base };
          frames.push(frame);
          break;
        }
        case 19 /* CALL_BUILTIN */: {
          const target = code[ip++];
          const passed = code[ip++];
          sp -= passed;
          stack[sp] = BUILTINS[target].run(stack.slice(sp, sp + passed), host);
          sp++;
          break;
        }
        case 20 /* RETURN */: {
          const result = stack[--sp];
          frames.pop();
          if (frames.length === 0) {
            state.status = 'done';
            state.result = result;
            stack.length = 0;
            state.steps += budget - left;
            return 'done';
          }
          sp = base;
          frame = frames[frames.length - 1];
          fn = program.functions[frame.fn];
          code = fn.code;
          ip = frame.ip;
          base = frame.base;
          stack[sp++] = result;
          break;
        }
        case 21 /* NOT */:
          stack[sp - 1] = !stack[sp - 1];
          break;

        case 22 /* DIV_INT */: {
          sp--;
          const [a, b] = [stack[sp - 1] as number, stack[sp] as number];
          if (b === 0) divisionByZero();
          if (b === -1 && a === -2147483648) throw new RunError('the smallest int divided by -1', 'unsupported');
          stack[sp - 1] = (a / b) | 0;
          break;
        }
        case 23 /* MOD_INT */: {
          sp--;
          const [a, b] = [stack[sp - 1] as number, stack[sp] as number];
          if (b === 0) divisionByZero();
          if (b === -1 && a === -2147483648) throw new RunError('the smallest int divided by -1', 'unsupported');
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
          if (b === -1n && a === INT64_MIN) throw new RunError('the smallest int64 divided by -1', 'unsupported');
          stack[sp - 1] = a / b;
          break;
        }
        case 35 /* MOD_LONG */: {
          sp--;
          const [a, b] = [stack[sp - 1] as bigint, stack[sp] as bigint];
          if (b === 0n) divisionByZero();
          if (b === -1n && a === INT64_MIN) throw new RunError('the smallest int64 divided by -1', 'unsupported');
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
          break;
        }
        case 51 /* COMPARE_TEXT */:
          sp--;
          stack[sp - 1] = compareText(stack[sp - 1] as string, stack[sp] as string);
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
          if (BigInt.asIntN(32, whole) !== whole) throw new RunError('a real that is too large for an int', 'unsupported');
          stack[sp - 1] = Number(whole);
          break;
        }
        case 58 /* REAL_TO_LONG */: {
          const whole = decTruncate(stack[sp - 1] as Dec);
          if (BigInt.asIntN(64, whole) !== whole) throw new RunError('a real that is too large for an int64', 'unsupported');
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

        default:
          throw new Error(`Unknown instruction ${code[ip - 1]} in ${fn.name}`);
      }
    }
  } catch (e) {
    const failure =
      e instanceof RunError ? e : e instanceof DecimalOverflow ? new RunError('This result is too large for a real.') : undefined;
    if (!failure) throw e;
    frame.ip = ip;
    state.steps += budget - left;
    state.status = 'failed';
    state.failure = { message: failure.message, kind: failure.kind, file: fn.file, offset: sourceOffset(fn, ip - 1) };
    return 'failed';
  }

  frame.ip = ip;
  // The next slice finds the top of the stack by its length.
  stack.length = sp;
  state.steps += budget;
  return 'running';
}

function divisionByZero(): never {
  throw new RunError('A number is divided by zero.');
}
