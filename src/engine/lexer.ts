// Turns X++ text into tokens. Keywords stay identifiers: X++ ignores their case and
// the parser decides by context what a word means.
//
// Macros are text: the text a macro stands for goes through the lexer again, and its tokens
// get the position of the macro in the file.

import { dayNumber, DAY_SECONDS } from './dates.ts';
import { decParse, DecimalOverflow, type Dec } from './decimal.ts';
import type { DiagnosticBag, DiagnosticCode } from './source.ts';

export type TokenKind =
  | 'id' | 'int' | 'int64' | 'real' | 'str' | 'date' | 'datetime' | 'op' | 'eof'
  /** Something that already has a message. The parser leaves the statement without another one. */
  | 'broken';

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
/** Macros that use macros. A macro that uses itself ends here. */
const MAX_MACRO_DEPTH = 40;

/** The macro libraries of the system, as far as conformance pG43 and pH27 show them. */
const LIBRARIES: Record<string, Record<string, string>> = {
  aot: { TablesPath: "'\\\\Data Dictionary\\\\Tables'" },
  // How often a program tries a transaction again after a conflict. No source here confirms the number.
  file: { io_read: "'r'", io_write: "'w'", io_append: "'a'" },
  occretrycount: { RetryNum: '5' },
};
/** Macros can multiply themselves. No honest file gets near this. */
const MAX_TOKENS = 500_000;

interface Macro {
  name: string;
  body: string;
}

interface Site {
  start: number;
  end: number;
}

export interface LexResult {
  tokens: Token[];
  /** The macros of the file, for the suggestions. */
  macros: string[];
}

export function tokenize(text: string, bag: DiagnosticBag): LexResult {
  const lexer = new Lexer(bag);
  lexer.run(text);
  lexer.tokens.push({ kind: 'eof', text: '', word: '', start: text.length, end: text.length });
  return { tokens: lexer.tokens, macros: [...lexer.seen] };
}

class Lexer {
  readonly tokens: Token[] = [];
  readonly seen = new Set<string>();
  private readonly bag: DiagnosticBag;
  private macros = new Map<string, Macro>();
  /** The macros of the class declaration. Each method starts with these (reference, macro scope). */
  private ofClass: Map<string, Macro> | undefined;
  private braces = 0;
  private inClass = false;
  private depth = 0;

  constructor(bag: DiagnosticBag) {
    this.bag = bag;
  }

  /** Reads a text. With a site it is the text of a macro that is used there. */
  run(text: string, site?: Site): void {
    let at = 0;
    const openIfs: Site[] = [];

    const report = (code: DiagnosticCode, message: string, start: number, end: number): void =>
      this.bag.add(code, message, site?.start ?? start, site?.end ?? end);
    const notYet = (feature: string, start: number, end: number): void =>
      this.bag.unsupported(feature, site?.start ?? start, site?.end ?? end);

    const push = (kind: TokenKind, start: number, value?: Token['value'], content?: string): void => {
      const raw = content ?? text.slice(start, at);
      // int @class = 2: with an @ in front, a word of the language is a name. The @ is no part of it (reference, X++ syntax).
      const word = kind === 'id' ? raw.toLowerCase() : kind === 'op' ? raw : '';
      this.tokens.push({ kind, text: kind === 'id' && raw[0] === '@' ? raw.slice(1) : raw, word, value, start: site?.start ?? start, end: site?.end ?? at });
      if (kind === 'op') this.brace(word);
      else if (this.braces === 0 && (word === 'class' || word === 'interface')) this.inClass = true;
    };

    const match = (pattern: RegExp): RegExpExecArray | null => {
      pattern.lastIndex = at;
      return pattern.exec(text);
    };

    while (at < text.length) {
      if (this.tokens.length > MAX_TOKENS) {
        report('syntax', 'The macros of this file produce too much code.', at, at + 1);
        return;
      }
      const start = at;
      const c = text[at];

      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\u00a0' || c === '\ufeff') {
        at++;
        continue;
      }
      if (c === '/' && (text[at + 1] === '/' || text[at + 1] === '*')) {
        at = skipComment(text, at);
        if (text[start + 1] === '*' && at < 0) {
          report('syntax', 'This comment has no closing */.', start, start + 2);
          at = text.length;
        }
        continue;
      }
      if (c === '#') {
        at = this.macro(text, at, openIfs, site, report, notYet);
        continue;
      }
      if (c === '"' || c === "'" || (c === '@' && (text[at + 1] === '"' || text[at + 1] === "'"))) {
        const verbatim = c === '@';
        if (verbatim) at++;
        const quote = text[at++];
        let value = '';
        for (;;) {
          const x = text[at];
          if (x === undefined || (!verbatim && (x === '\n' || x === '\r'))) {
            const hint = x === undefined || verbatim ? '' : ' A text over several lines needs an @ in front.';
            report('syntax', `This text has no closing ${quote}.${hint}`, start, at);
            break;
          }
          at++;
          if (x === quote) break;
          if (x === '\\' && !verbatim) {
            const escaped = text[at];
            if (escaped !== undefined && escaped in ESCAPES) value += ESCAPES[escaped];
            else notYet(`the escape \\${escaped ?? ''} in a text. Write \\\\ for a backslash`, at - 1, at + 1);
            at++;
          } else {
            value += x;
          }
        }
        push('str', start, undefined, value);
        continue;
      }

      const word = match(/@?[A-Za-z_]\w*/y);
      if (word) {
        at += word[0].length;
        push('id', start);
        continue;
      }

      if (c >= '0' && c <= '9') {
        at = this.number(match, start, (kind, end, value) => {
          at = end;
          push(kind, start, value);
        }, report, notYet);
        continue;
      }

      const op = OPERATORS.find((o) => text.startsWith(o, at));
      if (op) {
        at += op.length;
        push('op', start);
        continue;
      }
      at++;
      report('syntax', `The character ${c} has no meaning here.`, start, at);
    }
    for (const open of openIfs) report('syntax', 'This #if has no #endif.', open.start, open.end);
  }

  /** Keeps the macros of a method inside of the method. */
  private brace(op: string): void {
    if (op === '{') {
      this.braces++;
      if (this.inClass && this.braces === 2) this.ofClass ??= new Map(this.macros);
    } else if (op === '}' && this.braces > 0) {
      this.braces--;
      if (this.inClass && this.braces === 1 && this.ofClass) this.macros = new Map(this.ofClass);
      if (this.braces === 0) {
        this.inClass = false;
        this.ofClass = undefined;
      }
    }
  }

  private number(
    match: (pattern: RegExp) => RegExpExecArray | null,
    start: number,
    push: (kind: TokenKind, end: number, value: Token['value']) => void,
    report: (code: DiagnosticCode, message: string, start: number, end: number) => void,
    notYet: (feature: string, start: number, end: number) => void,
  ): number {
    const time = match(/(\d{1,4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{1,2}):(\d{1,2})/y);
    if (time) {
      const end = start + time[0].length;
      const [year, month, day, h, m, s] = time.slice(1).map(Number);
      const date = dayNumber(year, month, day);
      if (date === undefined || h > 23 || m > 59 || s > 59) report('syntax', `${time[0]} does not exist.`, start, end);
      push('datetime', end, Math.max(0, (date ?? 0) * DAY_SECONDS + h * 3600 + m * 60 + s));
      return end;
    }
    const date = match(/(\d{1,2})\s*\\\s*(\d{1,2})\s*\\\s*(\d{1,4})/y);
    if (date) {
      const end = start + date[0].length;
      const [day, month, year] = date.slice(1).map(Number);
      const value = dayNumber(year, month, day);
      if (date[3].length !== 4) report('syntax', 'The year of a date needs four digits.', start, end);
      else if (value === undefined) report('syntax', `${date[0]} does not exist. A date is day\\month\\year.`, start, end);
      // The reference: a date before 1900 becomes the empty date.
      push('date', end, Math.max(0, value ?? 0));
      return end;
    }
    const hex = match(/0[xX][0-9a-fA-F]+/y);
    if (hex) {
      const end = start + hex[0].length;
      const value = BigInt(hex[0]);
      if (value <= INT_MAX) push('int', end, Number(value));
      else if (value > 0xffffffffn && value <= INT64_MAX) push('int64', end, value); // conformance pI37
      else {
        notYet(`the hexadecimal number ${hex[0]}`, start, end);
        push('int', end, 0);
      }
      return end;
    }
    const real = match(/\d+\.\d+([eE][+-]?\d+)?/y);
    if (real) {
      const end = start + real[0].length;
      let value: Dec = { m: 0n, s: 0 };
      try {
        value = decParse(real[0]);
      } catch (e) {
        if (!(e instanceof DecimalOverflow)) throw e;
        report('syntax', 'This number is too large for a real.', start, end);
      }
      push('real', end, value);
      return end;
    }
    const digits = match(/(\d+)([uU](?!\w))?/y)!;
    const end = start + digits[0].length;
    const value = BigInt(digits[1]);
    if (value > INT64_MAX) {
      report('syntax', 'This number is too large for an int64.', start, end);
      push('int64', end, 0n);
    } else if (value <= INT_MAX) {
      push('int', end, Number(value));
    } else if (digits[2] && value <= 0xffffffffn) {
      // 3000000000u is the negative int with the same bits (conformance pL35).
      push('int', end, Number(value) | 0);
    } else {
      push('int64', end, value);
    }
    return end;
  }

  // ---- macros

  /** Handles a directive or the use of a macro at a #. Gives back where the text goes on. */
  private macro(
    text: string,
    start: number,
    openIfs: Site[],
    site: Site | undefined,
    report: (code: DiagnosticCode, message: string, start: number, end: number) => void,
    notYet: (feature: string, start: number, end: number) => void,
  ): number {
    const word = /#(\w*)/y;
    word.lastIndex = start;
    const written = word.exec(text)!;
    let at = start + written[0].length;
    const broken = (): void => {
      this.tokens.push({ kind: 'broken', text: written[0], word: '', start: site?.start ?? start, end: site?.end ?? at });
    };
    const directive = written[1].toLowerCase();

    if (directive === 'endif') {
      if (!openIfs.pop()) report('syntax', 'This #endif belongs to no #if.', start, at);
      return at;
    }
    if (directive === 'endmacro') {
      report('syntax', 'This #endmacro belongs to no #localmacro.', start, at);
      return at;
    }
    if (directive === 'linenumber') {
      const line = this.bag.lineOf(site?.start ?? start);
      this.tokens.push({ kind: 'int', text: String(line), word: '', value: line, start: site?.start ?? start, end: site?.end ?? at });
      return at;
    }

    const after = /\.\s*(\w+)/y;
    after.lastIndex = at;
    const named = after.exec(text);
    const isDirective = ['define', 'globaldefine', 'undef', 'if', 'ifnot', 'localmacro', 'macro', 'globalmacro', 'macrolib', 'definc', 'defdec'];
    if (isDirective.includes(directive)) {
      if (!named) {
        report('syntax', `${written[0]} needs a point and a name, such as ${written[0]}.MyMacro.`, start, at);
        return at;
      }
      at += named[0].length;
      const name = named[1];
      const key = name.toLowerCase();
      switch (directive) {
        case 'define':
        case 'globaldefine': {
          let body = '';
          if (text[at] === '(') {
            const close = endOfValue(text, at + 1);
            if (close < 0) {
              report('syntax', `The value of ${name} has no closing ).`, start, at);
              return text.length;
            }
            body = text.slice(at + 1, close);
            // The reference: a ) inside of the value ends it too early.
            if (body.includes('(')) notYet('a ( in the value of #define. Use #localmacro', at + 1, close);
            at = close + 1;
          }
          this.set(name, body.trim());
          return at;
        }
        case 'localmacro':
        case 'macro':
        case 'globalmacro': {
          const end = findEnd(text, at, /#(localmacro|macro|globalmacro|endmacro)\b/giy, 'endmacro');
          if (!end) {
            report('syntax', `${written[0]}.${name} has no #endmacro.`, start, at);
            return text.length;
          }
          this.set(name, text.slice(at, end.start).trim());
          return end.end;
        }
        case 'undef':
          this.macros.delete(key);
          return at;
        case 'definc':
        case 'defdec': {
          const macro = this.macros.get(key);
          if (!macro) {
            report('name', `There is no macro ${name} here.`, start, at);
            return at;
          }
          // The reference: everything that is not a whole number in the range of an int counts as 0.
          const number = /^-?\d+$/.test(macro.body) ? BigInt(macro.body) : 0n;
          const old = BigInt.asIntN(32, number) === number ? number : 0n;
          this.set(macro.name, String(BigInt.asIntN(32, old + (directive === 'definc' ? 1n : -1n))));
          return at;
        }
        case 'macrolib':
          if (!this.library(name)) this.unknown(name, report, start, at);
          return at;
        default: {
          const macro = this.macros.get(key);
          let holds = macro !== undefined;
          if (text[at] === '(') {
            const close = endOfValue(text, at + 1);
            if (close < 0) {
              report('syntax', 'This value has no closing ).', at, at + 1);
              return text.length;
            }
            // The handbook of AX 2012: #if.X() asks only whether X is there.
            const value = text.slice(at + 1, close).trim().toLowerCase();
            holds &&= !value || macro!.body.toLowerCase() === value;
            at = close + 1;
          }
          if (directive === 'ifnot') holds = !holds;
          if (holds) {
            openIfs.push({ start, end: at });
            return at;
          }
          const end = findEnd(text, at, /#(if|ifnot|endif)\b/giy, 'endif');
          if (!end) {
            report('syntax', 'This #if has no #endif.', start, at);
            return text.length;
          }
          return end.end;
        }
      }
    }

    const macro = this.macros.get(directive);
    // #AOT alone means #macrolib.AOT (conformance pG43 and pH27).
    if (!macro && this.library(directive)) return at;
    if (!macro) {
      if (!directive) report('syntax', 'The name of a macro belongs after #.', start, at);
      else if (directive === 'else') notYet('#else', start, at);
      else this.unknown(written[1], report, start, at);
      broken();
      return at;
    }

    let args: string[] = [];
    if (text[at] === '(') {
      const found = macroArguments(text, at);
      if (!found) {
        report('syntax', `The values of ${written[0]} have no closing ).`, start, at + 1);
        broken();
        return text.length;
      }
      if (!/%\d/.test(macro.body)) notYet(`values for the macro ${written[0]}, which has no %1`, start, found.end);
      args = found.args;
      at = found.end;
      if (/["'][^"']*%\d/.test(macro.body) && args.some((a) => a !== a.trim())) {
        notYet('blanks around a value of a macro that puts it into a text', start, at);
      }
    }
    if (this.depth >= MAX_MACRO_DEPTH) {
      report('syntax', `The macro ${written[0]} uses itself.`, start, at);
      broken();
      return at;
    }
    this.depth++;
    // Without a value for it, %1 becomes an empty text (conformance pI65 and pH34).
    this.run(macro.body.replace(/%(\d+)/g, (_, n: string) => args[Number(n) - 1] ?? ''), site ?? { start, end: at });
    this.depth--;
    return at;
  }

  /** Takes over the macros of a library that the engine knows. */
  private library(name: string): boolean {
    const macros = Object.entries(LIBRARIES[name.toLowerCase()] ?? {});
    for (const [macro, body] of macros) this.set(macro, body);
    return macros.length > 0;
  }

  private set(name: string, body: string): void {
    this.macros.set(name.toLowerCase(), { name, body });
    this.seen.add(name);
  }

  private unknown(name: string, report: (code: DiagnosticCode, message: string, start: number, end: number) => void, start: number, end: number): void {
    report('unknown', `There is no macro ${name} here. If it is a macro library of Dynamics 365, it is not supported yet.`, start, end);
  }
}

/** The end of a comment, or -1 when it has none. */
function skipComment(text: string, at: number): number {
  if (text[at + 1] === '/') {
    const end = text.indexOf('\n', at);
    return end < 0 ? text.length : end;
  }
  const end = text.indexOf('*/', at + 2);
  return end < 0 ? -1 : end + 2;
}

/** The position behind a text in quotes. A text without an end stops at the end of the line. */
function skipText(text: string, at: number): number {
  const quote = text[at];
  const verbatim = text[at - 1] === '@';
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === quote) return i + 1;
    if (!verbatim && text[i] === '\\') i++;
    else if (!verbatim && text[i] === '\n') return i;
  }
  return text.length;
}

/** The ) that ends the value of a #define. One inside a text does not count. */
function endOfValue(text: string, from: number): number {
  let at = from;
  while (at < text.length) {
    if (text[at] === ')') return at;
    at = text[at] === '"' || text[at] === "'" ? skipText(text, at) : at + 1;
  }
  return -1;
}

/** Finds the directive that ends a block, past the blocks inside of it, comments and texts. */
function findEnd(text: string, from: number, pattern: RegExp, last: string): Site | undefined {
  let open = 1;
  let at = from;
  while (at < text.length) {
    const c = text[at];
    if (c === '#') {
      pattern.lastIndex = at;
      const found = pattern.exec(text);
      if (found) {
        open += found[1].toLowerCase() === last ? -1 : 1;
        if (open === 0) return { start: at, end: at + found[0].length };
      }
      at++;
    } else if (c === '/' && (text[at + 1] === '/' || text[at + 1] === '*')) {
      const end = skipComment(text, at);
      if (end < 0) return undefined;
      at = end;
    } else {
      at = c === '"' || c === "'" ? skipText(text, at) : at + 1;
    }
  }
  return undefined;
}

/** Splits at the commas outside of parentheses and texts (conformance pI66 and pI67). */
function macroArguments(text: string, open: number): { args: string[]; end: number } | undefined {
  const args: string[] = [];
  let depth = 0;
  let from = open + 1;
  let at = open + 1;
  while (at < text.length) {
    const c = text[at];
    if (c === '"' || c === "'") {
      at = skipText(text, at);
      continue;
    }
    if (c === '(' || c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === ')' && depth > 0) depth--;
    else if (c === ')' || (c === ',' && depth === 0)) {
      args.push(text.slice(from, at));
      from = at + 1;
      if (c === ')') return { args, end: at + 1 };
    }
    at++;
  }
  return undefined;
}
