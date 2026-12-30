// A second, simple calculation of expressions. It knows nothing of the engine: whole numbers are BigInt that wrap,
// reals are fractions of two BigInt, a date is three numbers, and the functions for texts are written after their page in Microsoft Learn.
// An expression is made in both languages at once, with as few brackets as the order of the operators allows.

import { LEARN, type Dice } from './case.ts';

type Env = Record<string, never>;
export interface Exp<T> {
  /** In X++. */
  x: string;
  /** How strongly the outermost operator binds: 7 nothing to split, 6 unary, 5 * / div mod << >> & ^, 4 + - |, 3 compare, 2 && ||, 1 ?: */
  p: number;
  /** The value for some variables. */
  v: (env: Env) => T;
  /** How many operators and functions there are. */
  n: number;
}

/** The rules are silent here, or a value gets too large. The case is not used. */
export class Unclear extends Error {}
export const unclear = (): never => {
  throw new Unclear();
};

const put = (e: Exp<unknown>, p: number): string => (e.p >= p ? e.x : `(${e.x})`);
/** Operators of the same row go from left to right, so only the right side needs brackets then. */
export const infix = <A, B, R>(a: Exp<A>, op: string, b: Exp<B>, p: number, calculate: (a: A, b: B) => R): Exp<R> => ({ x: `${put(a, p)} ${op} ${put(b, p + 1)}`, p, v: (e) => calculate(a.v(e), b.v(e)), n: a.n + b.n + 1 });
export const call = <R>(name: string, args: Exp<never>[], calculate: (...values: never[]) => R): Exp<R> => ({ x: `${name}(${args.map((a) => a.x).join(', ')})`, p: 7, v: (e) => calculate(...args.map((a) => a.v(e))), n: args.reduce((n, a) => n + a.n, 1) });
export const any = (e: Exp<unknown>): Exp<never> => e as Exp<never>;
export const variable = <T>(name: string): Exp<T> => ({ x: name, p: 7, v: (e) => e[name] as T, n: 0 });
export const constant = <T>(x: string, value: T): Exp<T> => ({ x, p: 7, v: () => value, n: 0 });
export const literal = (n: number): Exp<number> => constant(String(n), n);
const quoted = (text: string): Exp<string> => constant(`"${text}"`, text);
export const choose = <T>(c: Exp<boolean>, a: Exp<T>, b: Exp<T>): Exp<T> => ({ x: `(${put(c, 2)} ? ${put(a, 2)} : ${put(b, 2)})`, p: 7, v: (e) => (c.v(e) ? a.v(e) : b.v(e)), n: a.n + b.n + c.n + 1 });

// ---- whole numbers

export type Bits = 32 | 64;
/** An int among int64 becomes an int64. Two of them alone stay int. */
interface Whole extends Exp<bigint> {
  bits: Bits;
}
/** Cut toward zero, as BigInt does it. */
const divide = (a: bigint, b: bigint): bigint => (b ? a / b : unclear());
const rest = (a: bigint, b: bigint): bigint => (b ? a % b : unclear());

export function whole(dice: Dice, names: string[], bits: Bits, depth = 3): Whole {
  const small = (n: number): Whole => ({ ...constant(String(n), BigInt(n)), bits: 32 });
  if (!depth || dice.chance(12)) return dice.chance(75) ? { ...variable<bigint>(dice.one(names)), bits } : small(dice.from(1, 60));
  const sub = (): Whole => whole(dice, names, bits, depth - 1);
  const wider = (a: Whole, b: Whole): Bits => (a.bits === 64 || b.bits === 64 ? 64 : 32);
  const two = (op: string, p: number, f: (a: bigint, b: bigint) => bigint, a = sub(), b = sub(), size = wider(a, b)): Whole => ({ ...infix(a, op, b, p, (l, r) => BigInt.asIntN(size, f(l, r))), bits: size });
  const one = (op: string, f: (a: bigint) => bigint): Whole => {
    const a = sub();
    return { x: `(${op}${put(a, 7)})`, p: 7, v: (e) => BigInt.asIntN(a.bits, f(a.v(e))), n: a.n + 1, bits: a.bits };
  };
  const right = (): Whole => (dice.chance(50) ? small(dice.from(2, 9)) : sub());
  const shift = (op: string, f: (a: bigint, b: bigint) => bigint): Whole => {
    const a = sub();
    return two(op, 5, f, a, small(dice.from(1, 5)), a.bits);
  };
  switch (dice.below(16)) {
    case 0: case 1: return two('+', 4, (a, b) => a + b);
    case 2: case 3: return two('-', 4, (a, b) => a - b);
    case 4: case 5: return two('*', 5, (a, b) => a * b);
    case 6: return two('div', 5, divide, sub(), right());
    case 7: return two('mod', 5, rest, sub(), right());
    case 8: return two('&', 5, (a, b) => a & b);
    case 9: return two('|', 4, (a, b) => a | b);
    case 10: return two('^', 5, (a, b) => a ^ b);
    case 11: return shift('<<', (a, b) => a << b);
    // "Division by 2" says the page. For a number below 0 that is not enough.
    case 12: return shift('>>', (a, b) => (a < 0n ? unclear() : a >> b));
    case 13: return dice.chance(50) ? one('~', (a) => ~a) : one('-', (a) => -a);
    case 14: {
      const [a, b] = [sub(), sub()];
      return { ...choose(truth(dice, names, bits, 1), a, b), bits: wider(a, b) };
    }
    default: {
      const [a, b] = [sub(), sub()];
      const isMin = dice.chance(50);
      return { x: `${isMin ? 'min' : 'max'}(${a.x}, ${b.x})`, p: 7, v: (e) => (a.v(e) < b.v(e) === isMin ? a.v(e) : b.v(e)), n: a.n + b.n + 1, bits: wider(a, b) };
    }
  }
}

const RELATIONS: Record<string, (order: number) => boolean> = { '==': (o) => o === 0, '!=': (o) => o !== 0, '<': (o) => o < 0, '<=': (o) => o <= 0, '>': (o) => o > 0, '>=': (o) => o >= 0 };
export function compared<T>(dice: Dice, a: Exp<T>, b: Exp<T>, order: (a: T, b: T) => number): Exp<boolean> {
  const op = dice.one(Object.keys(RELATIONS));
  return infix(a, op, b, 3, (l, r) => RELATIONS[op](order(l, r)));
}
/** && and || have the same strength (Operator precedence). */
export function logic(dice: Dice, leaf: () => Exp<boolean>, depth: number): Exp<boolean> {
  if (!depth || dice.chance(15)) return leaf();
  if (dice.chance(18)) {
    const a = logic(dice, leaf, depth - 1);
    return { x: `!${put(a, 7)}`, p: 6, v: (e) => !a.v(e), n: a.n + 1 };
  }
  const [a, b] = [logic(dice, leaf, depth - 1), logic(dice, leaf, depth - 1)];
  return dice.chance(50)
    ? { x: `${put(a, 2)} && ${put(b, 3)}`, p: 2, v: (e) => a.v(e) && b.v(e), n: a.n + b.n + 1 }
    : { x: `${put(a, 2)} || ${put(b, 3)}`, p: 2, v: (e) => a.v(e) || b.v(e), n: a.n + b.n + 1 };
}
export const truth = (dice: Dice, names: string[], bits: Bits, depth: number): Exp<boolean> =>
  logic(dice, () => compared(dice, whole(dice, names, bits, 1), whole(dice, names, bits, 1), (a, b) => (a < b ? -1 : a > b ? 1 : 0)), depth);

// ---- reals: fractions, so nothing gets lost

export interface Fraction {
  n: bigint;
  /** Above 0. */
  d: bigint;
}
const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a < 0n ? -a : a);
export const fraction = (n: bigint, d = 1n): Fraction => {
  if (!d) return unclear();
  const g = gcd(n, d) * (d < 0n ? -1n : 1n) || 1n;
  return { n: n / g, d: d / g };
};
export const decimal = (text: string): Fraction => {
  const [, sign, digits, after = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)!;
  return fraction(BigInt(sign + digits + after), 10n ** BigInt(after.length));
};
const order = (a: Fraction, b: Fraction): number => Number(a.n * b.d - b.n * a.d > 0n) - Number(a.n * b.d - b.n * a.d < 0n);
/** To the nearest whole number. A half goes away from zero. */
const nearest = ({ n, d }: Fraction): bigint => (n < 0n ? -((-n * 2n + d) / (d * 2n)) : (n * 2n + d) / (d * 2n));
const times = (a: Fraction, b: Fraction): Fraction => fraction(a.n * b.n, a.d * b.d);
export function fixed(f: Fraction, digits: number): string {
  const all = nearest(times(f, fraction(10n ** BigInt(digits))));
  // Whether a very small number keeps its minus sign is not written down.
  if (!all && f.n) return unclear();
  const text = String(all < 0n ? -all : all).padStart(digits + 1, '0');
  return `${all < 0n ? '-' : ''}${text.slice(0, text.length - digits)}${digits ? `.${text.slice(-digits)}` : ''}`;
}

const smaller = (isMin: boolean, a: Exp<Fraction>, b: Exp<Fraction>): Exp<Fraction> => ({ x: `${isMin ? 'min' : 'max'}(${a.x}, ${b.x})`, p: 7, v: (e) => (order(a.v(e), b.v(e)) < 0 === isMin ? a.v(e) : b.v(e)), n: a.n + b.n + 1 });

export function real(dice: Dice, names: string[], ints: string[], depth = 3): Exp<Fraction> {
  if (!depth || dice.chance(12)) {
    if (dice.chance(65)) return variable(dice.one(names));
    const text = dice.one([`${dice.from(1, 9)}.${dice.from(1, 9)}`, `0.${dice.from(10, 99)}`, `${dice.from(10, 99)}.5`]);
    return constant(text, decimal(text));
  }
  const sub = (): Exp<Fraction> => real(dice, names, ints, depth - 1);
  /** An int among the reals becomes a real. */
  const mixed = (): Exp<Fraction> => {
    if (!dice.chance(25)) return sub();
    const name = dice.one(ints);
    return { x: name, p: 7, v: (e) => fraction(e[name] as bigint), n: 0 };
  };
  const [ZERO, ONE] = [fraction(0n), fraction(1n)];
  const plus = (sign: bigint) => (a: Fraction, b: Fraction) => fraction(a.n * b.d + sign * b.n * a.d, a.d * b.d);
  const cut = (f: Fraction): Fraction => fraction(f.n / f.d);
  switch (dice.below(14)) {
    case 0: case 1: return infix(sub(), '+', mixed(), 4, plus(1n));
    case 2: case 3: return infix(sub(), '-', mixed(), 4, plus(-1n));
    case 4: case 5: return infix(sub(), '*', mixed(), 5, times);
    case 6: case 7: {
      // Only divisions that end, so that the 28 digits of a real are enough.
      const by = dice.one(['2', '4', '5', '8', '2.5', '0.5', '1.25', '16', '0.1']);
      return infix(sub(), '/', constant(by, decimal(by)), 5, (a, b) => fraction(a.n * b.d, a.d * b.n));
    }
    case 8: {
      const digits = dice.from(0, 3);
      return call('decRound', [any(sub()), any(literal(digits))], ((f: Fraction, k: number) => fraction(nearest(times(f, fraction(10n ** BigInt(k)))), 10n ** BigInt(k))) as never);
    }
    case 9: return call('trunc', [any(sub())], cut as never);
    case 10: return call('frac', [any(sub())], ((f: Fraction) => plus(-1n)(f, cut(f))) as never);
    case 11: return call('abs', [any(sub())], ((f: Fraction) => (f.n < 0n ? times(f, fraction(-1n)) : f)) as never);
    case 12: {
      const unit = dice.one(['0.05', '0.25', '5', '10', '0.5', '100', '3', '0.7']);
      return call('round', [any(sub()), any(constant(unit, decimal(unit)))], ((f: Fraction, u: Fraction) => times(fraction(nearest(fraction(f.n * u.d, f.d * u.n))), u)) as never);
    }
    default: {
      const [a, b] = [sub(), sub()];
      return dice.chance(50)
        ? choose(compared(dice, sub(), dice.chance(50) ? sub() : dice.chance(50) ? constant('0.0', ZERO) : constant('1.0', ONE), order), a, b)
        : smaller(dice.chance(50), a, b);
    }
  }
}
export const realTruth = (dice: Dice, names: string[], ints: string[], depth: number): Exp<boolean> =>
  logic(dice, () => compared(dice, real(dice, names, ints, 1), real(dice, names, ints, 1), order), depth);

// ---- texts, after "X++ string runtime functions"

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** The positions that a search looks at: forward from the start, or backward with a number below 0. */
const looksAt = (length: number, from: number, count: number): number[] => {
  if (from < 1 || from > length || !count) return unclear();
  const all: number[] = [];
  for (let i = 0; i < Math.abs(count); i++) all.push(count > 0 ? from + i : from - i);
  return all.filter((at) => at >= 1 && at <= length);
};
const TEXT: Record<string, (...values: never[]) => string | number | boolean> = {
  strLen: (t: string) => [...t].length,
  strUpr: (t: string) => t.toUpperCase(),
  strLwr: (t: string) => t.toLowerCase(),
  strColSeq: (t: string) => t.toLowerCase(),
  strLTrim: (t: string) => { while (t[0] === ' ') t = t.slice(1); return t; },
  strRTrim: (t: string) => { while (t.at(-1) === ' ') t = t.slice(0, -1); return t; },
  strLRTrim: (t: string) => t.replace(/^ +| +$/g, ''),
  strAlpha: (t: string) => [...t].filter((c) => /[A-Za-z0-9]/.test(c)).join(''),
  strRep: (t: string, n: number) => { let all = ''; for (let i = 0; i < n; i++) all += t; return all; },
  strRem: (t: string, chars: string) => [...t].filter((c) => !chars.includes(c)).join(''),
  strKeep: (t: string, chars: string) => (t !== t.toUpperCase() ? unclear() : [...t].filter((c) => chars.includes(c)).join('')),
  subStr: (t: string, from: number, count: number) => {
    if (from < 1 || from > t.length) return unclear();
    return count >= 0 ? t.slice(from - 1, from - 1 + count) : t.slice(Math.max(0, from + count), from);
  },
  strDel: (t: string, from: number, count: number) => (from < 1 || from > t.length || count < 1 ? unclear() : t.slice(0, from - 1) + t.slice(from - 1 + count)),
  strIns: (t: string, other: string, at: number) => (at < 1 ? unclear() : t.slice(0, at - 1) + other + t.slice(at - 1)),
  strPoke: (t: string, other: string, at: number) => (at < 1 || at === t.length + 1 ? unclear() : at > t.length ? t : t.slice(0, at - 1) + other + t.slice(at - 1 + other.length)),
  strPrompt: (t: string, length: number) => (length <= t.length + 1 ? `${t} ` : `${t}${'.'.repeat(length - t.length - 2)}: `),
  strScan: (t: string, other: string, from: number, count: number) => (other === '' ? unclear() : looksAt(t.length, from, count).find((at) => same(t.slice(at - 1, at - 1 + other.length), other)) ?? 0),
  strFind: (t: string, chars: string, from: number, count: number) => looksAt(t.length, from, count).find((at) => [...chars].some((c) => same(c, t[at - 1]))) ?? 0,
  strNFind: (t: string, chars: string, from: number, count: number) => looksAt(t.length, from, count).find((at) => ![...chars].some((c) => same(c, t[at - 1]))) ?? 0,
  strContains: (t: string, other: string) => (other ? t.toLowerCase().split(other.toLowerCase()).length > 1 : unclear()),
  strStartsWith: (t: string, other: string) => (other ? same(t.slice(0, other.length), other) : unclear()),
  strEndsWith: (t: string, other: string) => (other && other.length <= t.length ? same(t.slice(t.length - other.length), other) : other ? false : unclear()),
  char2Num: (t: string, at: number) => (at < 1 || at > t.length ? unclear() : t.charCodeAt(at - 1)),
  int2Str: (n: number) => String(n),
};
const textCall = (name: string, ...args: Exp<unknown>[]): Exp<never> => call(name, args.map(any), TEXT[name] as never);

export function text(dice: Dice, names: string[], numbers: string[], depth = 3): Exp<string> {
  if (!depth || dice.chance(8)) return dice.chance(80) ? variable(dice.one(names)) : quoted(dice.one(['ab', '-', 'x y', 'End', '10', 'A']));
  const t = (): Exp<string> => text(dice, names, numbers, depth - 1);
  const n = (first = 1): Exp<number> => position(dice, names, numbers, first);
  const chars = (): Exp<string> => quoted(dice.one(['ABC', 'aeiou', 'E', 'LR-', 'o ', 'AX1']));
  switch (dice.below(20)) {
    case 0: case 1: case 2: return infix(t(), '+', t(), 4, (a, b) => a + b);
    case 3: case 4: return textCall('subStr', t(), n(), dice.chance(35) ? literal(-dice.from(1, 4)) : n()) as Exp<string>;
    case 5: return textCall('strDel', t(), n(), n()) as Exp<string>;
    case 6: return textCall('strIns', t(), t(), n()) as Exp<string>;
    case 7: return textCall('strPoke', t(), t(), n()) as Exp<string>;
    case 8: return textCall('strRep', t(), n()) as Exp<string>;
    case 9: return textCall('strRem', t(), chars()) as Exp<string>;
    case 10: return textCall('strKeep', textCall('strUpr', t()), chars()) as Exp<string>;
    case 11: return textCall('strPrompt', t(), n(4)) as Exp<string>;
    case 12: return textCall('strAlpha', t()) as Exp<string>;
    case 13: return textCall(dice.one(['strLTrim', 'strRTrim', 'strLRTrim']), t()) as Exp<string>;
    case 14: case 15: return textCall(dice.one(['strUpr', 'strLwr', 'strColSeq']), t()) as Exp<string>;
    case 16: return textCall('int2Str', number(dice, names, numbers, depth - 1)) as Exp<string>;
    case 17: {
      const [a, b] = [t(), number(dice, names, numbers, depth - 1)];
      const turned = dice.chance(50);
      return { x: `strFmt("${turned ? '%2-%1' : '%1/%2'}", ${a.x}, ${b.x})`, p: 7, v: (e) => (turned ? `${b.v(e)}-${a.v(e)}` : `${a.v(e)}/${b.v(e)}`), n: a.n + b.n + 1 };
    }
    default: return choose(textTruth(dice, names, numbers, depth - 1), t(), t());
  }
}
function position(dice: Dice, names: string[], numbers: string[], first: number): Exp<number> {
  if (dice.chance(60)) return literal(dice.from(first, first + 4));
  return dice.chance(60) ? variable(dice.one(numbers)) : textCall('strLen', variable(dice.one(names))) as Exp<number>;
}
/** A whole number that comes from a text. */
export function number(dice: Dice, names: string[], numbers: string[], depth: number): Exp<number> {
  const t = (): Exp<string> => text(dice, names, numbers, Math.max(0, depth - 1));
  const word = (): Exp<string> => quoted(dice.one(['a', 'E', 'or', 'AB', 'nd', 'x']));
  const signed = (): Exp<number> => literal(dice.chance(35) ? -dice.from(2, 20) : dice.from(3, 30));
  switch (dice.below(7)) {
    case 0: case 1: return textCall('strLen', t()) as Exp<number>;
    case 2: return textCall('strScan', t(), word(), position(dice, names, numbers, 1), signed()) as Exp<number>;
    case 3: return textCall('strFind', t(), word(), position(dice, names, numbers, 1), signed()) as Exp<number>;
    case 4: return textCall('strNFind', t(), word(), position(dice, names, numbers, 1), signed()) as Exp<number>;
    case 5: return textCall('char2Num', t(), position(dice, names, numbers, 1)) as Exp<number>;
    default: return infix(textCall('strLen', t()) as Exp<number>, '+', variable<number>(dice.one(numbers)), 4, (a, b) => a + b);
  }
}
/** Two texts are equal when they differ only in upper and lower case. Which of two texts is larger depends on a language, so that is not here. */
export function textTruth(dice: Dice, names: string[], numbers: string[], depth: number): Exp<boolean> {
  const t = (): Exp<string> => text(dice, names, numbers, Math.max(0, depth - 1));
  const word = (): Exp<string> => quoted(dice.one(['a', 'E', 'or', 'AB', 'nd', 'x']));
  switch (dice.below(6)) {
    case 0: return infix(t(), '==', t(), 3, same);
    case 1: return infix(t(), '!=', t(), 3, (a, b) => !same(a, b));
    case 2: {
      const pattern = dice.one(['*a*', '?e*', 'x*', '*d', '*o?', '???', '*n*n*']);
      return infix(t(), 'like', constant(`"${pattern}"`, pattern), 3, (a, b) => new RegExp(`^${b.replaceAll('*', '.*').replaceAll('?', '.')}$`, 'is').test(a));
    }
    default: return textCall(dice.one(['strContains', 'strStartsWith', 'strEndsWith']), t(), word()) as Exp<boolean>;
  }
}

// ---- dates, without the calendar of JavaScript

export interface Day {
  y: number;
  m: number;
  d: number;
}
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const lengthOf = (y: number, m: number): number => (m === 2 ? (isLeap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);
/** Days since 1 January 1900, counted one year and one month after the other. */
export function count({ y, m, d }: Day): number {
  let days = d - 1;
  for (let i = 1900; i < y; i++) days += isLeap(i) ? 366 : 365;
  for (let i = 1; i < m; i++) days += lengthOf(y, i);
  return days;
}
export function dayAt(days: number): Day {
  let [y, m] = [1900, 1];
  // The first and the last days of the calendar are another matter.
  if (days < 366 || days > 90_000) return unclear();
  for (; days >= (isLeap(y) ? 366 : 365); y++) days -= isLeap(y) ? 366 : 365;
  for (; days >= lengthOf(y, m); m++) days -= lengthOf(y, m);
  return { y, m, d: days + 1 };
}
export const months = (day: Day, n: number): Day => {
  const all = day.y * 12 + day.m - 1 + n;
  const [y, m] = [Math.floor(all / 12), (all % 12) + 1];
  return { y, m, d: Math.min(day.d, lengthOf(y, m)) };
};
/** 1 January 1900 was a Monday. */
export const weekday = (day: Day): number => (count(day) % 7) + 1;
const dayOfYear = (day: Day): number => count(day) - count({ y: day.y, m: 1, d: 1 }) + 1;
/** ISO 8601: a week belongs to the year of its Thursday. */
const week = (day: Day): number => {
  const thursday = dayAt(count(day) + 4 - weekday(day));
  return Math.ceil(dayOfYear(thursday) / 7);
};
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function date(dice: Dice, names: string[], numbers: string[], depth = 3): Exp<Day> {
  if (!depth || dice.chance(10)) return variable(dice.one(names));
  const d = (): Exp<Day> => date(dice, names, numbers, depth - 1);
  const n = (): Exp<number> => dateNumber(dice, names, numbers, depth - 1);
  const f = (name: string, calculate: (day: Day) => Day): Exp<Day> => call(name, [any(d())], calculate as never);
  switch (dice.below(13)) {
    case 0: case 1: return infix(d(), '+', n(), 4, (a, b) => dayAt(count(a) + b));
    case 2: return infix(d(), '-', n(), 4, (a, b) => dayAt(count(a) - b));
    case 3: return f('endMth', (a) => ({ ...a, d: lengthOf(a.y, a.m) }));
    case 4: return f('nextMth', (a) => months(a, 1));
    case 5: return f('prevMth', (a) => months(a, -1));
    case 6: return f('nextQtr', (a) => months(a, 3));
    case 7: return f('prevQtr', (a) => months(a, -3));
    case 8: return f('nextYr', (a) => months(a, 12));
    case 9: return f('prevYr', (a) => months(a, -12));
    case 10: {
      const [a, b] = [d(), d()];
      return { x: `mkDate(1, mthOfYr(${a.x}), year(${b.x}))`, p: 7, v: (e) => ({ d: 1, m: a.v(e).m, y: b.v(e).y }), n: a.n + b.n + 3 };
    }
    case 11: return call('num2Date', [any(infix(call('date2Num', [any(d())], count as never) as Exp<number>, '+', n(), 4, (a, b) => a + b))], dayAt as never);
    default: return choose(compared(dice, d(), d(), (a, b) => count(a) - count(b)), d(), d());
  }
}
export function dateNumber(dice: Dice, names: string[], numbers: string[], depth: number): Exp<number> {
  if (depth < 1) return variable(dice.one(numbers));
  const d = (): Exp<Day> => date(dice, names, numbers, depth - 1);
  const f = (name: string, calculate: (day: Day) => number): Exp<number> => call(name, [any(d())], calculate as never);
  switch (dice.below(9)) {
    case 0: return f('dayOfMth', (a) => a.d);
    case 1: return f('mthOfYr', (a) => a.m);
    case 2: return f('dayOfWk', weekday);
    case 3: return f('dayOfYr', dayOfYear);
    case 4: return f('wkOfYr', week);
    case 5: return infix(f('year', (a) => a.y), 'mod', literal(100), 5, (a, b) => a % b);
    case 6: case 7: return infix(d(), '-', d(), 4, (a, b) => count(a) - count(b));
    default: return variable(dice.one(numbers));
  }
}
/** The parts of a date in an order such as 321, which is year, month, day. */
export function written(dice: Dice, day: Exp<Day>): Exp<string> {
  const sequence = dice.one([123, 213, 321, 132, 312, 231]);
  const separators = Object.entries({ Hyphen: '-', Slash: '/', Dot: '.', Space: ' ', None: '' });
  const [[n1, s1], [n2, s2]] = [dice.one(separators), dice.one(separators)];
  const month = dice.one(['Digits2', 'Digits1or2', 'Short', 'Long']);
  const dayForm = dice.one(['Digits2', 'Digits1or2']);
  const yearForm = dice.one(['Digits4', 'Digits4', 'Digits2']);
  const two = (n: number): string => String(n).padStart(2, '0');
  return {
    x: `date2Str(${day.x}, ${sequence}, DateDay::${dayForm}, DateSeparator::${n1}, DateMonth::${month}, DateSeparator::${n2}, DateYear::${yearForm})`, p: 7, n: day.n + 1,
    v: (e) => {
      const { y, m, d } = day.v(e);
      const parts = [dayForm === 'Digits2' ? two(d) : String(d), { Digits2: two(m), Digits1or2: String(m), Short: MONTHS[m - 1].slice(0, 3), Long: MONTHS[m - 1] }[month]!, yearForm === 'Digits4' ? String(y) : two(y % 100)];
      const [a, b, c] = [...String(sequence)].map((i) => parts[+i - 1]);
      return a + s1 + b + s2 + c;
    },
  };
}

export const PAGES = {
  whole: `${LEARN}xpp-operator-precedence and xpp-operators; a number that gets too large: conformance`,
  real: `${LEARN}xpp-math-run-time-functions; a half goes away from zero: conformance`,
  text: `${LEARN}xpp-string-run-time-functions`,
  date: `${LEARN}xpp-date-run-time-functions; date2Str: xpp-conversion-run-time-functions`,
};
