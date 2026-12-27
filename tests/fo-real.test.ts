// Tables of a real F&O project: their indexes have to mean here what they mean there.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { readDesign, splitTableFile, type IndexDesign } from '../src/engine/tables.ts';
import { readModel, writeModel, type FoFile } from '../src/store/fo-files.ts';
import { fetchXppTools, realFiles } from './xpptools.ts';

const skip = fetchXppTools() ?? false;
const indexesOf = (files: FoFile[]): (IndexDesign & { table: string })[] => files.filter((f) => f.kind === 'table').flatMap((f) => readDesign(splitTableFile(f.text).design)!.indexes.map((x) => ({ table: f.name, ...x })));

test('an index of a real table is unique, unless the file allows duplicates', { skip }, () => {
  const tables = realFiles('AxTable').map(({ path, bytes }) => ({ path, bytes: new Uint8Array(bytes) }));
  const files = readModel(tables).files;
  const indexes = indexesOf(files);
  // Counted in the text of the files, without the reader of this project.
  const blocks = tables.flatMap((t) => new TextDecoder().decode(t.bytes).match(/<AxTableIndex>[\s\S]*?<\/AxTableIndex>/g) ?? []);
  assert.deepEqual([tables.length, blocks.length, indexes.length], [89, 112, 112]);
  assert.deepEqual(indexes.map((x) => x.unique), blocks.map((b) => !/<AllowDuplicates>Yes</.test(b)));
  assert.deepEqual([indexes.filter((x) => x.unique).length, indexes.filter((x) => !x.unique).length], [59, 53]);

  const { entries } = writeModel('Mine', files);
  assert.deepEqual(indexesOf(readModel(entries.map((e) => ({ path: e.path, bytes: new TextEncoder().encode(e.text) }))).files), indexes);
});

test('two rows with the same key', () => {
  const table = (more: string): FoFile => readModel([{ path: 'M/AxTable/Toy.xml', bytes: new TextEncoder().encode(`<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Name>Toy</Name><SourceCode><Declaration><![CDATA[\npublic class Toy extends common\n{\n}\n]]></Declaration><Methods/></SourceCode>
    <Fields><AxTableField xmlns="" i:type="AxTableFieldInt"><Name>Id</Name></AxTableField></Fields><Indexes><AxTableIndex><Name>IdIdx</Name>${more}<Fields><AxTableIndexField><DataField>Id</DataField></AxTableIndexField></Fields></AxTableIndex></Indexes></AxTable>`) }]).files[0];
  for (const [more, unique] of [['', true], ['<AllowDuplicates>No</AllowDuplicates>', true], ['<AllowDuplicates>Yes</AllowDuplicates>', false]] as const) {
    const file = table(more);
    assert.equal(indexesOf([file])[0].unique, unique, more);
    assert.deepEqual(compile([{ id: 't', name: 'Toy', kind: 'table', text: file.text }]).diagnostics, []);
    // F&O writes only what is not the standard.
    assert.equal(writeModel('Mine', [file]).entries[0].text.includes('AllowDuplicates'), !unique);
  }
});
