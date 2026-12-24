import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge, type Verdict } from '../src/engine/judge.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { SourceFile } from '../src/engine/source.ts';
import { EXERCISE_LIST, type Exercise } from '../src/exercises.ts';
import { exerciseFile, EXERCISES, exerciseOf, fixedItems } from '../src/fixed.ts';
import { NameProblem, Workspace } from '../src/store/workspace.ts';

function answer(exercise: Exercise, text: string): Verdict {
  const files: SourceFile[] = [{ id: exercise.id, name: exercise.name, text }];
  if (exercise.given) files.push({ id: 'given', ...exercise.given });
  return judge(files, exercise.checks, practiceData, () => performance.now());
}
const wrong = (v: Verdict): string[] => v.results.filter((r) => !r.ok).map((r) => `${r.title}: ${r.detail}`);
const find = (id: string): Exercise => EXERCISE_LIST.find((e) => e.id === id)!;

for (const exercise of EXERCISE_LIST) {
  test(`exercise ${exercise.title}: the solution passes, the first code does not`, () => {
    assert.deepEqual(wrong(answer(exercise, exercise.solution)), []);
    const first = answer(exercise, exercise.starter);
    assert.equal(first.passed, false);
    assert.ok(first.results.every((r) => r.ok || r.detail));
    assert.ok(exercise.hints.length >= 2);
  });
}

test('every exercise has a name and an id of its own', () => {
  assert.equal(EXERCISE_LIST.length, 26);
  for (const key of ['id', 'name', 'title'] as const) assert.equal(new Set(EXERCISE_LIST.map((e) => e[key])).size, EXERCISE_LIST.length);
});

test('the checks say what is wrong', () => {
  const say = (id: string, text: string): string[] => wrong(answer(find(id), text));
  assert.deepEqual(say('hello', 'info("hello, x++!");'), ['The Infolog shows the right line: It should be “Hello, X++!”, but it is “hello, x++!”. Look at the upper and lower case letters.']);
  assert.deepEqual(say('hello', 'info("Hello,X++!");'), ['The Infolog shows the right line: It should be “Hello, X++!”, but it is “Hello,X++!”. Look at the blanks.']);
  assert.deepEqual(say('hello', 'info("Hello, X++!");\ninfo("x");'), ['The Infolog shows the right line: There is one line too many: x']);
  assert.deepEqual(say('hello', 'int a;'), ['The Infolog shows the right line: The program does not say anything yet.']);
  assert.match(say('hello', 'info("Hello, X++!")')[0], /^The code has no mistakes: Line 1: /);
  assert.deepEqual(say('countdown', 'int n = 5;\nwhile (n > 0)\n{\n    info(int2Str(n));\n    n--;\n}'), ['The Infolog shows the right 6 lines: Line 6 is missing: Go!']);
  assert.deepEqual(say('countdown', 'info("5"); info("4"); info("3"); info("2"); info("1"); info("Go!"); // for'), ['The code has a loop: The code does not have it yet.']);
  assert.deepEqual(say('even', find('even').solution.replace('== 0', '== 1')).slice(0, 2), ['EvenOrOdd::isEven(4) gives true: It gave false.', 'EvenOrOdd::isEven(7) gives false: It gave true.']);
  assert.match(say('even', 'class EvenOrOdd\n{\n}')[0], /^EvenOrOdd::isEven\(4\) gives true: .*isEven/);
  assert.match(say('sum', find('sum').solution.replace('return sum;', 'return sum div 0;'))[0], /It ended with an error in line \d+: A number is divided by zero/);
});

test('an endless loop ends after a few seconds', () => {
  const [exercise] = [find('sum')];
  let clock = 0;
  const verdict = judge([{ id: 'x', name: exercise.name, text: exercise.solution.replace('number++', 'number--') }], exercise.checks, practiceData, () => (clock += 1000));
  assert.match(wrong(verdict)[0], /does not come to an end/);
});

test('answers are stored, but the exercises keep their name and place', () => {
  const stored = new Map();
  const w = new Workspace([], fixedItems());
  w.onChange((change) => change.put.forEach((i) => stored.set(i.id, i)));
  const own = w.create('project', 'Mine', null);
  const id = exerciseFile(find('hello'));
  assert.equal(w.children(EXERCISES)[0].name, '01 Say hello');
  assert.equal(exerciseOf(w.get(id))!.id, 'hello');

  w.setText(id, 'info("x");');
  assert.equal(w.solve(id), true);
  assert.equal(w.solve(id), false);
  assert.equal(w.solve(own.id), false);
  assert.throws(() => w.rename(id, 'Other'), NameProblem);
  assert.throws(() => w.remove(id), NameProblem);
  assert.equal(w.canMove(id, own.id), false);

  const next = new Workspace([...stored.values()], fixedItems());
  assert.equal(next.get(id)!.text, 'info("x");');
  assert.ok(next.get(id)!.solved);
  assert.equal(next.children(EXERCISES).length, EXERCISE_LIST.length);
  assert.deepEqual(next.projects.map((p) => p.name), ['Mine']);

  const copy = next.copy(exerciseFile(find('even')), own.id);
  assert.deepEqual([copy.name, copy.task, copy.parent], ['EvenOrOdd', undefined, own.id]);
});

test('an answer to an exercise that no longer exists does not disturb', () => {
  const [, first] = fixedItems();
  const w = new Workspace([{ ...first, id: 'exercise:gone', task: 'gone', text: 'x' }], fixedItems());
  assert.equal(w.get('exercise:gone'), undefined);
});
