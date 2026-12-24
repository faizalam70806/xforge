// Splits a T-SQL script into words, numbers, texts and signs.

import { SqlError } from './values.ts';

export interface Token {
  k: 'word' | 'name' | 'variable' | 'number' | 'text' | 'sign' | 'end';
  /** A word in capital letters, or the text without its quotes. */
  t: string;
  /** As it stands in the code. */
  raw: string;
  at: number;
  /** N'text' */
  isWide?: boolean;
}

const SIGNS = ['<>', '!=', '<=', '>=', '!<', '!>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::'];

export function readSql(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const quoted = (close: string): string => {
    const start = i++;
    let value = '';
    for (;;) {
      const next = text.indexOf(close, i);
      if (next < 0) throw new SqlError(105, `Unclosed quotation mark after the character string '${text.slice(start + 1, start + 40).split('\n')[0]}'.`, start, 15);
      value += text.slice(i, next);
      i = next + 1;
      if (text[i] !== close) return value;
      value += close;
      i++;
    }
  };
  while (i < text.length) {
    const c = text[i];
    const at = i;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && text[i + 1] === '-') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let depth = 0;
      do {
        if (text.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (text.startsWith('*/', i)) {
          depth--;
          i += 2;
        } else i++;
      } while (depth && i < text.length);
      if (depth) throw new SqlError(113, "Missing end comment mark '*/'.", at, 15);
      continue;
    }
    const push = (k: Token['k'], t: string, isWide?: boolean): number => tokens.push({ k, t, raw: text.slice(at, i), at, isWide });
    if (c === "'" || ((c === 'N' || c === 'n') && text[i + 1] === "'")) {
      if (c !== "'") i++;
      const value = quoted("'");
      push('text', value, c !== "'");
      continue;
    }
    if (c === '[' || c === '"') {
      const value = quoted(c === '[' ? ']' : '"');
      push('name', value);
      continue;
    }
    const word = /^[\p{L}_#][\p{L}\p{N}_#@$]*/u.exec(text.slice(i, i + 200))?.[0];
    if (word) {
      i += word.length;
      push('word', word.toUpperCase());
      continue;
    }
    if (/^\$action\b/i.test(text.slice(i, i + 8))) {
      i += 7;
      push('name', '$action');
      continue;
    }
    const variable = /^@@?[\p{L}\p{N}_#@$]*/u.exec(text.slice(i, i + 200))?.[0];
    if (variable) {
      i += variable.length;
      push('variable', variable.toLowerCase());
      continue;
    }
    const number = /^(0x[0-9a-f]*|\$?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?)/i.exec(text.slice(i, i + 400))?.[0];
    if (number) {
      i += number.length;
      push('number', number);
      continue;
    }
    const sign = SIGNS.find((s) => text.startsWith(s, i)) ?? c;
    if (!sign[1] && !'+-*/%&|^~=<>(),.;:'.includes(sign)) throw new SqlError(102, `Incorrect syntax near '${sign}'.`, at, 15);
    i += sign.length;
    push('sign', sign === '!=' ? '<>' : sign === '!<' ? '>=' : sign === '!>' ? '<=' : sign);
  }
  tokens.push({ k: 'end', t: '', raw: '', at: text.length });
  return tokens;
}
