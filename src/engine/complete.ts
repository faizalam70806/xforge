// What the editor suggests at a position.

import { BUILTINS, builtinSignature, SYSTEM_CLASSES, type Builtin } from './builtins.ts';
import type { ProjectSymbols } from './checker.ts';
import type { ClassSymbol } from './classes.ts';
import { netChildren, netMembers, netNames } from './clr/help.ts';
import type { Compilation } from './engine.ts';
import { parentOf } from './ids.ts';
import { methodSignature, Scene } from './insight.ts';
import { BUSINESS_NAMES } from './practice/business.ts';
import { SNIPPETS, type Snippet } from './snippets.ts';
import { WRITTEN_CLASSES } from './system/files.ts';
import { isOff, type TableInfo } from './tables.ts';
import { EXTENDED, typeName, type Type } from './types.ts';
import { SUPPORTED_KEYWORDS } from './words.ts';
import { WORD_HELP } from './word-help.ts';

export interface Suggestion {
  label: string;
  kind: 'variable' | 'field' | 'function' | 'method' | 'class' | 'enum' | 'value' | 'macro' | 'keyword' | 'snippet';
  /** Type or signature. */
  detail: string;
  help?: string;
  /** The code of a snippet, with $1, $2 as places to fill in. */
  insert?: string;
}

const DIRECTIVES = ['define', 'undef', 'if', 'ifnot', 'endif', 'localmacro', 'endmacro'];

/** The parts of the system that only its own classes use. */
const isHidden = (name: string): boolean => /^playground/i.test(name);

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
  const system = isStatic ? [] : ofSystem(start.table ? 'Common' : start.system);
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
  if (type?.k === 'clr') return netMembers(type.name, false);
  if (type?.k !== 'class' && type?.k !== 'record') return [];
  const cls = symbols.classes.get(type.name.toLowerCase());
  if (cls) return members(cls, false, cls.file === file);
  return ofSystem(type.name);
}

/** The methods of an object of the system, also those of the class above it. */
function ofSystem(name: string): Suggestion[] {
  const above = parentOf(name);
  return [...BUILTINS.filter((b) => b.instance && b.cls === name).map(ofBuiltin), ...(above ? ofSystem(above) : [])];
}

export function suggest(compilation: Compilation, file: string, text: string, offset: number): Suggestion[] {
  const seen = new Set<string>();
  return find(compilation, file, text, offset).filter((s) => !isHidden(s.label) && !seen.has(`${s.kind} ${s.label}`) && seen.add(`${s.kind} ${s.label}`));
}

function find(compilation: Compilation, file: string, text: string, offset: number): Suggestion[] {
  const { symbols } = compilation;
  const before = text.slice(Math.max(0, offset - 200), offset);
  const label = /["']@(?:(\w+):)?\w*$/.exec(before);
  if (label) {
    if (!label[1]) return [...symbols.labels.values()].map((f) => ({ label: f.name, kind: 'class', detail: 'label file' }));
    return [...(symbols.labels.get(label[1].toLowerCase())?.rows.values() ?? [])].map((r) => ({ label: r.key, kind: 'value', detail: r.text, help: r.comment || undefined }));
  }
  const unit = symbols.units.find((u) => u.id === file);
  const scene = new Scene(compilation, file, text);
  const quoted = scene.tokens.find((t) => t.kind === 'str' && t.start < offset && offset <= t.end);
  if (quoted && (offset < quoted.end || !/^@?(["']).*\1$/s.test(text.slice(quoted.start, quoted.end)))) return [];
  const own = scene.classAt(offset) ?? [...symbols.classes.values()].find((c) => c.file === file);

  // The innermost variable comes last, and it wins.
  const locals = new Map<string, Suggestion & { type: Type }>();
  for (const local of [...(unit?.locals ?? [])].reverse()) {
    const key = local.name.toLowerCase();
    if (local.start <= offset && offset <= local.end && !locals.has(key)) {
      locals.set(key, { label: local.name, kind: 'variable', detail: typeName(local.type), type: local.type });
    }
  }

  if (/(^|[^\w])this\s*\.\s*\w*$/i.test(before)) return own ? members(own, false, true) : [];
  if (/(^|[^\w])\d[\w.]*$/.test(before)) return [];
  // The last word before the one that somebody is writing.
  const written = /\w*$/.exec(before)![0].length;
  const last = scene.before(offset - written);
  if (/::\s*\w*$/.test(before)) {
    const net = scene.netNameEnding(last - 1);
    return net?.type ? netMembers(net.type, true) : afterColons(symbols, scene.tokens[last - 1]?.word ?? '', file);
  }
  if (/\.\s*\w*$/.test(before)) {
    const net = scene.netNameEnding(last - 1);
    return net ? netChildren(net.type ?? net.text) : afterPoint(symbols, scene.valueAt(last - 1), file);
  }
  if (/#\w*$/.test(before)) {
    return [
      ...(unit?.ast.macros ?? []).map((label): Suggestion => ({ label, kind: 'macro', detail: 'macro' })),
      ...DIRECTIVES.map((label): Suggestion => ({ label, kind: 'keyword', detail: '' })),
    ];
  }

  const place = placeAt(scene, offset - written, last);
  const net = scene.netNameEnding(last);
  if (net?.type && !['new', 'as', 'is', 'using', '='].includes(scene.tokens[net.from - 1]?.word)) return [];
  const naming = newName(scene, last);
  if (naming) return naming;
  const words = SUPPORTED_KEYWORDS.map((label): Suggestion => ({ label, kind: 'keyword', detail: '', help: WORD_HELP[label]?.help }));
  // A new file can become a class, or a few statements without one.
  const snippets = SNIPPETS.filter((s) => s.place === place || (place === 'file' && s.place === 'statement')).map(({ label, detail, body }): Suggestion => ({ label, kind: 'snippet', detail, insert: body }));
  const types = [...typesOf(symbols), ...netNames(scene.usings)];
  if (place === 'member') return [...snippets, ...types, ...words.filter((w) => OUTSIDE.has(w.label))];
  return [
    ...snippets,
    ...[...locals.values()].map(({ type: _, ...local }) => local),
    ...(own ? [...members(own, false, true), ...members(own, true, true), ...ofForm(symbols, own)].filter((m) => m.kind === 'field' && !locals.has(m.label.toLowerCase())) : []),
    ...BUILTINS.filter((b) => !b.cls).map(ofBuiltin),
    ...types,
    ...words,
  ];
}

/** What the code of a form can use: the form itself, and for a class inside of it also the variables of the form. */
function ofForm(symbols: ProjectSymbols, own: ClassSymbol): Suggestion[] {
  const form = own.form ? own : symbols.classes.get(own.decl.outer?.toLowerCase() ?? '');
  if (!form?.form) return [];
  return [{ label: 'element', kind: 'field', detail: form.name, help: 'The form itself.' }, ...(form === own ? [] : members(form, false, true))];
}

const typesOf = (symbols: ProjectSymbols): Suggestion[] => [
  ...[...symbols.classes.values()].filter((c) => !c.decl.outer && !c.decl.pasted).map((c): Suggestion => ({ label: c.name, kind: 'class', detail: c.table?.view ? 'view' : c.table ? 'table' : 'class', help: c.table?.label || undefined })),
  ...BUSINESS_NAMES.filter((name) => !symbols.classes.has(name.toLowerCase())).map((label): Suggestion => ({ label, kind: 'class', detail: 'table' })),
  ...[...SYSTEM_CLASSES.values(), ...WRITTEN_CLASSES.values()].map((label): Suggestion => ({ label, kind: 'class', detail: 'class of the system' })),
  ...[...symbols.enums.values()].map((e): Suggestion => ({ label: e.name, kind: 'enum', detail: e.file ? 'enum' : 'enum of the system' })),
  ...EXTENDED.map((t): Suggestion => ({ label: t.name, kind: 'class', detail: typeName(t.type) })),
];

/** Words that can stand outside of the code of a method. */
const OUTSIDE = new Set([
  'abstract', 'anytype', 'boolean', 'class', 'const', 'container', 'date', 'delegate', 'extends', 'final', 'guid', 'implements', 'int', 'int64', 'interface', 'internal', 'private', 'protected', 'public', 'readonly', 'real', 'static',
  'str', 'timeofday', 'utcdatetime', 'void',
]);

/** Which snippets fit here. Nothing in the middle of a statement. */
function placeAt(scene: Scene, offset: number, last: number): Snippet['place'] | undefined {
  const before = scene.tokens[last]?.word;
  const cls = scene.classAt(offset);
  if (cls && offset > cls.decl.nameEnd) {
    let depth = 0;
    for (let i = last; i >= 0 && scene.tokens[i].start > cls.decl.nameEnd; i--) depth += scene.tokens[i].word === '{' ? 1 : scene.tokens[i].word === '}' ? -1 : 0;
    if (depth === 1) return 'member';
    if (depth < 1) return undefined;
  } else if (last < 0) return scene.tokens.length < 3 ? 'file' : 'statement';
  return last < 0 || [';', '{', '}', ')', 'else', ':'].includes(before) ? 'statement' : undefined;
}

/** Behind a type comes a new name. Nothing that exists fits there, but a table variable is mostly named like its table. */
function newName(scene: Scene, last: number): Suggestion[] | undefined {
  const [before, token] = [scene.tokens[last - 1]?.word, scene.tokens[last]];
  if (token?.kind !== 'id' || ['new', 'as', 'is', '.', '::', 'extends', 'implements', 'from', 'join', 'select', 'return'].includes(before)) return undefined;
  const type = scene.typeNamed(token.word);
  if (!type || scene.tokens[last + 1]?.word === '(') return undefined;
  const { text } = token;
  const name = text[0].toLowerCase() + text.slice(1);
  return name === text || type.type?.k !== 'record' ? [] : [{ label: name, kind: 'variable', detail: `a variable for ${text}` }];
}
