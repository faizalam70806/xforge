// The complex programs in tests/programs: each prints what was worked out before the engine ran it.

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { dayNumber } from '../src/engine/dates.ts';
import { decToNumber, type Dec } from '../src/engine/decimal.ts';
import { withBusinessRows } from '../src/engine/practice/business-rows.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { Value } from '../src/engine/runtime.ts';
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

test('SQLite gets the same numbers as the month-end report', () => {
  const { fields, rows } = withBusinessRows(practiceData(), ['CustTrans']).tables.custtrans;
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (company, account, posted INT, due INT, closed INT, type INT, cents INT, settled INT)');
  const add = db.prepare('INSERT INTO t VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const row of rows) {
    const get = (name: string): Value => row[fields.indexOf(name)];
    const cents = (name: string): number => Math.round(decToNumber(get(name) as Dec) * 100);
    add.run(...['DataAreaId', 'AccountNum', 'TransDate', 'DueDate', 'Closed', 'TransType'].map((f) => get(f) as string | number), cents('AmountMST'), cents('SettleAmountMST'));
  }
  const show = (n: unknown): string => (Number(n) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',');
  const [report] = bigPrograms().find((p) => p.id.startsWith('20'))!.runs;
  for (const [day, line] of [[dayNumber(2026, 2, 28)!, report.expected[1]], [dayNumber(2026, 3, 31)!, report.expected[3]]] as const) {
    const sum = (where: string): string => `coalesce(sum(CASE WHEN ${where} THEN open END), 0)`;
    const ages = db.prepare(`SELECT ${sum('days <= 0')} a, ${sum('days BETWEEN 1 AND 30')} b, ${sum('days BETWEEN 31 AND 60')} c, ${sum('days BETWEEN 61 AND 90')} d, ${sum('days > 90')} e, sum(open) f
      FROM (SELECT cents - settled AS open, CASE WHEN cents < 0 THEN 0 ELSE ${day} - due END AS days FROM t WHERE company = 'dat' AND posted <= ${day} AND closed = 0)`).get()!;
    const [a, b, c, d, e, f] = Object.values(ages).map(show);
    assert.equal(line, `NotDue ${a}, To30 ${b}, To60 ${c}, To90 ${d}, Over90 ${e}, together ${f}`);
  }
  // 2 is LedgerTransType::Sales, as in the enum of the engine.
  const sales = db.prepare("SELECT account, sum(cents) AS amount, 100.0 * sum(cents) / (SELECT sum(cents) FROM t WHERE company = 'dat' AND type = 2) AS part FROM t WHERE company = 'dat' AND type = 2 GROUP BY account ORDER BY amount DESC").all();
  assert.deepEqual(report.expected.slice(5, 9).map((l) => l.replace(/^(\w+) .* ([\d,.]+ \()/, '$1 $2')), sales.map((s) => `${s.account} ${show(s.amount)} (${Number(s.part).toFixed(2)} %)`));
});
