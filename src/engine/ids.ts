// The numbers of classes and enums. In a real environment each installation has its own ones, so only
// their differences mean something. They start high, so that nobody mistakes one for a count.

export const FIRST_CLASS = 50_000;
export const FIRST_ENUM = 80_000;

const NAMES: string[] = [];

/** Classes of the system get their numbers behind those of the project. */
export function classId(name: string, classes: Map<string, { index: number }>): number {
  const own = classes.get(name.toLowerCase());
  if (own) return FIRST_CLASS + own.index;
  let at = NAMES.indexOf(name);
  if (at < 0) at = NAMES.push(name) - 1;
  return FIRST_CLASS - 1 - at;
}

export function systemClassOf(id: number): string | undefined {
  return NAMES[FIRST_CLASS - 1 - id];
}

export function enumId(name: string, enums: Map<string, unknown>): number {
  return FIRST_ENUM + [...enums.keys()].indexOf(name.toLowerCase());
}
