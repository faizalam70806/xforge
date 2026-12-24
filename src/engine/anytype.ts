// Operators between values whose types are known only when the program runs.

import type { BinaryOp } from './ast.ts';
import type { Program } from './bytecode.ts';
import { makeException } from './clr/values.ts';
import { decAdd, decCompare, decDiv, decMul, decSub, type Dec } from './decimal.ts';
import {
  aKind, anyToInt, anyToInt64, anyToReal, checkLength, CLR_ERROR, compareText, kindOf, RunError, sameContainer, unsupported, type Box,
  type Con, type Value,
} from './runtime.ts';

export function divisionByZero(): never {
  // Conformance pN51 to pN53.
  const error = new RunError('A number is divided by zero.', 'error', CLR_ERROR);
  error.clr = makeException('System.DivideByZeroException', 'Attempted to divide by zero.');
  throw error;
}

function order(op: BinaryOp, order: number): boolean {
  switch (op) {
    case '==':
      return order === 0;
    case '!=':
      return order !== 0;
    case '<':
      return order < 0;
    case '<=':
      return order <= 0;
    case '>':
      return order > 0;
    default:
      return order >= 0;
  }
}

const COMPARISONS = new Set<BinaryOp>(['==', '!=', '<', '<=', '>', '>=']);
const NUMBERS = new Set(['int', 'int64', 'real']);

export function anyBinary(op: BinaryOp, a: Value, b: Value, program: Program): Value {
  const x = kindOf(a);
  const y = kindOf(b);
  const refuse = (): never => unsupported(`${op} between anytypes that hold ${aKind(a)} and ${aKind(b)}`);

  if (NUMBERS.has(x) && NUMBERS.has(y)) {
    if (x === 'real' || y === 'real' || op === '/') {
      const [p, q] = [anyToReal(a, program), anyToReal(b, program)];
      return COMPARISONS.has(op) ? order(op, decCompare(p, q)) : real(op, p, q, refuse);
    }
    const long = x === 'int64' || y === 'int64';
    const [p, q] = [anyToInt64(a, program), anyToInt64(b, program)];
    if (COMPARISONS.has(op)) return order(op, p < q ? -1 : p > q ? 1 : 0);
    const whole = wholeNumber(op, p, q, refuse);
    // An int wraps inside of an anytype too (conformance pN45).
    return long ? BigInt.asIntN(64, whole) : Number(BigInt.asIntN(32, whole));
  }
  if (x === 'str' && y === 'str') {
    if (COMPARISONS.has(op)) return order(op, compareText(a as string, b as string));
    if (op === '+') {
      checkLength((a as string).length + (b as string).length);
      return (a as string) + (b as string);
    }
  }
  if (x === y && COMPARISONS.has(op)) {
    if (x === 'date' || x === 'utcdatetime') return order(op, ((a as Box).v as number) - ((b as Box).v as number));
    if (op === '==' || op === '!=') {
      if (x === 'boolean') return (a === b) === (op === '==');
      if (x === 'guid') return ((a as Box).v === (b as Box).v) === (op === '==');
      if (x === 'enum' && (a as Box).e === (b as Box).e) return ((a as Box).v === (b as Box).v) === (op === '==');
      if (x === 'container') return sameContainer(a as Con, b as Con, program) === (op === '==');
    }
  }
  // An enum value and its number (conformance pF45).
  if ((op === '==' || op === '!=') && ((x === 'enum' && y === 'int') || (x === 'int' && y === 'enum'))) {
    return (anyToInt(a, program) === anyToInt(b, program)) === (op === '==');
  }
  return refuse();
}

function real(op: BinaryOp, a: Dec, b: Dec, refuse: () => never): Dec {
  switch (op) {
    case '+':
      return decAdd(a, b);
    case '-':
      return decSub(a, b);
    case '*':
      return decMul(a, b);
    case '/':
      return b.m === 0n ? divisionByZero() : decDiv(a, b);
    default:
      return refuse();
  }
}

function wholeNumber(op: BinaryOp, a: bigint, b: bigint, refuse: () => never): bigint {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case 'div':
      return b === 0n ? divisionByZero() : a / b;
    case 'mod':
      return b === 0n ? divisionByZero() : a % b;
    default:
      return refuse();
  }
}
