// Smaller classes of the system: Args, what reads the model, the cache of a session and text.

import { FIRST_CLASS, FIRST_ENUM, systemClassOf } from '../ids.ts';
import {
  compareText, enumInfo, enumLabel, enumNumber, Invoke, prefixes, RunError, sameContainer, there, unsupported, type Box, type Con, type Context, type Obj, type Value,
} from '../runtime.ts';
import type { Program } from '../bytecode.ts';
import { newRecord } from '../data/store.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import { params, type Builtin, type BuiltinParameter } from './builtin.ts';
import type { EnumInfo } from '../enums.ts';

export const VOID: Type = { k: 'void' };
const OBJECT: Type = { k: 'class', name: 'Object' };
const COMMON: Type = { k: 'record', name: 'Common', cls: -1 };
export const classType = (name: string): Type => ({ k: 'class', name });

/** The objects behind appl, infolog and classfactory are always there and have no variables. */
const SINGLE = new Set(['Application', 'Info', 'ClassFactory']);

/** A method of an object. Its variables are in f. */
export function method(
  cls: string, name: string, list: BuiltinParameter[], returns: Type, help: string, run: (f: Value[], args: Value[], context: Context) => Value,
): Builtin {
  return { name, cls, instance: true, params: list, returns, help, elements: true, run: ([self, ...args], context) => run(SINGLE.has(cls) ? [] : there(self).f, args, context) };
}

export function create(cls: string, list: BuiltinParameter[], help: string, run: (args: Value[], context: Context) => Value[]): Builtin {
  return { name: 'new', cls, params: list, returns: classType(cls), help, elements: true, run: (args, context) => ({ cls, f: run(args, context) }) };
}

/** A method that gives a value back and, with a value in the call, keeps that one from now on. */
function parm(cls: string, name: string, at: number, type: Type, help: string): Builtin {
  return method(cls, name, [{ name: '_value', type, optional: true }], type, help, (f, [v]) => (v === undefined ? f[at] : (f[at] = v)));
}

// ---- Args: parm, the value and enum of parmEnum, parmObject, caller

const ARGS: Builtin[] = [
  create('Args', params(['_name?', STR]), 'Carries values to main or to a form. The name is that of the form.', ([name = '']) => ['', 0, null, null, name]),
  parm('Args', 'parm', 0, STR, 'A text for the called method.'),
  method('Args', 'parmEnum', [{ name: '_value', optional: true, onlyEnum: true }], INT, 'The value of an enum for the called method.', (f, [v], { program }) => {
    if (v !== undefined) f[1] = enumNumber(program, (v as Box).e!, (v as Box).v as number);
    return f[1];
  }),
  parm('Args', 'parmObject', 2, classType('Object'), 'An object for the called method.'),
  parm('Args', 'caller', 3, classType('Object'), 'The object that calls.'),
  method('Args', 'name', params(['_name?', STR]), STR, 'The name of the called form or class.', (f, [v]) => (v === undefined ? (f[4] ?? '') : (f[4] = v))),
  method('Args', 'record', [{ name: '_record', type: COMMON, optional: true }], COMMON, 'The record that the caller passes on. Run in the playground passes none.', (f, [v], { program }) => {
    if (v !== undefined) f[5] = v;
    return f[5] ?? newRecord(program, program.classes.findIndex((c) => c.table?.name === 'Common'));
  }),
  method('Args', 'dataset', [], INT, 'The number of the table of the record, or 0 without one.', (f, _, { program }) => (f[5] ? program.classes[(f[5] as Obj).cls as number].table!.id : 0)),
  method('Args', 'menuItemName', [], STR, 'The menu item that started the class. In the playground there is none.', () => ''),
];

// ---- DictEnum and DictClass

const byValue = (f: Value[], value: Value, context: Context): EnumInfo['elements'][number] =>
  theEnum(f, context).elements.find((e) => e.value === value && !e.numberUnknown) ?? unsupported(`DictEnum with the value ${value}`);

function theEnum(f: Value[], { program }: Context): EnumInfo {
  return enumInfo(program, f[0] as string);
}

function elementAt(f: Value[], index: Value, context: Context): EnumInfo['elements'][number] {
  return theEnum(f, context).elements[index as number] ?? unsupported(`DictEnum with the index ${index}`);
}

const DICTIONARY: Builtin[] = [
  create('DictEnum', params(['_enumId', INT]), 'Tells what an enum contains: new DictEnum(enumNum(NoYes)).', ([id], { program }) => {
    const name = Object.keys(program.enums)[(id as number) - FIRST_ENUM];
    return [name ?? unsupported(`new DictEnum for the number ${id}`)];
  }),
  method('DictEnum', 'name', [], STR, 'Gives the name of the enum.', (f, _, context) => theEnum(f, context).name),
  method('DictEnum', 'id', [], INT, 'Gives the number of the enum.', (f, _, { program }) => FIRST_ENUM + Object.keys(program.enums).indexOf(f[0] as string)),
  method('DictEnum', 'value2Symbol', params(['_value', INT]), STR, 'Gives the name of the element with a value.', (f, [v], context) => byValue(f, v, context).name),
  method('DictEnum', 'value2Label', params(['_value', INT]), STR, 'Gives the label of the element with a value.', (f, [v], context) => enumLabel(context.program, theEnum(f, context).name, byValue(f, v, context).value)),
  method('DictEnum', 'symbol2Value', params(['_symbol', STR]), INT, 'Gives the value of the element with a name.', (f, [name], context) => {
    const found = theEnum(f, context).elements.find((e) => e.name.toLowerCase() === (name as string).toLowerCase());
    return enumNumber(context.program, f[0] as string, found?.value ?? unsupported(`symbol2Value for ${name}, which is no element`));
  }),
  create('SysDictEnum', params(['_enumId', INT]), 'Tells what an enum contains: new SysDictEnum(enumNum(NoYes)).', ([id], { program }) =>
    [Object.keys(program.enums)[(id as number) - FIRST_ENUM] ?? unsupported(`new SysDictEnum for the number ${id}`)]),
  method('DictEnum', 'values', [], INT, 'Counts the elements.', (f, _, context) => theEnum(f, context).elements.length),
  method('DictEnum', 'index2Symbol', params(['_index', INT]), STR, 'Gives the name of an element. The first index is 0.', (f, [i], context) => elementAt(f, i, context).name),
  method('DictEnum', 'index2Label', params(['_index', INT]), STR, 'Gives the label of an element. The first index is 0.', (f, [i], context) =>
    enumLabel(context.program, theEnum(f, context).name, elementAt(f, i, context).value)),
  method('DictEnum', 'index2Value', params(['_index', INT]), INT, 'Gives the value of an element. The first index is 0.', (f, [i], context) =>
    enumNumber(context.program, f[0] as string, elementAt(f, i, context).value)),

  create('DictClass', params(['_classId', INT]), 'Calls static methods by their name: new DictClass(classNum(Shop)).', ([id]) => [id]),
  method('DictClass', 'name', [], STR, 'Gives the name of the class.', ([id], _, { program }) =>
    program.classes[(id as number) - FIRST_CLASS]?.name ?? systemClassOf(id as number) ?? unsupported(`DictClass for the number ${id}`)),
  {
    ...method('DictClass', 'callStatic', params(['_methodName', STR]), ANYTYPE, 'Runs a static method with this name.', ([id], [name, ...values], { program }) => {
      const cls = program.classes[(id as number) - FIRST_CLASS] ?? unsupported('DictClass.callStatic for a class of the system');
      const target = cls.statics[(name as string).toLowerCase()];
      if (target === undefined) throw new RunError(`The class ${cls.name} has no static method ${name}.`);
      throw new Invoke(target, values);
    }),
    variadic: true,
  },
  create('SysDictClass', params(['_classId', INT]), 'Tells about a class: new SysDictClass(classNum(Shop)).', ([id]) => [id]),
  method('DictClass', 'id', [], INT, 'Gives the number of the class.', ([id]) => id),
  method('DictClass', 'makeObject', [], OBJECT, 'Makes an object of the class.', ([id], _, { program }) => {
    const { name, about } = ownClass(id, program);
    throw new Invoke(about.make ?? unsupported(`makeObject for ${name}, whose constructor needs values or which is abstract`), []);
  }),
  {
    ...method('DictClass', 'callObject', [...params(['_methodName', STR]), { name: '_object', type: OBJECT }], ANYTYPE, 'Runs a method of an object with this name.', (_, [name, object, ...values], { program }) => {
      const { cls } = there(object);
      if (typeof cls !== 'number') return unsupported(`callObject for the class ${cls}`);
      const target = program.classes[cls].methods[(name as string).toLowerCase()];
      if (target === undefined) throw new RunError(`The class ${program.classes[cls].name} has no method ${name}.`);
      // Values that the call leaves out get their default inside of the method.
      throw new Invoke(target, [object, ...values]);
    }),
    variadic: true,
  },
  method('DictClass', 'extend', [], INT, 'Gives the number of the class that this one extends, or 0.', ([id], _, { program }) => {
    const { about } = ownClass(id, program);
    return about.base === undefined ? 0 : FIRST_CLASS + about.base;
  }),
  method('DictClass', 'isAbstract', [], BOOLEAN, 'Tells whether the class is abstract.', ([id], _, { program }) => ownClass(id, program).about.isAbstract),
  {
    name: 'isEqualOrSuperclass', cls: 'SysDictClass', params: params(['_classId', INT], ['_baseClassId', INT]), returns: BOOLEAN,
    help: 'Tells whether the first class is the second one, or comes from it.',
    run: ([id, base], { program }) => ownClass(id, program).kinds.includes(ownClass(base, program).name.toLowerCase()),
  },
  {
    name: 'isSuperclass', cls: 'SysDictClass', params: params(['_classId', INT], ['_baseClassId', INT]), returns: BOOLEAN,
    help: 'Tells whether the first class comes from the second one.',
    run: ([id, base], { program }) => id !== base && ownClass(id, program).kinds.includes(ownClass(base, program).name.toLowerCase()),
  },
];

function ownClass(id: Value, program: Program): Program['classes'][number] {
  return program.classes[(id as number) - FIRST_CLASS] ?? unsupported('this for a class of the system');
}

// ---- the session

const list = (v: Value): Value[] => (v as Con).items;
const OWNER: BuiltinParameter[] = [{ name: '_owner' }, { name: '_key' }];
const same = (a: Value, b: Value): boolean => typeof a === typeof b && (typeof a === 'string' || typeof a === 'number' ? a === b : unsupported('SysGlobalCache with other keys than texts and ints'));

function find(f: Value[], owner: Value, key: Value): number {
  return list(f[0]).findIndex((entry) => same(list(entry)[0], owner) && same(list(entry)[1], key));
}

function globalCache(cls: string): Builtin {
  return method(cls, 'globalCache', [], classType('SysGlobalCache'), 'Keeps values while the program runs.', (_, __, { state }) =>
    (state.shared.cache ??= { cls: 'SysGlobalCache', f: [{ items: [] }] }));
}

const objectCache = (_: Value[], __: Value[], { state }: Context): Obj => (state.shared.objectCache ??= { cls: 'SysGlobalObjectCache', f: [{ items: [] }] });

function entryAt(f: Value[], scope: Value, key: Value, program: Program): number {
  return list(f[0]).findIndex((entry) => compareText(list(entry)[0] as string, scope as string) === 0 && sameContainer(list(entry)[1] as Con, key as Con, program));
}

const SESSION: Builtin[] = [
  globalCache('Application'),
  globalCache('Info'),
  globalCache('ClassFactory'),
  method('SysGlobalCache', 'set', [...OWNER, { name: '_value' }], ANYTYPE, 'Keeps a value under an owner and a key.', (f, [owner, key, v]) => {
    const at = find(f, owner, key);
    if (at < 0) list(f[0]).push({ items: [owner, key, v] });
    else list(f[0])[at] = { items: [owner, key, v] };
    return v;
  }),
  method('SysGlobalCache', 'get', [...OWNER, { name: '_default', optional: true }], ANYTYPE, 'Gives the value back.', (f, [owner, key, other]) => {
    const at = find(f, owner, key);
    return at < 0 ? (other ?? unsupported('SysGlobalCache.get without a value and without a default')) : list(list(f[0])[at])[2];
  }),
  method('SysGlobalCache', 'isSet', OWNER, BOOLEAN, 'Tells whether there is a value.', (f, [owner, key]) => find(f, owner, key) >= 0),
  method('SysGlobalCache', 'remove', OWNER, BOOLEAN, 'Forgets a value.', (f, [owner, key]) => {
    const at = find(f, owner, key);
    if (at >= 0) list(f[0]).splice(at, 1);
    return at >= 0;
  }),
  create('xSession', [], 'The session of the user.', () => []),
  method('xSession', 'userId', [], STR, 'Gives the user. In the playground this is always Admin.', () => 'Admin'),
  {
    name: 'assert', cls: 'Debug', params: params(['_condition', BOOLEAN]), returns: VOID, help: 'Checks something that must always be true.',
    run: ([ok]) => (ok ? null : unsupported('Debug::assert with a condition that is false')),
  },
  {
    name: 'setPrefix', params: params(['_prefix', STR]), returns: INT, help: 'Puts a text in front of the messages, until the method ends.',
    run: ([text], { state }) => ((state.frames.at(-1)!.prefix = text as string), 0),
  },
  {
    name: 'getPrefix', params: [], returns: STR, help: 'Gives what setPrefix put in front of the messages, also in the calling methods.',
    run: (_, context) => prefixes(context).join('\t'),
  },
  method('ClassFactory', 'formRunClass', [{ name: '_args', type: classType('Args') }], classType('FormRun'), 'Makes the form that args.name names: args.name(formStr(MyForm)).', (_, [args], { program }) => {
    const open = program.classes.find((c) => c.name === 'FormRun')?.statics.playgroundopen;
    if (open === undefined || !program.classes.some((c) => c.form)) throw new RunError('This program knows no form. Write args.name(formStr(MyForm)) with the name of your form.');
    throw new Invoke(open, [args]);
  }),
  method('ClassFactory', 'globalObjectCache', [], classType('SysGlobalObjectCache'), 'Keeps containers while the program runs.', objectCache),
  { ...method('SysGlobalObjectCache', 'new', [], classType('SysGlobalObjectCache'), '', () => null), instance: false, help: 'Keeps containers while the program runs.', run: (_, context) => objectCache([], [], context) },
  method('SysGlobalObjectCache', 'insert', [...params(['_scope', STR], ['_key', CONTAINER], ['_value', CONTAINER])], VOID, 'Keeps a container under a scope and a key.', (f, [scope, key, v], { program }) => {
    const at = entryAt(f, scope, key, program);
    if (at >= 0) list(f[0]).splice(at, 1);
    list(f[0]).push({ items: [scope, key, v] });
    return null;
  }),
  method('SysGlobalObjectCache', 'find', params(['_scope', STR], ['_key', CONTAINER]), CONTAINER, 'Gives the container back, or conNull().', (f, [scope, key], { program }) => {
    const at = entryAt(f, scope, key, program);
    return at < 0 ? { items: [] } : list(list(f[0])[at])[2];
  }),
  method('SysGlobalObjectCache', 'remove', params(['_scope', STR], ['_key', CONTAINER]), VOID, 'Forgets a container.', (f, [scope, key], { program }) => {
    const at = entryAt(f, scope, key, program);
    if (at >= 0) list(f[0]).splice(at, 1);
    return null;
  }),
];

const TEXT_BUFFER: Builtin[] = [
  create('TextBuffer', [], 'Holds a long text.', () => ['']),
  method('TextBuffer', 'setText', params(['_text', STR]), VOID, 'Replaces the text.', (f, [t]) => ((f[0] = t), null)),
  method('TextBuffer', 'getText', [], STR, 'Gives the text.', (f) => f[0]),
  method('TextBuffer', 'size', [], INT, 'Counts the characters.', (f) => (f[0] as string).length),
];

export const OBJECTS: Builtin[] = [...ARGS, ...DICTIONARY, ...SESSION, ...TEXT_BUFFER];
