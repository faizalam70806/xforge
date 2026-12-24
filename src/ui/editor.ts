// What the page needs from an editor. Monaco does not support mobile browsers,
// so there is a plain text area for them.

import type { Suggestion } from '../engine/complete.ts';
import type { Diagnostic } from '../engine/source.ts';

export interface EditorEvents {
  changed(id: string, text: string): void;
  cursor(line: number, col: number): void;
  suggest(id: string, offset: number): Promise<Suggestion[]>;
}

export interface CodeEditor {
  readonly element: HTMLElement;
  /** Shows a file and keeps its undo history until close. */
  show(id: string, text: string, readOnly?: boolean): void;
  close(id: string): void;
  /** Takes over a text that changed somewhere else. */
  setText(id: string, text: string): void;
  setErrors(id: string, errors: Diagnostic[]): void;
  goTo(line: number, col: number): void;
  focus(): void;
  setDark(dark: boolean): void;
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
