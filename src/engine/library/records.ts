// What every record can do, and the classes that work with records and tables.

import {
  copyRecord, clearRecord, deleteRecord, fieldName, insertRecord, insertRecords, isTemporary, newRecord, prepareRows, realTable, tableOf, temporaryKey, updateRecord, visibleRows,
} from '../data/store.ts';
import type { Program } from '../bytecode.ts';
import { compareValues, fieldNumber, fieldType } from '../data/query.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { FIRST_CLASS, FIRST_ENUM, FIRST_EXTENDED, systemClassOf } from '../ids.ts';
import { className, fromAny, Invoke, isObj, isRec, RunError, say, there, toAny, truthOf, unsupported, type Con, type Context, type Obj, type Rec, type Value } from '../runtime.ts';
import { fieldAt, RECID, SYSTEM_FIELDS, type TableCode } from '../tables.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, EXTENDED, INT, INT64, STR, type Type } from '../types.ts';
import { inParts, params, type Builtin, type BuiltinParameter } from './builtin.ts';
import { create, method, VOID } from './objects.ts';

const UPDATE_MODE: Type = { k: 'enum', name: 'ValidTimeStateUpdate' };
const OBJECT: Type = { k: 'class', name: 'Object' };
const COMMON: Type = { k: 'record', name: 'Common', cls: -1 };

function record(name: string, list: BuiltinParameter[], returns: Builtin['returns'], help: string, run: (rec: Rec, args: Value[], context: Context) => Value): Builtin {
  return { name, cls: 'Common', instance: true, params: list, returns, help, elements: true, run: ([self, ...args], context) => run(self as Rec, args, context) };
}

/** For a method that returns nothing. */
const nothing = (run: (rec: Rec, args: Value[], context: Context) => void) => (rec: Rec, args: Value[], context: Context): Value => (run(rec, args, context), null);

/** These switch off something that the playground does not have. */
const skip = (name: string, what: string): Builtin => record(name, params(['_skip?', BOOLEAN]), BOOLEAN, `Switches off ${what}. The playground has none.`, (_, [on]) => (on ?? false));

/** The type of the record itself (conformance pH99). */
const own = ([self]: Type[]): Type => self;

/** Calls a method that the table can have its own version of. */
function call(rec: Rec, name: 'insert' | 'update', { program }: Context): never | undefined {
  const { methods, events } = program.classes[rec.cls as number];
  const target = methods[name] ?? events?.[name];
  if (target !== undefined) throw new Invoke(target, [rec]);
  return undefined;
}

/** The first change of a long table looks at all of its rows. */
const changing = (b: Builtin): Builtin => ({
  ...b,
  * steps(args, context) {
    yield* prepareRows(context, args[0] as Rec);
    return b.run(args, context);
  },
});

const RECORDS: Builtin[] = [
  changing(record('insert', [], VOID, 'Adds the record to its table.', nothing((rec, _, context) => insertRecord(context, rec)))),
  changing(record('doInsert', [], VOID, 'Adds the record without the method insert of the table.', nothing((rec, _, context) => insertRecord(context, rec)))),
  changing(record('update', [], VOID, 'Changes the record in its table. It needs select forupdate and a transaction.', nothing((rec, _, context) => updateRecord(context, rec)))),
  changing(record('doUpdate', [], VOID, 'Changes the record without the method update of the table.', nothing((rec, _, context) => updateRecord(context, rec)))),
  changing(record('delete', [], VOID, 'Deletes the record. It needs select forupdate and a transaction.', nothing((rec, _, context) => deleteRecord(context, rec)))),
  changing(record('doDelete', [], VOID, 'Deletes the record without the method delete of the table.', nothing((rec, _, context) => deleteRecord(context, rec)))),
  changing(record('write', [], VOID, 'Changes a record that is in the table, and adds one that is not.', nothing((rec, _, context) => {
    if (truthOf(rec)) call(rec, 'update', context) ?? updateRecord(context, rec);
    else call(rec, 'insert', context) ?? insertRecord(context, rec);
  }))),
  record('clear', [], VOID, 'Empties all fields.', nothing((rec, _, { program }) => clearRecord(program, rec))),
  record('data', [{ name: '_data', optional: true, type: COMMON }], own, 'Gives a copy of the record. With a record in ( ), it copies the values of that one.', (rec, [from], { program }) => {
    if (from === undefined) return copyRecord(rec);
    const other = from as Rec;
    if (other.cls !== rec.cls) unsupported(`data with a record of another table`);
    clearRecord(program, rec);
    rec.f = other.f.slice();
    return rec;
  }),
  record('orig', [], own, 'Gives the record as it was read.', (rec, _, { program }) => {
    const { orig } = rec.b;
    const copy = newRecord(program, rec.cls as number);
    if (orig) copy.f = orig.slice();
    return copy;
  }),
  record('RowCount', [], INT64, 'Counts the records that the last insert_recordset, update_recordset or delete_from changed.', (rec) =>
    rec.b.count === undefined ? unsupported('RowCount without insert_recordset, update_recordset or delete_from before it') : BigInt(rec.b.count)),
  record('selectForUpdate', params(['_forUpdate?', BOOLEAN]), BOOLEAN, 'Makes every select into this variable one for update.', (rec, [on]) => {
    if (on !== undefined) rec.b.forUpdate = on as boolean;
    return rec.b.forUpdate ?? false;
  }),

  record('setConnection', params(['_connection', OBJECT]), VOID, 'Gives this variable the connection of a UserConnection, so that its changes have a transaction of their own.', nothing((rec, [connection], { program, state }) => {
    const { cls, f } = there(connection) as Obj;
    const at = typeof cls === 'number' ? program.classes[cls].variables.findIndex((v) => v.name === 'playgroundLink') : -1;
    if (isTemporary(program, rec)) unsupported('setConnection for a temporary table');
    if (at < 0) unsupported('setConnection with something else than a UserConnection');
    if (!state.data.links[f[at] as string]) unsupported('a UserConnection after its finalize');
    rec.b.link = f[at] as string;
  })),

  record('reread', [], VOID, 'Reads the record again from its table.', nothing((rec, _, context) => {
    const row = visibleRows(context, rec).get(rec.f[RECID] as bigint);
    if (!row) unsupported('reread for a record that is not in its table');
    rec.f = row!.slice();
    rec.b.orig = row!.slice();
  })),
  record('disableCache', params(['_disable?', BOOLEAN]), BOOLEAN, 'Reads from the database, not from the cache. The playground has no cache.', (_, [on]) => (on ?? false)),
  record('selectLocked', params(['_locked?', BOOLEAN]), BOOLEAN, 'Says whether a select reads locked records. In the playground nobody else locks one.', (_, [on]) => (on ?? true)),
  record('concurrencyModel', [{ name: '_model', type: { k: 'enum', name: 'ConcurrencyModel' }, optional: true }], { k: 'enum', name: 'ConcurrencyModel' }, 'Says how a select for update locks. In the playground nobody else works with the tables.', (_, [model]) =>
    (model ?? SYSTEM_ENUM.ConcurrencyModel.Auto)),
  record('validTimeStateUpdateMode', [{ name: '_mode', type: UPDATE_MODE, optional: true }], UPDATE_MODE, 'Says what update does in a table with validity periods: correct the record, or close it and add a new one that starts now.', (rec, [mode], { program }) => {
    if (!realTable(program, rec).periods) unsupported('validTimeStateUpdateMode for a table without validity periods');
    if (mode !== undefined) rec.b.periodMode = mode as number;
    return rec.b.periodMode ?? SYSTEM_ENUM.ValidTimeStateUpdate.Correction;
  }),
  record('getFieldValue', params(['_fieldName', STR]), ANYTYPE, 'Gives the value of the field with this name.', (rec, [name], { program }) => {
    const { at, type } = named(rec, name, program);
    return toAny(rec.f[at], type);
  }),
  record('setFieldValue', [...params(['_fieldName', STR]), { name: '_value' }], VOID, 'Changes the field with this name.', nothing((rec, [name, v], { program }) => {
    const { at, type } = named(rec, name, program);
    if (at < SYSTEM_FIELDS.length) unsupported(`a value for the field ${name}, which the system fills`);
    rec.f[at] = fromAny(v, type, program);
  })),
  {
    ...record('playgroundRaw', params(['_name', STR]), ANYTYPE, 'Runs a method of the system without its events.', (rec, [name, ...args], context) =>
      raw(name as string).run([rec, ...args], { ...context, state: context.state, isRaw: true })),
    variadic: true,
  },

  record('validateWrite', [], BOOLEAN, 'Tells whether all mandatory fields have a value.', (rec, _, context) => {
    let ok = true;
    for (const [i, field] of realTable(context.program, rec).fields.entries()) {
      if (!field.mandatory || truthOf(rec.f[SYSTEM_FIELDS.length + i])) continue;
      say(context, 'warning', `The field ${field.label} needs a value.`);
      ok = false;
    }
    return ok;
  }),
  record('validateField', params(['_fieldIdToCheck', INT]), BOOLEAN, 'Checks one field. It is true unless the table has its own version.', (rec, [id], { program }) => (fieldNumber(realTable(program, rec), id), true)),
  record('validateDelete', [], BOOLEAN, 'Tells whether the record can be deleted. It is true unless the table has its own version.', () => true),
  record('initValue', [], VOID, 'Gives a new record its start values. It does nothing unless the table has its own version.', () => null),
  record('modifiedField', params(['_fieldId', INT]), VOID, 'Runs after a field changed in a form. It does nothing unless the table has its own version.', () => null),

  record('isTmp', [], BOOLEAN, 'Tells whether the rows of this variable are temporary.', (rec, _, { program }) => {
    const { type } = realTable(program, rec);
    return type === 'TempDB' ? unsupported('isTmp for a TempDB table. Use isTempDb') : type === 'InMemory' || isTemporary(program, rec);
  }),
  record('isTempDb', [], BOOLEAN, 'Tells whether the table is of the type TempDB.', (rec, _, { program }) => realTable(program, rec).type === 'TempDB'),
  record('setTmp', [], VOID, 'Gives this variable rows of its own, apart from the table.', nothing((rec, _, { program, state }) => {
    if (realTable(program, rec).type === 'TempDB') unsupported('setTmp for a TempDB table');
    temporaryKey(state.data, rec);
  })),
  record('setTmpData', [{ name: '_data', type: COMMON }], VOID, 'Shares the rows of another temporary variable.', nothing((rec, [from], context) => share(rec, from as Rec, context, false))),
  record('linkPhysicalTableInstance', [{ name: '_instance', type: COMMON }], VOID, 'Shares the rows of another variable of a TempDB table.', nothing((rec, [from], context) => share(rec, from as Rec, context, true))),

  {
    ...record('skipDataMethods', params(['_skip?', BOOLEAN]), BOOLEAN, 'With true, statements for many records leave out the methods insert, update and delete of the table.', (rec, [on]) => {
      if (on !== undefined) rec.b.skipMethods = on as boolean;
      return rec.b.skipMethods ?? false;
    }),
  },
  skip('skipEvents', 'events'),
  skip('skipDatabaseLog', 'the database log'),
  skip('skipDeleteActions', 'delete actions'),
  skip('skipAosValidation', 'the check of access rights'),
];

function named(rec: Rec, name: Value, program: Program): { at: number; type: string } {
  const table = realTable(program, rec);
  const at = [...SYSTEM_FIELDS, ...table.fields].findIndex((f) => f.name.toLowerCase() === (name as string).toLowerCase());
  if (at < 0) throw new RunError(`The table ${table.name} has no field ${name}.`);
  return { at, type: fieldType(table, at) };
}

const raw = (name: string): Builtin => RECORDS.find((b) => b.name.toLowerCase() === name.toLowerCase())!;

/** When handlers wait for an event of the table, the function that calls them runs in the place of the method. */
function withEvents(b: Builtin): Builtin {
  const key = b.name.toLowerCase();
  const raise = (args: Value[], context: Context): void => {
    const target = context.isRaw ? undefined : context.program.classes[(args[0] as Rec).cls as number].events?.[key];
    if (target !== undefined) throw new Invoke(target, args);
  };
  return {
    ...b,
    run: (args, context) => (raise(args, context), b.run(args, context)),
    ...(b.steps ? { steps: (args: Value[], context: Context) => (raise(args, context), b.steps!(args, context)) } : {}),
  };
}

function share(rec: Rec, from: Rec, { program, state }: Context, isTempDb: boolean): void {
  if (rec.cls !== from.cls) throw new RunError(`These records belong to different tables: ${className(rec, program)} and ${className(from, program)}.`);
  if (isTempDb !== (realTable(program, rec).type === 'TempDB')) unsupported(isTempDb ? 'linkPhysicalTableInstance for a table that is not TempDB' : 'setTmpData for a TempDB table');
  // Conformance pG27: a variable that is not temporary does not change.
  if (isTemporary(program, rec) && isTemporary(program, from)) rec.b.temp = temporaryKey(state.data, from);
}

// ---- names and numbers

const tables = ({ program }: Context): TableCode[] => program.classes.flatMap((c) => c.table ?? []);
const byId = (id: Value, context: Context): TableCode | undefined => tables(context).find((t) => t.id === id);
const byName = (name: Value, context: Context): TableCode | undefined => tables(context).find((t) => t.name.toLowerCase() === (name as string).toLowerCase());

export function theTable(id: Value, context: Context): TableCode {
  return byId(id, context) ?? unsupported(`the table with the number ${id}, which the playground does not have`);
}

/** The place of a table in the class table of the program. */
function classIndex(id: Value, context: Context): number {
  const table = theTable(id, context);
  return context.program.classes.findIndex((c) => c.table === table);
}

export const recordOf = (id: Value, context: Context): Rec => newRecord(context.program, classIndex(id, context));

const NAMES: Builtin[] = [
  { name: 'tableName2Id', params: params(['_name', STR]), returns: INT, help: 'Gives the number of a table.', run: ([name], context) => byName(name, context)?.id ?? unsupported(`tableName2Id for ${name}, which the playground does not have`) },
  { name: 'tableId2Name', params: params(['_id', INT]), returns: STR, help: 'Gives the name of a table.', run: ([id], context) => theTable(id, context).name },
  {
    name: 'fieldName2Id', params: params(['_tableId', INT], ['_name', STR]), returns: INT, help: 'Gives the number of a field.',
    run: ([id, name], context) => {
      const table = theTable(id, context);
      const at = [...SYSTEM_FIELDS, ...table.fields].findIndex((f) => f.name.toLowerCase() === (name as string).toLowerCase());
      if (at < 0) unsupported(`fieldName2Id for ${name}, which is no field of ${table.name}`);
      return numberOf(table, at);
    },
  },
  {
    name: 'fieldId2Name', params: params(['_tableId', INT], ['_fieldId', INT]), returns: STR, help: 'Gives the name of a field.',
    run: ([id, field], context) => {
      const table = theTable(id, context);
      return fieldName(table, fieldNumber(table, field));
    },
  },
  {
    name: 'className2Id', params: params(['_name', STR]), returns: INT, help: 'Gives the number of a class.',
    run: ([name], { program }) => {
      const at = program.classes.findIndex((c) => !c.table && c.name.toLowerCase() === (name as string).toLowerCase());
      return at >= 0 ? FIRST_CLASS + at : classNumber(name as string);
    },
  },
  {
    name: 'classId2Name', params: params(['_id', INT]), returns: STR, help: 'Gives the name of a class.',
    run: ([id], { program }) => program.classes[(id as number) - FIRST_CLASS]?.name ?? systemClassOf(id as number) ?? unsupported(`classId2Name for the number ${id}`),
  },
  {
    name: 'classIdGet', params: [{ name: '_object' }], elements: true, returns: INT, help: 'Gives the number of the class of an object.',
    run: ([o]) => (isObj(o) ? (typeof o.cls === 'number' ? FIRST_CLASS + o.cls : classNumber(o.cls)) : unsupported('classIdGet without an object')),
  },
  { name: 'buf2Con', params: [{ name: '_record', type: COMMON }], returns: CONTAINER, help: 'Puts a record into a container.', run: ([rec]) => ({ items: [copyRecord(rec as Rec)] }) },
  {
    name: 'con2Buf', global: true, params: params(['_container', CONTAINER]), returns: COMMON, help: 'Takes a record out of a container.',
    run: ([c]) => {
      const [first, second] = (c as Con).items;
      return second === undefined && first !== undefined && isRec(first) ? copyRecord(first) : unsupported('con2Buf with a container that is not exactly one record');
    },
  },
];

const numberOf = (table: TableCode, at: number): number => {
  for (const id of [at - SYSTEM_FIELDS.length + 1, 60_000 + at]) if (fieldAt(id, SYSTEM_FIELDS.length + table.fields.length) === at) return id;
  return 0;
};

function classNumber(name: string): number {
  const id = classNumbers.find(name);
  return id ?? unsupported(`the number of the class ${name}`);
}

/** Filled by builtins.ts, which knows all classes of the system. */
export const classNumbers: { find(name: string): number | undefined } = { find: () => undefined };

// ---- DictTable, DictField, DictType

function dictTable(cls: string): Builtin[] {
  const it = (f: Value[], context: Context): TableCode => theTable(f[0], context);
  return [
    create(cls, params(['_tableId', INT]), `Tells what a table contains: new ${cls}(tableNum(CustTable)).`, ([id], context) => [theTable(id, context).id]),
    method(cls, 'name', [], STR, 'Gives the name of the table.', (f, _, context) => it(f, context).name),
    method(cls, 'id', [], INT, 'Gives the number of the table.', (f) => f[0]),
    method(cls, 'label', [], STR, 'Gives the label of the table.', (f, _, context) => it(f, context).label),
    method(cls, 'fieldCnt', [], INT, 'Counts the fields.', (f, _, context) => it(f, context).fields.length),
    method(cls, 'fieldCnt2Id', params(['_count', INT]), INT, 'Gives the number of a field. The first count is 1.', (f, [n], context) => {
      const table = it(f, context);
      return table.fields[(n as number) - 1]?.id ?? unsupported(`fieldCnt2Id for the count ${n}`);
    }),
    method(cls, 'fieldNext', params(['_fieldId', INT]), INT, 'Gives the number of the field behind this one. It starts with 0 and ends with 0.', (f, [id], context) => {
      const { fields } = it(f, context);
      const at = id === 0 ? -1 : fields.findIndex((x) => x.id === id);
      if (id !== 0 && at < 0) unsupported('fieldNext for a field of the system');
      return fields[at + 1]?.id ?? 0;
    }),
    method(cls, 'indexCnt', [], INT, 'Counts the indexes.', (f, _, context) => it(f, context).indexes.length),
    method(cls, 'fieldName2Id', params(['_name', STR]), INT, 'Gives the number of a field.', (f, [name], context) =>
      it(f, context).fields.find((x) => x.name.toLowerCase() === (name as string).toLowerCase())?.id ?? unsupported(`fieldName2Id for ${name}`)),
    method(cls, 'fieldName', params(['_fieldId', INT]), STR, 'Gives the name of a field.', (f, [id], context) => {
      const table = it(f, context);
      return fieldName(table, fieldNumber(table, id));
    }),
    method(cls, 'makeRecord', [], COMMON, 'Gives an empty record of the table.', (f, _, context) => recordOf(f[0], context)),
  ];
}

interface Field { table: TableCode; at: number }

function field(f: Value[], context: Context): Field {
  const table = theTable(f[0], context);
  return { table, at: fieldNumber(table, f[1]) };
}

const TYPES = SYSTEM_ENUM.Types;
const BASE: Record<string, number> = {
  int: TYPES.Integer, int64: TYPES.Int64, real: TYPES.Real, str: TYPES.String, date: TYPES.Date, utcdatetime: TYPES.UtcDateTime, enum: TYPES.Enum, guid: TYPES.Guid,
  container: TYPES.Container,
};
const design = ({ table, at }: Field): TableCode['fields'][number] => table.fields[at - SYSTEM_FIELDS.length] ?? unsupported('DictField for a field of the system');

const DICTIONARY: Builtin[] = [
  ...dictTable('DictTable'),
  ...dictTable('SysDictTable'),
  method('SysDictTable', 'isSql', [], BOOLEAN, 'Tells whether the database has this table.', (f, _, context) => theTable(f[0], context).type === 'Regular' || unsupported('isSql for a temporary table')),
  create('DictField', params(['_tableId', INT], ['_fieldId', INT]), 'Describes a field: new DictField(tableNum(CustTable), fieldNum(CustTable, AccountNum)).', ([table, id], context) => {
    field([table, id], context);
    return [table, id];
  }),
  method('DictField', 'name', [], STR, 'Gives the name of the field.', (f, _, context) => {
    const { table, at } = field(f, context);
    return fieldName(table, at);
  }),
  method('DictField', 'id', [], INT, 'Gives the number of the field.', (f) => f[1]),
  method('DictField', 'isSystem', [], BOOLEAN, 'Tells whether the system fills the field, such as RecId.', (f, _, context) => field(f, context).at < SYSTEM_FIELDS.length),
  method('DictField', 'isSql', [], BOOLEAN, 'Tells whether the database has the field.', (f, _, context) => (field(f, context), true)),
  method('DictField', 'arraySize', [], INT, 'Gives 1, because the fields of the playground are no arrays.', () => 1),
  method('DictField', 'stringLen', [], INT, 'Gives the length of a text field, or 0.', (f, _, context) => {
    const { table, at } = field(f, context);
    const [kind, length] = fieldType(table, at).split(':');
    return kind !== 'str' ? 0 : length ? Number(length) : unsupported('stringLen for a text without a length');
  }),
  method('DictField', 'enumId', [], INT, 'Gives the number of the enum of the field, or 0.', (f, _, context) => {
    const { table, at } = field(f, context);
    const [kind, name] = fieldType(table, at).split(':');
    return kind === 'enum' ? FIRST_ENUM + Object.keys(context.program.enums).indexOf(name.toLowerCase()) : 0;
  }),
  create('SysDictField', params(['_tableId', INT], ['_fieldId', INT]), 'Describes a field: new SysDictField(tableNum(CustTable), fieldNum(CustTable, AccountNum)).', ([table, id], context) => {
    field([table, id], context);
    return [table, id];
  }),
  method('DictField', 'label', [], STR, 'Gives the label of the field.', (f, _, context) => design(field(f, context)).label),
  method('DictField', 'mandatory', [], BOOLEAN, 'Tells whether the field needs a value.', (f, _, context) => design(field(f, context)).mandatory),
  method('DictField', 'type', [], { k: 'enum', name: 'Types' }, 'Gives the type. For an extended data type it is UserType.', (f, _, context) => {
    const { type, isExtended } = design(field(f, context));
    return isExtended ? TYPES.UserType : BASE[type.split(':')[0]];
  }),
  method('DictField', 'baseType', [], { k: 'enum', name: 'Types' }, 'Gives the type behind an extended data type.', (f, _, context) => {
    const { table, at } = field(f, context);
    return BASE[fieldType(table, at).split(':')[0]];
  }),
  create('DictType', params(['_id', INT]), 'Describes an extended data type: new DictType(extendedTypeNum(CustAccount)).', ([id]) =>
    [EXTENDED[(id as number) - FIRST_EXTENDED] ? id : unsupported(`DictType for the number ${id}`)]),
  method('DictType', 'name', [], STR, 'Gives the name of the type.', ([id]) => EXTENDED[(id as number) - FIRST_EXTENDED].name),
  method('DictType', 'stringLen', [], INT, 'Gives the length of a text.', ([id]) => {
    const { type } = EXTENDED[(id as number) - FIRST_EXTENDED];
    return type.k === 'str' && type.length ? type.length : unsupported('stringLen for a type that is not a text');
  }),
];

// ---- lists of records

const list = (v: Value): Rec[] => (v as Con).items as Rec[];

function fits(f: Value[], rec: Rec, context: Context): void {
  if (tableOf(context.program, rec).id !== f[0]) throw new RunError(`This list is for records of ${theTable(f[0], context).name}, not of ${className(rec, context.program)}.`);
}

/** The order of two records in a RecordSortedList. */
function compareRecords(f: Value[], a: Rec, b: Rec, context: Context): number {
  const table = theTable(f[0], context);
  for (const id of (f[2] as Con).items) {
    const at = fieldNumber(table, id);
    const result = compareValues(fieldType(table, at).split(':')[0], a.f[at], b.f[at]);
    if (result) return result;
  }
  return 0;
}

function into(target: Value, from: Rec | undefined, f: Value[], context: Context): boolean {
  const rec = target as Rec;
  fits(f, rec, context);
  clearRecord(context.program, rec);
  if (from) rec.f = from.f.slice();
  return from !== undefined;
}

const LISTS: Builtin[] = [
  create('RecordInsertList', params(['_tableId', INT]), 'Collects records and adds them to the table together.', ([id], context) => [theTable(id, context).id, { items: [] }]),
  method('RecordInsertList', 'add', [{ name: '_record', type: COMMON }], VOID, 'Puts a record into the list.', (f, [rec], context) => {
    fits(f, rec as Rec, context);
    if (isTemporary(context.program, rec as Rec)) unsupported('RecordInsertList with a temporary table');
    list(f[1]).push(copyRecord(rec as Rec));
    return null;
  }),
  inParts(method('RecordInsertList', 'insertDatabase', [], VOID, 'Adds the records of the list to the table.', () => null), function* ([self], context) {
    const { f } = there(self);
    const target = recordOf(f[0], context);
    // The reference: with a method insert of the table, the kernel calls that one for each record.
    if (context.program.classes[target.cls as number].methods.insert !== undefined) unsupported('RecordInsertList for a table with its own method insert');
    if (list(f[1]).length) yield* insertRecords(context, target, list(f[1]).map((r) => r.f));
    f[1] = { items: [] };
    return null;
  }),
  create('RecordSortedList', params(['_tableId', INT]), 'Keeps records in an order, without a table.', ([id], context) => [theTable(id, context).id, { items: [] }, { items: [] }, 0]),
  {
    ...method('RecordSortedList', 'sortOrder', params(['_fieldId', INT]), VOID, 'Says by which fields the list is ordered.', (f, ids, context) => {
      if (list(f[1]).length) unsupported('sortOrder after the first record is in the list');
      for (const id of ids) fieldNumber(theTable(f[0], context), id);
      f[2] = { items: ids };
      return null;
    }),
    variadic: true,
  },
  method('RecordSortedList', 'ins', [{ name: '_record', type: COMMON }], VOID, 'Puts a record into the list.', (f, [rec], context) => {
    fits(f, rec as Rec, context);
    if (!(f[2] as Con).items.length) unsupported('a RecordSortedList without sortOrder');
    const records = list(f[1]);
    let at = 0;
    for (let end = records.length; at < end; ) {
      const middle = (at + end) >> 1;
      if (compareRecords(f, records[middle], rec as Rec, context) < 0) at = middle + 1;
      else end = middle;
    }
    if (at < records.length && compareRecords(f, records[at], rec as Rec, context) === 0) unsupported('two records with the same values in the fields of sortOrder');
    records.splice(at, 0, copyRecord(rec as Rec));
    return null;
  }),
  method('RecordSortedList', 'len', [], INT, 'Counts the records.', (f) => list(f[1]).length),
  method('RecordSortedList', 'first', [{ name: '_record', type: COMMON }], BOOLEAN, 'Puts the first record into the variable.', (f, [rec], context) => {
    f[3] = 1;
    return into(rec, list(f[1])[0], f, context);
  }),
  method('RecordSortedList', 'next', [{ name: '_record', type: COMMON }], BOOLEAN, 'Puts the next record into the variable.', (f, [rec], context) => {
    f[3] = (f[3] as number) + 1;
    return into(rec, list(f[1])[(f[3] as number) - 1], f, context);
  }),
];

const EVENT_METHODS = ['insert', 'update', 'delete', 'initValue', 'validateWrite', 'validateDelete', 'validateField', 'modifiedField'];

export const TABLE_LIBRARY: Builtin[] = [...RECORDS.map((b) => (EVENT_METHODS.includes(b.name) ? withEvents(b) : b)), ...NAMES, ...DICTIONARY, ...LISTS];
