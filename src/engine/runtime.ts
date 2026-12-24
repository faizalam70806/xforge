// Runtime values, their text form, and the errors a running program can end with.

import { decToFixed, type Dec } from './decimal.ts';

/**
 * int is a number, int64 a bigint, real a Dec, and null stands for an object that is not set.
 * Everything is plain data: the state of a program can be copied, stored and inspected.
 */
export type Value = number | bigint | string | boolean | Dec | null;

export type RunErrorKind =
  /** An error of the program, such as a division by zero. */
  | 'error'
  /** A limit of the playground, such as too many nested calls. */
  | 'limit'
  /** The playground does not know the right result. */
  | 'unsupported';

export class RunError extends Error {
  readonly kind: RunErrorKind;

  constructor(message: string, kind: RunErrorKind = 'error') {
    super(kind === 'unsupported' ? `Not supported yet: ${message}` : message);
    this.kind = kind;
  }
}

export type LogLevel = 'info' | 'warning' | 'error';

/** What a program can reach outside of itself. */
export interface Host {
  log(level: LogLevel, text: string): void;
}

/** The longest text a program can build. It keeps a runaway loop from filling the memory. */
export const MAX_TEXT = 16_000_000;

export function checkLength(length: number): void {
  if (length > MAX_TEXT) throw new RunError('This text is longer than the playground allows (16 million characters).', 'limit');
}

/** The form strFmt gives a value: a real gets two decimal places and commas (conformance pA03 and pG66). */
export function formatValue(value: Value): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
      return value.toString();
    case 'boolean':
      return value ? 'true' : 'false';
    default:
      if (value === null) return '';
      return decToFixed(value, 2, ',');
  }
}

/** X++ compares text without case. */
export function compareText(a: string, b: string): number {
  if (a === b) return 0;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y ? 0 : x < y ? -1 : 1;
}
