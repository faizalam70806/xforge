import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases, expected, runHere } from './dotnet/cases.ts';
import { FRAMEWORK, STOPS } from './dotnet/differences.ts';

test('the .NET types give what .NET gives', () => {
  const there = expected();
  const lines = cases();
  assert.equal(lines.length, there.length);
  lines.forEach((line, i) => {
    const { result } = runHere(line);
    if (result === there[i]) return;
    if (result.startsWith('stops: Not supported yet')) assert.match(line, STOPS);
    else assert.ok(FRAMEWORK.some(([, known]) => known.test(line)), `${line}\n  .NET ${there[i]}\n  here ${result}`);
  });
});
