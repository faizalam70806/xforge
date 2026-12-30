// Whole programs that are made at random, and what they do by a second and simple calculation.
// Each statement is made twice at once: as X++ text, and as a small function that does the same in JavaScript.

import { compare, generate, LEARN, type Case, type Dice } from './case.ts';

export type Made = Omit<Case, 'id'> | undefined;
const CLASSES = `${LEARN}xpp-data-collection`;
export const indent = (text: string): string => text.replace(/^(?=.)/gm, '    ');
export const made = (source: string, code: string, expected: string[]): Made => (new Set(expected).size < 2 ? undefined : { source, code, check: () => compare(code, expected) });

// ---- containers

type Item = number | string | Item[];
const literal = (v: Item): string => (Array.isArray(v) ? `[${v.map(literal).join(', ')}]` : typeof v === 'string' ? `"${v}"` : String(v));
const shown = (v: Item): string => (Array.isArray(v) ? `[${v.map(shown).join(' ')}]` : String(v));
/** Shows a container with only conLen, conPeek and typeOf. */
const SHOW = `str show(container c)
{
    str s = "[";
    for (int at = 1; at <= conLen(c); at++)
    {
        s += (at > 1 ? " " : "") + (typeOf(conPeek(c, at)) == Types::Container ? show(conPeek(c, at)) : strFmt("%1", conPeek(c, at)));
    }
    return s + "]";
}
`;
const item = (dice: Dice, deep = true): Item => (deep && dice.chance(18) ? Array.from({ length: dice.from(1, 3) }, () => item(dice, false)) : dice.chance(60) ? dice.from(1, 30) : dice.one(['red', 'blue', 'green', 'gold', 'grey']));

function containers(dice: Dice): Made {
  const names = ['c', 'd'];
  const values: Record<string, Item[]> = { c: Array.from({ length: dice.from(2, 5) }, () => item(dice)), d: Array.from({ length: dice.from(1, 3) }, () => item(dice)) };
  const lines = names.map((n) => `container ${n} = ${literal(values[n])};`);
  const expected: string[] = [];
  const say = (x: string, v: string | number): void => {
    lines.push(`info(${x});`);
    expected.push(String(v));
  };
  for (let i = dice.from(6, 11); i; i--) {
    const name = dice.one(names);
    const other = names.find((n) => n !== name)!;
    const now = values[name];
    const at = dice.from(1, Math.max(1, now.length));
    const news = Array.from({ length: dice.from(1, 2) }, () => item(dice));
    const list = news.map(literal).join(', ');
    switch (dice.below(11)) {
      case 0:
        lines.push(`${name} = conIns(${name}, ${at}, ${list});`);
        values[name] = [...now.slice(0, at - 1), ...news, ...now.slice(at - 1)];
        break;
      case 1: {
        const count = dice.from(1, 2);
        if (now.length < at + count - 1) continue;
        lines.push(`${name} = conDel(${name}, ${at}, ${count});`);
        values[name] = now.filter((_, j) => j < at - 1 || j >= at - 1 + count);
        break;
      }
      case 2:
        if (now.length < at + news.length - 1) continue;
        lines.push(`${name} = conPoke(${name}, ${at}, ${list});`);
        values[name] = now.map((v, j) => news[j - at + 1] ?? v);
        break;
      case 3:
        lines.push(`${name} += ${literal(news[0])};`);
        // A container that is added gives its elements.
        values[name] = [...now, ...(Array.isArray(news[0]) ? news[0] : [news[0]])];
        break;
      case 4:
        lines.push(`${name} = ${other} + ${name};`);
        values[name] = [...values[other], ...now];
        break;
      case 5:
        // A copy: later changes of one do not touch the other.
        lines.push(`${name} = ${other};`);
        values[name] = values[other];
        break;
      case 6: {
        const v = dice.chance(70) && now.length ? dice.one(now) : dice.from(1, 30);
        if (Array.isArray(v)) continue;
        say(`strFmt("%1", conFind(${name}, ${literal(v)}))`, now.indexOf(v) + 1);
        break;
      }
      case 7:
        lines.push(`${name} = conIns(${name}, conLen(${name}) + 1, ${other});`);
        values[name] = [...now, values[other]];
        break;
      case 8:
        if (now.length < 2) continue;
        lines.push(`${name} = conIns(conDel(${name}, conLen(${name}), 1), 1, conPeek(${name}, conLen(${name})));`);
        values[name] = [now.at(-1)!, ...now.slice(0, -1)];
        break;
      case 9:
        say(`strFmt("%1 %2", conLen(${name}), ${name} == ${other} ? "same" : "other")`, `${now.length} ${JSON.stringify(now) === JSON.stringify(values[other]) ? 'same' : 'other'}`);
        break;
      default:
        say(`show(${name})`, shown(now));
    }
  }
  for (const n of names) say(`show(${n})`, shown(values[n]));
  return made(`${LEARN}xpp-container-run-time-functions and xpp-data-composite`, `${SHOW}${lines.join('\n')}`, expected);
}

// ---- List, Set, Map and Array

function collections(dice: Dice): Made {
  const isText = dice.chance(40);
  const type = isText ? 'Types::String' : 'Types::Integer';
  const key = (): number | string => (isText ? dice.one(['ant', 'bee', 'cow', 'dog', 'eel', 'fox', 'gnu', 'hen']) : dice.from(-5, 25));
  const lit = (v: number | string): string => (isText ? `"${v}"` : String(v));
  const sorted = <T extends number | string>(all: Iterable<T>): T[] => [...all].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const list: (number | string)[] = [];
  let set = new Set<number | string>();
  const other = new Set<number | string>([key(), key(), key()]);
  const map = new Map<number | string, number>();
  const lines = [
    `List l = new List(${type});`, `Set s = new Set(${type});`, `Set t = new Set(${type});`, `Map m = new Map(${type}, Types::Integer);`,
    'ListEnumerator le; SetEnumerator se; MapEnumerator me; str line; int n;', ...[...other].map((v) => `t.add(${lit(v)});`),
  ];
  const expected: string[] = [];
  const say = (x: string, v: string | number): void => {
    lines.push(`info(${x});`);
    expected.push(String(v));
  };
  const walk = (enumerator: string, from: string, show: string, all: string): void => {
    lines.push(`line = "";\n${enumerator} = ${from}.getEnumerator();\nwhile (${enumerator}.moveNext())\n{\n    line += strFmt(${show}) + ",";\n}`);
    say('line', all);
  };
  const seen = { l: () => walk('le', 'l', '"%1", le.current()', list.map((v) => `${v},`).join('')), s: () => walk('se', 's', '"%1", se.current()', sorted(set).map((v) => `${v},`).join('')), m: () => walk('me', 'm', '"%1=%2", me.currentKey(), me.currentValue()', sorted(map.keys()).map((k) => `${k}=${map.get(k)},`).join('')) };
  for (let i = dice.from(12, 18); i; i--) {
    const v = key();
    switch (dice.below(17)) {
      case 0: case 1: lines.push(`l.addEnd(${lit(v)});`); list.push(v); break;
      case 2: lines.push(`l.addStart(${lit(v)});`); list.unshift(v); break;
      case 3: case 4: case 5: lines.push(`s.add(${lit(v)});`); set.add(v); break;
      case 6: lines.push(`s.remove(${lit(v)});`); set.delete(v); break;
      case 7: say(`s.in(${lit(v)}) ? "in" : "out"`, set.has(v) ? 'in' : 'out'); break;
      case 8: case 9: case 10: { const n = dice.from(1, 99); lines.push(`m.insert(${lit(v)}, ${n});`); map.set(v, n); break; }
      case 11: lines.push(`m.remove(${lit(v)});`); map.delete(v); break;
      case 12: lines.push(`if (m.exists(${lit(v)}))\n{\n    n = m.lookup(${lit(v)});\n    m.insert(${lit(v)}, n + 1);\n}\nelse\n{\n    m.insert(${lit(v)}, 1);\n}`); map.set(v, (map.get(v) ?? 0) + 1); break;
      case 13: say('strFmt("%1 %2 %3", l.elements(), s.elements(), m.elements())', `${list.length} ${set.size} ${map.size}`); break;
      case 14: {
        const [name, f] = dice.one<[string, (a: Set<number | string>) => (number | string)[]]>([['union', (a) => [...a, ...other]], ['intersection', (a) => [...a].filter((x) => other.has(x))], ['difference', (a) => [...a].filter((x) => !other.has(x))]]);
        lines.push(`s = Set::${name}(s, t);`);
        set = new Set(f(set));
        break;
      }
      default: dice.one(Object.values(seen))();
    }
  }
  seen.l(); seen.s(); seen.m();
  return made(`${CLASSES}; a Set and a Map give their values in order: API reference of Set and Map`, lines.join('\n'), expected);
}

// ---- statements

type Vars = Record<string, number>;
type Signal = 'break' | 'continue' | 'return' | undefined;
interface Step {
  x: string;
  run(vars: Vars, log: string[]): Signal;
}
interface Num {
  x: string;
  v(vars: Vars): number;
}
const VARS = ['a', 'b', 'c', 'd'];
class TooFar extends Error {}

function num(dice: Dice, depth = 2): Num {
  if (!depth || dice.chance(30)) {
    if (dice.chance(65)) return (([n]) => ({ x: n, v: (e: Vars) => e[n] }))([dice.one(VARS)]);
    const n = dice.from(0, 9);
    return { x: String(n), v: () => n };
  }
  const [a, b] = [num(dice, depth - 1), num(dice, depth - 1)];
  const by = dice.from(2, 7);
  switch (dice.below(7)) {
    case 0: case 1: return { x: `(${a.x} + ${b.x})`, v: (e) => a.v(e) + b.v(e) };
    case 2: case 3: return { x: `(${a.x} - ${b.x})`, v: (e) => a.v(e) - b.v(e) };
    case 4: return { x: `(${a.x} * ${b.x})`, v: (e) => a.v(e) * b.v(e) };
    case 5: return { x: `(${a.x} mod ${by})`, v: (e) => a.v(e) % by || 0 };
    default: return { x: `(${a.x} div ${by})`, v: (e) => Math.trunc(a.v(e) / by) || 0 };
  }
}
function test(dice: Dice, depth = 1): { x: string; v(e: Vars): boolean } {
  if (depth && dice.chance(30)) {
    const [a, b, isAnd] = [test(dice, 0), test(dice, 0), dice.chance(50)];
    return { x: `${a.x} ${isAnd ? '&&' : '||'} ${b.x}`, v: (e) => (isAnd ? a.v(e) && b.v(e) : a.v(e) || b.v(e)) };
  }
  const [a, b] = [num(dice, 1), num(dice, 1)];
  const op = dice.one(['<', '>', '==', '!=', '<=', '>=']);
  return { x: `${a.x} ${op} ${b.x}`, v: (e) => (([l, r]) => ({ '<': l < r, '>': l > r, '==': l === r, '!=': l !== r, '<=': l <= r, '>=': l >= r })[op]!)([a.v(e), b.v(e)]) };
}

interface Place {
  depth: number;
  /** In a loop, break and continue are possible. A switch inside of a loop takes the break. */
  loop?: 'loop' | 'switch';
  /** For the counters of the loops. */
  names: { next: number };
  functions: { name: string; run(x: number, y: number, log: string[]): number }[];
}

const block = (steps: Step[]): Step => ({
  x: `{\n${indent(steps.map((s) => s.x).join('\n'))}\n}`,
  run: (vars, log) => {
    for (const s of steps) {
      const signal = s.run(vars, log);
      if (signal) return signal;
    }
    return undefined;
  },
});
const set = (vars: Vars, name: string, value: number): undefined => {
  // Large values are the matter of other cases.
  if (Math.abs(value) > 1e8) throw new TooFar();
  vars[name] = value;
};

function statement(dice: Dice, at: Place): Step {
  const inner = (more: Partial<Place> = {}, count = dice.from(1, 3)): Step => block(Array.from({ length: count }, () => statement(dice, { ...at, depth: at.depth - 1, ...more })));
  const name = dice.one(VARS);
  if (!at.depth || dice.chance(40)) {
    const value = num(dice);
    switch (dice.below(at.loop ? 9 : 7)) {
      case 0: case 1: return { x: `${name} = ${value.x};`, run: (e) => set(e, name, value.v(e)) };
      case 2: {
        const isPlus = dice.chance(60);
        return { x: `${name} ${isPlus ? '+=' : '-='} ${value.x};`, run: (e) => set(e, name, e[name] + (isPlus ? 1 : -1) * value.v(e)) };
      }
      case 3: return dice.chance(50) ? { x: `${name}++;`, run: (e) => set(e, name, e[name] + 1) } : { x: `--${name};`, run: (e) => set(e, name, e[name] - 1) };
      case 4: {
        if (!at.functions.length) return { x: `info(int2Str(${name}));`, run: (e, log) => void log.push(String(e[name])) };
        const [f, a, b] = [dice.one(at.functions), num(dice, 1), num(dice, 1)];
        return { x: `${name} = ${f.name}(${a.x}, ${b.x});`, run: (e, log) => set(e, name, f.run(a.v(e), b.v(e), log)) };
      }
      case 5: case 6: return { x: `info(strFmt("%1 %2", ${name}, ${value.x}));`, run: (e, log) => void log.push(`${e[name]} ${value.v(e)}`) };
      default: {
        const t = test(dice);
        const word = at.loop === 'loop' && dice.chance(50) ? 'break' : 'continue';
        return { x: `if (${t.x})\n{\n    ${word};\n}`, run: (e) => (t.v(e) ? word : undefined) };
      }
    }
  }
  const counter = `i${at.names.next++}`;
  const most = dice.from(2, 5);
  /** Runs the body until it says no. */
  const loop = (body: Step, e: Vars, log: string[], goesOn: () => boolean, next: () => void, isFirstFree = false): Signal => {
    for (let n = 0; (isFirstFree && !n) || goesOn(); n++) {
      if (n > 200 || log.length > 400) throw new TooFar();
      const signal = body.run(e, log);
      if (signal === 'break') break;
      if (signal === 'return') return signal;
      next();
    }
    return undefined;
  };
  switch (dice.below(7)) {
    case 0: case 1: {
      const [t, yes, no] = [test(dice), inner(), dice.chance(60) ? inner() : undefined];
      return { x: `if (${t.x})\n${yes.x}${no ? `\nelse\n${no.x}` : ''}`, run: (e, log) => (t.v(e) ? yes.run(e, log) : no?.run(e, log)) };
    }
    case 2: {
      const body = inner({ loop: 'loop' });
      const by = dice.from(1, 2);
      return { x: `for (int ${counter} = 0; ${counter} < ${most * by}; ${counter} += ${by})\n${body.x.replace(/^\{/, `{\n    ${name} += ${counter};`)}`, run: (e, log) => (({ all }) => loop({ x: '', run: (v, l) => { set(v, name, v[name] + all.i); return body.run(v, l); } }, e, log, () => all.i < most * by, () => void (all.i += by)))({ all: { i: 0 } }) };
    }
    case 3: {
      // The counter goes up first, so that "continue" cannot hold the loop.
      const [t, body] = [test(dice, 0), inner({ loop: 'loop' })];
      return { x: `int ${counter} = 0;\nwhile (${t.x} && ${counter} < ${most})\n${body.x.replace(/^\{/, `{\n    ${counter}++;`)}`, run: (e, log) => (({ all }) => loop({ x: '', run: (v, l) => { all.i++; return body.run(v, l); } }, e, log, () => t.v(e) && all.i < most, () => undefined))({ all: { i: 0 } }) };
    }
    case 4: {
      const [t, body] = [test(dice, 0), inner({ loop: 'loop' })];
      return { x: `int ${counter} = 0;\ndo\n${body.x.replace(/^\{/, `{\n    ${counter}++;`)}\nwhile (${t.x} && ${counter} < ${most});`, run: (e, log) => (({ all }) => loop({ x: '', run: (v, l) => { all.i++; return body.run(v, l); } }, e, log, () => t.v(e) && all.i < most, () => undefined, true))({ all: { i: 0 } }) };
    }
    default: {
      const of = num(dice, 1);
      const cases = [0, 1, 2].slice(0, dice.from(2, 3)).map((n) => ({ values: n === 1 && dice.chance(50) ? [1, 4] : [n], body: inner({ loop: at.loop && 'switch' }, dice.from(1, 2)), ends: dice.chance(75) }));
      const other = inner({ loop: at.loop && 'switch' }, 1);
      const inside = (s: Step): string => s.x.replace(/^\{\n|\n\}$/g, '');
      return {
        x: `switch (${of.x} mod 5)\n{\n${cases.map((c) => `    case ${c.values.join(', ')}:\n${indent(inside(c.body))}${c.ends ? '\n        break;' : ''}`).join('\n')}\n    default:\n${indent(inside(other))}\n}`,
        run: (e, log) => {
          const value = of.v(e) % 5 || 0;
          const from = cases.findIndex((c) => c.values.includes(value));
          // Without a break, the next case follows.
          for (let i = from < 0 ? cases.length : from; i <= cases.length; i++) {
            const signal = (cases[i]?.body ?? other).run(e, log);
            if (signal) return signal === 'break' ? undefined : signal;
            if (cases[i]?.ends) return undefined;
          }
          return undefined;
        },
      };
    }
  }
}

function statements(dice: Dice): Made {
  const functions: Place['functions'] = [];
  const texts: string[] = [];
  for (let i = dice.from(0, 2); i; i--) {
    const name = `f${functions.length + 1}`;
    const names = { next: 1 };
    const known = [...functions];
    const [body, back] = [Array.from({ length: dice.from(1, 3) }, () => statement(dice, { depth: 1, names, functions: known })), num(dice)];
    // The parameters are a and b, the function has a c and a d of its own.
    texts.push(`int ${name}(int a, int b)\n{\n    int c = 1, d = 2;\n${indent(body.map((s) => s.x).join('\n'))}\n    return ${back.x};\n}`);
    functions.push({ name, run: (a, b, log) => { const vars = { a, b, c: 1, d: 2 }; block(body).run(vars, log); return back.v(vars); } });
  }
  const names = { next: 1 };
  const steps = Array.from({ length: dice.from(3, 5) }, () => statement(dice, { depth: 3, names, functions }));
  const vars: Vars = { a: dice.from(0, 9), b: dice.from(-5, 5), c: dice.from(0, 20), d: 0 };
  const code = `${texts.map((t) => `${t}\n`).join('')}int a = ${vars.a}, b = ${vars.b}, c = ${vars.c}, d;\n${steps.map((s) => s.x).join('\n')}\ninfo(strFmt("%1 %2 %3 %4", a, b, c, d));`;
  const expected: string[] = [];
  try {
    block(steps).run(vars, expected);
  } catch (e) {
    if (e instanceof TooFar) return undefined;
    throw e;
  }
  expected.push(`${vars.a} ${vars.b} ${vars.c} ${vars.d}`);
  if (expected.length < 3 || (code.match(/\b(for|while|switch|if)\b/g) ?? []).length < 3) return undefined;
  return made(`${LEARN}xpp-loops and xpp-conditional`, code, expected);
}

// ---- classes

interface Kid {
  name: string;
  base?: Kid;
  /** What each method gives back, for an object of any class below. */
  methods: Record<string, { x: string; run(self: Thing, x: number): number }>;
  /** What the constructor hands to the one above, and what it keeps. */
  up: number;
  keeps: number;
}
interface Thing {
  kid: Kid;
  fields: Record<string, number>;
}
const find = (kid: Kid | undefined, method: string): Kid['methods'][string] | undefined => (kid ? kid.methods[method] ?? find(kid.base, method) : undefined);

function classes(dice: Dice): Made {
  const kids: Kid[] = [];
  const count = dice.from(3, 4);
  for (let i = 0; i < count; i++) {
    // Not always one below the other: two classes can have the same one above them.
    const base = i ? kids[dice.chance(75) ? i - 1 : dice.below(i)] : undefined;
    const kid: Kid = { name: `K${i}`, base, methods: {}, up: dice.from(1, 5), keeps: dice.from(2, 4) };
    // f may call g and h, g may call h, so nothing goes round in circles.
    for (const [at, name] of ['f', 'g', 'h'].entries()) {
      if (i && !dice.chance(55)) continue;
      const terms: { x: string; run(self: Thing, x: number): number }[] = [{ x: 'x', run: (_, x) => x }];
      const n = dice.from(1, 9);
      const parts = dice.some([
        { x: `v${i}`, run: (self: Thing) => self.fields[`v${i}`] },
        { x: String(n), run: () => n },
        ...(base ? [{ x: `super(x + ${n})`, run: (self: Thing, x: number) => find(base, name)!.run(self, x + n) }, { x: `super(x)`, run: (self: Thing, x: number) => find(base, name)!.run(self, x) }] : []),
        ...['f', 'g', 'h'].slice(at + 1).map((m) => ({ x: `this.${m}(x - ${n})`, run: (self: Thing, x: number) => find(self.kid, m)!.run(self, x - n) })),
      ], dice.from(1, 3));
      terms.push(...parts);
      const signs = terms.map((_, j) => (j && dice.chance(35) ? -1 : 1));
      const times = dice.from(1, 2);
      kid.methods[name] = {
        x: `return ${times === 1 ? '' : `${times} * (`}${terms.map((t, j) => `${j ? (signs[j] < 0 ? ' - ' : ' + ') : ''}${t.x}`).join('')}${times === 1 ? '' : ')'};`,
        run: (self, x) => times * terms.reduce((sum, t, j) => sum + signs[j] * t.run(self, x), 0),
      };
    }
    kids.push(kid);
  }
  const create = (kid: Kid, n: number): Thing => {
    const fields: Record<string, number> = {};
    for (let k: Kid | undefined = kid, value = n; k; value += k.up, k = k.base) fields[`v${k.name.slice(1)}`] = value * k.keeps;
    return { kid, fields };
  };
  const others = Object.fromEntries(kids.map((k, i) => [k.name, `class ${k.name}${k.base ? ` extends ${k.base.name}` : ''}
{
    protected int v${i};
    public void new(int n)
    {
${k.base ? `        super(n + ${k.up});\n` : ''}        v${i} = n * ${k.keeps};
    }
${Object.entries(k.methods).map(([name, m]) => `    public int ${name}(int x)\n    {\n        ${m.x}\n    }\n`).join('')}}`]));
  const lines = ['K0 o;'];
  const expected: string[] = [];
  const isA = (kid: Kid | undefined, of: Kid): boolean => kid === of || (kid !== undefined && isA(kid.base, of));
  for (const kid of kids) {
    const n = dice.from(1, 9);
    const thing = create(kid, n);
    lines.push(`o = new ${kid.name}(${n});`);
    const [x, of] = [dice.from(1, 20), dice.one(kids)];
    lines.push(`info(strFmt("%1 %2 %3 %4", o.f(${x}), o.g(${x}), o.h(${x}), o is ${of.name} ? "is" : "is not"));`);
    expected.push(`${['f', 'g', 'h'].map((m) => find(kid, m)!.run(thing, x)).join(' ')} ${isA(kid, of) ? 'is' : 'is not'}`);
    if (kid.base) {
      const down = dice.one(kids.slice(1));
      lines.push(`info((o as ${down.name}) ? int2Str((o as ${down.name}).f(1)) : "no ${down.name}");`);
      expected.push(isA(kid, down) ? String(find(kid, 'f')!.run(thing, 1)) : `no ${down.name}`);
    }
  }
  const code = lines.join('\n');
  return { source: `${LEARN}xpp-inheritance and xpp-classes-methods; is and as: xpp-operators`, code: `${Object.values(others).join('\n')}\n${code}`, check: () => compare(code, expected, { others }) };
}

// ---- exceptions

class Thrown extends Error {
  name_: string;
  constructor(name: string) {
    super();
    this.name_ = name;
  }
}
interface State {
  log: string[];
  /** How often each place was tried. */
  tries: Record<string, number>;
  /** How many transactions are open. */
  level: number;
  /** The exceptions whose catch blocks run now, the innermost at the end. */
  caught: Thrown[];
}
interface Try {
  x: string;
  run(state: State): void;
}
const KINDS = ['Error', 'Warning', 'Info', 'Numeric', 'Internal'];

function attempt(dice: Dice, depth: number, names: { next: number }, isInCatch = false): Try {
  const say = (): Try => (([n]) => ({ x: `info("at ${n}");`, run: (s: State) => void s.log.push(`at ${n}`) }))([names.next++]);
  if (!depth || dice.chance(25)) {
    switch (dice.below(isInCatch ? 5 : 4)) {
      case 0: case 1: return say();
      case 2: {
        const kind = dice.one(KINDS);
        return { x: `throw Exception::${kind};`, run: () => { throw new Thrown(kind); } };
      }
      case 3: {
        const n = names.next++;
        return { x: `throw error("error ${n}");`, run: (s) => { s.log.push(`error ${n}`); throw new Thrown('Error'); } };
      }
      default: return { x: 'throw;', run: (s) => { throw s.caught.at(-1)!; } };
    }
  }
  const steps = (count: number, inCatch = isInCatch): Try[] => {
    const all = Array.from({ length: count }, () => attempt(dice, depth - 1, names, inCatch));
    // Nothing may follow a throw: the compiler calls that unreachable.
    const end = all.findIndex((s) => s.x.startsWith('throw'));
    return end < 0 ? all : all.slice(0, end + 1);
  };
  const text = (all: Try[]): string => `{\n${indent(all.map((s) => s.x).join('\n'))}\n}`;
  const run = (all: Try[], s: State): void => all.forEach((one) => one.run(s));
  if (dice.chance(20)) {
    const body = steps(2);
    if (body.at(-1)!.x.startsWith('throw')) body[body.length - 1] = say();
    return { x: `ttsbegin;\n${body.map((s) => s.x).join('\n')}\nttscommit;`, run: (s) => { s.level++; run(body, s); s.level--; } };
  }
  const place = `t${names.next++}`;
  const body = [say(), ...steps(dice.from(1, 2))];
  const catches = dice.some(KINDS, dice.from(0, 2)).map((kind) => ({ kind, body: [say(), ...steps(1, true)] }));
  if (dice.chance(55) || !catches.length) catches.push({ kind: '', body: [say(), ...steps(1, true)] });
  // One of them tries again, but only once. What the messages of a finally are then, the page does not say.
  const again = dice.chance(35) ? dice.one(catches) : undefined;
  const last = !again && dice.chance(60) ? [say()] : undefined;
  const retry = `if (${place} < 1)\n{\n    ${place}++;\n    retry;\n}`;
  return {
    x: `try\n${text(body)}${catches.map((c) => `\ncatch${c.kind ? ` (Exception::${c.kind})` : ''}\n${c === again ? text(c.body).replace(/^\{/, `{\n${indent(retry)}`) : text(c.body)}`).join('')}${last ? `\nfinally\n${text(last)}` : ''}`,
    run(s) {
      const [level, length] = [s.level, s.log.length];
      try {
        run(body, s);
      } catch (e) {
        // A transaction ends with the exception, and what stands inside of it cannot catch it.
        const c = e instanceof Thrown && !level ? catches.find((one) => !one.kind || one.kind === e.name_) : undefined;
        if (!c) throw e;
        s.level = 0;
        if (c === again && !s.tries[place]) {
          s.tries[place] = 1;
          // "The retry statement erases all messages that have been written since the try block was entered."
          s.log.length = length;
          this.run(s);
          return;
        }
        try {
          s.caught.push(e as Thrown);
          run(c.body, s);
        } finally {
          s.caught.pop();
        }
      } finally {
        if (last) run(last, s);
      }
    },
  };
}

function exceptions(dice: Dice): Made {
  const names = { next: 1 };
  const inner = Array.from({ length: 2 }, () => attempt(dice, 3, names));
  const end = inner.findIndex((s) => s.x.startsWith('throw'));
  const all = end < 0 ? inner : inner.slice(0, end + 1);
  const state: State = { log: [], tries: {}, level: 0, caught: [] };
  let caught = 'nothing';
  try {
    all.forEach((s) => s.run(state));
  } catch (e) {
    if (!(e instanceof Thrown)) throw e;
    caught = 'something';
  }
  const text = all.map((s) => s.x).join('\n');
  const places = [...new Set([...text.matchAll(/\bt\d+(?=\+\+)/g)].map((m) => m[0]))];
  if ((text.match(/\btry\b/g) ?? []).length < 2 || !text.includes('throw')) return undefined;
  const code = `${places.length ? `int ${places.join(', ')};\n` : ''}try\n{\n${indent(text)}\n}\ncatch\n{\n    info("outside");\n}\ninfo("end");`;
  const expected = [...state.log, ...(caught === 'something' ? ['outside'] : []), 'end'];
  return made(`${LEARN}xpp-exceptions`, code, expected);
}

export const programs = (): Case[] => [
  ...generate('container', 50, containers), ...generate('collection', 50, collections), ...generate('statement', 90, statements), ...generate('class', 40, classes), ...generate('exception', 40, exceptions),
];
