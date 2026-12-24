// Smaller classes of the system: Args, what reads the model, the cache of a session and text.

import { FIRST_CLASS, FIRST_ENUM, systemClassOf } from '../ids.ts';
import { enumInfo, enumNumber, Invoke, RunError, there, unsupported, type Box, type Con, type Context, type Value } from '../runtime.ts';
import { ANYTYPE, BOOLEAN, INT, STR, type Type } from '../types.ts';
import { params, type Builtin, type BuiltinParameter } from './builtin.ts';
import type { EnumInfo } from '../enums.ts';

export const VOID: Type = { k: 'void' };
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
  create('Args', params(['_name?', STR]), 'Carries values to main or to a form.', () => ['', 0, null, null]),
  parm('Args', 'parm', 0, STR, 'A text for the called method.'),
  method('Args', 'parmEnum', [{ name: '_value', optional: true, onlyEnum: true }], INT, 'The value of an enum for the called method.', (f, [v], { program }) => {
    if (v !== undefined) f[1] = enumNumber(program, (v as Box).e!, (v as Box).v as number);
    return f[1];
  }),
  parm('Args', 'parmObject', 2, classType('Object'), 'An object for the called method.'),
  parm('Args', 'caller', 3, classType('Object'), 'The object that calls.'),
];

// ---- DictEnum and DictClass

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
  method('DictEnum', 'values', [], INT, 'Counts the elements.', (f, _, context) => theEnum(f, context).elements.length),
  method('DictEnum', 'index2Symbol', params(['_index', INT]), STR, 'Gives the name of an element. The first index is 0.', (f, [i], context) => elementAt(f, i, context).name),
  method('DictEnum', 'index2Label', params(['_index', INT]), STR, 'Gives the label of an element. The first index is 0.', (f, [i], context) => elementAt(f, i, context).label),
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
];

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
    name: 'setPrefix', params: params(['_prefix', STR]), returns: VOID, help: 'Groups the next messages. The Infolog of the playground does not show the groups.',
    run: (_, { state }) => ((state.shared.prefix = true), null),
  },
];

const TEXT_BUFFER: Builtin[] = [
  create('TextBuffer', [], 'Holds a long text.', () => ['']),
  method('TextBuffer', 'setText', params(['_text', STR]), VOID, 'Replaces the text.', (f, [t]) => ((f[0] = t), null)),
  method('TextBuffer', 'getText', [], STR, 'Gives the text.', (f) => f[0]),
  method('TextBuffer', 'size', [], INT, 'Counts the characters.', (f) => (f[0] as string).length),
];

export const OBJECTS: Builtin[] = [...ARGS, ...DICTIONARY, ...SESSION, ...TEXT_BUFFER];
