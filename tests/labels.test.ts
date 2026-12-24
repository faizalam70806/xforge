import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { suggest } from '../src/engine/complete.ts';
import { Scene } from '../src/engine/insight.ts';
import { readLabels, writeLabels } from '../src/engine/labels.ts';
import { writeTableFile } from '../src/engine/tables.ts';
import { loadCases } from './conformance/cases.ts';
import { run } from './helpers.ts';

const SHOP = 'Toy=Time transactions\n ;What the shop sells\nBig=Very big: %1\n';

test('labels give what the real compiler gave for its own labels', () => {
  // The texts of Microsoft are not here, so the cases run with a label of the project that has the same text.
  let ran = 0;
  for (const { name, source, expected } of loadCases()) {
    if (!/^p(G37|H5[3-8]|H60)_/.test(name)) continue;
    const text = source.replaceAll('@SYS1', '@Shop:Toy').replaceAll('@NOSUCH99999', '@Shop:Nothing').replaceAll('@ApplicationPlatform:SysClassRunner_Completed', '@Shop:SysClassRunner_Completed');
    const wanted = expected!.replaceAll('@SYS1', '@Shop:Toy').replaceAll('@NOSUCH99999', '@Shop:Nothing').replaceAll('@ApplicationPlatform:SysClassRunner_Completed', '@Shop:SysClassRunner_Completed');
    const { errors, log } = run(`str f()\n{\n${text}\n}\ninfo(f());`, { 'Shop.label': SHOP });
    assert.deepEqual(errors, [], name);
    assert.equal(log[0].trimEnd(), wanted, name);
    ran++;
  }
  assert.equal(ran, 8);
});

test('enums and tables take their labels from a label file', () => {
  const { errors, log } = run('Size s = Size::Big; info(strFmt("%1 %2", s, enum2Str(s))); info(tablePName(Toy)); info(fieldPName(Toy, Size)); info(strFmt("@Shop:Big", 7));', {
    'Shop.label': SHOP,
    'Size.enum': '{"extensible":false,"elements":[\n{"name":"None","label":"","value":0},\n{"name":"Big","label":"@shop:TOY","value":1}\n]}\n',
    'Toy.table': writeTableFile('public class Toy extends common\n{\n}\n', { label: '@Shop:Toy', type: 'Regular', company: true, created: false, modified: false, fields: [{ name: 'Size', type: 'Size', label: '@Shop:Nothing', mandatory: false }], indexes: [] }),
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(log, ['Time transactions Time transactions', 'Time transactions', '@Shop:Nothing', 'Very big: 7']);
});

test('a label of a file that is not in the project says so', () => {
  assert.match(run('info("@SYS1");').errors[0], /Not supported yet: the labels of F&O\. The project has no label file SYS/);
  assert.match(run('info("@Shp:Toy");', { 'Shop.label': SHOP }).errors[0], /no label file Shp/);
  assert.deepEqual(run('info("me@Shop:Toy"); info("@ home");').log, ['me@Shop:Toy', '@ home']);
});

test('a label file keeps comments and equal signs, and finds mistakes', () => {
  const rows = readLabels('\ufeff;first\r\nA=1 = 2\r\n ;one\r\n ; two\r\n\r\nB=\r\n');
  assert.deepEqual(rows, [{ key: 'A', text: '1 = 2', comment: 'first one two' }, { key: 'B', text: '', comment: '' }]);
  assert.deepEqual(readLabels(writeLabels(rows)), rows);
  assert.equal(writeLabels([{ key: 'A', text: 'one\n two', comment: ' ' }]), 'A=one two\n');
  const { diagnostics } = compile([{ id: 's', name: 'Shop', kind: 'label', text: 'Toy=x\ntoy=y\n;no\nmy toy=z\n=w\n' }]);
  assert.deepEqual(diagnostics.map((d) => `${d.line} ${d.message}`), ['2 The label toy is there twice.', '4 my toy cannot be the id of a label. Use letters, digits and _.', '5 This label has no id.']);
});

test('the editor suggests labels and explains them', () => {
  const files = [{ id: 's', name: 'Shop', kind: 'label' as const, text: SHOP }, { id: 'a', name: 'a', text: 'info("@Shop:Toy");' }];
  const compilation = compile(files);
  const labels = (text: string): string[] => suggest(compilation, 'a', text, text.length).map((s) => `${s.label} ${s.detail}`);
  assert.deepEqual([labels('info("@'), labels("info('@shop:B"), labels('info("@Nope:')], [['Shop label file'], ['Toy Time transactions', 'Big Very big: %1'], []]);
  assert.deepEqual([labels('info("st'), labels('info("')], [[], []]);
  const hint = new Scene(compilation, 'a', files[1].text).hint(8)!;
  assert.deepEqual([hint.title, hint.help, hint.place], ['@Shop:Toy', 'The label "Time transactions". What the shop sells', { file: 's', start: 0, end: 3 }]);
});
