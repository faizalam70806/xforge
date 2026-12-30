// SysTestCase: the assertions of a test class.

import { formatValue, isClr, RunError, sameElement, unsupported, aKind, kindOf, compareText, type Context, type Value } from '../runtime.ts';
import { ANYTYPE, BOOLEAN, STR } from '../types.ts';
import { decCompare, type Dec } from '../decimal.ts';
import type { Builtin, BuiltinParameter } from './builtin.ts';
import { classType, VOID } from './objects.ts';

/** A test that failed. It ends the test method. */
export class TestFailure extends RunError {}

const MESSAGE: BuiltinParameter = { name: '_message', type: STR, optional: true };

function assertion(name: string, list: BuiltinParameter[], help: string, check: (args: Value[], context: Context) => string | undefined): Builtin {
  return {
    name, cls: 'SysTestCase', instance: true, params: [...list, MESSAGE], returns: VOID, help, elements: true,
    run: ([, ...args], context) => {
      const problem = check(args, context);
      const message = args[list.length] as string | undefined;
      if (problem !== undefined) context.state.expects = undefined;
      if (problem !== undefined) throw new TestFailure(message ? `${message} (${problem})` : problem);
      return null;
    },
  };
}

/** Are two values equal? What a source does not answer stops the test. */
function equal(a: Value, b: Value, { program }: Context): boolean {
  const [x, y] = [kindOf(a), kindOf(b)];
  const whole = (k: string): boolean => k === 'int' || k === 'int64';
  if (whole(x) && whole(y)) return BigInt(a as number) === BigInt(b as number);
  if (x !== y) return unsupported(`assertEquals with ${aKind(a)} and ${aKind(b)}`);
  if (isClr(a)) return unsupported('assertEquals with two objects of .NET');
  if (x === 'str') return a !== b && compareText(a as string, b as string) === 0 ? unsupported('assertEquals with texts that differ only in case') : a === b;
  if (x === 'real') return decCompare(a as Dec, b as Dec) === 0;
  return sameElement(a, b, program);
}

function show(v: Value, { program }: Context): string {
  const kind = kindOf(v);
  if (kind === 'object' || kind === 'container') return aKind(v);
  if (kind === 'null') return 'null';
  const text = formatValue(v, program);
  return kind === 'str' ? `"${text}"` : text === '' ? `an empty ${kind}` : text;
}

const EXPECTED: BuiltinParameter = { name: '_expected', type: ANYTYPE };
const ACTUAL: BuiltinParameter = { name: '_actual', type: ANYTYPE };
const CONDITION: BuiltinParameter = { name: '_condition', type: BOOLEAN };
const OBJECT: BuiltinParameter = { name: '_object', type: classType('Object') };

export const TESTS: Builtin[] = [
  assertion('assertEquals', [EXPECTED, ACTUAL], 'The test fails when the two values are different.', ([a, b], c) =>
    equal(a, b, c) ? undefined : `expected ${show(a, c)}, but got ${show(b, c)}`),
  assertion('assertNotEqual', [EXPECTED, ACTUAL], 'The test fails when the two values are the same.', ([a, b], c) =>
    equal(a, b, c) ? `both values are ${show(a, c)}` : undefined),
  assertion('assertTrue', [CONDITION], 'The test fails when the condition is false.', ([ok]) => (ok ? undefined : 'expected true, but got false')),
  assertion('assertFalse', [CONDITION], 'The test fails when the condition is true.', ([ok]) => (ok ? 'expected false, but got true' : undefined)),
  assertion('assertNull', [OBJECT], 'The test fails when there is an object.', ([o]) => (o === null ? undefined : 'expected null, but got an object')),
  assertion('assertNotNull', [OBJECT], 'The test fails when there is no object.', ([o]) => (o === null ? 'expected an object, but got null' : undefined)),
  { name: 'fail', cls: 'SysTestCase', instance: true, params: [MESSAGE], returns: VOID, help: 'The test fails.', run: ([, text = 'fail was called'], { state }) => {
    state.expects = undefined;
    throw new TestFailure(text as string); } },
  {
    // Public tests call it in front of what must throw, with the text of the error or without it.
    name: 'parmExceptionExpected', cls: 'SysTestCase', instance: true, params: [{ name: '_expected', type: BOOLEAN }, MESSAGE], returns: VOID,
    help: 'The test passes only when an exception ends it, and when its error has this message.',
    run: ([, expected, message = ''], { state }) => ((state.expects = expected ? { message: message as string } : undefined), null),
  },
  { name: 'setUp', cls: 'SysTestCase', instance: true, params: [], returns: VOID, help: 'Runs before each test method.', run: () => null },
  { name: 'tearDown', cls: 'SysTestCase', instance: true, params: [], returns: VOID, help: 'Runs after each test method.', run: () => null },
];
