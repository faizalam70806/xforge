// Finds out which classes belong together and checks the rules between them.

import type { Expr, MethodDecl, Stmt } from './ast.ts';
import { BUILTINS, builtinSignature, memberIndex, SYSTEM_CLASSES } from './builtins.ts';
import { findType } from './clr/check.ts';
import { sameParameters, type FileUnit, type ProjectSymbols } from './checker.ts';
import {
  ancestors, attributeFlag, EXTENDABLE, findAttribute, findMethod, nameArgument, originalMethod, systemAttribute, systemMember, type ClassSymbol, type Found,
} from './classes.ts';
import { extendedPart } from './forms.ts';
import { endOfLine, RELATION, relationOf } from './tables.ts';
import { sameType, typeName, type Type } from './types.ts';
import { checkPeriods } from './periods.ts';
import { isSystemFile } from './system/files.ts';
import { checkViews, linkViews } from './views.ts';

interface Entry {
  cls: ClassSymbol;
  unit: FileUnit;
}

function entries(symbols: ProjectSymbols): Entry[] {
  return [...symbols.classes.values()].map((cls) => ({ cls, unit: symbols.units.find((u) => u.id === cls.file)! }));
}

/** Only the parts of a form file extend these. */
const FORM_PARTS = /^(xFormRun|Form(Run|Design|DataSource|DataObject|Control|ButtonControl|(DataSource|Control)?EventArgs))$/i;

const missing = (what: string): string => `The ${what} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.`;

/** Reads extends, implements and [ExtensionOf]. */
export function linkClasses(symbols: ProjectSymbols): void {
  const all = entries(symbols);
  for (const { cls, unit } of all) {
    const { decl } = cls;
    const { bag } = unit;
    const { base, interfaces } = decl;
    const common = symbols.classes.get('common');
    if (cls.table) {
      if (cls === common) cls.system = 'Common';
      else cls.base = baseTable(symbols, unit, cls) ?? common;
    } else if (base && symbols.classes.get(base.name.toLowerCase())?.table) {
      bag.add('name', `${base.name} is a table, so a class cannot extend it. Make a table file for a new table.`, base.start, base.end);
    } else if (base) {
      const found = symbols.classes.get(base.name.toLowerCase());
      const system = SYSTEM_CLASSES.get(base.name.toLowerCase());
      const report = (message: string): void => bag.add('name', message, base.start, base.end);
      if (!found) {
        const net = findType(base.name, unit.ast.usings);
        if (net ?? base.name.includes('.')) bag.unsupported(`a class of X++ that extends ${net ?? base.name} of .NET`, base.start, base.end);
        else if (!system) bag.add('unknown', missing(`class ${base.name}`), base.start, base.end);
        else if (!EXTENDABLE.has(system.toLowerCase()) || decl.isInterface) bag.unsupported(`extends ${system}`, base.start, base.end);
        else cls.system = system;
      } else {
        unit.uses.add(found.file);
        const part = FORM_PARTS.test(found.name) && isSystemFile(found.file) && !base.isHidden && !isSystemFile(unit.id);
        if (part) report(found.name.toLowerCase() === 'formrun' ? 'A form needs a file of its own kind. Make one with New form.' : `A class cannot extend ${found.name}. Put it inside of a form file.`);
        if (found.decl.isInterface !== decl.isInterface) {
          report(decl.isInterface ? `${found.name} is a class. An interface extends another interface.` : `${found.name} is an interface. Use implements.`);
        } else if (found.decl.modifiers.includes('final')) report(`${found.name} is final, so no class can extend it.`);
        else if (decl.isInterface) cls.interfaces.push(found);
        else cls.base = found;
      }
    }
    for (const ref of interfaces) {
      const found = symbols.classes.get(ref.name.toLowerCase());
      const net = found ? undefined : findType(ref.name, unit.ast.usings);
      if (net === 'System.IDisposable') cls.isDisposable = true;
      else if (net ?? ref.name.includes('.')) bag.unsupported(`a class of X++ that implements ${net ?? ref.name}`, ref.start, ref.end);
      else if (!found) bag.add('unknown', missing(`interface ${ref.name}`), ref.start, ref.end);
      else if (!found.decl.isInterface) bag.add('name', `${found.name} is a class, not an interface. Use extends.`, ref.start, ref.end);
      else {
        unit.uses.add(found.file);
        cls.interfaces.push(found);
      }
    }
    extension(symbols, cls, unit);
  }
  for (const { cls, unit } of all) breakCircle(cls, unit);
  for (const { cls } of all) if (cls.table && cls.name !== 'Common') inherit(cls, symbols);
  linkViews(symbols);
  for (const { cls } of all) {
    let top = cls;
    while (top.base) top = top.base;
    cls.system = top.system;
  }
  for (const { cls, unit } of all) {
    const { decl } = cls;
    // Without this, a program could use an object whose extensions it does not know.
    for (const other of cls.extensions) unit.uses.add(other.file);
    const isStatic = decl.modifiers.includes('static');
    if (isStatic && /_Extension$/i.test(decl.name)) {
      for (const [name, method] of cls.methods) {
        // Learn, "Classes and methods": every method of a static extension class is static.
        if (!method.modifiers.includes('static')) unit.bag.add('name', `${decl.name} is a static class with extension methods, so ${method.name} must be static.`, method.nameStart, method.nameEnd);
        const open = method.modifiers.includes('static') && !method.modifiers.some((w) => w === 'private' || w === 'protected');
        if (open && method.params.length) symbols.staticExtensions.set(name, [...(symbols.staticExtensions.get(name) ?? []), { method, owner: cls }]);
      }
    }
  }
}

function breakCircle(cls: ClassSymbol, unit: FileUnit): void {
  const seen = new Set<ClassSymbol>([cls]);
  const ref = cls.decl.base;
  const visit = (c: ClassSymbol): boolean => [c.base, ...c.interfaces].some((above) => above !== undefined && (above === cls || (!seen.has(above) && (seen.add(above), visit(above)))));
  if (!visit(cls)) return;
  if (ref) unit.bag.add('name', `${cls.name} extends itself in a circle.`, ref.start, ref.end);
  else if (cls.table) aboutTable(unit, `${cls.name} extends itself in a circle.`);
  cls.base = undefined;
  cls.interfaces = [];
}

/** A mistake in the settings of a table. */
function aboutTable({ bag, table }: FileUnit, message: string): void {
  bag.add('name', message, table!.settingsAt, endOfLine(bag.file.text, table!.settingsAt));
}

/** The table that this one extends. Rules and names are those of the walkthrough "Creating Base and Derived Tables". */
function baseTable(symbols: ProjectSymbols, unit: FileUnit, cls: ClassSymbol): ClassSymbol | undefined {
  const name = unit.table!.extends;
  if (!name || name.toLowerCase() === 'common') return undefined;
  const found = symbols.classes.get(name.toLowerCase());
  if (!found?.table) {
    aboutTable(unit, found ? `${found.name} is a class, so the table ${cls.name} cannot extend it.` : missing(`table ${name}`));
    return undefined;
  }
  if (found.table.view) {
    aboutTable(unit, `${found.name} is a view, so the table ${cls.name} cannot extend it.`);
    return undefined;
  }
  if (found.table.practice && !relationOf(found.table)) {
    aboutTable(unit, `The practice table ${found.name} lets no other table extend it. Make two tables of your own.`);
    return undefined;
  }
  return found;
}

/** What a table has from the one that it extends. A program that knows one table of an inheritance needs all of them, because the rows are together. */
function inherit(cls: ClassSymbol, symbols: ProjectSymbols): void {
  cls.base ??= symbols.classes.get('common');
  if (!cls.base?.base) return;
  const unitOf = (c: ClassSymbol): FileUnit => symbols.units.find((u) => u.id === c.file)!;
  let root = cls.base;
  while (root.base!.base) root = root.base!;
  const { type, company, created, modified } = root.table!;
  cls.table = { ...cls.table!, type, company, created, modified };
  for (const c of [cls, cls.base, root]) c.isInherited = true;
  unitOf(cls).uses.add(root.file).add(cls.base.file);
  unitOf(root).uses.add(cls.file);
  const relation = relationOf(root.table!);
  if (!relation) aboutTable(unitOf(cls), `${root.name} needs a field ${RELATION} of the type int64 before ${cls.name} can extend it. It keeps to which table a row belongs.`);
  else if (relation.type.toLowerCase() !== 'int64') aboutTable(unitOf(cls), `The field ${relation.name} of ${root.name} must have the type int64. It keeps to which table a row belongs.`);
  if (type !== 'Regular') unitOf(cls).bag.unsupported('a temporary table that another one extends', cls.table.settingsAt, endOfLine(unitOf(cls).bag.file.text, cls.table.settingsAt));
}

/** [ExtensionOf(classStr(Name))] */
function extension(symbols: ProjectSymbols, cls: ClassSymbol, { bag, uses }: FileUnit): void {
  const { decl } = cls;
  const attribute = findAttribute(decl.attributes, 'ExtensionOf');
  if (!attribute) return;
  const target = nameArgument(attribute.args[0]);
  const at = attribute.args[0] ?? attribute;
  if (!target) return bag.add('syntax', 'ExtensionOf needs the name of a class, such as ExtensionOf(classStr(Shop)).', at.start, at.end);
  const isForm = target.by === 'formstr';
  const part = extendedPart(decl);
  if (target.by !== 'classstr' && target.by !== 'tablestr' && !isForm && !part) return bag.unsupported(`ExtensionOf(${target.by}(...))`, at.start, at.end);
  if (!decl.modifiers.includes('final')) bag.add('name', 'A class with ExtensionOf must be final.', decl.nameStart, decl.nameEnd);
  if (!/_Extension$/i.test(decl.name)) bag.add('name', 'The name of a class with ExtensionOf must end with _Extension.', decl.nameStart, decl.nameEnd);
  if (decl.base) bag.add('name', 'A class with ExtensionOf cannot extend another class.', decl.base.start, decl.base.end);
  if (isForm || part) {
    const form = symbols.classes.get(target.name.toLowerCase());
    if (!form?.form) return bag.add('unknown', missing(`form ${target.name}`), at.start, at.end);
    uses.add(form.file);
    const extended = part ? symbols.classes.get(part) : form;
    if (!extended) return bag.add('name', `The form ${form.name} has no ${target.by === 'formcontrolstr' ? 'button' : 'data source'} ${nameArgument(attribute.args[0], 1)!.name}.`, at.start, at.end);
    cls.target = extended;
    extended.extensions.push(cls);
    return;
  }
  const found = symbols.classes.get(target.name.toLowerCase());
  const kind = target.by === 'tablestr' ? 'table' : 'class';
  if (found && Boolean(found.table) !== (kind === 'table')) {
    return bag.add('name', `${found.name} is a ${found.table ? 'table. Use tableStr' : 'class. Use classStr'}(${found.name}).`, at.start, at.end);
  }
  if (found) {
    uses.add(found.file);
    if (found.name === 'Common') return bag.unsupported('an extension of Common', at.start, at.end);
    if (found.table && decl.fields.length) return bag.unsupported('variables in an extension of a table', decl.fields[0].start, decl.fields[0].end);
    if (found === cls || found.decl.attributes.some((a) => systemAttribute(a.name) === 'ExtensionOf')) {
      return bag.add('name', `${found.name} is an extension itself.`, at.start, at.end);
    }
    if (found.decl.isInterface) return bag.unsupported('an extension of an interface', at.start, at.end);
    cls.target = found;
    found.extensions.push(cls);
    return;
  }
  const system = SYSTEM_CLASSES.get(target.name.toLowerCase());
  if (!system || kind === 'table') return bag.add('unknown', missing(`${kind} ${target.name}`), at.start, at.end);
  if (decl.fields.length) return bag.unsupported(`variables in an extension of ${system}`, decl.fields[0].start, decl.fields[0].end);
  cls.systemTarget = system;
  const key = system.toLowerCase();
  symbols.systemExtensions.set(key, [...(symbols.systemExtensions.get(key) ?? []), cls]);
}

const LEVEL = ['private', 'protected', 'public'];

/** How far a method can be seen. Without a word it is public. */
function level(m: MethodDecl): number {
  return m.modifiers.includes('internal') ? 2 : LEVEL.indexOf(m.modifiers.find((w) => LEVEL.includes(w)) ?? 'public');
}

/** The rules between a class and the ones it belongs to. The signatures are known here, the code is not checked yet. */
export function checkMembers(symbols: ProjectSymbols): void {
  checkViews(symbols);
  checkPeriods(symbols);
  for (const { cls, unit } of entries(symbols)) {
    const { decl, name } = cls;
    const { bag } = unit;
    const isAbstract = decl.modifiers.includes('abstract');
    if (isAbstract && decl.modifiers.includes('final')) bag.add('name', `${name} cannot be abstract and final.`, decl.nameStart, decl.nameEnd);
    attributes(symbols, unit, decl.attributes);
    for (const field of decl.fields) attributes(symbols, unit, field.attributes);

    for (const method of decl.methods) {
      const report = (message: string): void => bag.add('name', message, method.nameStart, method.nameEnd);
      const key = method.name.toLowerCase();
      attributes(symbols, unit, method.attributes, cls.fields);
      subscribe(symbols, unit, cls, method);
      if (method.modifiers.includes('abstract')) {
        if (!isAbstract) report(`${method.name} is abstract, so the class ${name} must be abstract too.`);
        if (method.modifiers.some((w) => w === 'static' || w === 'final' || w === 'private')) report(`An abstract method cannot be static, final or private.`);
      }
      if (key === 'typenew' && (!method.modifiers.includes('static') || method.params.length)) report('typeNew must be static and have no parameters.');
      if (key === 'new') {
        if (method.modifiers.includes('static')) report('new cannot be static.');
        if ((cls.target || cls.systemTarget) && (method.params.length || method.body.length)) {
          bag.unsupported('code or parameters in the method new of an extension', method.nameStart, method.nameEnd);
        }
        continue;
      }
      if (cls.target) wrapper(cls, method, unit);
      else if (cls.systemTarget) {
        if (memberIndex(cls.systemTarget.toLowerCase(), key) !== undefined) bag.unsupported(`wrapping a method of ${cls.systemTarget}`, method.nameStart, method.nameEnd);
      } else override(cls, method, unit);
    }
    if (!decl.isInterface && !isAbstract && !cls.target) complete(cls, unit);
  }
}

function differences(method: MethodDecl, other: Found): string | undefined {
  const [mine, theirs] = [method.info!, other.method.info!];
  const title = `${other.owner.name}.${other.method.name}`;
  if (mine.self !== theirs.self) return `${title} is ${theirs.self ? 'not static' : 'static'}, so this method must be the same.`;
  if (!sameParameters(method, other.method)) return `${method.name} needs the same parameters as ${title}.`;
  if (!sameType(mine.returns, theirs.returns) && mine.returns.k !== 'error' && theirs.returns.k !== 'error') return `${method.name} must return the same type as ${title}: ${typeName(theirs.returns)}.`;
  return undefined;
}

function override(cls: ClassSymbol, method: MethodDecl, { bag }: FileUnit): void {
  const report = (message: string): void => bag.add('name', message, method.nameStart, method.nameEnd);
  const other = cls.base && originalMethod(cls.base, method.name);
  if (!other) return likeSystem(cls.system, method, report);
  const { method: above, owner } = other;
  if (above.modifiers.includes('private')) return bag.unsupported(`a method with the name of a private method of ${owner.name}`, method.nameStart, method.nameEnd);
  // Each class has its own static methods.
  if (!method.info!.self && !above.info!.self) return;
  if (above.modifiers.includes('final')) return report(`${owner.name}.${above.name} is final, so ${cls.name} cannot replace it.`);
  const problem = differences(method, other);
  if (problem) return report(problem);
  if (level(method) < level(above)) report(`${method.name} must be ${LEVEL[level(above)]}, as in ${owner.name}.`);
}

/** A method such as insert replaces the one of the system only with the same parameters. */
function likeSystem(system: string, method: MethodDecl, report: (message: string) => void): void {
  const index = system === 'Object' ? undefined : systemMember(system, method.name);
  if (index === undefined || !BUILTINS[index].instance) return;
  const { params, returns, name } = BUILTINS[index];
  const info = method.info!;
  const title = `${system}.${name}`;
  const same = (a: Type | undefined, b: Type): boolean => a === undefined || sameType(a, b) || b.k === 'error';
  if (!info.self) return report(`${title} is not static, so this method must be the same.`);
  if (info.params.length !== params.length || !params.every((p, i) => same(p.type, info.params[i]))) {
    return report(`${method.name} needs the same parameters as ${title}: ${builtinSignature(BUILTINS[index])}.`);
  }
  if (typeof returns !== 'function' && !same(returns, info.returns)) report(`${method.name} must return the same type as ${title}: ${typeName(returns)}.`);
}

/** Every method of an interface and every abstract method needs code. */
function complete(cls: ClassSymbol, { bag }: FileUnit): void {
  const { decl } = cls;
  const lacks = (what: string): void => bag.add('name', `${cls.name} needs the method ${what}.`, decl.nameStart, decl.nameEnd);
  for (const above of ancestors(cls).slice(1)) {
    for (const [key, method] of above.methods) {
      if (above.decl.isInterface) {
        const found = originalMethod(cls, key);
        if (!found) return lacks(`${method.name} of the interface ${above.name}`);
        const problem = differences(found.method, { method, owner: above });
        const { nameStart, nameEnd } = found.owner === cls ? found.method : decl;
        if (problem) bag.add('name', problem, nameStart, nameEnd);
        else if (level(found.method) < 2) bag.add('name', `${method.name} must be public, because it belongs to the interface ${above.name}.`, nameStart, nameEnd);
      } else if (method.modifiers.includes('abstract') && findMethod(cls, key)?.method.modifiers.includes('abstract')) {
        return lacks(`${method.name}, which is abstract in ${above.name}`);
      }
    }
  }
}

/** A method of an extension that has the name of one of the extended class. */
function wrapper(cls: ClassSymbol, method: MethodDecl, { bag }: FileUnit): void {
  const report = (message: string): void => bag.add('name', message, method.nameStart, method.nameEnd);
  const other = originalMethod(cls.target!, method.name);
  if ((!other || other.owner.target) && cls.target!.table && systemMember('Common', method.name) !== undefined) {
    likeSystem('Common', method, report);
    return callsNext(method, bag);
  }
  if (!other || other.owner.target) {
    const twin = other && other.owner !== cls && other.method.info!.self === method.info!.self;
    if (twin && level(method) > 0) bag.unsupported(`the same new method in two extensions of ${cls.target!.name}`, method.nameStart, method.nameEnd);
    return;
  }
  const { method: above, owner } = other;
  const title = `${owner.name}.${above.name}`;
  if (level(above) === 0) return report(`${title} is private, so an extension cannot wrap it.`);
  // Microsoft's page: such a wrapper compiles, but nothing calls it.
  if (owner.decl.outer && findMethod(owner.base!, method.name) === undefined) return bag.unsupported(`Chain of Command for ${above.name}, which the form itself has added to ${owner.name}. Dynamics 365 does not run such a method either`, method.nameStart, method.nameEnd);
  if (cls.target!.form && method.info!.self !== 1) return bag.unsupported('Chain of Command for a static method of a form', method.nameStart, method.nameEnd);
  const wrappable = attributeFlag(above.attributes, 'Wrappable');
  if (wrappable === false || attributeFlag(above.attributes, 'Hookable') === false) return report(`${title} does not allow to be wrapped.`);
  if (above.modifiers.includes('final') && wrappable !== true) return report(`${title} is final, so an extension cannot wrap it.`);
  const problem = differences(method, other);
  if (problem) return report(problem);
  const value = method.params.find((p) => p.init);
  // The reference: the wrapper must not repeat the default value.
  if (value) return bag.add('name', `Leave out the default value of ${value.name}. ${title} has it already.`, value.start, value.end);
  method.info!.wraps = above;
  if (!findAttribute(above.attributes, 'Replaceable')) callsNext(method, bag);
}

/** The reference: a wrapper always calls next, and not inside of an if, a loop or a logical expression. */
function callsNext(method: MethodDecl, bag: FileUnit['bag']): void {
  let found = 0;
  let left = false;
  const misplaced = (e: { start: number; end: number }, where: string): void => bag.add('syntax', `next must always run, so it cannot stand ${where}.`, e.start, e.end);
  const look = (node: unknown, where: string): void => {
    if (Array.isArray(node)) return node.forEach((n) => look(n, where));
    if (typeof node !== 'object' || node === null || !('k' in node)) {
      if (typeof node === 'object' && node !== null) for (const value of Object.values(node)) look(value, where);
      return;
    }
    const e = node as Expr | Stmt;
    if (e.k === 'next') {
      found++;
      if (where) misplaced(e, where);
      else if (left) misplaced(e, 'behind a return');
    }
    let inner = where;
    if (e.k === 'if' || e.k === 'switch') inner = 'inside of an if or a switch';
    else if (e.k === 'while' || e.k === 'doWhile' || e.k === 'for') inner = 'inside of a loop';
    else if (e.k === 'conditional' || (e.k === 'binary' && (e.op === '&&' || e.op === '||'))) inner = 'inside of a logical expression';
    for (const [key, value] of Object.entries(e)) if (key !== 'type' && key !== 'info') look(value, inner);
    if (e.k === 'return') left = true;
  };
  look(method.body, '');
  if (!found) bag.add('name', `This method wraps ${method.name}, so it must call next ${method.name}(...).`, method.nameStart, method.nameEnd);
}

function attributes(symbols: ProjectSymbols, { bag, uses }: FileUnit, list: MethodDecl['attributes'], fields?: ClassSymbol['fields']): void {
  for (const a of list) {
    // Learn, "Attribute classes": the values are literals, because the compiler stores them and makes no object.
    for (const v of a.args) {
      const field = v.k === 'name' ? fields?.get(v.name.toLowerCase()) : undefined;
      if (field && !field.decl.modifiers.includes('const')) bag.add('type', `An attribute takes fixed values, and ${field.name} is a variable.`, v.start, v.end);
    }
    if (systemAttribute(a.name)) continue;
    const key = a.name.toLowerCase();
    const cls = symbols.classes.get(key) ?? symbols.classes.get(`${key}attribute`);
    if (!cls) {
      if (/^form\w*eventhandler$/.test(key)) bag.unsupported(`${a.name}. The events of forms, data sources and buttons work`, a.start, a.end);
      else if (/^form(attribute)?$/.test(key)) bag.add('name', 'A form needs a file of its own kind. Make one with New form.', a.start, a.end);
      else bag.add('unknown', missing(`attribute ${a.name}`), a.start, a.end);
    } else {
      uses.add(cls.file);
      if (cls.system !== 'SysAttribute') bag.add('type', `${cls.name} is not an attribute, because it does not extend SysAttribute.`, a.start, a.end);
    }
  }
}

/** [SubscribesTo(classStr(Shop), delegateStr(Shop, sold))] */
function subscribe(symbols: ProjectSymbols, unit: FileUnit, cls: ClassSymbol, method: MethodDecl): void {
  const attribute = findAttribute(method.attributes, 'SubscribesTo');
  if (!attribute) return;
  const { bag } = unit;
  const report = (message: string): void => bag.add('name', message, attribute.start, attribute.end);
  const [where, what] = attribute.args;
  const target = nameArgument(where);
  const event = nameArgument(what, 1);
  if (target?.by !== 'classstr' || event?.by !== 'delegatestr') return report('SubscribesTo needs classStr(Shop) and delegateStr(Shop, sold).');
  const owner = symbols.classes.get(target.name.toLowerCase());
  if (!owner) return bag.add('unknown', missing(`class ${target.name}`), where.start, where.end);
  const delegate = originalMethod(owner, event.name)?.method;
  if (!delegate?.isDelegate) return report(`The class ${owner.name} has no delegate ${event.name}.`);
  if (method.info!.self) return report('A method with SubscribesTo must be static.');
  if (!sameParameters(delegate, method)) return report(`${method.name} needs the same parameters as the delegate ${delegate.name}.`);
  delegate.info!.handlers!.push(method);
  // Whoever uses the class with the delegate also runs this file.
  symbols.units.find((u) => u.id === owner.file)!.uses.add(cls.file);
}
