// Math and business functions.

import { anyBinary } from '../anytype.ts';
import {
  decAdd, decCompare, decDiv, decFromInt, decFromNumber, decIsWhole, decMul, decNeg, decRound, decSub, decToNumber, decTruncate, DEC_ZERO,
  type Dec,
} from '../decimal.ts';
import { RunError, unsupported, type Value } from '../runtime.ts';
import { INT, REAL } from '../types.ts';
import { params, type Builtin } from './builtin.ts';

const real = (v: Value): Dec => v as Dec;
const one = decFromInt(1);

/** The result of a calculation that .NET also does with floating point numbers. */
function result(name: string, value: number): Dec {
  return Number.isNaN(value) ? unsupported(`${name} with this value`) : decFromNumber(value);
}

function simple(name: string, help: string, run: (x: number) => number, limits?: [number, number]): Builtin {
  return {
    name,
    params: params(['arg', REAL]),
    returns: REAL,
    help,
    run: ([v]) => {
      const x = decToNumber(real(v));
      // The reference gives this message.
      if (limits && (x < limits[0] || x > limits[1])) throw new RunError('Argument for trigonometric function out of range.');
      return result(name, run(x));
    },
  };
}

function divide(name: string, a: Dec, b: Dec): Dec {
  return b.m === 0n ? unsupported(`${name} with these values: the calculation divides by zero`) : decDiv(a, b);
}

/** A business function that calculates with floating point numbers. */
function business(name: string, names: string[], help: string, run: (...x: number[]) => number): Builtin {
  return {
    name,
    params: params(...names.map((n): [string, typeof REAL] => [n, n === 'period' ? INT : REAL])),
    returns: REAL,
    help,
    run: (args) => {
      const value = run(...args.map((a) => (typeof a === 'number' ? a : decToNumber(real(a)))));
      return Number.isFinite(value) ? decFromNumber(value) : unsupported(`${name} with these values`);
    },
  };
}

export const NUMBERS: Builtin[] = [
  {
    name: 'abs',
    params: params(['arg', REAL]),
    returns: REAL,
    help: 'Gives a number without its sign.',
    run: ([v]) => (real(v).m < 0n ? decNeg(real(v)) : v),
  },
  {
    name: 'sign',
    params: params(['arg', REAL]),
    returns: REAL,
    help: 'Gives -1 for a negative number and 1 for a positive one.',
    run: ([v]) => (real(v).m === 0n ? unsupported('sign of 0') : real(v).m < 0n ? decNeg(one) : one),
  },
  {
    name: 'min',
    params: [{ name: 'object1' }, { name: 'object2' }],
    returns: REAL,
    help: 'Gives the smaller one of two values.',
    run: ([a, b], { program }) => (anyBinary('<=', a, b, program) ? a : b),
  },
  {
    name: 'max',
    params: [{ name: 'object1' }, { name: 'object2' }],
    returns: REAL,
    help: 'Gives the larger one of two values.',
    run: ([a, b], { program }) => (anyBinary('>=', a, b, program) ? a : b),
  },
  {
    name: 'round',
    params: params(['_arg', REAL], ['_decimals', REAL]),
    returns: REAL,
    help: 'Rounds a number to the nearest multiple of another one: round(1.26, 0.1) is 1.30.',
    run: ([v, step]) => {
      if (real(step).m === 0n) unsupported('round to a multiple of 0');
      return decMul(decRound(decDiv(real(v), real(step)), 0), real(step));
    },
  },
  {
    name: 'decRound',
    params: params(['figure', REAL], ['decimals', INT]),
    returns: REAL,
    help: 'Rounds a number to a number of decimal places.',
    run: ([v, places]) => decRound(real(v), places as number),
  },
  {
    name: 'trunc',
    params: params(['_decimal', REAL]),
    returns: REAL,
    help: 'Removes the decimal places of a number.',
    run: ([v]) => decFromInt(decTruncate(real(v))),
  },
  {
    name: 'frac',
    params: params(['decimal', REAL]),
    returns: REAL,
    help: 'Gives only the decimal places of a number.',
    run: ([v]) => decSub(real(v), decFromInt(decTruncate(real(v)))),
  },
  {
    name: 'power',
    params: params(['arg', REAL], ['exponent', REAL]),
    returns: REAL,
    help: 'Raises a number to a power.',
    run: ([v, exponent]) => {
      const [x, n] = [real(v), real(exponent)];
      // Whole powers are exact as long as they fit into a real.
      if (decIsWhole(n) && n.m >= 0n && decTruncate(n) <= 100n) {
        let product = one;
        for (let i = decTruncate(n); i > 0n; i--) product = decMul(product, x);
        return product;
      }
      return result('power', decToNumber(x) ** decToNumber(n));
    },
  },
  {
    name: 'sqrt',
    params: params(['arg', REAL]),
    returns: REAL,
    help: 'Gives the square root of a number.',
    run: ([v]) => result('sqrt', Math.sqrt(decToNumber(real(v)))),
  },
  simple('exp', 'Raises e to this power.', Math.exp),
  simple('exp10', 'Raises 10 to this power.', (x) => 10 ** x),
  {
    name: 'log10',
    params: params(['arg', REAL]),
    returns: REAL,
    help: 'Gives the logarithm to the base 10.',
    run: ([v]) => (real(v).m <= 0n ? unsupported('the logarithm of 0 or a negative number') : result('log10', Math.log10(decToNumber(real(v))))),
  },
  {
    name: 'logN',
    params: params(['arg', REAL]),
    returns: REAL,
    help: 'Gives the natural logarithm.',
    run: ([v]) => (real(v).m <= 0n ? unsupported('the logarithm of 0 or a negative number') : result('logN', Math.log(decToNumber(real(v))))),
  },
  simple('sin', 'Gives the sine of an angle in radians.', Math.sin),
  simple('cos', 'Gives the cosine of an angle in radians.', Math.cos),
  simple('tan', 'Gives the tangent of an angle in radians.', Math.tan, [-250, 250]),
  simple('asin', 'Gives the angle with this sine.', Math.asin, [-1, 1]),
  simple('acos', 'Gives the angle with this cosine.', Math.acos, [-1, 1]),
  simple('atan', 'Gives the angle with this tangent.', Math.atan),
  simple('sinh', 'Gives the hyperbolic sine.', Math.sinh, [-250, 250]),
  simple('cosh', 'Gives the hyperbolic cosine.', Math.cosh, [-250, 250]),
  simple('tanh', 'Gives the hyperbolic tangent.', Math.tanh),

  {
    name: 'pt',
    params: params(['amount', REAL], ['percentage', REAL]),
    returns: REAL,
    help: 'Adds a percentage to an amount: pt(2000, 0.10) is 2200.',
    run: ([amount, percentage]) => decAdd(decMul(real(amount), real(percentage)), real(amount)),
  },
  {
    name: 'dg',
    params: params(['sale', REAL], ['purchase', REAL]),
    returns: REAL,
    help: 'Calculates the contribution ratio from the sales price and the purchase price.',
    run: ([sale, purchase]) => divide('dg', decSub(real(sale), real(purchase)), real(sale)),
  },
  {
    name: 'idg',
    params: params(['purchase', REAL], ['contribution_ratio', REAL]),
    returns: REAL,
    help: 'Calculates the sales price from the purchase price and the contribution ratio.',
    run: ([purchase, ratio]) => divide('idg', real(purchase), decSub(one, real(ratio))),
  },
  {
    name: 'sln',
    params: params(['price', REAL], ['scrap', REAL], ['life', REAL]),
    returns: REAL,
    help: 'Calculates the same depreciation for every period.',
    run: ([price, scrap, life]) => divide('sln', decSub(real(price), real(scrap)), real(life)),
  },
  {
    name: 'syd',
    params: params(['_price', REAL], ['_scrap', REAL], ['_life', REAL], ['_period', INT]),
    returns: REAL,
    help: 'Calculates the depreciation of a period, which gets smaller with each period.',
    run: ([price, scrap, life, period]) => {
      const n = real(life);
      const left = decSub(decAdd(n, one), decFromInt(period as number));
      const share = decMul(decMul(decSub(real(price), real(scrap)), left), decFromInt(2));
      return divide('syd', share, decMul(n, decAdd(n, one)));
    },
  },
  {
    name: 'ddb',
    params: params(['price', REAL], ['scrap', REAL], ['life', REAL], ['period', INT]),
    returns: REAL,
    help: 'Calculates the accelerated depreciation of a period.',
    run: ([price, scrap, life, period]) => {
      const n = period as number;
      if (n < 1 || n > 10_000) return unsupported(`ddb for the period ${n}`);
      if (decCompare(decFromInt(n), real(life)) > 0) return DEC_ZERO;
      let book = real(price);
      for (let i = 1; ; i++) {
        let amount = divide('ddb', decMul(book, decFromInt(2)), real(life));
        if (decCompare(decSub(book, amount), real(scrap)) < 0) amount = decSub(book, real(scrap));
        if (i === n) return amount;
        book = decSub(book, amount);
      }
    },
  },
  business('fV', ['amount', 'interest', 'life'], 'Calculates the future value of regular payments.', (a, i, n) => (a * ((1 + i) ** n - 1)) / i),
  business('pV', ['amount', 'interest', 'life'], 'Calculates the present value of regular payments.', (a, i, n) => (a * (1 - (1 + i) ** -n)) / i),
  business('pmt', ['principal', 'interest', 'life'], 'Calculates the payment per period that repays a loan.', (p, i, n) => (p * i) / (1 - (1 + i) ** -n)),
  business('rate', ['_future_value', '_current_value', '_terms'], 'Calculates the interest that turns one value into another.', (f, c, n) => (f / c) ** (1 / n) - 1),
  business('cTerm', ['interest', 'future_value', 'current_value'], 'Calculates the periods until a value reaches another one.', (i, f, c) => Math.log(f / c) / Math.log(1 + i)),
  business('term', ['amount', 'interest', 'future_value'], 'Calculates the periods until regular payments reach a value.', (a, i, f) => Math.log(1 + (f * i) / a) / Math.log(1 + i)),
];
