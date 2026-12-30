// The messages between the page and the engine worker.

import type { Suggestion } from '../engine/complete.ts';
import type { Breakpoint, Go, Note, RunFailure, Shown, Stop, StoredData, TableView } from '../engine/engine.ts';
import type { Checks, Verdict } from '../engine/judge.ts';
import type { CallHint, Hint, Place as TextPlace } from '../engine/insight.ts';
import type { Answer, Question } from '../engine/library/dialogs.ts';
import type { Renamed } from '../engine/rename.ts';
import type { LogLevel, Place } from '../engine/runtime.ts';
import type { Diagnostic, Fix, SourceFile } from '../engine/source.ts';
import type { Grid } from '../engine/sql/session.ts';
import type { SqlStore } from '../engine/sql/tables.ts';
import type { LogUpdate } from './log-buffer.ts';

export interface LogItem {
  level: LogLevel;
  text: string;
  at?: Place;
  /** What setPrefix put in front, from the outside to the inside. */
  path?: string[];
  /** The rows that a SELECT of a script gave. */
  grid?: Grid;
}

export type Outcome =
  /** "files" took part in the run. A test run with a failed test is not clean, and a script not with an error. */
  | { kind: 'done'; ms: number; files: string[]; isClean: boolean; errors?: number; note?: Note }
  /** isLost: the program did not react, so the rows are those from before the run. */
  | { kind: 'stopped'; ms: number; isLost?: boolean }
  /** The worker died or no longer answers. */
  | { kind: 'lost'; ms: number; reason: string }
  /** left: the open calls and their variables at the moment of the error. */
  | { kind: 'failed'; ms: number; failure: RunFailure; left?: Stop; note?: Note }
  /** The code has errors, so it did not start. */
  | { kind: 'errors'; diagnostics: Diagnostic[] }
  /** There is nothing to start. The changes help with that. */
  | { kind: 'nothing'; reason: string; fixes?: Fix[] };

/** step: the program pauses at its first statement. */
export interface DebugStart {
  step: boolean;
  breaks: Breakpoint[];
}

export type Request =
  /** sql: the tables that scripts have made, without their rows. */
  | { t: 'check'; id: number; files: SourceFile[]; sql?: SqlStore }
  | { t: 'suggest'; id: number; files: SourceFile[]; file: string; offset: number; sql?: SqlStore }
  /** What stands at a position: its explanation, the parameters of the call around it, or the other places with the same name. */
  | { t: 'look'; id: number; files: SourceFile[]; file: string; offset: number; what: 'hint' | 'call' | 'same' }
  /** The changes for a new name. Without an offset: the uses of the class, table or enum of this file. */
  | { t: 'rename'; id: number; files: SourceFile[]; file: string; offset?: number; to: string }
  /** Which files a file needs. */
  | { t: 'needs'; id: number; files: SourceFile[]; file: string }
  | { t: 'format'; id: number; text: string }
  | { t: 'view'; id: number; files: SourceFile[]; table: string; data: StoredData }
  /** The lines of a file at which a program can pause. */
  | { t: 'lines'; id: number; files: SourceFile[]; file: string }
  | { t: 'run'; id: number; files: SourceFile[]; file: string; data: StoredData; debug?: DebugStart; memory: number }
  /** Lets a paused program go on. */
  | { t: 'go'; id: number; go: Go }
  | { t: 'breaks'; id: number; breaks: Breakpoint[] }
  /** What is inside of a value of a paused program, or of one that an error has ended. */
  | { t: 'inside'; id: number; ref: number }
  /** Checks the answer to an exercise, which is the first file. */
  | { t: 'judge'; id: number; files: SourceFile[]; checks: Checks; memory: number }
  /** What somebody has chosen in the window of a Dialog or Box. */
  | { t: 'answer'; id: number; answer: Answer }
  | { t: 'stop'; id: number };

export type Reply =
  | { t: 'checked'; id: number; diagnostics: Diagnostic[] }
  | { t: 'suggestions'; id: number; items: Suggestion[] }
  | { t: 'look'; id: number; hint?: Hint; call?: CallHint; same?: TextPlace[] }
  | { t: 'renamed'; id: number; result: Renamed }
  | { t: 'formatted'; id: number; text?: string }
  | { t: 'view'; id: number; view?: TableView }
  | { t: 'log'; id: number; update: LogUpdate }
  | { t: 'needs'; id: number; needs: string[] }
  | { t: 'judged'; id: number; verdict: Verdict }
  | { t: 'lines'; id: number; lines?: number[] }
  | { t: 'paused'; id: number; stop: Stop }
  | { t: 'inside'; id: number; ref: number; list: Shown[] }
  /** The program still runs. */
  | { t: 'alive'; id: number }
  /** Stop has arrived. What the program changed comes with the end. */
  | { t: 'stopping'; id: number }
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
/** So many characters may all messages of a run have together. */
export const MAX_LOG_SIZE = 10_000_000;
