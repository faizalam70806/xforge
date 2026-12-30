// What typical programs for Dynamics 365 build on: RunBase, the SysOperation framework, event handlers, queries with groups,
// the messages of the Infolog, dates and what a class can tell about itself.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProjectFiles } from './system-files.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { Answer } from '../src/engine/library/dialogs.ts';
import type { Host } from '../src/engine/runtime.ts';
import { run, type Run } from './helpers.ts';
import { readProgram } from './programs/read.ts';

const at = (iso: string): Partial<Host> => ({ now: () => Date.parse(iso) });

function go(source: string, others: Record<string, string> = {}, answers: Answer[] = [], host: Partial<Host> = {}): Run {
  return run(source, others, host, answers, { data: practiceData() });
}

function log(source: string, others: Record<string, string> = {}, answers: Answer[] = [], host: Partial<Host> = {}): string[] {
  const r = go(source, others, answers, host);
  assert.deepEqual([r.errors, r.failure], [[], undefined], source);
  return r.log;
}

function problem(source: string, others: Record<string, string> = {}): string {
  const { errors, failure } = go(source, others);
  return errors[0] ?? failure?.message ?? 'no problem';
}

/** Runs each expression and compares it with what strFmt makes of it. */
function values(list: [string, string][], before = ''): void {
  const got = log(`${before}\n${list.map(([code]) => `info(strFmt("%1", ${code}));`).join('\n')}`);
  assert.deepEqual(got.map((text, i) => [list[i][0], text]), list);
}

test('the classes of the system that are written in X++ have no mistakes', () => {
  assert.deepEqual(checkProjectFiles(), []);
});

const REPORT = `class DaysReport extends RunBase
{
    FromDate fromDate;
    int days;
    boolean isLong;
    DialogField fieldFrom, fieldDays, fieldLong;
    #define.CurrentVersion(1)
    #localmacro.CurrentList
        fromDate, days, isLong
    #endmacro

    public Object dialog()
    {
        DialogRunbase dialog = super();
        dialog.addGroup("Period");
        fieldFrom = dialog.addFieldValue(extendedTypeStr(FromDate), 1\\2\\2020, "From", "The first day");
        fieldDays = dialog.addField("int", "Days");
        fieldLong = dialog.addField(enumStr(NoYes), "Long");
        fieldLong.enabled(false);
        fieldDays.helpText("At least 1");
        DialogGroup more = dialog.addTabPage("More");
        more.caption(more.caption() + " values");
        return dialog;
    }
    public boolean getFromDialog()
    {
        fromDate = fieldFrom.value();
        days = fieldDays.value();
        return super();
    }
    public boolean validate(Object _calledFrom = null)
    {
        return days > 0 || checkFailed("Days must be more than 0.");
    }
    public container pack() { return [#CurrentVersion, #CurrentList]; }
    public boolean unpack(container _packed)
    {
        Version version = RunBase::getVersion(_packed);
        switch (version)
        {
            case #CurrentVersion:
                [version, #CurrentList] = _packed;
                break;
            default:
                return false;
        }
        return true;
    }
    public void run() { info(strFmt("%1 and %2 days", date2Str(fromDate, 321, DateDay::Digits2, DateSeparator::Slash, DateMonth::Digits2, DateSeparator::Slash, DateYear::Digits4), days)); }
    public static ClassDescription description() { return "Report of days"; }
    public static void main(Args _args)
    {
        DaysReport report = new DaysReport();
        if (report.prompt()) { report.runOperation(); }
        DaysReport other = new DaysReport();
        info(strFmt("%1 %2", other.unpack(report.pack()), other.unpack([7])));
        other.run();
    }
}`;

test('RunBase asks, checks, runs and packs', () => {
  const r = go(REPORT, {}, [{ button: 'Ok', values: ['', '2020-02-03', '0', '0', ''] }, { button: 'Ok', values: ['', '2020-02-03', '5', '1', ''] }]);
  assert.deepEqual([r.errors, r.failure], [[], undefined]);
  assert.deepEqual(r.log, ['Days must be more than 0.', '2020/02/03 and 5 days', 'true false', '2020/02/03 and 5 days']);
  const [question] = r.questions;
  assert.equal(question.title, 'Report of days');
  assert.deepEqual(question.fields!.map((f) => [f.label, f.input, f.value, f.help, f.isLocked]), [
    ['Period', 'group', '', undefined, undefined], ['From', 'date', '2020-02-01', 'The first day', undefined], ['Days', 'number', '0', 'At least 1', undefined], ['Long', 'choice', '0', undefined, true], ['More values', 'group', '', undefined, undefined],
  ]);
});

const CONTRACT = `[DataContractAttribute]
class GreetContract implements SysOperationValidatable, SysOperationInitializable
{
    str name;
    int times;
    [DataMemberAttribute('Times'), SysOperationLabelAttribute(literalStr("How often")), SysOperationHelpTextAttribute(literalStr("From 1 to 9")), SysOperationDisplayOrderAttribute('2')]
    public int parmTimes(int _times = times) { times = _times; return times; }
    [DataMemberAttribute, SysOperationDisplayOrderAttribute('1')]
    public str parmName(str _name = name) { name = _name; return name; }
    public void initialize() { times = 2; }
    public boolean validate() { return name != "" || checkFailed("Who?"); }
}`;
const SERVICE = `class GreetService extends SysOperationServiceBase
{
    public void greet(GreetContract _contract) { for (int i = 1; i <= _contract.parmTimes(); i++) { info("Hello " + _contract.parmName()); } }
}`;

test('the SysOperation framework builds the dialog from the contract', () => {
  const source = `class GreetController extends SysOperationServiceController
{
    public void new(str _class = '', str _method = '', SysOperationExecutionMode _mode = SysOperationExecutionMode::Synchronous) { super(_class, _method, _mode); }
    public static void main(Args _args)
    {
        GreetController c = new GreetController(classStr(GreetService), methodStr(GreetService, greet), SysOperationExecutionMode::Synchronous);
        c.parmDialogCaption("Greeting");
        info(strFmt("%1", c.startOperation()));
    }
}`;
  const files = { GreetContract: CONTRACT, GreetService: SERVICE };
  const r = go(source, files, [{ button: 'Ok', values: ['', '2'] }, { button: 'Ok', values: ['Ann', '2'] }]);
  assert.deepEqual([r.errors, r.failure], [[], undefined]);
  assert.deepEqual(r.log, ['Who?', 'Hello Ann', 'Hello Ann', 'Started']);
  assert.deepEqual([r.questions[0].title, r.questions[0].fields!.map((f) => [f.label, f.value, f.help])], ['Greeting', [['parmName', '', undefined], ['How often', '2', 'From 1 to 9']]]);
  assert.deepEqual(go(source, files, [{ button: 'Cancel' }]).log, ['Canceled']);
  assert.deepEqual(log(`SysOperationServiceController c = new SysOperationServiceController(classStr(GreetService), methodStr(GreetService, greet));
GreetContract contract = c.getDataContractObject();
c.parmShowDialog(false);
info(strFmt("%1", c.startOperation()));
contract.parmName("Bo"); contract.parmTimes(1);
c.startOperation();`, files), ['Who?', 'ValidationFailed', 'Hello Bo']);
});

test('messages have a path, and a program can read them', () => {
  const source = `class Import
{
    static void line(int _n) { setPrefix(strFmt("Line %1", _n)); info(getPrefix()); warning("odd"); }
    public static void main(Args _args)
    {
        setPrefix("Import");
        Import::line(1);
        Import::line(2);
        error("end");
        SysInfologEnumerator e = SysInfologEnumerator::newData(infolog.infologData());
        while (e.moveNext())
        {
            SysInfologMessageStruct m = SysInfologMessageStruct::construct(e.currentMessage());
            print m.message();
            if (e.currentException() == Exception::Warning) { Import::found(m); }
        }
    }
    static void found(SysInfologMessageStruct _m) { info(strFmt("%1 %2 %3", _m.prefixDepth(), _m.preFixTextElement(2), _m.message())); }
}`;
  assert.deepEqual(log(source), ['Import\tLine 1', 'odd', 'Import\tLine 2', 'odd', 'end', '2 Line 1 odd', '2 Line 2 odd']);
  assert.deepEqual(log(`info("a"); warning("b"); info(strFmt("%1", infolog.line()));
container all = infolog.cut();
info(strFmt("%1 %2", conLen(all), infolog.line()));
infolog.view(all); infolog.add(Exception::Error, "c");
info(strFmt("%1 %2", conLen(infolog.copy(2, 3)), infolog.text(3)));`), ['4 0', 'a', 'b', '2', 'c', '3 b']);
});

test('handlers for the events of a table', () => {
  const handlers = `class GroupHandlers
{
    [DataEventHandler(tableStr(CustGroup), DataEventType::Inserting)]
    public static void inserting(Common sender, DataEventArgs e) { CustGroup g = sender as CustGroup; g.Name = strUpr(g.Name); info("inserting " + g.CustGroup); }
    [DataEventHandler(tableStr(CustGroup), DataEventType::Inserted)]
    public static void inserted(Common sender, DataEventArgs e) { CustGroup g = sender as CustGroup; info(strFmt("inserted %1 %2", g.Name, g.RecId != 0)); }
    [DataEventHandler(tableStr(CustGroup), DataEventType::ValidatedWrite)]
    public static void checked(Common sender, DataEventArgs e)
    {
        ValidateEventArgs v = e as ValidateEventArgs; CustGroup g = sender as CustGroup;
        if (g.Name == "BAD") { v.parmValidateResult(checkFailed("Not this name")); }
    }
    [DataEventHandler(tableStr(CustGroup), DataEventType::ValidatedField)]
    public static void field(Common sender, DataEventArgs e) { ValidateFieldEventArgs v = e as ValidateFieldEventArgs; info(fieldId2Name(tableNum(CustGroup), v.parmFieldId())); }
    [DataEventHandler(tableStr(CustGroup), DataEventType::ModifiedField)]
    public static void modified(Common sender, DataEventArgs e) { ModifyFieldEventArgs m = e as ModifyFieldEventArgs; info("modified " + fieldId2Name(tableNum(CustGroup), m.parmFieldId())); }
    [DataEventHandler(tableStr(CustGroup), DataEventType::Deleting)]
    public static void deleting(Common sender, DataEventArgs e) { info("deleting"); }
}`;
  assert.deepEqual(log(`CustGroup g;
g.CustGroup = "T1"; g.Name = "test"; g.insert();
g.clear(); g.CustGroup = "T2"; g.Name = "BAD";
info(strFmt("%1", g.validateWrite()));
g.validateField(fieldNum(CustGroup, Name));
g.modifiedField(fieldNum(CustGroup, CustGroup));
g.doInsert();
ttsbegin;
select forupdate g where g.CustGroup == "T1"; info(g.Name); g.delete();
delete_from g where g.CustGroup == "T2";
ttscommit;`, { GroupHandlers: handlers }),
  ['inserting T1', 'inserted TEST true', 'Not this name', 'false', 'Name', 'modified CustGroup', 'TEST', 'deleting', 'deleting']);
  const before = 'class GroupH { [DataEventHandler(tableStr(CustGroup), DataEventType::ValidatingWrite)] public static void a(Common sender, DataEventArgs e) { ValidateEventArgs v = e as ValidateEventArgs; v.parmValidateResult(false); } }';
  assert.match(problem('CustGroup g; g.CustGroup = "T1"; g.validateWrite();', { GroupH: before }), /parmValidateResult\(false\) in a handler for ValidatingWrite/);
  // A table without any code, which has no class in its file.
  const plain = readProgram('x', '# x\n@table Plain: Id int | Id\n@file H\nclass H { [DataEventHandler(tableStr(Plain), DataEventType::Inserted)] public static void a(Common sender, DataEventArgs e) { info("inserted"); } }\n@run H\n=> x');
  assert.deepEqual(log('Plain p; p.Id = 1; p.insert();', plain.files), ['inserted']);
  assert.match(problem('info("x");\nGroupH::a(null, null);', { GroupH: 'class GroupH { [DataEventHandler(tableStr(Nothing), DataEventType::Inserted)] public static void a(Common sender, DataEventArgs e) { } }' }), /The table Nothing does not exist/);
});

test('handlers before and after a method', () => {
  const others = {
    Price: 'class Price { public real total(int _qty, real _price) { info(strFmt("total %1 %2", _qty, _price)); return _qty * _price; } public static str unit(str _name) { return _name; } }',
    PriceHandlers: `class PriceHandlers
{
    [PreHandlerFor(classStr(Price), methodStr(Price, total))]
    public static void before(XppPrePostArgs args) { if (args.existsArg("_qty")) { args.setArg("_qty", args.getArg("_qty") * 2); } }
    [PostHandlerFor(classStr(Price), methodStr(Price, total))]
    public static void after(XppPrePostArgs args)
    {
        Price p = args.getThis() as Price;
        args.setReturnValue(args.getReturnValue() + args.getArgNum(1));
        info(strFmt("%1", p != null));
    }
    [PostHandlerFor(classStr(Price), staticMethodStr(Price, unit))]
    public static void name(XppPrePostArgs args) { args.setArgNum(1, "x"); args.setReturnValue(args.getReturnValue() + "!"); }
}`,
  };
  assert.deepEqual(log('Price p = new Price(); info(strFmt("%1", p.total(3, 1.5))); info(Price::unit("kg"));', others), ['total 6 1.50', 'true', '15.00', 'kg!']);
  assert.match(problem('PriceH::a(null);', { ...others, PriceH: 'class PriceH { [PreHandlerFor(classStr(Price), methodStr(Price, nothing))] public static void a(XppPrePostArgs args) { } }' }), /no method|needs a method|has no/);
});

test('a static constructor runs once before the program', () => {
  assert.deepEqual(log('info(Rates::name()); info(Rates::name());', { Rates: 'class Rates { static str name; static void typeNew() { name += "euro"; } public static str name() { return name; } }' }), ['euro', 'euro']);
});

test('Query with groups, relations and an order', () => {
  assert.deepEqual(log(`Query q = new Query();
QueryBuildDataSource s = q.addDataSource(tableNum(SalesLine));
s.addSelectionField(fieldNum(SalesLine, SalesQty), SelectionField::Sum);
s.addSelectionField(fieldNum(SalesLine, RecId), SelectionField::Count);
s.addGroupByField(fieldNum(SalesLine, SalesId));
QueryRun r = new QueryRun(q);
int n; real qty;
while (r.next()) { SalesLine l = r.get(tableNum(SalesLine)); n++; qty += l.SalesQty; }
SalesLine all; SalesTable t;
select sum(SalesQty) from all;
select count(RecId) from t;
info(strFmt("%1 %2", qty == all.SalesQty, n == t.RecId));

q = new Query();
s = q.addDataSource(tableNum(SalesTable));
info(strFmt("%1", s.orderMode()));
s.orderMode(OrderMode::GroupBy);
s.addSortField(fieldNum(SalesTable, CustGroup));
r = new QueryRun(q); n = 0;
while (r.next()) { n++; }
SalesTable g; int m; while select g group by CustGroup { m++; }
info(strFmt("%1", n == m));`), ['true true', 'OrderBy', 'true']);
  assert.deepEqual(log(`Query q = new Query();
QueryBuildDataSource c = q.addDataSource(tableNum(CustTable));
QueryBuildDataSource t = c.addDataSource(tableNum(SalesTable));
t.relations(true);
c.addOrderByField(fieldNum(CustTable, AccountNum), SortOrder::Descending);
SysQuery::findOrCreateRange(c, fieldNum(CustTable, AccountNum)).value("C0001..C0002");
SysQuery::findOrCreateRange(c, fieldNum(CustTable, AccountNum)).status(1);
info(strFmt("%1 %2 %3", c.rangeCount(), SysQuery::countTotal(new QueryRun(q)), t.parentDataSource().name() == c.name()));
QueryRun r = new QueryRun(q);
while (r.next()) { SalesTable s = r.get(tableNum(SalesTable)); info(s.SalesId); }
t.enabled(false); c.firstOnly(true); c.firstFast(true);
info(strFmt("%1", SysQuery::countTotal(new QueryRun(q))));
c.sortClear(); c.firstOnly(false);
info(strFmt("%1 %2", SysQuery::countTotal(new QueryRun(q)), SysQuery::findOrCreateDataSource(q, tableNum(CustTable)).name() == c.name()));
t.enabled(true); t.relations(false); t.clearLinks();
new QueryRun(q).next();`.replace(/\nt\.enabled\(true\);.*\n.*$/, '')), ['1 3 true', 'SO-1003', 'SO-1001', 'SO-1005', '1', '2 true']);
  assert.match(problem(`Query q = new Query(); QueryBuildDataSource c = q.addDataSource(tableNum(CustTable)), t = c.addDataSource(tableNum(SalesTable));
t.relations(true); t.clearLinks(); t.relations(false); new QueryRun(q).next();`), /without addLink/);
  values([
    ['queryRange(1, 5)', '1..5'], ['queryNotValue("A")', '!A'], ['queryRangeConcat(queryRangeConcat("", 1), 2)', '1,2'], ['SysQuery::valueNot(10)', '!10'],
    ['SysQuery::valueUnlimited()', ''], ['SysQuery::valueNotEmptyString()', '!""'],
  ]);
});

test('Args carries a record and a name', () => {
  assert.deepEqual(log(`Args a = new Args(); CustGroup g = CustGroup::find("10");
info(strFmt("%1 %2 %3", a.dataset(), a.record() ? "record" : "none", a.menuItemName() == ""));
a.record(g); a.name("Groups");
CustGroup h = a.record() as CustGroup;
info(strFmt("%1 %2 %3", a.dataset() == tableNum(CustGroup), h.Name == g.Name, a.name()));`), ['0 none true', 'true true Groups']);
});

test('classes, enums and fields describe themselves', () => {
  const others = {
    Animal: 'abstract class Animal { public str sound() { return "?"; } }',
    Dog: 'class Dog extends Animal { public str sound() { return "Woof"; } public str twice(str _s, str _end = "!") { return _s + _s + _end; } }',
  };
  assert.deepEqual(log(`SysDictClass c = new SysDictClass(classNum(Dog));
Object o = c.makeObject();
info(strFmt("%1 %2 %3", c.name(), c.callObject("sound", o), c.callObject("twice", o, "a")));
info(strFmt("%1 %2 %3 %4", c.extend() == classNum(Animal), c.isAbstract(), new DictClass(classNum(Animal)).isAbstract(), c.id() == classNum(Dog)));
info(strFmt("%1 %2 %3", SysDictClass::isEqualOrSuperclass(classNum(Dog), classNum(Dog)), SysDictClass::isSuperclass(classNum(Dog), classNum(Dog)), SysDictClass::isSuperclass(classNum(Dog), classNum(Animal))));`, others),
  ['Dog Woof aa!', 'true false true true', 'true false true']);
  assert.match(problem('new DictClass(classNum(Animal)).makeObject();', others), /abstract/);
  values([
    ['e.id() == enumNum(NoYes)', 'true'], ['e.value2Symbol(1)', 'Yes'], ['e.value2Label(0)', 'No'], ['e.symbol2Value("yes")', '1'], ['enum2Symbol(enumNum(NoYes), 1)', 'Yes'],
    ['f.stringLen()', '10'], ['f.isSystem()', 'false'], ['f.isSql()', 'true'], ['f.arraySize()', '1'], ['f.enumId()', '0'], ['new SysDictField(tableNum(SalesTable), fieldNum(SalesTable, SalesStatus)).enumId() == enumNum(SalesStatus)', 'true'],
    ['fieldId2Name(t.id(), t.fieldNext(0))', 'CustGroup'], ['t.indexCnt()', '1'], ['u.indexCnt()', '1'], ['u.fieldNext(0) == t.fieldNext(0)', 'true'], ['indexId2Name(t.id(), indexName2Id(t.id(), "GroupIdx"))', 'GroupIdx'],
    ['tableId2PName(tableNum(CustGroup)) == tablePName(CustGroup)', 'true'], ['fieldId2PName(tableNum(CustGroup), fieldNum(CustGroup, Name)) == fieldPName(CustGroup, Name)', 'true'],
  ], 'SysDictEnum e = new SysDictEnum(enumNum(NoYes)); DictField f = new DictField(tableNum(CustGroup), fieldNum(CustGroup, CustGroup)); SysDictTable t = new SysDictTable(tableNum(CustGroup)); DictTable u = new DictTable(tableNum(CustGroup));');
});

test('records can be read again, and their fields have names', () => {
  assert.deepEqual(log(`CustGroup g = CustGroup::find("10"), h = CustGroup::find("10");
str old = g.Name;
g.Name = "changed"; g.reread(); info(strFmt("%1", g.Name == old));
g.setFieldValue(fieldStr(CustGroup, Name), "new"); info(g.getFieldValue("Name"));
buf2Buf(g, h); info(h.Name); h.clear(); buf2BufByName(g, h); info(h.Name);
g.disableCache(true); g.selectLocked(false); g.concurrencyModel(ConcurrencyModel::Optimistic);`), ['true', 'new', 'new', 'new']);
  assert.match(problem('CustGroup g; g.getFieldValue("Nothing");'), /has no field Nothing/);
});

test('orders of the practice tables start with their customer', () => {
  assert.deepEqual(log(`SalesTable t; SalesLine l; CustTable c = CustTable::find("C0001");
t.SalesId = "SO-9"; t.CustAccount = c.AccountNum; t.initFromCustTable(); t.insert();
l.initFromSalesTable(t); l.SalesQty = 3; l.SalesPrice = 2.5; l.LineAmount = l.calcLineAmount(); l.insert();
info(strFmt("%1 %2 %3 %4", t.CustGroup == c.CustGroup, l.SalesId, l.CustAccount, l.LineAmount));
info(strFmt("%1 %2", CompanyInfo::find().DataArea, (select count(RecId) from DataArea_).RecId));`.replace(/info\(strFmt\("%1 %2", CompanyInfo.*$/, 'DataArea d; int n; while select d { n++; } info(strFmt("%1 %2", CompanyInfo::find().DataArea, n));')),
  ['true SO-9 C0001 7.50', 'dat 2']);
});

test('dates: the borders of weeks, months, quarters and years', () => {
  values([
    ['dateStartWk(d)', '5/13/2024'], ['dateEndWk(d)', '5/19/2024'], ['dateStartMth(d)', '5/1/2024'], ['dateEndMth(d)', '5/31/2024'], ['dateStartQtr(d)', '4/1/2024'],
    ['dateEndQtr(d)', '6/30/2024'], ['dateStartYr(d)', '1/1/2024'], ['dateEndYr(d)', '12/31/2024'], ['dateMthFwd(31\\1\\2024, 1)', '2/29/2024'], ['maxDate()', '12/31/2154'],
    // The two dates of the example in the reference, which does not name the result: April to October are 7 months.
    ['intvMax(str2Date("10/5/2007", 213), str2Date("4/9/2007", 213), IntvScale::YearMonth)', '7'], ['intvNo(str2Date("10/5/2007", 213), str2Date("4/9/2007", 213), IntvScale::YearMonth)', '6'],
    ['intvNorm(d, d, IntvScale::Month)', '5/1/2024'], ['intvName(d, 1, IntvScale::WeekDay)', 'Thu'],
  ], 'date d = 15\\5\\2024;');
  assert.match(problem('info(strFmt("%1", intvNo(today(), dateNull(), IntvScale::Day)));'), /empty date/);
});

test('DateTimeUtil: months, limits, now and texts', () => {
  assert.deepEqual(log(`utcdatetime t = DateTimeUtil::parse("2024-01-31T10:00:00");
info(DateTimeUtil::toStr(DateTimeUtil::addMonths(t, 1)));
info(DateTimeUtil::toStr(DateTimeUtil::addYears(t, -1)));
info(strFmt("%1 %2", DateTimeUtil::minValue() == utcDateTimeNull(), DateTimeUtil::toStr(DateTimeUtil::maxValue())));
info(DateTimeUtil::toStr(DateTimeUtil::getSystemDateTime()));
info(strFmt("%1 %2", DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone()) == 24\\12\\2026, DateTimeUtil::getTimeNow(DateTimeUtil::getCompanyTimeZone())));
info(strFmt("%1 %2", DateTimeUtil::applyTimeZoneOffset(t, DateTimeUtil::getUserPreferredTimeZone()) == t, DateTimeUtil::removeTimeZoneOffset(t, DateTimeUtil::getUserPreferredTimeZone()) == t));`, {}, [], at('2026-12-24T01:00:05Z')),
  ['2024-02-29T10:00:00', '2023-01-31T10:00:00', 'true 2154-12-31T23:59:59', '2026-12-24T01:00:05', 'true 3605', 'true true']);
});

test('texts, lists and numbers of the class Global', () => {
  values([
    ['strSplit("a,b,c", ",").toString()', '<"a", "b", "c">'], ['conLen(list2Con(strSplit("a,b", ",")))', '2'], ['con2List([4, 5]).elements()', '2'], ['roundUp(1.21, 0.1)', '1.30'],
    ['roundDown(1.29, 0.1)', '1.20'], ['date2StrUsr(3\\2\\2024, DateFlags::FormatAll)', '2/3/2024'], ['minInt()', '-2147483648'], ['dateMax()', '12/31/2154'],
  ]);
  assert.match(problem('info(strFmt("%1", roundUp(-1.21, 0.1)));'), /negative number/);
  assert.deepEqual(log('try { throw error("a"); } catch { exceptionTextFallThrough(); }'), ['a']);
  assert.deepEqual(go('throw error(Error::wrongUseOfFunction("sell"));').log, ['Function sell has been incorrectly called.']);
});

test('Stack, Random and the object cache', () => {
  assert.deepEqual(log(`Stack s = new Stack(); s.push([1]); s.push([2, 3]);
info(strFmt("%1 %2 %3 %4", conLen(s.peek()), conLen(s.pop()), conLen(s.pop()), s.qty()));
StackBase n = new StackBase(Types::Integer); n.push(4); info(strFmt("%1", n.pop()));
RandomGenerate g = RandomGenerate::construct(); g.parmSeed(5);
boolean ok = true;
for (int i = 0; i < 200; i++) { int x = g.randomInt(3, 6); ok = ok && x >= 3 && x <= 6; }
info(strFmt("%1 %2", ok, new Random(7).nextInt() == new Random(7).nextInt()));
SysGlobalObjectCache cache = classFactory.globalObjectCache();
cache.insert("scope", ["key"], [42]);
info(strFmt("%1 %2", conPeek(cache.find("scope", ["key"]), 1), new SysGlobalObjectCache().find("scope", ["other"]) == conNull()));
cache.remove("scope", ["key"]); info(strFmt("%1", conLen(cache.find("scope", ["key"]))));`), ['2 2 1 0', '4', 'true true', '42 true', '0']);
  assert.deepEqual(go('new Stack().pop();').log, ['The stack is empty.']);
});

// The way of XppTools (DEVLicenseModifiedTables): pack puts the query beside the other values, unpack makes it again.
test('a query goes into a container and comes back', () => {
  const r = run(`
    Query query = new Query();
    QueryBuildDataSource customers = query.addDataSource(tableNum(CustTable));
    customers.addRange(fieldNum(CustTable, CustGroup)).value("10");
    QueryBuildDataSource orders = customers.addDataSource(tableNum(SalesTable), "Orders");
    orders.relations(true);
    orders.addSortField(fieldNum(SalesTable, SalesId), SortOrder::Descending);

    str found(QueryRun _run)
    {
        str list;
        while (_run.next())
        {
            SalesTable order = _run.get(tableNum(SalesTable));
            list += order.SalesId + " ";
        }
        return list;
    }

    container saved = [1, new QueryRun(query).pack()];
    str before = found(new QueryRun(query));
    customers.findRange(fieldNum(CustTable, CustGroup)).value("20");
    str changed = found(new QueryRun(query));

    int version;
    container packed;
    [version, packed] = saved;
    QueryRun again = new QueryRun(packed);
    str after = found(again);
    info(strFmt("%1 %2 %3", before != "", before == after, before == changed));
    info(strFmt("%1 %2", again.query().dataSourceNo(2).name(), again.query().dataSourceNo(2).parentDataSource() == again.query().dataSourceNo(1)));
    info(strFmt("%1 %2", SysQuery::isPackedOk(packed), SysQuery::isPackedOk(conNull())));

    // The copy is a query of its own.
    Query copy = new Query(again.query().pack());
    copy.dataSourceNo(1).clearRanges();
    info(strFmt("%1 %2", copy.dataSourceNo(1).rangeCount(), again.query().dataSourceNo(1).rangeCount()));
  `, {}, {}, [], { data: practiceData() });
  assert.deepEqual([r.errors, r.failure], [[], undefined]);
  assert.deepEqual(r.log, ['true true false', 'Orders true', 'true false', '0 1']);
});

test('what is inside of a packed query stays closed', () => {
  for (const code of ['conLen(c)', 'conPeek(c, 1)']) {
    assert.match(run(`container c = new Query().pack(); info(strFmt("%1", ${code}));`).failure!.message, /Not supported yet/, code);
  }
  assert.match(run('container c = new Query().pack(); QueryRun q = new QueryRun(c);').failure!.message, /does not come from QueryRun.pack/);
});

test('a test can expect an exception', () => {
  const methods = `[SysTestMethod] public void right() { this.parmExceptionExpected(true, "stop it"); throw error("stop it"); }
[SysTestMethod] public void anyOne() { this.parmExceptionExpected(true); throw error("whatever"); }
[SysTestMethod] public void none() { this.parmExceptionExpected(true); }
[SysTestMethod] public void other() { this.parmExceptionExpected(true, "stop it"); throw error("go on"); }
[SysTestMethod] public void assertion() { this.parmExceptionExpected(true); this.assertTrue(false); }
[SysTestMethod] public void tookBack() { this.parmExceptionExpected(true); this.parmExceptionExpected(false); }`;
  const { log: said } = go(`class T extends SysTestCase { ${methods} }`);
  assert.deepEqual(said.filter((l) => /passed|failed/.test(l)), [
    'right passed', 'anyOne passed', 'none failed: it expected an exception, but there was none', 'other failed: Exception::Error is thrown, and no catch takes it., but it expected "stop it"',
    'assertion failed: expected true, but got false', 'tookBack passed', '3 of 6 tests passed',
  ]);
});
