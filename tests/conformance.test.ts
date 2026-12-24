import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCases, runCase } from './conformance/cases.ts';

// How many cases pass today. The number only goes up: raise it when a step adds features.
const PASSING = 96;

test('no case of the real compiler gives a wrong result', () => {
  const cases = loadCases();
  assert.equal(cases.length, 817);
  const outcomes = cases.map((c) => ({ name: c.name, ...runCase(c) }));
  assert.deepEqual(outcomes.filter((o) => o.status === 'wrong'), []);
  const passing = outcomes.filter((o) => o.status === 'pass').length;
  assert.ok(passing >= PASSING, `${passing} cases pass, but ${PASSING} did before`);
});
