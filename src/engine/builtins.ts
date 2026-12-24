// The global functions of X++. The list drives the checker, the VM and the suggestions of the editor.

import { checkLength, formatValue, type Host, type Value } from './runtime.ts';
import { INT, INT64, STR, type Type } from './types.ts';

export interface BuiltinParameter {
  name: string;
  /** Without a type, every value fits. */
  type?: Type;
}

export interface Builtin {
  name: string;
  params: BuiltinParameter[];
  /** True when more values can follow the parameters. */
  variadic?: boolean;
  returns: Type;
  help: string;
  run(args: Value[], host: Host): Value;
}

/** The Exception value that info, warning and error give back is an enum, which comes later. */
const EXCEPTION: Type = { k: 'unsupported', feature: 'the Exception value of info, warning and error' };

export const BUILTINS: Builtin[] = [
  {
    name: 'info',
    params: [{ name: '_txt', type: STR }],
    returns: EXCEPTION,
    help: 'Shows a message in the Infolog.',
    run: ([text], host) => (host.log('info', text as string), 0),
  },
  {
    name: 'warning',
    params: [{ name: '_txt', type: STR }],
    returns: EXCEPTION,
    help: 'Shows a warning in the Infolog.',
    run: ([text], host) => (host.log('warning', text as string), 0),
  },
  {
    name: 'error',
    params: [{ name: '_txt', type: STR }],
    returns: EXCEPTION,
    help: 'Shows an error in the Infolog. The program goes on.',
    run: ([text], host) => (host.log('error', text as string), 0),
  },
  {
    name: 'strFmt',
    params: [{ name: '_string', type: STR }],
    variadic: true,
    returns: STR,
    help: 'Puts values into a text: %1 is the first value, %2 the second. A real gets two decimal places.',
    run: ([format, ...values]) => {
      const text = (format as string).replace(/%(\d+)/g, (written, digits: string) => {
        const n = Number(digits);
        return n >= 1 && n <= values.length ? formatValue(values[n - 1]) : written;
      });
      checkLength(text.length);
      return text;
    },
  },
  {
    name: 'int2Str',
    params: [{ name: '_int', type: INT }],
    returns: STR,
    help: 'Turns an int into text.',
    run: ([value]) => String(value),
  },
  {
    name: 'int642Str',
    params: [{ name: '_value', type: INT64 }],
    returns: STR,
    help: 'Turns an int64 into text.',
    run: ([value]) => String(value),
  },
  {
    name: 'strLen',
    params: [{ name: '_text', type: STR }],
    returns: INT,
    help: 'Counts the characters of a text.',
    run: ([text]) => (text as string).length,
  },
  {
    name: 'strUpr',
    params: [{ name: '_text', type: STR }],
    returns: STR,
    help: 'Changes all letters to upper case.',
    run: ([text]) => (text as string).toUpperCase(),
  },
  {
    name: 'strLwr',
    params: [{ name: '_text', type: STR }],
    returns: STR,
    help: 'Changes all letters to lower case.',
    run: ([text]) => (text as string).toLowerCase(),
  },
];

const BY_NAME = new Map(BUILTINS.map((b, index) => [b.name.toLowerCase(), index]));

export function builtinIndex(name: string): number | undefined {
  return BY_NAME.get(name.toLowerCase());
}

export function builtinSignature(b: Builtin): string {
  const params = b.params.map((p) => `${p.type ? p.type.k : 'anytype'} ${p.name}`);
  if (b.variadic) params.push('...');
  const returns = b.returns.k === 'unsupported' ? 'Exception' : b.returns.k;
  return `${returns} ${b.name}(${params.join(', ')})`;
}
