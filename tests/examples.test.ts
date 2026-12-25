import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkScript, compile, startScript, withFiles } from '../src/engine/engine.ts';
import type { SqlHost } from '../src/engine/sql/session.ts';
import type { Answer } from '../src/engine/library/dialogs.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';
import { EXAMPLES, fixedItems } from '../src/fixed.ts';
import { isFile, Workspace, type FileKind, type Item } from '../src/store/workspace.ts';
import { run } from './helpers.ts';

// The expected output is in examples.txt: i, w and e are info, warning and error. After a wanted change of an example,
// "node tests/examples.test.ts --write" writes the file again. Then read the difference before you commit it.
const EXPECTED = new URL('examples.txt', import.meta.url);

/** What the examples with a window get as an answer. */
const ANSWERS: Record<string, Answer[]> = {
  AskForInput: [{ button: 'Ok', values: ['Jon', '3'] }, { button: 'Yes' }],
  LendingDesk: [
    { button: 'click', values: ['LendButton'] }, { button: 'Ok', values: ['Mia'] }, { button: 'row', values: ['1'] }, { button: 'edit', values: ['Title', 'B'] },
    { button: 'row', values: ['0'] }, { button: 'undo' }, { button: 'row', values: ['0'] }, { button: 'click', values: ['ReturnButton'] }, { button: 'close' },
  ],
};

/** Runs the first of the files and writes down what it says. */
function outputOf(files: Pick<Item, 'name' | 'kind' | 'text'>[], answers: Answer[] = []): string {
  if (files[0].kind === 'sql') return outputOfScript(files[0].text!);
  const isForm = files[0].kind === 'form';
  const others = files.slice(isForm ? 0 : 1).filter((f) => f.kind !== 'text').map((f) => [f.kind === 'class' ? f.name : `${f.name}.${f.kind}`, f.text!]);
  const result = run(isForm ? '' : files[0].text!, Object.fromEntries(others), {}, [...answers], { data: withFiles(practiceData(), files.map((f) => ({ id: f.name, name: f.name, text: f.text!, kind: f.kind as FileKind }))) }, isForm ? `${files[0].name}.form` : undefined);
  assert.deepEqual(result.errors, [], files[0].name);
  assert.equal(result.failure, undefined, files[0].name);
  return result.log.map((text, i) => `${result.levels[i][0]} ${text}`).join('\n');
}

/** g is a grid: its columns, and then one line for each row. */
function outputOfScript(text: string): string {
  assert.deepEqual(checkScript(compile([]), { id: 's', name: 's', text, kind: 'sql' }, practiceData()), []);
  const lines: string[] = [];
  const show: SqlHost['show'] = (item) => {
    assert.notEqual(item.k, 'error', JSON.stringify(item));
    if (item.k === 'grid') lines.push(`g ${item.grid.columns.map((c) => c.name).join(' | ')}`, ...item.grid.rows.map((row) => `  ${row.map((v) => v ?? 'NULL').join(' | ')}`));
    else lines.push(`i ${item.text}`);
  };
  const { steps } = startScript(compile([]), text, practiceData(), { show, now: () => 0, random: () => 0, company: 'dat', user: 'Admin' });
  for (const _ of steps);
  return lines.join('\n');
}

const outputs = EXAMPLE_LIST.map(({ files }) => outputOf(files.map((f) => ({ name: f.name, kind: f.kind ?? 'class', text: f.text })), ANSWERS[files[0].name]));

if (process.argv.includes('--write')) writeFileSync(EXPECTED, EXAMPLE_LIST.map(({ title }, i) => `## ${title}\n${outputs[i]}\n`).join('\n'));
const expected = new Map(readFileSync(EXPECTED, 'utf8').split(/^## /m).slice(1).map((part) => [part.slice(0, part.indexOf('\n')), part.slice(part.indexOf('\n') + 1).trim()]));

test('there are 32 examples, and each has an expected output', () => {
  assert.equal(EXAMPLE_LIST.length, 32);
  assert.deepEqual([...expected.keys()], EXAMPLE_LIST.map((e) => e.title));
});

EXAMPLE_LIST.forEach(({ title }, i) => test(`example ${i + 1}, ${title}, gives its output`, () => assert.equal(outputs[i].trim(), expected.get(title))));

test('all examples compile together, because they are one project', () => {
  const files = fixedItems().filter((f) => isFile(f) && f.id.startsWith('example:'));
  const { diagnostics } = compile(files.map((f) => ({ id: f.id, name: f.name, text: f.text!, kind: f.kind as FileKind })));
  assert.deepEqual(diagnostics.map((d) => `${d.file} ${d.line} ${d.message}`), []);
  assert.equal(new Set(files.map((f) => f.id)).size, files.length);
});

test('a copy of an example does the same, and also when its name is taken', () => {
  const workspace = new Workspace([], fixedItems());
  const project = workspace.create('project', 'Mine', null);
  EXAMPLE_LIST.forEach(({ title, files }) => {
    const item = workspace.children(EXAMPLES).find((c) => c.copyAs === (files.length > 1 ? title : files[0].name))!;
    for (const round of [1, 2]) {
      const target = round === 1 ? project : workspace.create('project', `Mine ${title}`, null);
      const copy = workspace.copy(item.id, target.id);
      const copied = workspace.tree(copy.id).filter(isFile);
      const first = copied.find((f) => f.name === files[0].name)!;
      assert.ok(first, `${title}: ${copied.map((f) => f.name)}`);
      assert.equal(outputOf([first, ...copied.filter((f) => f !== first)], ANSWERS[first.name]).trim(), expected.get(title));
    }
  });
  const [greeting] = workspace.children(EXAMPLES);
  assert.equal(greeting.name, '01 Greeting');
  const again = workspace.copy(greeting.id, project.id);
  assert.notEqual(again.name, 'Greeting');
  assert.match(again.text!, new RegExp(`class ${again.name}\\b`));
});
