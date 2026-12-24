// The messages between the page and the engine worker.

import type { Suggestion } from '../engine/complete.ts';
import type { RunFailure, StoredData, TableView } from '../engine/engine.ts';
import type { Answer, Question } from '../engine/library/dialogs.ts';
import type { LogLevel, Place } from '../engine/runtime.ts';
import type { Diagnostic, SourceFile } from '../engine/source.ts';
import type { LogUpdate } from './log-buffer.ts';

export interface LogItem {
  level: LogLevel;
  text: string;
  at?: Place;
}

export type Outcome =
  /** "files" took part in the run. A test run with a failed test is not clean. */
  | { kind: 'done'; ms: number; files: string[]; isClean: boolean }
  | { kind: 'stopped'; ms: number }
  | { kind: 'failed'; ms: number; failure: RunFailure }
  /** The code has errors, so it did not start. */
  | { kind: 'errors'; diagnostics: Diagnostic[] }
  /** There is nothing to start. */
  | { kind: 'nothing'; reason: string };

export type Request =
  | { t: 'check'; id: number; files: SourceFile[] }
  | { t: 'suggest'; id: number; files: SourceFile[]; file: string; offset: number }
  | { t: 'view'; id: number; files: SourceFile[]; table: string; data: StoredData }
  | { t: 'run'; id: number; files: SourceFile[]; file: string; data: StoredData }
  /** What somebody has chosen in the window of a Dialog or Box. */
  | { t: 'answer'; id: number; answer: Answer }
  | { t: 'stop'; id: number };

export type Reply =
  | { t: 'checked'; id: number; diagnostics: Diagnostic[] }
  | { t: 'suggestions'; id: number; items: Suggestion[] }
  | { t: 'view'; id: number; view?: TableView }
  | { t: 'log'; id: number; update: LogUpdate }
  /** The program waits for an answer. */
  | { t: 'ask'; id: number; question: Question }
  /** With the tables that the program changed. */
  | { t: 'finished'; id: number; outcome: Outcome; changes?: StoredData };

/** The Data panel shows this many rows. */
export const MAX_ROWS = 500;
/** The Infolog keeps this many messages of one run. */
export const MAX_LOG = 10_000;
/** A longer message is cut on the screen. */
export const MAX_LOG_TEXT = 10_000;
