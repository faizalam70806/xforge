// The parts of the language that the snippets of the real compiler do not cover, or only inside of one method.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeEnumFile } from '../src/engine/enums.ts';
import { run } from './helpers.ts';

/** Runs loose statements and gives back the Infolog. Anything else than a normal end fails. */
function log(source: string, others: Record<string, string> = {}): string[] {
  const r = run(source, others);
  assert.deepEqual([r.errors, r.failure], [[], undefined], source);
  return r.log;
}

const COLOR = writeEnumFile({
  extensible: false,
  elements: [
    { name: 'None', label: '', value: 0 },
    { name: 'Red', label: 'Bright red', value: 5 },
    { name: 'Blue', label: 'Deep blue', value: 6 },
  ],
});

test('what is missing says so and names the line', () => {
  const cases: [string, string][] = [
    ['info("a");\nflush CustTable;', '2:1 Not supported yet: flush'],
    ['str s = "@SYS1";', '1:9 Not supported yet: the labels of F&O. The project has no label file SYS'],
    ['System.Xml.XmlDocument d;', '1:1 Not supported yet: the .NET type System.Xml.XmlDocument'],
    ['#AviFiles\nint a = 1;', '1:1 There is no macro AviFiles here. If it is a macro library of Dynamics 365, it is not supported yet.'],
  ];
  for (const [source, message] of cases) assert.deepEqual(run(source).errors, [message], source);
});

test('macros', () => {
  assert.deepEqual(log('#define.Limit(3)\n#define.Name("x")\nint i;\nfor (i = 1; i <= #Limit; i++) { info(#Name + int2Str(i)); }'), ['x1', 'x2', 'x3']);
  assert.deepEqual(log('#localmacro.Add\n  %1 + %2\n#endmacro\ninfo(int2Str(#Add(2, 3) * 2));'), ['8']);
  assert.deepEqual(log('#define.Debug\n#if.Debug\ninfo("on");\n#endif\n#ifnot.Debug\ninfo("off");\n#endif'), ['on']);
  const typo = run('#define.Limit(3)\nint a = #Limitt;');
  assert.equal(typo.errors.length, 1);
  assert.match(typo.errors[0], /^2:9 .*Limitt/);
});

test('an error inside of a macro is shown where the macro is used', () => {
  assert.deepEqual(run('#define.Bad(1 + nothing)\ninfo("a");\nint a = 2 * #Bad;').errors.map((e) => e.split(' ')[0]), ['3:13']);
});

test('an enum file gives an enum with labels', () => {
  assert.deepEqual(log('Color c = Color::Red;\ninfo(strFmt("%1 %2 %3", c, enum2int(c), enumCnt(Color)));\nc = 6;\ninfo(enum2Str(c));', { 'Color.enum': COLOR }), [
    'Bright red 5 3',
    'Deep blue',
  ]);
  assert.match(run('Color c = Color::Green;', { 'Color.enum': COLOR }).errors[0], /^1:18 .*Green/);
});

test('switch works with enums, texts and several values', () => {
  const source = `
    str kind(Color _c)
    {
      switch (_c)
      {
        case Color::Red, Color::Blue: return 'colour';
        default: return 'none';
      }
    }
    info(kind(Color::Blue) + kind(Color::None));`;
  assert.deepEqual(log(source, { 'Color.enum': COLOR }), ['colournone']);
});

test('containers copy, nest and unpack', () => {
  const source = `
    container a = [1, 'two', 3.5];
    container b = a;
    int i; str s; real r;
    b += [[4, 5]];
    [i, s, r] = a;
    info(strFmt('%1 %2 %3 %4 %5', i, s, r, conLen(a), conLen(b)));
    info(strFmt('%1', conPeek(conPeek(b, 4), 2)));`;
  assert.deepEqual(log(source), ['1 two 3.50 3 4', '5']);
});

test('arrays have limits', () => {
  assert.deepEqual(log('int a[3]; a[3] = 7; str s[]; s[4] = "x"; info(strFmt("%1 %2 %3%4", a[3], a[1], s[1], s[4]));'), ['7 0 x']);
  const r = run('int a[3];\nint i = 4;\na[i] = 1;');
  assert.deepEqual([r.failure?.line, r.failure?.kind !== undefined], [3, true]);
});

test('local functions see the variables of their method', () => {
  const source = `
    int total = 1;
    void add(int _n, int _times = 2) { total += _n * _times; }
    add(5);
    add(1, 1);
    info(int2Str(total));`;
  assert.deepEqual(log(source), ['12']);
});

test('try, catch, finally and retry', () => {
  const source = `
    int tries;
    try
    {
      tries++;
      info(strFmt('try %1', tries));
      if (tries < 3) { throw error('no'); }
      info('done');
    }
    catch (Exception::Error)
    {
      retry;
    }`;
  assert.deepEqual(log(source).at(-1), 'done');
  assert.deepEqual(log('try { try { throw Exception::Error; } finally { info("f"); } } catch { info("c"); } info("end");'), ['f', 'c', 'end']);
  assert.deepEqual(log('int f() { try { return 1; } finally { info("f"); } } info(int2Str(f()));'), ['f', '1']);
  assert.deepEqual(log('int i; for (i = 1; i <= 3; i++) { try { if (i == 2) { continue; } info(int2Str(i)); } finally { info("f"); } }'), ['1', 'f', 'f', '3', 'f']);
});

test('a catch without a try says so', () => {
  assert.deepEqual(run('info("a");\ncatch { info("b"); }').errors, ['2:1 This catch belongs to no try. Check the } before it.']);
});

test('an exception goes through calls to the next catch', () => {
  const deep = 'class Deep { public static void go(int n) { if (n == 0) { throw error("deep"); } Deep::go(n - 1); } }';
  assert.deepEqual(log('try { Deep::go(20); } catch (Exception::Error) { info("caught"); }', { Deep: deep }), ['deep', 'caught']);
  const r = run('Deep::go(2);', { Deep: deep });
  assert.deepEqual([r.log, r.failure?.file, r.failure?.line], [['deep'], 'Deep', 1]);
});

test('what the playground cannot do never reaches a catch', () => {
  const r = run('try { info(strFmt("%1", subStr("abc", 0, 1))); } catch { info("hidden"); }');
  assert.equal(r.failure?.kind, 'unsupported');
  assert.deepEqual(r.log, []);
  assert.equal(run('try { while (true) { str s = strRep("x", 2000000000); } } catch { info("hidden"); }').failure?.kind, 'limit');
});

test('transactions', () => {
  assert.deepEqual(log('ttsbegin; ttsbegin; info(int2Str(appl.ttsLevel())); ttscommit; ttscommit; info(int2Str(appl.ttsLevel()));'), ['2', '0']);
  assert.equal(run('ttscommit;').failure?.kind, 'error');
  assert.equal(run('ttsbegin;\ninfo("x");').failure?.kind, 'error');
});

test('start values of the variables of a class are calculated', () => {
  const source = `
    class Clock
    {
      public const int Minutes = Clock::Hours * 60;
      public const int Hours = 12 + 12;
      static real half = 1 / 2;
      int seconds = 60 * 60;
      NoYes open = NoYes::Yes;
      int get() { seconds++; return seconds; }
      public static void main(Args _args)
      {
        Clock a = new Clock();
        a.get();
        info(strFmt('%1 %2 %3 %4', Clock::Minutes, half, a.get(), new Clock().get()));
      }
    }`;
  assert.deepEqual(log(source), ['1440 0.50 3602 3601']);
  assert.match(run('class A { const int a = b; const int b = a; static void main(Args _args) { } }').errors[0], /needs its own value/);
  assert.deepEqual(run('class A\n{\n  const int a = 1 div 0;\n  static void main(Args _args) { }\n}').errors, ['3:17 A number is divided by zero.']);
});

test('objects are shared, not copied', () => {
  const box = 'class Box2 { int n; public int parmN(int _n = n) { n = _n; return n; } }';
  assert.deepEqual(log('Box2 a = new Box2(); Box2 b = a; b.parmN(7); info(int2Str(a.parmN())); Box2 c; info(c ? "set" : "empty");', { Box2: box }), ['7', 'empty']);
  const r = run('Box2 c;\nc.parmN(1);', { Box2: box });
  assert.deepEqual([r.failure?.line, r.failure?.kind], [2, 'error']);
});

test('numbers keep the rules of X++', () => {
  assert.deepEqual(log('info(strFmt("%1 %2 %3 %4", true || true && false, 2147483647 + 1, 1 / 3 * 3 == 1, 7 mod -3));'), ['false -2147483648 false 1']);
  assert.deepEqual(log('info(strFmt("%1 %2 %3", "ABC" == "abc", "a" < "B", 1 << 33));'), ['true true 2']);
});

// Each rule stands on a page of Microsoft. The cases with the pages are in tests/cases.
test('what the compiler refuses since version 2, R2', () => {
  const cases: [string, RegExp][] = [
    ['class A { public readonly int n = 1; void go() { n = 2; } }\nnew A().go();', /readonly|n can/],
    ['static class A { public static void go() {} }\nA a = new A();', /static/],
    ['class A { delegate void rang(int _n = 1) {} }\ninfo("x");', /delegate|default/],
    ['class A {}\ncontainer c = [new A()];', /container/],
    ['int n = null;', /null/],
    ['date d = today() + today();', /date/],
    ['utcdatetime t = DateTimeUtil::newDateTime(1\\1\\2020, 0, Timezone::GMTMINUS0500EASTERNTIME);', /^1:\d+ Not supported yet: the time zone GMTMINUS0500EASTERNTIME/],
  ];
  for (const [source, message] of cases) assert.match(run(source).errors[0] ?? 'compiles', message, source);
  assert.deepEqual(log('class A { public str @class = "a word"; }\ninfo(new A().@class);'), ['a word']);
  assert.deepEqual(log('#define.Size(66)\n#if.Size()\ninfo("there");\n#endif'), ['there']);
  assert.match(run('class A {}\nanytype thing = new A();\ncontainer c = [thing];').failure?.message ?? '', /container/);
});

// XppTools compiles in F&O and does all of this: a boolean for a NoYes, a boolean as the result of an int method, ? : with the result of lookup.
test('a boolean is a value of NoYes and of an int', () => {
  assert.deepEqual(log(`
    void show(NoYes _open = true) { info(strFmt("%1", _open)); }
    int active() { boolean ret = true; return ret; }
    NoYesId done = 1 == 2;
    show(); show(false); show(3 > 2);
    info(strFmt("%1 %2", done, active()));`), ['Yes', 'No', 'Yes', 'No 1']);
  assert.match(run('Color c = true;', { 'Color.enum': COLOR }).errors[0], /a boolean as the value of a Color/);
});

test('? : with an anytype and another value', () => {
  assert.deepEqual(log(`
    Map names = new Map(Types::Integer, Types::String);
    names.insert(1, "one");
    str nameOf(int _n) { return names.exists(_n) ? names.lookup(_n) : "none"; }
    info(nameOf(1)); info(nameOf(2));
    container c = [7, NoYes::Yes];
    int n = conLen(c) > 1 ? conPeek(c, 1) : 0;
    NoYes y = conLen(c) > 5 ? NoYes::No : conPeek(c, 2);
    info(strFmt("%1 %2", n, y));`), ['one', 'none', '7 Yes']);
  // No source tells whether the result is a real or an int here.
  const mixed = run('Map m = new Map(Types::Integer, Types::Real); m.insert(1, 2.5); real r = m.exists(1) ? m.lookup(1) : 0;');
  assert.match(mixed.failure!.message, /Not supported yet: \? : with an anytype that holds a real, beside the type int/);
});

test('sleep waits and says how long', () => {
  const from = performance.now();
  assert.deepEqual(log('int t = sleep(30); info(t >= 30 && t < 3000 ? "slept" : int2Str(t));'), ['slept']);
  assert.ok(performance.now() - from >= 30);
});

test('breakpoint does nothing without the debugger, and can be a name', () => {
  assert.deepEqual(log('int breakpoint = 5; breakpoint; breakpoint = breakpoint + 1; if (breakpoint == 6) breakpoint; info(int2Str(breakpoint));'), ['6']);
});
