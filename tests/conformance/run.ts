// npm run conformance            counts, and every case with a wrong result
// npm run conformance -- open    also why the other cases are still open, most frequent first

import { loadCases, runCase } from './cases.ts';

const groups = { 'without D365': loadCases().filter((c) => !c.d365), 'with D365 types': loadCases().filter((c) => c.d365) };
const reasons = new Map<string, number>();
let wrong = 0;

for (const [title, cases] of Object.entries(groups)) {
  const count = { pass: 0, open: 0, skip: 0, wrong: 0 };
  for (const c of cases) {
    const { status, detail } = runCase(c);
    count[status]++;
    if (status === 'wrong') {
      wrong++;
      console.log(`WRONG ${c.name}: ${detail}\n${c.source.replace(/^/gm, '    ')}`);
    }
    if (status === 'open' && !c.d365) reasons.set(detail, (reasons.get(detail) ?? 0) + 1);
  }
  console.log(`${title}: ${cases.length} cases, ${count.pass} pass, ${count.open} open, ${count.skip} skipped, ${count.wrong} wrong`);
}
if (process.argv.includes('open')) {
  for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${String(n).padStart(4)}  ${reason}`);
}
process.exitCode = wrong ? 1 : 0;
