import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, linesToStop, start, type Execution, type Go, type Shown, type Stop } from '../src/engine/engine.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { SourceFile } from '../src/engine/source.ts';

interface Session {
  log: string[];
  execution: Execution;
  /** Runs until the program pauses or ends. "line 3 of main", or its status. */
  next(go?: Go): string;
  stop(): Stop;
  /** The variables of an open call, as "name = text". */
  values(call?: number): string[];
  /** What is inside of a variable, by its name. */
  inside(...path: string[]): string[];
}

function debug(text: string, { breaks = [], step = false, others = [] }: { breaks?: number[]; step?: boolean; others?: SourceFile[] } = {}): Session {
  const log: string[] = [];
  const started = start(compile([{ id: 'x', name: 'x', text }, ...others]), 'x', { log: (_, message) => log.push(message) }, undefined, {
    data: practiceData(), debug: { step, breaks: breaks.map((line) => ({ file: 'x', line })) },
  });
  if (!started.ok) assert.fail('reason' in started ? started.reason : started.diagnostics.map((d) => `${d.line}: ${d.message}`).join('\n'));
  const { execution } = started;
  const show = (list: Shown[]): string[] => list.map((v) => `${v.name} = ${v.text}`);
  const session: Session = {
    log,
    execution,
    next(go) {
      if (go) execution.goOn(go);
      let status = execution.run(1000);
      while (status === 'running') status = execution.run(1000);
      if (status !== 'paused') return status;
      const [top] = execution.stop!.calls;
      return `line ${top.line} of ${top.name}`;
    },
    stop: () => execution.stop!,
    values: (call = 0) => show(execution.stop!.calls[call].variables),
    inside(...path) {
      let list = execution.stop!.calls[0].variables;
      for (const name of path) list = execution.inside(list.find((v) => v.name === name)!.ref!);
      return show(list);
    },
  };
  return session;
}

const SHOP = `class Shop
{
    int sold;
    static int shops;

    public int sell(int _count)
    {
        int before = sold;
        sold += _count;
        return sold - before;
    }

    public static void main(Args _args)
    {
        Shop shop = new Shop();
        shops++;
        for (int i = 1; i <= 2; i++)
        {
            info(int2Str(shop.sell(i)));
        }
        info("closed");
    }
}`;

test('a program pauses at a breakpoint and shows its variables', () => {
  const s = debug(SHOP, { breaks: [19] });
  assert.equal(s.next(), 'line 19 of Shop.main');
  assert.equal(s.stop().reason, 'breakpoint');
  assert.deepEqual(s.values(), ['_args = Args', 'shop = Shop, sold 0', 'i = 1', 'Shop::shops = 1']);
  assert.deepEqual(s.inside('shop'), ['sold = 0']);
  assert.deepEqual(s.log, []);
  assert.equal(s.next('run'), 'line 19 of Shop.main');
  assert.deepEqual(s.inside('shop'), ['sold = 1']);
  assert.equal(s.next('run'), 'done');
  assert.deepEqual(s.log, ['1', '2', 'closed']);
});

test('steps go into, over and out of a method', () => {
  const s = debug(SHOP, { breaks: [19] });
  s.next();
  assert.equal(s.next('into'), 'line 8 of Shop.sell');
  assert.deepEqual(s.stop().calls.map((c) => `${c.name} ${c.line}`), ['Shop.sell 8', 'Shop.main 19']);
  assert.deepEqual(s.values(), ['this = Shop, sold 0', '_count = 1', 'Shop::shops = 1']);
  assert.equal(s.next('over'), 'line 9 of Shop.sell');
  assert.deepEqual(s.values(), ['this = Shop, sold 0', '_count = 1', 'before = 0', 'Shop::shops = 1']);
  assert.equal(s.next('out'), 'line 17 of Shop.main');
  // The breakpoint inside of the loop also stops a step.
  assert.equal(s.next('over'), 'line 19 of Shop.main');
  assert.equal(s.next('over'), 'line 17 of Shop.main');
  assert.equal(s.next('over'), 'line 21 of Shop.main');
  assert.equal(s.next('over'), 'line 22 of Shop.main');
  assert.equal(s.next('over'), 'done');
});

test('a program can start step by step, and a changed breakpoint counts at once', () => {
  const s = debug('int a = 1;\na = 2;\n\n\nif (a == 2)\n{\n    a = 3;\n}\ninfo(int2Str(a));', { step: true });
  assert.equal(s.next(), 'line 1 of the program');
  // A breakpoint on an empty line belongs to the next statement.
  s.execution.setBreaks([{ file: 'x', line: 6 }]);
  assert.equal(s.next('run'), 'line 7 of the program');
  assert.deepEqual(s.values(), ['a = 2']);
  s.execution.setBreaks([]);
  assert.equal(s.next('run'), 'done');
});

test('loops pause in each round', () => {
  const s = debug('int i;\nwhile (i < 2)\n{\n    i++;\n}\ndo { i--; } while (i > 0);', { breaks: [2] });
  assert.equal(s.next(), 'line 2 of the program');
  assert.equal(s.next('over'), 'line 4 of the program');
  assert.equal(s.next('over'), 'line 2 of the program');
  assert.deepEqual(s.values(), ['i = 1']);
});

test('variables are there only where the code can use them', () => {
  const s = debug('int a = 1;\nif (a)\n{\n    str b = "x";\n    a = 2;\n}\nstr c = "y";\ninfo(c);', { breaks: [5, 8] });
  s.next();
  assert.deepEqual(s.values(), ['a = 1', 'b = "x"']);
  s.next('run');
  assert.deepEqual(s.values(), ['a = 2', 'c = "y"']);
});

test('values of every type have a text', () => {
  const s = debug(`NoYes yes = NoYes::Yes;
real price = 2.50;
int64 big = 5;
date day = 24\\12\\2026;
date noDay;
container list = [1, "two", 3.5, [4], NoYes::No];
anytype any = day;
List names = new List(Types::String);
Map ages = new Map(Types::String, Types::Integer);
int numbers[3];
str empty;
Object nothing;
CustTable customer;
System.DateTime now = new System.DateTime(2024, 1, 2);
System.Text.StringBuilder text = new System.Text.StringBuilder("abc");
names.addEnd("Mira");
ages.insert("Jon", 7);
numbers[2] = 5;
select firstonly customer where customer.AccountNum == 'C0002';
info("done");`, { breaks: [20] });
  s.next();
  assert.deepEqual(s.values(), [
    'yes = NoYes::Yes', 'price = 2.50', 'big = 5', 'day = 12/24/2026', 'noDay = empty', 'list = [1, "two", 3.5, […], NoYes::No]', 'any = 12/24/2026', 'names = List, one element', 'ages = Map, one element',
    'numbers = 3 elements', 'empty = ""', 'nothing = null', 'customer = AccountNum "C0002", CustGroup "10"', 'now = 1/2/2024 12:00:00 AM', 'text = abc',
  ]);
  assert.deepEqual(s.inside('list', '[4]'), ['[1] = 4']);
  assert.deepEqual(s.inside('names'), ['[1] = "Mira"']);
  assert.deepEqual(s.inside('ages'), ['["Jon"] = 7']);
  assert.deepEqual(s.inside('numbers'), ['[1] = 0', '[2] = 5', '[3] = 0']);
  assert.ok(s.inside('customer').includes('CustGroup = "10"'));
  assert.ok(s.inside('customer').at(-1)!.startsWith('RecId = '));
});

test('a function inside of a method sees the variables around it', () => {
  const s = debug('int total = 4;\nvoid add(int _n)\n{\n    total += _n;\n}\nadd(3);\ninfo(int2Str(total));', { breaks: [4] });
  assert.equal(s.next(), 'line 4 of add');
  assert.deepEqual(s.values(), ['_n = 3', 'total = 4']);
});

test('after an error the variables are still there', () => {
  const s = debug('int a = 5;\nint b;\ninfo(int2Str(a div b));');
  assert.equal(s.next(), 'failed');
  assert.equal(s.stop().reason, 'end');
  assert.equal(s.stop().calls[0].line, 3);
  assert.deepEqual(s.values(), ['a = 5', 'b = 0']);
});

test('each test method of a test class can pause', () => {
  const s = debug('class SumTest extends SysTestCase\n{\n    public void testA()\n    {\n        this.assertEquals(2, 1 + 1);\n    }\n    public void testB()\n    {\n        this.assertEquals(3, 1 + 2);\n    }\n}', { breaks: [5, 9] });
  assert.equal(s.next(), 'line 5 of SumTest.testA');
  assert.equal(s.next('run'), 'line 9 of SumTest.testB');
  assert.equal(s.stop().calls.length, 1);
  assert.equal(s.next('run'), 'done');
});

test('stepping does not go into the classes of the system', () => {
  const s = debug('RandomGenerate r = RandomGenerate::construct();\nint n = r.randomInt(1, 1);\ninfo(int2Str(n));', { step: true });
  assert.equal(s.next(), 'line 1 of the program');
  assert.equal(s.next('into'), 'line 2 of the program');
  assert.equal(s.next('into'), 'line 3 of the program');
});

test('the lines with a statement', () => {
  const lines = (text: string): number[] | undefined => linesToStop(compile([{ id: 'x', name: 'x', text }]), 'x');
  assert.deepEqual(lines(SHOP), [8, 9, 10, 11, 15, 16, 17, 19, 21, 22]);
  assert.equal(lines('int a = "x"; b = 1;'), undefined);
});

test('a program without the debugger has no HALT in it', () => {
  const started = start(compile([{ id: 'x', name: 'x', text: 'int a = 1;\na = 2;' }]), 'x', { log: () => undefined });
  assert.ok(started.ok);
  started.execution.run(1000);
  const plain = started.execution.state.steps;
  const s = debug('int a = 1;\na = 2;');
  s.next();
  assert.equal(s.execution.state.steps, plain + 2);
});

test('the statement breakpoint pauses the program, also when the other breakpoints change', () => {
  const s = debug('int a = 1;\nbreakpoint;\na = 2;\nif (a == 2)\n    breakpoint;\ninfo(int2Str(a));');
  assert.equal(s.next(), 'line 2 of the program');
  assert.equal(s.stop().reason, 'breakpoint');
  assert.deepEqual(s.values(), ['a = 1']);
  s.execution.setBreaks([{ file: 'x', line: 6 }]);
  assert.equal(s.next('run'), 'line 5 of the program');
  assert.equal(s.next('run'), 'line 6 of the program');
  assert.equal(s.next('run'), 'done');
  assert.deepEqual(s.log, ['2']);
});
