// Form files: a simple form with one table, a grid and buttons. The design is a block behind the code, as in a table file.
// A class inside of the form, such as [DataSource] class CustTable, becomes a class of its own with the name Form.CustTable.

import type { ClassDecl, FieldDecl, TypeRef } from './ast.ts';
import type { ProjectSymbols } from './checker.ts';
import { findAttribute, findField, nameArgument, objectFields, type ClassSymbol } from './classes.ts';
import { endOfLine, fieldDecl, isOff, RECID, splitFile, writeFile, type TableKind } from './tables.ts';
import { tokenize } from './lexer.ts';
import { DiagnosticBag, type SourceFile } from './source.ts';
import { typeKey } from './types.ts';

/** A column of the grid. */
export interface FormField {
  name: string;
  /** Without one, the column has the label of the field. */
  label: string;
  /** Can somebody change the value of a row that is saved already? */
  edit: boolean;
}

export interface FormButton {
  name: string;
  text: string;
}

export interface FormDesign {
  caption: string;
  /** The table behind the grid. A form without one has only buttons. */
  table: string;
  edit: boolean;
  create: boolean;
  delete: boolean;
  fields: FormField[];
  buttons: FormButton[];
}

/** A form as the checker knows it. */
export interface FormInfo extends FormDesign {
  settingsAt: number;
  fieldAt: number[];
  buttonAt: number[];
}

/** What the running program knows about a form. */
export interface FormCode {
  caption: string;
  edit: boolean;
  create: boolean;
  delete: boolean;
  /** The places of the record and of its data source in the form, and the class of the data source. */
  source?: { record: number; at: number; cls: number; name: string };
  columns: { name: string; label: string; at: number; type: string; edit: boolean; mandatory: boolean }[];
  buttons: { name: string; text: string; at: number; cls: number }[];
}

const MARK = 'form';
/** Whatever belongs to the playground itself starts with this word. */
const SOURCE_CLASS = 'FormDataSource';
const BUTTON_CLASS = 'FormButtonControl';

export const splitFormFile = splitFile;

/** One field or button per line, as in a table file. */
export function writeFormFile(code: string, d: FormDesign): string {
  const lines = (list: object[]): string => (list.length ? `${list.map((x) => JSON.stringify(x)).join(',\n')}\n` : '');
  const head = JSON.stringify({ caption: d.caption, table: d.table, edit: d.edit, create: d.create, delete: d.delete }).slice(0, -1);
  const fields = d.fields.map(({ name, label, edit }) => ({ name, label, edit }));
  const buttons = d.buttons.map(({ name, text }) => ({ name, text }));
  return writeFile(code, MARK, `${head},"fields":[\n${lines(fields)}],"buttons":[\n${lines(buttons)}]}`);
}

export function readForm(design: string): FormDesign | undefined {
  try {
    const data = JSON.parse(design) as Partial<FormDesign>;
    if (!Array.isArray(data.fields) || !Array.isArray(data.buttons)) return undefined;
    return {
      caption: String(data.caption ?? ''), table: String(data.table ?? ''), edit: data.edit !== false, create: data.create !== false, delete: data.delete !== false,
      fields: data.fields.map((f) => ({ name: String(f.name ?? ''), label: String(f.label ?? ''), edit: f.edit !== false })),
      buttons: data.buttons.map((b) => ({ name: String(b.name ?? ''), text: String(b.text ?? '') })),
    };
  } catch {
    return undefined;
  }
}

/** Reads the design and reports what is wrong with the names. checkForm looks at the table. */
export function parseForm(file: SourceFile, bag: DiagnosticBag): FormInfo {
  const { design, at } = splitFile(file.text);
  const data = readForm(design);
  if (!data) {
    bag.add('syntax', 'This form file is damaged. Its fields and buttons cannot be read.', Math.min(at, file.text.length - 1), file.text.length);
    return { caption: '', table: '', edit: false, create: false, delete: false, fields: [], buttons: [], settingsAt: at, fieldAt: [], buttonAt: [] };
  }
  const first = bag.lineOf(at);
  const start = (line: number): number => bag.starts[line] ?? 0;
  const report = (message: string, from: number): void => bag.add('name', message, from, endOfLine(file.text, from));
  const info: FormInfo = { ...data, fields: [], buttons: [], settingsAt: at, fieldAt: [], buttonAt: [] };
  if (data.table && !/^[A-Za-z_]\w*$/.test(data.table)) {
    report(`${data.table} cannot be the name of a table.`, at);
    info.table = '';
  }
  const columns = new Set<string>();
  data.fields.forEach((f, i) => {
    const from = start(first + 1 + i);
    if (!f.name) return report('This field has no name.', from);
    if (columns.has(f.name.toLowerCase())) return report(`The field ${f.name} is there twice.`, from);
    columns.add(f.name.toLowerCase());
    info.fields.push(f);
    info.fieldAt.push(from);
  });
  const taken = new Set([info.table, `${info.table}_ds`, 'element', 'this', file.name].map((n) => n.toLowerCase()));
  data.buttons.forEach((b, i) => {
    const from = start(first + data.fields.length + 2 + i);
    if (!/^[A-Za-z_]\w*$/.test(b.name)) return report(b.name ? `${b.name} cannot be the name of a button. Use letters, digits and _.` : 'This button has no name.', from);
    if (taken.has(b.name.toLowerCase())) return report(`The name ${b.name} is there twice. Give the button another one.`, from);
    taken.add(b.name.toLowerCase());
    info.buttons.push(b);
    info.buttonAt.push(from);
  });
  return info;
}

const isNamed = (decl: ClassDecl, attribute: string): boolean => decl.attributes.some((a) => a.name.toLowerCase().replace(/attribute$/, '') === attribute);

/** The classes of a form file: the form with its variables for the record, the data source and the buttons, and one class for each class inside. */
export function formDecls(file: SourceFile, form: FormInfo, classes: ClassDecl[], bag: DiagnosticBag, extended: ReadonlySet<string> = new Set()): ClassDecl[] {
  const [decl, second] = classes;
  const { settingsAt } = form;
  const at = { start: settingsAt, end: endOfLine(file.text, settingsAt) };
  if (second) bag.add('syntax', `A form file has only the class ${file.name}. Classes for its data source and buttons stand inside of it.`, second.nameStart, second.nameEnd);
  if (decl) {
    if (decl.name.toLowerCase() !== file.name.toLowerCase()) bag.add('name', `The code of this form must be the class ${file.name}.`, decl.nameStart, decl.nameEnd);
    if (decl.base?.name.toLowerCase() !== 'formrun') bag.add('name', `Write public class ${file.name} extends FormRun.`, decl.nameStart, decl.nameEnd);
    if (!isNamed(decl, 'form')) bag.add('name', `Write [Form] in front of the class ${file.name}.`, decl.nameStart, decl.nameEnd);
    for (const m of decl.methods) if (m.name.toLowerCase() === 'new') bag.unsupported('the method new in a form. Use init', m.nameStart, m.nameEnd);
  }
  const inner = new Map<string, ClassDecl>();
  for (const c of decl?.inner ?? []) {
    const named = insideOf(file, form, c, bag);
    if (!named) continue;
    if (inner.has(named)) bag.add('name', `The form has the class ${c.name} already.`, c.nameStart, c.nameEnd);
    else inner.set(named, c);
  }
  // An extension needs a class to extend, also when the form has none for this part.
  for (const name of [form.table, ...form.buttons.map((b) => b.name)]) {
    if (!name || inner.has(name.toLowerCase()) || !extended.has(`${file.name}.${name}`.toLowerCase())) continue;
    inner.set(name.toLowerCase(), { name, nameStart: at.start, nameEnd: at.end, modifiers: ['public'], isInterface: false, attributes: [], interfaces: [], fields: [], methods: [], ...at });
  }
  const hidden = (name: string): TypeRef => ({ name, isHidden: true, ...at });
  const variable = (name: string, type: string): FieldDecl => ({ ...fieldDecl(name, at.start, at.end), type: hidden(type) });
  const typeOf = (name: string, usual: string): string => (inner.has(name.toLowerCase()) ? `${file.name}.${inner.get(name.toLowerCase())!.name}` : usual);
  const own = [
    ...(form.table ? [variable(form.table, form.table), variable(`${form.table}_ds`, typeOf(form.table, SOURCE_CLASS))] : []),
    ...form.buttons.map((b, i): FieldDecl => {
      const where = { start: form.buttonAt[i], end: endOfLine(file.text, form.buttonAt[i]) };
      return { ...fieldDecl(b.name, where.start, where.end), type: hidden(typeOf(b.name, BUTTON_CLASS)) };
    }),
  ];
  const none = { isInterface: false, attributes: [], interfaces: [], fields: [], methods: [] };
  return [
    {
      ...none, ...(decl ?? { name: file.name, nameStart: 0, nameEnd: 1, modifiers: ['public'], start: 0, end: 1 }),
      attributes: (decl?.attributes ?? []).filter((a) => !/^form(attribute)?$/i.test(a.name)), base: hidden('FormRun'), fields: [...own, ...(decl?.fields ?? [])], inner: undefined,
    },
    ...[...inner.values()].map((c): ClassDecl => ({
      ...c, name: `${file.name}.${c.name}`, attributes: [], interfaces: [], fields: [], outer: file.name,
      base: { ...hidden(c.name.toLowerCase() === form.table.toLowerCase() ? SOURCE_CLASS : BUTTON_CLASS), start: c.nameStart, end: c.nameEnd },
    })),
  ];
}

/** The name of the part that a class inside of a form belongs to, in lower case. */
function insideOf(file: SourceFile, form: FormInfo, c: ClassDecl, bag: DiagnosticBag): string | undefined {
  const report = (message: string): undefined => void bag.add('name', message, c.nameStart, c.nameEnd);
  const key = c.name.toLowerCase();
  const control = c.attributes.find((a) => /^control(attribute)?$/i.test(a.name));
  const kind = control?.args[0]?.k === 'str' ? control.args[0].value : '';
  const other = c.attributes.find((a) => a !== control && !/^datasource(attribute)?$/i.test(a.name));
  if (other) return void bag.unsupported(`[${other.name}] at a class inside of a form`, other.start, other.end);
  if (control && kind.toLowerCase() !== 'button') return void bag.unsupported(kind ? `a control of the kind ${kind}. A form here has a grid and buttons` : '[Control] without the kind "Button"', control.start, control.end);
  if (control && isNamed(c, 'datasource')) return report('A class inside of a form belongs to a data source or to a button, not to both.');
  if (!control && !isNamed(c, 'datasource')) return report(`Write [DataSource] or [Control("Button")] in front of the class ${c.name}.`);
  if (control && !form.buttons.some((b) => b.name.toLowerCase() === key)) return report(`The form ${file.name} has no button ${c.name}. Add it to the buttons of the design.`);
  if (!control && key !== form.table.toLowerCase()) return report(form.table ? `The table of this form is ${form.table}, so this class must have that name.` : `The form ${file.name} has no table. Choose one in its design.`);
  if (c.base) return report('Leave out extends. A class inside of a form gets its base class by itself.');
  if (c.interfaces.length) bag.unsupported('a class inside of a form that implements an interface', c.interfaces[0].start, c.interfaces[0].end);
  if (c.fields.length) bag.unsupported('variables in a class inside of a form. Declare them in the form', c.fields[0].start, c.fields[0].end);
  for (const field of c.inner ?? []) bag.unsupported(isNamed(field, 'datafield') ? 'methods of a field of a data source. Use modifiedField or validateField of the table' : 'a class inside of a class of a form', field.nameStart, field.nameEnd);
  for (const m of c.methods) {
    if (m.name.toLowerCase() === 'new') bag.unsupported('the method new in a class inside of a form', m.nameStart, m.nameEnd);
    if (m.modifiers.includes('static')) bag.unsupported('a static method in a class inside of a form', m.nameStart, m.nameEnd);
  }
  return key;
}

/** The part of a form that [ExtensionOf(formDataSourceStr(Form, CustTable))] names, such as form.custtable. */
export function extendedPart(decl: ClassDecl): string | undefined {
  const argument = findAttribute(decl.attributes, 'ExtensionOf')?.args[0];
  const [form, part] = [nameArgument(argument), nameArgument(argument, 1)];
  return form && part && /^form(datasource|control)str$/.test(form.by) ? `${form.name}.${part.name}`.toLowerCase() : undefined;
}

const HAVE_ROWS: TableKind = 'Regular';

/** The table of the design and its fields. */
export function checkForm(symbols: ProjectSymbols, cls: ClassSymbol, bag: DiagnosticBag): void {
  const form = cls.form!;
  const report = (message: string, from: number): void => bag.add('name', message, from, endOfLine(bag.file.text, from));
  if (!form.table) {
    if (form.fields.length) report('The grid needs a table. Choose one in the design.', form.fieldAt[0]);
    return;
  }
  const table = symbols.classes.get(form.table.toLowerCase());
  if (!table?.table || table.name === 'Common') return report(`The table ${form.table} does not exist in this project.`, form.settingsAt);
  if (table.table.type !== HAVE_ROWS) bag.unsupported(`a form for ${table.name}, whose rows belong to a variable`, form.settingsAt, endOfLine(bag.file.text, form.settingsAt));
  if (table.table.abstract) bag.unsupported(`a form for ${table.name}, because it is abstract`, form.settingsAt, endOfLine(bag.file.text, form.settingsAt));
  form.fields.forEach((f, i) => {
    const field = findField(table, f.name);
    if (!field || isOff(table.table!, field.index)) report(`The table ${table.name} has no field ${f.name}.`, form.fieldAt[i]);
  });
}

export function formCode(symbols: ProjectSymbols, cls: ClassSymbol): FormCode | undefined {
  const { form } = cls;
  if (!form) return undefined;
  const place = (name: string): number => findField(cls, name)!.index;
  const classFor = (name: string, usual: string): number => (symbols.classes.get(`${cls.name}.${name}`.toLowerCase()) ?? symbols.classes.get(usual.toLowerCase()))!.index;
  const table = form.table ? symbols.classes.get(form.table.toLowerCase()) : undefined;
  const isView = Boolean(table?.table?.view);
  return {
    caption: form.caption || cls.name, edit: form.edit && !isView, create: form.create && !isView, delete: form.delete && !isView,
    source: table?.table && { record: place(form.table), at: place(`${form.table}_ds`), cls: classFor(form.table, SOURCE_CLASS), name: table.name },
    columns: form.fields.flatMap((f) => {
      const field = table?.table && findField(table, f.name);
      if (!field) return [];
      const design = field.owner.table?.fields.find((d) => d.name.toLowerCase() === field.name.toLowerCase());
      return [{ name: field.name, label: f.label || design?.label || field.name, at: field.index, type: typeKey(field.type), edit: f.edit && field.index > RECID && Boolean(design), mandatory: design?.mandatory ?? false }];
    }),
    buttons: form.buttons.map((b) => ({ name: b.name, text: b.text || b.name, at: place(b.name), cls: classFor(b.name, BUTTON_CLASS) })),
  };
}

/** The variable of the form with this name, for the code of a class inside of it. */
export function outerField(symbols: ProjectSymbols, cls: ClassSymbol | undefined, key: string): { form: ClassSymbol; field?: ReturnType<typeof findField>; link: number } | undefined {
  // An extension of a data source or button reaches the form through element only (Microsoft's page about Chain of Command).
  if (cls?.target && key !== 'element') return undefined;
  const part = cls?.target ?? cls;
  const form = part?.decl.outer ? symbols.classes.get(part.decl.outer.toLowerCase()) : undefined;
  if (!form) return undefined;
  const field = key === 'element' ? undefined : findField(form, key);
  if (key !== 'element' && !field) return undefined;
  return { form, field, link: objectFields(part!).findIndex((f) => f.name === 'playgroundForm') };
}

/** The places in the code of a form that name its table: the record, the class of the data source, and the word in front of _ds. */
export function namesOfTable(code: string, table: string, file: SourceFile = { id: '', name: '', text: code }): number[] {
  const word = table.toLowerCase();
  const { tokens } = tokenize(code, new DiagnosticBag(file));
  return tokens.flatMap((t, i) => (t.kind === 'id' && (t.word === word || t.word === `${word}_ds`) && tokens[i - 1]?.word !== '.' ? [t.start] : []));
}

/** The code of a form when it shows another table. */
export const retable = (code: string, from: string, to: string): string => namesOfTable(code, from).reduceRight((text, at) => text.slice(0, at) + to + text.slice(at + from.length), code);

/** The code of a form with a class for one of its parts, and the line of this class. It adds the class when there is none, and gives the empty line in its method. */
export function withPart(code: string, part: 'button' | 'source', name: string): { code: string; line: number } {
  const [attribute, method] = part === 'button' ? ['Control("Button")', 'clicked'] : ['DataSource', 'init'];
  const found = new RegExp(`^.*\\bclass\\s+${name}\\b`, 'im').exec(code);
  const end = code.lastIndexOf('}');
  if (found || end < 0) return { code, line: found ? code.slice(0, found.index).split('\n').length : 1 };
  const before = code.slice(0, end).trimEnd();
  const space = before.endsWith('{') ? '\n' : '\n\n';
  const text = `    [${attribute}]\n    class ${name}\n    {\n        public void ${method}()\n        {\n            super();\n            \n        }\n    }\n`;
  return { code: `${before}${space}${text}${code.slice(end)}`, line: `${before}${space}`.split('\n').length + 6 };
}
