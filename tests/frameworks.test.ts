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

const CONTRACTS = `[DataContractAttribute]
class LineC
{
    ItemId item; int qty;
    [DataMemberAttribute("Item")] public ItemId parmItem(ItemId _i = item) { item = _i; return item; }
    [DataMember("Qty")] public int parmQty(int _i = qty) { qty = _i; return qty; }
}
[DataContract]
class HeadC
{
    str n; List lines = new List(Types::Class); int64 id; utcdatetime t; LineC first; List tags;
    [DataMember("Name")] public str parmN(str _n = n) { n = _n; return n; }
    [DataMember("Lines"), DataCollection(Types::Class, classStr(LineC))] public List parmLines(List _l = lines) { lines = _l; return lines; }
    [DataMember("Id")] public int64 parmId(int64 _n = id) { id = _n; return id; }
    [DataMember("EventTime")] public utcdatetime parmT(utcdatetime _n = t) { t = _n; return t; }
    [DataMember("First")] public LineC parmF(LineC _n = first) { first = _n; return first; }
    [DataMember("Tags"), DataCollection(Types::String)] public List parmTags(List _l = tags) { tags = _l; return tags; }
}
`;

test('FormJsonSerializer writes and reads contracts', () => {
  const main = (code: string): string => `${CONTRACTS}class R { public static void main(Args a) { ${code} } }`;
  // The empty time is the one in the payload that Microsoft's support team shows: 1 January 1900.
  assert.deepEqual(go(main('info(FormJsonSerializer::serializeClass(new HeadC()));')).log, ['{"EventTime":"/Date(-2208988800000)/","First":null,"Id":0,"Lines":[],"Name":"","Tags":null}']);
  // 1590738930000 is new Date('2020-05-29T07:55:30Z').getTime().
  const text = '{"EventTime":"/Date(1590738930000)/","First":{"Item":"A100","Qty":3},"Id":5637145327,"Lines":[{"Item":"A100","Qty":3}],"Name":"He said \\"hi\\" \\\\ x","Tags":["a","b"]}';
  const given = JSON.parse(text) as { Name: string };
  const r = go(main(`str json = '${text.replaceAll('\\', '\\\\')}'; HeadC c = FormJsonSerializer::deserializeObject(classNum(HeadC), json);
    info(c.parmN()); info(DateTimeUtil::toStr(c.parmT())); info(strFmt("%1 %2 %3", c.parmId(), c.parmF().parmItem(), c.parmLines().elements())); info(FormJsonSerializer::serializeClass(c));`));
  assert.deepEqual([r.failure?.message, r.log], [undefined, [given.Name, '2020-05-29T07:55:30', '5637145327 A100 1', text]]);
  const list = go(main(`List l = FormJsonSerializer::deserializeCollection(classNum(List), '[{"Item":"B","More":[1,{}]}, {"Qty":7}]', Types::Class, classStr(LineC)); ListEnumerator e = l.getEnumerator();
    while (e.moveNext()) { LineC c = e.current(); info(strFmt("%1|%2", c.parmItem(), c.parmQty())); }`));
  assert.deepEqual(list.log, ['B|0', '|7']);
});

test('FormJsonSerializer refuses what no source shows', () => {
  const real = '[DataContract] class C { real r; [DataMember("R")] public real parmR(real _r = r) { r = _r; return r; } }\n';
  const says = (code: string, message: RegExp): void => {
    const { failure, log } = go(`${real}${CONTRACTS}class R { public static void main(Args a) { ${code} } }`);
    assert.match([...log, failure?.message].join('\n'), message);
  };
  assert.deepEqual(go(`${real}class R { public static void main(Args a) { C c = FormJsonSerializer::deserializeObject(classNum(C), '{"R": 12.75}'); info(any2Str(c.parmR())); } }`).log, ['12.75']);
  says('info(FormJsonSerializer::serializeClass(new C()));', /value of the type Real/);
  says('HeadC c = new HeadC(); c.parmN("a & b"); info(FormJsonSerializer::serializeClass(c));', /character &/);
  says(`FormJsonSerializer::deserializeObject(classNum(HeadC), '{"Name": 5}');`, /the number 5 in Name/);
  says(`FormJsonSerializer::deserializeObject(classNum(HeadC), '{"name": "x"}');`, /name name for the data member Name/);
  says(`FormJsonSerializer::deserializeObject(classNum(HeadC), '{"Name": "x",}');`, /no JSON: "}" at position 14/);
  says(`FormJsonSerializer::deserializeObject(classNum(HeadC), '[1]');`, /needs an object/);
});

test('Ledger and CompanyInfo::current, and the data class of a report', () => {
  assert.deepEqual(go(`info(Ledger::accountingCurrency(CompanyInfo::current())); info(Ledger::find(Ledger::current()).PrimaryForLegalEntity == CompanyInfo::find().RecId ? "true" : "false");
changecompany("nord") { info(Ledger::reportingCurrency()); } info(CompanyInfo::findRecId(CompanyInfo::current()).DataArea);`).log, ['EUR', 'true', 'USD', 'dat']);
  assert.deepEqual(go(`[DataContract] class P { CustGroupId g; [DataMember("G")] public CustGroupId parmG(CustGroupId _g = g) { g = _g; return g; } }
[SRSReportParameterAttribute(classStr(P))]
class DP extends SRSReportDataProviderBase
{
    CustGroup t;
    [SRSReportDataSetAttribute(tableStr(CustGroup))] public CustGroup getT() { select t; return t; }
    public void processReport() { P p = this.parmDataContract(); select t where t.CustGroup == p.parmG(); }
}
class R { public static void main(Args a) { DP d = new DP(); P p = new P(); CustGroup g; p.parmG("20"); d.parmDataContract(p); d.processReport(); g = d.getT(); info(g.CustGroup); } }`).log, ['10']);
});
