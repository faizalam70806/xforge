import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';
import { EXAMPLES, fixedItems } from '../src/fixed.ts';
import { isFile, Workspace, type FileKind } from '../src/store/workspace.ts';
import { ANSWERS, exampleOutput, outputOf } from './example-output.ts';

// The expected output is in examples.txt: i, w and e are info, warning and error. After a wanted change of an example,
// "node tests/examples.test.ts --write" writes the file again. Then read the difference before you commit it.
const EXPECTED = new URL('examples.txt', import.meta.url);

const outputs = EXAMPLE_LIST.map(exampleOutput);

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
