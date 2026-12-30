// How classes belong together: base classes, interfaces and extensions, and which method a call reaches.

import type { Attribute, ClassDecl, Expr, FieldDecl, MethodDecl } from './ast.ts';
import { memberIndex, SYSTEM_CLASSES } from './builtins.ts';
import { parentOf } from './ids.ts';
import type { FormInfo } from './forms.ts';
import type { IndexDesign, TableInfo } from './tables.ts';
import type { Type } from './types.ts';
import type { ViewLinks } from './views.ts';

export interface FieldSymbol {
  name: string;
  owner: ClassSymbol;
  decl: FieldDecl;
  type: Type;
  isStatic: boolean;
  isConst: boolean;
  /** Position in the object, or in the static fields of the program. */
  index: number;
}

export interface ClassSymbol {
  name: string;
  file: string;
  decl: ClassDecl;
  /** Position in the class table of the program. */
  index: number;
  methods: Map<string, MethodDecl>;
  fields: Map<string, FieldSymbol>;
  /** The class behind extends, when it belongs to the project. */
  base?: ClassSymbol;
  /** The class of the system that this one comes from in the end. */
  system: string;
  interfaces: ClassSymbol[];
  /** implements System.IDisposable */
  isDisposable?: boolean;
  /** For a class with [ExtensionOf]: what it extends, or the name of a class of the system. */
  target?: ClassSymbol;
  systemTarget?: string;
  /** The classes that extend this one with [ExtensionOf], in the order of the project. */
  extensions: ClassSymbol[];
  /** Variables of an object, with those of the base classes and extensions. */
  size: number;
  /** Calculates the start values that are not known before the program runs. */
  init?: MethodDecl;
  /** Those of objects and of static variables. */
  starters: MethodDecl[];
  /** Set for a table. Its fields are the variables, and Common is the base class unless it extends another table. */
  table?: TableInfo;
  /** Set for a form. */
  form?: FormInfo;
  /** For a view: the tables behind it and what it takes from them. */
  view?: ViewLinks;
  /** The table extends another one, or another one extends it. */
  isInherited?: boolean;
}

/** Classes of the system that a class of the project can extend. */
export const EXTENDABLE = new Set(['object', 'systestcase', 'sysattribute', 'common']);

/** The class of the system above another one. Everything else comes directly from Object. */
export function systemParent(name: string): string | undefined {
  const above = parentOf(name);
  if (above) return above;
  // Conformance pI28: a record has no method toString, so it is no object.
  return ['object', 'common'].includes(name.toLowerCase()) ? undefined : 'Object';
}

/** A method of a class of the system or of a class above it. */
export function systemMember(cls: string, name: string): number | undefined {
  for (let c: string | undefined = cls; c; c = systemParent(c)) {
    const index = memberIndex(c.toLowerCase(), name);
    if (index !== undefined) return index;
  }
  return undefined;
}

export interface Found {
  method: MethodDecl;
  owner: ClassSymbol;
}

/** The methods of one class with this name: first those that wrap it, then its own. */
function own(cls: ClassSymbol, key: string): Found[] {
  return [...cls.extensions, cls].flatMap((owner) => {
    const method = owner.methods.get(key);
    // The constructor of an extension belongs to the extension.
    return method && !(owner !== cls && key === 'new') ? [{ method, owner }] : [];
  });
}

/** The method that a call reaches when the object is exactly of this class. */
export function findMethod(cls: ClassSymbol, name: string): Found | undefined {
  const key = name.toLowerCase();
  for (let c: ClassSymbol | undefined = cls; c; c = c.base) {
    const [first] = own(c, key);
    if (first) return first;
  }
  return undefined;
}

/** The method behind all wrappers. It decides about parameters, default values and access. */
export function originalMethod(cls: ClassSymbol, name: string): Found | undefined {
  const key = name.toLowerCase();
  let extension: Found | undefined;
  for (let c: ClassSymbol | undefined = cls; c; c = c.base) {
    const found = c.methods.get(key);
    if (found) return { method: found, owner: c };
    extension = own(c, key).at(-1) ?? extension;
  }
  return extension;
}

/** What next(...) calls inside of a method of an extension. */
export function nextMethod(extension: ClassSymbol, name: string): Found | undefined {
  const target = extension.target!;
  const list = own(target, name.toLowerCase());
  const at = list.findIndex((f) => f.owner === extension);
  return list[at + 1] ?? (target.base && findMethod(target.base, name));
}

/** The indexes of a table and of those that it extends. */
export const tableIndexes = (cls: ClassSymbol): IndexDesign[] => [...(cls.base ? tableIndexes(cls.base) : []), ...(cls.table?.indexes ?? [])];

export function findField(cls: ClassSymbol, name: string): FieldSymbol | undefined {
  const key = name.toLowerCase();
  for (let c: ClassSymbol | undefined = cls; c; c = c.base) {
    const field = c.fields.get(key) ?? c.extensions.map((e) => e.fields.get(key)).find((f) => f);
    if (field) return field;
  }
  return undefined;
}

/** The class, its base classes and all interfaces. */
export function ancestors(cls: ClassSymbol): ClassSymbol[] {
  const list: ClassSymbol[] = [];
  const visit = (c: ClassSymbol): void => {
    if (list.includes(c)) return;
    list.push(c);
    if (c.base) visit(c.base);
    c.interfaces.forEach(visit);
  };
  visit(cls);
  return list;
}

export function derivesFrom(cls: ClassSymbol, other: ClassSymbol): boolean {
  return ancestors(cls).includes(other);
}

/** Gives each variable its place in the object: those of the base class come first. */
export function layout(classes: Iterable<ClassSymbol>): void {
  const done = new Set<ClassSymbol>();
  const place = (cls: ClassSymbol): void => {
    if (done.has(cls)) return;
    done.add(cls);
    if (cls.target) return place(cls.target);
    if (cls.base) place(cls.base);
    cls.size = cls.base?.size ?? 0;
    for (const part of [cls, ...cls.extensions]) {
      for (const field of part.fields.values()) if (!field.isStatic) field.index = cls.size++;
    }
  };
  for (const cls of classes) place(cls);
}

/** The variables of an object of this class, in their order. */
export function objectFields(cls: ClassSymbol): FieldSymbol[] {
  const own = [cls, ...cls.extensions].flatMap((c) => [...c.fields.values()].filter((f) => !f.isStatic));
  return cls.base ? [...objectFields(cls.base), ...own] : own;
}

/** The methods that calculate start values for an object of this class. */
export function initializers(cls: ClassSymbol): MethodDecl[] {
  const own = [cls, ...cls.extensions].flatMap((c) => c.init ?? []);
  return cls.base ? [...initializers(cls.base), ...own] : own;
}

/** The number of the function that runs for each method of an object of this class. */
export function dispatchTable(cls: ClassSymbol): Record<string, number> {
  const table: Record<string, number> = cls.base ? dispatchTable(cls.base) : {};
  for (const part of [cls, ...[...cls.extensions].reverse()]) {
    for (const [name, method] of part.methods) if (method.info!.self && name !== 'new' && !method.modifiers.includes('private')) table[name] = method.info!.index;
  }
  return table;
}

// ---- attributes

const ATTRIBUTES = new Map(
  [
    'DataContract', 'DataMember', 'DataCollection', 'SRSReportParameter', 'SRSReportDataSet', 'ExtensionOf', 'Hookable', 'Replaceable', 'SubscribesTo', 'SysEntryPoint', 'SysObsolete', 'SysTestMethod', 'Wrappable',
    'DataEventHandler', 'PreHandlerFor', 'PostHandlerFor', 'FormEventHandler', 'FormDataSourceEventHandler', 'FormControlEventHandler', 'SysOperationLabel', 'SysOperationHelpText', 'SysOperationDisplayOrder',
    // These say something to parts of F&O that the playground does not have, so they change nothing here.
    'SysClientCacheDataMethod', 'SysClientAccessibleDataMethod', 'SysObsoleteAttribute', 'SysTestTarget', 'SysTestGranularity', 'SysTestCategory', 'SysTestPriority', 'SuppressBPWarning', 'Hidden', 'SysCodeOwner',
  ].map(
    (name) => [name.toLowerCase(), name],
  ),
);

/** The name without its suffix, for an attribute of the system whose meaning is known. */
export function systemAttribute(name: string): string | undefined {
  return ATTRIBUTES.get(name.toLowerCase().replace(/attribute$/, ''));
}

export function findAttribute(list: Attribute[], name: string): Attribute | undefined {
  return list.find((a) => systemAttribute(a.name) === name);
}

/** The value of [Name(true)], or nothing without the attribute. */
export function attributeFlag(list: Attribute[], name: string): boolean | undefined {
  const value = findAttribute(list, name)?.args.at(-1);
  return value?.k === 'bool' ? value.value : undefined;
}

/** The name in classStr(Name), and the function around it. */
export function nameArgument(e: Expr | undefined, position = 0): { by: string; name: string } | undefined {
  const arg = e?.k === 'call' ? e.args[position] : undefined;
  return e?.k === 'call' && arg?.k === 'name' ? { by: e.name.toLowerCase(), name: arg.name } : undefined;
}

export function systemClass(name: string): string | undefined {
  return SYSTEM_CLASSES.get(name.toLowerCase());
}

/** Is this a class whose test methods Run starts? */
export function isTestClass(cls: ClassSymbol): boolean {
  return cls.system === 'SysTestCase' && !cls.decl.modifiers.includes('abstract');
}

export function testMethods(cls: ClassSymbol): MethodDecl[] {
  const inherited = cls.base ? testMethods(cls.base).filter((m) => !cls.methods.has(m.name.toLowerCase())) : [];
  const isTest = (m: MethodDecl): boolean =>
    m.info!.self === 1 && !m.params.length && !m.modifiers.some((w) => w === 'private' || w === 'protected') &&
    (/^test/i.test(m.name) || findAttribute(m.attributes, 'SysTestMethod') !== undefined);
  return [...inherited, ...[...cls.methods.values()].filter(isTest)];
}
