// npm run cases                  the count of each source, and every case with a wrong result
// npm run cases -- sqlite        only this source
// npm run cases -- sqlite:join   the cases whose name contains "join", with their code and their source
// npm run cases -- left          also why the engine leaves cases out
//
// One case is one program or expression with an answer that does not come from this engine (see case.ts).
// Each source runs in a process of its own, a few at the same time.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { countsOf, shapeOf, type Kind } from './case.ts';

const KINDS: Record<string, () => Promise<{ default: Kind }>> = {
  compiler: () => import('./compiler.ts'),
  dotnet: () => import('./dotnet.ts'),
  sqlite: () => import('./sqlite.ts'),
  second: () => import('./second.ts'),
  known: () => import('./known.ts'),
  twice: () => import('./twice.ts'),
  refused: () => import('./refused.ts'),
  documented: () => import('./documented.ts'),
};
/** Each process needs up to 250 MB, and the laptop has 8 GB. */
const AT_ONCE = 4;

interface Count {
  title: string;
  goal: number;
  right: number;
  wrong: number;
  left: number;
  /** Cases that differ from another one only in their numbers. */
  same: number;
  problems: string[];
  reasons: Record<string, number>;
  ms: number;
}

const indent = (text: string): string => text.replace(/^/gm, '      ');

async function count(name: string, wanted?: string): Promise<Count> {
  const from = performance.now();
  const { title, goal, cases } = (await KINDS[name]()).default;
  const result: Count = { title, goal, right: 0, wrong: 0, left: 0, same: 0, problems: [], reasons: {}, ms: 0 };
  const shapes = new Set<string>();
  const ids = new Set<string>();
  for (const c of cases()) {
    if (ids.has(c.id)) throw new Error(`Two cases of ${name} have the name ${c.id}`);
    ids.add(c.id);
    if (wanted !== undefined && !c.id.includes(wanted)) continue;
    if (!c.source) throw new Error(`${name}:${c.id} has no source`);
    const verdict = c.check();
    const shape = name === 'compiler' ? c.id : shapeOf(c.code);
    const isKnown = shapes.has(shape);
    shapes.add(shape);
    if (wanted !== undefined) result.problems.push(`${name}:${c.id}: ${verdict.is}\n${indent(c.code)}\n   source: ${c.source}`);
    if (verdict.is === 'wrong') {
      result.wrong++;
      result.problems.push(`WRONG ${name}:${c.id}\n${wanted === undefined ? `${indent(c.code)}\n` : ''}   here:\n${indent(verdict.here)}\n   there:\n${indent(verdict.there)}\n   source: ${c.source}`);
    } else if (verdict.is === 'left') {
      result.left++;
      result.reasons[verdict.why] = (result.reasons[verdict.why] ?? 0) + 1;
    } else if (isKnown) result.same++;
    else result.right++;
  }
  return { ...result, ms: performance.now() - from };
}

const [wish, child] = process.argv.slice(2);
if (child) {
  const [name, part] = wish.split(':');
  const result = JSON.stringify(await count(name, part));
  process.stdout.write(result);
} else {
  const showsLeft = wish === 'left';
  const names = Object.keys(KINDS).filter((k) => !wish || showsLeft || k === wish.split(':')[0]);
  if (!names.length) throw new Error(`There is no source ${wish}. These exist: ${Object.keys(KINDS).join(', ')}`);
  const counts = new Map<string, Count>();
  const queue = [...names];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let name; (name = queue.shift()); ) {
      const process_ = spawn(process.execPath, ['--max-old-space-size=700', fileURLToPath(import.meta.url), wish?.includes(':') ? wish : name, 'child'], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      process_.stdout.setEncoding('utf8').on('data', (text) => (out += text));
      const [status] = (await once(process_, 'close')) as [number | null];
      if (status !== 0) throw new Error(`The cases of ${name} did not end`);
      counts.set(name, JSON.parse(out) as Count);
    }
  }));
  const list = names.map((n) => counts.get(n)!);
  for (const { problems } of list) for (const p of problems.slice(0, 40)) console.log(`${p}\n`);
  const row = (title: string, ...cells: (string | number)[]): string => `${title.padEnd(66)}${cells.map((c) => (typeof c === 'number' ? c.toLocaleString('en') : c).padStart(10)).join('')}`;
  console.log(row('Where the answer comes from', 'right', 'wrong', 'left out', 'same *', 'goal', 'time'));
  for (const c of list) console.log(row(c.title, c.right, c.wrong, c.left, c.same, c.goal, `${(c.ms / 1000).toFixed(1)} s`));
  const sum = (key: 'right' | 'wrong' | 'left' | 'same' | 'goal'): number => list.reduce((n, c) => n + c[key], 0);
  console.log(row('All', sum('right'), sum('wrong'), sum('left'), sum('same'), sum('goal'), ''));
  console.log('* These differ from another case only in their numbers, so they do not count.');
  if (showsLeft) {
    for (const [i, c] of list.entries()) {
      for (const [why, n] of Object.entries(c.reasons).sort((a, b) => b[1] - a[1])) console.log(`${names[i].padEnd(12)}${String(n).padStart(4)}  ${why}`);
    }
  }
  if (sum('wrong')) process.exitCode = 1;
  if (!wish) {
    // The README shows these numbers, and COMPATIBILITY.md takes them from there.
    const shown = countsOf(readFileSync(new URL('../../README.md', import.meta.url), 'utf8')).split('\n').slice(2).map((l) => l.split('|').slice(2, 4).map((c) => c.trim()).join(' / '));
    const real = [...list.map((c) => [c.right, c.left]), [sum('right'), sum('left')]].map((c) => c.map((n) => n.toLocaleString('en')).join(' / '));
    if (shown.join() !== real.join()) {
      console.error(`The table in README.md is out of date. It needs (same result / left out): ${real.join(', ')}`);
      process.exitCode = 1;
    }
  }
}
