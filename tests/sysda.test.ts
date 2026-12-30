// The examples of Microsoft's page "Access data by using the SysDa classes", in our own words, and what X++ statements say to the same searches.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { writeTableFile, type FieldDesign } from '../src/engine/tables.ts';
import { run, type Run } from './helpers.ts';

const field = (name: string, type: string): FieldDesign => ({ name, type, label: '', mandatory: false });
const TABLES = {
  'TestTable.table': writeTableFile('', { label: '', type: 'Regular', company: true, created: false, modified: false, fields: [field('stringField', 'str 20'), field('intField', 'int'), field('realField', 'real')], indexes: [] }),
};
const FILL = `TestTable t, t1; int i; ttsbegin; for (i = 1; i <= 10; i++) { t.clear(); t.intField = i * 10; t.stringField = "s" + int2Str(i); t.realField = i / 4; t.insert(); } ttscommit;\n`;
const go = (code: string, others: Record<string, string> = TABLES): Run => run(FILL + code, others, {}, [], { data: practiceData() });
const logs = ({ log, errors, failure }: Run, expected: string[]): void => {
  assert.deepEqual(errors, []);
  assert.equal(failure?.message, undefined);
  assert.deepEqual(log, expected);
};
const refuses = (code: string, message: RegExp): void => {
  const { errors, failure } = go(code);
  assert.match(errors[0] ?? failure?.message ?? 'nothing', message, code);
};

test('SysDa searches as on Microsoft\'s page', () => {
  logs(go(`var qe = new SysDaQueryObject(t);
var s = qe.projection().add(fieldStr(TestTable, intField)).add(fieldStr(TestTable, stringField));
qe.WhereClause(new SysDaLessThanOrEqualsExpression(new SysDaFieldExpression(t, fieldStr(TestTable, intField)), new SysDaValueExpression(30)));
qe.OrderByClause().addDescending(fieldStr(TestTable, intField));
var so = new SysDaSearchObject(qe);
var ss = new SysDaSearchStatement();
while (ss.findNext(so)) { info(strFmt("%1 %2", t.stringField, t.realField)); }
info(strFmt("[%1]", t.stringField));`), ['s3 0.00', 's2 0.00', 's1 0.00', '[]']);
  // Conformance pH08, with the name nextRecord.
  logs(go('CustGroup g; SysDaSearchObject so = new SysDaSearchObject(new SysDaQueryObject(g)); SysDaSearchStatement ss = new SysDaSearchStatement(); int n; while (ss.nextRecord(so)) n++; info(strFmt("%1", n > 0));'), ['true']);
  logs(go(`Array array = new Array(Types::Integer); array.value(1, 20); array.value(2, 70);
SysDaQueryObject qe = new SysDaQueryObject(t);
qe.firstOnlyHint = SysDaFirstOnlyHint::FirstOnly10;
qe.whereClause(new SysDaInExpression(new SysDaFieldExpression(t, fieldStr(TestTable, intField)), new SysDaValueExpression(array.pack())));
SysDaSearchObject so = new SysDaSearchObject(qe); SysDaSearchStatement ss = new SysDaSearchStatement();
while (ss.findNext(so)) info(t.stringField);`), ['s2', 's7']);
  logs(go(`CustTrans custTrans; Array array = new Array(Types::Enum); array.value(1, LedgerTransType::Payment);
SysDaQueryObject qe = new SysDaQueryObject(custTrans);
qe.whereClause(new SysDaInExpression(new SysDaFieldExpression(custTrans, fieldStr(CustTrans, TransType)), new SysDaValueExpression(array.pack())));
SysDaSearchObject so = new SysDaSearchObject(qe); SysDaSearchStatement ss = new SysDaSearchStatement(); int n;
while (ss.findNext(so)) n++; info(int2Str(n));`), ['4']);
});

test('SysDa changes records as on Microsoft\'s page', () => {
  logs(go(`var uo = new SysDaUpdateObject(t);
uo.settingClause().add(fieldStr(TestTable, stringField), new SysDaValueExpression("fifty")).add(fieldStr(TestTable, realField), new SysDaPlusExpression(new SysDaFieldExpression(t, "realField"), new SysDaValueExpression(1)));
uo.whereClause(new SysDaEqualsExpression(new SysDaFieldExpression(t, fieldStr(TestTable, intField)), new SysDaValueExpression(50)));
ttsbegin; new SysDaUpdateStatement().update(uo); ttscommit;
select t1 where t1.intField == 50; info(strFmt("%1 %2 %3", t1.stringField, t1.realField, t.RowCount()));
select count(RecId) from t1 where t1.stringField == "fifty"; info(strFmt("%1", t1.RecId));`), ['fifty 2.25 1', '1']);
  logs(go(`var io = new SysDaInsertObject(t); io.fields().add(fieldStr(TestTable, stringField)).add(fieldStr(TestTable, intField));
CustGroup source; var qe = new SysDaQueryObject(source); var s1 = qe.projection().Add(fieldStr(CustGroup, Name)).AddValue(4711);
qe.WhereClause(new SysDaEqualsExpression(new SysDaFieldExpression(source, fieldStr(CustGroup, CustGroup)), new SysDaValueExpression("10")));
io.query(qe); var insertStmt = new SysDaInsertStatement(); ttsbegin; insertStmt.insert(io); ttscommit;
while select t1 where t1.intField == 4711 info(t1.stringField);`), ['Shops']);
  logs(go(`t1.intField = 15; t1.insert(); var qe = new SysDaQueryObject(t); qe.projection().add("intField");
qe.WhereClause(new SysDaEqualsExpression(new SysDaModExpression(new SysDaFieldExpression(t, "intField"), new SysDaValueExpression(20)), new SysDaValueExpression(0)));
var ds = new SysDaDeleteStatement(); ttsbegin; ds.delete(new SysDaDeleteObject(qe)); ttscommit;
info(strFmt("%1", t.RowCount())); select count(RecId) from t1; info(strFmt("%1", t1.RecId));`), ['5', '6']);
});

test('SysDa finds the same records as select', () => {
  const rest = (type: string): string => `SysDaSearchObject so = new SysDaSearchObject(${type}); SysDaSearchStatement ss = new SysDaSearchStatement();`;
  logs(go(`SalesTable h, h2; SalesLine l, l2; str a, b;
var q = new SysDaQueryObject(h); var j = new SysDaQueryObject(l);
q.projection().add("SalesId"); j.projection().addSum("LineAmount").addCount("RecId"); q.groupByClause().add("SalesId"); q.orderByClause().add("SalesId");
q.joinClause(SysDaJoinKind::InnerJoin, j);
j.whereClause(new SysDaAndExpression(new SysDaEqualsExpression(new SysDaFieldExpression(l, "SalesId"), new SysDaFieldExpression(h, "SalesId")), new SysDaNotExpression(new SysDaLikeExpression(new SysDaFieldExpression(l, "ItemId"), new SysDaValueExpression("S*")))));
${rest('q')}
while (ss.findNext(so)) a += strFmt("%1 %2 %3,", h.SalesId, l.LineAmount, l.RecId);
while select SalesId from h2 group by SalesId order by SalesId join sum(LineAmount), count(RecId) from l2 where l2.SalesId == h2.SalesId && !(l2.ItemId like "S*") b += strFmt("%1 %2 %3,", h2.SalesId, l2.LineAmount, l2.RecId);
info(strFmt("%1 %2", a == b, strLen(a) > 50));`), ['true true']);
  for (const [kind, join] of [['OuterJoin', 'outer join'], ['ExistsJoin', 'exists join'], ['NotExistsJoin', 'notexists join']]) {
    logs(go(`CustTable c, c2; SalesTable s, s2; str a, b; var q = new SysDaQueryObject(c); var j = new SysDaQueryObject(s);
q.joinClause(SysDaJoinKind::${kind}, j); q.orderByClause().add("AccountNum");
j.whereClause(new SysDaAndExpression(new SysDaEqualsExpression(new SysDaFieldExpression(s, "CustAccount"), new SysDaFieldExpression(c, "AccountNum")), new SysDaEqualsExpression(new SysDaFieldExpression(s, "SalesStatus"), new SysDaValueExpression(SalesStatus::Backorder))));
${rest('q')}
while (ss.findNext(so)) a += c.AccountNum + "/" + s.SalesId + ",";
while select c2 order by AccountNum ${join} s2 where s2.CustAccount == c2.AccountNum && s2.SalesStatus == SalesStatus::Backorder b += c2.AccountNum + "/" + s2.SalesId + ",";
info(strFmt("%1 %2", a == b, strLen(a) > 10));`), ['true true']);
  }
  logs(go(`SalesTable h; SalesLine l;
SysDaQueryObject q = SysDaQueryObjectBuilder::from(l).firstOnly().innerJoin(h).where(l, fieldStr(SalesLine, SalesId)).isEqualTo(h, fieldStr(SalesTable, SalesId)).where(h, fieldStr(SalesTable, CustAccount)).isEqualToLiteral("C0002").toSysDaQueryObject();
${rest('q')} while (ss.findNext(so)) info(l.ItemId);`), ['A210']);
  logs(go(`CustGroup c; int one, all, list; SysDaSearchObject so; SysDaSearchStatement ss;
so = new SysDaSearchObject(new SysDaQueryObject(c)); ss = new SysDaSearchStatement(); while (ss.findNext(so)) one++;
so = new SysDaSearchObject(new SysDaQueryObject(c)); so.crossCompany(new SysDaCrossCompanyAll()); ss = new SysDaSearchStatement(); while (ss.findNext(so)) all++;
so = new SysDaSearchObject(new SysDaQueryObject(c)); so.crossCompany(new SysDaCrossCompanyContainer(["nord"])); ss = new SysDaSearchStatement(); while (ss.findNext(so)) list++;
info(strFmt("%1 %2", all == one + list, list > 0));`), ['true true']);
  // An update of the record that the search found.
  logs(go(`var q = new SysDaQueryObject(t); q.forUpdateHint = true; ${rest('q')} ttsbegin; while (ss.findNext(so)) { t.intField++; t.update(); } ttscommit; select sum(intField) from t1; info(strFmt("%1", t1.intField));`), ['560']);
});

test('what no source says about SysDa is refused', () => {
  const where = (e: string): string => `var q = new SysDaQueryObject(t); q.whereClause(${e}); new SysDaSearchStatement().findNext(new SysDaSearchObject(q));`;
  const f = 'new SysDaFieldExpression(t, "intField")';
  refuses(where(`new SysDaEqualsExpression(${f}, new SysDaValueExpression("a"))`), /Not supported yet: a SysDa expression with == with the types int and str/);
  refuses(where(`new SysDaEqualsExpression(${f}, new SysDaValueExpression(NoYes::Yes == NoYes::No))`), /int and boolean/);
  refuses(where(`new SysDaEqualsExpression(new SysDaDivideExpression(${f}, new SysDaValueExpression(3)), new SysDaValueExpression(3))`), /SysDaDivideExpression with whole numbers/);
  refuses(where('new SysDaEqualsExpression(new SysDaFieldExpression(t1, "intField"), new SysDaValueExpression(3))'), /has not read this table yet/);
  refuses(where('new SysDaEqualsExpression(new SysDaFieldExpression(t, "other"), new SysDaValueExpression(3))'), /The table TestTable has no field other/);
  refuses(where(f), /no condition/);
  refuses('info(new SysDaQueryObject(t).toString());', /Not supported yet: toString of a SysDa object/);
  refuses('var q = new SysDaQueryObject(t); q.reverseHint = true; new SysDaSearchStatement().findNext(new SysDaSearchObject(q));', /reverseHint/);
  refuses('var q = new SysDaQueryObject(t); q.joinClause(SysDaJoinKind::InnerJoin, new SysDaQueryObject(t1)); q.joinClause(SysDaJoinKind::InnerJoin, new SysDaQueryObject(t));', /second joinClause/);
  refuses('var so = new SysDaSearchObject(new SysDaQueryObject(t)); new SysDaSearchStatement().findNext(so); new SysDaSearchStatement().findNext(so);', /second SysDaSearchStatement/);
  refuses('var so = new SysDaSearchObject(new SysDaQueryObject(t)); var ss = new SysDaSearchStatement(); while (ss.findNext(so)) { select t where t.intField == 10; }', /another select into the variable/);
  refuses('SalesPool p; new SysDaQueryObject(p);', /SalesPool/);
  refuses('new SysDaUpdateStatement().update(new SysDaUpdateObject(t));', /without a settingClause/);
});
