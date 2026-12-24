// Tables with validity periods. The rules are those of two pages of Microsoft, see src/engine/data/periods.ts.
// The first tests follow the scenario of the older page step by step, with a table and rows of their own. The rest is checked by hand.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import type { Host } from '../src/engine/runtime.ts';
import { readDesign, splitTableFile, writeTableFile, type TableDesign } from '../src/engine/tables.ts';
import { run, type Run } from './helpers.ts';

/** The clock of the computer. For the tables with days, this is the 17th of July 2012 as in the scenario. */
const NOW: Partial<Host> = { now: () => new Date(2012, 6, 17, 12).getTime() };

const table = (fields: string, part: Partial<TableDesign> = {}): string => writeTableFile('', {
  label: '', type: 'Regular', company: true, created: false, modified: false, periods: { type: 'Date', index: 'PeriodIdx', gaps: true },
  indexes: [{ name: 'PeriodIdx', fields: ['Flat', 'ValidFrom', 'ValidTo'], unique: true }],
  fields: fields.split(', ').map((f) => ({ name: f.split(' ')[0], type: f.slice(f.indexOf(' ') + 1), label: '', mandatory: false })),
  ...part,
});
const DAYS = 'Flat str 5, Rent int, Tenant str 10, ValidFrom date, ValidTo date';
const RENT = { 'FlatRent.table': table(DAYS) };
const TIGHT = { 'FlatRent.table': table(DAYS, { periods: { type: 'Date', index: 'PeriodIdx', gaps: false } }) };

const START = `
void add(str _flat, int _rent, date _from, date _to)
{
    FlatRent r;
    r.Flat = _flat; r.Rent = _rent; r.ValidFrom = _from; r.ValidTo = _to;
    r.insert();
}
void show(str _title)
{
    FlatRent r;
    info(_title);
    while select validTimeState(1\\1\\1900, 31\\12\\2154) r order by Flat, ValidFrom
        info(strFmt("%1 %2 %3 %4", r.Flat, r.Rent, r.ValidFrom, r.ValidTo));
}
FlatRent r;
`;
const ROWS = `
add("A", 100, 1\\1\\2000, 31\\12\\2003);
add("A", 200, 1\\1\\2004, 31\\12\\2039);
add("B", 300, 1\\1\\2001, 31\\12\\2005);
add("B", 400, 1\\1\\2009, 31\\12\\2038);
add("C", 500, 13\\2\\1910, 14\\3\\1924);
`;
const rents = (code: string, files: Record<string, string> = RENT, rows = ROWS): Run => run(START + rows + code, files, NOW);
const log = (r: Run): string[] => {
  assert.deepEqual([...r.errors, r.failure?.message ?? ''].filter(Boolean), []);
  return r.log;
};
const message = (r: Run): string => r.errors[0] ?? r.failure?.message ?? '';

test('A select finds the rows that are valid today, on a day or between two days', () => {
  const list = (part: string): string[] => log(rents(`while select ${part} r order by Flat, ValidFrom info(int2Str(r.Rent));`));
  assert.deepEqual(list(''), ['200', '400']);
  assert.deepEqual(list('validTimeState(today())'), ['200', '400']);
  assert.deepEqual(list('validTimeState(22\\7\\2002)'), ['100', '300']);
  assert.deepEqual(list('validTimeState(1\\1\\1900, 31\\12\\2154)'), ['100', '200', '300', '400', '500']);
  assert.deepEqual(list('validTimeState(31\\12\\2005, 31\\12\\2008)'), ['200', '300']);
  // The first and the last day belong to a period.
  assert.deepEqual(list('validTimeState(31\\12\\2003)'), ['100', '300']);
  assert.deepEqual(list('validTimeState(1\\1\\2004)'), ['200', '300']);
  assert.deepEqual(list('validTimeState(15\\3\\1924, 31\\12\\1999)'), []);
});

test('Correction moves the neighbour of a changed period, so that they do not overlap', () => {
  const change = 'while select forupdate validTimeState(1\\1\\1900, 31\\12\\2154) r where r.Rent == 100 && r.ValidTo != 22\\1\\2033\n{ r.ValidTo = 22\\1\\2033; r.update(); }';
  assert.deepEqual(log(rents(`ttsbegin; ${change} ttscommit; show("-");`)), [
    '-', 'A 100 1/1/2000 1/22/2033', 'A 200 1/23/2033 12/31/2039', 'B 300 1/1/2001 12/31/2005', 'B 400 1/1/2009 12/31/2038', 'C 500 2/13/1910 3/14/1924',
  ]);
  // Without validTimeState, the select does not find the old period.
  assert.deepEqual(log(rents('int n; ttsbegin; while select forupdate r where r.Rent == 100 && r.ValidTo != 22\\1\\2033 n++; ttscommit; info(int2Str(n));')), ['0']);
  // The other way round: the period before the changed one ends earlier.
  assert.deepEqual(log(rents('ttsbegin; select forupdate r where r.Flat == "A"; r.ValidFrom = 1\\6\\2002; r.update(); ttscommit; show("-");')).slice(1, 3), ['A 100 1/1/2000 5/31/2002', 'A 200 6/1/2002 12/31/2039']);
  // A gap can grow, and other values do not touch the periods.
  assert.deepEqual(log(rents('ttsbegin; select forupdate r where r.Flat == "A"; r.ValidFrom = 1\\6\\2005; r.Rent = 7; r.update(); ttscommit; show("-");')).slice(1, 3), ['A 100 1/1/2000 12/31/2003', 'A 7 6/1/2005 12/31/2039']);
});

test('A table without gaps moves the neighbour in both directions', () => {
  const rows = 'add("A", 100, 1\\1\\2000, 31\\12\\2003); add("A", 200, 1\\1\\2004, 31\\12\\2039);';
  assert.deepEqual(log(rents('ttsbegin; select forupdate r; r.ValidFrom = 1\\6\\2005; r.update(); ttscommit; show("-");', TIGHT, rows)).slice(1), ['A 100 1/1/2000 5/31/2005', 'A 200 6/1/2005 12/31/2039']);
  assert.match(message(rents('add("A", 1, 1\\1\\2050, 31\\12\\2060);', TIGHT, rows)), /insert of the period 1\/1\/2050 to 12\/31\/2060 into FlatRent, because it leaves a gap/);
  assert.deepEqual(log(rents('add("A", 1, 1\\1\\2040, 31\\12\\2060); show("-");', TIGHT, rows)).length, 4);
  assert.match(message(rents('add("A", 1, 1\\1\\2040, 31\\12\\2060); ttsbegin; select forupdate r; r.delete(); ttscommit;', TIGHT, rows)), /delete of the period .* leaves a gap/);
  assert.deepEqual(log(rents('delete_from r; show("-");', TIGHT, rows)), ['-']);
});

test('CreateNewTimePeriod closes the record and adds a new one from today on', () => {
  const update = (mode: string, find: string): string => `ttsbegin; r.validTimeStateUpdateMode(ValidTimeStateUpdate::${mode}); ${find}; r.Rent = r.Rent + 1; r.update(); ttscommit;`;
  const current = 'select forupdate r where r.Flat == "A"';
  const split = ['A 100 1/1/2000 12/31/2003', 'A 200 1/1/2004 7/16/2012', 'A 201 7/17/2012 12/31/2039'];
  assert.deepEqual(log(rents(`${update('CreateNewTimePeriod', current)} info(strFmt("%1 %2", r.Rent, r.ValidFrom)); show("-");`)).slice(0, 5), ['201 7/17/2012', '-', ...split]);
  assert.deepEqual(log(rents(`${update('EffectiveBased', current)} show("-");`)).slice(1, 4), split);
  assert.deepEqual(log(rents(`${update('Correction', current)} show("-");`)).slice(1, 3), [split[0], 'A 201 1/1/2004 12/31/2039']);
  // EffectiveBased corrects a record that is not valid today.
  const old = 'select forupdate validTimeState(1\\1\\2001) r where r.Flat == "A"';
  assert.deepEqual(log(rents(`${update('EffectiveBased', old)} show("-");`)).slice(1, 3), ['A 101 1/1/2000 12/31/2003', 'A 200 1/1/2004 12/31/2039']);
  assert.match(message(rents(update('CreateNewTimePeriod', old))), /Not supported yet: update with a new period for a record that is not valid now/);
  assert.match(message(rents(`${update('CreateNewTimePeriod', current)} ${update('CreateNewTimePeriod', current)}`)), /a record that starts today/);
  assert.match(message(rents(`${update('CreateNewTimePeriod', current)} ttsbegin; r.update(); ttscommit;`)), /update after insert/);
  assert.deepEqual(log(rents('info(strFmt("%1", r.validTimeStateUpdateMode()));')), ['Correction']);
});

test('ttsabort brings back all rows that a change of a period touched', () => {
  assert.deepEqual(
    log(rents('ttsbegin; select forupdate validTimeState(1\\1\\2001) r where r.Flat == "A"; r.ValidTo = 1\\1\\2010; r.update(); ttsabort; show("-");')).slice(1, 3),
    ['A 100 1/1/2000 12/31/2003', 'A 200 1/1/2004 12/31/2039'],
  );
});

test('update_recordset and delete_from work with all rows, whether valid now or not', () => {
  assert.deepEqual(log(rents('update_recordset r setting Tenant = "Kim" where r.Tenant != "Kim"; info(int642Str(r.RowCount()));')), ['5']);
  assert.deepEqual(log(rents('delete_from r where r.Flat != "C"; show("-");')), ['-', 'C 500 2/13/1910 3/14/1924']);
  assert.match(message(rents('update_recordset r setting ValidTo = 1\\1\\2050;')), /update_recordset for ValidTo, which belongs to the key/);
  assert.match(message(rents('r.validTimeStateUpdateMode(ValidTimeStateUpdate::CreateNewTimePeriod); update_recordset r setting Rent = 1;')), /another validTimeStateUpdateMode/);
});

test('What the sources leave open stops the program', () => {
  assert.match(message(rents('add("A", 1, 1\\1\\2030, 31\\12\\2050);')), /Not supported yet: insert of the period 1\/1\/2030 to 12\/31\/2050 into FlatRent, because it overlaps 1\/1\/2004 to 12\/31\/2039/);
  assert.match(message(rents('r.Flat = "D"; r.insert();')), /insert of a record of FlatRent without a value in ValidFrom/);
  assert.match(message(rents('add("D", 1, 1\\1\\2030, 31\\12\\2020);')), /The period 1\/1\/2030 to 12\/31\/2020 ends before it starts/);
  assert.match(message(rents('ttsbegin; select forupdate r where r.Flat == "A"; r.ValidFrom = 1\\1\\1990; r.update(); ttscommit;')), /because it covers the whole period 1\/1\/2000 to 12\/31\/2003/);
  assert.match(message(rents('ttsbegin; select forupdate r where r.Flat == "A"; r.Flat = "B"; r.update(); ttscommit;')), /update of a key field of FlatRent to values that have a record in this period/);
  assert.match(message(rents('CustTable c; select validTimeState(today()) c;')), /validTimeState in a select without a table/);
  assert.match(message(rents('CustTable c; c.validTimeStateUpdateMode(ValidTimeStateUpdate::Correction);')), /for a table without validity periods/);
  assert.match(message(rents('select validTimeState(DateTimeUtil::utcNow()) r;')), /The validity periods of this table have the type date, but this is a utcdatetime/);
});

test('Each company has periods of its own', () => {
  assert.deepEqual(log(rents('changecompany("two") { add("A", 1, 1\\1\\2000, 31\\12\\2100); select r; info(int2Str(r.Rent)); } r = null; select r; info(int2Str(r.Rent));')), ['1', '200']);
});

test('Periods with times end a second before the next one starts', () => {
  const files = { 'FlatRent.table': table(DAYS.replaceAll(' date', ' utcdatetime'), { periods: { type: 'UtcDateTime', index: 'PeriodIdx', gaps: true } }) };
  const now = { now: () => Date.UTC(2020, 4, 6, 7, 8, 9) };
  const code = `FlatRent r, all;
r.Flat = "A"; r.Rent = 1; r.ValidFrom = 2020-01-01T00:00:00; r.ValidTo = DateTimeUtil::maxValue(); r.insert();
ttsbegin; r = null; r.validTimeStateUpdateMode(ValidTimeStateUpdate::CreateNewTimePeriod);
select forupdate r; r.Rent = 2; r.update(); ttscommit;
while select validTimeState(DateTimeUtil::minValue(), DateTimeUtil::maxValue()) all order by ValidFrom
    info(strFmt("%1 %2 %3", all.Rent, DateTimeUtil::toStr(all.ValidFrom), DateTimeUtil::toStr(all.ValidTo)));
select validTimeState(2020-05-06T07:08:08) all; info(int2Str(all.Rent));
select all; info(int2Str(all.Rent));`;
  assert.deepEqual(log(run(code, files, now)), ['1 2020-01-01T00:00:00 2020-05-06T07:08:08', '2 2020-05-06T07:08:09 2154-12-31T23:59:59', '1', '2']);
  assert.match(message(run('FlatRent r; select validTimeState(today()) r;', files, now)), /have the type utcdatetime, but this is a date/);
});

test('A join, a Query and a view', () => {
  const files = { ...RENT, 'Flat.table': writeTableFile('', { label: '', type: 'Regular', company: true, created: false, modified: false, indexes: [], fields: [{ name: 'Code', type: 'str 5', label: '', mandatory: false }] }) };
  const flats = 'Flat f; f.Code = "A"; f.insert(); f.Code = "C"; f.insert(); f.Code = "Z"; f.insert();';
  const outer = (part: string): string[] => log(rents(`${flats} while select ${part} f order by Code outer join r where r.Flat == f.Code info(strFmt("%1 %2", f.Code, r.Rent));`, files));
  assert.deepEqual(outer(''), ['A 200', 'C 0', 'Z 0']);
  assert.deepEqual(outer('validTimeState(1\\1\\1920)'), ['A 0', 'C 500', 'Z 0']);
  assert.match(message(rents(`${flats} delete_from f exists join r where r.Flat == f.Code;`, files)), /a join with FlatRent in this statement/);
  const query = (call: string): string[] => log(rents(`Query q = new Query(); ${call} QueryBuildDataSource d = q.addDataSource(tableNum(FlatRent)); d.addOrderByField(fieldNum(FlatRent, Flat)); d.addOrderByField(fieldNum(FlatRent, ValidFrom));
QueryRun run = new QueryRun(q); while (run.next()) { r = run.get(tableNum(FlatRent)); info(int2Str(r.Rent)); } info(int642Str(SysQuery::countTotal(run)));`));
  assert.deepEqual(query(''), ['200', '400', '2']);
  assert.deepEqual(query('q.validTimeStateAsOfDate(22\\7\\2002);'), ['100', '300', '2']);
  assert.deepEqual(query('q.validTimeStateDateRange(1\\1\\1900, 31\\12\\2154);'), ['100', '200', '300', '400', '500', '5']);
  assert.match(message(rents('Query q = new Query(); q.validTimeStateAsOfDateTime(DateTimeUtil::utcNow()); q.addDataSource(tableNum(FlatRent)); QueryRun run = new QueryRun(q); run.next();')), /this method for FlatRent, whose validity periods have the type date/);
  assert.match(message(rents('Query q = new Query(); q.validTimeStateDateTimeRange(DateTimeUtil::minValue(), DateTimeUtil::maxValue()); q.addDataSource(tableNum(FlatRent)); QueryRun run = new QueryRun(q); run.next();')), /this method for FlatRent/);
  // The older page: a view reads all rows, because its property ValidTimeStateEnabled is No at first.
  const view = writeTableFile('', { label: '', type: 'Regular', company: false, created: false, modified: false, indexes: [], fields: [{ name: 'Rent', type: '', label: '', mandatory: false, from: 'FlatRent.Rent' }], view: { sources: [{ table: 'FlatRent', name: '', on: '' }], ranges: [] } });
  assert.deepEqual(log(rents('Rents v; select count(RecId) from v; info(int642Str(v.RecId));', { ...RENT, 'Rents.table': view })), ['5']);
});

test('The design of the table is checked', () => {
  const problems = (fields: string, part: Partial<TableDesign> = {}): string[] =>
    compile([{ id: 'R', name: 'FlatRent', kind: 'table', text: table(fields, part) }]).diagnostics.map((d) => `${d.line} ${d.message}`);
  assert.deepEqual(problems(DAYS), []);
  assert.deepEqual(problems('Flat str 5, ValidFrom date'), [
    '3 A table with validity periods needs the field ValidTo of the type date.', '7 The index PeriodIdx has the field ValidTo, but the table does not.',
  ]);
  assert.match(problems(DAYS, { indexes: [] })[0], /is the index PeriodIdx, but the table does not have it/);
  assert.match(problems(DAYS.replace('ValidTo date', 'ValidTo utcdatetime'))[0], /have the type date, so ValidTo needs it too/);
  assert.match(problems(DAYS, { indexes: [{ name: 'PeriodIdx', fields: ['Flat', 'ValidFrom', 'ValidTo'], unique: false }] })[0], /must be unique/);
  assert.match(problems(DAYS, { indexes: [{ name: 'PeriodIdx', fields: ['ValidFrom', 'ValidTo'], unique: true }] })[0], /at least one more field/);
  assert.match(problems(DAYS, { type: 'TempDB' })[0], /Not supported yet: validity periods in a table of the type TempDB/);
  const text = table(DAYS);
  assert.deepEqual(readDesign(splitTableFile(text).design)?.periods, { type: 'Date', index: 'PeriodIdx', gaps: true });
});
