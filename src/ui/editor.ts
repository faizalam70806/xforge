// What the page needs from an editor. Monaco does not support mobile browsers,
// so they have an editor of their own (touch-editor.ts).

import type { ItemKind } from '../store/workspace.ts';
import type { Suggestion } from '../engine/complete.ts';
import type { CallHint, Hint, Place } from '../engine/insight.ts';
import type { Diagnostic, Fix } from '../engine/source.ts';
import type { Theme } from './view-state.ts';

export interface EditorEvents {
  changed(id: string, text: string): void;
  cursor(line: number, col: number): void;
  suggest(id: string, offset: number): Promise<Suggestion[]>;
  hint(id: string, offset: number): Promise<Hint | undefined>;
  call(id: string, offset: number): Promise<CallHint | undefined>;
  /** The other places of the file with the same name. */
  same(id: string, offset: number): Promise<Place[]>;
  /** Changes the name everywhere. Gives back why that does not work. */
  rename(id: string, offset: number, to: string): Promise<string | undefined>;
  format(text: string): Promise<string | undefined>;
  textOf(id: string): string | undefined;
  goTo(id: string, line: number, col: number): void;
  /** Somebody clicks beside a line. */
  toggleBreak(id: string, line: number): void;
  /** An edit has moved the breakpoints. */
  breaksMoved(id: string, lines: number[]): void;
}

export interface ShowOptions {
  readOnly?: boolean;
  /** X++ when nobody says anything else. */
  language?: CodeLanguage;
}

export type CodeLanguage = 'xpp' | 'sql' | 'text';
export const languageOf = (kind: ItemKind): CodeLanguage => (kind === 'sql' || kind === 'text' ? kind : 'xpp');

export interface CodeEditor {
  readonly element: HTMLElement;
  /** Shows a file and keeps its undo history until close. */
  show(id: string, text: string, options?: ShowOptions): void;
  close(id: string): void;
  /** Takes over a text that changed somewhere else. */
  setText(id: string, text: string): void;
  setErrors(id: string, errors: Diagnostic[]): void;
  /** Changes the open file, so that Ctrl+Z brings back what it was. */
  apply?(edits: Fix['edits']): void;
  format?(): void;
  /** The lines with a breakpoint. */
  setBreaks?(id: string, lines: number[]): void;
  /** Marks the line at which the program stands. isTop: it is about to run this one. Others are waiting for a method. */
  setStop?(id: string, line: number | undefined, isTop?: boolean): void;
  /** Scrolls to a line, without the focus. */
  reveal?(line: number): void;
  goTo(line: number, col: number): void;
  focus(): void;
  setTheme(theme: Theme): void;
}

export function isMobileBrowser(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says that it is a Mac, but a Mac has no touch screen.
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export async function createEditor(events: EditorEvents): Promise<CodeEditor> {
  if (isMobileBrowser()) return new (await import('./touch-editor.ts')).TouchEditor(events);
  return new (await import('./monaco-editor.ts')).MonacoEditor(events);
}
