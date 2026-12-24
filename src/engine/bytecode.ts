// The instructions of the VM. An instruction is a number, followed by its operands.

import type { Value } from './runtime.ts';

export const Op = {
  // The first ones run most often.
  LOAD: 0, // slot
  STORE: 1, // slot
  CONST: 2, // index of the constant
  INT: 3, // the number itself
  JUMP: 4, // target
  JUMP_FALSE: 5, // target
  JUMP_TRUE: 6, // target
  LT: 7,
  LE: 8,
  GT: 9,
  GE: 10,
  EQ: 11,
  NE: 12,
  ADD_INT: 13,
  SUB_INT: 14,
  MUL_INT: 15,
  STEP_INT: 16, // slot, by
  POP: 17,
  CALL: 18, // function, number of values
  CALL_BUILTIN: 19, // function, number of values
  RETURN: 20,
  NOT: 21,

  DIV_INT: 22,
  MOD_INT: 23,
  NEG_INT: 24,
  BITNOT_INT: 25,
  AND_INT: 26,
  OR_INT: 27,
  XOR_INT: 28,
  SHL_INT: 29,
  SHR_INT: 30,

  ADD_LONG: 31,
  SUB_LONG: 32,
  MUL_LONG: 33,
  DIV_LONG: 34,
  MOD_LONG: 35,
  NEG_LONG: 36,
  BITNOT_LONG: 37,
  AND_LONG: 38,
  OR_LONG: 39,
  XOR_LONG: 40,
  SHL_LONG: 41,
  SHR_LONG: 42,
  STEP_LONG: 43, // slot, by

  ADD_REAL: 44,
  SUB_REAL: 45,
  MUL_REAL: 46,
  DIV_REAL: 47,
  NEG_REAL: 48,
  /** Leaves -1, 0 or 1, which the next instruction compares with 0. */
  COMPARE_REAL: 49,

  CONCAT: 50,
  COMPARE_TEXT: 51,
  FIT_TEXT: 52, // longest length

  INT_TO_LONG: 53,
  INT_TO_REAL: 54,
  LONG_TO_INT: 55,
  LONG_TO_REAL: 56,
  REAL_TO_INT: 57,
  REAL_TO_LONG: 58,
  NUMBER_TO_BOOL: 59,
  REAL_TO_BOOL: 60,
  TEXT_TO_BOOL: 61,
} as const;

export type Op = (typeof Op)[keyof typeof Op];

export interface FunctionCode {
  /** Class::method, or an empty text for loose statements. */
  name: string;
  file: string;
  code: Int32Array;
  constants: Value[];
  /** Start values of all variables, parameters first. */
  initial: Value[];
  variables: string[];
  params: number;
  /** Pairs of (instruction, offset in the source text), in ascending order. */
  positions: Int32Array;
}

export interface Program {
  functions: FunctionCode[];
}

/** The source offset that belongs to an instruction. */
export function sourceOffset(fn: FunctionCode, ip: number): number {
  let low = 0;
  let high = fn.positions.length / 2 - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (fn.positions[middle * 2] <= ip) low = middle;
    else high = middle - 1;
  }
  return fn.positions[low * 2 + 1] ?? 0;
}
