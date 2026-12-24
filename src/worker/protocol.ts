// The messages between the page and the engine worker.

import type { Suggestion } from '../engine/complete.ts';
import type { RunFailure } from '../engine/engine.ts';
import type { LogLevel } from '../engine/runtime.ts';
import type { Diagnostic, SourceFile } from '../engine/source.ts';
import type { LogUpdate } from './log-buffer.ts';

export interface LogItem {
  level: LogLevel;
  text: string;
}

export type Outcome =
  | { kind: 'done'; ms: number }
  | { kind: 'stopped'; ms: number }
  | { kind: 'failed'; ms: number; failure: RunFailure }
  /** The code has errors, so it did not start. */
  | { kind: 'errors'; diagnostics: Diagnostic[] }
  /** There is nothing to start. */
  | { kind: 'nothing'; reason: string };

export type Request =
  | { t: 'check'; id: number; files: SourceFile[] }
  | { t: 'suggest'; id: number; files: SourceFile[]; file: string; offset: number }
  | { t: 'run'; id: number; files: SourceFile[]; file: string }
  | { t: 'stop'; id: number };

export type Reply =
  | { t: 'checked'; id: number; diagnostics: Diagnostic[] }
  | { t: 'suggestions'; id: number; items: Suggestion[] }
  | { t: 'log'; id: number; update: LogUpdate }
  | { t: 'finished'; id: number; outcome: Outcome };

/** The Infolog keeps this many messages of one run. */
export const MAX_LOG = 10_000;
/** A longer message is cut on the screen. */
export const MAX_LOG_TEXT = 10_000;
