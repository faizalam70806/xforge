// Collections, Args, Dialog, Box, SysTestCase and other classes of the system.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Answer } from '../src/engine/library/dialogs.ts';
import { run } from './helpers.ts';

function log(source: string, others: Record<string, string> = {}, answers: Answer[] = []): string[] {
  const r = run(source, others, {}, answers);
  assert.deepEqual([r.errors, r.failure], [[], undefined], source);
  return r.log;
}

function problem(source: string): string {
  const { errors, failure } = run(source);
  return errors[0]?.replace(/^\d+:\d+ /, '') ?? failure?.message ?? 'no problem';
}

test('Map and Set give their elements in order', () => {
  const source = `
    Map m = new Map(Types::Integer, Types::String);
    m.insert(30, "c"); m.insert(-4, "a"); m.insert(7, "b");
    MapEnumerator e = m.getEnumerator();
    str s;
    while (e.moveNext()) { s += strFmt("%1%2 ", e.currentKey(), e.currentValue()); }
    Set names = new Set(Types::String);
    names.add("pear"); names.add("Apple"); names.add("fig");
    SetIterator i = new SetIterator(names);
    while (i.more()) { s += i.value() + " "; i.next(); }
    info(s);`;
  assert.deepEqual(log(source), ['-4a 7b 30c Apple fig pear ']);
});

test('set operations', () => {
  const source = `
    Set a = new Set(Types::Integer); Set b = new Set(Types::Integer);
    a.add(1); a.add(2); a.add(3); b.add(3); b.add(4);
    int all(Set _s) { SetEnumerator e = _s.getEnumerator(); int n; while (e.moveNext()) { n = n * 10 + e.current(); } return n; }
    info(strFmt("%1 %2 %3 %4", all(Set::union(a, b)), all(Set::intersection(a, b)), all(Set::difference(a, b)), all(a)));`;
  assert.deepEqual(log(source), ['1234 3 12 123']);
});

test('collections check what goes into them', () => {
  assert.equal(problem('List l = new List(Types::Integer); l.addEnd("x");'), 'Not supported yet: a str in a collection of Types::Integer');
  assert.equal(problem('Map m = new Map(Types::Integer, Types::Integer); m.lookup(4);'), 'The map has no key 4. Check exists first.');
  assert.equal(problem('Map m = new Map(Types::Integer, Types::Integer); m.insert(1, 1); MapIterator i = new MapIterator(m); m.insert(2, 2); i.more();'), 'The Map has changed since this MapIterator was made. Make a new one.');
  assert.equal(problem('List l; l.addEnd(1);'), 'This object is null. It needs new before its members can be used.');
});

test('pack and create keep every element', () => {
  assert.deepEqual(log('List l = new List(Types::String); l.addEnd("a"); container c = l.pack(); l.addEnd("b"); info(strFmt("%1 %2", List::create(c).elements(), l.elements()));'), ['1 2']);
  assert.match(problem('Map::create(["a", 1]);'), /does not come from Map.pack/);
});

test('ListIterator.delete stands on the next element', () => {
  const source = `
    List l = new List(Types::Integer);
    for (int i = 1; i <= 5; i++) { l.addEnd(i); }
    ListIterator it = new ListIterator(l);
    while (it.more()) { if (it.value() mod 2 == 0) { it.delete(); } else { it.next(); } }
    info(l.toString());`;
  assert.deepEqual(log(source), ['<1, 3, 5>']);
});

const CALC = 'class Calc { public static int add(int _a, int _b) { return _a + _b; } public static int div2(int _a, int _b) { return _a div _b; } }';

test('Run on a test class shows pass or fail for each test method', () => {
  const source = `class CalcTest extends SysTestCase
{
    int count;
    public void setUp() { count++; info("setUp"); }
    public void tearDown() { info("tearDown"); }
    [SysTestMethod]
    public void addsTwoNumbers() { this.assertEquals(5, Calc::add(2, 3)); this.assertEquals(1, count, "a new object"); }
    public void testWrong()
    {
        this.assertEquals(6, Calc::add(2, 3), "sum");
        info("never");
    }
    public void testCrash() { Calc::div2(1, 0); }
    void helper() { }
}`;
  const r = run(source, { Calc: CALC });
  assert.deepEqual(r.errors, []);
  assert.equal(r.failure, undefined);
  assert.deepEqual(r.log, [
    'setUp', 'tearDown', 'addsTwoNumbers passed',
    'setUp', 'tearDown', 'testWrong failed: sum (expected 6, but got 5)',
    'setUp', 'tearDown', 'testCrash failed: A number is divided by zero.',
    '1 of 3 tests passed',
  ]);
  assert.deepEqual(r.places.filter((p) => p), ['first:10', 'Calc:1']);
});

test('assertions', () => {
  const body = (code: string): string[] => run(`class T extends SysTestCase { public void testIt() { ${code} } }`).log;
  assert.deepEqual(body('this.assertTrue(1 == 1); this.assertFalse(false); this.assertNull(null); this.assertNotNull(this); this.assertNotEqual(1, 2);'), ['testIt passed', '1 of 1 test passed']);
  assert.equal(body('this.assertEquals("a", "b");')[0], 'testIt failed: expected "a", but got "b"');
  assert.equal(body('this.assertEquals(NoYes::Yes, NoYes::No);')[0], 'testIt failed: expected Yes, but got No');
  assert.match(body('this.assertEquals(1, 1.0);')[0], /Not supported yet: assertEquals with an int and a real/);
});

test('infolog.clear in a test keeps the messages of the tests before it', () => {
  const r = run('class T extends SysTestCase { public void testA() { info("a"); } public void testB() { info("b"); infolog.clear(0); } }');
  assert.deepEqual(r.log, ['a', 'testA passed', 'testB passed', '2 of 2 tests passed']);
});

test('Box waits for an answer', () => {
  const source = `
    for (int i = 1; i <= 2; i++)
    {
        if (Box::yesNo(strFmt("Go on with %1?", i), DialogButton::No, "Question") == DialogButton::Yes) { info("yes"); } else { info("no"); }
    }
    Box::info("Done");
    info("end");`;
  const r = run(source, {}, {}, [{ button: 'Yes' }, { button: 'No' }, { button: 'Ok' }]);
  assert.deepEqual(r.log, ['yes', 'no', 'end']);
  assert.deepEqual([r.questions[0].text, r.questions[0].title, r.questions[0].standard], ['Go on with 1?', 'Question', 'No']);
});

test('Dialog asks for values', () => {
  const source = `
    Dialog dialog = new Dialog("New order");
    DialogField customer = dialog.addField(extendedTypeStr(CustAccount), "Customer");
    DialogField amount = dialog.addField(extendedTypeStr(AmountMST), "Amount");
    DialogField day = dialog.addField(extendedTypeStr(TransDate));
    DialogField ok = dialog.addField(enumStr(NoYes), "Express");
    customer.value("C1");
    dialog.run();
    if (dialog.closedOk())
    {
        real r = amount.value(); TransDate d = day.value(); NoYes n = ok.value(); str s = customer.value();
        info(strFmt("%1 %2 %3 %4", s, r * 2, d == mkDate(24, 12, 2026), n));
    }
    else { info("cancelled"); }`;
  const r = run(source, {}, {}, [{ button: 'Ok', values: ['C77', '12.5', '2026-12-24', '1'] }]);
  assert.deepEqual([r.errors, r.failure, r.log], [[], undefined, ['C77 25.00 true Yes']]);
  assert.deepEqual(r.questions[0].fields.map((f) => [f.label, f.input, f.value]), [['Customer', 'text', 'C1'], ['Amount', 'number', '0'], ['TransDate', 'date', ''], ['Express', 'choice', '0']]);
  assert.deepEqual(log(source, {}, [{ button: 'Cancel' }]), ['cancelled']);
});

test('Args, DictEnum, DictClass and the global cache', () => {
  assert.deepEqual(log('DictEnum e = new DictEnum(enumNum(Colour)); info(strFmt("%1 %2 %3 %4", e.name(), e.values(), e.index2Symbol(1), e.index2Value(1)));', {
    'Colour.enum': '{"extensible":false,"elements":[\n{"name":"Red","label":"Red","value":3},\n{"name":"Blue","label":"Sky","value":7}\n]}',
  }), ['Colour 2 Blue 7']);
  assert.deepEqual(log('info(strFmt("%1", new DictClass(classNum(Calc)).callStatic("add", 2, 5)));', { Calc: CALC }), ['7']);
  assert.equal(problem('new DictClass(classNum(List)).callStatic("x");'), 'Not supported yet: DictClass.callStatic for a class of the system');
  const r = run('class M { public static void main(Args _args) { _args.parm("p"); info(_args.parm()); } }');
  assert.deepEqual(r.log, ['p']);
});
