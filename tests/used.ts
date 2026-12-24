// Notes which functions and methods of the system run. compatibility.ts loads this file before the tests.

import { appendFileSync } from 'node:fs';
import { BUILTINS } from '../src/engine/builtins.ts';
import { Ask } from '../src/engine/runtime.ts';
import { TestFailure } from '../src/engine/library/tests.ts';

export const nameOf = ({ cls, name }: { cls?: string; name: string }): string => (cls ? `${cls}.${name}` : name);

/** Gives a set that grows while programs run. */
export function trackUse(): Set<string> {
  const used = new Set<string>();
  for (const b of BUILTINS) {
    const original = b.run;
    b.run = (args, context) => {
      try {
        const value = original(args, context);
        used.add(nameOf(b));
        return value;
      } catch (e) {
        // A window and a failed test also leave the function this way. All other errors show nothing about the result.
        if (e instanceof Ask || e instanceof TestFailure) used.add(nameOf(b));
        throw e;
      }
    };
  }
  return used;
}

const file = process.env.XPP_USED;
if (file) {
  const used = trackUse();
  process.on('exit', () => used.size && appendFileSync(file, `${[...used].join('\n')}\n`));
}
