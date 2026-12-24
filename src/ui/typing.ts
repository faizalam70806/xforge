// What an editor does while somebody types, without the page: indents, closing braces, snippets and undo.

import { colourLine, XPP_GRAMMAR } from './grammar.ts';

/** Puts a text in the place of another one. from and to are what is selected after it. */
export interface Edit {
  start: number;
  end: number;
  text: string;
  from: number;
  to: number;
}

const INDENT = '    ';

/** How many { are open at the end, without the ones in texts and comments. */
function openBraces(text: string): number {
  let state = 'root';
  let open = 0;
  for (const line of text.split('\n')) {
    const read = colourLine(XPP_GRAMMAR, line, state);
    state = read.state;
    for (const piece of read.pieces) if (!piece.kind) for (const c of piece.text) open += c === '{' ? 1 : c === '}' ? -1 : 0;
  }
  return open;
}

/** Somebody has just started a new line at this place. */
export function afterNewLine(text: string, at: number, isSql: boolean): Edit | undefined {
  const before = text.slice(text.lastIndexOf('\n', at - 2) + 1, at - 1);
  const indent = /^[ \t]*/.exec(before)![0];
  const put = (inside: string, behind = ''): Edit | undefined => (inside || behind ? { start: at, end: at, text: inside + behind, from: at + inside.length, to: at + inside.length } : undefined);
  if (isSql) return put(indent);
  if (/^\s*\/\/\//.test(before)) return put(`${indent}/// `);
  if (!/\{\s*(\/\/.*)?$/.test(before)) return put(indent);
  const rest = /^[^\n]*/.exec(text.slice(at))![0];
  if (rest.trimStart().startsWith('}')) return put(indent + INDENT, `\n${indent}`);
  // The brace that closes comes along when it is missing.
  return put(indent + INDENT, !rest.trim() && openBraces(text) > 0 ? `\n${indent}}` : '');
}

/** Somebody has just typed a } at the start of a line. It moves below the line with its {. */
export function afterBrace(text: string, at: number): Edit | undefined {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const blank = text.slice(start, at - 1);
  if (!blank || blank.trim()) return undefined;
  let depth = 0;
  for (let i = at - 2; i >= 0; i--) {
    if (text[i] === '}') depth++;
    if (text[i] !== '{' || depth-- > 0) continue;
    const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', i) + 1))![0];
    return indent === blank ? undefined : { start, end: at - 1, text: indent, from: start + indent.length + 1, to: start + indent.length + 1 };
  }
  return undefined;
}

/** Puts a snippet with ${1:name} and $0 into a text. The first place to fill in is selected. */
export function insertSnippet(text: string, start: number, end: number, snippet: string): Edit {
  const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', start - 1) + 1, start))![0];
  let out = '';
  let last = 0;
  const places = new Map<number, [number, number]>();
  for (const m of snippet.matchAll(/\$(?:\{(\d+):([^}]*)\}|(\d+))|\n/g)) {
    out += snippet.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[0] === '\n') {
      out += `\n${indent}`;
      continue;
    }
    const n = Number(m[1] ?? m[3]);
    if (!places.has(n)) places.set(n, [out.length, out.length + (m[2] ?? '').length]);
    out += m[2] ?? '';
  }
  out += snippet.slice(last);
  const [from, to] = places.get(1) ?? places.get(2) ?? places.get(0) ?? [out.length, out.length];
  return { start, end, text: out, from: start + from, to: start + to };
}

/** Where lines are after a change of the text. Lines inside of the change stay as near as they can. */
export function movedLines(before: string, after: string): (line: number) => number {
  const [old, now] = [before.split('\n'), after.split('\n')];
  const most = Math.min(old.length, now.length);
  let same = 0;
  while (same < most && old[same] === now[same]) same++;
  let below = 0;
  while (below < most - same && old[old.length - 1 - below] === now[now.length - 1 - below]) below++;
  return (line) => (line <= same ? line : line > old.length - below ? line + now.length - old.length : Math.max(1, Math.min(line, now.length - below)));
}

export interface Moment {
  text: string;
  from: number;
  to: number;
}

/** Undo and redo for one file. What somebody types without a break is one step. */
export class History {
  now: Moment;
  private past: Moment[] = [];
  private future: Moment[] = [];
  private last = -Infinity;

  constructor(text: string) {
    this.now = { text, from: 0, to: 0 };
  }

  /** isTyping: it belongs to the step before when that was a moment ago. */
  add(next: Moment, isTyping: boolean, time: number): void {
    if (next.text === this.now.text) {
      this.now = next;
      return;
    }
    if (!isTyping || time - this.last > 700) this.past.push(this.now);
    if (this.past.length > 300) this.past.shift();
    this.last = isTyping ? time : -Infinity;
    this.future = [];
    this.now = next;
  }

  /** The cursor has moved, so the next letter starts a new step. */
  moved(from: number, to: number): void {
    if (from !== this.now.from || to !== this.now.to) this.last = -Infinity;
    this.now = { ...this.now, from, to };
  }

  undo(): Moment | undefined {
    return this.step(this.past, this.future);
  }

  redo(): Moment | undefined {
    return this.step(this.future, this.past);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  private step(from: Moment[], to: Moment[]): Moment | undefined {
    const next = from.pop();
    if (!next) return undefined;
    to.push(this.now);
    this.last = -Infinity;
    return (this.now = next);
  }
}
