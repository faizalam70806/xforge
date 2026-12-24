// System.Text.RegularExpressions. A pattern of .NET becomes one of JavaScript with the same meaning. Where the two languages
// differ and no translation is safe, the program stops.
// Source: learn.microsoft.com/en-us/dotnet/standard/base-types/regular-expression-language-quick-reference and .../backtracking.

import { checkLength, unsupported } from '../../runtime.ts';
import { define, defineEnum, type Clr, type Members } from '../types.ts';
import { fail, missing } from '../values.ts';
import { walk } from './collections.ts';
import { ofRange, texts } from './shared.ts';

const OPTIONS = { None: 0, IgnoreCase: 1, Multiline: 2, ExplicitCapture: 4, Compiled: 8, Singleline: 16, IgnorePatternWhitespace: 32, RightToLeft: 64, ECMAScript: 256, CultureInvariant: 512 };

const WORD = '\\p{L}\\p{Mn}\\p{Nd}\\p{Pc}';
const CLASSES: Record<string, string> = { d: '\\p{Nd}', w: WORD, s: '\\f\\n\\r\\t\\v\\x85\\p{Z}' };
const HERE = `[${WORD}\\u200C\\u200D]`;
const BORDER = `(?:(?<=${HERE})(?!${HERE})|(?<!${HERE})(?=${HERE}))`;
const START = '(?<![\\s\\S])';
const END = '(?![\\s\\S])';
const SIGNS: Record<string, string> = { t: '\\t', n: '\\n', r: '\\r', f: '\\f', v: '\\v', a: '\\x07', e: '\\x1B' };

interface Compiled {
  regex: RegExp;
  /** The groups of .NET in its order: those without a name first. The number is that of the group in JavaScript. */
  groups: { name: string; at: number }[];
}
/** What a part of a pattern can do. */
interface Part {
  code: string;
  /** Can it match nothing? */
  canBeEmpty: boolean;
  hasGroup: boolean;
  /** It has a choice, so a group in it can stay without a match. */
  hasChoice: boolean;
}

function compile(pattern: string, options: number): Compiled {
  for (const [name, bit] of Object.entries(OPTIONS)) if (options & bit && ![1, 2, 8, 16, 512].includes(bit)) unsupported(`the RegexOptions ${name}`);
  const isMultiline = (options & 2) !== 0;
  const isSingle = (options & 16) !== 0;
  let at = 0;
  const found: string[] = [];
  const wrong = (why: string): never => fail('ArgumentException', `parsing "${pattern}" - ${why}`);
  const literal = (c: string): string => (/[\\^$.*+?()[\]{}|/]/.test(c) ? `\\${c}` : c);

  /** One sign behind a \, as code for the outside or the inside of [ ]. */
  function escape(inSet: boolean): string {
    const c = pattern[++at];
    at++;
    if (c === undefined) return wrong('Illegal \\ at end of pattern.');
    if ('dws'.includes(c)) return inSet ? CLASSES[c] : `[${CLASSES[c]}]`;
    if ('DWS'.includes(c)) return inSet ? unsupported(`\\${c} inside of [ ] in a pattern`) : `[^${CLASSES[c.toLowerCase()]}]`;
    if (SIGNS[c]) return SIGNS[c];
    if (c === 'b' && inSet) return '\\x08';
    if (c === 'x' || c === 'u') {
      const digits = pattern.slice(at, at + (c === 'x' ? 2 : 4));
      if (!new RegExp(`^[0-9a-fA-F]{${c === 'x' ? 2 : 4}}$`).test(digits)) return wrong('Insufficient hexadecimal digits.');
      at += digits.length;
      return `\\u${digits.padStart(4, '0')}`;
    }
    if (!/[A-Za-z0-9_]/.test(c)) return inSet && c === '-' ? '\\-' : /[\\^$.*+?()[\]{}|/]/.test(c) ? `\\${c}` : c;
    if (!inSet) {
      if (c === 'b') return BORDER;
      if (c === 'B') return `(?!${BORDER})`;
      if (c === 'A') return START;
      if (c === 'z') return END;
      if (c === 'Z') return `(?=\\n?${END})`;
      if (/[1-9]/.test(c)) return /\d/.test(pattern[at] ?? '') || Number(c) > found.length || found.some((g) => g) ? unsupported(`\\${c} in this pattern`) : `(?:\\${c})`;
    }
    return unsupported(`\\${c} in a pattern`);
  }

  function set(): string {
    let code = '[';
    at++;
    if (pattern[at] === '^') {
      code += '^';
      at++;
    }
    for (let isFirst = true; ; isFirst = false) {
      const c = pattern[at];
      if (c === undefined) return wrong('Unterminated [] set.');
      if (c === ']' && !isFirst) break;
      if (c === '[' && pattern[at + 1] === ':') unsupported('[: :] in a pattern');
      if (c === '-' && pattern[at + 1] === '[') unsupported('a set without the signs of another set in a pattern');
      if (c === '\\') code += escape(true);
      else {
        code += /[\\\][^/(){}|&~!#%,:;<=>@`]/.test(c) && !/[!#%,:;<=>@`~&]/.test(c) ? `\\${c}` : c === '-' && (isFirst || pattern[at + 1] === ']') ? '\\-' : c;
        at++;
      }
    }
    at++;
    return `${code}]`;
  }

  function group(): Part {
    // at stands behind the (.
    let open = '(';
    let isLook = false;
    if (pattern[at] === '?') {
      const how = /^\?(?::|=|!|<=|<!|<([A-Za-z_]\w*)>|'([A-Za-z_]\w*)')/.exec(pattern.slice(at));
      if (!how) return unsupported(`${pattern.slice(at - 1, at + 3)} in a pattern`);
      at += how[0].length;
      const name = how[1] ?? how[2];
      if (name && found.includes(name)) unsupported('two groups with the same name in a pattern');
      if (name) found.push(name);
      else open = `(${how[0]}`;
      isLook = /[=!]$/.test(how[0]);
    } else found.push('');
    const isGroup = open === '(';
    const inner = choice();
    if (pattern[at] !== ')') return wrong('Not enough )\'s.');
    at++;
    if (isLook && inner.hasGroup) unsupported('a group inside of (?= ) in a pattern');
    return { code: `${open}${inner.code})`, canBeEmpty: isLook || inner.canBeEmpty, hasGroup: isGroup || inner.hasGroup, hasChoice: inner.hasChoice };
  }

  function choice(): Part {
    const result: Part = { code: '', canBeEmpty: false, hasGroup: false, hasChoice: false };
    for (;;) {
      const s = sequence();
      result.code += s.code;
      result.canBeEmpty ||= s.canBeEmpty;
      result.hasGroup ||= s.hasGroup;
      result.hasChoice ||= s.hasChoice;
      if (pattern[at] !== '|') return result;
      result.hasChoice = true;
      result.code += '|';
      at++;
    }
  }

  function sequence(): Part {
    const result: Part = { code: '', canBeEmpty: true, hasGroup: false, hasChoice: false };
    while (at < pattern.length && pattern[at] !== '|' && pattern[at] !== ')') {
      const c = pattern[at];
      let part: Part = { code: '', canBeEmpty: false, hasGroup: false, hasChoice: false };
      let isPlace = false;
      if (c === '(') {
        at++;
        part = group();
      } else if (c === '[') part.code = set();
      else if (c === '\\') {
        isPlace = /^\\[bBAzZ]/.test(pattern.slice(at));
        part.code = escape(false);
        part.canBeEmpty = isPlace || /^\(\?:\\\d\)$/.test(part.code);
      } else if ('*+?'.includes(c)) return wrong('Quantifier {x,y} following nothing.');
      else {
        at++;
        if (c === '.') part.code = isSingle ? '[\\s\\S]' : '[^\\n]';
        else if (c === '^' || c === '$') {
          isPlace = part.canBeEmpty = true;
          part.code = c === '^' ? (isMultiline ? `(?:${START}|(?<=\\n))` : START) : isMultiline ? `(?:${END}|(?=\\n))` : `(?=\\n?${END})`;
        } else part.code = literal(c);
      }
      const how = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/.exec(pattern.slice(at));
      if (how) {
        if (isPlace) unsupported(`${how[0]} behind a sign that matches a place in a pattern`);
        const [least, most] = how[0][0] === '{' ? [Number(/\d+/.exec(how[0])![0]), /,\d*/.test(how[0]) ? (/,(\d+)/.exec(how[0])?.[1] ?? Infinity) : Number(/\d+/.exec(how[0])![0])] : [how[0][0] === '+' ? 1 : 0, how[0][0] === '?' ? 1 : Infinity];
        if (Number(most) < least) return wrong('Illegal {x,y} with x > y.');
        if (Number(most) > 1 && part.canBeEmpty) unsupported('repeating a part of a pattern that can be empty');
        if (Number(most) > 1 && part.hasGroup && part.hasChoice) unsupported('repeating a part of a pattern with groups and a choice, because .NET keeps other groups than JavaScript');
        at += how[0].length;
        if (/^[*+?]|^\{\d+(?:,\d*)?\}/.test(pattern.slice(at))) return wrong(`Nested quantifier ${pattern[at]}.`);
        part.code += how[0];
        part.canBeEmpty ||= least === 0;
        part.hasChoice ||= least === 0 || Number(most) !== least;
      }
      result.code += part.code;
      result.canBeEmpty &&= part.canBeEmpty;
      result.hasGroup ||= part.hasGroup;
      result.hasChoice ||= part.hasChoice;
    }
    return result;
  }

  if (/[\uD800-\uDFFF]/.test(pattern)) unsupported('signs outside of the basic plane of Unicode in a pattern');
  const { code } = choice();
  if (at < pattern.length) return wrong("Too many )'s.");
  const all = found.map((name, i) => ({ name, at: i + 1 }));
  const groups = [{ name: '0', at: 0 }, ...all.filter((g) => !g.name), ...all.filter((g) => g.name)].map((g, i) => ({ name: g.name || String(i), at: g.at }));
  try {
    return { regex: new RegExp(code, `gu${options & 1 ? 'i' : ''}`), groups };
  } catch {
    return unsupported(`the pattern ${pattern}`);
  }
}

// ---- matches

const REGEX = 'System.Text.RegularExpressions.Regex';
const MATCH = 'System.Text.RegularExpressions.Match';
const GROUP = 'System.Text.RegularExpressions.Group';
interface RegexData extends Compiled {
  pattern: string;
  options: number;
}
const CACHE = new Map<string, RegexData>();
function regexOf(pattern: string | null, options = 0): RegexData {
  if (pattern === null) return missing('pattern');
  const key = `${options} ${pattern}`;
  let data = CACHE.get(key);
  if (!data) {
    data = { ...compile(pattern, options), pattern, options };
    if (CACHE.size > 200) CACHE.clear();
    CACHE.set(key, data);
  }
  return data;
}

function matchAt(r: RegexData, input: string, from: number): RegExpExecArray | null {
  r.regex.lastIndex = from;
  return r.regex.exec(input);
}
function checkInput(input: string | null): string {
  if (input === null) return missing('input');
  return /[\uD800-\uDFFF]/.test(input) ? unsupported('signs outside of the basic plane of Unicode in a text for a Regex') : input;
}
const nextFrom = (m: RegExpExecArray): number => m.index + (m[0].length || 1);
function* matches(r: RegexData, input: string, from = 0): Generator<RegExpExecArray> {
  for (let m = from <= input.length ? matchAt(r, input, from) : null; m; m = nextFrom(m) <= input.length ? matchAt(r, input, nextFrom(m)) : null) yield m;
}
const matchOf = (r: RegexData, input: string, m: RegExpExecArray | null | undefined): Clr => ({ c: MATCH, v: { r, input, m: m ?? null } });
const NO_GROUP = { value: '', index: 0, isFound: false };
const textOf = ([o]: Clr[]): string => (o.c === MATCH ? (o.v.m?.[0] ?? '') : o.v.value);

function groupOf(o: Clr, group: { name: string; at: number } | undefined): Clr {
  const { m } = o.v;
  if (!group || !m || m[group.at] === undefined) return { c: GROUP, v: NO_GROUP };
  return { c: GROUP, v: { value: m[group.at], index: group.at === 0 ? m.index : undefined, isFound: true } };
}

function expand(r: RegexData, text: string, m: RegExpExecArray): string {
  return text.replace(/\$(?:(\$)|(\d+)|\{(\w+)\}|(&)|([`'+_]))/g, (all, dollar, digits, name, whole, other) => {
    if (dollar) return '$';
    if (whole) return m[0];
    if (other) return unsupported(`$${other} in the new text of a Replace`);
    const group = digits !== undefined ? r.groups[Number(digits)] : (r.groups.find((g) => g.name === name) ?? r.groups[/^\d+$/.test(name) ? Number(name) : -1]);
    // $12 without a group 12 means something else in .NET.
    if (!group) return digits?.length > 1 ? unsupported(`${all} in the new text of a Replace`) : all;
    return m[group.at] ?? '';
  });
}
function replace(r: RegexData, input: string | null, by: string | null, count = -1): string {
  const text = checkInput(input);
  if (by === null) return missing('replacement');
  let [out, from, left] = ['', 0, count];
  for (const m of matches(r, text)) {
    if (left-- === 0) break;
    out += text.slice(from, m.index) + expand(r, by, m);
    from = m.index + m[0].length;
    checkLength(out.length);
  }
  return out + text.slice(from);
}
function split(r: RegexData, input: string | null): Clr {
  const text = checkInput(input);
  const parts: string[] = [];
  let from = 0;
  for (const m of matches(r, text)) {
    parts.push(text.slice(from, m.index));
    from = m.index + m[0].length;
    for (const g of r.groups.slice(1)) if (m[g.at] !== undefined) parts.push(m[g.at]);
  }
  return texts([...parts, text.slice(from)]);
}
const first = (r: RegexData, input: string | null, from = 0): Clr => {
  const text = checkInput(input);
  if (from < 0 || from > text.length) ofRange('startat', 'Start index cannot be less than 0 or greater than input length.');
  return matchOf(r, text, matchAt(r, text, from));
};
const all = (r: RegexData, input: string | null): Clr => {
  const text = checkInput(input);
  return { c: 'System.Text.RegularExpressions.MatchCollection', v: { items: [...matches(r, text)].map((m) => matchOf(r, text, m)) } };
};

defineEnum('System.Text.RegularExpressions.RegexOptions', OPTIONS, 'How a pattern works. IgnoreCase takes a and A as the same.', { isFlags: true, assembly: 'System' });
define(GROUP, {
  assembly: 'System', help: 'What one part in ( ) of a pattern found.',
  members: {
    'bool Success { get; }': ([o]) => (o.c === MATCH ? o.v.m !== null : o.v.isFound),
    'string Value { get; }': textOf,
    'int Length { get; }': (g) => textOf(g as Clr[]).length,
    'int Index { get; }': ([o]) => (o.c === MATCH ? (o.v.m?.index ?? 0) : (o.v.index ?? unsupported('the Index of a group'))),
    'string ToString()': textOf,
  },
});
const collection: Members = {
  'int Count { get; }': ([o]) => o.v.items.length,
  'System.Collections.IEnumerator GetEnumerator()': ([o]) => walk(o, '$walk'),
};
define('System.Text.RegularExpressions.GroupCollection', {
  interfaces: ['System.Collections.ICollection'], assembly: 'System', help: 'The parts in ( ) of a match. Position 0 is the whole match.',
  members: {
    ...collection,
    'Group get_Item(int groupnum)': ([o, n]) => o.v.items[n] ?? { c: GROUP, v: NO_GROUP },
    'Group get_Item(string groupname)': ([o, name]) => o.v.items[o.v.names.indexOf(name)] ?? { c: GROUP, v: NO_GROUP },
  },
});
define('System.Text.RegularExpressions.MatchCollection', {
  interfaces: ['System.Collections.ICollection'], assembly: 'System', help: 'All places where a pattern matches.',
  members: { ...collection, 'Match get_Item(int i)': ([o, n]) => o.v.items[n] ?? ofRange('i') },
});
define(MATCH, {
  base: GROUP, assembly: 'System', help: 'One place where a pattern matches.',
  members: {
    'GroupCollection Groups { get; }': ([o]) => {
      const list = o.v.r.groups as Compiled['groups'];
      return { c: 'System.Text.RegularExpressions.GroupCollection', v: { items: o.v.m ? list.map((g) => groupOf(o, g)) : [groupOf(o, undefined)], names: list.map((g) => g.name) } };
    },
    'Match NextMatch()': ([o]) => {
      const { r, input, m } = o.v;
      return m ? matchOf(r, input, nextFrom(m) <= input.length ? matchAt(r, input, nextFrom(m)) : null) : o;
    },
    'string Result(string replacement)': ([o, by]) => (by === null ? missing('replacement') : o.v.m ? expand(o.v.r, by, o.v.m) : fail('NotSupportedException', 'Result cannot be called on a failed Match.')),
  },
});
define(REGEX, {
  assembly: 'System', help: 'Searches texts for a pattern, such as [0-9]+ for a number.',
  members: {
    'new(string pattern)': ([p]) => ({ c: REGEX, v: regexOf(p) }),
    'new(string pattern, RegexOptions options)': ([p, options]) => ({ c: REGEX, v: regexOf(p, options) }),
    'RegexOptions Options { get; }': ([o]) => o.v.options,
    'string ToString()': ([o]) => o.v.pattern,
    'bool IsMatch(string input)': ([o, s]) => first(o.v, s).v.m !== null,
    'bool IsMatch(string input, int startat)': ([o, s, from]) => first(o.v, s, from).v.m !== null,
    'Match Match(string input)': ([o, s]) => first(o.v, s),
    'Match Match(string input, int startat)': ([o, s, from]) => first(o.v, s, from),
    'MatchCollection Matches(string input)': ([o, s]) => all(o.v, s),
    'string Replace(string input, string replacement)': ([o, s, by]) => replace(o.v, s, by),
    'string Replace(string input, string replacement, int count)': ([o, s, by, n]) => (n < -1 ? ofRange('count', 'Count cannot be less than -1.') : replace(o.v, s, by, n)),
    'string[] Split(string input)': ([o, s]) => split(o.v, s),
    'static bool IsMatch(string input, string pattern)': ([s, p]) => first(regexOf(p), s).v.m !== null,
    'static bool IsMatch(string input, string pattern, RegexOptions options)': ([s, p, options]) => first(regexOf(p, options), s).v.m !== null,
    'static Match Match(string input, string pattern)': ([s, p]) => first(regexOf(p), s),
    'static Match Match(string input, string pattern, RegexOptions options)': ([s, p, options]) => first(regexOf(p, options), s),
    'static MatchCollection Matches(string input, string pattern)': ([s, p]) => all(regexOf(p), s),
    'static MatchCollection Matches(string input, string pattern, RegexOptions options)': ([s, p, options]) => all(regexOf(p, options), s),
    'static string Replace(string input, string pattern, string replacement)': ([s, p, by]) => replace(regexOf(p), s, by),
    'static string Replace(string input, string pattern, string replacement, RegexOptions options)': ([s, p, by, options]) => replace(regexOf(p, options), s, by),
    'static string[] Split(string input, string pattern)': ([s, p]) => split(regexOf(p), s),
    'static string Escape(string str)': ([s]) => (s === null ? missing('str') : s.replace(/[\\*+?|{[()^$.# \t\n\r\f]/g, (c: string) => `\\${{ '\t': 't', '\n': 'n', '\r': 'r', '\f': 'f' }[c] ?? c}`)),
  },
});
