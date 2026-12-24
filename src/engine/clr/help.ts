// What the editor says about .NET: the explanation of a type or member, and what fits behind a point or two colons.

import type { Using } from '../ast.ts';
import type { Suggestion } from '../complete.ts';
import type { Known } from '../insight.ts';
import type { Token } from '../lexer.ts';
import type { Type } from '../types.ts';
import { findType, OWN } from './check.ts';
import {
  accessorOf, allTypes, clrType, constructorsOf, isKnownType, isNamespace, joinType, lineage, membersOf, shortOwner, shortType, showMember, showParameters, showType, splitType, typeParameters, type ClrMember,
} from './types.ts';
import { twinOf } from './values.ts';

/** A name of a type or namespace in the code: its words, and the type behind it. */
export interface NetName {
  /** The first and the last word. */
  from: number;
  to: number;
  text: string;
  type?: string;
}

const clr = (name: string): Type => ({ k: 'clr', name });

/** The full name of a type as a program writes it: List<str> has the types of .NET inside. */
function resolve(text: string, usings: Using[]): string | undefined {
  const { name, args, ranks } = splitType(text);
  const full = args.length ? (isKnownType(name) ? name : undefined) : findType(name, usings) ?? OWN[name.toLowerCase()];
  if (!full || typeParameters(full).length !== args.length) return undefined;
  const inner = args.map((a) => twinOf(a.toLowerCase()) ?? resolve(a, usings));
  return inner.some((a) => a === undefined) ? undefined : joinType({ name: full, args: inner as string[], ranks });
}

/** The name around this word, with the words in front of it and the types in < > behind it. */
export function netNameAt(tokens: Token[], at: number, usings: Using[]): NetName | undefined {
  let to = at;
  if (tokens[at]?.kind === 'id' && tokens[at + 1]?.word === '<') {
    let depth = 0;
    for (let i = at + 1; i < tokens.length && !/^[;{}()=]$/.test(tokens[i].word); i++) {
      if (tokens[i].word === '<') depth++;
      else if (tokens[i].word === '>' || tokens[i].word === '>>') depth -= tokens[i].word.length;
      if (depth <= 0) {
        to = i;
        break;
      }
    }
  }
  return netNameTo(tokens, to, usings) ?? (to === at ? undefined : netNameTo(tokens, at, usings));
}

/** The name that ends with this word. */
export function netNameTo(tokens: Token[], to: number, usings: Using[]): NetName | undefined {
  let from = to;
  if (tokens[from]?.word === '>' || tokens[from]?.word === '>>') {
    let depth = 0;
    for (; from >= 0; from--) {
      const { word } = tokens[from];
      if (/^[;{}()=]$/.test(word)) return undefined;
      if (word === '>' || word === '>>') depth += word.length;
      else if (word === '<' && --depth === 0) break;
    }
    from--;
  }
  if (tokens[from]?.kind !== 'id') return undefined;
  while (tokens[from - 1]?.word === '.' && tokens[from - 2]?.kind === 'id') from -= 2;
  if (tokens[from - 1]?.word === '.') return undefined;
  const text = tokens.slice(from, to + 1).map((t) => t.text).join('');
  const type = resolve(text, usings);
  return type || isNamespace(text) || isKnownType(text) ? { from, to, text, type } : undefined;
}

// ---- explaining

function ofMember(m: ClrMember, owner: string, versions: number): Known {
  const params = showParameters(m);
  const type = m.returns === 'void' ? undefined : clr(m.returns);
  const isCall = m.k === 'method' || m.k === 'new';
  const name = m.k === 'new' ? `new ${shortOwner(owner)}` : `${shortType(m.returns)} ${shortOwner(owner)}${m.isStatic ? '::' : '.'}${m.name}`;
  const kind = m.k === 'new' ? `Creates a ${showType(owner)}.` : `A ${m.isStatic ? 'static ' : ''}${isCall ? 'method' : 'property'} of ${showType(m.owner)} in .NET.`;
  const help = [m.run ? kind : `${kind} The playground does not have it yet.`, versions > 1 ? `There are ${versions} versions of it, with different parameters.` : ''].filter(Boolean).join(' ');
  return { title: isCall ? `${name}(${params.join(', ')})` : name, help, type, params: isCall ? params.map((text) => ({ text })) : undefined };
}

/** A version with types that X++ has too comes before one with a sbyte. */
const COMMON = ['System.String', 'System.Int32', 'System.Decimal', 'System.Object'];
const rare = (m: ClrMember): number => m.params.reduce((sum, p) => sum + (COMMON.includes(p.type) ? COMMON.indexOf(p.type) : 10), 0);

/** All versions of a method, the first one with the others inside. */
function ofMembers(list: ClrMember[], owner: string): Known | undefined {
  if (!list.length) return undefined;
  const [first, ...others] = [...list].sort((a, b) => Number(Boolean(b.run)) - Number(Boolean(a.run)) || a.params.length - b.params.length || rare(a) - rare(b)).map((m) => ofMember(m, owner, list.length));
  return { ...first, others };
}

export function netType(name: string): Known {
  const type = clrType(name)!;
  const elements = Object.keys(type.elements ?? {});
  const values = elements.length ? ` Its values: ${elements.length > 8 ? `${elements.slice(0, 8).join(', ')} and ${elements.length - 8} more` : elements.join(', ')}.` : '';
  return { title: `${type.kind === 'static' ? 'static class' : type.kind} ${showType(name)}`, help: `${type.help}${values}`, type: clr(name), isType: true };
}

export const netNamespace = (text: string): Known => ({ title: `namespace ${text}`, help: 'A group of types in .NET.' });

export function netConstructor(name: string): Known {
  const list = constructorsOf(name);
  return { ...(ofMembers(list, name) ?? { title: `new ${shortOwner(name)}()`, help: `Creates a ${showType(name)}.`, params: [] }), type: clr(name) };
}

export function netMember(owner: string, name: string, isStatic: boolean): Known | undefined {
  const type = clrType(owner);
  const element = isStatic && type?.elements ? Object.entries(type.elements).find(([key]) => key.toLowerCase() === name.toLowerCase()) : undefined;
  if (element) return { title: `${shortOwner(owner)}::${element[0]} = ${element[1]}`, help: `A value of ${showType(owner)}.`, type: clr(owner) };
  const accessor = accessorOf(owner, name, isStatic);
  if (accessor && !accessor.isSet) return { ...ofMember(accessor.member, owner, 1), params: [] };
  return ofMembers(membersOf(owner, name, isStatic), owner);
}

// ---- suggesting

function suggestMember(m: ClrMember): Suggestion {
  return { label: m.name, kind: m.k === 'method' ? 'method' : 'field', detail: showMember(m), help: clrType(m.owner)!.help };
}

/** What comes behind an object, or behind the :: of a type. */
export function netMembers(owner: string, isStatic: boolean): Suggestion[] {
  const type = clrType(owner);
  if (!type) return [];
  const elements = isStatic ? Object.entries(type.elements ?? {}).map(([label, value]): Suggestion => ({ label, kind: 'value', detail: String(value) })) : [];
  // The static methods of the types above belong to those, except in an enum, which has none of its own.
  const types = isStatic ? [type] : lineage(owner);
  return [...elements, ...types.flatMap((t) => t.members.filter((m) => m.k !== 'new' && m.run && m.isStatic === isStatic && !/^(get|set)_/.test(m.name)).map(suggestMember))];
}

function suggestType(full: string, label: string): Suggestion {
  const params = typeParameters(full);
  const type = params.length ? undefined : clrType(full);
  const insert = params.length ? `${label}<${params.map((_, i) => `\${${i + 1}:${i ? 'int' : 'str'}}`).join(', ')}>` : undefined;
  return { label, kind: type?.kind === 'enum' ? 'enum' : 'class', detail: params.length ? `${full}<${params.join(', ')}>` : full, help: type?.help, insert };
}

/** Types that only the library itself uses, and those that no program can name (conformance pL18). */
const isOpen = (name: string): boolean => !name.includes('$') && !/^System\.Collections\.Generic\.\w+\.\w+$/.test(name) && name.includes('.');

/** What comes behind the point of System. or System.Text. */
export function netChildren(prefix: string): Suggestion[] {
  const found = new Map<string, Suggestion>();
  for (const full of allTypes().filter((t) => t.startsWith(`${prefix}.`) && isOpen(t))) {
    const [label, ...deeper] = full.slice(prefix.length + 1).split('.');
    if (!deeper.length) found.set(label, suggestType(full, label));
    else if (!found.has(label) && !isKnownType(`${prefix}.${label}`)) found.set(label, { label, kind: 'class', detail: 'namespace of .NET' });
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** System, and the short names that the using lines of the file make. */
export function netNames(usings: Using[]): Suggestion[] {
  const short = usings.flatMap((u) => {
    if (u.alias !== undefined) return isKnownType(u.name) ? [suggestType(u.name, u.alias)] : [{ label: u.alias, kind: 'class', detail: u.name } satisfies Suggestion];
    return allTypes().filter((t) => isOpen(t) && t.slice(0, t.lastIndexOf('.')) === u.name && !typeParameters(t).length).map((t) => suggestType(t, t.slice(u.name.length + 1)));
  });
  return [{ label: 'System', kind: 'class', detail: '.NET' }, ...short];
}
