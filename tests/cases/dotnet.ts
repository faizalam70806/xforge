// Pieces of code that mean the same in X++ and C#. What .NET gives for them is in ../dotnet/expected.txt.

import { cases, expected, runHere } from '../dotnet/cases.ts';
import { FRAMEWORK, STOPS } from '../dotnet/differences.ts';
import type { Kind } from './case.ts';

const kind: Kind = {
  title: '.NET 8, for the classes of .NET that X++ can use',
  goal: 1000,
  cases: () => {
    const there = expected();
    return cases().map((line, i) => ({
      id: String(i + 1),
      source: '.NET SDK 8: node tests/dotnet/cases.ts --write',
      code: line,
      check: () => {
        const { result } = runHere(line);
        if (result === there[i]) return { is: 'right' };
        if (result.startsWith('stops: Not supported yet') && STOPS.test(line)) return { is: 'left', why: result.slice(7) };
        const known = FRAMEWORK.find(([, lines]) => lines.test(line));
        return known ? { is: 'left', why: `The .NET Framework of F&O is different: ${known[0]}` } : { is: 'wrong', here: result, there: there[i] };
      },
    }));
  },
};
export default kind;
