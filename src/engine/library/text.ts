// Text functions. The examples of the X++ reference are in tests/library.test.ts.

import { clrText } from '../clr/values.ts';
import { checkLength, formatValue, isClr, parseGuid, RunError, UNNAMED_EXCEPTION, unsupported, type Context, type Steps, type Value } from '../runtime.ts';
import { BOOLEAN, INT, STR } from '../types.ts';
import { inParts, params, type Builtin } from './builtin.ts';

const text = (v: Value): string => v as string;
const int = (v: Value): number => v as number;

/** Builds the text and stops before it gets too long. */
function repeat(part: string, count: number): string {
  checkLength(part.length * count);
  return part.repeat(count);
}

/** So many characters of a long text before the page gets its turn. */
const PART = 65_536;

/** The characters of a text for which the test holds. */
function* only(t: string, holds: (c: string) => boolean): Steps<string> {
  const known = new Map<string, boolean>();
  const keeps = (c: string): boolean => {
    let answer = known.get(c);
    if (answer === undefined) known.set(c, (answer = holds(c)));
    return answer;
  };
  let result = '';
  for (let from = 0, to; from < t.length; from = to) {
    to = Math.min(from + PART, t.length);
    // Two halves of one character stay together.
    if (to < t.length && /[\uD800-\uDBFF]/.test(t[to - 1])) to++;
    result += [...t.slice(from, to)].filter(keeps).join('');
    if (to < t.length) yield;
  }
  return result;
}

/** The first position for which the test holds, or 0. */
function* firstOf(all: Iterable<number>, holds: (at: number) => boolean): Steps<number> {
  let n = 0;
  for (const at of all) {
    if (holds(at)) return at;
    if (++n % PART === 0) yield;
  }
  return 0;
}

/** Cuts a text at each place where another one stands. */
export function* cutAt(t: string, separator: string, most = Infinity): Steps<string[]> {
  const parts: string[] = [];
  let from = 0;
  for (let at; (at = t.indexOf(separator, from)) >= 0 && parts.length < most; from = at + separator.length) {
    if (parts.push(t.slice(from, at)) % PART === 0) yield;
  }
  if (parts.length < most) parts.push(t.slice(from));
  return parts;
}

/** The positions a search looks at, one after the other. A negative number goes backwards. */
function* positions(length: number, start: number, count: number): Generator<number> {
  const step = count < 0 ? -1 : 1;
  for (let i = 0, at = start; i < Math.abs(count); i++, at += step) {
    if (at < 1 && step < 0) return;
    if (at > length && step > 0) return;
    if (at >= 1 && at <= length) yield at;
  }
}

function startAt(position: number, name: string): number {
  return position >= 1 ? position : unsupported(`${name} with the position ${position}`);
}

/** Where the reference does not say whether case matters, both ways must give the same. */
function bothCases<T>(name: string, sensitive: T, insensitive: T): T {
  return sensitive === insensitive ? sensitive : unsupported(`${name} with letters that differ only in case`);
}

/** Turns a pattern of the function match into a regular expression (reference, match). */
export function matchPattern(pattern: string): RegExp {
  const literal = (c: string): string => c.replace(/[\\^$.*+?()[\]{}|/-]/, '\\$&');
  let source = '';
  /** True when something stands before a *, + or -. */
  let open = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    const last = i === pattern.length - 1;
    if (c === '\\' && !last) {
      source += literal(pattern[++i]);
      open = true;
    } else if ((c === '<' || c === '^') && i === 0) {
      source += '^';
    } else if (c === '>' || c === '$') {
      source += '$';
      open = false;
    } else if (c === '<' || c === '^') {
      unsupported(`${c} inside of a pattern of match`);
    } else if (c === '?' || c === '.') {
      source += '[^]';
      open = true;
    } else if (c === ':' && !last) {
      const group = { a: '\\p{L}', d: '\\d', n: '[\\p{L}\\d]', ' ': '[\\s\\x00-\\x1f]' }[pattern[++i].toLowerCase()];
      source += group ?? unsupported(`:${pattern[i]} in a pattern of match`);
      open = true;
    } else if (c === '*' || c === '+' || c === '-') {
      if (!open) unsupported(`${c} without something before it in a pattern of match`);
      source += c === '-' ? '?' : c;
      open = false;
    } else if (c === '[') {
      const end = pattern.indexOf(']', i + 1);
      const inside = pattern.slice(i + 1, end);
      if (end < 0 || !/^\^?[^\\^[\]]+$/.test(inside) || /^\^?-|-$/.test(inside)) unsupported('this [ ] in a pattern of match');
      source += `[${inside.replace(/[/|&(){}]/g, '\\$&')}]`;
      i = end;
      open = true;
    } else {
      source += literal(c);
      open = true;
    }
  }
  try {
    return new RegExp(source, 'iu');
  } catch {
    return unsupported('this pattern of match');
  }
}

/** The characters strColSeq can map. The reference gives no readable result for æ, ø and å. */
const PLAIN = 'aaaaaccceeeeeiiiiinnooooouuuuyyz';

/** A value in strFmt. An object of .NET gives its ToString, a System.Decimal looks like a real (conformance pB45, pC26, pL06, pL07 and pL39). */
function inText(v: Value, context: Context): string {
  if (!isClr(v)) return formatValue(v, context.program);
  if (v.c === 'System.Decimal') return formatValue(v.v, context.program);
  // Conformance pL01 to pL03: the exception reaches only a catch without a type.
  if (v.c === 'System.DateTime') throw new RunError('strFmt cannot write a System.DateTime. Use its ToString().', 'error', UNNAMED_EXCEPTION);
  return clrText(v, context);
}

export const TEXT: Builtin[] = [
  {
    name: 'strFmt',
    params: params(['_string', STR]),
    variadic: true,
    returns: STR,
    help: 'Puts values into a text: %1 is the first value, %2 the second. A real gets two decimal places.',
    run: ([format, ...values], context) => {
      const result = text(format).replace(/%(\d+)/g, (written, digits: string) => {
        const n = Number(digits);
        return n >= 1 && n <= values.length ? inText(values[n - 1], context) : written;
      });
      checkLength(result.length);
      return result;
    },
  },
  {
    name: 'strLen',
    params: params(['_text', STR]),
    returns: INT,
    help: 'Counts the characters of a text.',
    run: ([t]) => text(t).length,
  },
  {
    name: 'strUpr',
    params: params(['_text', STR]),
    returns: STR,
    help: 'Changes all letters to upper case.',
    run: ([t]) => text(t).toUpperCase(),
  },
  {
    name: 'strLwr',
    params: params(['_text', STR]),
    returns: STR,
    help: 'Changes all letters to lower case.',
    run: ([t]) => text(t).toLowerCase(),
  },
  {
    name: 'subStr',
    params: params(['_text', STR], ['_position', INT], ['_number', INT]),
    returns: STR,
    help: 'Takes a part of a text: from a position, a number of characters. A negative number goes backwards.',
    run: ([t, p, n]) => {
      const start = startAt(int(p), 'subStr');
      if (int(n) >= 0) return text(t).slice(start - 1, start - 1 + int(n));
      if (start > text(t).length) unsupported('subStr backwards from a position behind the text');
      return text(t).slice(Math.max(0, start + int(n)), start);
    },
  },
  inParts({
    name: 'strScan',
    params: params(['_text1', STR], ['_text2', STR], ['_position', INT], ['_number', INT]),
    returns: INT,
    help: 'Finds a text in another one and gives its position, or 0. Case does not matter.',
  }, function* ([t, find, p, n]) {
    const inside = text(t).toLowerCase();
    const wanted = text(find).toLowerCase();
    if (!wanted) unsupported('strScan for an empty text');
    return yield* firstOf(positions(inside.length, Math.max(1, int(p)), int(n)), (at) => inside.startsWith(wanted, at - 1));
  }),
  inParts({
    name: 'strFind',
    params: params(['_text', STR], ['_characters', STR], ['_position', INT], ['_number', INT]),
    returns: INT,
    help: 'Finds the first of these characters in a text and gives its position, or 0.',
  }, function* ([t, characters, p, n]) {
    const inside = text(t).toLowerCase();
    const wanted = text(characters).toLowerCase();
    return yield* firstOf(positions(inside.length, startAt(int(p), 'strFind'), int(n)), (at) => wanted.includes(inside[at - 1]));
  }),
  inParts({
    name: 'strNFind',
    params: params(['_text', STR], ['_characters', STR], ['_position', INT], ['_number', INT]),
    returns: INT,
    help: 'Finds the first character that is not one of these and gives its position, or 0.',
  }, function* ([t, characters, p, n]) {
    const inside = text(t).toLowerCase();
    const excluded = text(characters).toLowerCase();
    return yield* firstOf(positions(inside.length, startAt(int(p), 'strNFind'), int(n)), (at) => !excluded.includes(inside[at - 1]));
  }),
  {
    name: 'strCmp',
    params: params(['text1', STR], ['text2', STR]),
    returns: INT,
    help: 'Compares two texts with case: 0 when they are the same, -1 when the first one comes first, else 1.',
    run: ([a, b]) => {
      const sign = (x: string, y: string): number => (x === y ? 0 : x < y ? -1 : 1);
      const exact = sign(text(a), text(b));
      const loose = sign(text(a).toLowerCase(), text(b).toLowerCase());
      if (loose !== 0 && loose !== exact) unsupported('strCmp of texts that sort differently with and without case');
      return exact;
    },
  },
  {
    name: 'strIns',
    params: params(['_text1', STR], ['_text2', STR], ['_position', INT]),
    returns: STR,
    help: 'Puts a text into another one at a position.',
    run: ([t, part, p]) => {
      const at = startAt(int(p), 'strIns') - 1;
      checkLength(text(t).length + text(part).length);
      return text(t).slice(0, at) + text(part) + text(t).slice(at);
    },
  },
  {
    name: 'strDel',
    params: params(['_text', STR], ['_position', INT], ['_number', INT]),
    returns: STR,
    help: 'Removes characters from a text: from a position, a number of them.',
    run: ([t, p, n]) => {
      const start = startAt(int(p), 'strDel');
      if (int(n) >= 0) return text(t).slice(0, start - 1) + text(t).slice(start - 1 + int(n));
      return text(t).slice(0, Math.max(0, start + int(n))) + text(t).slice(start);
    },
  },
  {
    name: 'strPoke',
    params: params(['_text1', STR], ['_text2', STR], ['_position', INT]),
    returns: STR,
    help: 'Writes a text over a part of another one.',
    run: ([t, part, p]) => {
      const at = startAt(int(p), 'strPoke') - 1;
      return at >= text(t).length ? t : text(t).slice(0, at) + text(part) + text(t).slice(at + text(part).length);
    },
  },
  {
    name: 'strRep',
    params: params(['_text', STR], ['_number', INT]),
    returns: STR,
    help: 'Repeats a text.',
    run: ([t, n]) => (int(n) < 0 ? unsupported(`strRep with ${int(n)} repetitions`) : repeat(text(t), int(n))),
  },
  inParts({
    name: 'strRem',
    params: params(['text1', STR], ['text2', STR]),
    returns: STR,
    help: 'Removes these characters from a text. Case matters.',
  }, ([t, characters]) => only(text(t), (c) => !text(characters).includes(c))),
  inParts({
    name: 'strKeep',
    params: params(['_text1', STR], ['_text2', STR]),
    returns: STR,
    help: 'Keeps only these characters of a text.',
  }, ([t, characters]) => only(text(t), (c) => bothCases('strKeep', text(characters).includes(c), text(characters).toLowerCase().includes(c.toLowerCase())))),
  {
    name: 'strAlpha',
    params: params(['_text', STR]),
    returns: STR,
    help: 'Keeps only the letters and digits of a text.',
    run: ([t]) => text(t).replace(/[^\p{L}\p{N}]/gu, ''),
  },
  {
    name: 'strLTrim',
    params: params(['text', STR]),
    returns: STR,
    help: 'Removes the blanks at the start of a text.',
    run: ([t]) => text(t).replace(/^ +/, ''),
  },
  {
    name: 'strRTrim',
    params: params(['_text', STR]),
    returns: STR,
    help: 'Removes the blanks at the end of a text.',
    run: ([t]) => trimEnd(text(t)),
  },
  {
    name: 'strLRTrim',
    params: params(['text', STR]),
    returns: STR,
    help: 'Removes the blanks at both ends of a text.',
    run: ([t]) => trimEnd(text(t).replace(/^ +/, '')),
  },
  {
    name: 'strLine',
    params: params(['string', STR], ['count', INT]),
    returns: STR,
    help: 'Takes one line of a text. The first line is 0.',
    run: ([t, n]) => {
      const lines = text(t).split(/\r?\n/);
      return lines[int(n)] ?? unsupported(`strLine for the line ${int(n)} of a text with ${lines.length} lines`);
    },
  },
  {
    name: 'strPrompt',
    params: params(['_string', STR], ['_len', INT]),
    returns: STR,
    help: 'Fills a text with points up to a length and ends it with a colon and a blank.',
    run: ([t, n]) => {
      const space = int(n) - text(t).length;
      return space < 2 ? `${text(t)} ` : `${text(t)}${repeat('.', space - 2)}: `;
    },
  },
  {
    name: 'strColSeq',
    params: params(['text', STR]),
    returns: STR,
    help: 'Changes letters to lower case and removes their accents.',
    run: ([t]) =>
      text(t).replace(/[^\x00-\x7f]|[A-Z]/g, (c) => {
        const plain = c.normalize('NFD')[0].toLowerCase();
        return c < '\x80' || (c.length === 1 && c.normalize('NFD').length === 2 && !'åÅ'.includes(c) && PLAIN.includes(plain))
          ? plain
          : unsupported(`strColSeq for the character ${c}`);
      }),
  },
  {
    name: 'strContains',
    params: params(['_text', STR], ['_potentialContains', STR]),
    returns: BOOLEAN,
    help: 'Tells whether a text contains another one. Case does not matter.',
    run: ([t, part]) => text(t).toLowerCase().includes(notEmpty(part, 'strContains')),
  },
  {
    name: 'strStartsWith',
    params: params(['_string', STR], ['_potentialStart', STR]),
    returns: BOOLEAN,
    help: 'Tells whether a text starts with another one. Case does not matter.',
    run: ([t, part]) => text(t).toLowerCase().startsWith(notEmpty(part, 'strStartsWith')),
  },
  {
    name: 'strEndsWith',
    params: params(['_string', STR], ['_potentialEnd', STR]),
    returns: BOOLEAN,
    help: 'Tells whether a text ends with another one. Case does not matter.',
    run: ([t, part]) => text(t).toLowerCase().endsWith(notEmpty(part, 'strEndsWith')),
  },
  inParts({
    name: 'strReplace',
    global: true,
    params: params(['_str', STR], ['_fromStr', STR], ['_toStr', STR]),
    returns: STR,
    help: 'Replaces a text everywhere inside of another one.',
  }, function* ([t, from, to]) {
    const wanted = notEmpty(from, 'strReplace');
    const parts = yield* cutAt(text(t), text(from));
    if ((yield* cutAt(text(t).toLowerCase(), wanted)).length !== parts.length) unsupported('strReplace with letters that differ only in case');
    checkLength(text(t).length + parts.length * text(to).length);
    return parts.join(text(to));
  }),
  {
    name: 'match',
    params: params(['pattern', STR], ['text', STR]),
    returns: INT,
    help: 'Tells whether a text fits a pattern: 1 or 0. The pattern comes first.',
    run: ([pattern, t]) => {
      const expression = matchPattern(text(pattern));
      if (/[\r\n]/.test(text(t)) && /[<^>$]/.test(text(pattern))) unsupported('match with the start or end of a line in a text with several lines');
      return expression.test(text(t)) ? 1 : 0;
    },
  },
  {
    name: 'str2Guid',
    params: params(['text', STR]),
    returns: { k: 'guid' },
    help: 'Turns a text into a guid. A text that is none gives the empty guid.',
    run: ([t]) => parseGuid(text(t)),
  },
  {
    name: 'literalStr',
    params: params(['text', STR]),
    returns: STR,
    help: 'Gives back the text as it is.',
    run: ([t]) => t,
  },
];

function trimEnd(t: string): string {
  let end = t.length;
  while (end > 0 && t[end - 1] === ' ') end--;
  return t.slice(0, end);
}

function notEmpty(v: Value, name: string): string {
  return text(v) ? text(v).toLowerCase() : unsupported(`${name} with an empty text`);
}

