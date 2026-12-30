import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, viewTable } from '../src/engine/engine.ts';
import { BUSINESS_NAMES, businessTables } from '../src/engine/practice/business.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import { PRACTICE_NAMES, PRACTICE_TABLES } from '../src/engine/practice/tables.ts';
import { readDesign, splitTableFile, writeTableFile, type TableDesign } from '../src/engine/tables.ts';
import { EXTENDED } from '../src/engine/types.ts';
import { run, type Run } from './helpers.ts';

const design = (more: Partial<TableDesign> = {}): TableDesign => ({
  label: 'Books', type: 'Regular', company: true, created: false, modified: false,
  fields: [
    { name: 'BookId', type: 'str 10', label: 'Book', mandatory: true },
    { name: 'Title', type: 'Name', label: 'Title', mandatory: false },
    { name: 'Pages', type: 'int', label: 'Pages', mandatory: false },
    { name: 'Price', type: 'real', label: 'Price', mandatory: false },
    { name: 'Lent', type: 'NoYes', label: 'Lent', mandatory: false },
  ],
  indexes: [{ name: 'BookIdx', fields: ['BookId'], unique: true }],
  ...more,
});
const BOOKS = `public class Books extends common
{
    public static Books find(str _bookId, boolean _forUpdate = false)
    {
        Books books;

        books.selectForUpdate(_forUpdate);
        select firstonly books
            where books.BookId == _bookId;
        return books;
    }

    public void insert()
    {
        if (!this.Title)
        {
            this.Title = 'Untitled';
        }
        super();
    }
}
`;
const FILL = `Books b;
ttsbegin;
b.BookId = 'B1'; b.Title = 'Sand'; b.Pages = 120; b.Price = 9.5; b.insert();
b.clear(); b.BookId = 'B2'; b.Title = 'sea'; b.Pages = 300; b.Price = 20; b.Lent = NoYes::Yes; b.insert();
b.clear(); b.BookId = 'B3'; b.Pages = 120; b.insert();
ttscommit;
b.clear();
`;

const books = (code: string, more: Partial<TableDesign> = {}, data = practiceData()): Run => run(FILL + code, { 'Books.table': writeTableFile(BOOKS, design(more)) }, {}, [], { data });
const practice = (code: string, others: Record<string, string> = {}): Run => run(code, others, {}, [], { data: practiceData() });

function logs(result: Run, expected: string[]): void {
  assert.deepEqual(result.errors, []);
  assert.equal(result.failure, undefined);
  assert.deepEqual(result.log, expected);
}

test('a table file keeps its design and shows it line by line', () => {
  const wanted = design({ label: 'A label with */ in it' });
  const text = writeTableFile(BOOKS, wanted);
  const { code, design: written } = splitTableFile(text);
  assert.equal(code, BOOKS);
  assert.deepEqual(readDesign(written), wanted);
  assert.equal(writeTableFile(code, readDesign(written)!), text);
  assert.match(text, /\n\{"name":"Pages","type":"int","label":"Pages","mandatory":false\},\n/);
});

test('mistakes in the design of a table are errors with a line', () => {
  const error = (more: Partial<TableDesign>): string[] => compile([{ id: 'b', name: 'Books', kind: 'table', text: writeTableFile('', design(more)) }]).diagnostics.map((d) => d.message);
  const [first] = design().fields;
  assert.deepEqual(error({}), []);
  assert.match(error({ fields: [first, { ...first, name: 'BOOKID' }] })[0], /BOOKID/);
  assert.match(error({ fields: [first, { ...first, name: 'Kind', type: 'Nothing' }] })[0], /Nothing/);
  assert.match(error({ fields: [first, { ...first, name: 'RecId' }] })[0], /RecId/);
  assert.match(error({ indexes: [{ name: 'Idx', fields: ['Author'], unique: true }] })[0], /Author/);
  assert.match(compile([{ id: 'c', name: 'CustTable', kind: 'table', text: writeTableFile('', design()) }]).diagnostics[0].message, /CustTable/);
});

test('insert runs the method of the table, and find reads the record back', () => {
  const result = books(`info(Books::find('B1').Title);
info(Books::find('b3').Title);
info(strFmt('%1', Books::find('B9').RecId));
select count(RecId) from b;
info(strFmt('%1', b.RecId));`);
  logs(result, ['Sand', 'Untitled', '0', '3']);
  const { fields, rows } = result.changes!.tables.books;
  assert.deepEqual(rows.map((row) => row[fields.indexOf('BookId')]), ['B1', 'B2', 'B3']);
  assert.deepEqual(rows.map((row) => row[fields.indexOf('DataAreaId')]), ['dat', 'dat', 'dat']);
  assert.deepEqual(Object.keys(result.changes!.tables), ['books']);
});

test('update and delete need forupdate and a transaction', () => {
  logs(books(`ttsbegin;
b = Books::find('B1', true);
b.Pages++;
b.update();
b = Books::find('B2', true);
b.delete();
ttscommit;
while select b { info(strFmt('%1 %2', b.BookId, b.Pages)); }`), ['B1 121', 'B3 120']);
  const without = books(`ttsbegin;\nb = Books::find('B1');\nb.update();\nttscommit;`);
  assert.equal(without.failure?.kind, 'error');
  assert.equal(without.failure?.line, 10);
  assert.match(without.failure!.message, /forupdate/i);
  assert.match(books(`b = Books::find('B1', true);\nb.update();`).failure!.message, /ttsbegin/);
});

test('ttsabort and an exception bring the old rows back', () => {
  logs(books(`ttsbegin;
delete_from b;
ttsabort;
select count(RecId) from b;
info(strFmt('%1', b.RecId));
try
{
    ttsbegin;
    delete_from b;
    throw error('no');
}
catch (Exception::Error)
{
    select count(RecId) from b;
    info(strFmt('%1', b.RecId));
}`), ['3', 'no', '3']);
  // Without an end the transaction never happened.
  const open = books(`ttsbegin;\ndelete_from b;\nthrow error('stop');`);
  assert.equal(open.changes!.tables.books.rows.length, 3);
});

test('a try inside of a transaction catches only a duplicate key and an update conflict', () => {
  const twice = books(`ttsbegin;
try { b.clear(); b.BookId = 'b1'; b.insert(); }
catch (Exception::DuplicateKeyException) { info('twice'); }
ttscommit;`);
  assert.equal(twice.failure, undefined);
  assert.equal(twice.log.at(-1), 'twice');
  const passed = books(`try
{
    ttsbegin;
    try { throw error('inside'); }
    catch { info('never'); }
    ttscommit;
}
catch { info('outside'); }`);
  logs(passed, ['inside', 'outside']);
});

test('order by, group by and the aggregates', () => {
  logs(books(`while select b order by Pages desc, Title asc { info(b.Title); }`), ['sea', 'Sand', 'Untitled']);
  logs(books(`while select count(RecId), sum(Price), avg(Price), Pages from b group by Pages { info(strFmt('%1: %2', b.Pages, b.RecId)); }`), ['120: 2', '300: 1']);
  logs(books(`select sum(Pages), maxof(Price) from b; info(strFmt('%1 %2', b.Pages, b.Price));`), ['540 20.00']);
  logs(books(`select firstonly10 b order by BookId desc; info(b.BookId); next b; info(b.BookId); next b; next b; info(strFmt('%1', b.RecId));`), ['B3', 'B2', '0']);
  logs(books(`select b where b.Title like 'S*' && b.Lent == NoYes::Yes; info(b.Title);`), ['sea']);
});

test('joins of the practice tables', () => {
  logs(practice(`CustTable c; SalesTable s; SalesLine l; CustGroup g;
while select AccountNum from c join SalesId from s where s.CustAccount == c.AccountNum && s.SalesStatus == SalesStatus::Backorder { info(c.AccountNum + ' ' + s.SalesId); }
select count(RecId) from c notexists join s where s.CustAccount == c.AccountNum; info(strFmt('%1', c.RecId));
select count(RecId) from c exists join s where s.CustAccount == c.AccountNum; info(strFmt('%1', c.RecId));
while select c order by AccountNum desc outer join g where g.CustGroup == c.CustGroup { info(c.AccountNum + ' ' + g.Name); break; }
select sum(LineAmount) from l where l.SalesId == 'SO-1001'; info(strFmt('%1', l.LineAmount));`),
  ['C0001 SO-1005', 'C0003 SO-1008', 'C0007 SO-1004', 'C0008 SO-1006', '4', '6', 'C0010 ', '931.00']);
});

test('statements for many records', () => {
  logs(books(`ttsbegin;
update_recordset b setting Pages = b.Pages + 1, Lent = NoYes::Yes where b.Pages < 200;
info(strFmt('%1', b.RowCount()));
delete_from b where b.BookId == 'B2';
ttscommit;
while select b { info(strFmt('%1 %2 %3', b.BookId, b.Pages, b.Lent)); }`), ['2', 'B1 121 Yes', 'B3 121 Yes']);
  logs(practice(`CustGroup g; PaymSched p;
ttsbegin;
insert_recordset p (Name, Description) select CustGroup, Name from g where g.CustGroup != '40';
ttscommit;
while select p where p.LowestAmount == 0 { info(p.Name + ' ' + p.Description); }`), ['10 Shops', '20 Large customers', '30 Online']);
});

test('each company has its own rows', () => {
  logs(practice(`CustTable c; container companies = ['dat', 'nord'];
select count(RecId) from c; info(strFmt('%1 %2', curExt(), c.RecId));
changecompany ('nord') { c = null; select count(RecId) from c; info(strFmt('%1 %2', curExt(), c.RecId)); }
c = null;
while select crosscompany : companies c order by DataAreaId desc where c.CustGroup == '10' { info(c.dataAreaId + ' ' + c.AccountNum); break; }
info(CustTable::find('N0001').name());`), ['dat 10', 'nord 2', 'nord N0001', '']);
});

test('temporary tables end with their variable', () => {
  const result = books(`Books t, u;
info(strFmt('%1', t.isTmp()));`, { type: 'InMemory' });
  logs(result, ['true']);
  assert.equal(result.changes, undefined);
  logs(practice(`CustGroup g, t, u;
t.setTmp();
t.CustGroup = 'T1'; t.insert();
select count(RecId) from t; info(strFmt('%1', t.RecId));
u.setTmp(); u.setTmpData(t);
select u; info(u.CustGroup);
select g where g.CustGroup == 'T1'; info(strFmt('%1', g.RecId));`), ['1', 'T1', '0']);
});

test('validateWrite names the mandatory fields', () => {
  const result = books(`b.Title = 'x'; info(strFmt('%1', b.validateWrite())); b.BookId = 'B7'; info(strFmt('%1', b.validateWrite()));`);
  logs(result, ['The field Book needs a value.', 'false', 'true']);
  assert.equal(result.levels[0], 'warning');
});

test('Query and QueryRun', () => {
  logs(practice(`Query q = new Query();
QueryBuildDataSource d = q.addDataSource(tableNum(CustTable));
QueryBuildDataSource s;
QueryRun r;
CustTable c; SalesTable t;
d.addRange(fieldNum(CustTable, AccountNum)).value('C0001..C0004');
d.addRange(fieldNum(CustTable, CustGroup)).value(queryValue('10'));
d.addSortField(fieldNum(CustTable, AccountNum), SortOrder::Descending);
r = new QueryRun(q);
while (r.next()) { c = r.get(tableNum(CustTable)); info(c.AccountNum); }
s = d.addDataSource(tableNum(SalesTable));
s.fetchMode(QueryFetchMode::One2One);
s.addLink(fieldNum(CustTable, AccountNum), fieldNum(SalesTable, CustAccount));
r = new QueryRun(q);
while (r.next()) { c = r.get(tableNum(CustTable)); t = r.get(tableNum(SalesTable)); info(c.AccountNum + ' ' + t.SalesId); }`),
  ['C0004', 'C0002', 'C0001', 'C0002 SO-1003', 'C0001 SO-1001', 'C0001 SO-1005']);
  assert.match(practice(`Query q = new Query();
QueryBuildDataSource d = q.addDataSource(tableNum(CustTable)), s = d.addDataSource(tableNum(SalesTable));
QueryRun r = new QueryRun(q);
r.next();`).failure!.message, /without addLink or relations\(true\)/);
  assert.match(practice(`Query q = new Query();
QueryBuildDataSource d = q.addDataSource(tableNum(CustTable));
d.addDataSource(tableNum(SalesTable)).relations(true);
d.addDataSource(tableNum(CustGroup)).relations(true);
new QueryRun(q).next();`).failure!.message, /One2One/);
});

test('names and numbers of tables, lists of records', () => {
  logs(practice(`DictTable t = new DictTable(tableNum(CustGroup));
RecordInsertList list = new RecordInsertList(tableNum(CustGroup));
CustGroup g; int i;
info(tableId2Name(tableNum(CustGroup)) + ' ' + fieldId2Name(tableNum(CustGroup), fieldNum(CustGroup, Name)) + ' ' + t.name());
for (i = 1; i <= 3; i++) { g.clear(); g.CustGroup = strFmt('X%1', i); list.add(g); }
ttsbegin; list.insertDatabase(); ttscommit;
select count(RecId) from g where g.CustGroup like 'X*'; info(strFmt('%1', g.RecId));`), ['CustGroup Name CustGroup', '3']);
});

test('the class of a project can extend a table', () => {
  logs(practice(`info(CustTable::find('C0002').shout());`, {
    More: `[ExtensionOf(tableStr(CustTable))]\nfinal class CustTable_Extension\n{\n    public str shout()\n    {\n        return strUpr(this.name());\n    }\n}`,
  }), ['LUMEN CAFE']);
});

test('what the playground leaves out for tables says so', () => {
  for (const [code, message] of [
    ['CustTable c;\nselect validTimeState(today()) c;', /Not supported yet: validTimeState/],
    ['CustTable c;\nselect c where c.getSQLStatement() == "";', /./],
    ['ProjTable t;', /ProjTable does not exist.*not supported yet/],
  ] as const) assert.match(practice(code).errors[0], message);
});

test('mistakes in a select', () => {
  assert.match(practice('CustTable c;\nselect c where c.Nothing == 1;').errors[0], /^2:18 The table CustTable has no field Nothing\./);
  assert.match(practice('CustTable c;\nselect c where c.CreditMax == "a";').errors[0], /^2:/);
  assert.match(practice('CustTable c;\nselect d;').errors[0], /^2:8 /);
  assert.match(practice('CustGroup g;\ninfo(strFmt("%1", g.CreatedDateTime));').errors[0], /does not keep CreatedDateTime/);
});

test('rows stay with their fields when the design changes', () => {
  const { changes } = books('');
  const grown = design({ fields: [design().fields[2], design().fields[0], { name: 'Shelf', type: 'int', label: '', mandatory: false }, { ...design().fields[3], type: 'str 5' }] });
  const text = 'Books b;\nselect b;\ninfo(strFmt("%1 %2 %3 [%4]", b.BookId, b.Pages, b.Shelf, b.Price));';
  logs(run(text, { 'Books.table': writeTableFile('', grown) }, {}, [], { data: changes! }), ['B1 120 0 []']);
  // The rows of a table that a program does not use stay too.
  assert.equal(run('info("x");', {}, {}, [], { data: changes! }).changes, undefined);
});

test('the practice tables have no mistakes and their rows fit together', () => {
  assert.deepEqual(compile([]).diagnostics, []);
  assert.equal(PRACTICE_TABLES.length, PRACTICE_NAMES.length + 1);
  const { tables, nextRecId } = practiceData();
  const ids = Object.values(tables).flatMap((t) => t.rows.map((row) => row[0]));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => (id as bigint) < nextRecId));
  for (const name of PRACTICE_NAMES) assert.ok(tables[name.toLowerCase()].rows.length > 0, name);
  logs(practice(`SalesLine l; SalesTable t; InventTable i; CustTable c; PurchLine p; PurchTable h; VendTable v; int n;
while select l notexists join t where t.SalesId == l.SalesId { n++; }
while select l notexists join i where i.ItemId == l.ItemId { n++; }
while select t notexists join c where c.AccountNum == t.CustAccount { n++; }
while select p notexists join h where h.PurchId == p.PurchId { n++; }
while select h notexists join v where v.AccountNum == h.OrderAccount { n++; }
while select c { if (!c.name()) n++; }
while select l { if (l.LineAmount != l.SalesQty * l.SalesPrice) n++; if (l.salesTable().CustAccount != l.CustAccount) n++; }
info(strFmt('%1', n));`), ['0']);
});

test('a class with the name of a system type does not break the tables', () => {
  const classes = EXTENDED.map((t) => ({ id: t.name, name: t.name, text: `class ${t.name}\n{\n}\n` }));
  assert.deepEqual(compile(classes).diagnostics, []);
  const shelf = writeTableFile('', design());
  assert.deepEqual(compile([{ id: 'p', name: 'Price', text: 'class Price\n{\n}\n' }, { id: 't', name: 'Books', kind: 'table', text: shelf }]).diagnostics, []);
});

test('ten thousand rows are quick', () => {
  const from = performance.now();
  logs(books(`int i;
ttsbegin;
for (i = 1; i <= 10000; i++) { b.clear(); b.BookId = strFmt('N%1', i); b.Pages = i mod 100; b.Title = 'x'; b.insert(); }
ttscommit;
Books c;
select count(RecId) from b join c where c.BookId == b.BookId; info(strFmt('%1', b.RecId));`), ['10003']);
  const took = performance.now() - from;
  assert.ok(took < 4000, `${Math.round(took)} ms`);
});

test('a list, a map, a set, an array and a struct keep a copy of a record', () => {
  const r = practice(`CustGroup g; CustGroup x;
List l = new List(Types::Record); Map m = new Map(Types::String, Types::Record); Array a = new Array(Types::Record); Struct s = new Struct("int n");
int i;
while select g order by CustGroup where g.CustGroup <= "20" { l.addEnd(g); m.insert(g.CustGroup, g); i++; a.value(i, g); s.add("g" + g.CustGroup, g); }
g.CustGroup = "XX";
ListEnumerator e = l.getEnumerator();
while (e.moveNext()) { x = e.current(); info(x.CustGroup); }
x = m.lookup("10"); info(x.CustGroup); x.CustGroup = "YY"; x = m.lookup("10"); info(x.CustGroup);
x = a.value(1); info(x.CustGroup); x = s.value("g20"); info(x.CustGroup);`);
  assert.deepEqual([r.errors, r.failure, r.log], [[], undefined, ['10', '20', '10', '10', '10', '20']]);
});

test('stock, invoices and journals fit together, and a program has them only when it names them', () => {
  assert.deepEqual(businessTables([{ id: 'a', name: 'a', text: 'CustTable c;' }]), []);
  const all = compile([{ id: 'a', name: 'a', text: BUSINESS_NAMES.map((n, i) => `${n} t${i};`).join('\n') }]);
  assert.deepEqual(all.diagnostics, []);
  assert.deepEqual([...BUSINESS_NAMES].filter((n) => !all.symbols.classes.get(n.toLowerCase())?.table), []);
  // Invoices and payments: the same amounts in the journal, in its lines and in the transactions.
  logs(practice(`CustInvoiceJour j; CustInvoiceTrans l; CustTrans t; VendTrans v; InventSum s; InventDim d; CustTable c; VendTable w; InventTable i; SalesTable o; int n, rows;
while select j
{
    select sum(LineAmount) from l where l.InvoiceId == j.InvoiceId;
    select firstonly t where t.Invoice == j.InvoiceId;
    if (l.LineAmount != j.InvoiceAmount || t.AmountCur != j.InvoiceAmount || t.AmountMST != j.InvoiceAmountMST || t.AccountNum != j.InvoiceAccount || t.DueDate != j.DueDate) n++;
    if (j.SalesId)
    {
        select firstonly o where o.SalesId == j.SalesId;
        if (o.CustAccount != j.OrderAccount || o.SalesName != j.InvoicingName) n++;
    }
    rows++;
}
while select t notexists join c where c.AccountNum == t.AccountNum { n++; }
while select v notexists join w where w.AccountNum == v.AccountNum { n++; }
while select s notexists join i where i.ItemId == s.ItemId { n++; }
while select s notexists join d where d.inventDimId == s.InventDimId { n++; }
while select t { if ((t.AmountCur == t.SettleAmountCur) != (t.Closed != dateNull())) n++; }
while select v { if ((v.AmountCur == v.SettleAmountCur) != (v.Closed != dateNull())) n++; }
select sum(SettleAmountMST) from t; if (t.SettleAmountMST != 0) n++;
while select s { if (s.AvailPhysical != s.PhysicalInvent - s.ReservPhysical || s.AvailOrdered != s.AvailPhysical + s.Ordered) n++; rows++; }
info(strFmt("%1 %2", n, rows));`), ['0 15']);
  logs(practice('InventDim d; d.InventSiteId = "3"; info(InventDim::findOrCreate(d).inventDimId); info(InventDim::findOrCreate(d).inventDimId); d.clear(); info(InventDim::findOrCreate(d).inventDimId); info(InventDim::inventDimIdBlank());'), ['D000006', 'D000006', 'AllBlank', 'AllBlank']);
  logs(practice('Query q = new Query(); QueryBuildDataSource d = q.addDataSource(tableNum(LedgerJournalTable)).addDataSource(tableNum(LedgerJournalTrans)); d.relations(true); QueryRun r = new QueryRun(q); int n; while (r.next()) n++; info(int2Str(n));'), ['8']);
  // Nobody knows the labels of these enums, so no program gets a wrong one.
  assert.match(practice('CustTrans t; select firstonly t; info(strFmt("%1", t.TransType));').failure!.message, /Not supported yet: the label of LedgerTransType::Sales/);
  assert.match(practice('info(new DictEnum(enumNum(LedgerJournalACType)).index2Label(1));').failure!.message, /the label of LedgerJournalACType::Cust/);
  logs(practice('CustTrans t; select firstonly t; info(enum2Symbol(enumNum(LedgerTransType), t.TransType)); info(int2Str(enum2int(LedgerJournalACType::Bank)));'), ['Sales', '6']);
});

test('a project from before the business tables keeps its own tables and rows', () => {
  const own = { 'InventSum.table': writeTableFile('', design({ fields: [{ name: 'Mine', type: 'int', label: '', mandatory: false }], indexes: [] })) };
  const first = run('InventSum s; s.Mine = 4; s.insert(); select s; info(int2Str(s.Mine));', own, {}, [], { data: practiceData() });
  logs(first, ['4']);
  logs(run('class CustTrans { public int add(int a) { return a + 1; } }\nclass Start { public static void main(Args _args) { info(int2Str(new CustTrans().add(2))); } }', {}, {}, [], { data: practiceData() }), ['3']);
  assert.deepEqual(businessTables([{ id: 's', name: 's', kind: 'sql', text: 'CREATE TABLE dbo.CustTrans (Id INT)' }]), []);
  assert.equal(businessTables([{ id: 's', name: 's', kind: 'sql', text: 'SELECT * FROM CustTrans' }]).length, 1);
  // What a program changes in one of them stays, and the others come back as they were.
  const code = 'CustTrans t; ttsbegin; select forupdate firstonly t where t.AccountNum == "C0002"; t.Txt = "New"; t.update(); ttscommit;';
  const { changes } = run(code, {}, {}, [], { data: practiceData() });
  assert.deepEqual(Object.keys(changes!.tables), ['custtrans']);
  const data = { ...practiceData(), ...changes, tables: { ...practiceData().tables, ...changes!.tables } };
  logs(run('CustTrans t; VendTrans v; select firstonly t where t.AccountNum == "C0002"; select count(RecId) from v; info(strFmt("%1 %2", t.Txt, v.RecId));', {}, {}, [], { data }), ['New 7']);
  const shown = viewTable(compile([{ id: 's', name: 's', kind: 'sql', text: 'CustTrans' }]), 'CustTrans', practiceData(), 100)!;
  assert.equal(shown.total, 10);
  assert.ok(shown.rows.some((row) => row.includes('Payment')));
});

test('join forupdate reads only the joined table for update', () => {
  // The grammar in the reference has the options of a select behind join too, and real code writes "join forupdate salesTable".
  const code = (change: string): string => `CustGroup g; PaymTerm t;
g.CustGroup = "J1"; g.PaymTermId = "J9"; g.insert(); t.PaymTermId = "J9"; t.insert();
ttsbegin;
while select g where g.CustGroup == "J1" join forupdate t where t.PaymTermId == g.PaymTermId { ${change} }
ttscommit;
t.clear(); select t where t.PaymTermId == "J9"; info(t.Description);`;
  assert.deepEqual(run(code('t.Description = "changed"; t.update();')).log, ['changed']);
  assert.match(run(code('g.Name = "x"; g.update();')).failure?.message ?? 'nothing', /forupdate|update/i);
});
