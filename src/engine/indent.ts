// Moves code to the left or to the right.

import { tokenize, type Token } from './lexer.ts';
import { DiagnosticBag } from './source.ts';

export const tokensOf = (text: string): Token[] => tokenize(text, new DiagnosticBag({ id: '', name: '', text })).tokens.filter((t) => t.kind !== 'eof');

/** Moves a method so that it starts four blanks from the left. The lines of a long text stay as they are. */
export function indented(method: string, by = 4): string {
  const lines = method.split('\n');
  const has = lines[0].length - lines[0].trimStart().length;
  if (has === by || lines[0].startsWith('\t')) return method;
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  const texts = tokensOf(method).filter((t) => t.kind === 'str' && method.slice(t.start, t.end).includes('\n'));
  return lines
    .map((line, i) => {
      if (!line.trim() || texts.some((t) => t.start < starts[i] && starts[i] < t.end)) return line;
      return by > has ? ' '.repeat(by - has) + line : line.slice(Math.min(has - by, line.length - line.trimStart().length));
    })
    .join('\n');
}
