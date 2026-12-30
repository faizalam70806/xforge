// The complex programs in tests/programs: each prints what was worked out before the engine ran it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { bigPrograms, runProgram } from './programs/read.ts';

for (const program of bigPrograms()) {
  test(`${program.id}: ${program.title}`, () => {
    assert.ok(program.lines >= 150, `${program.lines} lines`);
    for (const one of program.runs) {
      const { errors, failure, log } = runProgram(program, one, practiceData());
      assert.deepEqual([errors, failure, log], [[], undefined, one.expected], one.start);
    }
  });
}
