// Turns X++ text into tokens. Keywords stay identifiers: X++ ignores their case and
// the parser decides by context what a word means.

import { decParse, DecimalOverflow, type Dec } from './decimal.ts';
import type { DiagnosticBag } from './source.ts';

export type TokenKind = 'id' | 'int' | 'int64' | 'real' | 'str' | 'date' | 'datetime' | 'op' | 'eof';

export interface Token {
  kind: TokenKind;
  /** The text as written. For a string, its value. */
  text: string;
  /** Lower case text of an identifier, or the operator. Empty for everything else. */
  word: string;
  value?: number | bigint | Dec;
  start: number;
  end: number;
}

const OPERATORS = [
  '<<=', '>>=',
  '::', '==', '!=', '<=', '>=', '<<', '>>', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '|=', '&=', '^=', '%=',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}',
];

const ESCAPES: Record<string, string> = { '\\': '\\', '"': '"', "'": "'", n: '\n', r: '\r', t: '\t' };

const INT_MAX = 0x7fffffffn;
const INT64_MAX = 0x7fffffffffffffffn;

export interface LexResult {
  tokens: Token[];
  /** False when the text holds something that makes the rest of the file unreadable, such as a macro. */
  usable: boolean;
}

export function tokenize(text: string, bag: DiagnosticBag): LexResult {
  const tokens: Token[] = [];
  let usable = true;
  let at = 0;

  const push = (kind: TokenKind, start: number, end: number, value?: Token['value']): void => {
    const raw = text.slice(start, end);
    tokens.push({
      kind,
      text: raw,
      word: kind === 'id' ? raw.toLowerCase() : kind === 'op' ? raw : '',
      value,
      start,
      end,
    });
  };

  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0];
  };

  const readString = (start: number, verbatim: boolean): void => {
    const quote = text[at++];
    let value = '';
    for (;;) {
      const c = text[at];
      if (c === undefined || (!verbatim && (c === '\n' || c === '\r'))) {
        const hint = c === undefined || verbatim ? '' : ' A text over several lines needs an @ in front.';
        bag.add('syntax', `This text has no closing ${quote}.${hint}`, start, at);
        break;
      }
      at++;
      if (c === quote) break;
      if (c === '\\' && !verbatim) {
        const escaped = text[at];
        if (escaped !== undefined && escaped in ESCAPES) {
          value += ESCAPES[escaped];
          at++;
        } else {
          bag.unsupported(`the escape \\${escaped ?? ''} in a text. Write \\\\ for a backslash`, at - 1, at + 1);
          at++;
        }
      } else {
        value += c;
      }
    }
    if (/^@([A-Za-z]+\d+|[A-Za-z_]\w*:\w+)$/.test(value)) {
      bag.unsupported('label files', start, at);
    }
    tokens.push({ kind: 'str', text: value, word: '', start, end: at });
  };

  while (at < text.length) {
    const start = at;
    const c = text[at];

    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\u00a0' || c === '\ufeff') {
      at++;
      continue;
    }
    if (c === '/' && text[at + 1] === '/') {
      while (at < text.length && text[at] !== '\n') at++;
      continue;
    }
    if (c === '/' && text[at + 1] === '*') {
      const end = text.indexOf('*/', at + 2);
      if (end < 0) {
        bag.add('syntax', 'This comment has no closing */.', start, start + 2);
        at = text.length;
      } else {
        at = end + 2;
      }
      continue;
    }
    if (c === '#') {
      const word = match(/#\w*/y) ?? '#';
      bag.unsupported(`macros (${word})`, start, start + word.length);
      usable = false;
      while (at < text.length && text[at] !== '\n') at++;
      continue;
    }
    if (c === '"' || c === "'") {
      readString(start, false);
      continue;
    }
    if (c === '@' && (text[at + 1] === '"' || text[at + 1] === "'")) {
      at++;
      readString(start, true);
      continue;
    }

    const word = match(/[A-Za-z_]\w*/y);
    if (word) {
      at += word.length;
      push('id', start, at);
      continue;
    }

    if (c >= '0' && c <= '9') {
      const special = match(/\d{1,4}-\d{1,2}-\d{1,2}T\d{1,2}:\d{1,2}:\d{1,2}/y);
      if (special) {
        at += special.length;
        push('datetime', start, at);
        continue;
      }
      const date = match(/\d{1,2}\\\d{1,2}\\\d{1,4}/y);
      if (date) {
        at += date.length;
        push('date', start, at);
        continue;
      }
      const hex = match(/0[xX][0-9a-fA-F]+/y);
      if (hex) {
        at += hex.length;
        const value = BigInt(hex);
        if (value > INT_MAX) {
          bag.unsupported('hexadecimal numbers above 0x7FFFFFFF', start, at);
        }
        push('int', start, at, Number(value & INT_MAX));
        continue;
      }
      const real = match(/\d+\.\d+([eE][+-]?\d+)?/y);
      if (real) {
        at += real.length;
        let value: Dec = { m: 0n, s: 0 };
        try {
          value = decParse(real);
        } catch (e) {
          if (!(e instanceof DecimalOverflow)) throw e;
          bag.add('syntax', 'This number is too large for a real.', start, at);
        }
        push('real', start, at, value);
        continue;
      }
      const digits = match(/\d+/y)!;
      at += digits.length;
      const value = BigInt(digits);
      const unsigned = /[uU](?!\w)/y;
      unsigned.lastIndex = at;
      if (unsigned.test(text)) at++;
      if (value > INT64_MAX) {
        bag.add('syntax', 'This number is too large for an int64.', start, at);
        push('int64', start, at, 0n);
      } else if (value <= INT_MAX) {
        push('int', start, at, Number(value));
      } else if (at > start + digits.length && value <= 0xffffffffn) {
        // 3000000000u is the negative int with the same bits (conformance pL35).
        push('int', start, at, Number(value) | 0);
      } else {
        push('int64', start, at, value);
      }
      continue;
    }

    const op = OPERATORS.find((o) => text.startsWith(o, at));
    if (op) {
      at += op.length;
      push('op', start, at);
      continue;
    }

    at++;
    bag.add('syntax', `The character ${c} has no meaning here.`, start, at);
  }

  tokens.push({ kind: 'eof', text: '', word: '', start: text.length, end: text.length });
  return { tokens, usable };
}
