import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decAdd, decCompare, decDiv, DecimalOverflow, decMul, decParse, decToFixed, decTruncate, type Dec } from '../src/engine/decimal.ts';

const show = (d: Dec): string => decToFixed(d, d.s);
const MAX = '79228162514264337593543950335.0';

test('decimal arithmetic is exact where a double is not', () => {
  assert.equal(show(decAdd(decParse('0.1'), decParse('0.2'))), '0.3');
  assert.equal(show(decMul(decParse('1.10'), decParse('3.0'))), '3.300');
});

test('division keeps 28 decimal places, like a .NET decimal', () => {
  assert.equal(show(decDiv(decParse('1.0'), decParse('3.0'))), '0.3333333333333333333333333333');
  assert.equal(show(decDiv(decParse('2.0'), decParse('3.0'))), '0.6666666666666666666666666667');
  assert.equal(show(decDiv(decParse('20.0'), decParse('3.0'))), '6.6666666666666666666666666667');
  assert.equal(show(decDiv(decParse('7.0'), decParse('2.0'))), '3.5');
});

test('a result beyond 96 bits is an overflow', () => {
  assert.equal(decToFixed(decParse(MAX), 0), '79228162514264337593543950335');
  assert.throws(() => decAdd(decParse(MAX), decParse('1.0')), DecimalOverflow);
  assert.throws(() => decMul(decParse(MAX), decParse('2.0')), DecimalOverflow);
});

test('comparing ignores trailing zeros, truncating ignores the sign', () => {
  assert.equal(decCompare(decParse('2.50'), decParse('2.5')), 0);
  assert.equal(decCompare(decParse('-1.0'), decParse('0.5')), -1);
  assert.equal(decTruncate(decParse('-2.9')), -2n);
});

test('fixed decimal places and commas', () => {
  assert.equal(decToFixed(decParse('1234567.891'), 2, ','), '1,234,567.89');
  assert.equal(decToFixed(decParse('8.3456789'), 2), '8.35');
  assert.equal(decToFixed(decParse('-0.001'), 2), '0.00');
  assert.equal(decToFixed(decParse('0.05'), 2), '0.05');
  assert.equal(decToFixed(decParse('1.5e-2'), 3), '0.015');
});
