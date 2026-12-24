import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fuzzy } from '../src/ui/fuzzy.ts';

const best = (query: string, names: string[]): string | undefined =>
  names.map((name) => ({ name, match: fuzzy(query, name) })).filter((m) => m.match).sort((a, b) => b.match!.score - a.match!.score)[0]?.name;

test('a file is found by a part of its name or by the first letters of its words', () => {
  const names = ['CustTable', 'CustGroup', 'VendTable', 'SalesTable', 'CarHasTests', 'Greeting', 'Report total'];
  assert.equal(best('cust', names), 'CustTable');
  assert.equal(best('table', names), 'CustTable');
  assert.equal(best('cg', names), 'CustGroup');
  assert.equal(best('st', names), 'SalesTable');
  assert.equal(best('cht', names), 'CarHasTests');
  assert.equal(best('rtot', names), 'Report total');
  assert.equal(best('xyz', names), undefined);
  assert.deepEqual(fuzzy('cht', 'CarHasTests')!.hits, [0, 3, 6]);
  assert.deepEqual(fuzzy('', 'a'), { score: 0, hits: [] });
});
