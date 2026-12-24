// The static types of X++. The checker works with these, the VM mostly does not need them.

export type Type =
  | { k: 'int' }
  | { k: 'int64' }
  | { k: 'real' }
  | { k: 'str'; length?: number }
  | { k: 'boolean' }
  | { k: 'void' }
  /** A class of the system or of the project. */
  | { k: 'class'; name: string }
  /** A value the engine does not handle yet. The feature names it in the message. */
  | { k: 'unsupported'; feature: string }
  /** The type of something that already has an error. It stays quiet. */
  | { k: 'error' };

export const INT: Type = { k: 'int' };
export const INT64: Type = { k: 'int64' };
export const REAL: Type = { k: 'real' };
export const STR: Type = { k: 'str' };
export const BOOLEAN: Type = { k: 'boolean' };
export const VOID: Type = { k: 'void' };
export const ERROR: Type = { k: 'error' };

export function typeName(t: Type): string {
  switch (t.k) {
    case 'str':
      return t.length ? `str ${t.length}` : 'str';
    case 'class':
      return t.name;
    case 'unsupported':
      return t.feature;
    case 'error':
      return 'unknown';
    default:
      return t.k;
  }
}

/** "an int", "a str" */
export function aType(t: Type): string {
  const name = typeName(t);
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

export const isWhole = (t: Type): boolean => t.k === 'int' || t.k === 'int64';
export const isNumber = (t: Type): boolean => isWhole(t) || t.k === 'real';
