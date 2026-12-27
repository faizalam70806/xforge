// Methods that somebody has pasted without the class around them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, linesToStop, start, type Note } from '../src/engine/engine.ts';
import { Scene } from '../src/engine/insight.ts';
import { judge } from '../src/engine/judge.ts';
import { rename } from '../src/engine/rename.ts';
import type { Fix, SourceFile } from '../src/engine/source.ts';
import { writeModel } from '../src/store/fo-files.ts';
import { run } from './helpers.ts';

const file = (text: string, name = 'Shop', kind?: SourceFile['kind']): SourceFile => ({ id: name, name, text, kind });

/** What stands below the messages of a run. */
function said(text: string, name = 'Shop'): Note {
  const started = start(compile([file(text, name)]), name, { log: () => undefined, cutLog: () => undefined });
  if (started.ok) return started.note ?? { text: '', fixes: [] };
  assert.ok('reason' in started, JSON.stringify(started));
  return { text: started.reason, fixes: started.fixes ?? [] };
}

const changed = (text: string, fix: Fix): string => fix.edits.reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);

/** The text after a click on the button with these words. */
function after(text: string, title: string, name = 'Shop'): string {
  const fix = said(text, name).fixes.find((f) => f.title.startsWith(title));
  assert.ok(fix, `${title} is not offered`);
  return changed(text, fix);
}

test('a method without a class runs, whatever stands in front of it', () => {
  for (const words of ['static void', 'public static void', 'private void', 'void', 'server static public void', 'internal final void', '[SysObsolete("old", false)]\npublic void', 'str', 'static']) {
    const { log, errors } = run(`${words} go(Args _arg)\n{\n    info("here");\n${words === 'str' ? '    return "";\n' : ''}}`);
    assert.deepEqual([words, errors, log], [words, [], ['here']]);
  }
});

test('Run starts each method that needs no values and that no other one calls', () => {
  const code = 'static void first() { info("1"); }\nstatic void second(int _n = 2) { info(int2Str(_n)); Shop::help(); }\nstatic void help() { info("help"); }\nstatic void third(str _text) { info(_text); }';
  assert.deepEqual(run(code.replace('Shop::', 'First::')).errors.length, 1);
  assert.deepEqual(run(code.replace('Shop::', 'firstClass::')).log, ['1', '2', 'help']);
  assert.equal(said(code).text, 'Run started first and second, one after the other. third needs a value for _text, so it did not start. In F&O these methods belong in a class.');
  assert.match(said('void a() {}\nvoid b() {}\nvoid c() {}\nvoid d() {}').text, /^Run started a, b and 2 more, one after the other\./);
});

test('main goes first, as in a class', () => {
  const code = 'public static void main(Args _args) { info("main"); }\npublic static void other() { info("other"); }';
  assert.deepEqual(run(code).log, ['main']);
  assert.equal(said(code).text, 'Run started main. In F&O these methods belong in a class.');
});

test('the methods know each other, this and their own constructor', () => {
  assert.deepEqual(run('public int twice(int _n) { return _n * 2; }\npublic void go() { info(int2Str(this.twice(4))); }').log, ['8']);
  // Without modifiers they can be functions, which call each other by name.
  assert.deepEqual(run('int twice(int _n) { return _n * 2; }\nvoid go() { info(int2Str(twice(4))); }').log, ['8']);
  assert.match(run('static int twice(int _n) { return _n * 2; }\nstatic void go() { info(int2Str(twice(4))); }').errors[0], /Write first::twice\(...\) to call this static method/);
  assert.deepEqual(run('private int n;\npublic void new() { n = 7; }\npublic void go() { info(int2Str(n)); }').log, ['7']);
  assert.match(run('public void go() { this.other(); }').errors[0], /other is not here\. This method comes from a class that has it/);
  assert.match(run('public void go() { info(this.name); }').errors[0], /name is not here/);
  assert.match(run('void go() {}\nvoid go(int _a) {}').errors[0], /There is already a method go here/);
});

test('statements below a method call it like a function', () => {
  const code = 'public str hello(str _name)\n{\n    return "Hello " + _name;\n}\n\nstatic void low() { info("low"); }\n\ninfo(hello("Ann"));\nlow();';
  assert.deepEqual(run(code).log, ['Hello Ann', 'low']);
  assert.equal(said(code).text, 'In F&O these methods belong in a class.');
  assert.match(said('static void go() {}\ninfo("x");').text, /^Nothing calls go\. In F&O this method belongs in a class\.$/);
  // Functions and statements alone are what a job can have. Nobody has to hear about a class.
  assert.deepEqual(said('int twice(int _n) { return _n * 2; }\ninfo(int2Str(twice(2)));'), { text: '', fixes: [] });
  assert.deepEqual(said('info("x");'), { text: '', fixes: [] });
});

test('methods and statements can stand beside a class', () => {
  const square = 'class Square\n{\n    int side;\n    public void new(int _side) { side = _side; }\n    public int area() { return side * side; }\n}\n';
  assert.deepEqual(run(`${square}\nSquare square = new Square(15);\ninfo(int2Str(square.area()));`).log, ['225']);
  assert.deepEqual(run(`${square}\nstatic void job(Args _args)\n{\n    info(int2Str(new Square(3).area()));\n}`).log, ['9']);
  assert.match(said(`${square}\ninfo("x");`).text, /^Run started the code outside of the class\. In F&O it belongs in a method\.$/);
  const both = after(`${square}\ninfo("x"); // here`, 'Put it', 'Square');
  assert.match(both, /^class Square\n[\s\S]*\n}\n\ninternal final class SquareJob\n{\n    public static void main\(Args _args\)\n    {\n        info\("x"\); \/\/ here\n    }\n}\n$/);
  // The class with main is what F&O would start.
  assert.deepEqual(run('class A { public static void main(Args _args) { info("main"); } }\nstatic void go() { info("go"); }').log, ['main']);
});

test('the button puts everything into a class that does the same', () => {
  const code = 'using System.IO;\n\n// Says hello.\nstatic void hello(Args _args)\n{\n    info("Hello");\n} // end\n\n/// <summary>Two</summary>\npublic void two()\n{\n    str text = @"a\nb";\n    info(text);\n}\n';
  assert.equal(after(code, 'Put it'), `using System.IO;

internal final class Shop
{
    public static void main(Args _args)
    {
        Shop::hello(_args);
        new Shop().two();
    }

    // Says hello.
    static void hello(Args _args)
    {
        info("Hello");
    } // end

    /// <summary>Two</summary>
    public void two()
    {
        str text = @"a
b";
        info(text);
    }
}
`);
  assert.deepEqual(run(after(code, 'Put it')).log, run(code).log);
  // The calls of the statements get the class.
  const calls = 'public int twice(int _n) { return _n * 2; }\nstatic void low() { info("low"); }\nlow();\ninfo(int2Str(twice(twice(2))));';
  assert.match(after(calls, 'Put it'), /Shop::low\(\);\n        info\(int2Str\(new Shop\(\)\.twice\(new Shop\(\)\.twice\(2\)\)\)\);/);
  assert.deepEqual(run(after(calls, 'Put it')).log, ['low', '8']);
  const plain = 'int twice(int _n) { return _n * 2; }\nvoid go() { info(int2Str(twice(4))); }';
  assert.match(after(plain, 'Put it'), /this\.twice\(4\)/);
  assert.deepEqual(run(after(plain, 'Put it')).log, ['8']);
  assert.doesNotMatch(after('public static void main(Args _args) {}', 'Put it'), /main[\s\S]*main/);
});

test('the class gets a name that nothing else has', () => {
  const name = (own: string, code = 'static void go() {}'): string => /class (\w+)/.exec(after(code, 'Put it', own))![1];
  assert.equal(name('My first job'), 'Myfirstjob');
  assert.equal(name('1'), 'Program1');
  assert.equal(name('go'), 'goClass');
  assert.equal(name('CustTable'), 'CustTableClass');
  assert.equal(name('Query'), 'QueryClass');
  // Another file knows neither the class nor its methods.
  assert.match(run('Tools::go();', { Tools: 'static void go() { info("x"); }' }).errors[0], /There is no class Tools\. The methods in this file stand there without a class/);
  assert.deepEqual(run('static void go() { info("x"); }', { other: 'class first { }' }).log, ['x']);
});

test('a method that needs values says so, and the button writes the call', () => {
  const code = 'public str greet(str _name, NoYes _loud, real _n = 1.0)\n{\n    return strFmt("%1 %2", _name, _loud);\n}\n';
  assert.equal(said(code).text, 'greet needs values for _name and _loud. Write a call with them below the method.');
  const called = after(code, 'Write a call of greet');
  assert.ok(called.endsWith('}\n\ninfo(strFmt("%1", greet("text", NoYes::No)));\n'), called);
  assert.deepEqual(run(called).log, ['text No']);
  const table = after('static void show(CustTable _cust, Args _args, container _c)\n{\n    info(_cust.AccountNum);\n}', 'Write a call');
  assert.ok(table.endsWith('\n\nCustTable _cust;\nselect firstonly _cust;\nshow(_cust, new Args(), ["text", 1]);\n'), table);
  // What Run started stays started.
  assert.ok(after('void a() {}\nvoid b(int _n) {}', 'Write a call of b').endsWith('\n\na();\nb(1);\n'));
  assert.ok(after('static void go() {}\ninfo("x");', 'Write a call of go').endsWith('\ninfo("x");\n\ngo();\n'));
});

test('tables, forms and the inside of a method still want no modifiers there', () => {
  assert.match(run('void go() { static void inner() {} }').errors[0], /static belongs to a method of a class/);
  assert.match(run('info("a"); if (true) { public int x; }').errors[0], /public belongs to a method of a class/);
});

test('an event handler waits for its event', () => {
  assert.equal(said('class A { delegate void done() { } }\n[SubscribesTo(classStr(A), delegateStr(A, done))]\npublic static void go() { }').fixes.length, 0);
});

test('an answer to an exercise has to call its function', () => {
  const check = (text: string) => judge([file(text)], { output: ['hi'] }, () => ({ nextRecId: 1n, tables: {} }), () => 0);
  assert.equal(check('void hello() { info("hi"); }\nhello();').passed, true);
  assert.equal(check('void hello() { info("hi"); }').results[0].detail, 'Nothing calls hello yet. Write the call below it.');
  assert.equal(check('\nstatic void hello() { info("hi"); }').results[0].detail, 'Line 2: hello is a method, but it stands outside of a class.');
});

test('the export says what is missing instead of writing code that F&O does not take', () => {
  const left = (text: string): string[] => writeModel('Model', [{ name: 'Shop', kind: 'class', text }]).left;
  const reason = ['Shop: its methods stand without a class. Run it, and press Put it into a class'];
  assert.deepEqual(left('static void go() { }'), reason);
  assert.deepEqual(left('[Test]\nvoid go(int _a) { }'), reason);
  assert.deepEqual(left('int twice(int _n) { return _n * 2; }\nvoid go() { twice(2); }'), reason);
  assert.deepEqual(left('int twice(int _n) { return _n * 2; }\ntwice(2);'), []);
  assert.deepEqual(left('if (true) { info("x"); }'), []);
  assert.deepEqual(left('while select CustTable { info("x"); }'), []);
  assert.deepEqual(left(after('static void go() { }', 'Put it')), []);
});

test('breakpoints, names and help work in methods without a class', () => {
  const text = '// Says it.\nstatic void go(int _n = 1)\n{\n    info(int2Str(_n));\n}\n\ngo(2);\n';
  assert.deepEqual(linesToStop(compile([file(text)]), 'Shop'), [4, 5, 7]);
  const renamed = rename([file(text)], 'Shop', text.lastIndexOf('go'), 'run');
  assert.equal(renamed.ok && renamed.uses.length, 2);
  assert.equal(renamed.ok && renamed.isClass, false);
  const hint = new Scene(compile([file(text)]), 'Shop', text).hint(text.lastIndexOf('go'));
  assert.deepEqual([hint?.title, hint?.help], ['static void go(int _n = ...)', 'Says it.']);
});
