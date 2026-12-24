// What the editor suggests at a position.

import type { MethodDecl } from './ast.ts';
import { BUILTINS, builtinSignature, SYSTEM_CLASSES, SYSTEM_OBJECTS, type Builtin } from './builtins.ts';
import type { ProjectSymbols } from './checker.ts';
import { findField, type ClassSymbol } from './classes.ts';
import type { Compilation } from './engine.ts';
import { isOff, type TableInfo } from './tables.ts';
import { EXTENDED, typeName, type Type } from './types.ts';
import { SUPPORTED_KEYWORDS } from './words.ts';

export interface Suggestion {
  label: string;
  kind: 'variable' | 'field' | 'function' | 'method' | 'class' | 'enum' | 'value' | 'macro' | 'keyword';
  /** Type or signature. */
  detail: string;
  help?: string;
}

const DIRECTIVES = ['define', 'undef', 'if', 'ifnot', 'endif', 'localmacro', 'endmacro'];

export function methodSignature(method: MethodDecl): string {
  const params = method.params.map((p) => `${p.type.name} ${p.name}${p.init ? ' = ...' : ''}`);
  return `${method.returns.name} ${method.name}(${params.join(', ')})`;
}

function ofBuiltin(b: Builtin): Suggestion {
  return { label: b.name, kind: b.cls ? 'method' : 'function', detail: builtinSignature(b), help: b.help };
}

/** The static members of a class, or those that an object has, also from base classes and extensions. */
function members(cls: ClassSymbol, isStatic: boolean, inside: boolean): Suggestion[] {
  const found = new Map<string, Suggestion>();
  const start = cls.target ?? cls;
  for (let c: ClassSymbol | undefined = start; c; c = isStatic ? undefined : c.base) {
    for (const part of new Set([...(c === start ? [cls] : []), c, ...c.extensions])) {
      for (const s of ownMembers(part, isStatic, inside, start.table)) if (!found.has(s.label.toLowerCase())) found.set(s.label.toLowerCase(), s);
    }
  }
  const system = isStatic ? [] : BUILTINS.filter((b) => b.instance && b.cls === (start.table ? 'Common' : start.system)).map(ofBuiltin);
  return [...found.values(), ...system.filter((s) => !found.has(s.label.toLowerCase()))];
}

function ownMembers(cls: ClassSymbol, isStatic: boolean, inside: boolean, table?: TableInfo): Suggestion[] {
  const isPrivate = (modifiers: string[]): boolean => modifiers.some((w) => w === 'private' || w === 'protected');
  const fields = [...cls.fields.entries()]
    .filter(([key]) => !key.includes(' '))
    .map(([, f]) => f)
    .filter((f) => f.isStatic === isStatic && (inside || f.decl.modifiers.includes('public')) && !(table && isOff(table, f.index)));
  const methods = [...cls.methods.values()].filter(
    (m) => m.modifiers.includes('static') === isStatic && m.name.toLowerCase() !== 'new' && (inside || !isPrivate(m.modifiers)),
  );
  return [
    ...fields.map((f): Suggestion => ({ label: f.name, kind: 'field', detail: typeName(f.type) })),
    ...methods.map((m): Suggestion => ({ label: m.name, kind: 'method', detail: methodSignature(m) })),
  ];
}

/** What comes after Name:: */
function afterColons(symbols: ProjectSymbols, name: string, file: string): Suggestion[] {
  const cls = symbols.classes.get(name);
  // Only the class itself sees its private members, and one file holds one class.
  if (cls) return members(cls, true, cls.file === file);
  const known = symbols.enums.get(name);
  if (known) {
    return known.elements.map((e) => ({ label: e.name, kind: 'value', detail: e.numberUnknown ? '' : String(e.value), help: e.label === e.name ? undefined : e.label }));
  }
  const system = SYSTEM_CLASSES.get(name);
  return system ? BUILTINS.filter((b) => (b.cls === system && !b.instance) || (b.global && system === 'Global')).map(ofBuiltin) : [];
}

/** What comes after object. */
function afterPoint(symbols: ProjectSymbols, type: Type | undefined, file: string): Suggestion[] {
  if (type?.k !== 'class' && type?.k !== 'record') return [];
  const cls = symbols.classes.get(type.name.toLowerCase());
  if (cls) return members(cls, false, cls.file === file);
  return BUILTINS.filter((b) => b.instance && b.cls === type.name).map(ofBuiltin);
}

export function suggest(compilation: Compilation, file: string, text: string, offset: number): Suggestion[] {
  const { symbols } = compilation;
  const before = text.slice(Math.max(0, offset - 200), offset);
  const unit = symbols.units.find((u) => u.id === file);
  const own = [...symbols.classes.values()].find((c) => c.file === file);

  // The innermost variable comes last, and it wins.
  const locals = new Map<string, Suggestion & { type: Type }>();
  for (const local of [...(unit?.locals ?? [])].reverse()) {
    const key = local.name.toLowerCase();
    if (local.start <= offset && offset <= local.end && !locals.has(key)) {
      locals.set(key, { label: local.name, kind: 'variable', detail: typeName(local.type), type: local.type });
    }
  }

  const member = /(\w+)\s*::\s*\w*$/.exec(before);
  if (member) return afterColons(symbols, member[1].toLowerCase(), file);
  const object = /(^|[^\w.)\]])([a-z_]\w*)\s*\.\s*\w*$/i.exec(before)?.[2].toLowerCase();
  if (object === 'this') return own ? members(own, false, true) : [];
  if (object) {
    const system = SYSTEM_OBJECTS.get(object);
    const type = locals.get(object)?.type ?? (own && findField(own.target ?? own, object)?.type) ?? (system ? { k: 'class', name: system } as const : undefined);
    return afterPoint(symbols, type, file);
  }
  if (/\.\s*\w*$/.test(before) || /(^|[^\w])\d\w*$/.test(before)) return [];
  if (/#\w*$/.test(before)) {
    return [
      ...(unit?.ast.macros ?? []).map((label): Suggestion => ({ label, kind: 'macro', detail: 'macro' })),
      ...DIRECTIVES.map((label): Suggestion => ({ label, kind: 'keyword', detail: '' })),
    ];
  }

  return [
    ...[...locals.values()].map(({ type: _, ...local }) => local),
    ...(own ? [...members(own, false, true), ...members(own, true, true)].filter((m) => m.kind === 'field' && !locals.has(m.label.toLowerCase())) : []),
    ...BUILTINS.filter((b) => !b.cls).map(ofBuiltin),
    ...[...symbols.classes.values()].map((c): Suggestion => ({ label: c.name, kind: 'class', detail: c.table ? 'table' : 'class', help: c.table?.label || undefined })),
    ...[...SYSTEM_CLASSES.values()].map((label): Suggestion => ({ label, kind: 'class', detail: 'class of the system' })),
    ...[...symbols.enums.values()].map((e): Suggestion => ({ label: e.name, kind: 'enum', detail: e.file ? 'enum' : 'enum of the system' })),
    ...EXTENDED.map((t): Suggestion => ({ label: t.name, kind: 'class', detail: typeName(t.type) })),
    ...SUPPORTED_KEYWORDS.map((label): Suggestion => ({ label, kind: 'keyword', detail: '' })),
  ];
}
