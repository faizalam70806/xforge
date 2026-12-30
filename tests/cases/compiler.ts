// What the real X++ compiler and kernel did with 817 pieces of code. See ../conformance/cases.ts.

import { loadCases, runCase } from '../conformance/cases.ts';
import type { Kind } from './case.ts';

const kind: Kind = {
  title: 'the real X++ compiler (MXTXppInterpreter, 817 snippets)',
  goal: 743,
  cases: () => loadCases().map((c) => ({
    id: c.name,
    source: 'https://github.com/milnet92/MXTXppInterpreter: a value from a real environment',
    code: c.source,
    check: () => {
      const { status, detail } = runCase(c);
      if (status === 'pass') return { is: 'right' };
      return status === 'wrong' ? { is: 'wrong', here: detail, there: c.expected ?? c.note ?? '' } : { is: 'left', why: detail };
    },
  })),
};
export default kind;
