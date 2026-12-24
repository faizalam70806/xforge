import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { suggest } from '../src/engine/complete.ts';

/** The labels suggested at the | in the text. */
function at(marked: string, others: Record<string, string> = {}): string[] {
  const offset = marked.indexOf('|');
  const text = marked.replace('|', '');
  const files = [{ id: 'x', name: 'x', text }, ...Object.entries(others).map(([name, t]) => ({ id: name, name, text: t }))];
  return suggest(compile(files), 'x', text, offset).map((s) => s.label);
}

test('variables are suggested where they exist, also in unfinished code', () => {
  assert.ok(at('int total = 1;\ninfo(int2Str(to|').includes('total'));
  assert.ok(!at('{ int inner; }\nin|').includes('inner'));
  assert.ok(!at('|\nint later;').includes('later'));
});

test('functions, classes and keywords are suggested', () => {
  const labels = at('s|', { Car: 'class Car { static void go() { } }' });
  for (const label of ['strFmt', 'Car', 'while']) assert.ok(labels.includes(label), label);
});

test('after :: come the methods of the class', () => {
  assert.deepEqual(at('Car::|', { Car: 'class Car { static void go() { } static int size() { return 1; } }' }), ['go', 'size']);
  assert.deepEqual(at('Car::|', { Car: 'class Car { static void go() { } private static void hidden() { } }' }), ['go']);
});
