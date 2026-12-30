// More of the second calculation: dates with a time, container functions inside of each other, and programs about the order in which
// things happen, about what is copied and what is shared, about arrays, about texts read letter by letter, and about parameters.

import { Dice, generate, LEARN, type Case } from './case.ts';
import { indent, made, type Made } from './second-programs.ts';
import { any, call, choose, compared, constant, count, date, dayAt, dateNumber, infix, lengthOf, literal, months, unclear, variable, type Day, type Exp } from './second-values.ts';
import type { Shape } from './second.ts';

// ---- a date with a time

/** The day, and the seconds since midnight. */
interface Moment extends Day {
  s: number;
}
const DAY = 86_400;
const seconds = (u: Moment): number => count(u) * DAY + u.s;
const momentAt = (all: number): Moment => ({ ...dayAt(Math.floor(all / DAY)), s: all % DAY });
const two = (n: number): string => String(n).padStart(2, '0');
const iso = (u: Moment): string => `${u.y}-${two(u.m)}-${two(u.d)}T${two(Math.floor(u.s / 3600))}:${two(Math.floor(u.s / 60) % 60)}:${two(u.s % 60)}`;
const util = (name: string, args: Exp<unknown>[], calculate: (...values: never[]) => unknown): Exp<never> => call(`DateTimeUtil::${name}`, args.map(any), calculate as never);

function moment(dice: Dice, depth = 3): Exp<Moment> {
  if (!depth || dice.chance(10)) return variable(dice.one(['u', 'w']));
  const u = (): Exp<Moment> => moment(dice, depth - 1);
  const n = (): Exp<number> => momentNumber(dice, depth - 1);
  switch (dice.below(10)) {
    case 0: return util('addSeconds', [u(), infix(n(), '*', literal(dice.from(7, 5000)), 5, (a, b) => a * b)], (a: Moment, k: number) => momentAt(seconds(a) + k)) as Exp<Moment>;
    case 1: return util('addMinutes', [u(), n()], (a: Moment, k: number) => momentAt(seconds(a) + k * 60)) as Exp<Moment>;
    case 2: return util('addHours', [u(), n()], (a: Moment, k: number) => momentAt(seconds(a) + k * 3600)) as Exp<Moment>;
    case 3: return util('addDays', [u(), n()], (a: Moment, k: number) => momentAt(seconds(a) + k * DAY)) as Exp<Moment>;
    case 4: return util('addMonths', [u(), n()], (a: Moment, k: number) => ({ ...months(a, k), s: a.s })) as Exp<Moment>;
    case 5: return util('addYears', [u(), infix(n(), 'mod', literal(20), 5, (a, b) => a % b || 0)], (a: Moment, k: number) => ({ ...months(a, k * 12), s: a.s })) as Exp<Moment>;
    case 6: case 7: return util('newDateTime', [util('date', [u()], (a: Moment) => a), util('time', [u()], (a: Moment) => a.s)], (d: Day, s: number) => ({ y: d.y, m: d.m, d: d.d, s })) as Exp<Moment>;
    case 8: return util('newDateTime', [date(dice, ['a'], ['n', 'k'], 1), constant('0', 0)], (d: Day, s: number) => ({ y: d.y, m: d.m, d: d.d, s })) as Exp<Moment>;
    default: return choose(compared(dice, u(), u(), (a, b) => seconds(a) - seconds(b)), u(), u());
  }
}
function momentNumber(dice: Dice, depth: number): Exp<number> {
  if (depth < 1 || dice.chance(30)) return variable(dice.one(['n', 'k']));
  const u = moment(dice, depth - 1);
  const part = (name: string, f: (a: Moment) => number): Exp<number> => util(name, [u], f) as Exp<number>;
  switch (dice.below(8)) {
    case 0: return part('year', (a) => a.y);
    case 1: return part('month', (a) => a.m);
    case 2: return part('day', (a) => a.d);
    case 3: return part('hour', (a) => Math.floor(a.s / 3600));
    case 4: return part('minute', (a) => Math.floor(a.s / 60) % 60);
    case 5: return part('second', (a) => a.s % 60);
    case 6: return part('time', (a) => a.s);
    default: return dateNumber(dice, ['a'], ['n', 'k'], 1);
  }
}
export const moments: Shape = {
  variables: 'utcdatetime u, w; date a; int n, k;', names: ['u', 'w', 'a', 'n', 'k'], source: `${LEARN}xpp-data-primitive (utcdatetime and DateTimeUtil); the calendar: ISO 8601`,
  row: (dice) => {
    const day = (): Day => {
      const [y, m] = [dice.one([1999, 2000, 2023, 2024, 2025, 2028]), dice.from(1, 12)];
      return { y, m, d: dice.chance(40) ? lengthOf(y, m) : dice.from(1, lengthOf(y, m)) };
    };
    const [u, w] = [0, 0].map((): Moment => ({ ...day(), s: dice.chance(20) ? DAY - 1 : dice.below(DAY) }));
    const a = day();
    const [n, k] = [dice.from(-30, 60), dice.from(0, 30)];
    return [[iso(u), u], [iso(w), w], [`${a.d}\\${a.m}\\${a.y}`, a], [String(n), n], [String(k), k]];
  },
  make: (dice) => {
    const kind = dice.below(10);
    if (kind < 6) return [moment(dice) as Exp<never>, (x) => `DateTimeUtil::toStr(${x})`, iso as never];
    if (kind < 8) return [util('getDifference', [moment(dice, 2), moment(dice, 2)], (a: Moment, b: Moment) => seconds(a) - seconds(b)), (x) => `int642Str(${x})`, String];
    return [momentNumber(dice, 3) as Exp<never>, (x) => `int2Str(${x})`, String];
  },
};

// ---- container functions inside of each other

type List = number[];
function list(dice: Dice, depth = 3): Exp<List> {
  if (!depth || dice.chance(10)) return dice.chance(85) ? variable(dice.one(['c', 'd'])) : constant('[7, 8]', [7, 8]);
  const c = (): Exp<List> => list(dice, depth - 1);
  const at = (): Exp<number> => place(dice, depth - 1);
  const v = (): Exp<number> => (dice.chance(50) ? literal(dice.from(1, 30)) : place(dice, depth - 1));
  const inside = (all: List, i: number, more = 0): void => void ((i < 1 || i > all.length + more) && unclear());
  switch (dice.below(9)) {
    case 0: case 1: return call('conIns', [any(c()), any(at()), any(v())], ((all: List, i: number, x: number) => (inside(all, i, 1), [...all.slice(0, i - 1), x, ...all.slice(i - 1)])) as never);
    case 2: return call('conIns', [any(c()), any(at()), any(v()), any(v())], ((all: List, i: number, x: number, y: number) => (inside(all, i, 1), [...all.slice(0, i - 1), x, y, ...all.slice(i - 1)])) as never);
    case 3: case 4: return call('conDel', [any(c()), any(at()), any(literal(dice.from(1, 2)))], ((all: List, i: number, k: number) => (inside(all, i), inside(all, i + k - 1), all.filter((_, j) => j < i - 1 || j >= i - 1 + k))) as never);
    case 5: return call('conPoke', [any(c()), any(at()), any(v())], ((all: List, i: number, x: number) => (inside(all, i), all.map((old, j) => (j === i - 1 ? x : old)))) as never);
    case 6: case 7: return infix(c(), '+', c(), 4, (a, b) => [...a, ...b]);
    default: return choose(compared(dice, place(dice, depth - 1), at(), (a, b) => a - b), c(), c());
  }
}
/** A number that comes from a container. */
function place(dice: Dice, depth: number): Exp<number> {
  if (depth < 1 || dice.chance(35)) return dice.chance(60) ? literal(dice.from(1, 4)) : variable('n');
  const c = list(dice, depth - 1);
  switch (dice.below(4)) {
    case 0: case 1: return call('conLen', [any(c)], ((all: List) => all.length) as never);
    case 2: return call('conFind', [any(c), any(literal(dice.from(1, 12)))], ((all: List, x: number) => all.indexOf(x) + 1) as never);
    default: return infix(call('conLen', [any(c)], ((all: List) => all.length) as never) as Exp<number>, '-', variable<number>('n'), 4, (a, b) => a - b);
  }
}
export const containerValues: Shape = {
  variables: 'container c, d; int n;', names: ['c', 'd', 'n'], source: `${LEARN}xpp-container-run-time-functions`,
  row: (dice) => {
    const [c, d] = [0, 0].map(() => Array.from({ length: dice.from(2, 6) }, () => dice.from(1, 12)));
    const n = dice.from(1, 3);
    return [[`[${c.join(', ')}]`, c], [`[${d.join(', ')}]`, d], [String(n), n]];
  },
  make: (dice) => (dice.chance(75) ? [list(dice, 4) as Exp<never>, (x) => `con2Str(${x}, " ")`, ((v: List) => v.join(' ')) as never] : [place(dice, 4) as Exp<never>, (x) => `int2Str(${x})`, String]),
};

// ---- the order in which things happen

type Log = string[];
interface Doing<T> {
  x: string;
  run(log: Log): T;
}
const ORDER = `${LEARN}xpp-operator-precedence: operators of the same row go from left to right, and && and || leave out their right side when the left one decides`;

/** Each value comes from a function that writes down its name, so that the messages show who was asked and when. */
function order(dice: Dice): Made {
  let next = 0;
  const name = (): string => String.fromCharCode(97 + (next++ % 26));
  const numeric = (depth: number): Doing<number> => {
    if (!depth || dice.chance(20)) {
      const [n, v] = [name(), dice.from(-3, 9)];
      return { x: `say("${n}", ${v})`, run: (log) => (log.push(n), v) };
    }
    const [a, b] = [numeric(depth - 1), numeric(depth - 1)];
    // No page tells in which order the values of a call are worked out, so no function gets two of them.
    switch (dice.below(5)) {
      case 0: case 1: return { x: `(${a.x} + ${b.x})`, run: (log) => a.run(log) + b.run(log) };
      case 2: return { x: `(${a.x} - ${b.x})`, run: (log) => a.run(log) - b.run(log) };
      case 3: return { x: `(${a.x} * ${b.x})`, run: (log) => a.run(log) * b.run(log) };
      default: {
        const t = truth(depth - 1);
        return { x: `(${t.x} ? ${a.x} : ${b.x})`, run: (log) => (t.run(log) ? a.run(log) : b.run(log)) };
      }
    }
  };
  const truth = (depth: number): Doing<boolean> => {
    if (!depth || dice.chance(15)) {
      const [n, v] = [name(), dice.chance(50)];
      return { x: `ask("${n}", ${v})`, run: (log) => (log.push(`${n}?`), v) };
    }
    if (dice.chance(20)) {
      const [a, b, op] = [numeric(depth - 1), numeric(depth - 1), dice.one(['<', '>', '=='])];
      return { x: `(${a.x} ${op} ${b.x})`, run: (log) => { const [l, r] = [a.run(log), b.run(log)]; return op === '<' ? l < r : op === '>' ? l > r : l === r; } };
    }
    if (dice.chance(15)) {
      const a = truth(depth - 1);
      return { x: `!${a.x}`, run: (log) => !a.run(log) };
    }
    const [a, b, isAnd] = [truth(depth - 1), truth(depth - 1), dice.chance(50)];
    return { x: `(${a.x} ${isAnd ? '&&' : '||'} ${b.x})`, run: (log) => (isAnd ? a.run(log) && b.run(log) : a.run(log) || b.run(log)) };
  };
  const lines: Doing<void>[] = Array.from({ length: dice.from(2, 4) }, () => {
    switch (dice.below(4)) {
      case 0: {
        const v = numeric(3);
        return { x: `n = ${v.x};\ninfo(int2Str(n));`, run: (log) => void log.push(String(v.run(log))) };
      }
      case 1: {
        const v = truth(3);
        return { x: `if (${v.x})\n{\n    info("yes");\n}\nelse\n{\n    info("no");\n}`, run: (log) => void log.push(v.run(log) ? 'yes' : 'no') };
      }
      case 2: {
        // The first value is asked for once, the condition before each round and once at the end.
        const [from, to] = [numeric(1), numeric(1)];
        return {
          x: `for (n = ${from.x}; n < ${to.x} && ask("on", n < 6); n += 2)\n{\n    info(int2Str(n));\n}`,
          run: (log) => { for (let n = from.run(log); n < to.run(log) && (log.push('on?'), n < 6); n += 2) log.push(String(n)); },
        };
      }
      default: {
        const [a, b, c] = [numeric(2), numeric(1), truth(1)];
        return { x: `n = ${a.x};\nwhile (n < ${b.x} && ${c.x})\n{\n    n += 5;\n}\ninfo(int2Str(n));`, run: (log) => { let n = a.run(log); let rounds = 0; while (n < b.run(log) && c.run(log) && rounds++ < 20) n += 5; log.push(String(n)); } };
      }
    }
  });
  const code = `int say(str name, int value)\n{\n    info(name);\n    return value;\n}\nboolean ask(str name, boolean value)\n{\n    info(name + "?");\n    return value;\n}\nint n;\n${lines.map((l) => l.x).join('\n')}`;
  const log: Log = [];
  lines.forEach((l) => l.run(log));
  return log.length < 6 || log.length > 200 ? undefined : made(ORDER, code, log);
}

// ---- what is copied and what is shared

interface Box {
  n: number;
  next: Box | null;
}
interface World {
  boxes: Record<'a' | 'b' | 'c', Box | null>;
  lists: Record<'p' | 'q', number[]>;
  containers: Record<'x' | 'y', number[]>;
  arrays: Record<'g' | 'h', number[]>;
}

/** Variables of a class, a List or an array stand for one thing that they share. A container and a number are copied. */
function sharing(dice: Dice): Made {
  const world: World = { boxes: { a: { n: 1, next: null }, b: { n: 2, next: null }, c: null }, lists: { p: [1], q: [2] }, containers: { x: [1], y: [2] }, arrays: { g: [0, 0, 0], h: [0, 0, 0] } };
  const B = ['a', 'b', 'c'] as const;
  const lines: string[] = [];
  const log: Log = [];
  const chain = (box: Box | null): string => {
    let text = '';
    for (let at = box, i = 0; at && i < 4; at = at.next, i++) text += `${at.n}>`;
    return text;
  };
  const show = (): void => {
    const [kind] = [dice.below(3)];
    const { boxes, lists, containers, arrays } = world;
    if (kind === 0) {
      lines.push('info(chain(a) + " " + chain(b) + " " + chain(c));');
      log.push(`${chain(boxes.a)} ${chain(boxes.b)} ${chain(boxes.c)}`);
    } else if (kind === 1) {
      lines.push('info(strFmt("%1 %2 %3 %4", p.elements(), q.elements(), con2Str(x), con2Str(y)));');
      log.push(`${lists.p.length} ${lists.q.length} ${containers.x.join(',')} ${containers.y.join(',')}`);
    } else {
      lines.push('info(strFmt("%1 %2 %3 | %4 %5 %6", g[1], g[2], g[3], h[1], h[2], h[3]));');
      log.push(`${arrays.g.join(' ')} | ${arrays.h.join(' ')}`);
    }
  };
  for (let i = dice.from(8, 13); i; i--) {
    const [one, other] = dice.some(B, 2);
    const v = dice.from(3, 40);
    const { boxes, lists, containers, arrays } = world;
    switch (dice.below(12)) {
      case 0: lines.push(`${one} = ${other};`); boxes[one] = boxes[other]; break;
      case 1: lines.push(`${one} = new CaseBox();`, `${one}.n = ${v};`); boxes[one] = { n: v, next: null }; break;
      case 2: lines.push(`if (${one})\n{\n    ${one}.n += ${v};\n}`); if (boxes[one]) boxes[one].n += v; break;
      case 3: lines.push(`if (${one})\n{\n    ${one}.next = ${other};\n}`); if (boxes[one]) boxes[one].next = boxes[other]; break;
      case 4: lines.push(`if (${one} && ${one}.next)\n{\n    ${one}.next.n++;\n    ${other} = ${one}.next;\n}`); if (boxes[one]?.next) { boxes[one].next.n++; boxes[other] = boxes[one].next; } break;
      case 5: {
        // The parameter gets another box, and the variable outside keeps its own.
        lines.push(`change(${one}, x, ${v});`);
        if (boxes[one]) boxes[one].n -= v;
        break;
      }
      case 6: lines.push('p = q;'); lists.p = lists.q; break;
      case 7: { const l = dice.one(['p', 'q'] as const); lines.push(`${l}.addEnd(${v});`); lists[l].push(v); break; }
      case 8: { const [l, r] = dice.some(['x', 'y'] as const, 2); lines.push(`${l} = ${r};`, `${l} += ${v};`); containers[l] = [...containers[r], v]; break; }
      case 9: { const k = dice.from(1, 3); const l = dice.one(['g', 'h'] as const); lines.push(`${l}[${k}] = ${v};`); arrays[l][k - 1] = v; break; }
      case 10: lines.push('h = g;'); arrays.h = arrays.g; break;
      default: lines.push(`info(${one} == ${other} ? "same" : "two");`); log.push(boxes[one] === boxes[other] ? 'same' : 'two');
    }
    if (dice.chance(45)) show();
  }
  show();
  const code = `str chain(CaseBox box)\n{\n    str text;\n    for (int i = 1; box && i <= 4; i++)\n    {\n        text += int2Str(box.n) + ">";\n        box = box.next;\n    }\n    return text;\n}
void change(CaseBox box, container list, int n)\n{\n    if (box)\n    {\n        box.n -= n;\n    }\n    list += n;\n    n = 0;\n    box = new CaseBox();\n    box.n = 99;\n}
class CaseBox\n{\n    public int n;\n    public CaseBox next;\n}
CaseBox a = new CaseBox(), b = new CaseBox(), c;\nList p = new List(Types::Integer), q = new List(Types::Integer);\ncontainer x = [1], y = [2];\nint g[3], h[3];\na.n = 1;\nb.n = 2;\np.addEnd(1);\nq.addEnd(2);\n${lines.join('\n')}`;
  return new Set(log).size < 4 ? undefined : made(`${LEARN}xpp-data-composite and xpp-classes-methods; parameters: xpp-cs-comparison`, code, log);
}

// ---- arrays

function arrays(dice: Dice): Made {
  const size = dice.from(5, 9);
  const a = Array.from({ length: size }, () => 0);
  const lines: string[] = [];
  const log: Log = [];
  const formula = dice.one<[string, (i: number) => number]>([['i * i mod 7', (i) => (i * i) % 7], ['(i * 5) mod 11 - 3', (i) => ((i * 5) % 11) - 3], ['i mod 2 == 0 ? i : -i', (i) => (i % 2 ? -i : i)], ['100 div i', (i) => Math.trunc(100 / i)], ['(i - 4) * (i - 4)', (i) => (i - 4) ** 2]]);
  lines.push(`for (i = 1; i <= dimOf(a); i++)\n{\n    a[i] = ${formula[0]};\n}`);
  a.forEach((_, i) => (a[i] = formula[1](i + 1)));
  const show = (): void => {
    lines.push('info(all(a));');
    log.push(a.join(' '));
  };
  const some = dice.some([
    (): void => { lines.push(`for (i = 1; i <= dimOf(a) div 2; i++)\n{\n    t = a[i];\n    a[i] = a[dimOf(a) + 1 - i];\n    a[dimOf(a) + 1 - i] = t;\n}`); a.reverse(); },
    (): void => { lines.push('for (i = 2; i <= dimOf(a); i++)\n{\n    a[i] += a[i - 1];\n}'); for (let i = 1; i < size; i++) a[i] += a[i - 1]; },
    (): void => { lines.push('for (i = dimOf(a); i >= 2; i--)\n{\n    a[i] -= a[i - 1];\n}'); for (let i = size - 1; i; i--) a[i] -= a[i - 1]; },
    (): void => { lines.push('t = a[1];\nfor (i = 1; i < dimOf(a); i++)\n{\n    a[i] = a[i + 1];\n}\na[dimOf(a)] = t;'); a.push(a.shift()!); },
    (): void => {
      const isDown = dice.chance(50);
      lines.push(`for (i = 1; i < dimOf(a); i++)\n{\n    for (k = 1; k <= dimOf(a) - i; k++)\n    {\n        if (a[k] ${isDown ? '<' : '>'} a[k + 1])\n        {\n            t = a[k];\n            a[k] = a[k + 1];\n            a[k + 1] = t;\n        }\n    }\n}`);
      a.sort((x, y) => (isDown ? y - x : x - y));
    },
    (): void => {
      lines.push('k = 1;\nfor (i = 2; i <= dimOf(a); i++)\n{\n    k = a[i] > a[k] ? i : k;\n}\ninfo(strFmt("%1 at %2", a[k], k));');
      const most = Math.max(...a);
      log.push(`${most} at ${a.indexOf(most) + 1}`);
    },
    (): void => { const v = dice.from(1, 4); lines.push(`for (i = 1; i <= dimOf(a); i += 2)\n{\n    a[i] = a[i] * ${v} + i;\n}`); for (let i = 0; i < size; i += 2) a[i] = a[i] * v + i + 1; },
    (): void => {
      const v = dice.from(0, 5);
      lines.push(`c = conNull();\nfor (i = 1; i <= dimOf(a); i++)\n{\n    if (a[i] <= ${v})\n    {\n        continue;\n    }\n    c += a[i];\n}\ninfo(strFmt("%1: %2", conLen(c), con2Str(c)));`);
      const more = a.filter((x) => x > v);
      log.push(`${more.length}: ${more.join(',')}`);
    },
    (): void => { lines.push(`b[${size + 2}] = 5;\nb[1] = a[1];\ninfo(strFmt("%1 %2 %3", b[1], b[2], b[${size + 2}]));`); log.push(`${a[0]} 0 5`); },
    (): void => { lines.push('t = 0;\nfor (i = 1; i <= dimOf(a); i++)\n{\n    for (k = i + 1; k <= dimOf(a); k++)\n    {\n        if (a[i] == a[k])\n        {\n            t++;\n        }\n    }\n}\ninfo(int2Str(t));'); log.push(String(a.flatMap((x, i) => a.slice(i + 1).filter((y) => x === y)).length)); },
    (): void => { lines.push('change(a);'); a[0] = -1; a[size - 1] *= 2; },
    (): void => { lines.push('a[0] = 0;\na[2] = 4;'); a.fill(0); a[1] = 4; },
  ], dice.from(2, 4));
  for (const s of some) {
    s();
    if (dice.chance(60)) show();
  }
  show();
  const code = `str all(int list[])\n{\n    str text;\n    for (int at = 1; at <= dimOf(list); at++)\n    {\n        text += (at == 1 ? "" : " ") + int2Str(list[at]);\n    }\n    return text;\n}\nvoid change(int list[])\n{\n    list[1] = -1;\n    list[dimOf(list)] *= 2;\n}\nint a[${size}], b[];\nint i, k, t;\ncontainer c;\n${lines.join('\n')}`;
  return made(`${LEARN}xpp-data-composite: arrays start at 1, element 0 empties them, and another variable shares them`, code, log);
}

// ---- a text, letter by letter

const TEXTS = ['Order 2024 from Oslo', 'aabbbbccd', 'one  two three', 'X++ is fun, 365 days', 'Mississippi', '12 apples and 7 pears', 'level up', 'A-B-C 9'];
interface Reader {
  declare: string;
  /** In the loop. "z" is the letter, "at" its place. */
  step: string;
  show: string;
  run(letters: string[]): string;
}
const isOne = (chars: string) => (c: string): boolean => chars.includes(c.toLowerCase());
const READERS: ((dice: Dice) => Reader)[] = [
  (dice) => (([chars]) => ({ declare: 'int hits;', step: `if (strScan("${chars}", z, 1, ${chars.length}))\n{\n    hits++;\n}`, show: 'int2Str(hits)', run: (l) => String(l.filter(isOne(chars)).length) }))([dice.one(['aeiou', '0123456789', 'aeiou ', 'spr'])]),
  () => ({ declare: 'str turned;', step: 'turned = z + turned;', show: 'turned', run: (l) => [...l].reverse().join('') }),
  () => ({ declare: 'str wave;', step: 'wave += at mod 2 == 1 ? strUpr(z) : strLwr(z);', show: 'wave', run: () => '' }),
  () => ({
    declare: 'str last; int inRow, most;', step: 'inRow = z == last ? inRow + 1 : 1;\nmost = max(most, inRow);\nlast = z;', show: 'int2Str(most)',
    run: (l) => { let [row, most] = [0, 0]; l.forEach((c, i) => { row = i && l[i - 1].toLowerCase() === c.toLowerCase() ? row + 1 : 1; most = Math.max(most, row); }); return String(most); },
  }),
  () => ({ declare: 'int digits;', step: 'if (z >= "0" && z <= "9")\n{\n    digits += str2Int(z);\n}', show: 'int2Str(digits)', run: (l) => String(l.filter((c) => /\d/.test(c)).reduce((n, c) => n + Number(c), 0)) }),
  () => ({
    declare: 'boolean inWord; int words;', step: 'if (z == " ")\n{\n    inWord = false;\n}\nelse if (!inWord)\n{\n    inWord = true;\n    words++;\n}', show: 'int2Str(words)',
    run: (l) => String(l.join('').split(' ').filter(Boolean).length),
  }),
  () => ({ declare: 'str single;', step: 'if (strLen(single) == 0 || subStr(single, strLen(single), 1) != z)\n{\n    single += z;\n}', show: 'single', run: (l) => l.filter((c, i) => !i || l[i - 1].toLowerCase() !== c.toLowerCase()).join('') }),
  (dice) => (([by]) => ({
    declare: 'str secret; int code;', step: `code = char2Num(z, 1);\nif (code >= 97 && code <= 122)\n{\n    code = 97 + (code - 97 + ${by}) mod 26;\n}\nsecret += num2Char(code);`, show: 'secret',
    run: (l) => l.map((c) => (/[a-z]/.test(c) ? String.fromCharCode(97 + ((c.charCodeAt(0) - 97 + by) % 26)) : c)).join(''),
  }))([dice.from(1, 13)]),
  () => ({
    declare: 'int number, sum;', step: 'if (strScan("0123456789", z, 1, 10))\n{\n    number = number * 10 + str2Int(z);\n}\nelse\n{\n    sum += number;\n    number = 0;\n}', show: 'int2Str(sum + number)',
    run: (l) => String((l.join('').match(/\d+/g) ?? []).reduce((n, d) => n + Number(d), 0)),
  }),
  () => ({
    declare: 'Map counts = new Map(Types::Integer, Types::Integer); int key; MapEnumerator each; str pairs;', step: 'key = char2Num(strUpr(z), 1);\ncounts.insert(key, counts.exists(key) ? counts.lookup(key) + 1 : 1);',
    show: 'often(counts)', run: (l) => { const all = new Map<number, number>(); for (const c of l) all.set(c.toUpperCase().charCodeAt(0), (all.get(c.toUpperCase().charCodeAt(0)) ?? 0) + 1); return [...all].sort(([a], [b]) => a - b).filter(([, n]) => n > 1).map(([k, n]) => `${String.fromCharCode(k)}${n}`).join(' '); },
  }),
  (dice) => (([to]) => ({ declare: 'str kept;', step: `kept += strScan(" -,", z, 1, 3) ? "${to}" : z;`, show: 'kept', run: (l) => l.map((c) => (' -,'.includes(c) ? to : c)).join('') }))([dice.one(['_', '', '. '])]),
  () => ({ declare: 'int checksum;', step: 'checksum = (checksum * 31 + char2Num(z, 1)) mod 9973;', show: 'int2Str(checksum)', run: (l) => String(l.reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 0)) }),
];

function reading(dice: Dice): Made {
  const readers = dice.some(READERS, dice.from(2, 3)).map((r) => r(dice));
  const isBack = dice.chance(35);
  const skip = dice.one<[string, (c: string, at: number) => boolean] | undefined>([undefined, undefined, ['z == " "', (c) => c === ' '], ['at mod 3 == 0', (_, at) => at % 3 === 0]]);
  const texts = dice.some(TEXTS, 3);
  const step = [`z = subStr(s, at, 1);`, ...(skip ? [`if (${skip[0]})\n{\n    continue;\n}`] : []), ...readers.map((r) => r.step)].join('\n');
  const loop = isBack ? 'for (int at = strLen(s); at >= 1; at--)' : 'for (int at = 1; at <= strLen(s); at++)';
  const often = readers.some((r) => r.show === 'often(counts)') ? 'str often(Map counts)\n{\n    MapEnumerator each = counts.getEnumerator();\n    str pairs;\n    while (each.moveNext())\n    {\n        if (each.currentValue() > 1)\n        {\n            pairs += (pairs ? " " : "") + num2Char(each.currentKey()) + int2Str(each.currentValue());\n        }\n    }\n    return pairs;\n}\n' : '';
  const code = `${often}void read(str s)\n{\n    str z;\n${indent(readers.map((r) => r.declare).join('\n'))}\n    ${loop}\n    {\n${indent(indent(step))}\n    }\n    info(${readers.map((r) => r.show).join(' + "|" + ')});\n}\n${texts.map((t) => `read("${t}");`).join('\n')}`;
  const expected = texts.map((t) => {
    const letters = [...t].map((c, i): [string, number] => [c, i + 1]);
    if (isBack) letters.reverse();
    const left = letters.filter(([c, at]) => !skip?.[1](c, at));
    // Big and small letters by the place in the text, not by the place in the loop.
    return readers.map((r) => (r.show === 'wave' ? left.map(([c, at]) => (at % 2 ? c.toUpperCase() : c.toLowerCase())).join('') : r.run(left.map(([c]) => c)))).join('|');
  });
  return made(`${LEARN}xpp-string-run-time-functions and xpp-loops`, code, expected);
}

// ---- parameters with a value of their own, and functions that call themselves

function parameters(dice: Dice): Made {
  const texts: string[] = [];
  const calls: string[] = [];
  const log: Log = [];
  type Fn = (...values: number[]) => number;
  const known: { name: string; least: number; most: number; run: Fn }[] = [];
  const op = (): [string, (a: number, b: number) => number] => dice.one([['+', (a, b) => a + b], ['-', (a, b) => a - b], ['*', (a, b) => a * b]]);
  for (let i = 1; i <= dice.from(2, 3); i++) {
    const name = `f${i}`;
    if (dice.chance(45)) {
      // Calls itself with a smaller number.
      const [by, stop] = [dice.from(1, 2), dice.from(0, 2)];
      const [[sign, f], back] = [op(), dice.from(1, 5)];
      const twice = dice.chance(35);
      texts.push(`int ${name}(int n, int depth = 1)\n{\n    if (n <= ${stop})\n    {\n        return depth + ${back};\n    }\n    return ${twice ? `${name}(n - ${by + 1}) + ` : ''}${name}(n - ${by}, depth + 1) ${sign} n;\n}`);
      const run = (n: number, depth = 1): number => (n <= stop ? depth + back : (twice ? run(n - by - 1) : 0) + f(run(n - by, depth + 1), n));
      // "a + b * n" is no sum of two parts, so the last operator goes over the whole.
      if (twice && sign === '*') texts[texts.length - 1] = texts[texts.length - 1].replace(`${name}(n - ${by}, depth + 1) * n`, `(${name}(n - ${by}, depth + 1) * n)`);
      known.push({ name, least: 1, most: 2, run: run as Fn });
    } else {
      const [[s1, f1], [s2, f2], [s3, f3]] = [op(), op(), op()];
      const [k, m] = [dice.from(2, 5), dice.from(10, 50)];
      const inner = known.length && dice.chance(50) ? dice.one(known) : undefined;
      const asks = dice.chance(50);
      texts.push(`int ${name}(int a, int b = a ${s1} ${k}, int c = ${inner ? `${inner.name}(b mod 5)` : `b ${s2} a`})\n{\n    ${asks ? `if (prmIsDefault(c))\n    {\n        return a ${s3} b + ${m};\n    }\n    ` : ''}return a + b * 2 + c * 3;\n}`);
      known.push({
        name, least: 1, most: 3,
        run: (a, b_, c_) => {
          const b = b_ ?? f1(a, k);
          const c = c_ ?? (inner ? inner.run(b % 5 || 0) : f2(b, a));
          return asks && c_ === undefined ? f3(a, b) + m : a + b * 2 + c * 3;
        },
      });
    }
  }
  for (const f of known) {
    for (let n = f.least; n <= f.most; n++) {
      const values = Array.from({ length: n }, () => dice.from(1, 7));
      calls.push(`info(int2Str(${f.name}(${values.join(', ')})));`);
      const value = f.run(...values);
      if (Math.abs(value) > 1e8) return undefined;
      log.push(String(value));
    }
  }
  return made(`${LEARN}xpp-classes-methods (optional parameters and prmIsDefault); a default that reads an earlier parameter: github.com/TrudAX/XppTools`, `${texts.join('\n')}\n${calls.join('\n')}`, log);
}

export const morePrograms = (): Case[] => [
  ...generate('order', 70, order), ...generate('sharing', 60, sharing), ...generate('array', 50, arrays), ...generate('reading', 55, reading), ...generate('parameter', 55, parameters),
];
