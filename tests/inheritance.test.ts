// Tables that extend other tables. The rules and the first two programs with their output are those of Microsoft's pages
// "Selecting Data from a Table Inheritance Hierarchy" and "Data Operations in X++ on Base and Derived Tables".

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredData } from '../src/engine/data/store.ts';
import { compile, viewTable } from '../src/engine/engine.ts';
import { usesOfType } from '../src/engine/rename.ts';
import type { SourceFile } from '../src/engine/source.ts';
import { readDesign, splitTableFile, writeTableFile, type TableDesign } from '../src/engine/tables.ts';
import { readModel, writeModel } from '../src/store/fo-files.ts';
import { run, type Run } from './helpers.ts';

const table = (name: string, base: string | undefined, fields: string, code = '', more: Partial<TableDesign> = {}): string =>
  writeTableFile(`public class ${name} extends ${base ?? 'common'}\n{\n${code}}\n`, {
    label: '', type: 'Regular', company: true, created: false, modified: false, extends: base, indexes: [],
    fields: fields.split(', ').map((f) => ({ name: f.split(' ')[0], type: f.slice(f.indexOf(' ') + 1), label: '', mandatory: false })), ...more,
  });
const shout = (name: string): string => `    public void shoutTableNameToInfolog()\n    {\n        info("shout ${name}");\n    }\n`;
const PARTIES = {
  'Party.table': table('Party', undefined, 'InstanceRelationType int64, NickName str 20', shout('Party')),
  'Organization.table': table('Organization', 'Party', 'NumEmployees int', shout('Organization')),
  'Nonprofit.table': table('Nonprofit', 'Organization', 'AnnualContribution real', shout('Nonprofit')),
  'Government.table': table('Government', 'Organization', 'AgencyDescription str 40', shout('Government'), { indexes: [{ name: 'AgencyIdx', fields: ['AgencyDescription'], unique: true }] }),
};
const FILL = `
Party tabParty;
Organization tabOrg;
Government tabGovt;
Nonprofit tabNonprofit;
delete_from tabParty;
tabNonprofit.NickName = "Alison_NPF";
tabNonprofit.NumEmployees = 31;
tabNonprofit.AnnualContribution = 111.22;
tabNonprofit.insert();
tabGovt.NickName = "Ben_GOV";
tabGovt.NumEmployees = 42;
tabGovt.AgencyDescription = "Taxes";
tabGovt.insert();
tabOrg.NickName = "Carl_ORG";
tabOrg.NumEmployees = 53;
tabOrg.insert();
tabParty.NickName = "David_PRY";
tabParty.insert();
`;
const go = (code: string, data?: StoredData, files: Record<string, string> = PARTIES): Run => run(FILL.repeat(data ? 0 : 1) + code, files, {}, [], data ? { data } : undefined);
const lines = (code: string, files?: Record<string, string>): string[] => {
  const { errors, failure, log } = go(code, undefined, files);
  assert.deepEqual([errors, failure?.message], [[], undefined], code);
  return log;
};
const stops = (code: string): string => go(code).failure?.message ?? 'nothing';

test('a select from the base table finds the records of all tables, each with its own kind', () => {
  assert.deepEqual(lines(`
while select from tabParty order by NickName
{
    if (tabParty is Party)
    {
        tabParty = tabParty as Party;
        tabParty.shoutTableNameToInfolog();
        info(strFmt("%1 %2 %3", tabParty.NickName, tabParty.InstanceRelationType == tabParty.TableId, tabParty.RecId != 0));
    }
    if (tabParty is Organization)
    {
        tabOrg = tabParty as Organization;
        info(strFmt("%1 == tabOrg.NumEmployees", tabOrg.NumEmployees));
    }
    if (tabParty is Nonprofit)
    {
        tabNonprofit = tabParty as Nonprofit;
        info(strFmt("%1 == tabNonprofit.AnnualContribution", tabNonprofit.AnnualContribution));
    }
    if (tabParty is Government)
    {
        tabGovt = tabParty as Government;
        info(strFmt("%1 == tabGovt.AgencyDescription", tabGovt.AgencyDescription));
    }
}`), [
    'shout Nonprofit', 'Alison_NPF true true', '31 == tabOrg.NumEmployees', '111.22 == tabNonprofit.AnnualContribution',
    'shout Government', 'Ben_GOV true true', '42 == tabOrg.NumEmployees', 'Taxes == tabGovt.AgencyDescription',
    'shout Organization', 'Carl_ORG true true', '53 == tabOrg.NumEmployees',
    'shout Party', 'David_PRY true true',
  ]);
});

test('inserts and deletes reach the base table and the tables that extend it', () => {
  const pets = {
    'TabPet.table': table('TabPet', undefined, 'InstanceRelationTypeId int64, PetBirthDate date', '', { relation: 'InstanceRelationTypeId' }),
    'TabPetDog.table': table('TabPetDog', 'TabPet', 'NumberOfTeeth int'),
  };
  const { errors, log } = run(`
str text(date _date)
{
    return date2Str(_date, 321, DateDay::Digits2, DateSeparator::Hyphen, DateMonth::Digits2, DateSeparator::Hyphen, DateYear::Digits4);
}
TabPet tPet;
TabPetDog tDog;
delete_from tPet;
tDog.PetBirthDate = 20\\07\\1988;
tDog.NumberOfTeeth = 42;
tDog.insert();
tDog.PetBirthDate = 29\\02\\2008;
tDog.NumberOfTeeth = 39;
tDog.insert();
while select * from tPet
    info(text(any2Date(tPet.getFieldValue("PetBirthDate"))));
while select * from tDog
    info(strFmt("%1 %2 %3", text(tDog.PetBirthDate), any2Int(tDog.getFieldValue("NumberOfTeeth")), tDog.InstanceRelationTypeId == tableNum(TabPetDog)));
delete_from tPet where tPet.PetBirthDate == 29\\02\\2008;
delete_from tDog where tDog.NumberOfTeeth == 42;
while select * from tPet
    error("The base table should be empty.");
while select * from tDog
    error("The derived table should be empty.");`, pets);
  assert.deepEqual([errors, log], [[], ['1988-07-20', '2008-02-29', '1988-07-20 42 true', '2008-02-29 39 true']]);
});

test('each table finds its own records and those of the tables below it', () => {
  assert.deepEqual(lines(`
Organization o;
Government g;
Nonprofit n;
while select o order by NickName info(o.NickName);
select count(RecId) from g;
info(int642Str(g.RecId));
select sum(NumEmployees), count(RecId) from o;
info(strFmt("%1 %2", o.NumEmployees, o.RecId));
while select g join n where n.NumEmployees < g.NumEmployees info(g.NickName + n.NickName);
Query q = new Query();
q.addDataSource(tableNum(Organization)).addRange(fieldNum(Organization, NumEmployees)).value("40..");
QueryRun r = new QueryRun(q);
while (r.next())
{
    Common c = r.get(tableNum(Organization));
    info(strFmt("%1 %2", tableId2Name(c.TableId), c is Government));
}`), ['Alison_NPF', 'Ben_GOV', 'Carl_ORG', '1', '126 3', 'Ben_GOVAlison_NPF', 'Government true', 'Organization false']);
});

test('a change through the base table keeps the other fields', () => {
  assert.deepEqual(lines(`
Party p;
ttsbegin;
select forupdate p where p.NickName == "Ben_GOV";
p.NickName = "Ben";
p.update();
update_recordset p setting NickName = p.NickName + "!";
ttscommit;
Government g;
select g;
info(strFmt("%1 %2 %3", g.NickName, g.NumEmployees, g.AgencyDescription));
Organization o;
ttsbegin;
delete_from o where o.NumEmployees > 50;
ttsabort;
delete_from g;
while select p order by NickName info(p.NickName);`), ['Ben! 42 Taxes', 'Alison_NPF!', 'Carl_ORG!', 'David_PRY!']);
});

test('the methods of the derived table run for its records', () => {
  const files = {
    ...PARTIES,
    'Party.table': table('Party', undefined, 'InstanceRelationType int64, NickName str 20', '    public void update()\n    {\n        info("update Party");\n        super();\n    }\n    public str text()\n    {\n        return this.NickName;\n    }\n'),
    'Government.table': table('Government', 'Organization', 'AgencyDescription str 40', '    public void update()\n    {\n        info("update Government");\n        super();\n    }\n    public str text()\n    {\n        return super() + ": " + this.AgencyDescription;\n    }\n'),
    'Organization.table': table('Organization', 'Party', 'NumEmployees int'),
    'Nonprofit.table': table('Nonprofit', 'Organization', 'AnnualContribution real'),
  };
  assert.deepEqual(lines(`
Party p;
while select p where p.NickName like "*_GOV" || p.NickName like "*_PRY" info(p.text());
ttsbegin;
update_recordset p setting NickName = "x" where p.NickName like "*_GOV" || p.NickName like "*_PRY";
ttscommit;`, files), ['Ben_GOV: Taxes', 'David_PRY', 'update Government', 'update Party', 'update Party']);
});

test('a wrong cast and a field that was not read stop the program', () => {
  assert.match(stops('tabOrg = tabParty;'), /a record of the table Party, so it does not fit a variable of the table Organization/);
  // The variable of the derived table holds the same record as the one of the select.
  assert.match(stops('Party p; select p where p.NickName == "Carl_ORG"; tabOrg = p as Organization; info(int2Str(tabOrg.NumEmployees)); select p where p.NickName == "David_PRY"; info(int2Str(tabOrg.NumEmployees));'), /a record of the table Party/);
  const { log, failure } = go('Party p; select NickName from p where p.NickName == "Carl_ORG"; info(strFmt("%1", p is Organization)); tabOrg = p as Organization; tabOrg.shoutTableNameToInfolog(); info(int2Str(tabOrg.NumEmployees));');
  assert.deepEqual(log, ['true', 'shout Organization']);
  assert.match(failure!.message, /has read a list of fields of the base table/);
  assert.match(stops('Party p; select p where p.NickName == "Carl_ORG"; p.insert();'), /insert of a record that a select has found through Party/);
  assert.match(stops('Party p = tabGovt; select p;'), /a select into a variable of the table Party that holds a record of Government/);
});

test('a unique index looks only at the records of its table', () => {
  assert.match(stops('tabGovt.clear(); tabGovt.AgencyDescription = "TAXES"; tabGovt.insert();'), /Government has a record with AgencyDescription TAXES already/);
  assert.deepEqual(lines('tabOrg.clear(); tabOrg.insert(); tabOrg.insert(); info("ok");'), ['ok']);
});

test('the rows are stored by table and come back in their order', () => {
  const { changes } = go('');
  assert.deepEqual(Object.entries(changes!.tables).map(([name, t]) => [name, t.rows.length, t.fields.at(-1)]), [['party', 1, 'NickName'], ['organization', 1, 'NumEmployees'], ['nonprofit', 1, 'AnnualContribution'], ['government', 1, 'AgencyDescription']]);
  const again = go('Party p; while select p info(strFmt("%1 %2", p.NickName, p.InstanceRelationType == p.TableId)); Government g; delete_from g;', changes);
  assert.deepEqual([again.log, again.errors], [['Alison_NPF true', 'Ben_GOV true', 'Carl_ORG true', 'David_PRY true'], []]);
  // Only what changed is stored again.
  assert.deepEqual(Object.entries(again.changes!.tables).map(([name, t]) => [name, t.rows.length]), [['government', 0]]);
  const files = Object.entries(PARTIES).map(([name, text]): SourceFile => ({ id: name, name: name.slice(0, -6), kind: 'table', text }));
  const view = viewTable(compile(files), 'Organization', changes!, 10)!;
  assert.deepEqual([view.total, view.columns.map((c) => c.name), view.rows.map((r) => r[1])], [3, ['InstanceRelationType', 'NickName', 'NumEmployees', 'DataAreaId', 'RecId'], ['Alison_NPF', 'Ben_GOV', 'Carl_ORG']]);
});

test('mistakes in the design have a clear message', () => {
  const wrong = (files: Record<string, string>): string[] => go('', undefined, files).errors.map((e) => e.replace(/^\S+ /, ''));
  const only = (files: Record<string, string>): string => compile(Object.entries(files).map(([name, text]): SourceFile => ({ id: name, name: name.slice(0, -6), kind: 'table', text }))).diagnostics.map((d) => d.message).join('\n');
  assert.match(only({ 'A.table': table('A', undefined, 'Name str 5'), 'B.table': table('B', 'A', 'Size int') }), /A needs a field InstanceRelationType of the type int64 before B can extend it/);
  assert.match(only({ 'A.table': table('A', undefined, 'InstanceRelationType int'), 'B.table': table('B', 'A', 'Size int') }), /must have the type int64/);
  assert.match(only({ 'A.table': table('A', undefined, 'InstanceRelationType int64, Size int'), 'B.table': table('B', 'A', 'Size int') }), /A has the field Size already, so B has it too/);
  assert.match(only({ 'B.table': table('B', 'Nothing', 'Size int') }), /The table Nothing does not exist/);
  assert.match(only({ 'B.table': table('B', 'CustTable', 'Size int') }), /The practice table CustTable lets no other table extend it/);
  assert.match(only({ 'A.table': table('A', 'B', 'InstanceRelationType int64'), 'B.table': table('B', 'A', 'Size int') }), /extends itself in a circle/);
  assert.match(only({ 'B.table': table('B', undefined, 'Size int').replace('extends common', 'extends CustTable') }), /This table extends no other one/);
  assert.match(wrong({ ...PARTIES, 'Party.table': table('Party', undefined, 'InstanceRelationType int64, NickName str 20', '', { type: 'TempDB' }) }).join(), /a temporary table that another one extends/);
  assert.match(go('', undefined, { ...PARTIES, 'Party.table': table('Party', undefined, 'InstanceRelationType int64, NickName str 20', '', { abstract: true }) }).failure!.message, /The table Party is abstract/);
});

test('T-SQL and handlers for events say that they do not know such tables', () => {
  assert.match(stops('Connection c = new Connection(); Statement s = c.createStatement(); s.executeQuery("SELECT * FROM Party");'), /Not supported yet: T-SQL with Party/);
  const handler = 'public class H\n{\n    [DataEventHandler(tableStr(Party), DataEventType::Inserted)]\n    public static void on(Common _c, DataEventArgs _e)\n    {\n    }\n}\n';
  assert.match(go('', undefined, { ...PARTIES, H: handler }).errors.join(), /Not supported yet: handlers for the events of Party/);
});

test('F&O files keep the inheritance, and a new name reaches the design', () => {
  const files = Object.entries(PARTIES).map(([name, text]) => ({ name: name.slice(0, -6), kind: 'table' as const, text }));
  const { entries, left } = writeModel('Mine', files);
  assert.deepEqual(left, []);
  const xml = entries.find((e) => e.path.endsWith('Organization.xml'))!.text;
  assert.match(xml, /<Extends>Party<\/Extends>/);
  assert.match(xml, /<SupportInheritance>Yes<\/SupportInheritance>/);
  assert.match(entries.find((e) => e.path.endsWith('Party.xml'))!.text, /<InstanceRelationType>InstanceRelationType<\/InstanceRelationType>/);
  const back = readModel(entries.map((e) => ({ path: e.path, bytes: new TextEncoder().encode(e.text) }))).files;
  assert.equal(readDesign(splitTableFile(back.find((f) => f.name === 'Government')!.text).design)!.extends, 'Organization');
  const sources = files.map((f): SourceFile => ({ ...f, id: f.name }));
  const uses = usesOfType(sources, 'Party');
  assert.deepEqual(uses.map((u) => [u.file, sources.find((f) => f.id === u.file)!.text.slice(u.start, u.end)]), [['Organization', 'Party'], ['Organization', 'Party']]);
});
