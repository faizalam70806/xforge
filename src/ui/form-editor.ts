// The editor of a form file: what the form shows and which buttons it has. Its methods are in the code editor.

import { readForm, retable, withPart, writeFormFile, type FormButton, type FormDesign, type FormField } from '../engine/forms.ts';
import type { Diagnostic } from '../engine/source.ts';
import { splitTableFile } from '../engine/tables.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import { Grid } from './grid.ts';
import type { TableChoice } from './table-editor.ts';

export interface FormHost {
  /** The tables and views that a form can show. */
  readable(): TableChoice[];
  /** Shows this line of the code of the form. */
  openCode(id: string, line: number): void;
}

const EMPTY: FormDesign = { caption: '', table: '', edit: true, create: true, delete: true, fields: [], buttons: [] };
/** A new table brings its first fields along. */
const FIRST_FIELDS = 6;

const same = (a: string, b: string | undefined): boolean => a.toLowerCase() === b?.toLowerCase();

/** Where the parts of the file are: the line of the settings, and those of the first field and button. */
export function formLines(text: string): { settings: number; fields: number; buttons: number } {
  const { design, at } = splitTableFile(text);
  const settings = text.slice(0, at).split('\n').length;
  return { settings, fields: settings + 1, buttons: settings + 2 + (readForm(design)?.fields.length ?? 0) };
}

export class FormEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: Pick<EditorEvents, 'changed' | 'cursor'>;
  private readonly host: FormHost;
  private readonly names = h('datalist', { id: 'form-fields' });
  private readonly caption = h('input', { autocomplete: 'off', oninput: () => this.set({ caption: this.caption.value }) });
  private readonly table = h('select', { onchange: () => this.setTable(this.table.value) });
  private readonly checks = {
    edit: h('input', { type: 'checkbox', onchange: () => this.set({ edit: this.checks.edit.checked }) }),
    create: h('input', { type: 'checkbox', onchange: () => this.set({ create: this.checks.create.checked }) }),
    delete: h('input', { type: 'checkbox', onchange: () => this.set({ delete: this.checks.delete.checked }) }),
  };
  private readonly checkLine: HTMLElement;
  private readonly fields: Grid<FormField>;
  private readonly buttons: Grid<FormButton>;
  private readonly fieldPart: HTMLElement;
  private readonly form: HTMLElement;
  private readonly damaged = h('p', { hidden: true }, 'The design of this form is damaged and cannot be shown. Delete the file and create the form again.');
  private id = '';
  private text = '';
  private design: FormDesign = EMPTY;
  private readOnly = false;

  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>, host: FormHost) {
    this.events = events;
    this.host = host;
    this.fields = new Grid<FormField>({
      what: 'field',
      columns: [
        {
          label: 'Name', get: (f) => f.name, set: (f, v) => (f.name = String(v).trim()),
          props: { list: 'form-fields', onfocus: () => this.names.replaceChildren(...this.fieldNames(this.design.table).map((n) => h('option', { value: n }))) },
        },
        { label: 'Label', get: (f) => f.label, set: (f, v) => (f.label = String(v)), placeholder: () => 'As in the table' },
        { label: 'Can change', className: 'grid-check', check: true, get: (f) => f.edit, set: (f, v) => (f.edit = v === true) },
      ],
      create: (all) => ({ name: this.fieldNames(this.design.table).find((n) => !all.some((f) => same(f.name, n))) ?? '', label: '', edit: true }),
      changed: () => this.store(),
    });
    this.buttons = new Grid<FormButton>({
      what: 'button',
      columns: [
        { label: 'Name', get: (b) => b.name, set: (b, v) => (b.name = String(v).trim()) },
        { label: 'Text', get: (b) => b.text, set: (b, v) => (b.text = String(v)), placeholder: (b) => b.name },
      ],
      create: (all) => {
        const count = (n: number): string => (all.some((b) => same(b.name, `Button${n}`)) ? count(n + 1) : `Button${n}`);
        return { name: count(1), text: '' };
      },
      changed: () => this.store(),
      action: { icon: 'class', label: (b) => `Write what ${b.name || 'this button'} does`, run: (b) => this.openPart('button', b.name) },
    });
    this.checkLine = h(
      'div',
      { class: 'form-checks' },
      h('label', { class: 'form-check' }, this.checks.edit, 'Rows can be changed'),
      h('label', { class: 'form-check' }, this.checks.create, 'Rows can be added'),
      h('label', { class: 'form-check' }, this.checks.delete, 'Rows can be deleted'),
    );
    this.fieldPart = h(
      'div', {},
      h('h2', {}, 'Fields'),
      h('p', { class: 'form-note' }, 'The columns of the grid. A field that cannot change can still be filled in for a new row.'),
      this.fields.element,
    );
    this.form = h(
      'div',
      { class: 'form' },
      h('p', { class: 'form-help' }, 'Press Run to open the form. It is simpler than a form of F&O: one table, a grid and buttons.'),
      h('div', { class: 'form-settings' }, h('label', {}, 'Title', this.caption), h('label', {}, 'Table', this.table), this.checkLine),
      this.fieldPart,
      h('h2', {}, 'Buttons'),
      this.buttons.element,
      this.names,
    );
    this.element = h('div', { class: 'form-editor', tabindex: '-1' }, this.form, this.damaged);
  }

  show(id: string, text: string, { readOnly = false }: ShowOptions = {}): void {
    if (id === this.id) return this.setText(id, text);
    this.id = id;
    this.readOnly = readOnly;
    this.load(text);
    this.events.cursor(0, 0);
  }

  close(id: string): void {
    if (id === this.id) this.id = '';
  }

  setText(id: string, text: string): void {
    if (id === this.id && text !== this.text) this.load(text);
    else this.showTables();
  }

  private load(text: string): void {
    this.text = text;
    const design = readForm(splitTableFile(text).design);
    this.form.hidden = !design;
    this.damaged.hidden = Boolean(design);
    this.design = design ?? EMPTY;
    const { readOnly } = this;
    this.caption.value = this.design.caption;
    this.caption.readOnly = readOnly;
    for (const name of ['edit', 'create', 'delete'] as const) {
      this.checks[name].checked = this.design[name];
      this.checks[name].disabled = readOnly;
    }
    this.showTables();
    this.fields.load(this.design.fields, readOnly);
    this.buttons.load(this.design.buttons, readOnly);
  }

  private showTables(): void {
    const { table } = this.design;
    const names = this.host.readable().filter((t) => t.design.type === 'Regular').map((t) => t.name).sort();
    const known = names.find((n) => same(n, table));
    this.table.replaceChildren(h('option', { value: '' }, 'None: only buttons'), ...[...(table && !known ? [table] : []), ...names].map((n) => h('option', { value: n }, n)));
    this.table.value = known ?? table;
    this.table.disabled = this.readOnly;
    this.checkLine.hidden = this.fieldPart.hidden = !table;
  }

  /** Also those of the tables above. */
  private fieldNames(table: string): string[] {
    const all = this.host.readable();
    const seen: TableChoice[] = [];
    for (let t = all.find((x) => same(x.name, table)); t && !seen.includes(t); t = all.find((x) => same(x.name, t!.design.extends))) seen.push(t);
    return seen.reverse().flatMap((t) => t.design.fields.map((f) => f.name)).filter(Boolean);
  }

  private setTable(table: string): void {
    const before = this.design.table;
    const names = this.fieldNames(table);
    // The columns can stay when the new table has all of them. Else it brings its own ones.
    if (!table) this.design.fields = [];
    else if (!this.design.fields.length || !this.design.fields.every((f) => names.some((n) => same(n, f.name)))) {
      const key = this.host.readable().find((t) => same(t.name, table))?.design.indexes.find((x) => x.unique)?.fields ?? [];
      this.design.fields = names.slice(0, FIRST_FIELDS).map((name) => ({ name, label: '', edit: !key.some((k) => same(k, name)) }));
    }
    if (before && table) this.text = writeFormFile(retable(splitTableFile(this.text).code, before, table), this.design);
    this.set({ table });
    this.showTables();
    this.fields.load(this.design.fields, this.readOnly);
  }

  private openPart(part: 'button' | 'source', name: string): void {
    const { code } = splitTableFile(this.text);
    const found = this.readOnly || !/^[A-Za-z_]\w*$/.test(name) ? { code, line: 1 } : withPart(code, part, name);
    if (found.code !== code) {
      this.text = writeFormFile(found.code, this.design);
      this.events.changed(this.id, this.text);
    }
    this.host.openCode(this.id, found.line);
  }

  private set(part: Partial<FormDesign>): void {
    Object.assign(this.design, part);
    this.store();
  }

  private store(): void {
    this.text = writeFormFile(splitTableFile(this.text).code, this.design);
    this.events.changed(this.id, this.text);
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    if (id !== this.id) return;
    const lines = formLines(this.text);
    this.fields.setErrors(lines.fields, errors);
    this.buttons.setErrors(lines.buttons, errors);
  }

  goTo(line: number): void {
    const lines = formLines(this.text);
    if (line >= lines.buttons) this.buttons.focusRow(line - lines.buttons);
    else if (line >= lines.fields && this.design.fields.length) this.fields.focusRow(Math.min(line - lines.fields, this.design.fields.length - 1));
    else (this.design.table || line > lines.settings ? this.table : this.caption).focus();
  }

  focus(): void {
    if (this.readOnly) this.element.focus();
    else this.caption.focus();
    this.element.scrollTop = 0;
  }

  setTheme(): void {}
}
