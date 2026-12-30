// Results that Microsoft has written down: on the pages of the X++ reference, and in the handbook of Dynamics AX 2012, whose
// examples show what the Infolog said. Only small expressions and programs in own words are here, each with its page.
// The real compiler and the reference stand above the handbook, because it is about an older compiler.

import { readFileSync } from 'node:fs';
import { compare, LEARN, sameLines, messagesOf, type Case, type Kind, type Verdict } from './case.ts';
import { tablesOf, withoutTables } from './known.ts';

const HANDBOOK = 'https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/';
const CLASSES = 'https://learn.microsoft.com/en-us/dotnet/api/microsoft.dynamics.ax.xpp.';
const addressOf = (page: string): string => (page.startsWith('ax2012/') ? HANDBOOK + page.slice(7) : page.startsWith('class/') ? CLASSES + page.slice(6) : LEARN + page);

/** The page writes 1235 where strFmt shows 1,235.00. */
const numberOf = (text: string): number => (/^-?[\d,]+(\.\d+)?$/.test(text) ? Number(text.replaceAll(',', '')) : NaN);
const isSame = (here: string, there: string): boolean => here === there || numberOf(here) === numberOf(there);

function valueIs(expression: string, there: string): Verdict {
  const got = messagesOf(`info(strFmt("%1", ${expression}));`);
  if ('is' in got) return got;
  return got.log.length === 1 && isSame(got.log[0], there) ? { is: 'right' } : sameLines(got.log.map((l) => `"${l}"`), [`"${there}"`]);
}

const kind: Kind = {
  title: 'results that Microsoft has written on its pages',
  goal: 0,
  cases: () => {
    const text = readFileSync(new URL('./documented.txt', import.meta.url), 'utf8');
    return text.split(/^## /m).slice(1).flatMap((part) => {
      const [first, ...programs] = part.split(/^### /m);
      const [page, ...lines] = first.split('\n');
      const source = addressOf(page.trim());
      const name = page.trim().replace(/^xpp-|^ax2012\/|^class\//, '');
      const values = lines.filter((l) => l.includes(' => ')).map((l, i): Case => {
        const at = l.lastIndexOf(' => ');
        // "ab " with the signs around it shows the blank at the end.
        const there = l.slice(at + 4).replace(/^"(.*)"$/, '$1');
        return { id: `${name}-${i + 1}`, source, code: l.slice(0, at), check: () => valueIs(l.slice(0, at), there) };
      });
      return [...values, ...programs.map((p): Case => {
        const [id, ...rest] = p.split('\n');
        const code = rest.filter((l) => !l.startsWith('=>')).join('\n').trim();
        const expected = rest.filter((l) => l.startsWith('=>')).map((l) => l.slice(3));
        if (!expected.length) throw new Error(`${id} has no result`);
        return { id: id.trim(), source, code, check: () => compare(withoutTables(code), expected, { others: tablesOf(code) }) };
      })];
    });
  },
};
export default kind;
