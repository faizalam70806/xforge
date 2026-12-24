// Views. The rules are those of Microsoft's page "View Basics", see src/engine/views.ts. The totals are checked by hand.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { compile, viewTable } from '../src/engine/engine.ts';
import { applied, usesOfType } from '../src/engine/rename.ts';
import type { SourceFile } from '../src/engine/source.ts';
import { readDesign, splitTableFile, writeTableFile, type Total } from '../src/engine/tables.ts';
import { newViewText } from '../src/samples.ts';
import { writeModel } from '../src/store/fo-files.ts';
import { linesOf } from '../src/store/workspace.ts';
import { run, type Run } from './helpers.ts';

/** Fields as "Name=Table.Field:Sum", tables as "Table as Other on condition", conditions as "Field: value; ...". */
const view = (name: string, fields: string, tables: string, ranges = '', code = ''): string => writeTableFile(`public class ${name} extends common\n{\n${code}}\n`, {
  label: '', type: 'Regular', company: false, created: false, modified: false, indexes: [],
  fields: fields.split(', ').filter(Boolean).map((f) => {
    const [, own, from, total] = /^(\w*)=([\w.]*)(?::(\w+))?$/.exec(f)!;
    return { name: own, type: '', label: '', mandatory: false, from, total: total as Total | undefined };
  }),
  view: {
    sources: tables.split(', ').filter(Boolean).map((t) => {
      const [, table, other = '', on = ''] = /^(\w+)(?: as (\w+))?(?: on (.*))?$/.exec(t)!;
      return { table, name: other, on };
    }),
    ranges: ranges.split('; ').filter(Boolean).map((r) => ({ field: r.split(': ')[0], value: r.split(': ')[1] })),
  },
});
const table = (_name: string, company: boolean, fields: string): string => writeTableFile('', {
  label: '', type: 'Regular', company, created: false, modified: false, indexes: [],
  fields: fields.split(', ').map((f) => ({ name: f.split(' ')[0], type: f.slice(f.indexOf(' ') + 1), label: `The ${f.split(' ')[0]}`, mandatory: false })),
});

const SHOP = {
  'Shelf.table': table('Shelf', true, 'Code str 5, Room int'),
  'Crate.table': table('Crate', true, 'Shelf str 5, Weight real, Fragile NoYes'),
  'Heavy.table': view('Heavy', '=Crate.Shelf, Room=Shelf.Room, Weight=Crate.Weight', 'Crate, Shelf on Shelf.Code == Crate.Shelf', 'Crate.Weight: >2', '    public str text()\n    {\n        return strFmt("%1 in %2", this.Weight, this.Room);\n    }\n'),
  'PerShelf.table': view('PerShelf', 'Shelf=Shelf, Total=Weight:Sum, Crates=RecId:Count, Average=Weight:Avg, Best=Weight:Max, Least=Weight:Min', 'Crate'),
};
const FILL = `
Shelf s;
Crate b;
s.Code = "A"; s.Room = 1; s.insert();
s.Code = "B"; s.Room = 2; s.insert();
b.Shelf = "A"; b.Weight = 1.5; b.insert();
b.Shelf = "a"; b.Weight = 4; b.Fragile = NoYes::Yes; b.insert();
b.Shelf = "B"; b.Weight = 3; b.Fragile = NoYes::No; b.insert();
`;
const go = (code: string, files: Record<string, string> = SHOP): Run => run(FILL + code, files);
const lines = (code: string, files?: Record<string, string>): string[] => {
  const { errors, failure, log } = go(code, files);
  assert.deepEqual([errors, failure?.message], [[], undefined], code);
  return log;
};

test('a view joins its tables and has only the rows of its conditions', () => {
  assert.deepEqual(lines(`
Heavy h;
while select h order by Weight info(strFmt("%1 %2 %3 %4", h.Shelf, h.Room, h.text(), h.TableId == tableNum(Heavy)));
select b where b.Weight == 4;
select h where h.RecId == b.RecId;
info(h.text());
b.Weight = 1;
ttsbegin;
select forupdate b where b.Weight == 4;
b.Weight = 2;
b.update();
ttscommit;
select count(RecId) from h;
info(int642Str(h.RecId));`), ['B 2 3.00 in 2 true', 'a 1 4.00 in 1 true', '4.00 in 1', '1']);
});

test('with totals, the other fields make the groups', () => {
  assert.deepEqual(lines(`
PerShelf p;
while select p order by Shelf info(strFmt("%1: %2 %3 %4 %5 %6", p.Shelf, p.Total, p.Crates, p.Average, p.Best, p.Least));
while select s join p where p.Shelf == s.Code && p.Crates > 1 info(strFmt("%1 %2", s.Room, p.Total));
Query q = new Query();
q.addDataSource(tableNum(PerShelf)).addRange(fieldNum(PerShelf, Crates)).value("1");
QueryRun r = new QueryRun(q);
while (r.next())
{
    p = r.get(tableNum(PerShelf));
    info(p.Shelf);
}
delete_from b;
select p;
info(p ? "a row" : "no row");`), ['A: 5.50 2 2.75 4.00 1.50', 'B: 3.00 1 3.00 3.00 3.00', '1 5.50', 'B', 'no row']);
});

test('a view can read another view, and a table twice', () => {
  assert.deepEqual(lines('Pairs p; while select p info(strFmt("%1 %2 %3", p.One, p.Two, p.Total));', {
    ...SHOP, 'Pairs.table': view('Pairs', 'One=X.Weight, Two=Y.Weight, Total=PerShelf.Total', 'Crate as X, Crate as Y on Y.Shelf == X.Shelf, PerShelf on PerShelf.Shelf = Y.Shelf', 'X.Weight: 4; Y.Weight: 1..2; Y.Weight: 9; X.Fragile: Yes'),
  }), ['4.00 1.50 5.50']);
});

test('each company sees its own rows, and a first table for all companies ends that', () => {
  const files = {
    ...SHOP, 'Colour.table': table('Colour', false, 'Shelf str 5'),
    'Everywhere.table': view('Everywhere', 'Shelf=Colour.Shelf, Weight=Crate.Weight', 'Colour, Crate on Crate.Shelf == Colour.Shelf'),
  };
  assert.deepEqual(lines(`
Colour c;
c.Shelf = "A"; c.insert();
changecompany ("nord")
{
    s.Code = "A"; s.Room = 7; s.insert();
    b.Shelf = "A"; b.Weight = 30; b.insert();
}
PerShelf p;
Heavy h;
Everywhere e;
select p where p.Shelf == "A";
info(strFmt("%1 %2", p.Total, p.DataAreaId));
select crosscompany count(RecId) from p;
info(int642Str(p.RecId));
while select crosscompany h order by Weight info(strFmt("%1 %2 %3", h.Weight, h.Room, h.DataAreaId));
while select e order by Weight info(strFmt("%1 [%2]", e.Weight, e.DataAreaId));`, files), ['5.50 dat', '3', '3.00 2 dat', '4.00 1 dat', '30.00 7 nord', '1.50 []', '4.00 []', '30.00 []']);
});

test('nobody can write to a view', () => {
  const only = /is a view\. Its rows can only be read/;
  assert.match(go('Heavy h; h.insert();').failure!.message, only);
  for (const code of ['delete_from h;', 'update_recordset h setting Room = 1;', 'insert_recordset h (Room) select Room from s;']) assert.match(go(`Heavy h; ${code}`).errors.join(), only, code);
  assert.match(go('Heavy h; select forupdate h;').errors.join(), /Not supported yet: forupdate with Heavy/);
  assert.match(go('Connection c = new Connection(); Statement q = c.createStatement(); q.executeQuery("SELECT * FROM Heavy");').failure!.message, /Not supported yet: T-SQL with Heavy, a view of X\+\+/);
});

test('mistakes in a view have a clear message at their line', () => {
  const errors = (text: string, more: Record<string, string> = {}): string[] => run('info("x");\nV v;', { ...SHOP, 'V.table': text, ...more }).errors;
  const one = (fields: string, tables: string, ranges = ''): string => errors(view('V', fields, tables, ranges)).join('\n');
  assert.equal(one('A=Crate.Nope', 'Crate'), '6:1 Crate has no field Nope.');
  assert.equal(one('A=Weight, B=', 'Crate'), '7:1 This line needs a field, such as CustTable.AccountNum.');
  assert.equal(one('A=Weight, =', 'Crate'), '7:1 This field has no name.');
  assert.equal(one('A=Shelf.Room', 'Crate'), '6:1 This view has no table with the name Shelf. It has Crate.');
  assert.equal(one('A=RecId', 'Crate, Shelf on Shelf.Code == Crate.Shelf'), '6:1 Crate and Shelf have a field RecId. Write Crate.RecId.');
  assert.equal(one('A=Weight', 'Crate, Shelf'), '9:1 Write how Shelf belongs to the tables above it, such as Shelf.RecId == Crate.RecId.');
  assert.equal(one('A=Weight', 'Crate, Shelf on Crate.Shelf == Crate.Shelf'), '9:1 One of the two fields must be of Shelf, and the other of a table above it.');
  assert.equal(one('A=Weight', 'Crate, Shelf on Shelf.Room == Crate.Shelf'), '9:1 Room has the type int, but Shelf has the type str.');
  assert.equal(one('A=Weight', 'Crate, Crate on Crate.RecId == Crate.RecId'), '9:1 There are two tables with the name Crate. Give one of them another name.');
  assert.equal(one('A=Weight', ''), '5:1 This view has no table yet. Add one under Tables.');
  assert.match(one('A=RecId', 'SalesQuotationTable'), /^8:1 The table SalesQuotationTable does not exist in this project/);
  assert.equal(one('A=Shelf:Sum', 'Crate'), '6:1 Sum needs a field with numbers. Shelf has the type str.');
  assert.equal(one('A=Weight', 'Crate', 'Fragile: Maybe'), '10:1 The range Maybe does not name a value of the enum NoYes.');
  assert.equal(one('A=Weight', 'Crate', 'Weight: ((a))'), '10:1 Not supported yet: a range with an expression or a function in ( )');
  assert.equal(one('A=RecId', 'V'), '5:1 V reads itself in a circle.');
  assert.match(errors(view('V', 'A=Id', 'T'), { 'T.table': table('T', true, 'Id int').replace('Regular', 'TempDB') }).join(), /T is a temporary table/);
  const base = table('Base', true, 'InstanceRelationType int64, Name str 5');
  const above = table('Above', true, 'Size int').replace('"fields"', '"extends":"Base","fields"');
  assert.match(errors(view('V', 'A=Name', 'Above'), { 'Base.table': base, 'Above.table': above }).join(), /Above has Name from Base\. A view sees only the fields of a table itself/);
  assert.match(errors(table('V', true, 'Id int').replace('"fields"', '"extends":"Heavy","fields"')).join(), /Heavy is a view, so the table V cannot extend it/);
});

test('the file of a view keeps everything, and shows its rows', () => {
  const text = view('V', 'Owner=CustTable.AccountNum, =CustGroup.Name, Limit=CustTable.CreditMax:Max', 'CustTable, CustGroup on CustGroup.CustGroup == CustTable.CustGroup', 'CustTable.CreditMax: 1..');
  const { code, design } = splitTableFile(text);
  assert.equal(writeTableFile(code, readDesign(design)!), text.replace('"name":""', '"name":"Name"'));
  assert.deepEqual(linesOf({ kind: 'table', text }).slice(3), [
    '', 'View', 'Field Owner: CustTable.AccountNum', 'Field Name: CustGroup.Name', 'Field Limit: Max of CustTable.CreditMax',
    '', 'Table CustTable', 'Table CustGroup, joined where CustGroup.CustGroup == CustTable.CustGroup', '', 'Only rows where CustTable.CreditMax: 1..',
  ]);
  const files: SourceFile[] = [{ id: 'V', name: 'V', kind: 'table', text }, { id: 'Fresh', name: 'Fresh', kind: 'table', text: newViewText('Fresh') }];
  const compilation = compile(files);
  assert.deepEqual(compilation.diagnostics, []);
  const shown = viewTable(compilation, 'v', practiceData(), 2)!;
  assert.deepEqual(shown.columns.map((c) => c.name), ['Owner', 'Name', 'Limit', 'DataAreaId', 'RecId']);
  assert.equal(shown.rows.length, 2);
  assert.ok(viewTable(compilation, 'Fresh', practiceData(), 100)!.total > 5);
  assert.deepEqual(writeModel('Mine', files.map((f) => ({ name: f.name, kind: 'table', text: f.text }))).left, ['V: views are not written for F&O yet', 'Fresh: views are not written for F&O yet']);
});

test('a new name of a table reaches the views', () => {
  const files = Object.entries(SHOP).map(([id, text]): SourceFile => ({ id, name: id.slice(0, -6), kind: 'table', text }));
  const uses = usesOfType(files, 'Crate.table');
  const after = applied(files, uses, 'Parcel').map((f) => (f.id === 'Crate.table' ? { ...f, name: 'Parcel' } : f));
  assert.deepEqual(compile(after).diagnostics, []);
  const heavy = after.find((f) => f.id === 'Heavy.table')!.text;
  assert.match(heavy, /"from":"Parcel\.Weight"/);
  assert.match(heavy, /"on":"Shelf\.Code == Parcel\.Shelf"/);
  assert.match(heavy, /"field":"Parcel\.Weight"/);
  assert.doesNotMatch(heavy, /Crate/);
});
