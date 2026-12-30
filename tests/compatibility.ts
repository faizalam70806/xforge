// npm run compatibility            runs all tests and writes COMPATIBILITY.md
// npm run compatibility -- check   only looks whether the file is up to date. CI does this on every push.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_SYSTEM_FILES } from '../src/engine/system/files.ts';
import { countsOf } from './cases/case.ts';
import { loadCases, runCase, type Case } from './conformance/cases.ts';
import { run } from './helpers.ts';
import { nameOf, PUBLIC, trackUse } from './used.ts';

const FILE = new URL('../COMPATIBILITY.md', import.meta.url);
const DOCS = 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/';

/** A part of the language, its page in the reference, and how to find it in a snippet. */
const FEATURES: [string, string, RegExp][] = [
  ['Whole numbers that wrap at 32 and 64 bits, `div` and `mod`', 'xpp-operators', /\bdiv\b|\bmod\b|2147483647|int64/i],
  ['`real` with 28 digits', 'xpp-data-primitive', /\breal\b/i],
  ['`str`, also with a length', 'xpp-data-primitive', /\bstr\b/i],
  ['`date`, `timeOfDay` and `utcdatetime`', 'xpp-data-primitive', /\bdate\b|\butcdatetime\b|timeOfDay|\d+\\\d+\\\d+/i],
  ['`boolean`, `guid` and `anytype`', 'xpp-data-primitive', /\bboolean\b|\bguid\b|\banytype\b/i],
  ['`var` and constants', 'xpp-variables-data-types', /\bvar\b|\bconst\b/i],
  ['Enums', 'xpp-data-primitive', /\w::\w+/],
  ['Arrays', 'xpp-data-collection', /\w\[\d*(, ?\d+)?\]/],
  ['Containers', 'xpp-data-collection', /\bcontainer\b/i],
  ['`&&` and `||` with the same precedence, left to right', 'xpp-operators', /&&[^;]*\|\||\|\|[^;]*&&/],
  ['Shifts and operators for bits', 'xpp-operators', /<<|>>|[^&]&[^&]|[^|]\|[^|]|\^|~/],
  ['`? :`', 'xpp-operators', /\?[^?;]*:[^:]/],
  ['`like`', 'xpp-operators', /\blike\b/i],
  ['`is` and `as`', 'xpp-operators', /\bis\b|\bas\b/],
  ['`if`, `switch`, `while`, `do while` and `for`', 'xpp-language-reference', /\b(if|switch|while|for)\s*\(/],
  ['`try`, `catch`, `finally`, `throw` and `retry`', 'xpp-exceptions', /\btry\b/],
  ['Macros', 'xpp-macros', /^\s*#|#\w/m],
  ['Functions inside of a function', 'xpp-classes-methods', /^\s*(void|int|str|real|boolean)\s+\w+\([^)]*\)\s*\{/m],
  ['Default parameters and `prmIsDefault`', 'xpp-classes-methods', /prmIsDefault|\bopt\(/],
  ['Classes, inheritance, `abstract` and `super`', 'xpp-inheritance', /^$/],
  ['Interfaces', 'xpp-interfaces', /^$/],
  ['Attributes', 'xpp-attribute-classes', /^$/],
  ['Delegates and `eventhandler`', 'xpp-events', /\beventhandler\b/i],
  ['Extension methods', '../extensibility/class-extensions', /^$/],
  ['Chain of Command with `next`', '../extensibility/method-wrapping-coc', /^$/],
  ['`select` and `while select`', 'xpp-data/xpp-select', /\bselect\b/i],
  ['`join`, `outer join`, `exists join` and `notexists join`', 'xpp-data/xpp-select-statement', /\bjoin\b/i],
  ['`order by`, `group by`, `sum`, `avg`, `count`, `minof` and `maxof`', 'xpp-data/xpp-select-statement', /\border by\b|\bgroup by\b|\b(sum|avg|count|minof|maxof)\s*\(/i],
  ['Tables that extend a table', 'https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/selecting-data-from-a-table-inheritance-hierarchy', /\bDirPerson\b/],
  ['Views', 'https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/view-basics', /\bDirPartyView v;\s[^]*select firstonly Party from v/],
  ['Tables with validity periods and `validTimeState`', 'https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/effects-of-valid-time-state-tables-on-read-and-write-operations', /validTimeState\((now|d1)/],
  ['`insert`, `update` and `delete`', 'xpp-data/xpp-insert', /\.(insert|update|delete|write)\(/i],
  ['`insert_recordset`, `update_recordset` and `delete_from`', 'xpp-data/xpp-update', /insert_recordset|update_recordset|delete_from/i],
  ['`ttsbegin`, `ttscommit` and `ttsabort`', 'xpp-data/xpp-transaction', /\bttsbegin\b/i],
  ['`changecompany` and `crosscompany`', 'xpp-data/xpp-select-statement', /\bchangecompany\b|\bcrosscompany\b/i],
];

/** The playground must refuse each of these snippets. The reason goes into the file. */
const NOT_SUPPORTED: [string, string][] = [
  ['Other types of .NET, such as XML', 'System.Xml.XmlDocument document;'],
  ['Files with commas and quotes', 'CommaTextIo file = new CommaTextIo("a.csv", "r");'],
  ['`flush`', 'flush CustTable;'],
  ['Reports', 'SrsReportRun report;'],
  ['Menu items', 'MenuFunction item;'],
  ['Data entities', 'CustCustomerGroupEntity entity;'],
  ['Labels of Microsoft', 'info("@SYS1");'],
  ['Full text search', 'SysDaFullTextSearch search;'],
  ['Batch jobs', 'BatchHeader header;'],
  ['Number sequences with a scope or a voucher', 'NumberSeqScope scope;'],
  ['Business logic of Microsoft', 'SalesFormLetter letter;'],
];

/** Many programs use these, but the reference does not describe them. They work as F&O developers know them, and nobody has checked it. */
const NO_SOURCE = new Set(`
  Info.line Info.add Info.infologData Info.copy Info.cut Info.view DateTimeUtil.addMonths DateTimeUtil.addYears DateTimeUtil.minValue DateTimeUtil.maxValue
  DateTimeUtil.getSystemDateTime DateTimeUtil.getSystemDate DateTimeUtil.getTimeNow DateTimeUtil.getCompanyTimeZone DateTimeUtil.applyTimeZoneOffset
  DateTimeUtil.removeTimeZoneOffset Args.name Args.record Args.dataset Args.menuItemName DictEnum.id DictEnum.value2Symbol DictEnum.value2Label
  DictEnum.symbol2Value SysDictEnum.new SysDictClass.new DictClass.id DictClass.makeObject DictClass.callObject DictClass.extend DictClass.isAbstract
  SysDictClass.isEqualOrSuperclass SysDictClass.isSuperclass ClassFactory.globalObjectCache SysGlobalObjectCache.new SysGlobalObjectCache.insert SysGlobalObjectCache.find
  SysGlobalObjectCache.remove DialogRunbase.new Dialog.addFieldValue Dialog.addGroup Dialog.addTabPage DialogGroup.caption DialogField.enabled DialogField.helpText
  Common.reread Common.disableCache Common.selectLocked Common.concurrencyModel Common.getFieldValue Common.setFieldValue DictTable.fieldNext DictTable.indexCnt
  SysDictTable.fieldNext SysDictTable.indexCnt DictField.isSystem DictField.isSql DictField.arraySize DictField.stringLen DictField.enumId SysDictField.new
  QueryBuildDataSource.addOrderByField QueryBuildDataSource.addGroupByField QueryBuildDataSource.orderMode QueryBuildDataSource.addSelectionField
  QueryBuildDataSource.relations QueryBuildDataSource.enabled QueryBuildDataSource.firstOnly QueryBuildDataSource.firstFast QueryBuildDataSource.clearLinks
  QueryBuildDataSource.sortClear QueryBuildDataSource.parentDataSource QueryBuildRange.status SysQuery.valueNot SysQuery.valueUnlimited SysQuery.valueNotEmptyString
  SysQuery.findOrCreateDataSource SysQuery.findOrCreateRange SysQuery.countTotal queryRange queryNotValue queryRangeConcat dateStartWk dateEndWk dateStartMth dateEndMth
  dateStartQtr dateEndQtr dateStartYr dateEndYr dateMthFwd dateMax maxDate date2StrUsr roundUp roundDown minInt strSplit con2List list2Con buf2Buf buf2BufByName
  exceptionTextFallThrough enum2Symbol
`.trim().split(/\s+/));

const root = new URL('..', import.meta.url).pathname;
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const code = (names: string[]): string => (names.length ? names.map((n) => `\`${n}\``).join(', ') : 'none');

/** Runs the other tests in a process of their own, and collects what they used. */
async function usedByOwnTests(): Promise<Set<string>> {
  const folder = mkdtempSync(join(tmpdir(), 'xpp-'));
  const file = join(folder, 'used.txt');
  const tests = readdirSync(join(root, 'tests')).filter((n) => n.endsWith('.test.ts') && n !== 'conformance.test.ts').map((n) => `tests/${n}`);
  const tested = spawn(process.execPath, ['--import', './tests/used.ts', '--test', ...tests], { cwd: root, env: { ...process.env, XPP_USED: file } });
  let output = '';
  for (const stream of [tested.stdout, tested.stderr]) stream.setEncoding('utf8').on('data', (text) => (output += text));
  const [status] = (await once(tested, 'close')) as [number | null];
  const used = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []);
  rmSync(folder, { recursive: true });
  if (status !== 0) {
    console.error(output);
    throw new Error('Some tests fail, so there is nothing to write about.');
  }
  return used;
}

// This one is quick, so it comes before the tests.
const refusals = NOT_SUPPORTED.map(([name, snippet]) => {
  const { errors } = run(snippet);
  const message = errors.map((e) => e.replace(/^\d+:\d+ /, '')).find((e) => /not supported yet/i.test(e));
  if (!message) throw new Error(`"${snippet}" should not be supported, but the answer was: ${errors.join(' / ') || 'no error'}`);
  return `| ${name} | \`${snippet}\` | ${message} |`;
});

// The tests run in processes of their own, at the same time as the cases below.
const testing = usedByOwnTests();
const used = trackUse();
const real = new Set<string>();
const passed: Case[] = [];
const cases = loadCases();
const rows = { free: { all: 0, pass: 0, open: 0, skip: 0 }, tables: { all: 0, pass: 0, open: 0, skip: 0 } };
const reasons = new Map<string, string[]>();
let refused = 0;
for (const c of cases) {
  used.clear();
  const { status, detail } = runCase(c);
  if (status === 'wrong') throw new Error(`${c.name} gives a wrong result: ${detail}`);
  if (status === 'open') throw new Error(`${c.name} is open: ${detail}`);
  const row = c.d365 ? rows.tables : rows.free;
  row.all++;
  row[status]++;
  if (status === 'skip') reasons.set(detail, [...(reasons.get(detail) ?? []), c.name]);
  if (status !== 'pass') continue;
  passed.push(c);
  if (c.expected === undefined) refused++;
  else for (const name of used) real.add(name);
}
const own = await testing;

/** The checker and the VM do these two without their function. The tests are in docs.test.ts. */
const ELSEWHERE = ['literalStr', 'DictClass.callStatic'];
const untested = PUBLIC.map(nameOf).filter((n) => !real.has(n) && !own.has(n) && !ELSEWHERE.includes(n));
if (untested.length) throw new Error(`No test runs ${untested.join(', ')}`);

const features = FEATURES.map(([name, page, pattern]) => {
  const n = passed.filter((c) => pattern.test(c.source)).length;
  return `| ${name} | ${n ? count(n, 'case') : 'docs only'} | [page](${new URL(page, DOCS)}) |`;
});

const unknown = [...NO_SOURCE].filter((n) => !PUBLIC.some((b) => nameOf(b) === n) || real.has(n));
if (unknown.length) throw new Error(`These names do not belong into NO_SOURCE: ${unknown.join(', ')}`);
const functions = PUBLIC.filter((b) => !b.cls).map((b) => b.name).sort((a, b) => a.localeCompare(b));
const classes = [...new Set(PUBLIC.filter((b) => !NO_SOURCE.has(nameOf(b))).flatMap((b) => b.cls ?? []))].sort((a, b) => a.localeCompare(b));
const members = (cls: string, isReal: boolean): string => code(PUBLIC.filter((b) => b.cls === cls && !NO_SOURCE.has(nameOf(b)) && real.has(nameOf(b)) === isReal).map((b) => b.name));

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const line = (title: string, r: typeof rows.free): string => `| ${title} | ${r.all} | ${r.pass} | ${r.skip} | 0 |`;
const text = `# Compatibility

This file comes out of the test run (\`npm run compatibility\`). Please do not change it by hand.

The playground is not Microsoft's compiler, and nobody has compared it with a running Dynamics 365 F&O. What it has instead:

- **Checked against the real compiler**: [817 snippets](tests/conformance/conformance.txt) with the result that the real X++ compiler gave. They are part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós.
- **Checked against the docs only**: a test of this project compares the result with [Microsoft's reference](${DOCS}xpp-language-reference). No snippet of the real compiler uses it.
- **Without a source**: a test of this project runs it, but no source confirms the result.
- **Not supported**: the playground stops with a message and the line. It does not guess.

A function counts as checked when at least one snippet that uses it gives the right result. That does not cover every combination of values. [PROGRESS.md](PROGRESS.md#unverified) lists the points that no source answers.

## The snippets of the real compiler

| Snippets | All | Same result | Left out, see below | Wrong result |
| --- | --: | --: | --: | --: |
${line('Without Dynamics 365', rows.free)}
${line('With tables or classes of Dynamics 365', rows.tables)}

${refused} of the snippets with the same result are code that the real compiler refuses. The playground refuses it too.

## The other sources

The snippets cannot grow without an F&O environment. So more programs and expressions are checked against sources that do not come from this project's engine (\`npm run cases\`):

${countsOf(readme)}

No case gives a different result. **Only the ${passed.length} of the first line were checked against the real compiler.** The others show that the engine does what their source says.

## Language

The number says how many snippets with the same result use this part of the language.

| Part | Real compiler | Reference |
| --- | --- | --- |
${features.join('\n')}

The parts with "docs only" cannot be in the snippets, because each snippet is the inside of a method. The project has tests of its own for them.

## Functions

Checked against the real compiler: ${code(functions.filter((n) => real.has(n)))}

Checked against the docs only: ${code(functions.filter((n) => !real.has(n) && !NO_SOURCE.has(n)))}

## Classes of the system

| Class | Checked against the real compiler | Checked against the docs only |
| --- | --- | --- |
${classes.map((cls) => `| ${cls} | ${members(cls, true)} | ${members(cls, false)} |`).join('\n')}

A method that is not in this list gives an error. The practice tables have the names and the main fields of tables in F&O, but their rows and most of their methods are made up for this project.

## Without a source

Typical programs for F&O use these names, but no page of the reference describes them. Each one has a test here. Nobody has compared the result with F&O, so check it there.

- Functions and methods: ${code([...NO_SOURCE])}
- Classes, written in X++ for this project: ${code(ALL_SYSTEM_FILES.map((f) => f.name))}
- Forms: a form here is a file of its own with one table, a grid and buttons. A form of F&O has far more, and looks different. The names and the order of the methods follow two pages about AX 2012: [the order when a form opens](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/event-method-sequences-when-a-form-is-opened) and [the methods of a data source](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/methods-on-a-form-data-source). PROGRESS.md lists the points that they leave open.
- Attributes: ${code(['Form', 'DataSource', 'Control', 'DataEventHandler', 'PreHandlerFor', 'PostHandlerFor', 'SysOperationLabel', 'SysOperationHelpText', 'SysOperationDisplayOrder'])}

## Not supported

Some examples and what the playground says about them:

| What | Code | Message |
| --- | --- | --- |
${refusals.join('\n')}

## Snippets that are left out, and why

${[...reasons].map(([reason, names]) => `- ${names.map((n) => `\`${n}\``).join(', ')}: ${reason}`).join('\n')}
`;

// The README repeats these two numbers.
for (const n of [passed.length, rows.free.skip + rows.tables.skip]) {
  if (!readme.includes(`| ${n} |`)) throw new Error(`The table in README.md needs the number ${n}.`);
}

if (process.argv.includes('check')) {
  if (!existsSync(FILE) || readFileSync(FILE, 'utf8') !== text) {
    console.error('COMPATIBILITY.md is out of date. Run "npm run compatibility" and commit the file.');
    process.exitCode = 1;
  } else console.log('COMPATIBILITY.md is up to date.');
} else {
  writeFileSync(FILE, text);
  console.log(`${passed.length} of ${cases.length} snippets give the same result. ${real.size} functions and methods are checked against the real compiler, ${PUBLIC.length - NO_SOURCE.size - real.size} against the docs only, ${NO_SOURCE.size} have no source.`);
}
