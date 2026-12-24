import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, neededFiles } from '../src/engine/engine.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';
import { addShared, hasProgram, LinkProblem, readLink, writeLink, type Shared } from '../src/store/share.ts';
import { Workspace } from '../src/store/workspace.ts';

const PROGRAM: Shared = { name: 'Grüße', files: [{ kind: 'class', name: 'Grüße', text: 'info("Ä, 漢字 and 🙂");\n' }, { kind: 'enum', name: 'Colour', text: '{"elements":[]}' }, { kind: 'sql', name: 'Query', text: 'SELECT 1' }] };

test('a program goes through a link and comes out the same', async () => {
  const link = await writeLink(PROGRAM);
  assert.ok(hasProgram(link));
  // Programs for messages end a link at any other sign.
  assert.match(link, /^#program=1\.[\w-]+$/);
  assert.deepEqual(await readLink(link), PROGRAM);
  assert.equal(hasProgram('#other'), false);
});

test('the examples fit into short links', async () => {
  for (const { title, files } of EXAMPLE_LIST) {
    const link = await writeLink({ name: title, files: files.map((f) => ({ name: f.name, kind: f.kind ?? 'class', text: f.text })) });
    assert.ok(link.length < 3_000, `${title}: ${link.length}`);
  }
});

test('a damaged link is refused with a reason', async () => {
  const link = await writeLink(PROGRAM);
  const middle = Math.floor(link.length / 2);
  const changed = link.slice(0, middle) + (link[middle] === 'A' ? 'B' : 'A') + link.slice(middle + 1);
  for (const bad of [link.slice(0, -5), link.slice(0, 20), '#program=1.', '#program=', '#program=1.%%%', '#program=1.AAAAAAAA', changed]) {
    await assert.rejects(readLink(bad), (e) => e instanceof LinkProblem && /damaged/.test(e.message), bad);
  }
  await assert.rejects(readLink('#program=2.abc'), /newer version/);
});

test('a link that somebody made by hand cannot bring anything else than files', async () => {
  const write = writeLink as (shared: unknown) => Promise<string>;
  await assert.rejects(write({ name: 'x', files: [{ kind: 'project', name: 'a', text: '' }] }).then(readLink), LinkProblem);
  await assert.rejects(write({ name: 'x', files: [{ kind: 'class', name: 7, text: '' }] }).then(readLink), LinkProblem);
  await assert.rejects(write({ name: 'x', files: [] }).then(readLink), LinkProblem);
  // Little text in the link that becomes very much.
  await assert.rejects(writeLink({ name: 'x', files: [{ kind: 'class', name: 'a', text: ' '.repeat(3_000_000) }] }).then(readLink), LinkProblem);
  const w = new Workspace();
  assert.throws(() => addShared(w, { name: 'x', files: [{ kind: 'class', name: 'ok', text: '' }, { kind: 'class', name: '../a', text: '' }] }), LinkProblem);
  assert.deepEqual(w.projects, []);
});

test('a shared program becomes a project of its own and changes no other file', async () => {
  const w = new Workspace();
  const own = w.create('project', PROGRAM.name, null);
  const file = w.create('class', PROGRAM.files[0].name, own.id, 'info("mine");');
  const first = addShared(w, PROGRAM);
  assert.deepEqual([first.isNew, first.project.name, first.open.name, first.open.text], [true, 'Grüße2', 'Grüße', PROGRAM.files[0].text]);
  assert.equal(w.get(file.id)!.text, 'info("mine");');
  // The same link again opens what is there, but not after a change.
  assert.deepEqual([addShared(w, PROGRAM).isNew, addShared(w, PROGRAM).open.id], [false, first.open.id]);
  w.setText(first.open.id, 'info("changed");');
  assert.equal(addShared(w, PROGRAM).isNew, true);
});

test('a link to a file takes the files along that it needs', () => {
  const files = [
    { id: 'main', name: 'Main', text: 'class Main\n{\n    public static void main(Args _args)\n    {\n        new Dog().speak();\n    }\n}' },
    { id: 'dog', name: 'Dog', text: 'class Dog extends Animal\n{\n}' },
    { id: 'animal', name: 'Animal', text: 'class Animal\n{\n    public void speak()\n    {\n        info("hello");\n    }\n}' },
    { id: 'other', name: 'Other', text: 'class Other\n{\n}' },
  ];
  assert.deepEqual(neededFiles(compile(files), 'main').sort(), ['animal', 'dog', 'main']);
  assert.deepEqual(neededFiles(compile(files), 'other'), ['other']);
});
