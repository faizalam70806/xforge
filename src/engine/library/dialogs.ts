// Dialog and Box. A program that asks something waits until somebody answers.

import { dayNumber, isoText, MAX_DATE } from '../dates.ts';
import { decParse, decToText, type Dec } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { Ask, enumInfo, enumLabel, RunError, unsupported, type Con, type Obj, type Value } from '../runtime.ts';
import type { Program } from '../bytecode.ts';
import type { FormView } from './forms.ts';
import { ANYTYPE, BOOLEAN, EXTENDED_TYPES, STR, typeKey, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { classType, create, method, VOID } from './objects.ts';

const BUTTON: Type = { k: 'enum', name: 'DialogButton' };
const { DialogButton } = SYSTEM_ENUM;

export interface QuestionField {
  label: string;
  /** What the page shows: a line of text, a number, a date or a list. A group is only a title. */
  input: 'text' | 'number' | 'date' | 'choice' | 'group';
  value: string;
  help?: string;
  /** Nobody can change it. */
  isLocked?: boolean;
  /** The longest text, or the names of the choices. */
  length?: number;
  choices?: { value: string; label: string }[];
}

/** What the program wants to know. The page shows it, and answers with a button and the texts of the fields. */
export interface DialogQuestion {
  kind: 'dialog' | 'box';
  level: 'info' | 'warning' | 'error' | 'question';
  title: string;
  text: string;
  buttons: { name: string; label: string }[];
  /** The button that Enter presses. */
  standard: string;
  fields: QuestionField[];
}

export type Question = DialogQuestion | FormView;

export interface Answer {
  /** For a form: what somebody did, such as click or row, with the details as values. */
  button: string;
  values?: string[];
}

// ---- Box

const OK = { name: 'Ok', label: 'OK' };
const CANCEL = { name: 'Cancel', label: 'Cancel' };
const YES = { name: 'Yes', label: 'Yes' };
const NO = { name: 'No', label: 'No' };

function nameOf(button: Value): string {
  return Object.entries(DialogButton).find(([, v]) => v === button)![0];
}

function choice(name: string, buttons: DialogQuestion['buttons'], help: string): Builtin {
  return {
    name, cls: 'Box', help, returns: BUTTON,
    params: params(['_text', STR], ['_defaultButton', BUTTON], ['_title?', STR]),
    run: ([text, standard, title = '']) => {
      throw new Ask({ kind: 'box', level: 'question', title: title as string, text: text as string, buttons, standard: nameOf(standard), fields: [] }, null);
    },
  };
}

function notice(name: string, level: DialogQuestion['level'], help: string): Builtin {
  return {
    name, cls: 'Box', help, returns: VOID,
    params: params(['_text', STR], ['_title?', STR]),
    run: ([text, title = '']) => {
      throw new Ask({ kind: 'box', level, title: title as string, text: text as string, buttons: [OK], standard: 'Ok', fields: [] }, null);
    },
  };
}

const BOX: Builtin[] = [
  choice('yesNo', [YES, NO], 'Asks a question with Yes and No. It gives DialogButton::Yes or DialogButton::No.'),
  choice('okCancel', [OK, CANCEL], 'Asks a question with OK and Cancel.'),
  choice('yesNoCancel', [YES, NO, CANCEL], 'Asks a question with Yes, No and Cancel.'),
  notice('info', 'info', 'Shows a text and waits for OK.'),
  notice('warning', 'warning', 'Shows a warning and waits for OK.'),
  notice('stop', 'error', 'Shows an error and waits for OK.'),
];

// ---- Dialog: title, fields, closed with OK. DialogField: type, label, value

const items = (v: Value): Value[] => (v as Con).items;

function empty(key: string): Value {
  const [kind] = key.split(':');
  return kind === 'boolean' ? false : kind === 'str' ? '' : kind === 'real' ? { m: 0n, s: 0 } : kind === 'int64' ? 0n : 0;
}

/** The name of an enum or of an extended data type. */
function typeOfField(name: string, program: Program): string {
  if (['str', 'int', 'int64', 'real', 'date', 'boolean'].includes(name.toLowerCase())) return name.toLowerCase();
  const known = enumInfo(program, name);
  if (known) return `enum:${known.name}`;
  const type = EXTENDED_TYPES[name.toLowerCase()];
  if (!type || !['str', 'int', 'int64', 'real', 'date', 'enum'].includes(type.k)) return unsupported(`a Dialog field of the type ${name || '""'}`);
  return typeKey(type);
}

function toInput(field: Obj, program: Program): QuestionField {
  const [key, label, value, help, isLocked] = field.f as [string, string, Value, string, boolean];
  return { ...inputOf(key, label, value, program), ...(help ? { help } : {}), ...(isLocked ? { isLocked } : {}) };
}

export function inputOf(key: string, label: string, value: Value, program: Program): QuestionField {
  const [kind, detail] = key.split(':');
  switch (kind) {
    case 'group':
      return { label, input: 'group', value: '' };
    case 'boolean':
      return { label, input: 'choice', value: value ? '1' : '0', choices: [{ value: '0', label: 'No' }, { value: '1', label: 'Yes' }] };
    case 'str':
      return { label, input: 'text', value: value as string, length: detail ? Number(detail) : undefined };
    case 'date':
      return { label, input: 'date', value: value === 0 ? '' : isoText((value as number) * 86_400).slice(0, 10) };
    case 'enum':
      return { label, input: 'choice', value: String(value), choices: enumInfo(program, detail).elements.map((e) => ({ value: String(e.value), label: enumLabel(program, detail, e.value) })) };
    case 'real':
      return { label, input: 'number', value: decToText(value as Dec) };
    default:
      return { label, input: 'number', value: String(value) };
  }
}

export function fromInput(key: string, text: string): Value {
  const [kind, detail] = key.split(':');
  switch (kind) {
    case 'boolean':
      return text === '1';
    case 'str':
      return detail ? text.slice(0, Number(detail)) : text;
    case 'date': {
      const [year, month, day] = text.split('-').map(Number);
      const date = text ? dayNumber(year, month, day) : 0;
      return date !== undefined && date >= 0 && date <= MAX_DATE ? date : unsupported(`the date ${text}`);
    }
    case 'enum':
      return Number(text);
    case 'real':
      return /^\s*-?\d*\.?\d*\s*$/.test(text) && /\d/.test(text) ? decParse(text.trim().replace(/^(-?)\./, '$10.').replace(/\.$/, '')) : empty(key);
    default: {
      if (!/^\s*-?\d+\s*$/.test(text)) return empty(key);
      const number = BigInt(text.trim());
      if (BigInt.asIntN(kind === 'int' ? 32 : 64, number) !== number) throw new RunError(`The number ${text} is too large for this field.`);
      return kind === 'int' ? Number(number) : number;
    }
  }
}

function boxed(key: string, value: Value): Value {
  const [kind, detail] = key.split(':');
  return kind === 'date' ? { t: 'date', v: value as number } : kind === 'enum' ? { t: 'enum', v: value as number, e: detail } : value;
}

function newField(type: string, label: string, help: string, program: Program): Obj {
  const key = typeOfField(type, program);
  const own = EXTENDED_TYPES[type.toLowerCase()] ? type : '';
  return { cls: 'DialogField', f: [key, label || own || enumInfo(program, type)?.name || type, empty(key), help, false] };
}

const DIALOG: Builtin[] = [
  create('Dialog', params(['_caption?', STR]), 'Makes a window that asks for values.', ([title = '']) => [title, { items: [] }, false]),
  method('Dialog', 'caption', params(['_caption', STR]), VOID, 'Sets the title.', (f, [t]) => ((f[0] = t), null)),
  create('DialogRunbase', [...params(['_caption?', STR]), { name: '_caller', type: classType('Object'), optional: true }], 'The window of a class that extends RunBase.', ([title = '']) => [title, { items: [] }, false]),
  method('Dialog', 'addField', params(['_type', STR], ['_label?', STR], ['_help?', STR]), classType('DialogField'),
    'Adds a field. The type is the name of an extended data type or an enum: dialog.addField(extendedTypeStr(CustAccount), "Customer")', (f, [type, label = '', help = ''], { program }) => {
      const field = newField(type as string, label as string, help as string, program);
      items(f[1]).push(field);
      return field;
    }),
  method('Dialog', 'addFieldValue', [...params(['_type', STR]), { name: '_value', type: ANYTYPE }, ...params(['_label?', STR], ['_help?', STR])], classType('DialogField'),
    'Adds a field with a start value.', (f, [type, value, label = '', help = ''], context) => {
      const field = newField(type as string, label as string, help as string, context.program);
      field.f[2] = context.convert(value, field.f[0] as string);
      items(f[1]).push(field);
      return field;
    }),
  method('Dialog', 'addGroup', params(['_caption?', STR]), classType('DialogGroup'), 'Starts a group of fields.', (f, [label = '']) => {
    const group: Obj = { cls: 'DialogGroup', f: ['group', label, null] };
    items(f[1]).push(group);
    return group;
  }),
  method('Dialog', 'addTabPage', params(['_caption?', STR]), classType('DialogGroup'), 'Starts a group of fields. The playground shows no tabs.', (f, [label = '']) => {
    const group: Obj = { cls: 'DialogGroup', f: ['group', label, null] };
    items(f[1]).push(group);
    return group;
  }),
  method('DialogGroup', 'caption', params(['_caption?', STR]), STR, 'Gives the title of the group, or sets it.', (f, [t]) => (t === undefined ? f[1] : (f[1] = t))),
  method('Dialog', 'addText', params(['_text', STR]), VOID, 'Adds a line of text.', (f, [text]) => ((f[3] = [f[3], text].filter(Boolean).join('\n')), null)),
  {
    ...method('Dialog', 'run', [], VOID, 'Shows the window and waits.', () => null),
    run: ([self], { program }) => {
      const [title, fields, , text = ''] = (self as Obj).f;
      throw new Ask({
        kind: 'dialog', level: 'question', title: title as string, text: text as string, buttons: [OK, CANCEL], standard: 'Ok',
        fields: items(fields).map((field) => toInput(field as Obj, program)),
      }, self);
    },
  },
  method('Dialog', 'closedOk', [], BOOLEAN, 'Tells whether the window was closed with OK.', (f) => f[2]),
  method('DialogField', 'value', [{ name: '_value', type: ANYTYPE, optional: true }], ANYTYPE, 'Gives the value of the field, or sets it.', (f, [v], context) => {
    const key = f[0] as string;
    if (v !== undefined) f[2] = context.convert(v, key);
    return boxed(key, f[2]);
  }),
  method('DialogField', 'enabled', params(['_enabled', BOOLEAN]), VOID, 'With false, nobody can change the value.', (f, [on]) => ((f[4] = !on), null)),
  method('DialogField', 'helpText', params(['_help', STR]), VOID, 'Sets the text that explains the field.', (f, [t]) => ((f[3] = t), null)),
  method('DialogField', 'label', params(['_label?', STR]), STR, 'Gives the text in front of the field, or sets it.', (f, [t]) => (t === undefined ? f[1] : (f[1] = t))),
];

/** The number of a row from 1 on, or that of a field. */
function numberOf(view: FormView, what: string, value: string): number {
  return what === 'row' ? Number(value) + 1 : view.columns.find((c) => c.name === value)!.id;
}

/** The value the program goes on with. */
export function answerValue(question: Question, target: Value, answer: Answer): Value {
  if (question.kind === 'form') return { items: [answer.button, ...(answer.values ?? []).map((v, i) => (i === 0 && ['row', 'edit'].includes(answer.button) ? numberOf(question, answer.button, v) : v))] };
  if (question.kind === 'box') return DialogButton[answer.button];
  const { f } = target as Obj;
  f[2] = answer.button === 'Ok';
  if (f[2]) {
    items(f[1]).forEach((field, i) => {
      const own = (field as Obj).f;
      if (own[0] !== 'group' && !own[4]) own[2] = fromInput(own[0] as string, answer.values?.[i] ?? '');
    });
  }
  return null;
}

export const DIALOGS: Builtin[] = [...BOX, ...DIALOG];
