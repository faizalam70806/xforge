import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { suggest } from '../src/engine/complete.ts';
import { writeEnumFile } from '../src/engine/enums.ts';
import type { SourceFile } from '../src/engine/source.ts';

/** The labels suggested at the | in the text. */
function at(marked: string, others: Record<string, string> = {}): string[] {
  const offset = marked.indexOf('|');
  const text = marked.replace('|', '');
  const files: SourceFile[] = [
    { id: 'x', name: 'x', text },
    ...Object.entries(others).map(([id, t]): SourceFile => ({ id, name: id.replace('.enum', ''), text: t, kind: id.endsWith('.enum') ? 'enum' : 'class' })),
  ];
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

test('after :: come the values of an enum and the methods of a class of the system', () => {
  const file = writeEnumFile({ extensible: false, elements: [{ name: 'Small', label: '', value: 0 }, { name: 'Large', label: '', value: 1 }] });
  assert.deepEqual(at('Size s = Size::|', { 'Size.enum': file }), ['Small', 'Large']);
  assert.deepEqual(at('NoYes::Y|'), ['No', 'Yes']);
  assert.ok(at('DateTimeUtil::|').includes('addDays'));
  assert.ok(!at('add|').includes('addDays'));
});

test('after a point come the methods of the object', () => {
  const car = 'class Car { int speed; public void go() { } private void hidden() { } static void make() { } }';
  assert.deepEqual(at('Car c = new Car();\nc.|', { Car: car }), ['go']);
  assert.deepEqual(at('class Car { int speed; void go() { this.| } static void make() { } }'), ['speed', 'go']);
  assert.ok(at('infolog.|').includes('clear'));
  assert.deepEqual(at('int i;\ni.|'), []);
  assert.deepEqual(at('real r = 1.|'), []);
});

test('after # come the macros of the file', () => {
  const labels = at('#define.Limit(5)\nint i = #|');
  assert.deepEqual(labels.slice(0, 2), ['Limit', 'define']);
});

test('after a record come its fields and methods', () => {
  const labels = at('CustGroup g;\nselect g where g.|');
  for (const label of ['CustGroup', 'PaymTermId', 'RecId', 'insert', 'validateWrite']) assert.ok(labels.includes(label), label);
  // CustGroup does not keep who created a row.
  assert.ok(!labels.includes('CreatedDateTime'));
  assert.ok(at('CustTable c;\nc.|').includes('CreatedDateTime'));
  assert.deepEqual(at('CustGroup::|'), ['find', 'exist']);
  assert.ok(at('Cust|').includes('CustTable'));
});
