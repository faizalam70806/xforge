// A second connection, number sequences and SysExtensionAppClassFactory.
// What they do comes from the pages that src/engine/system/numbers.ts and extensions.ts name. The numbers fit to the rows in practice/business-rows.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { run, type Run } from './helpers.ts';

const go = (code: string): Run => run(code, {}, {}, [], { data: practiceData() });
const logs = (code: string, expected: string[]): void => {
  const { log, errors, failure } = go(code);
  assert.deepEqual(errors, [], code);
  assert.equal(failure?.message, undefined, code);
  assert.deepEqual(log, expected, code);
};
const refuses = (code: string, message: RegExp): void => {
  const { errors, failure } = go(code);
  assert.match(errors[0] ?? failure?.message ?? 'nothing', message, code);
};

test('a UserConnection has a transaction of its own', () => {
  logs('UserConnection c = new UserConnection(); c.ttsbegin(); info(strFmt("%1 %2", c.ttsLevel(), appl.ttsLevel())); c.ttscommit(); c.finalize();', ['1 0']);
  // The log stays when the work goes back, as in the example of DEVCSXppCallStackHandler in XppTools.
  logs(`CustGroup log, work; UserConnection c = new UserConnection();
try { ttsbegin; work.CustGroup = "W1"; work.insert(); log.setConnection(c); log.clear(); log.CustGroup = "L1"; log.insert(); throw error("stop"); }
catch { c.finalize(); }
while select work where work.CustGroup like "?1" info(work.CustGroup);`, ['stop', 'L1']);
  const change = 'select forupdate a where a.CustGroup == "10"; a.Name = "new"; a.update();';
  const show = (t: string): string => `select ${t} where ${t}.CustGroup == "10"; info(${t}.Name);`;
  // The other side sees a change after the commit, and ttsabort takes it back.
  logs(`CustGroup a, b; UserConnection c = new UserConnection(); a.setConnection(c); c.ttsbegin(); ${change} ${show('b')} ${show('a')} c.ttsabort(); ${show('a')} c.ttsbegin(); ${change} c.ttscommit(); ${show('b')}`,
    ['Shops', 'new', 'Shops', 'new']);
  logs(`CustGroup a, b; UserConnection c = new UserConnection(); a.setConnection(c); ttsbegin; delete_from b where b.CustGroup == "10"; ${show('a')} ttscommit; ${show('a')}`, ['Shops', '']);
  // The end of the program takes back what nobody has committed.
  const { changes } = go(`CustGroup a; UserConnection c = new UserConnection(); a.setConnection(c); c.ttsbegin(); ${change}`);
  assert.ok(!changes?.tables.custgroup?.rows.some((r) => r.includes('new')));
});

test('what a UserConnection does not know is refused', () => {
  const both = 'CustGroup a, b; UserConnection c = new UserConnection(); a.setConnection(c); ttsbegin; select forupdate b where b.CustGroup == "10"; b.Name = "m"; b.update(); c.ttsbegin();';
  refuses(`${both} select forupdate a where a.CustGroup == "10"; a.Name = "x"; a.update();`, /that another connection has changed in its open transaction/);
  refuses(`${both} update_recordset a setting Name = "x";`, /that another connection has changed in its open transaction/);
  refuses(`${both} b.clear(); b.CustGroup = "77"; b.insert(); a.clear(); a.CustGroup = "77"; a.insert();`, /with the same key as one that another connection has changed/);
  refuses('CustGroup a; UserConnection c = new UserConnection(); a.setConnection(c); c.finalize(); select a;', /after finalize of its UserConnection/);
  refuses('UserConnection c = new UserConnection(); c.ttsbegin(); c.finalize();', /finalize of a UserConnection whose transaction is still open/);
  refuses('UserConnection c = new UserConnection(); c.ttscommit();', /ttscommit of a UserConnection without its ttsbegin/);
  refuses('UserConnection c = new UserConnection(); c.ttsbegin(); c.createStatement();', /SQL statements of a UserConnection/);
  refuses('CustGroup a; a.setConnection(new Connection());', /setConnection with something else than a UserConnection/);
});

test('number sequences', () => {
  logs('NumberSeq s = NumberSeq::newGetNum(CustParameters::numRefCustAccount()); info(s.num()); s.used(); info(NumberSeq::newGetNum(CustParameters::numRefCustAccount()).num());', ['C0010', 'C0011']);
  logs('NumberSequenceReference r = SalesParameters::numRefSalesId(); info(r.numberSequenceTable().Txt); info(NumberSeq::newGetNumFromId(r.NumberSequenceId).num()); info(NumberSeq::newGetNum(PurchParameters::numRefPurchId()).num());', ['Sales orders', 'SO-1009', 'PO-2005']);
  // Learn: when a user cancels, a noncontinuous sequence has a gap.
  logs('ttsbegin; info(NumberSeq::newGetNumFromCode("Sales").num()); ttsabort; info(NumberSeq::newGetNumFromCode("Sales").num()); NumberSequenceTable t; select t where t.NumberSequence == "Sales"; info(int2Str(t.NextRec));', ['SO-1009', 'SO-1010', '1011']);
  // Learn: a continuous one gives the number out again.
  logs(`NumberSeq s; ttsbegin; s = NumberSeq::newGetNumFromCode("CustInv", null, true); info(s.num()); s.abort();
s = NumberSeq::newGetNumFromCode("CustInv", null, true); info(s.num()); s.used(); info(NumberSeq::newGetNumFromCode("CustInv").num()); ttscommit;
ttsbegin; info(NumberSeq::newGetNumFromCode("CustInv").num()); ttscommit; NumberSequenceList list; select count(RecId) from list; info(strFmt("%1", list.RecId));`, ['CI-0007', 'CI-0007', 'CI-0008', 'CI-0009', '0']);
  logs(`NumberSeq s; try { ttsbegin; s = NumberSeq::newGetNumFromCode("CustInv"); info(s.num()); throw error("stop"); } catch { s.abort(); }
ttsbegin; info(NumberSeq::newGetNumFromCode("CustInv").num()); ttscommit;`, ['CI-0007', 'stop', 'CI-0007']);
  // The example of the page: #####_2017 gives 00001_2017.
  logs('NumberSequenceTable t; t.NumberSequence = "Mine"; t.Lowest = 1; t.NextRec = 1; t.Highest = 99999; t.Format = "#####_2017"; t.insert(); info(NumberSeq::newGetNumFromCode("Mine").num()); info(NumberSeq::newGetNumFromCode("Mine").num());', ['00001_2017', '00002_2017']);
});

test('what no source says about number sequences is refused', () => {
  refuses('NumberSeq::newGetNumFromCode("Nothing");', /without a number sequence with the code "Nothing"/);
  refuses('NumberSeq::newGetNumFromCode("CustInv");', /outside of ttsbegin/);
  refuses('ttsbegin; NumberSeq::newGetNumFromCode("CustInv"); ttsabort; ttsbegin; NumberSeq::newGetNumFromCode("CustInv"); ttscommit;', /no source says when/);
  const own = (values: string): string => `NumberSequenceTable t; t.NumberSequence = "Mine"; t.NextRec = 1; t.Highest = 99; t.Format = "##"; ${values} t.insert(); NumberSeq::newGetNumFromCode("Mine");`;
  refuses(own('t.Format = "&&##";'), /the format "&&##"/);
  refuses(own('t.NextRec = 100;'), /after the highest number/);
  refuses(own('t.NextRec = 100; t.Highest = 1000;'), /fewer places/);
  refuses(own('t.Blocked = NoYes::Yes;'), /blocked or manual/);
  refuses('ttsbegin; NumberSequenceTable t; select forupdate t where t.NumberSequence == "Sales"; t.NextRec = 5; t.update(); NumberSeq::newGetNumFromCode("Sales"); ttscommit;', /another connection has changed/);
});

const SHAPES = `class KindAttribute extends SysAttribute implements SysExtensionIAttribute
{
    str kind; NoYes big;
    public void new(str _kind, NoYes _big = NoYes::No) { super(); kind = _kind; big = _big; }
    public str parmCacheKey() { return classStr(KindAttribute) + ";" + kind + enum2Symbol(enumNum(NoYes), big); }
    public boolean useSingleton() { return kind == "c"; }
}
abstract class Shape { int count; public abstract str name() { } public str text() { count++; return strFmt("%1 %2", this.name(), count); } }
[KindAttribute("c")] class Circle extends Shape { public str name() { return "circle"; } }
[Kind("s", NoYes::Yes)] class Square extends Shape { protected void new() { } public str name() { return "square"; } }
[Kind("s")] class Small extends Square { public str name() { return "small"; } }
[Kind("o")] class Other { }
class R { static Shape find(str _kind, NoYes _big = NoYes::No) { return SysExtensionAppClassFactory::getClassFromSysAttribute(classStr(Shape), new KindAttribute(_kind, _big)); }
public static void main(Args a) { %1 } }`;
const shapes = (code: string, text = SHAPES): string => text.replace('%1 } }', `${code} } }`);

test('SysExtensionAppClassFactory finds a class by its attribute', () => {
  logs(shapes('info(R::find("c").text()); info(R::find("c").text()); info(R::find("s", NoYes::Yes).text()); info(R::find("s", NoYes::Yes).text()); info(R::find("s").text()); info(R::find("o") ? "found" : "null"); info(R::find("x") ? "found" : "null");'),
    ['circle 1', 'circle 2', 'square 1', 'square 1', 'small 1', 'null', 'null']);
  refuses(shapes('R::find("s");', SHAPES.replace('[Kind("o")] class Other { }', '[Kind("s")] class Other extends Shape { public str name() { return ""; } }')), /Small and Other have the same attribute|Other and Small have the same attribute/);
  refuses(shapes('R::find("s");', SHAPES.replace(' + enum2Symbol(enumNum(NoYes), big)', '')), /whose parmCacheKey does not fit to its values/);
  refuses(shapes('R::find("s");', SHAPES.replace('[Kind("o")]', '[Kind(1, 2, 3)]')), /cannot read this attribute|KindAttribute|parameters/);
  refuses(shapes('SysExtensionAppClassFactory::getClassFromSysAttribute("Nothing", new KindAttribute("c"));'), /the number of the class Nothing/);
});
