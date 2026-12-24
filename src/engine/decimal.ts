// The X++ type real is a .NET decimal: a 96-bit whole number with 0 to 28 decimal places.
// Values are plain data ({ m, s } means m / 10^s), so they can be copied between workers.

export interface Dec {
  m: bigint;
  s: number;
}

const MAX_MANTISSA = (1n << 96n) - 1n;
const MAX_SCALE = 28;

const POWERS: bigint[] = [];
for (let i = 0, p = 1n; i <= 90; i++, p *= 10n) POWERS.push(p);

export const DEC_ZERO: Dec = { m: 0n, s: 0 };

export class DecimalOverflow extends Error {}

const abs = (x: bigint): bigint => (x < 0n ? -x : x);

/** a / b, rounded to the nearest whole number. A half goes to the even neighbour. */
function divideHalfEven(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const x = abs(a);
  const y = abs(b);
  let q = x / y;
  const twice = (x % y) * 2n;
  if (twice > y || (twice === y && (q & 1n) === 1n)) q += 1n;
  return negative ? -q : q;
}

/** Brings numerator / (denominator * 10^scale) into the range of a decimal. */
function fit(numerator: bigint, denominator: bigint, scale: number): Dec {
  let drop = Math.max(0, scale - MAX_SCALE);
  for (;;) {
    const m =
      denominator === 1n && drop === 0 ? numerator : divideHalfEven(numerator, denominator * POWERS[drop]);
    if (abs(m) <= MAX_MANTISSA) return { m, s: scale - drop };
    drop++;
    if (drop > scale) throw new DecimalOverflow();
  }
}

function stripZeros(d: Dec): Dec {
  let { m, s } = d;
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s--;
  }
  return { m, s };
}

export function decFromInt(value: number | bigint): Dec {
  return { m: BigInt(value), s: 0 };
}

/** Reads digits.digits with an optional exponent, the form of an X++ real literal. */
export function decParse(text: string): Dec {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || (!match[2] && !match[3])) throw new Error(`Not a number: ${text}`);
  const fraction = match[3] ?? '';
  let m = BigInt((match[2] || '0') + fraction);
  let s = fraction.length - Number(match[4] ?? 0);
  if (m === 0n) return { m: 0n, s: 0 };
  if (s < 0) {
    if (-s > MAX_SCALE) throw new DecimalOverflow();
    m *= POWERS[-s];
    s = 0;
  }
  if (s > 90) return { m: 0n, s: 0 };
  const value = fit(m, 1n, s);
  return match[1] === '-' ? decNeg(value) : value;
}

export function decNeg(a: Dec): Dec {
  return { m: -a.m, s: a.s };
}

export function decAdd(a: Dec, b: Dec): Dec {
  if (a.s === b.s) return fit(a.m + b.m, 1n, a.s);
  return a.s > b.s
    ? fit(a.m + b.m * POWERS[a.s - b.s], 1n, a.s)
    : fit(a.m * POWERS[b.s - a.s] + b.m, 1n, b.s);
}

export function decSub(a: Dec, b: Dec): Dec {
  return decAdd(a, decNeg(b));
}

export function decMul(a: Dec, b: Dec): Dec {
  return fit(a.m * b.m, 1n, a.s + b.s);
}

/** The caller checks for a zero divisor first. */
export function decDiv(a: Dec, b: Dec): Dec {
  return stripZeros(fit(a.m * POWERS[MAX_SCALE + b.s - a.s], b.m, MAX_SCALE));
}

export function decCompare(a: Dec, b: Dec): number {
  const x = a.s < b.s ? a.m * POWERS[b.s - a.s] : a.m;
  const y = b.s < a.s ? b.m * POWERS[a.s - b.s] : b.m;
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The whole part, without rounding. */
export function decTruncate(a: Dec): bigint {
  return a.m / POWERS[a.s];
}

/** A fixed number of decimal places. A half is rounded away from zero. */
export function decToFixed(a: Dec, places: number, thousands = ''): string {
  let digits = abs(a.m);
  if (a.s > places) {
    const unit = POWERS[a.s - places];
    digits = (digits * 2n + unit) / (unit * 2n);
  } else {
    digits *= POWERS[places - a.s];
  }
  const text = digits.toString().padStart(places + 1, '0');
  let whole = text.slice(0, text.length - places);
  if (thousands) whole = whole.replace(/\B(?=(\d{3})+$)/g, thousands);
  const sign = a.m < 0n && digits !== 0n ? '-' : '';
  return sign + whole + (places > 0 ? '.' + text.slice(text.length - places) : '');
}

/** All decimal places the value has: 2.5 stays 2.5. */
export function decToText(a: Dec): string {
  return decToFixed(a, a.s);
}

/** The value of a calculation with floating point numbers. .NET keeps 15 digits of a double. */
export function decFromNumber(value: number): Dec {
  if (!Number.isFinite(value) || Math.abs(value) >= 7.9e28) throw new DecimalOverflow();
  return stripZeros(decParse(value.toPrecision(15)));
}

export function decToNumber(a: Dec): number {
  return Number(decToText(a));
}

/** Rounds to a number of decimal places, also a negative one. A half goes away from zero. */
export function decRound(a: Dec, places: number): Dec {
  if (places >= a.s) return a;
  const drop = a.s - places;
  if (drop > 60) return DEC_ZERO;
  const unit = POWERS[drop];
  const size = (abs(a.m) * 2n + unit) / (unit * 2n);
  const m = a.m < 0n ? -size : size;
  return places >= 0 ? { m, s: places } : fit(m * POWERS[-places], 1n, 0);
}

export function decIsWhole(a: Dec): boolean {
  return a.m % POWERS[a.s] === 0n;
}
