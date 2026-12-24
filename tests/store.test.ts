import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeEnumFile } from '../src/engine/enums.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import { newFileText } from '../src/samples.ts';
import { addProject, projectEntries, readRows, writeRows } from '../src/store/archive.ts';
import { compareLines, foldLines, type Line } from '../src/store/compare.ts';
import { ProjectRows } from '../src/store/rows.ts';
import { MAX_VERSIONS, Versions, type Version } from '../src/store/versions.ts';
import { Workspace } from '../src/store/workspace.ts';
import { crc32, readZip, writeZip, ZipProblem, type Entry } from '../src/store/zip.ts';

const entry = (path: string, text: string): Entry => ({ path, bytes: new TextEncoder().encode(text) });
const text = (e: Entry): string => new TextDecoder().decode(e.bytes);

function project(): { w: Workspace; id: string } {
  const w = new Workspace();
  const { id } = w.create('project', 'Bücher & Co', null);
  const folder = w.create('folder', 'Rules', id);
  w.create('class', 'Price', folder.id, 'class Price\n{\n}\n');
  w.create('enum', 'Colour', id, writeEnumFile({ extensible: true, elements: [{ name: 'Red', label: 'Rot', value: 3 }] }));
  w.create('table', 'Books', id, newFileText('table', 'Books'));
  return { w, id };
}
const shape = (w: Workspace, id: string): string[] => w.tree(id).slice(1).map((i) => `${i.kind} ${w.path(i.id).slice(1).join('/')} ${i.text ?? ''}`);

test('a .zip gives back what was packed', async () => {
  const entries = [entry('a/Ünï.xpp', 'info("a");'), entry('b.txt', 'x'.repeat(100_000)), entry('empty', '')];
  const packed = await writeZip(entries);
  assert.ok(packed.length < 1000);
  assert.deepEqual((await readZip(packed)).map((e) => [e.path, text(e)]), entries.map((e) => [e.path, text(e)]));
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('other programs read the .zip, and theirs can be read here', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'xpp-zip-'));
  try {
    const path = join(folder, 'a.zip');
    writeFileSync(path, await writeZip([entry('One/Two.xpp', 'info("a");'.repeat(50))]));
    const python = (code: string): string => execFileSync('python3', ['-I', '-c', code, path], { encoding: 'utf8' });
    assert.equal(python('import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(z.testzip(), z.namelist(), len(z.read("One/Two.xpp")))').trim(), "None ['One/Two.xpp'] 500");
    python('import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED)\nz.writestr("P/","")\nz.writestr("P/A.xpp","info(1);"*20)\nz.comment=b"hello"\nz.close()');
    assert.deepEqual((await readZip(new Uint8Array(readFileSync(path)))).map((e) => [e.path, text(e).length]), [['P/A.xpp', 160]]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a file that is no .zip, or a damaged one, gives a message', async () => {
  await assert.rejects(readZip(new TextEncoder().encode('hello')), ZipProblem);
  await assert.rejects(readZip(new TextEncoder().encode('x'.repeat(500))), /not a \.zip/);
  const packed = await writeZip([entry('a.xpp', 'info("a");'.repeat(50))]);
  const broken = packed.slice();
  broken[40] ^= 0xff;
  await assert.rejects(readZip(broken), /damaged/);
  await assert.rejects(readZip(packed.slice(20)), ZipProblem);
});

test('a project comes back from its .zip with files, folders and rows', async () => {
  const { w, id } = project();
  const rows = practiceData();
  const entries = await readZip(await writeZip(projectEntries(w, id, rows)));
  assert.deepEqual(entries.map((e) => e.path).sort(), ['Bücher & Co/Books.table.xpp', 'Bücher & Co/Colour.enum.json', 'Bücher & Co/Rules/Price.xpp', 'Bücher & Co/table-rows.json']);
  const other = new Workspace();
  const back = addProject(other, entries, 'download.zip');
  assert.equal(back.project.name, 'Bücher & Co');
  assert.deepEqual(back.skipped, []);
  assert.deepEqual(back.rows, rows);
  assert.deepEqual(shape(other, back.project.id), shape(w, id));
  // The same project again gets another name.
  assert.equal(addProject(other, entries, 'download.zip').project.name, 'Bücher & Co2');
});

test('an upload keeps what it can use and names the rest', () => {
  const w = new Workspace();
  const back = addProject(w, [entry('A.xpp', 'info("a");\r\n'), entry('photo.png', ''), entry('__MACOSX/A.xpp', ''), entry('My colour.enum.json', '{}')], 'my work.zip');
  assert.equal(back.project.name, 'my work');
  assert.deepEqual(back.skipped, ['photo.png', 'My colour.enum.json']);
  assert.deepEqual(shape(w, back.project.id), ['class A info("a");\n']);
  assert.throws(() => addProject(w, [entry('photo.png', '')], 'x.zip'), /no X\+\+ files/);
  assert.equal(w.projects.length, 1);
});

test('rows that somebody changed by hand are refused', () => {
  const data = practiceData();
  assert.deepEqual(readRows(writeRows(data)), data);
  for (const [from, to] of [['"dat"', '7'], ['[{"$":"5637144', '[{"$":"9937144'], ['"m":', '"n":'], ['"tables"', '"table"']]) {
    const changed = writeRows(data).replace(from, to);
    assert.notEqual(changed, writeRows(data));
    assert.equal(readRows(changed), undefined, from);
  }
  assert.equal(readRows('[]'), undefined);
});

test('the comparison finds the lines that differ', () => {
  const words = (lines: Line[]): string => lines.map((l) => ({ same: ' ', old: '-', new: '+' })[l.kind] + l.text).join(' ');
  assert.equal(words(compareLines(['a', 'b', 'c'], ['a', 'x', 'c'])), ' a -b +x  c');
  assert.equal(words(compareLines([], ['a'])), '+a');
  assert.equal(words(compareLines(['a', 'b', 'c', 'd'], ['b', 'c', 'e', 'd', 'f'])), '-a  b  c +e  d +f');
  assert.deepEqual(compareLines(['a', 'b'], ['b']).at(-1), { kind: 'same', text: 'b', old: 2, new: 1 });
  const long = Array.from({ length: 50 }, (_, i) => `line ${i}`);
  const folded = foldLines(compareLines(long, long.with(25, 'other')));
  assert.deepEqual(folded.map((l) => (typeof l === 'number' ? l : l.kind)), [22, 'same', 'same', 'same', 'old', 'new', 'same', 'same', 'same', 21]);
  // Every line of both texts is there, whatever they look like.
  let seed = 7;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const [a, b] = [0, 0].map(() => Array.from({ length: random(12) }, () => 'abc'[random(3)]));
    const lines = compareLines(a, b);
    assert.deepEqual(lines.filter((l) => l.kind !== 'new').map((l) => l.text), a);
    assert.deepEqual(lines.filter((l) => l.kind !== 'old').map((l) => l.text), b);
  }
});

const version = (at: number, code: string, file = 'f'): Version => ({ file, at, kind: 'class', name: 'A', text: code, started: 'A', output: [], more: 0 });

test('versions: the last 20, the newest first, one for each text', async () => {
  const saved: string[] = [];
  const versions = new Versions({
    loadVersions: async () => [version(1, 'one')],
    saveVersions: async (_, put, remove) => void saved.push(`+${put.map((v) => v.at)} -${remove.map((v) => v.at)}`),
  });
  await versions.keep(version(5, 'one'));
  await versions.keep(version(5, 'two'));
  assert.deepEqual((await versions.of('f')).map((v) => [v.at, v.text]), [[6, 'two'], [5, 'one']]);
  assert.deepEqual(saved, ['+5 -1', '+6 -']);
  for (let i = 0; i < 30; i++) await versions.keep(version(10 + i, `text ${i}`));
  const list = await versions.of('f');
  assert.equal(list.length, MAX_VERSIONS);
  assert.deepEqual([list[0].text, list.at(-1)!.text], ['text 29', 'text 10']);
  assert.deepEqual(await new Versions().of('g'), []);
});

test('rows of a project: changes stay, reset brings the practice rows back and can be undone', async () => {
  const store = new Map<string, unknown>();
  const rows = new ProjectRows({ loadData: async (p) => store.get(p) as never, saveData: async (p, d) => void (d ? store.set(p, d) : store.delete(p)) });
  assert.equal(await rows.isChanged('p'), false);
  const { custgroup, custtable } = (await rows.of('p')).tables;
  await rows.merge('p', { nextRecId: 99_999_999_999n, tables: { custgroup: { ...custgroup, rows: [] } } });
  assert.equal((await rows.of('p')).tables.custgroup.rows.length, 0);
  assert.equal((await rows.of('p')).tables.custtable.rows.length, custtable.rows.length);
  const before = await rows.reset('p');
  assert.equal(store.size, 0);
  assert.ok((await rows.of('p')).tables.custgroup.rows.length > 0);
  await rows.set('p', before);
  assert.equal((await rows.of('p')).tables.custgroup.rows.length, 0);
  // Without isKept nothing reaches the database.
  await rows.merge('examples', { nextRecId: 1n, tables: {} }, false);
  assert.deepEqual([...store.keys()], ['p']);
});
