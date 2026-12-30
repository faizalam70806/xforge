// What a case is. One case is one program or expression whose answer does not come from this engine.

import type { StoredData } from '../../src/engine/data/store.ts';
import { run, type Run } from '../helpers.ts';

export type Verdict =
  | { is: 'right' }
  | { is: 'wrong'; here: string; there: string }
  /** The engine says that it cannot do this yet, or the case does not fit here. It does not count. */
  | { is: 'left'; why: string };

export interface Case {
  /** The same each time, so that somebody can run one case again. */
  id: string;
  /** Where the answer comes from. */
  source: string;
  /** What runs here. Two cases that differ only in their numbers count once. */
  code: string;
  check(): Verdict;
}

/** Cases of one kind, such as those that SQLite answers. */
export interface Kind {
  title: string;
  /** How many of them the project wants to have in the end. */
  goal: number;
  cases(): Case[];
}

/** The code without its numbers. */
export const shapeOf = (code: string): string => code.replace(/(?<![A-Za-z_])\d+(?:\.\d+)?/g, '0').replace(/\s+/g, ' ');
/** Also without its texts. For cases that a generator makes: other words in the same program show nothing new. */
export const bareShapeOf = (code: string): string => shapeOf(code).replace(/"(?:[^"\\]|\\.)*"/g, '""');

/** Numbers that look like chance but are the same each time. */
export class Dice {
  private seed: number;
  constructor(name: string) {
    // FNV-1a, so that each case has a start of its own.
    this.seed = [...name].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
    for (let i = 0; i < 4; i++) this.below(2);
  }
  below(n: number): number {
    // mulberry32
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n);
  }
  /** From the first to the last, both included. */
  from(first: number, last: number): number {
    return first + this.below(last - first + 1);
  }
  one<T>(list: readonly T[]): T {
    return list[this.below(list.length)];
  }
  /** True in so many of 100 throws. */
  chance(percent: number): boolean {
    return this.below(100) < percent;
  }
  some<T>(list: readonly T[], count: number): T[] {
    const left = [...list];
    return Array.from({ length: Math.min(count, left.length) }, () => left.splice(this.below(left.length), 1)[0]);
  }
}

/** Makes cases until there are so many that differ in more than their numbers and texts. */
export function generate(name: string, count: number, make: (dice: Dice) => Omit<Case, 'id'> | undefined): Case[] {
  const cases: Case[] = [];
  const known = new Set<string>();
  for (let i = 1; cases.length < count; i++) {
    if (i > count * 40) throw new Error(`${name}: only ${cases.length} of ${count} cases are different`);
    const made = make(new Dice(`${name} ${i}`));
    if (!made) continue;
    const shape = bareShapeOf(made.code);
    if (known.has(shape)) continue;
    known.add(shape);
    cases.push({ id: `${name}-${i}`, ...made });
  }
  return cases;
}

const UNSUPPORTED = /^Not supported yet|is not supported yet/;

export interface Setting {
  others?: Record<string, string>;
  data?: StoredData;
}

/** Runs a program. Gives back its messages, or why there is nothing to compare. */
export function messagesOf(code: string, { others, data }: Setting = {}): { log: string[]; run: Run } | Verdict {
  const result = run(code, others, {}, [], { data });
  const problem = result.errors[0] ?? result.failure?.message;
  if (problem && UNSUPPORTED.test(problem.replace(/^\d+:\d+ /, ''))) return { is: 'left', why: problem.replace(/^\d+:\d+ /, '') };
  if (result.errors.length) return { is: 'wrong', here: `does not compile: ${result.errors.join(' | ')}`, there: 'a program that runs' };
  if (result.failure) return { is: 'wrong', here: `${[...result.log, `stops: ${result.failure.message}`].join('\n')}`, there: 'a program that ends' };
  return { log: result.log, run: result };
}

/** Compares the messages of a program with lines that somebody else has worked out. */
export function compare(code: string, expected: string[], setting?: Setting): Verdict {
  const got = messagesOf(code, setting);
  if ('is' in got) return got.is === 'wrong' ? { ...got, there: expected.join('\n') } : got;
  return sameLines(got.log, expected);
}

export function sameLines(here: string[], there: string[]): Verdict {
  if (here.length === there.length && here.every((line, i) => line === there[i])) return { is: 'right' };
  const at = Math.max(0, there.findIndex((line, i) => line !== here[i]));
  const part = (lines: string[]): string => `${at ? `(${at} lines are the same) ` : ''}${lines.slice(at, at + 6).join('\n') || '(nothing)'}`;
  return { is: 'wrong', here: part(here), there: part(there) };
}

export const LEARN = 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/';

/** The table in the README with the number of cases for each source. */
export function countsOf(readme: string): string {
  const table = /^\| Where the right answer comes from \|.*\n(?:\|.*\n)+/m.exec(readme);
  if (!table) throw new Error('README.md has no table with the sources of the answers');
  return table[0].trimEnd();
}
