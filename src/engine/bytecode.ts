// The instructions of the VM. An instruction is a number, followed by its operands.

import type { ChangePlan } from './data/change.ts';
import type { QueryPlan } from './data/query.ts';
import type { EnumInfo } from './enums.ts';
import type { FormCode } from './forms.ts';
import type { Value } from './runtime.ts';
import { isSystemFile } from './system/files.ts';
import type { TableCode } from './tables.ts';
import type { Type } from './types.ts';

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
  CALL_BUILTIN: 19, // function of the system, number of values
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
  BOOL_TO_INT: 62,
  TRUTH: 63, // containers, objects, guids and anytypes
  ENUM_TO_INT: 64, // name of the enum, a constant
  INT_TO_ENUM: 65, // name of the enum, a constant
  BOX: 66, // type, a constant
  FROM_ANY: 67, // type, a constant

  LOAD_OUTER: 68, // slot in the frame of the method around this function
  STORE_OUTER: 69, // slot
  LOAD_STATIC: 70, // index
  STORE_STATIC: 71, // index
  LOAD_FIELD: 72, // index
  STORE_FIELD: 73, // index
  LOAD_INDEX: 74,
  STORE_INDEX: 75,
  DUP: 76,
  DUP2: 77,
  NEW_ARRAY: 78, // size, start value of an element (a constant)
  NEW_OBJECT: 79, // class

  CONTAINER: 80, // number of elements
  ELEMENT: 81, // position in the container, from 1
  JOIN: 82,
  SAME_CONTAINER: 83,
  LIKE: 84,
  ANY_BINARY: 85, // operator, see ANY_OPERATORS

  CALL_LOCAL: 86, // function, number of values, 1 when the caller is a local function itself
  SEND: 87, // name of the method (a constant), number of values without the object
  SKIP_PASSED: 88, // slot, target: jumps when the caller gave this value
  IS_DEFAULT: 89, // slot

  TRY: 90, // index in the list of try statements
  END_TRY: 91,
  THROW: 92,
  RETHROW: 93,
  THROW_AGAIN: 94, // an exception that waited until finally was done
  RETRY: 95, // target
  TTS: 96, // 0 begin, 1 commit, 2 abort
  ENTER_COMPANY: 97, // slot that keeps the company before
  LEAVE_COMPANY: 98, // slot
  SEND_LATE: 99, // name of the method (a constant), number of values without the object. All values are anytypes.
  IS_A: 100, // class, a constant
  AS_A: 101, // class, a constant; 1 when another object is an error
  MAKE_HANDLER: 102, // 0 and the function of a static method, 1 and that of a method of the object on the stack, 2 and its name (a constant)
  SUBSCRIBE: 103, // 1 adds the handler, 0 removes it
  NEXT_HANDLER: 104, // slot of the counter, number of values, target when no handler is left
  NOT_NULL: 105,

  NEW_RECORD: 106, // table, its position in the class table
  RECORD: 107, // the same: an empty record in the place of null
  LOAD_ID: 108, // the field with the number on the stack
  STORE_ID: 109,
  SEARCH: 110, // index in the list of searches, number of parameters. Leaves a cursor.
  FETCH: 111, // 1 in a while select. Leaves true when there was one more record.
  NEXT_RECORD: 112,
  CHANGE: 113, // like SEARCH. Leaves the records whose method the program has to call.
  NEXT_CHANGE: 114, // slot of these records, target when none is left
  CLR: 115, // what to do with .NET values (see clr/run.ts), number of values
  HALT: 116, // offset of a statement in the source text. Only programs with the debugger have it.
  HOLDS: 117, // constant with a type. The anytype on the stack must hold a value of it.
} as const;

/** The operators of ANY_BINARY. The position is the number in the bytecode. */
export const ANY_OPERATORS = ['+', '-', '*', '/', 'div', 'mod', '&', '|', '^', '<<', '>>', '==', '!=', '<', '<=', '>', '>='];

/** What the VM needs to know about a try statement. */
export interface TryCode {
  catches: { /** Missing in a catch that takes everything. */ exception?: number; /** catch (e): the .NET type of the variable. */ clr?: string; target: number }[];
  /** Where the code of finally starts, for an exception that no catch takes. */
  finally?: number;
  /** This slot tells how finally goes on, and the next one holds the exception or the value to return. */
  slot: number;
}

/** The value of that slot when an exception goes on after finally. */
export const GOES_ON_THROWING = 1;

export type Op = (typeof Op)[keyof typeof Op];

export interface FunctionCode {
  /** Class::method, or an empty text for loose statements. */
  name: string;
  file: string;
  code: Int32Array;
  constants: Value[];
  /** Start values of all variables, parameters first. */
  initial: Value[];
  variables: Slot[];
  params: number;
  /** How many of them a call must give, because they have no default. */
  required: number;
  /** The types of the parameters without the object, and of the result. A call that is found at run time needs them. */
  types: string[];
  returns: string;
  tries: TryCode[];
  searches: SearchCode[];
  /** Pairs of (instruction, offset in the source text), in ascending order. */
  positions: Int32Array;
  /** A function inside of a method. */
  isLocal?: boolean;
  /** The offsets of its HALT instructions. */
  stops?: number[];
  /** The offsets of the statements breakpoint. */
  pauses?: number[];
}

/** A variable. Those without a name belong to the compiler. */
export interface Slot {
  name: string;
  type: Type;
  /** The part of the source text in which it exists. Missing for the whole method. */
  from?: number;
  to?: number;
}

/** What a select statement, or one that changes many records, needs. */
export interface SearchCode {
  plan: QueryPlan;
  change?: ChangePlan;
  /** The buffers lie on the stack below the parameters. */
  buffers: number;
}

/** An array or a record that must be made anew, because no two variables share it. */
export interface ArrayStart {
  index: number;
  size: number;
  zero: Value;
  /** The table of a record, by its position in the class table. */
  record?: number;
}

export interface ClassCode {
  name: string;
  /** Start values of the variables of an object. */
  fields: Value[];
  /** Their names, and the static variables of the class. The debugger shows them. */
  variables: { name: string; type: Type }[];
  shared: { name: string; type: Type; index: number }[];
  /** Each object gets its own arrays. */
  arrays: ArrayStart[];
  /** The function of each method. The names are in lower case. */
  methods: Record<string, number>;
  /** The same for static methods that everybody can call. */
  statics: Record<string, number>;
  /** The names of the class itself, its base classes and its interfaces, in lower case. */
  kinds: string[];
  /** The class of the system that it comes from. */
  system: string;
  /** Set for a table. */
  table?: TableCode;
  form?: FormCode;
  about: ClassInfo;
  /** Functions that run in the place of insert, update and others, because handlers wait for these events. */
  events?: Record<string, number>;
}

/** What a program can ask about a class while it runs. */
export interface ClassInfo {
  /** The function that makes an object without values, when the class allows that. */
  make?: number;
  isAbstract: boolean;
  /** Position of the base class in the class table. */
  base?: number;
  /** The parameters of the methods, by the name of the method in lower case. */
  parameters: Record<string, { name: string; /** Set for a class of the project. */ cls?: string }[]>;
  /** The methods with [DataMember], in the order of the dialog. */
  members: { method: string; type: string; label: string; help: string }[];
  isContract: boolean;
  /** The same methods for JSON: the name in [DataMember], the type as Types calls it, and for a List the type of its elements. cls is the class of a value or an element. */
  json: { method: string; name?: string; type: string; of?: string; cls?: string }[];
}

export interface Program {
  functions: FunctionCode[];
  classes: ClassCode[];
  /** By their name in lower case. */
  enums: Record<string, EnumInfo>;
  statics: Value[];
  staticArrays: ArrayStart[];
  /** Tables whose files have mistakes, in lower case. SQL does not know them. */
  broken: string[];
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

/** Where the program stands. Inside of a class of the system, this is the line of the project that called it. */
export function placeOf(program: Program, frames: { fn: number; ip: number }[]): { file: string; offset: number } {
  const frame = frames.findLast((f) => !isSystemFile(program.functions[f.fn].file)) ?? frames.at(-1)!;
  const fn = program.functions[frame.fn];
  return { file: fn.file, offset: sourceOffset(fn, frame.ip - 1) };
}
