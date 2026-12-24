import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEnumFile } from '../src/engine/enums.ts';
import { FIRST_PROJECT, newFileText, SAMPLES } from '../src/samples.ts';
import { NameProblem, renameClass, Workspace } from '../src/store/workspace.ts';
import { run } from './helpers.ts';

function sample() {
  const w = new Workspace();
  const project = w.create('project', 'Shop', null);
  const folder = w.create('folder', 'Rules', project.id);
  const file = w.create('class', 'Price', folder.id, 'class Price\n{\n}\n');
  return { w, project, folder, file };
}

test('items are created, found and sorted with folders first', () => {
  const { w, project, file } = sample();
  w.create('class', 'File10', project.id);
  w.create('class', 'File9', project.id);
  assert.deepEqual(w.children(project.id).map((i) => i.name), ['Rules', 'File9', 'File10']);
  assert.deepEqual(w.path(file.id), ['Shop', 'Rules', 'Price']);
  assert.equal(w.projectOf(file.id)?.id, project.id);
  assert.equal(w.files(project.id).length, 3);
});

test('names must be usable and free, whatever their case', () => {
  const { w, project } = sample();
  assert.throws(() => w.create('folder', 'RULES', project.id), NameProblem);
  assert.throws(() => w.create('folder', '  ', project.id), NameProblem);
  assert.throws(() => w.create('folder', 'a/b', project.id), NameProblem);
  assert.equal(w.freeName('folder', 'Rules', project.id), 'Rules2');
});

test('renaming a file renames its class', () => {
  const { w, file } = sample();
  assert.equal(w.rename(file.id, 'Discount').text, 'class Discount\n{\n}\n');
  assert.equal(renameClass('class Other { }', 'Price', 'Discount'), 'class Other { }');
  assert.equal(renameClass('class PriceList { }', 'Price', 'Discount'), 'class PriceList { }');
});

test('a folder cannot move into itself', () => {
  const { w, project, folder, file } = sample();
  const inner = w.create('folder', 'Inner', folder.id);
  assert.equal(w.canMove(folder.id, inner.id), false);
  assert.equal(w.canMove(folder.id, folder.id), false);
  assert.equal(w.canMove(inner.id, file.id), false);
  w.move(file.id, project.id);
  assert.deepEqual(w.path(file.id), ['Shop', 'Price']);
});

test('delete takes everything inside and undo brings it back', () => {
  const { w, project, folder, file } = sample();
  w.remove(folder.id);
  assert.equal(w.get(file.id), undefined);
  w.create('folder', 'Rules', project.id);
  assert.equal(w.undoDelete()?.name, 'Rules2');
  assert.deepEqual(w.path(file.id), ['Shop', 'Rules2', 'Price']);
  assert.equal(w.undoDelete(), undefined);
});

test('undo works when the project is gone too', () => {
  const { w, project, file } = sample();
  w.remove(file.id);
  w.remove(project.id);
  w.undoDelete();
  assert.equal(w.undoDelete()?.id, file.id);
  assert.deepEqual(w.path(file.id), ['Shop', 'Rules', 'Price']);
});

test('search looks in names, then in code', () => {
  const { w, project } = sample();
  w.create('class', 'Bill', project.id, 'info("a");\n  info("price list");');
  assert.deepEqual(w.search('PRICE').map((h) => [h.item.name, h.line, h.excerpt]), [
    ['Price', undefined, undefined],
    ['Bill', 2, 'info("price list");'],
  ]);
});

test('every change is reported', () => {
  const { w, project, file } = sample();
  const seen: string[] = [];
  w.onChange((c, remote) => seen.push(`${c.put.map((i) => i.name)}|${c.remove.length}|${remote}`));
  w.setText(file.id, 'x');
  w.setText(file.id, 'x');
  w.remove(project.id);
  w.applyRemote({ put: [project], remove: [] });
  assert.deepEqual(seen, ['Price|0|false', '|3|false', 'Shop|0|true']);
});

test('the first project and a new class run without an error', () => {
  assert.ok(FIRST_PROJECT);
  const enums = Object.fromEntries(SAMPLES.filter((s) => s.kind === 'enum').map((s) => [`${s.name}.enum`, s.text]));
  const output = SAMPLES.filter((s) => !s.kind).map((s) => {
    const r = run(s.text, enums);
    assert.deepEqual([r.errors, r.failure], [[], undefined], s.name);
    return r.log;
  });
  assert.deepEqual(output[0], ['Hello, X++!', '12 boxes go to Berlin.', 'They cost 57.00 in total.']);
  assert.deepEqual(output[1].slice(-2), ['1 second left', 'Lift-off!']);
  assert.deepEqual(output[2], ['15 prime numbers: 2 3 5 7 11 13 17 19 23 29 31 37 41 43 47']);
  assert.deepEqual(output[3], ['Stop, the light is Red.', 'Waiting for green', 'Go!', 'Stop, the light is Amber.', 'Waiting for green']);
  assert.deepEqual(run(newFileText('class', 'Car')).log, ['Hello from Car']);
});

test('an enum file has a name that code can use, and a readable text in the search', () => {
  const { w, project } = sample();
  assert.throws(() => w.create('enum', 'My colour', project.id), NameProblem);
  const file = w.create('enum', 'Colour', project.id, newFileText('enum', 'Colour'));
  assert.deepEqual(readEnumFile(file.text!)?.elements, [{ name: 'None', label: '', value: 0 }]);
  assert.deepEqual(w.search('none = 0').map((hit) => [hit.item.name, hit.line, hit.excerpt]), [['Colour', 2, 'None = 0']]);
  // A label can contain the words that a class starts with.
  w.setText(file.id, file.text!.replace('"label":""', '"label":"class Colour"'));
  assert.match(w.rename(file.id, 'Color').text!, /class Colour/);
});
