// All functions, methods, classes and objects of the system.

import { classId } from './ids.ts';
import type { Builtin } from './library/builtin.ts';
import { COLLECTIONS } from './library/collections.ts';
import { DATES } from './library/dates.ts';
import { DIALOGS } from './library/dialogs.ts';
import { FILES } from './library/files.ts';
import { FORMS } from './library/forms.ts';
import { JSON_TOOLS } from './library/json.ts';
import { LINKS } from './library/links.ts';
import { SYSDA } from './library/sysda.ts';
import { GLOBALS } from './library/global.ts';
import { NUMBERS } from './library/numbers.ts';
import { OBJECTS } from './library/objects.ts';
import { QUERIES } from './library/query.ts';
import { classNumbers, TABLE_LIBRARY } from './library/records.ts';
import { SQL } from './library/sql.ts';
import { SYSTEM } from './library/system.ts';
import { TESTS } from './library/tests.ts';
import { TEXT } from './library/text.ts';
import { VALUES } from './library/values.ts';
import { typeName } from './types.ts';

export type { Builtin, BuiltinParameter } from './library/builtin.ts';

export const BUILTINS: Builtin[] = [
  ...SYSTEM, ...TEXT, ...VALUES, ...NUMBERS, ...DATES, ...COLLECTIONS, ...OBJECTS, ...DIALOGS, ...TESTS, ...TABLE_LIBRARY, ...QUERIES, ...GLOBALS, ...SQL, ...FILES, ...FORMS, ...SYSDA, ...LINKS, ...JSON_TOOLS,
];

/** By their name in lower case. A type can be in the list before its methods are. Common is no class but the table above all tables. */
export const SYSTEM_CLASSES = new Map(
  [...new Set(['Global', 'Object', 'SysAttribute', ...BUILTINS.flatMap((b) => (b.cls === 'Common' ? [] : (b.cls ?? [])))])].sort().map((name) => [name.toLowerCase(), name]),
);

classNumbers.find = (name) => {
  const system = SYSTEM_CLASSES.get(name.toLowerCase());
  return system ? classId(system, new Map()) : undefined;
};

/** The objects that exist without a declaration, and their classes. */
export const SYSTEM_OBJECTS = new Map([['appl', 'Application'], ['infolog', 'Info'], ['classfactory', 'ClassFactory']]);

const FUNCTIONS = new Map<string, number>();
const MEMBERS = new Map<string, number>();
BUILTINS.forEach((b, index) => {
  const name = b.name.toLowerCase();
  if (b.cls) MEMBERS.set(`${b.cls.toLowerCase()}.${name}`, index);
  else FUNCTIONS.set(name, index);
  if (b.global) MEMBERS.set(`global.${name}`, index);
});

export function builtinIndex(name: string): number | undefined {
  return FUNCTIONS.get(name.toLowerCase());
}

/** A static method or a method of a class of the system. */
export function memberIndex(cls: string, name: string): number | undefined {
  return MEMBERS.get(`${cls}.${name.toLowerCase()}`);
}

export function builtinSignature(b: Builtin): string {
  const params = b.params.map((p) => `${p.onlyEnum ? 'enum' : p.type ? typeName(p.type) : 'anytype'} ${p.name}${p.optional ? ' = ...' : ''}`);
  if (b.variadic) params.push('...');
  const returns = typeof b.returns === 'function' ? 'enum' : b.name === 'min' || b.name === 'max' ? 'anytype' : typeName(b.returns);
  return `${returns} ${b.name}(${params.join(', ')})`;
}
