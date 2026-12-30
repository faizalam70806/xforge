// npm run repeat: every example, every exercise and every complex program runs 20 times in one process, in a random order that a fixed seed decides.
// Each time the messages, the errors, the number of steps and the changed rows must be the same. A number behind it is another count of rounds.

import { judge } from '../src/engine/judge.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';
import { EXERCISE_LIST } from '../src/exercises.ts';
import { Dice } from './cases/case.ts';
import { exampleOutput } from './example-output.ts';
import { bigPrograms, runProgram } from './programs/read.ts';

const ROUNDS = Number(process.argv[2] ?? 20);
// Rows keep the time at which they were made. With the real clock, two runs in different seconds would not be the same.
const NOON = Date.UTC(2026, 11, 30, 12);
Date.now = () => NOON;

interface Job {
  name: string;
  run: () => unknown;
}
const jobs: Job[] = [
  ...EXAMPLE_LIST.map((e): Job => ({ name: `example ${e.title}`, run: () => exampleOutput(e) })),
  ...EXERCISE_LIST.flatMap((e) => (['solution', 'starter'] as const).map((which): Job => ({
    name: `exercise ${e.title}, ${which}`,
    // The clock stands still, so a slow computer changes nothing.
    run: () => judge([{ id: e.id, name: e.name, text: e[which] }, ...(e.given ? [{ id: 'given', ...e.given }] : [])], e.checks, practiceData, () => 0),
  }))),
  ...bigPrograms().flatMap((p) => p.runs.map((one, i): Job => ({
    name: `program ${p.id}, run ${i + 1}`,
    run: () => {
      const { log, levels, places, errors, failure, steps, changes } = runProgram(p, one, practiceData());
      if (errors.length) throw new Error(errors[0]);
      return { log, levels, places, failure, steps, changes };
    },
  }))),
];

const dice = new Dice('repeat');
const first = new Map<string, string>();
const different = new Set<string>();
const from = performance.now();
let runs = 0;
let sameOrder = 0;
let before = '';
for (let round = 1; round <= ROUNDS; round++) {
  const order = dice.some(jobs, jobs.length);
  const names = order.map((j) => j.name).join();
  if (names === before) sameOrder++;
  before = names;
  for (const { name, run } of order) {
    const result = JSON.stringify(run(), (_, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v instanceof Map ? [...v] : v));
    const known = first.get(name);
    if (known === undefined) first.set(name, result);
    else if (known !== result && !different.has(name)) {
      different.add(name);
      const at = [...known].findIndex((c, i) => c !== result[i]);
      console.log(`DIFFERENT in round ${round}: ${name}\n   first: ${known.slice(Math.max(0, at - 60), at + 120)}\n   now:   ${result.slice(Math.max(0, at - 60), at + 120)}`);
    }
    runs++;
  }
}
if (sameOrder) throw new Error('Two rounds had the same order');
console.log(`${EXAMPLE_LIST.length} examples, ${EXERCISE_LIST.length} exercises (solution and first code) and ${bigPrograms().length} complex programs: ${jobs.length} different runs, ${ROUNDS} rounds, ${runs.toLocaleString('en')} runs in ${((performance.now() - from) / 1000).toFixed(1)} s`);
console.log(different.size ? `${different.size} gave another result` : 'Each one gave the same result every time');
if (different.size) process.exitCode = 1;
