import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Op } from '../src/engine/bytecode.ts';
import { compile, start } from '../src/engine/engine.ts';
import { run } from './helpers.ts';

test('loose statements run without a class', () => {
  const r = run('int i;\nfor (i = 1; i <= 3; i++)\n{\n    info(strFmt("Line %1", i));\n}');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.log, ['Line 1', 'Line 2', 'Line 3']);
});

test('a class starts with main and calls methods of other files', () => {
  const r = run(
    'class Start { public static void main(Args _args) { info(int2Str(MathHelp::twice(21))); info(int2Str(mathhelp::TWICE())); } }',
    { MathHelp: 'class MathHelp { public static int twice(int _n = 5) { return _n * 2; } }' },
  );
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.log, ['42', '10']);
});

test('names and keywords ignore case', () => {
  assert.deepEqual(run('INT Total = 2; While (TOTAL > 0) { INFO(int2str(total)); total--; }').log, ['2', '1']);
});

test('info, warning and error keep their level and order', () => {
  const r = run('info("a"); warning("b"); error("c"); info("d");');
  assert.deepEqual(r.levels, ['info', 'warning', 'error', 'info']);
  assert.deepEqual(r.log, ['a', 'b', 'c', 'd']);
});

test('recursion works and has a limit', () => {
  const fact = 'class F { static int64 fact(int64 n) { if (n <= 1) { return 1; } return n * F::fact(n - 1); } }';
  assert.deepEqual(run('info(int642Str(F::fact(20)));', { F: fact }).log, ['2432902008176640000']);
  const endless = run('G::again();', { G: 'class G { static void again() { G::again(); } }' });
  assert.equal(endless.failure?.kind, 'limit');
});

test('a runtime error names the file, line and column', () => {
  const r = run('int a = 10;\nint b;\ninfo("before");\nint c = a div b;\ninfo("after");');
  assert.deepEqual(r.log, ['before']);
  assert.equal(r.failure?.message, 'A number is divided by zero.');
  assert.deepEqual([r.failure?.file, r.failure?.line, r.failure?.col], ['first', 4, 9]);

  const other = run('Other::fail();', { Other: 'class Other\n{\n    static void fail()\n    {\n        real r = 1 / 0;\n    }\n}' });
  assert.deepEqual([other.failure?.file, other.failure?.line], ['Other', 5]);
});

test('errors are in plain words, with line and column', () => {
  assert.deepEqual(run('int a = 5\ninfo("x");').errors, ['1:9 A ; is missing after this declaration.']);
  assert.deepEqual(run('info(5);').errors, ['1:6 info needs a str, but this value is an int. Use int2Str or strFmt.']);
  assert.deepEqual(run('totl = 5;').errors, ['1:1 There is no variable totl here. Declare it first, such as int totl;']);
  assert.deepEqual(run('int a;\nif (a = 1) { info("x"); }').errors, ['2:7 One = gives a variable a value. Use == to compare.']);
});

test('one mistake does not hide the next one', () => {
  const r = run('int a = ;\nint b = "x";\nfoo();\ninfo("fine");');
  assert.deepEqual(r.errors.map((e) => e.split(' ')[0]), ['1:9', '2:9', '3:1']);
});

test('an error in a file that is not used does not stop the run', () => {
  assert.deepEqual(run('info("ok");', { Broken: 'class Broken { static void x() { int a = ; } }' }).log, ['ok']);
  const used = run('Broken::x();', { Broken: 'class Broken { static void x() { int a = ; } }' });
  assert.equal(used.errors.length, 1);
});

test('files that cannot start say why', () => {
  assert.match(run('').errors[0], /empty/);
  assert.match(run('class A { static void go() { } }').errors[0], /no main method/);
  assert.match(run('class A { static void main() { } }').errors[0], /main\(Args _args\)/);
});

test('an endless loop runs in slices and its state is plain data', () => {
  const started = start(compile([{ id: 'x', name: 'x', text: 'int i; real r; int64 b; container c; anytype a; int v[]; while (true) { try { i++; r = i / 3; b = i; c = [i, r]; a = c; v[3] = i; } finally { b = 0; } }' }]), 'x', { log: () => {} });
  assert.ok(started.ok);
  for (let i = 0; i < 5; i++) assert.equal(started.execution.run(1000), 'running');
  assert.equal(started.execution.state.steps, 5000);
  assert.deepEqual(structuredClone(started.execution.state), started.execution.state);
});

test('a text that grows without end stops the program, not the page', () => {
  assert.equal(run('str s = "x"; while (true) { s = s + s; }').failure?.kind, 'limit');
});

test('one million loop steps take less than a second', () => {
  const source = 'int i; int total; while (i < 1000000) { i++; total += i mod 7; } info(int2Str(total));';
  // The best of three, because other tests run at the same time and can slow one of them down.
  const times = [1, 2, 3].map(() => {
    const from = performance.now();
    assert.deepEqual(run(source).log, ['2999998']);
    return Math.round(performance.now() - from);
  });
  assert.ok(Math.min(...times) < 1000, `took ${times.join(', ')} ms`);
});

test('broken text never breaks the parser', () => {
  const sample = 'class A { public static void main(Args _args) { int i = 1; for (i = 0; i < 3; i++) { if (i == 2) { info(strFmt("%1", -i)); } else { break; } } switch (i) { case 1, 2: break; default: i--; } } }';
  for (let i = 0; i < sample.length; i++) {
    compile([{ id: 'x', name: 'x', text: sample.slice(0, i) }]);
    compile([{ id: 'x', name: 'x', text: sample.slice(0, i) + sample.slice(i + 1) }]);
    compile([{ id: 'x', name: 'x', text: sample.slice(i) }]);
  }
  const second = 'class B { static real r = 1; container c; int a[3]; public void go() { #define.M(5) try { ttsbegin; int f(int n = #M) { return n; } [a[1], r] = [f(), 2.5]; ttscommit; } catch (Exception::Error) { retry; } finally { c += 1; } changecompany ("x") { throw error(\'e\'); } } }';
  for (let i = 0; i < second.length; i++) {
    compile([{ id: 'x', name: 'x', text: second.slice(0, i) }]);
    compile([{ id: 'x', name: 'x', text: second.slice(0, i) + second.slice(i + 1) }]);
    compile([{ id: 'x', name: 'x', text: second.slice(i) }]);
  }
  compile([{ id: 'x', name: 'x', text: '('.repeat(100_000) }]);
  compile([{ id: 'x', name: 'x', text: '{'.repeat(100_000) }]);
  compile([{ id: 'x', name: 'x', text: `int a = ${'-'.repeat(1000)}1;` }]);
});

test('the numbers in the VM are those of the instruction list', () => {
  const vm = readFileSync(new URL('../src/engine/vm.ts', import.meta.url), 'utf8');
  const inVm = Object.fromEntries([...vm.matchAll(/case (\d+) \/\* (\w+) \*\//g)].map((m) => [m[2], Number(m[1])]));
  assert.deepEqual(inVm, { ...Op });
});
