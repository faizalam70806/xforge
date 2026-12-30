// The same thing calculated a second time, by small and simple code that knows nothing of the engine.
// Expressions are in second-values.ts, whole programs and collections in second-programs.ts.

import { compare, Dice, generate, type Case, type Kind } from './case.ts';
import { containerValues, moments, morePrograms } from './second-more.ts';
import { programs } from './second-programs.ts';
import { date, dateNumber, decimal, fixed, lengthOf, number, PAGES, real, realTruth, text, textTruth, truth, Unclear, whole, written, type Day, type Exp } from './second-values.ts';

export interface Shape {
  /** The variables, as X++ declares them. */
  variables: string;
  names: string[];
  source: string;
  /** Some values for the variables: in X++ and in the second calculation. */
  row(dice: Dice): [xpp: string, value: unknown][];
  /** An expression, how X++ shows it, and how the second calculation shows it. */
  make(dice: Dice): [exp: Exp<never>, shows: (x: string) => string, text: (value: never) => string];
}

const ROWS = 5;
const yesNo = (x: string): string => `(${x} ? "yes" : "no")`;
const INT = (x: string): string => `int2Str(${x})`;
const words = ['Lorem Ipsum', 'X++ 365', 'a-b-c-d', '  two spaces  ', 'ABCDEFGHIJ', 'Banana', 'end', 'No. 1010', 'ZEBRA-axe', 'letter LETTER'];

const wholeNumbers = (type: 'int' | 'int64'): Shape => ({
  variables: `${type} a, b, c;`, names: ['a', 'b', 'c'], source: PAGES.whole,
  row: (dice) => ['a', 'b', 'c'].map(() => {
    const n = dice.chance(12) ? (type === 'int' ? 2147483647n : 9007199254740993n) - BigInt(dice.below(3)) : BigInt(dice.from(-40, 120));
    return [String(n), n];
  }),
  make: (dice) => (dice.chance(80)
    ? [whole(dice, ['a', 'b', 'c'], type === 'int' ? 32 : 64) as Exp<unknown> as Exp<never>, type === 'int' ? INT : (x) => `int642Str(${x})`, String]
    : [truth(dice, ['a', 'b', 'c'], type === 'int' ? 32 : 64, 2) as Exp<never>, yesNo, (v: never) => (v ? 'yes' : 'no')]),
});
const reals: Shape = {
  variables: 'real a, b, c; int k;', names: ['a', 'b', 'c', 'k'], source: PAGES.real,
  row: (dice) => [...['a', 'b', 'c'].map((): [string, unknown] => {
    const t = `${dice.chance(30) ? '-' : ''}${dice.below(200)}.${String(dice.below(1000)).padStart(3, '0')}`;
    return [t, decimal(t)];
  }), (([n]) => [String(n), BigInt(n)] as [string, unknown])([dice.from(-5, 20)])],
  make: (dice) => {
    const digits = dice.from(2, 6);
    return dice.chance(80)
      ? [real(dice, ['a', 'b', 'c'], ['k']) as Exp<never>, (x) => `num2Str(${x}, 0, ${digits}, 1, 0)`, ((v: never) => fixed(v, digits))]
      : [realTruth(dice, ['a', 'b', 'c'], ['k'], 2) as Exp<never>, yesNo, (v: never) => (v ? 'yes' : 'no')];
  },
};
const texts: Shape = {
  variables: 'str s, t; int n, k;', names: ['s', 't', 'n', 'k'], source: PAGES.text,
  row: (dice) => [...dice.some(words, 2).map((w): [string, unknown] => [`"${w}"`, w]), ...[0, 0].map((): [string, unknown] => (([n]) => [String(n), n] as [string, unknown])([dice.from(1, 6)]))],
  make: (dice) => {
    const [kind, names, numbers] = [dice.below(10), ['s', 't'], ['n', 'k']];
    // The brackets show blanks at both ends.
    return kind < 6 ? [text(dice, names, numbers) as Exp<never>, (x) => `"[" + (${x}) + "]"`, (v: never) => `[${v}]`]
      : kind < 8 ? [number(dice, names, numbers, 3) as Exp<never>, INT, String]
        : [textTruth(dice, names, numbers, 2) as Exp<never>, yesNo, (v: never) => (v ? 'yes' : 'no')];
  },
};
const dates: Shape = {
  variables: 'date a, b; int n, k;', names: ['a', 'b', 'n', 'k'], source: PAGES.date,
  row: (dice) => [...['a', 'b'].map((): [string, Day] => {
    const [y, m] = [dice.one([1999, 2000, 2023, 2024, 2025, 2028, 1996, 2100]), dice.from(1, 12)];
    const d = dice.chance(40) ? lengthOf(y, m) : dice.from(1, lengthOf(y, m));
    return [`${d}\\${m}\\${y}`, { y, m, d }];
  }), ...[0, 0].map((): [string, unknown] => (([n]) => [String(n), n] as [string, unknown])([dice.from(0, 45)]))],
  make: (dice) => (dice.chance(35)
    ? [dateNumber(dice, ['a', 'b'], ['n', 'k'], 3) as Exp<never>, INT, String]
    : (([e]) => [e, (x: string) => x, String])([written(dice, date(dice, ['a', 'b'], ['n', 'k'], 2)) as Exp<never>])),
};

function expression(shape: Shape, least: number) {
  return (dice: Dice): Omit<Case, 'id'> | undefined => {
    const [exp, shows, asText] = shape.make(dice);
    if (exp.n < least) return undefined;
    const rows: [string, unknown][][] = [];
    const expected: string[] = [];
    // Values for which the rules say nothing are left out.
    for (let i = 0; rows.length < ROWS; i++) {
      if (i > ROWS * 4) return undefined;
      const row = shape.row(dice);
      try {
        expected.push(asText(exp.v(Object.fromEntries(shape.names.map((name, j) => [name, row[j][1]])) as never) as never));
        rows.push(row);
      } catch (e) {
        if (!(e instanceof Unclear)) throw e;
      }
    }
    // An answer that is always the same shows little.
    if (new Set(expected).size < 2) return undefined;
    const code = `container rows = [\n${rows.map((r) => `    [${r.map(([x]) => x).join(', ')}]`).join(',\n')}];
${shape.variables}
for (int i = 1; i <= conLen(rows); i++)
{
    [${shape.names.join(', ')}] = conPeek(rows, i);
    info(${shows(exp.x)});
}`;
    return { source: shape.source, code, check: () => compare(code, expected) };
  };
}

const kind: Kind = {
  title: 'a second calculation: numbers, texts, dates, collections, programs',
  goal: 1000,
  cases: () => [
    ...generate('int', 70, expression(wholeNumbers('int'), 4)), ...generate('int64', 20, expression(wholeNumbers('int64'), 4)),
    ...generate('real', 70, expression(reals, 4)), ...generate('text', 90, expression(texts, 3)), ...generate('date', 60, expression(dates, 3)),
    ...generate('moment', 80, expression(moments, 3)), ...generate('container value', 60, expression(containerValues, 3)),
    ...programs(), ...morePrograms(),
  ],
};
export default kind;
