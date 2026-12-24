// Puts the lines of a file in order: each block four spaces further in, and no spaces at the end of a line.
// Only the space around the lines changes, never a word, so the program stays the same.

import { tokenize, type Token } from './lexer.ts';
import { DiagnosticBag, lineStarts, positionAt } from './source.ts';

const STEP = 4;
const CONTINUES = new Set(['+', '-', '*', '/', '&&', '||', '==', '!=', '<', '>', '<=', '>=', '=', ',', '?', ':', '.', '(', '[']);

/** Gives back nothing when brackets do not fit together. Then nobody can say how far in a line belongs. */
export function format(text: string): string | undefined {
  const bag = new DiagnosticBag({ id: '', name: '', text });
  // The text of a macro has the position of the place that uses it. One word per position is enough.
  const tokens = tokenize(text, bag).tokens.filter((t, i, all) => t.kind !== 'eof' && t.start !== all[i - 1]?.start);
  if (bag.items.some((d) => d.code === 'syntax')) return undefined;
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const first = new Map<number, number>();
  /** Lines that lie inside of a text over several lines or a comment stay as they are. */
  const inside = new Set<number>();
  tokens.forEach((t, i) => {
    const [from, to] = [positionAt(starts, t.start).line - 1, positionAt(starts, t.end).line - 1];
    if (!first.has(from)) first.set(from, i);
    for (let line = from + 1; line <= to; line++) inside.add(line);
  });
  comments(text, tokens).forEach(([start, end]) => {
    const [from, to] = [positionAt(starts, start).line - 1, positionAt(starts, end).line - 1];
    for (let line = from + 1; line <= to; line++) inside.add(line);
  });

  const levels: { indent: number; isSwitch: boolean; inCase: boolean }[] = [];
  const open: string[] = [];
  let at = 0;
  let pending = '';
  const out: string[] = [];
  const indentNow = (): number => levels.reduce((sum, l) => sum + STEP + (l.isSwitch && l.inCase ? STEP : 0), 0);

  for (let line = 0; line < lines.length; line++) {
    const from = first.get(line);
    const raw = inside.has(line) ? lines[line] : lines[line].trim();
    if (from === undefined) {
      out.push(inside.has(line) ? raw : raw && ' '.repeat(indentNow()) + raw);
      continue;
    }
    const head = tokens[from];
    // What a line starts with decides about its own place.
    let indent = indentNow();
    const top = levels.at(-1);
    if (head.word === '}' && top) indent -= STEP + (top.isSwitch && top.inCase ? STEP : 0);
    else if (top?.isSwitch && (head.word === 'case' || (head.word === 'default' && tokens[from + 1]?.word === ':'))) {
      if (top.inCase) indent -= STEP;
    } else if (head.word !== '{' && isContinued(tokens, from, open)) {
      // Somebody has laid out the rest of a long statement. Keep it, but never left of the statement.
      indent = Math.max(indent + STEP, lines[line].length - lines[line].trimStart().length);
    } else if (from > 0 && head.word !== '{' && isBody(tokens, from)) indent += STEP;
    out.push(inside.has(line) ? raw : ' '.repeat(Math.max(0, indent)) + raw);

    for (; at < tokens.length && (at === from || positionAt(starts, tokens[at].start).line - 1 <= line); at++) {
      const { word } = tokens[at];
      if (word === 'switch') pending = 'switch';
      else if (word === '{') {
        levels.push({ indent: 0, isSwitch: pending === 'switch', inCase: false });
        pending = '';
        open.push(word);
      } else if (word === '}') {
        if (open.pop() !== '{') return undefined;
        levels.pop();
      } else if (word === '(' || word === '[') open.push(word);
      else if (word === ')' || word === ']') {
        if (open.pop() !== (word === ')' ? '(' : '[')) return undefined;
      } else if ((word === 'case' || (word === 'default' && tokens[at + 1]?.word === ':')) && levels.at(-1)?.isSwitch) levels.at(-1)!.inCase = true;
    }
  }
  if (open.length) return undefined;
  return out.map((line, i) => (inside.has(i + 1) ? line : line.trimEnd())).join('\n');
}

/** Does this line go on with the statement of the line before? */
function isContinued(tokens: Token[], at: number, open: string[]): boolean {
  const before = tokens[at - 1];
  if (!before) return false;
  if (open.at(-1) === '(' || open.at(-1) === '[') return true;
  if ([';', '{', '}', ')', ']'].includes(before.word) && !['where', 'join', 'order', 'group', 'setting', 'exists', 'notexists', 'outer', 'index', '&&', '||', '+'].includes(tokens[at].word)) return false;
  if ([';', '{', '}'].includes(before.word)) return false;
  if (before.word === ':' || before.word === 'else' || before.word === 'do' || before.word === 'try' || before.word === 'finally') return false;
  return CONTINUES.has(before.word) || !/^(class|interface)$/.test(before.word);
}

/** A single statement behind if (...), else or a loop, without { }. */
function isBody(tokens: Token[], at: number): boolean {
  const before = tokens[at - 1];
  if (before.word === 'else') return tokens[at].word !== 'if';
  if (before.word !== ')') return false;
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (tokens[i].word === ')') depth++;
    else if (tokens[i].word === '(' && --depth === 0) return ['if', 'while', 'for'].includes(tokens[i - 1]?.word) && !(tokens[i - 1].word === 'while' && tokens[i - 2]?.word === '}');
  }
  return false;
}

/** The comments over several lines: everything between two words that starts with a slash and a star. */
function comments(text: string, tokens: Token[]): [number, number][] {
  const found: [number, number][] = [];
  let from = 0;
  for (const next of [...tokens, { start: text.length, end: text.length }]) {
    for (const m of text.slice(from, next.start).matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)) if (m[0].startsWith('/*')) found.push([from + m.index, from + m.index + m[0].length]);
    from = next.end;
  }
  return found;
}
