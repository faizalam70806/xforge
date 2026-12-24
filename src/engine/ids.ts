// The numbers of classes, tables, enums and extended data types. In a real environment each installation has its own ones, so only
// their differences mean something. They start high, so that nobody mistakes one for a count.

export const FIRST_CLASS = 50_000;
export const FIRST_ENUM = 80_000;
export const FIRST_EXTENDED = 70_000;
export const FIRST_TABLE = 90_000;

/** Classes of the system that add something to another one. */
const PARENTS: Record<string, string> = {
  dialogrunbase: 'Dialog', sysdictenum: 'DictEnum', sysdictclass: 'DictClass', sysdicttable: 'DictTable', sysdictfield: 'DictField', sysdicttype: 'DictType',
  sysqueryrun: 'QueryRun',
};

export const parentOf = (name: string): string | undefined => PARENTS[name.toLowerCase()];

/** Conformance pI26. */
const TABLES: Record<string, number> = { custtable: 10_347, common: 0 };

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

export function tableId(name: string, index: number): number {
  return TABLES[name.toLowerCase()] ?? FIRST_TABLE + index;
}
