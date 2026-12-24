// What the page needs from an editor. Monaco does not support mobile browsers,
// so there is a plain text area for them.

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
}

export interface ShowOptions {
  readOnly?: boolean;
  /** T-SQL, not X++. */
  isSql?: boolean;
}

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
  if (isMobileBrowser()) return new (await import('./plain-editor.ts')).PlainEditor(events);
  return new (await import('./monaco-editor.ts')).MonacoEditor(events);
}
