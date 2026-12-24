import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { suggest, type Suggestion } from '../src/engine/complete.ts';
import { format } from '../src/engine/format.ts';
import { Scene, type CallHint, type Hint } from '../src/engine/insight.ts';
import { tokenize } from '../src/engine/lexer.ts';
import { applied, rename, usesOfType } from '../src/engine/rename.ts';
import { SNIPPETS } from '../src/engine/snippets.ts';
import { DiagnosticBag, type SourceFile } from '../src/engine/source.ts';
import { writeTableFile } from '../src/engine/tables.ts';
import { WORD_HELP } from '../src/engine/word-help.ts';
import { SUPPORTED_KEYWORDS } from '../src/engine/words.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';

const CAR = `/// <summary>
/// Something with wheels.
/// </summary>
class Car
{
    // How fast it goes.
    public int speed;
    Car partner;

    /// <summary>Makes the car faster.</summary>
    /// <param name="_by">The number of steps.</param>
    /// <returns>The new speed.</returns>
    public int faster(int _by, str _why = "")
    {
        speed += _by;
        return speed;
    }

    public Car next1()
    {
        return this;
    }

    public static Car make()
    {
        return new Car();
    }
}
`;

function scene(marked: string): { s: Scene; offset: number; files: SourceFile[]; text: string } {
  const offset = marked.indexOf('|');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const files = [{ id: 'x', name: 'x', text }, { id: 'car', name: 'Car', text: CAR }];
  return { s: new Scene(compile(files), 'x', text), offset, files, text };
}
const hint = (marked: string): Hint | undefined => {
  const { s, offset } = scene(marked);
  return s.hint(offset);
};
const call = (marked: string): CallHint | undefined => {
  const { s, offset } = scene(marked);
  return s.call(offset);
};
const suggested = (marked: string): Suggestion[] => {
  const { files, text, offset } = scene(marked);
  return suggest(compile(files), 'x', text, offset);
};
const labels = (marked: string): string[] => suggested(marked).map((x) => x.label);

test('the pointer over a name explains it', () => {
  const titles: [string, string][] = [
    ['int to|tal = 1;', 'int total'],
    ['info(strF|mt("%1", 1));', 'str strFmt(str _string, ...)'],
    ['Car c = Car::ma|ke();', 'Car Car::make()'],
    ['Car c = new C|ar();', 'new Car()'],
    ['Car c;\ninfo(int2Str(c.spe|ed));', 'int Car.speed'],
    ['Car c;\nc.next1().next1().fas|ter(1);', 'int Car.faster(int _by, str _why = ...)'],
    ['CustTable custTable;\ninfo(custTable.Acc|ountNum);', 'str 20 CustTable.AccountNum'],
    ['CustTable custTable;\nselect Acc|ountNum from custTable;', 'str 20 CustTable.AccountNum'],
    ['NoYes n = NoYes::Y|es;', 'NoYes::Yes = 1'],
    ['List l = new List(Types::Integer);\nl.add|End(1);', 'boolean List.addEnd(anytype _value)'],
    ['whi|le (true) { }', 'while'],
    ['CustAcc|ount a;', 'str 20 CustAccount'],
  ];
  for (const [text, title] of titles) assert.equal(hint(text)?.title, title, text);
  assert.equal(hint('// inf|o\nint a;'), undefined);
  assert.equal(hint('info("wh|ile");'), undefined);
});

test('comments above a method become its help', () => {
  assert.equal(hint('Car c;\nc.fas|ter(1);')?.help, 'Makes the car faster.\n\nGives back: The new speed.');
  assert.equal(hint('Car c;\nc.spe|ed = 1;')?.help, 'How fast it goes.');
  assert.equal(hint('C|ar c;')?.help, 'Something with wheels.');
});

test('a name leads to the place where it was written', () => {
  const place = (marked: string): string => {
    const { s, offset, files } = scene(marked);
    const found = s.hint(offset)!.place!;
    return `${found.file}:${files.find((f) => f.id === found.file)!.text.slice(found.start, found.end)}`;
  };
  assert.equal(place('int total = 1;\ntot|al = 2;'), 'x:total');
  assert.equal(place('Car c;\nc.fas|ter(1);'), 'car:faster');
  assert.equal(place('Ca|r c;'), 'car:Car');
  assert.equal(place('Car c;\nc.spe|ed = 1;'), 'car:speed');
  assert.equal(hint('in|fo("a");')!.place, undefined);
});

test('the parameters show up while somebody writes a call', () => {
  const active = (marked: string): string | undefined => {
    const found = call(marked);
    return found && found.title.slice(found.params[found.active]?.from, found.params[found.active]?.to);
  };
  assert.equal(active('info(|'), 'str _txt');
  assert.equal(active('Car c;\nc.faster(|'), 'int _by');
  assert.equal(active('Car c;\nc.faster(1, |)'), 'str _why = ...');
  assert.equal(active('Car c;\nc.faster(strLen("a, b"), |)'), 'str _why = ...');
  assert.equal(active('info(strFmt("%1 %2", 1, 2|));'), '...');
  assert.equal(call('Car c;\nc.faster(|')!.params[0].help, 'The number of steps.');
  assert.equal(call('info("a");|'), undefined);
  assert.equal(call('if (|'), undefined);
});

test('suggestions follow a chain of calls', () => {
  assert.ok(labels('Car::make().|').includes('faster'));
  assert.ok(labels('Car c;\nc.next1().next1().|').includes('speed'));
  assert.ok(labels('info(CustTable::find("C0001").|').includes('CreditMax'));
  assert.ok(labels('Object o;\ninfo(int2Str((o as Car).|').includes('speed'));
});

test('behind a type comes a new name, and snippets come where a statement can start', () => {
  assert.deepEqual(labels('CustTable c|'), ['custTable']);
  assert.deepEqual(labels('int t|'), []);
  const kinds = (marked: string): string[] => suggested(marked).filter((x) => x.kind === 'snippet').map((x) => x.label);
  assert.ok(kinds('int i;\nf|').includes('for'));
  assert.deepEqual(kinds('int i = f|'), []);
  assert.ok(kinds('class A\n{\n    m|\n}').includes('main'));
  assert.ok(kinds('class A\n{\n    void run()\n    {\n        f|\n    }\n}').includes('for'));
});

test('every snippet is code without a mistake', () => {
  const declare = 'int value; boolean condition; CustTable custTable;';
  for (const { body, place, label } of SNIPPETS) {
    const code = body.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\{\d+\}|\$\d+/g, '');
    const text = place === 'statement' ? `${declare}\n${code}` : place === 'file' ? code : `class A${label === 'test method' ? ' extends SysTestCase' : ''}\n{\n    str name;\n\n${code}\n}`;
    assert.deepEqual(compile([{ id: 'x', name: 'x', text }]).diagnostics.map((d) => d.message), [], label);
  }
});

const GOAL = writeTableFile('public class Goal extends common\n{\n}\n', {
  label: 'Goal', type: 'Regular', company: true, created: false, modified: false, indexes: [],
  fields: [{ name: 'Id', type: 'str 20', label: 'Id', mandatory: false }, { name: 'Name', type: 'str 60', label: 'Name', mandatory: false }],
});

test('every keyword has an explanation, and the examples are code without a mistake', () => {
  assert.deepEqual(SUPPORTED_KEYWORDS.filter((w) => !Object.hasOwn(WORD_HELP, w)), []);
  // These show the inside of a class, or only one line of something larger.
  const parts = new Set(['catch', 'delegate', 'finally', 'next', 'order', 'retry', 'this']);
  const others = ['class Animal { }', 'class Dog extends Animal { }', 'interface Shape { }', 'class Book { public void new(str _title) { } }', 'class Price { public static real total(int _n, real _price) { return _n * _price; } }', 'class Stock { public static void reduce() { } }', 'class Shop { delegate void sold() { } }'];
  const variables: Record<string, string> = {
    custTable: 'CustTable custTable;', custGroup: 'CustGroup custGroup;', salesTable: 'SalesTable salesTable;', i: 'int i;', day: 'int day;', amount: 'real amount;', name: 'str name;', animal: 'Animal animal;', shop: 'Shop shop;', target: 'Goal target;', price: 'TicketPrice price;',
  };
  for (const [word, { example }] of Object.entries(WORD_HELP)) {
    if (!example || parts.has(word)) continue;
    const need = Object.entries(variables).filter(([n]) => new RegExp(`\\b${n}\\b`).test(example) && !new RegExp(`\\b(int|str|real|CustTable) ${n}\\b`).test(example)).map(([, d]) => d).join(' ');
    const own = /^(?:class|interface) (\w+)/.exec(example)?.[1];
    const files: SourceFile[] = [
      { id: 'x', name: 'x', text: own ? example : `${need}\n${example}` },
      ...others.filter((o) => !new RegExp(`^(class|interface) ${own}\\b`).test(o)).map((text, n): SourceFile => ({ id: `o${n}`, name: `o${n}`, text })),
    ].concat({ id: 'goal', name: 'Goal', kind: 'table', text: GOAL }, { id: 'ticket', name: 'TicketPrice', kind: 'table', text: EXAMPLE_LIST.flatMap((x) => x.files).find((f) => f.name === 'TicketPrice')!.text });
    assert.deepEqual(compile(files).diagnostics.map((d) => d.message), [], word);
  }
});

const fixed = (text: string): { message: string; after: string; left: number } => {
  const [first] = compile([{ id: 'x', name: 'x', text }]).diagnostics;
  const edits = [...first.fixes![0].edits].sort((a, b) => b.start - a.start);
  const after = edits.reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
  return { message: first.message, after, left: compile([{ id: 'x', name: 'x', text: after }]).diagnostics.length };
};

test('one click solves the usual mistakes', () => {
  const cases: [string, string][] = [
    ['info("a")', 'info("a");'],
    ['int total = 1;\ninfo(int2Str(totl));', 'int total = 1;\ninfo(int2Str(total));'],
    ['total = 5;', 'int total = 5;'],
    ['{\n    for (i = 1; i <= 3; i++)\n    {\n    }\n}', '{\n    int i;\n    for (i = 1; i <= 3; i++)\n    {\n    }\n}'],
    ['String s = "a";', 'str s = "a";'],
    ['System.out.println("a");', 'info("a");'],
    ['int a = 1;\nif (a = 1)\n{\n}', 'int a = 1;\nif (a == 1)\n{\n}'],
    ['int a = 1;\nif (a == 1 and a > 0)\n{\n}', 'int a = 1;\nif (a == 1 && a > 0)\n{\n}'],
    ['int a = 1;\nif (a <> 1)\n{\n}', 'int a = 1;\nif (a != 1)\n{\n}'],
    ['int a = 5;\ninfo("a: " + a);', 'int a = 5;\ninfo("a: " + int2Str(a));'],
    ['info(2.5);', 'info(strFmt(\'%1\', 2.5));'],
    ['int a = "5";', 'int a = str2Int("5");'],
    ['info(strFmt("%1", 5);', 'info(strFmt("%1", 5));'],
    ['List l = new List(Types::String);\nl.add("x");', 'List l = new List(Types::String);\nl.addEnd("x");'],
    ['CustTable c;\ninfo(c.AcountNum);', 'CustTable c;\ninfo(c.AccountNum);'],
    ['NoYes n = NoYes::Yess;', 'NoYes n = NoYes::Yes;'],
    ['throw new Exception("a");', 'throw error("a");'],
    ['class A\n{\n    void a()\n    {\n    }\n\n    void b()\n    {\n        a();\n    }\n}', 'class A\n{\n    void a()\n    {\n    }\n\n    void b()\n    {\n        this.a();\n    }\n}'],
  ];
  for (const [text, after] of cases) {
    const result = fixed(text);
    assert.equal(result.after, after);
    assert.equal(result.left, 0, text);
  }
  assert.equal(fixed('Lst s;').message, 'The type Lst does not exist here. Did you mean List?');
});

test('formatting moves lines and never changes the program', () => {
  const words = (text: string): string => tokenize(text, new DiagnosticBag({ id: '', name: '', text })).tokens.map((t) => t.text).join(' ');
  const files = EXAMPLE_LIST.flatMap((e) => e.files).filter((f) => !f.kind || f.kind === 'class');
  assert.ok(files.length > 20);
  for (const { name, text } of files) {
    assert.equal(format(text), text, `${name} is in order already`);
    const flat = text.split('\n').map((l) => l.trim()).join('\n');
    const again = format(flat)!;
    assert.equal(words(again), words(flat), name);
    assert.equal(format(again), again, `${name} twice`);
  }
  assert.equal(format('if (true)\ninfo("a");\nelse\ninfo("b");\nswitch (1)\n{\ncase 1:\ninfo("c");\nbreak;\ndefault:\nbreak;\n}\n'), 'if (true)\n    info("a");\nelse\n    info("b");\nswitch (1)\n{\n    case 1:\n        info("c");\n        break;\n    default:\n        break;\n}\n');
  assert.equal(format('class A\n{\nvoid b()\n   {\n  int c;   \n\n }\n}'), 'class A\n{\n    void b()\n    {\n        int c;\n\n    }\n}');
  const comment = '{\n/* one\n   two */\nint a;\n}';
  assert.equal(format(comment), '{\n    /* one\n   two */\n    int a;\n}');
  assert.equal(format('{ ('), undefined);
});

test('a new name reaches every use, and only those', () => {
  const files = (marked: string): { files: SourceFile[]; offset: number } => {
    const offset = marked.indexOf('|');
    return { offset, files: [{ id: 'x', name: 'x', text: marked.replace('|', '') }, { id: 'car', name: 'Car', text: CAR }, { id: 'van', name: 'Van', text: 'class Van extends Car\n{\n    public int faster(int _by, str _why = "")\n    {\n        return super(_by, _why);\n    }\n}\n' }] };
  };
  const after = (marked: string, to: string): Record<string, string> | string => {
    const given = files(marked);
    const result = rename(given.files, 'x', given.offset, to);
    return result.ok ? Object.fromEntries(applied(given.files, result.uses, to).map((f) => [f.id, f.text])) : result.reason;
  };
  // The text in quotes, the comment and the field of the other class stay.
  assert.equal((after('int spe|ed = 1; // speed\nCar c = Car::make();\nc.speed = speed;\ninfo("speed");', 'fast') as Record<string, string>).x, 'int fast = 1; // speed\nCar c = Car::make();\nc.speed = fast;\ninfo("speed");');
  const method = after('Car c = Car::make();\nc.fas|ter(1);', 'accelerate') as Record<string, string>;
  assert.equal(method.x, 'Car c = Car::make();\nc.accelerate(1);');
  assert.match(method.car, /public int accelerate\(/);
  assert.match(method.van, /public int accelerate\(/);
  const type = after('C|ar c = Car::make();', 'Auto') as Record<string, string>;
  assert.equal(type.x, 'Auto c = Auto::make();');
  assert.match(type.car, /class Auto\n[\s\S]*Auto partner;[\s\S]*return new Auto\(\);/);
  assert.match(type.van, /extends Auto\n/);
  assert.match(after('int a = 1;\nint b|b = a;', 'a') as string, /^That would break the code: There is already a variable a/);
  assert.match(after('in|fo("a");', 'say') as string, /^Only names that your code declares/);
  assert.match(after('int a|a;', 'while') as string, /^while cannot be a name/);
  assert.match(after('class A extends SysTestCase\n{\n    public void setU|p()\n    {\n    }\n}', 'other') as string, /has to keep its name/);
  assert.equal(usesOfType(files('Car c;|').files, 'car').length, 2);
});

test('.NET names have help too', () => {
  assert.equal(hint('System.Text.String|Builder sb;')?.title, 'class System.Text.StringBuilder');
  assert.equal(hint('System.Te|xt.StringBuilder sb;')?.title, 'namespace System.Text');
  assert.equal(hint('using System.Text;\nvar b = new String|Builder();')?.title, 'new StringBuilder()');
  assert.equal(hint('System.Text.StringBuilder sb;\nsb.App|end("a");')?.title, 'StringBuilder StringBuilder.Append(str value)');
  assert.equal(hint('int i = System.DayOfWeek::Fri|day;')?.title, 'DayOfWeek::Friday = 5');
  assert.equal(hint('int v;\nSystem.Int32::TryPa|rse("1", byref v);')?.title, 'boolean Int32::TryParse(str s, byref int result)');
  assert.equal(hint('var l = new System.Collections.Generic.Li|st<str>();')?.title, 'new List<str>()');
  const third = call('System.DateTime d = new System.DateTime(2024, 1, |');
  assert.equal(third?.title.slice(third.params[third.active].from, third.params[third.active].to), 'int day');
  // A variable goes before .NET.
  assert.equal(hint('Car System;\nSys|tem.faster(1);')?.title, 'Car System');
});

test('suggestions know .NET', () => {
  assert.ok(labels('Sy|').includes('System'));
  assert.ok(labels('System.|').includes('DateTime') && labels('System.|').includes('Text'));
  assert.ok(labels('System.DateTime::|').includes('Now') && !labels('System.DateTime::|').includes('AddDays'));
  assert.ok(labels('System.DateTime d;\nd.|').includes('AddDays') && !labels('System.DateTime d;\nd.|').includes('Now'));
  assert.ok(labels('System.DayOfWeek::|').includes('Friday'));
  assert.ok(labels('using System.Text;\nStr|').includes('StringBuilder') && !labels('Str|').includes('StringBuilder'));
  assert.ok(labels('var l = new System.Collections.Generic.List<str>();\nl.|').includes('Add'));
  assert.ok(labels('using System.Text;\nStringBuilder b = new StringBuilder();\nb.Append("a").|').includes('Insert'));
  assert.deepEqual(labels('System.Text.StringBuilder s|'), []);
  assert.ok(!labels('System.Collections.|').some((l) => l.includes('$')));
});
