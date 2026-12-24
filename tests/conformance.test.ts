import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCases, runCase, SKIPPED, usesDotNet } from './conformance/cases.ts';

// How many cases pass today. The number only goes up: raise it when a step adds features.
const PASSING = 324;

const cases = loadCases();
const outcomes = cases.map((c) => ({ name: c.name, case: c, ...runCase(c) }));

test('no case of the real compiler gives a wrong result', () => {
  assert.equal(cases.length, 817);
  assert.deepEqual(outcomes.filter((o) => o.status === 'wrong'), []);
  const passing = outcomes.filter((o) => o.status === 'pass').length;
  assert.ok(passing >= PASSING, `${passing} cases pass, but ${PASSING} did before`);
});

test('every case that needs neither D365 nor .NET passes, or the skip list says why not', () => {
  const inScope = outcomes.filter((o) => !o.case.d365 && !usesDotNet(o.case));
  assert.equal(inScope.length, 229);
  assert.deepEqual(inScope.filter((o) => o.status === 'open').map((o) => `${o.name}: ${o.detail}`), []);
});

test('the skip list names real cases and gives a reason for each', () => {
  for (const [name, reason] of Object.entries(SKIPPED)) {
    assert.ok(cases.some((c) => c.name === name), name);
    assert.ok(reason.length > 40, name);
  }
});
