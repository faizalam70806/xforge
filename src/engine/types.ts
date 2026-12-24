// The static types of X++. The checker works with these, the VM mostly does not need them.

export type Type =
  | { k: 'int' }
  | { k: 'int64' }
  | { k: 'real' }
  | { k: 'str'; length?: number }
  | { k: 'boolean' }
  | { k: 'date' }
  | { k: 'utcdatetime' }
  | { k: 'guid' }
  | { k: 'container' }
  | { k: 'anytype' }
  /** An empty name stands for a value that fits every enum: the result of any2Enum. */
  | { k: 'enum'; name: string }
  /** Without a size the array grows. The size is missing too when it is not a plain number. */
  | { k: 'array'; of: Type; size?: number }
  /** A class of the system or of the project. */
  | { k: 'class'; name: string }
  /** The word null. It fits every class. */
  | { k: 'null' }
  | { k: 'void' }
  /** The type of something that already has an error. It stays quiet. */
  | { k: 'error' };

export const INT: Type = { k: 'int' };
export const INT64: Type = { k: 'int64' };
export const REAL: Type = { k: 'real' };
export const STR: Type = { k: 'str' };
export const BOOLEAN: Type = { k: 'boolean' };
export const DATE: Type = { k: 'date' };
export const UTCDATETIME: Type = { k: 'utcdatetime' };
export const GUID: Type = { k: 'guid' };
export const CONTAINER: Type = { k: 'container' };
export const ANYTYPE: Type = { k: 'anytype' };
export const NULL: Type = { k: 'null' };
export const VOID: Type = { k: 'void' };
export const ERROR: Type = { k: 'error' };

export function typeName(t: Type): string {
  switch (t.k) {
    case 'str':
      return t.length ? `str ${t.length}` : 'str';
    case 'class':
      return t.name;
    case 'enum':
      return t.name || 'enum';
    case 'array':
      return `${typeName(t.of)} array`;
    case 'error':
      return 'unknown';
    default:
      return t.k;
  }
}

/** "an int", "a str" */
export function aType(t: Type): string {
  if (t.k === 'null') return 'null';
  const name = typeName(t);
  return `${/^([aeio]|un)/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** The form a type has in the bytecode. */
export function typeKey(t: Type): string {
  if (t.k === 'str') return t.length ? `str:${t.length}` : 'str';
  if (t.k === 'enum' || t.k === 'class') return `${t.k}:${t.name}`;
  return t.k;
}

export function sameType(a: Type, b: Type): boolean {
  if (a.k !== b.k) return false;
  if (a.k === 'enum' || a.k === 'class') return a.name.toLowerCase() === (b as { name: string }).name.toLowerCase();
  if (a.k === 'array') return sameType(a.of, (b as { of: Type }).of);
  return true;
}

export const isWhole = (t: Type): boolean => t.k === 'int' || t.k === 'int64';
export const isNumber = (t: Type): boolean => isWhole(t) || t.k === 'real';

/**
 * Extended data types whose base type a source confirms (conformance pG31 and pG32).
 * The length of a text type cannot be guessed, so all others are unknown.
 */
export const EXTENDED: { name: string; type: Type }[] = [
  { name: 'CustAccount', type: { k: 'str', length: 20 } },
  { name: 'AmountMST', type: REAL },
  { name: 'TransDate', type: DATE },
  { name: 'PurchQty', type: REAL },
  { name: 'RecId', type: INT64 },
];
export const EXTENDED_TYPES: Record<string, Type> = Object.fromEntries(EXTENDED.map((t) => [t.name.toLowerCase(), t.type]));
