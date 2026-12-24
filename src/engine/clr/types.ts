// The .NET types that a program can use, and which of their methods a call reaches.
// A type has the name that a program writes, with its full namespace: System.Collections.Generic.List<System.String>, System.Int32[].

import type { Context } from '../runtime.ts';

/** A .NET value in the VM: the name of its type and plain data. null stands for a missing object. */
export interface Clr {
  c: string;
  /** A number, text or bigint for a plain value, otherwise an object that belongs to the type. */
  v: Data;
  /** Set for the value of an X++ enum inside of a System.Object: the name of the enum. */
  e?: string;
}

export type Data = any;

/**
 * What a member gets and gives: a number, bigint, Dec, text or boolean for the types that have one, the data of a struct,
 * and a Clr for every other object. The value of a type parameter such as T stays a Clr.
 */
export type Run = (given: Data[], context: Context, self: string) => Data;

export interface ClrParameter {
  name: string;
  /** The name of a type, or a type parameter. */
  type: string;
  byref?: boolean;
  /** params string[]: takes any number of values. */
  many?: boolean;
  /** The type is a type parameter such as T. */
  isOpen?: boolean;
}

export interface ClrMember {
  k: 'method' | 'new' | 'property' | 'field' | 'const';
  name: string;
  owner: string;
  isStatic: boolean;
  params: ClrParameter[];
  returns: string;
  /** The result is a type parameter such as T. */
  isOpen?: boolean;
  /** Missing in a member that exists in .NET but not here. */
  run?: Run;
  set?: Run;
  canSet: boolean;
  help: string;
}

export type ClrKind = 'class' | 'struct' | 'enum' | 'interface' | 'static';

export interface ClrType {
  name: string;
  short: string;
  kind: ClrKind;
  base?: string;
  interfaces: string[];
  args: string[];
  /** The type of the elements of an array, and how many positions one has. */
  element?: string;
  rank?: number;
  members: ClrMember[];
  /** For an enum: its elements and their numbers. */
  elements?: Record<string, number>;
  isFlags?: boolean;
  /** The data of a struct without a value. */
  zero?: Data;
  assembly: string;
  /** A type inside of another one. */
  isNested?: boolean;
  /** A struct that no variable can have as its type (conformance pL18). */
  isHidden?: boolean;
  help: string;
}

/** A member of a type in the form of C#, and what it does. null: the member exists in .NET, but not here. */
export type Members = Record<string, Run | { get?: Run; set?: Run } | null>;

export interface Definition {
  kind?: ClrKind;
  base?: string;
  interfaces?: string[];
  /** T, or K and V */
  params?: string[];
  members?: Members;
  elements?: Record<string, number>;
  isFlags?: boolean;
  zero?: Data;
  assembly?: 'mscorlib' | 'System' | 'System.Core' | 'System.Drawing' | 'other';
  isNested?: boolean;
  isHidden?: boolean;
  help: string;
}

const DEFINITIONS = new Map<string, Definition>();
/** The full names behind the short ones that signatures use. */
const SHORT = new Map<string, string>();

const KEYWORDS: Record<string, string> = {
  object: 'System.Object', string: 'System.String', bool: 'System.Boolean', char: 'System.Char', void: 'void',
  sbyte: 'System.SByte', byte: 'System.Byte', short: 'System.Int16', ushort: 'System.UInt16', int: 'System.Int32', uint: 'System.UInt32',
  long: 'System.Int64', ulong: 'System.UInt64', float: 'System.Single', double: 'System.Double', decimal: 'System.Decimal',
};

const shortName = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

export function define(name: string, definition: Definition): void {
  DEFINITIONS.set(name, definition);
  SHORT.set(shortName(name), name);
}

export function defineEnum(name: string, elements: Record<string, number>, help: string, more: Partial<Definition> = {}): void {
  define(name, { kind: 'enum', base: 'System.Enum', elements, zero: 0, help, ...more });
}

// ---- names

export interface TypeParts {
  /** Without type arguments and [ ]. */
  name: string;
  args: string[];
  /** The number of positions of each [ ], from the left. */
  ranks: number[];
}

/** Splits "A.B<C,D<E>>[]". */
export function splitType(text: string): TypeParts {
  const ranks: number[] = [];
  let rest = text;
  for (let m = /\[(,*)\]$/.exec(rest); m; m = /\[(,*)\]$/.exec(rest)) {
    ranks.unshift(m[1].length + 1);
    rest = rest.slice(0, m.index);
  }
  const open = rest.indexOf('<');
  if (open < 0) return { name: rest, args: [], ranks };
  return { name: rest.slice(0, open), args: splitList(rest.slice(open + 1, -1)), ranks };
}

/** Splits at the commas that stand in no brackets. */
function splitList(text: string): string[] {
  const list: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '<' || c === '(' || c === '[') depth++;
    else if (c === '>' || c === ')' || c === ']') depth--;
    else if ((c === ',' && depth === 0) || i === text.length) {
      const part = text.slice(from, i).trim();
      if (part) list.push(part);
      from = i + 1;
    }
  }
  return list;
}

export const joinType = ({ name, args, ranks }: TypeParts): string => `${name}${args.length ? `<${args.join(',')}>` : ''}${ranks.map((r) => `[${','.repeat(r - 1)}]`).join('')}`;

/** The full name of a type in a signature, with the type arguments of its owner. */
function fullName(text: string, bound: Record<string, string>): string {
  const { name, args, ranks } = splitType(text);
  const full = bound[name] ?? KEYWORDS[name] ?? SHORT.get(name) ?? name;
  return args.length || ranks.length ? joinType({ name: full, args: args.map((a) => fullName(a, bound)), ranks }) : full;
}

export const isKnownType = (name: string): boolean => DEFINITIONS.has(name);
export const typeParameters = (name: string): string[] => DEFINITIONS.get(name)?.params ?? [];
export const allTypes = (): string[] => [...DEFINITIONS.keys()];

/** The type with this name in any case, for a message. */
export function sameButCase(name: string): string | undefined {
  const key = name.toLowerCase();
  return [...DEFINITIONS.keys()].find((n) => n.toLowerCase() === key);
}

/** Does a type or namespace start with this name? */
export const isNamespace = (name: string): boolean => [...DEFINITIONS.keys()].some((n) => n.startsWith(`${name}.`)) || OTHER_NAMESPACES.some((n) => n === name || n.startsWith(`${name}.`));

/** Namespaces that programs in F&O use, but whose types are not here. */
const OTHER_NAMESPACES = [
  'System', 'System.Data', 'System.Data.SqlClient', 'System.Linq', 'System.Net', 'System.Net.Http', 'System.Net.Mail', 'System.Security', 'System.Security.Cryptography', 'System.Xml', 'System.Xml.Linq', 'System.Reflection', 'System.Runtime',
  'System.Threading.Tasks', 'System.Web', 'System.ServiceModel', 'System.Configuration', 'System.Timers', 'System.IO.Compression', 'System.ComponentModel', 'Microsoft', 'Microsoft.Dynamics', 'Microsoft.Dynamics.Ax.Xpp', 'Newtonsoft', 'Newtonsoft.Json', 'Newtonsoft.Json.Linq',
  'OfficeOpenXml', 'Azure',
];

// ---- types

const TYPES = new Map<string, ClrType>();

/** Everything about a type, or nothing when it is not here. */
export function clrType(name: string): ClrType | undefined {
  let type = TYPES.get(name);
  if (!type) {
    type = build(name);
    if (type) TYPES.set(name, type);
  }
  return type;
}

function build(name: string): ClrType | undefined {
  const { name: plain, args, ranks } = splitType(name);
  if (ranks.length) {
    // System.Int32[][,] is an array of arrays: the first [ ] belongs to the outer one.
    const element = joinType({ name: plain, args, ranks: ranks.slice(1) });
    const inner = clrType(element);
    if (!inner) return undefined;
    const rank = ranks[0];
    return {
      name, short: `${inner.short}[${','.repeat(rank - 1)}]`, kind: 'class', base: 'System.Array', interfaces: ['System.Collections.IList', 'System.Collections.ICollection', 'System.Collections.IEnumerable', ...(rank === 1 ? [`System.Collections.Generic.IEnumerable<${element}>`] : [])], args: [], element, rank,
      members: [], assembly: inner.assembly, help: 'An array of .NET. Its positions start at 0.',
    };
  }
  const definition = DEFINITIONS.get(plain);
  const names = definition?.params ?? [];
  if (!definition || names.length !== args.length || args.some((a) => !clrType(a))) return undefined;
  const bound = Object.fromEntries(names.map((n, i) => [n, args[i]]));
  const kind = definition.kind ?? 'class';
  return {
    name, short: shortName(plain), kind, args, members: Object.entries(definition.members ?? {}).map(([signature, run]) => member(signature, run, name, bound, definition)),
    base: definition.base === undefined ? (kind === 'interface' || plain === 'System.Object' ? undefined : kind === 'struct' ? 'System.ValueType' : 'System.Object') : fullName(definition.base, bound),
    interfaces: (definition.interfaces ?? []).map((i) => fullName(i, bound)), elements: definition.elements, isFlags: definition.isFlags, zero: definition.zero,
    assembly: definition.assembly ?? 'mscorlib', isNested: definition.isNested, isHidden: definition.isHidden, help: definition.help,
  };
}

/** Reads "static int Max(int, int)", "string Name { get; set; }", "new(string)", "static readonly Guid Empty" or "const double PI". */
function member(signature: string, run: Members[string], owner: string, bound: Record<string, string>, { help }: Definition): ClrMember {
  let text = signature;
  const word = (w: string): boolean => {
    if (!text.startsWith(`${w} `)) return false;
    text = text.slice(w.length + 1);
    return true;
  };
  const isConst = word('const');
  const isStatic = word('static') || isConst;
  const isField = word('readonly') || word('field');
  const actions = typeof run === 'function' ? { get: run } : (run ?? {});
  const made = { owner, isStatic, params: [] as ClrParameter[], run: actions.get, set: actions.set, canSet: false, help };
  const constructor = /^new\((.*)\)$/.exec(text);
  if (constructor) return { ...made, k: 'new', name: 'new', isStatic: true, params: parameters(constructor[1], bound), returns: owner };
  const property = /^(.+?) (\w+) \{ get;( set;)? \}$/.exec(text);
  if (property) return { ...made, k: 'property', name: property[2], returns: fullName(property[1], bound), isOpen: property[1] in bound, canSet: Boolean(property[3]) };
  const method = /^(.+?) (\w+)\((.*)\)$/.exec(text);
  if (method) return { ...made, k: 'method', name: method[2], returns: fullName(method[1], bound), isOpen: method[1] in bound, params: parameters(method[3], bound) };
  const field = /^(.+?) (\w+)$/.exec(text)!;
  return { ...made, k: isConst ? 'const' : 'field', name: field[2], returns: fullName(field[1], bound), canSet: isField && !signature.includes('readonly') };
}

function parameters(list: string, bound: Record<string, string>): ClrParameter[] {
  return splitList(list).map((part) => {
    const [, how, type, name] = /^(?:(params|out|ref) )?(.+?)(?: (\w+))?$/.exec(part)!;
    return { name: name ?? 'value', type: fullName(type, bound), isOpen: type in bound, ...(how === 'params' ? { many: true } : how ? { byref: true } : {}) };
  });
}

/** The type and the ones above it, then the interfaces. */
export function lineage(name: string): ClrType[] {
  const list: ClrType[] = [];
  const visit = (n: string | undefined): void => {
    const type = n === undefined ? undefined : clrType(n);
    if (!type || list.includes(type)) return;
    list.push(type);
    visit(type.base);
    type.interfaces.forEach(visit);
  };
  visit(name);
  const object = clrType('System.Object')!;
  if (!list.includes(object)) list.push(object);
  return list;
}

/** Is each value of the type also one of the other type? */
export function isSubtype(name: string, other: string): boolean {
  return name === other || other === 'System.Object' || lineage(name).some((t) => t.name === other);
}

/** The types whose values are no objects. */
export function isStruct(name: string): boolean {
  const kind = clrType(name)?.kind;
  return kind === 'struct' || kind === 'enum';
}

/** What a variable without a value holds. */
export function zeroOf(name: string): Clr | null {
  const type = clrType(name);
  return type && (type.kind === 'struct' || type.kind === 'enum') ? { c: name, v: type.zero } : null;
}

/** The members with this name. get_Length and Length are the same property. The names ignore case (conformance pB72 and pB73). */
export function membersOf(type: string, name: string, isStatic: boolean): ClrMember[] {
  const key = name.toLowerCase();
  const found: ClrMember[] = [];
  for (const t of lineage(type)) {
    for (const m of t.members) {
      if (m.k === 'new' || m.isStatic !== isStatic || m.name.toLowerCase() !== key) continue;
      // A type can have its own version of a method of its base class.
      if (!found.some((f) => f.params.length === m.params.length && f.params.every((p, i) => p.type === m.params[i].type))) found.push(m);
    }
  }
  return found;
}

/** For the get_Name and set_Name of a property. */
export function accessorOf(type: string, name: string, isStatic: boolean): { member: ClrMember; isSet: boolean } | undefined {
  const match = /^(get|set)_(\w+)$/i.exec(name);
  if (!match) return undefined;
  const member = membersOf(type, match[2], isStatic).find((m) => m.k === 'property');
  return member && { member, isSet: match[1].toLowerCase() === 'set' };
}

export const constructorsOf = (type: string): ClrMember[] => clrType(type)?.members.filter((m) => m.k === 'new') ?? [];

/** The place of a member in the list of its type, for the bytecode. */
export const memberKey = (m: ClrMember): string => `${m.owner}|${clrType(m.owner)!.members.indexOf(m)}`;

export function memberAt(key: string): ClrMember {
  const at = key.lastIndexOf('|');
  return clrType(key.slice(0, at))!.members[Number(key.slice(at + 1))];
}

// ---- texts about types

const BACK = Object.fromEntries(Object.entries(KEYWORDS).map(([word, name]) => [name, word]));
/** The words of X++ for the types that both languages have. */
const XPP: Record<string, string> = {
  'System.String': 'str', 'System.Int32': 'int', 'System.Int64': 'int64', 'System.Decimal': 'real', 'System.Boolean': 'boolean', 'System.Guid': 'guid',
};

/** The name of a type as a program can write it, for a message or a suggestion. */
export function showType(name: string): string {
  const { name: plain, args, ranks } = splitType(name);
  return joinType({ name: plain, args: args.map((a) => XPP[a] ?? showType(a)), ranks }).replaceAll(',', ', ').replace(/\[[, ]+\]/g, (s) => s.replaceAll(' ', ''));
}

/** The same in a short form, with the words of X++: List<str> */
export function shortType(name: string): string {
  const { name: plain, args, ranks } = splitType(name);
  return joinType({ name: XPP[plain] ?? BACK[plain] ?? shortName(plain), args: args.map(shortType), ranks });
}

/** In front of :: and behind new stands the name of .NET: Int32 and not int. */
export function shortOwner(name: string): string {
  const { name: plain, args, ranks } = splitType(name);
  return joinType({ name: shortName(plain), args: args.map(shortType), ranks }).replaceAll(',', ', ');
}

/** Each parameter as a program sees it: byref int result */
export const showParameters = (m: ClrMember): string[] => m.params.map((p) => `${p.many ? 'params ' : p.byref ? 'byref ' : ''}${shortType(p.type)}${p.name === 'value' && m.params.length > 1 ? '' : ` ${p.name}`}`);

/** Append(string value) */
export function showMember(m: ClrMember): string {
  const params = showParameters(m).join(', ');
  if (m.k === 'new') return `new ${shortOwner(m.owner)}(${params})`;
  return `${shortType(m.returns)} ${m.name}${m.k === 'method' ? `(${params})` : ''}`;
}

// ---- the numbers

const RANK: Record<string, number> = {
  'System.SByte': 1, 'System.Byte': 1, 'System.Int16': 2, 'System.UInt16': 2, 'System.Int32': 3, 'System.UInt32': 3, 'System.Int64': 4, 'System.UInt64': 4,
};
const REALS = new Set(['System.Single', 'System.Double', 'System.Decimal']);

export const isWholeType = (name: string): boolean => Object.hasOwn(RANK, name);
export const isRealType = (name: string): boolean => REALS.has(name);
export const isNumberType = (name: string): boolean => isWholeType(name) || isRealType(name);
export const isFloat = (name: string): boolean => name === 'System.Double' || name === 'System.Single';
export const isException = (name: string): boolean => isSubtype(name, 'System.Exception');

/** What a number becomes in one of these types: a real loses its decimals and a large whole number wraps. */
export function fitWhole(value: bigint, type: string): number | bigint {
  switch (type) {
    case 'System.SByte': return Number(BigInt.asIntN(8, value));
    case 'System.Byte': return Number(BigInt.asUintN(8, value));
    case 'System.Int16': return Number(BigInt.asIntN(16, value));
    case 'System.UInt16': return Number(BigInt.asUintN(16, value));
    case 'System.UInt32': return Number(BigInt.asUintN(32, value));
    case 'System.Int64': return BigInt.asIntN(64, value);
    case 'System.UInt64': return BigInt.asUintN(64, value);
    default: return Number(BigInt.asIntN(32, value));
  }
}

// ---- which method a call reaches

/** The kinds of X++ values that have no .NET type of their own. */
export type Given = string | '$date' | '$utcdatetime' | '$enum' | '$object' | '$null';

/**
 * How well a value fits a parameter: 0 is exact, and the lowest wins. Nothing when it does not fit.
 * The order comes from the C# compiler. The cases of the real X++ compiler confirm the additions of X++: a real, a boolean and an enum
 * also fit a whole number (pC16, pC18 and pC19), and an enum rather goes into a System.Object than into a number (pB67).
 */
export function costOf(from: Given, to: string): number | undefined {
  if (from === to) return 0;
  if (from === '$null') return isStruct(to) ? undefined : to === 'System.Object' ? 1 : 2;
  if (to === 'System.Object') return 20;
  if (from === '$date' || from === '$utcdatetime') return to === 'System.DateTime' ? 3 : undefined;
  if (from === '$object') return undefined;
  if (from === '$enum') return isWholeType(to) ? 22 : clrType(to)?.kind === 'enum' ? 12 : undefined;
  const isEnum = clrType(from)?.kind === 'enum';
  if (isWholeType(from) || isRealType(from)) {
    if (isNumberType(to)) return numberCost(from, to);
    if (to === 'System.Boolean') return 12;
    return clrType(to)?.kind === 'enum' && isWholeType(from) ? 12 : undefined;
  }
  if (from === 'System.Boolean') return isWholeType(to) ? 10 : undefined;
  if (isEnum && isWholeType(to)) return 22;
  if (isEnum && clrType(to)?.kind === 'enum') return undefined;
  if (from === 'System.Object') return undefined;
  if (!isSubtype(from, to)) return undefined;
  if (clrType(to)!.kind === 'interface') return 5;
  let steps = 2;
  for (let t = clrType(from)?.base; t && t !== to && steps < 5; t = clrType(t)?.base) steps++;
  return steps;
}

function numberCost(from: string, to: string): number {
  if (isRealType(from)) return isRealType(to) ? (from === 'System.Decimal' || to === 'System.Decimal' ? 4 : 3) : 9;
  if (isRealType(to)) return to === 'System.Single' ? 4 : 3;
  return RANK[to] > RANK[from] ? Math.min(2, RANK[to] - RANK[from]) : 8;
}

export interface Choice {
  member: ClrMember;
  /** The type that each value needs. */
  types: string[];
  /** The last values go into an array of this type. */
  many?: { from: number; type: string };
}

/** The version of a method that fits the values best, "many" when no version is better than the others, or nothing. */
export function choose(members: ClrMember[], given: Given[], byref: boolean[]): Choice | 'many' | undefined {
  const fits: (Choice & { costs: number[] })[] = [];
  const add = (member: ClrMember, types: string[], many?: Choice['many']): void => {
    const costs: number[] = [];
    for (let i = 0; i < given.length; i++) {
      const cost = byref[i] === Boolean(member.params[i]?.byref) ? costOf(given[i], types[i]) : undefined;
      if (cost === undefined || (byref[i] && cost > 0)) return;
      costs.push(cost);
    }
    fits.push({ member, types, many, costs });
  };
  for (const member of members) {
    const last = member.params.at(-1);
    if (member.params.length === given.length) add(member, member.params.map((p) => p.type));
    if (last?.many && given.length >= member.params.length - 1) {
      const from = member.params.length - 1;
      const element = clrType(last.type)!.element!;
      // null for a params parameter is the array itself, never one element of it.
      if (given.length === member.params.length && given[from] === '$null') continue;
      add(member, given.map((_, i) => (i < from ? member.params[i].type : element)), { from, type: last.type });
    }
  }
  const better = (a: (typeof fits)[number], b: (typeof fits)[number]): boolean => {
    if (a.costs.some((c, i) => c > b.costs[i])) return false;
    if (a.costs.some((c, i) => c < b.costs[i])) return true;
    // Both fit equally well: a plain parameter wins over an open list, and more parameters over fewer.
    if (Boolean(a.many) !== Boolean(b.many)) return !a.many;
    return Boolean(a.many) && a.member.params.length > b.member.params.length;
  };
  // A version that needs none of the additions of X++ goes first: Max(int64, int) is the one for int64 (conformance pL24).
  const plain = fits.filter((f) => f.costs.every((c) => c < 8));
  const list = plain.length ? plain : fits;
  const best = list.find((f) => list.every((other) => other === f || better(f, other)));
  return best ?? (list.length ? 'many' : undefined);
}
