// What the classes behind a form need from the engine: they make its parts, show it and take what somebody does in it.

import type { FormCode } from '../forms.ts';
import { fieldAt, fieldId, RECID, SYSTEM_FIELDS } from '../tables.ts';
import { placeOf, type Program } from '../bytecode.ts';
import { Ask, Invoke, isRec, RunError, unsupported, type Con, type Context, type Obj, type Rec, type Value } from '../runtime.ts';
import { decToText, type Dec } from '../decimal.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import type { Builtin } from './builtin.ts';
import { fromInput, inputOf, type QuestionField } from './dialogs.ts';
import { classType, VOID } from './objects.ts';
import { elementsOf, valuesOf } from './sorted.ts';
import { clearRecord, isKind, newRecord, realTable, rowsOf } from '../data/store.ts';
import { cell } from '../data/show.ts';

/** The page shows this form and answers with one thing that somebody did in it. */
export interface FormView {
  kind: 'form';
  /** Each open form has its own number. */
  id: number;
  title: string;
  /** Is there a table behind the form? */
  hasRows: boolean;
  columns: { /** As fieldNum gives it. */ id: number; name: string; label: string; isNumber: boolean; mandatory: boolean }[];
  /** The values as text, such as those of the Data panel. */
  rows: string[][];
  /** There are more rows in the table than the form has read. */
  hasMore: boolean;
  /** The place of the current row, or -1. */
  current: number;
  /** The values of the current row, to be changed. */
  fields: QuestionField[];
  isNew: boolean;
  isChanged: boolean;
  /** The last thing that somebody did has not worked, such as a value that the table does not take. */
  isRefused: boolean;
  canCreate: boolean;
  canDelete: boolean;
  buttons: { name: string; label: string; isOff: boolean }[];
}

/** A form reads at most this many rows. */
const MOST_ROWS = 1000;
/** Only these can be typed in. The others are shown. */
const TYPED = new Set(['str', 'int', 'int64', 'real', 'date', 'enum']);

const COMMON: Type = { k: 'record', name: 'Common', cls: -1 };
const FORM = classType('FormRun');
const param = (name: string, type: Type): Builtin['params'][number] => ({ name, type });

function tool(name: string, list: Builtin['params'], returns: Type, help: string, run: (values: Value[], context: Context) => Value): Builtin {
  return { name, cls: 'PlaygroundTools', params: list, returns, help, run: (values, context) => run(values, context), elements: true };
}

/** The variable of an object with this name. */
function place({ cls }: Obj, name: string, program: Program): number {
  return program.classes[cls as number].variables.findIndex((v) => v.name === name);
}
const get = (o: Obj, name: string, { program }: Context): Value => o.f[place(o, name, program)];
const set = (o: Obj, name: string, value: Value, { program }: Context): void => void (o.f[place(o, name, program)] = value);

const designOf = (form: Obj, { program }: Context): FormCode => program.classes[form.cls as number].form!;

const partOf = (cls: number, { program }: Context): Obj => ({ cls, f: program.classes[cls].fields.slice() });

/** Puts the values of a record into another one, which stays the same variable. */
function fill(target: Rec, from: Rec): void {
  const f = from.f.slice();
  target.cls = from.cls;
  target.f = f;
  target.b = { ofForm: true, declared: target.b.declared, orig: f.slice() };
}

function same(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if ('m' in a && 'm' in b) return decToText(a as Dec) === decToText(b as Dec);
  const [x, y] = [(a as Con).items, (b as Con).items];
  return x !== undefined && y !== undefined && x.length === y.length && x.every((v, i) => same(v, y[i]));
}

/** The place of a field in the record and the key of its type. */
function column(rec: Rec, id: Value, { program }: Context): { at: number; type: string } {
  const at = fieldAt(id as number, rec.f.length);
  return { at, type: realTable(program, rec).fields[at - SYSTEM_FIELDS.length]?.type ?? 'str' };
}

function view(form: Obj, context: Context): FormView {
  const design = designOf(form, context);
  const source = design.source && (form.f[design.source.at] as Obj | null);
  const parts = design.buttons.map((b) => form.f[b.at] as Obj | null);
  const buttons = parts.flatMap((b) => (b && !get(b, 'playgroundIsHidden', context) ? [{ name: get(b, 'playgroundName', context) as string, label: get(b, 'playgroundText', context) as string, isOff: get(b, 'playgroundIsOff', context) as boolean }] : []));
  const empty: FormView = {
    kind: 'form', id: get(form, 'playgroundId', context) as number, title: get(form, 'playgroundCaption', context) as string, hasRows: false, columns: [], rows: [], hasMore: false, current: -1, fields: [],
    isNew: false, isChanged: false, isRefused: get(form, 'playgroundIsRefused', context) as boolean, canCreate: false, canDelete: false, buttons,
  };
  if (!source) return empty;
  const { program } = context;
  const cursor = get(source, 'playgroundCursor', context) as Rec;
  const position = get(source, 'playgroundPosition', context) as number;
  const isNew = get(source, 'playgroundIsNew', context) as boolean;
  const canEdit = get(source, 'playgroundCanEdit', context) as boolean;
  const settings = get(source, 'playgroundFields', context) as Obj | null;
  const objectOf = (at: number): Obj | undefined => settings ? mapValue(settings, fieldId(at)) : undefined;
  const isSet = (at: number, name: string): boolean => {
    const object = objectOf(at);
    return object !== undefined && get(object, name, context) === true;
  };
  const columns = design.columns.filter((c) => !isSet(c.at, 'playgroundIsHidden'));
  const list = (get(source, 'playgroundRows', context) as Obj | null)?.f[1] as Con | undefined;
  const rows = (list?.items ?? []).slice(0, get(source, 'playgroundCount', context) as number) as Rec[];
  // The last row is a record that nobody has saved. All others are as the form has read them.
  const shown = rows.map((row, i) => (i === position - 1 ? cursor : row));
  return {
    ...empty, hasRows: true,
    columns: columns.map(({ at, name, label, type, mandatory }) => ({ id: fieldId(at), name, label, isNumber: ['int', 'int64', 'real'].includes(type.split(':')[0]), mandatory })),
    rows: shown.map((row) => columns.map(({ at, type }) => cell(row.f[at], type, program))),
    hasMore: get(source, 'playgroundHasMore', context) as boolean,
    current: position - 1,
    fields: position ? columns.map(({ at, type, label, edit }) => {
      const isLocked = !canEdit || (!edit && !isNew) || at < SYSTEM_FIELDS.length || !TYPED.has(type.split(':')[0]) || isSet(at, 'playgroundIsLocked');
      return isLocked ? { label, input: 'text' as const, value: cell(cursor.f[at], type, program), isLocked } : inputOf(type, label, cursor.f[at], program);
    }) : [],
    isNew, isChanged: position > 0 && differs(cursor, get(source, 'playgroundBefore', context) as Rec),
    canCreate: get(source, 'playgroundCanCreate', context) as boolean,
    canDelete: position > 0 && (isNew || (get(source, 'playgroundCanDelete', context) as boolean)),
  };
}

/** The value of a Map with whole numbers as keys. */
function mapValue(map: Obj, key: number): Obj | undefined {
  const at = elementsOf(map.f[2]).indexOf(key);
  return at < 0 ? undefined : (valuesOf(map.f[2])[at] as Obj);
}

/** The value of a text that somebody typed. A wrong one is an error that leaves the form open. */
function typed(type: string, text: string): Value {
  const [kind] = type.split(':');
  if (text.trim() && kind === 'real' && !/^\s*-?(\d+\.?\d*|\.\d+)\s*$/.test(text)) throw new RunError(`${text} is not a number.`);
  if (text.trim() && (kind === 'int' || kind === 'int64') && !/^\s*-?\d+\s*$/.test(text)) throw new RunError(`${text} is not a whole number.`);
  try {
    return fromInput(type, text);
  } catch (e) {
    if (e instanceof RunError && type.startsWith('date')) throw new RunError(`X++ has no date for ${text}. Its dates go from 1900-01-01 to 2154-12-31.`);
    throw e;
  }
}

const differs = (a: Rec, b: Rec): boolean => a.f.some((v, i) => (i >= SYSTEM_FIELDS.length || i === RECID) && !same(v, b.f[i]));

export const FORMS: Builtin[] = [
  tool('makeForm', [param('_name', STR)], FORM, 'Makes the object of a form.', ([name], { program }) => {
    const cls = program.classes.find((c) => c.form && c.name.toLowerCase() === (name as string).toLowerCase());
    if (!cls) throw new RunError(name ? `This program knows no form ${name}. Name it with args.name(formStr(${name})).` : 'The args name no form. Write args.name(formStr(MyForm)) with the name of your form.');
    throw new Invoke(cls.about.make!, []);
  }),
  tool('joinForm', [param('_form', FORM)], VOID, 'Makes the data source and the buttons of a form.', ([value], context) => {
    const form = value as Obj;
    const { program, state } = context;
    const design = designOf(form, context);
    set(form, 'playgroundId', state.data.nextKey++, context);
    set(form, 'playgroundCaption', design.caption, context);
    for (const { name, text, at, cls } of design.buttons) {
      const button = partOf(cls, context);
      set(button, 'playgroundForm', form, context);
      set(button, 'playgroundName', name, context);
      set(button, 'playgroundText', text, context);
      form.f[at] = button;
    }
    if (!design.source) return null;
    const source = partOf(design.source.cls, context);
    const table = program.classes.findIndex((c) => c.table?.name === design.source!.name);
    const cursor = isRec(form.f[design.source.record]) ? (form.f[design.source.record] as Rec) : newRecord(program, table);
    cursor.b.ofForm = true;
    form.f[design.source.record] = cursor;
    form.f[design.source.at] = source;
    set(form, 'playgroundSource', source, context);
    set(source, 'playgroundForm', form, context);
    set(source, 'playgroundName', design.source.name, context);
    set(source, 'playgroundCursor', cursor, context);
    set(source, 'playgroundBefore', newRecord(program, table), context);
    set(source, 'playgroundCanEdit', design.edit, context);
    set(source, 'playgroundCanCreate', design.create, context);
    set(source, 'playgroundCanDelete', design.delete, context);
    return null;
  }),
  tool('formEvent', [param('_form', FORM)], CONTAINER, 'Shows a form and waits until somebody does something in it.', ([form], context) => {
    if (!get(form as Obj, 'playgroundId', context)) throw new RunError('This form has no parts yet. Call init() before wait(), and super() in the method init of the form.');
    throw new Ask(view(form as Obj, context), null);
  }),
  tool('formButton', [param('_form', FORM), param('_name', STR)], classType('FormButtonControl'), 'Gives a button of a form.', ([form, name], context) =>
    (form as Obj).f[(designOf(form as Obj, context).buttons.find((b) => b.name.toLowerCase() === (name as string).toLowerCase()) ?? unsupported(`controlName for ${name}, which is no button of the form`)).at]),
  tool('formError', [], VOID, 'Says what went wrong in a method of a form.', (_, { program, state, host }) => {
    const caught = state.handlers.findLast((h) => h.caught)?.caught;
    // throw error("...") has said it already.
    if (!caught?.message) return null;
    // No code of the project has run in between when this is the line that has opened the form.
    const opened = placeOf(program, state.frames);
    const isOwn = caught.file !== opened.file || caught.offset !== opened.offset;
    host.log('error', caught.message, isOwn ? host.placeOf?.(caught.file, caught.offset) : undefined);
    return null;
  }),
  tool('showRecord', [param('_target', COMMON), param('_from', COMMON)], VOID, 'Puts a row into the record of a form.', ([target, from]) => (fill(target as Rec, from as Rec), null)),
  tool('clearRow', [param('_record', COMMON)], VOID, 'Empties the record of a form.', ([record], { program }) => {
    const rec = record as Rec;
    clearRecord(program, rec);
    rec.b = { ofForm: true, orig: rec.f.slice() };
    return null;
  }),
  tool('openRecord', [param('_record', COMMON)], VOID, 'Lets a data source change its row.', ([record], { state }) => {
    const { b } = record as Rec;
    b.update = state.data.transaction;
    b.ofForm = undefined;
    return null;
  }),
  tool('readRecord', [param('_record', COMMON)], BOOLEAN, 'Reads the row of a record again.', ([record], context) => {
    const rec = record as Rec;
    const table = realTable(context.program, rec);
    if (table.view) return unsupported(`reread for ${table.name}, because it is a view`);
    const row = rowsOf(context, rec).get(rec.f[RECID] as bigint);
    if (!row || !isKind(table, row)) return false;
    rec.f = row.slice();
    return true;
  }),
  tool('cursorOf', [param('_source', classType('FormDataSource'))], COMMON, 'Gives the record of a form itself, not a copy.', ([source], context) => get(source as Obj, 'playgroundCursor', context)),
  tool('differs', [param('_record', COMMON), param('_other', COMMON)], BOOLEAN, 'Tells whether two records have other values.', ([a, b]) => differs(a as Rec, b as Rec)),
  tool('typeValue', [param('_record', COMMON), param('_fieldId', INT), param('_text', STR)], ANYTYPE, 'Puts what somebody typed into a field, and gives the value before.', ([record, id, text], context) => {
    const rec = record as Rec;
    const { at, type } = column(rec, id, context);
    const before = rec.f[at];
    rec.f[at] = typed(type, text as string);
    return { items: [before] };
  }),
  tool('putValue', [param('_record', COMMON), param('_fieldId', INT), param('_value', ANYTYPE)], VOID, 'Gives a field the value back that it had.', ([record, id, value], context) => {
    const rec = record as Rec;
    [rec.f[column(rec, id, context).at]] = (value as Con).items;
    return null;
  }),
  tool('mostRows', [], INT, 'Counts the rows that a form reads at most.', () => MOST_ROWS),
  tool('notYet', [param('_what', STR)], VOID, 'Stops the program.', ([what]) => unsupported(what as string)),
];
