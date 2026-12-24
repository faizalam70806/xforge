// Functions and methods that no case of the real compiler uses. The expected values follow Microsoft's reference
// (or plain mathematics), not the output of the playground. COMPATIBILITY.md lists them as "checked against the docs only".

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { run } from './helpers.ts';

/** Runs the statements and compares each value with the text next to it. */
function values(name: string, before: string, rows: [string, string][]): void {
  test(name, () => {
    const asks = rows.map(([code]) => `info(strFmt("%1", ${code}));`).join('\n');
    const { log, errors, failure } = run(`${before}\n${asks}`, {}, {}, [], { data: practiceData() });
    assert.deepEqual(errors, []);
    assert.equal(failure, undefined);
    assert.deepEqual(log.slice(-rows.length).map((text, i) => `${rows[i][0]} = ${text}`), rows.map(([code, expected]) => `${code} = ${expected}`));
  });
}

values('text functions', '', [
  ['strColSeq("ÀÇÉ Abc")', 'ace abc'],
  ['strContains("The Cat", "cat")', 'true'],
  ['strContains("The Cat", "dog")', 'false'],
  ['strStartsWith("Playground", "Play")', 'true'],
  ['strStartsWith("Playground", "ground")', 'false'],
  ['strEndsWith("Playground", "ground")', 'true'],
  ['strEndsWith("Playground", "Play")', 'false'],
  ['literalStr("@SYS1 stays")', '@SYS1 stays'],
]);

values('functions that change the type', 'anytype number = 7; anytype text = "12"; anytype day = 24\\12\\2026; NoYes answer = any2Enum(1); NoYes other = anyToEnum(0); guid g = str2Guid("{12345678-1234-1234-1234-123456789012}");', [
  ['anyToInt(text)', '12'],
  ['anyToInt64(number)', '7'],
  ['anyToReal(number)', '7.00'],
  ['anyToStr(number)', '7'],
  ['date2Str(anyToDate(day), 321, 2, 3, 2, 3, 4)', '2026-12-24'],
  ['answer == NoYes::Yes', 'true'],
  ['other == NoYes::No', 'true'],
  ['any2Guid(g) == g', 'true'],
  ['anyToGuid(g) == g', 'true'],
]);

values('the largest numbers', '', [['maxInt()', '2147483647'], ['intMax()', '2147483647'], ['int64Max()', '9223372036854775807']]);

values('mathematics', '', [
  ['num2Str(exp(1), 0, 6, 1, 0)', '2.718282'],
  ['num2Str(sin(1), 0, 6, 1, 0)', '0.841471'],
  ['num2Str(tan(1), 0, 6, 1, 0)', '1.557408'],
  ['num2Str(acos(0.5), 0, 6, 1, 0)', '1.047198'],
  ['num2Str(sinh(1), 0, 6, 1, 0)', '1.175201'],
  ['num2Str(cosh(1), 0, 6, 1, 0)', '1.543081'],
  ['num2Str(tanh(1), 0, 6, 1, 0)', '0.761594'],
  // 100 grow to 1000 with 10 percent for each period: ln(10) / ln(1.1).
  ['num2Str(cTerm(0.1, 1000, 100), 0, 4, 1, 0)', '24.1589'],
]);

values('dates', 'utcdatetime t = DateTimeUtil::newDateTime(29\\2\\2024, 45296);', [
  ['nextYr(29\\2\\2024) == 28\\2\\2025', 'true'],
  ['systemDateGet() == today()', 'true'],
  ['timeNow() >= 0 && timeNow() < 86400', 'true'],
  ['DateTimeUtil::minute(t)', '34'],
  ['DateTimeUtil::second(t)', '56'],
  ['DateTimeUtil::date(t) == 29\\2\\2024', 'true'],
  ['DateTimeUtil::time(t)', '45296'],
  ['DateTimeUtil::time(DateTimeUtil::addMinutes(t, 2))', '45416'],
  ['DateTimeUtil::time(DateTimeUtil::addSeconds(t, 5))', '45301'],
  ['datetime2Str(utcDateTimeNull()) == ""', 'true'],
]);

values('List', `List a = new List(Types::Integer); List b = new List(Types::Integer); List none = new List(Types::String);
a.addEnd(1); a.addEnd(2); b.addEnd(3);
List both = List::merge(a, b);
a.appendList(b);
ListEnumerator e = a.getEnumerator(); e.moveNext(); e.moveNext(); e.reset(); e.moveNext();
ListIterator i = new ListIterator(a); i.next(); i.begin();
ListIterator last = new ListIterator(a); last.end();`, [
  ['none.empty()', 'true'],
  ['a.empty()', 'false'],
  ['a.typeId() == Types::Integer', 'true'],
  ['a.elements()', '3'],
  ['both.elements()', '3'],
  ['e.current()', '1'],
  ['i.value()', '1'],
  ['last.more()', 'false'],
]);

values('Set', `Set s = new Set(Types::Integer); Set none = new Set(Types::Integer);
s.add(5); s.add(3); s.add(9); s.remove(9);
boolean wasThere = s.remove(77);
Set copy = Set::create(s.pack());
SetEnumerator e = s.getEnumerator(); e.moveNext(); e.moveNext(); e.reset(); e.moveNext(); int smallest = e.current();
SetIterator i = new SetIterator(s); i.next(); i.begin();
int first = i.value();
i.delete();
SetIterator last = new SetIterator(s); last.end();`, [
  ['wasThere', 'false'],
  ['none.empty()', 'true'],
  ['s.typeId() == Types::Integer', 'true'],
  ['copy.elements()', '2'],
  ['smallest', '3'],
  ['first', '3'],
  ['i.value()', '5'],
  ['s.elements()', '1'],
  ['last.more()', 'false'],
]);

values('Map', `Map m = new Map(Types::String, Types::Integer); Map none = new Map(Types::String, Types::Integer);
m.insert("b", 2); m.insert("a", 1); m.insert("c", 3); m.insert("d", 4); m.remove("d");
MapEnumerator e = m.getEnumerator(); e.moveNext(); e.moveNext(); e.reset(); e.moveNext(); str smallest = e.currentKey();
MapIterator i = new MapIterator(m); i.next();
str key = i.domainValue(); int value = i.rangeValue(); container pair = i.valuePair();
boolean found = i.find("c"); int c = i.value(); boolean lost = new MapIterator(m).find("zz");
MapIterator gone = new MapIterator(m); gone.delete();
MapIterator last = new MapIterator(m); last.end();`, [
  ['none.empty()', 'true'],
  ['m.keyType() == Types::String', 'true'],
  ['m.valueType() == Types::Integer', 'true'],
  ['m.keySet().in("b") && m.keySet().elements() == 2', 'true'],
  ['m.valueSet().in(3) && m.valueSet().elements() == 2', 'true'],
  ['smallest', 'a'],
  // The iterator starts on the first element, so next goes to the second one.
  ['key', 'b'],
  ['value', '2'],
  ['con2Str(pair)', 'b,2'],
  ['found', 'true'],
  ['c', '3'],
  ['lost', 'false'],
  ['m.elements()', '2'],
  ['last.more()', 'false'],
]);

values('Array and Struct', `Array a = new Array(Types::Integer); a.value(1, 10); a.value(2, 20);
Array copy = Array::create(a.pack());
Struct s = new Struct("int age; str name"); s.value("age", 7); s.value("name", "Mira");
Struct other = Struct::create(s.pack());
int at = s.index("name"); anytype byIndex = s.valueIndex(at);
s.remove("age");`, [
  ['a.typeId() == Types::Integer', 'true'],
  ['copy.value(2)', '20'],
  ['copy.lastIndex()', '2'],
  ['byIndex', 'Mira'],
  ['other.value("age")', '7'],
  ['s.fields()', '1'],
  ['s.exists("age")', 'false'],
]);

values('Args, DictEnum, DictClass and the global cache', `Args args = new Args(); List list = new List(Types::Integer);
args.parmObject(list); args.caller(list);
DictEnum names = new DictEnum(enumNum(NoYes)); DictClass cls = new DictClass(classNum(List));
SysGlobalCache cache = infolog.globalCache(); cache.set("owner", 1, "kept");
SysGlobalCache same = classFactory.globalCache();`, [
  ['args.parmObject() == list', 'true'],
  ['args.caller() == list', 'true'],
  ['names.index2Label(1)', 'Yes'],
  ['cls.name()', 'List'],
  ['cache.isSet("owner", 1)', 'true'],
  ['cache.isSet("owner", 2)', 'false'],
  ['cache.get("owner", 1)', 'kept'],
]);

values('enumerators can also be made with new', 'List l = new List(Types::Integer); l.addEnd(4); Set s = new Set(Types::Integer); s.add(5); Map m = new Map(Types::Integer, Types::Integer); m.insert(6, 7); ListEnumerator a = new ListEnumerator(l); SetEnumerator b = new SetEnumerator(s); MapEnumerator c = new MapEnumerator(m); a.moveNext(); b.moveNext(); c.moveNext();', [
  ['a.current()', '4'],
  ['b.current()', '5'],
  ['c.currentKey()', '6'],
  ['c.currentValue()', '7'],
]);

test('DictClass.callStatic runs a static method', () => {
  const { log, errors } = run('class Start { static void main(Args _args) { DictClass c = new DictClass(classNum(Start)); info(strFmt("%1", c.callStatic("twice", 21))); } static int twice(int _n) { return _n * 2; } }');
  assert.deepEqual([errors, log], [[], ['42']]);
});

test('Dialog has a title, a text and labels', () => {
  const { questions, errors } = run('Dialog d = new Dialog(); d.caption("Tea"); d.addText("Choose"); DialogField f = d.addField("Name"); f.label("Guest"); d.run();', {}, {}, [{ button: 'Ok', values: ['Jon'] }]);
  assert.deepEqual(errors, []);
  assert.equal(questions[0].title, 'Tea');
  assert.match(JSON.stringify(questions[0]), /Choose/);
  assert.match(JSON.stringify(questions[0].fields), /Guest/);
});

test('each Box has its buttons', () => {
  const code = `Box::info("a"); Box::warning("b"); Box::stop("c");
info(strFmt("%1", Box::yesNo("d", DialogButton::Yes) == DialogButton::No));
info(strFmt("%1", Box::okCancel("e", DialogButton::Ok) == DialogButton::Cancel));
info(strFmt("%1", Box::yesNoCancel("f", DialogButton::Yes) == DialogButton::Cancel));`;
  const { questions, log, errors } = run(code, {}, {}, ['Ok', 'Ok', 'Ok', 'No', 'Cancel', 'Cancel'].map((button) => ({ button })));
  assert.deepEqual(errors, []);
  assert.deepEqual(questions.map((q) => q.buttons.map((b) => b.name).join(' ')), ['Ok', 'Ok', 'Ok', 'Yes No', 'Ok Cancel', 'Yes No Cancel']);
  assert.deepEqual(log, ['true', 'true', 'true']);
});

test('fail ends a test', () => {
  const { log } = run('class T extends SysTestCase { public void testOne() { this.fail("broken on purpose"); } }');
  assert.match(log.join('\n'), /broken on purpose/);
  assert.match(log.join('\n'), /0 of 1 tests? passed/);
});

values('methods of a record', `CustGroup g; CustGroup changed;
ttsbegin;
g.CustGroup = "T1"; g.Name = "Test"; g.write();
select forupdate changed where changed.CustGroup == "T1"; changed.Name = "Changed"; changed.write();
ttscommit;
changed.modifiedField(fieldNum(CustGroup, Name));
container packed = buf2Con(changed); CustGroup back = con2Buf(packed);`, [
  ['CustGroup::find("T1").Name', 'Changed'],
  ['changed.validateField(fieldNum(CustGroup, Name))', 'true'],
  ['changed.validateDelete()', 'true'],
  ['changed.skipDeleteActions(true)', 'true'],
  ['changed.skipAosValidation(true)', 'true'],
  ['back.Name', 'Changed'],
]);

for (const cls of ['DictTable', 'SysDictTable']) {
  values(cls, `${cls} t = new ${cls}(tableNum(CustGroup)); CustGroup made = t.makeRecord();`, [
    ['t.id() == tableNum(CustGroup)', 'true'],
    ['t.name()', 'CustGroup'],
    ['t.label() != ""', 'true'],
    ['t.fieldName(t.fieldName2Id("name"))', 'Name'],
    ['t.fieldCnt() > 0', 'true'],
    ['t.fieldName(t.fieldCnt2Id(1))', 'CustGroup'],
    ['made.RecId', '0'],
  ]);
}

values('DictField and DictType', `DictField f = new DictField(tableNum(CustGroup), fieldNum(CustGroup, CustGroup)); DictType t = new DictType(extendedTypeNum(CustAccount));`, [
  ['f.id() == fieldNum(CustGroup, CustGroup)', 'true'],
  ['f.name()', 'CustGroup'],
  ['f.label() != ""', 'true'],
  ['f.mandatory()', 'true'],
  ['f.baseType() == Types::String', 'true'],
  ['t.name()', 'CustAccount'],
]);

values('RecordSortedList', `CustGroup g; CustGroup each; str names; RecordSortedList list = new RecordSortedList(tableNum(CustGroup));
list.sortOrder(fieldNum(CustGroup, Name));
while select g where g.CustGroup != "40" { list.ins(g); }
boolean more = list.first(each);
while (more) { names += each.CustGroup + " "; more = list.next(each); }`, [
  // Large customers, Online, Shops
  ['names', '20 30 10 '],
]);

values('Query, its data sources and ranges', `Query q = new Query(); QueryBuildDataSource c = q.addDataSource(tableNum(CustTable), "Customers"); QueryBuildDataSource o = c.addDataSource(tableNum(SalesTable));
o.joinMode(JoinMode::ExistsJoin); o.addLink(fieldNum(CustTable, AccountNum), fieldNum(SalesTable, CustAccount));
c.addRange(fieldNum(CustTable, CustGroup)).value("20"); c.addRange(fieldNum(CustTable, Currency)).value("USD");
int ranges = c.rangeCount(); int field = c.range(2).field(); str value = c.findRange(fieldNum(CustTable, CustGroup)).value();
c.clearRanges(); c.addRange(fieldNum(CustTable, CustGroup)).value("20"); c.update(false);
boolean before = q.allowCrossCompany();
QueryRun r = new QueryRun(q); r.next(); CustTable first = r.getNo(1); int count = 1; while (r.next()) { count++; }`, [
  ['q.dataSourceCount()', '2'],
  ['q.dataSourceNo(1).name()', 'Customers'],
  ['q.dataSourceTable(tableNum(SalesTable)).table() == tableNum(SalesTable)', 'true'],
  ['o.joinMode() == JoinMode::ExistsJoin', 'true'],
  ['ranges', '2'],
  ['field == fieldNum(CustTable, Currency)', 'true'],
  ['value', '20'],
  ['before', 'false'],
  ['first.AccountNum', 'C0003'],
  // C0003 and C0008 have an order, C0005 has none.
  ['count', '2'],
  ['r.query() != null', 'true'],
]);
