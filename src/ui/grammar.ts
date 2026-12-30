// How X++ and SQL are taken apart for the colours: the rules for Monaco, and a small reader of the same rules for phones.

import { SQL_KEYWORDS, SQL_TYPES } from '../engine/sql/words.ts';
import { ALL_KEYWORDS, PRIMITIVE_TYPES } from '../engine/words.ts';

type Action = string | { cases: Record<string, string> };
/** What fits, its kind, and where to go on: @name or @pop. */
export type Rule = [RegExp, Action] | [RegExp, Action, string];

export interface Grammar {
  ignoreCase: true;
  tokenizer: Record<string, Rule[]>;
  [list: string]: unknown;
}

export const XPP_GRAMMAR: Grammar = {
  ignoreCase: true,
  keywords: ALL_KEYWORDS.filter((w) => !PRIMITIVE_TYPES.includes(w) || w === 'void'),
  types: PRIMITIVE_TYPES.filter((t) => t !== 'void'),
  // Many programs have a variable with such a name.
  aggregates: ['count', 'sum', 'avg', 'minof', 'maxof'],
  tokenizer: {
    root: [
      [/\/\/.*$/, 'comment'],
      [/\/\*/, 'comment', '@comment'],
      [/#\w+/, 'macro'],
      [/@"[^"]*"|@'[^']*'/, 'string'],
      [/"([^"\\]|\\.)*"/, 'string'],
      [/'([^'\\]|\\.)*'/, 'string'],
      [/["'].*$/, 'string.open'],
      // @class is a name.
      [/@[a-z_]\w*/, 'identifier'],
      [/[a-z_]\w*(?=\s*::)/, { cases: { '@types': 'type', '@default': 'type.class' } }],
      [/[a-z_]\w*(?=\s*\()/, { cases: { '@keywords': 'keyword', '@types': 'type', '@default': 'function' } }],
      [/[a-z_]\w*/, { cases: { '@aggregates': 'identifier', '@keywords': 'keyword', '@types': 'type', '@default': 'identifier' } }],
      [/\d{4}-\d\d?-\d\d?T[\d:]+|\d\d?\\\d\d?\\\d{4}/, 'number'],
      [/0x[\da-f]+|\d+(\.\d+(e[+-]?\d+)?)?u?/, 'number'],
    ],
    comment: [
      [/[^*]+/, 'comment'],
      [/\*\//, 'comment', '@pop'],
      [/\*/, 'comment'],
    ],
  },
};

export const SQL_GRAMMAR: Grammar = {
  ignoreCase: true,
  keywords: [...SQL_KEYWORDS, 'GO', 'PROC', 'TRAN', 'NOCOUNT', 'OFF', 'OPTION', 'MAXRECURSION', 'APPLY', 'EXECUTE', 'RAISERROR'],
  types: SQL_TYPES,
  tokenizer: {
    root: [
      [/--.*$/, 'comment'],
      [/\/\*/, 'comment', '@comment'],
      [/N?'/, 'string', '@string'],
      [/\[[^\]]*\]|"[^"]*"/, 'identifier'],
      [/@@\w+/, 'function'],
      [/[@#]+\w+/, 'macro'],
      [/[a-z_]\w*(?=\s*\()/, { cases: { '@types': 'type', 'left|right|convert|coalesce|nullif': 'function', '@keywords': 'keyword', '@default': 'function' } }],
      [/[a-z_]\w*/, { cases: { '@keywords': 'keyword', '@types': 'type', '@default': 'identifier' } }],
      [/\d+(\.\d+)?(e[+-]?\d+)?/, 'number'],
    ],
    comment: [
      [/[^*]+/, 'comment'],
      [/\*\//, 'comment', '@pop'],
      [/\*/, 'comment'],
    ],
    // A text can go over several lines. Two quotes in a row are one.
    string: [
      [/[^']+/, 'string'],
      [/''/, 'string'],
      [/'/, 'string', '@pop'],
    ],
  },
};

export interface Piece {
  text: string;
  /** Such as keyword, string or comment. Empty for everything without a colour. */
  kind: string;
}

export interface ColouredLine {
  pieces: Piece[];
  /** What the next line starts in, such as a comment that goes on. */
  state: string;
}

type Reader = Record<string, { regex: RegExp; kindOf(word: string): string; next?: string }[]>;
const readers = new Map<Grammar, Reader>();

/** The rules as Monaco understands them, as far as the two grammars use them. */
function readerOf(grammar: Grammar): Reader {
  let reader = readers.get(grammar);
  if (reader) return reader;
  const kindOf = (action: Action): ((word: string) => string) => {
    if (typeof action === 'string') return () => action;
    const cases = Object.entries(action.cases).map(([guard, kind]): [(word: string) => boolean, string] => {
      if (guard === '@default') return [() => true, kind];
      const words = new Set(guard.startsWith('@') ? (grammar[guard.slice(1)] as string[]).map((w) => w.toLowerCase()) : guard.split('|'));
      return [(word) => words.has(word.toLowerCase()), kind];
    });
    return (word) => cases.find(([fits]) => fits(word))?.[1] ?? '';
  };
  reader = Object.fromEntries(
    Object.entries(grammar.tokenizer).map(([state, rules]) => [state, rules.map(([regex, action, next]) => ({ regex: new RegExp(regex.source, 'iy'), kindOf: kindOf(action), next }))]),
  );
  readers.set(grammar, reader);
  return reader;
}

export function colourLine(grammar: Grammar, line: string, state = 'root'): ColouredLine {
  const reader = readerOf(grammar);
  const pieces: Piece[] = [];
  const add = (text: string, kind: string): void => {
    const last = pieces.at(-1);
    if (last?.kind === kind) last.text += text;
    else pieces.push({ text, kind });
  };
  for (let at = 0; at < line.length; ) {
    let found = '';
    for (const { regex, kindOf, next } of reader[state]) {
      regex.lastIndex = at;
      found = regex.exec(line)?.[0] ?? '';
      if (!found) continue;
      const [kind] = kindOf(found).split('.');
      add(found, kind === 'identifier' ? '' : kind);
      if (next) state = next === '@pop' ? 'root' : next.slice(1);
      break;
    }
    if (!found) add(line[at], '');
    at += found.length || 1;
  }
  return { pieces, state };
}
