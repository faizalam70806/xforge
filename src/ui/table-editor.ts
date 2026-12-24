// The editor of a table file. Its fields and indexes are in a grid, its methods in the code editor.

import { readDesign, splitTableFile, TABLE_KINDS, writeTableFile, type FieldDesign, type IndexDesign, type TableDesign } from '../engine/tables.ts';
import type { Diagnostic, Fix } from '../engine/source.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import { Grid } from './grid.ts';

const KIND_TEXT: Record<TableDesign['type'], string> = {
  Regular: 'Regular: the rows stay',
  InMemory: 'InMemory: each variable has its own rows',
  TempDB: 'TempDB: temporary, but it can be joined',
};
const EMPTY: TableDesign = { label: '', type: 'Regular', company: true, created: false, modified: false, fields: [], indexes: [] };

/** Where the parts of the file are: the line of the settings, and those of the first field and index. */
export function designLines(text: string): { settings: number; fields: number; indexes: number } {
  const { design, at } = splitTableFile(text);
  const settings = text.slice(0, at).split('\n').length;
  return { settings, fields: settings + 1, indexes: settings + 2 + (readDesign(design)?.fields.length ?? 0) };
}

export class TableEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: Pick<EditorEvents, 'changed' | 'cursor'>;
  private readonly types = h('datalist', { id: 'field-types' });
  private readonly label = h('input', { autocomplete: 'off', oninput: () => this.set({ label: this.label.value }) });
  private readonly kind = h('select', { onchange: () => this.set({ type: this.kind.value as TableDesign['type'] }) }, ...TABLE_KINDS.map((k) => h('option', { value: k }, KIND_TEXT[k])));
  private readonly checks = {
    company: h('input', { type: 'checkbox', onchange: () => this.set({ company: this.checks.company.checked }) }),
    created: h('input', { type: 'checkbox', onchange: () => this.set({ created: this.checks.created.checked }) }),
    modified: h('input', { type: 'checkbox', onchange: () => this.set({ modified: this.checks.modified.checked }) }),
  };
  private readonly fields: Grid<FieldDesign>;
  private readonly indexes: Grid<IndexDesign>;
  private readonly form: HTMLElement;
  private readonly damaged = h('p', { hidden: true }, 'The fields of this table are damaged and cannot be shown. Delete the file and create the table again.');
  private id = '';
  private text = '';
  private design: TableDesign = EMPTY;
  private readOnly = false;

  /** "types" gives the names that a field can have as its type. */
  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>, types: () => string[]) {
    this.events = events;
    this.fields = new Grid<FieldDesign>({
      what: 'field',
      columns: [
        { label: 'Name', get: (f) => f.name, set: (f, v) => (f.name = String(v).trim()) },
        {
          label: 'Type', get: (f) => f.type, set: (f, v) => (f.type = String(v).trim()),
          props: { list: 'field-types', onfocus: () => this.types.replaceChildren(...types().map((t) => h('option', { value: t }))) },
        },
        { label: 'Label', get: (f) => f.label, set: (f, v) => (f.label = String(v)), placeholder: (f) => f.name },
        { label: 'Mandatory', className: 'grid-check', check: true, get: (f) => f.mandatory, set: (f, v) => (f.mandatory = v === true) },
      ],
      create: () => ({ name: '', type: 'str 20', label: '', mandatory: false }),
      changed: () => this.store(),
    });
    this.indexes = new Grid<IndexDesign>({
      what: 'index',
      columns: [
        { label: 'Name', get: (x) => x.name, set: (x, v) => (x.name = String(v).trim()) },
        {
          label: 'Fields, with a comma between them', get: (x) => x.fields.join(', '),
          set: (x, v) => (x.fields = String(v).split(',').map((f) => f.trim()).filter(Boolean)),
        },
        { label: 'Unique', className: 'grid-check', check: true, get: (x) => x.unique, set: (x, v) => (x.unique = v === true) },
      ],
      create: (all) => ({ name: `Idx${all.length + 1}`, fields: [], unique: false }),
      changed: () => this.store(),
    });
    this.form = h(
      'div',
      { class: 'form' },
      h(
        'div',
        { class: 'form-settings' },
        h('label', {}, 'Label', this.label),
        h('label', {}, 'Rows', this.kind),
        h(
          'div',
          { class: 'form-checks' },
          h('label', { class: 'form-check' }, this.checks.company, 'Each company has its own rows'),
          h('label', { class: 'form-check' }, this.checks.created, 'Keep who created a row, and when'),
          h('label', { class: 'form-check' }, this.checks.modified, 'Keep who changed a row, and when'),
        ),
      ),
      h('h2', {}, 'Fields'),
      this.fields.element,
      h('h2', {}, 'Indexes'),
      this.indexes.element,
      this.types,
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
  }

  private load(text: string): void {
    this.text = text;
    const design = readDesign(splitTableFile(text).design);
    this.form.hidden = !design;
    this.damaged.hidden = Boolean(design);
    this.design = design ?? EMPTY;
    const { readOnly } = this;
    this.label.value = this.design.label;
    this.label.readOnly = readOnly;
    this.kind.value = this.design.type;
    this.kind.disabled = readOnly;
    for (const name of ['company', 'created', 'modified'] as const) {
      this.checks[name].checked = this.design[name];
      this.checks[name].disabled = readOnly;
    }
    this.fields.load(this.design.fields, readOnly);
    this.indexes.load(this.design.indexes, readOnly);
  }

  private set(part: Partial<TableDesign>): void {
    Object.assign(this.design, part);
    this.store();
  }

  private store(): void {
    this.text = writeTableFile(splitTableFile(this.text).code, this.design);
    this.events.changed(this.id, this.text);
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    if (id !== this.id) return;
    const lines = designLines(this.text);
    this.fields.setErrors(lines.fields, errors);
    this.indexes.setErrors(lines.indexes, errors);
  }

  goTo(line: number): void {
    const lines = designLines(this.text);
    if (line >= lines.indexes) this.indexes.focusRow(line - lines.indexes);
    else if (line >= lines.fields) this.fields.focusRow(Math.min(line - lines.fields, this.design.fields.length - 1));
    else this.label.focus();
  }

  focus(): void {
    if (this.readOnly) this.element.focus();
    else if (this.design.fields.length) this.fields.focusRow(0);
    else this.label.focus();
    this.element.scrollTop = 0;
  }

  setTheme(): void {}
}

/** The code editor with the methods of a table. It never shows the lines with the fields. */
export class TableCodeEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly editor: CodeEditor;
  private code = '';

  constructor(editor: CodeEditor) {
    this.editor = editor;
    this.element = editor.element;
  }

  show(id: string, text: string, { readOnly = false }: ShowOptions = {}): void {
    this.code = splitTableFile(text).code;
    this.editor.show(id, this.code, { readOnly });
    this.editor.setText(id, this.code);
  }

  close(id: string): void {
    this.editor.close(id);
  }

  /** The file has no empty lines at the end of the code, but while somebody types there can be some. */
  typed(code: string): void {
    this.code = code;
  }

  setText(id: string, text: string): void {
    const { code } = splitTableFile(text);
    if (code.trimEnd() !== this.code.trimEnd()) this.editor.setText(id, (this.code = code));
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    const count = this.code.split('\n').length;
    this.editor.setErrors(id, errors.filter((d) => d.line <= count));
  }

  apply(edits: Fix['edits']): void {
    this.editor.apply?.(edits);
  }

  format(): void {
    this.editor.format?.();
  }

  setBreaks(id: string, lines: number[]): void {
    this.editor.setBreaks?.(id, lines);
  }

  reveal(line: number): void {
    this.editor.reveal?.(line);
  }

  setStop(id: string, line: number | undefined, isTop?: boolean): void {
    this.editor.setStop?.(id, line, isTop);
  }

  goTo(line: number, col: number): void {
    this.editor.goTo(line, col);
  }

  focus(): void {
    this.editor.focus();
  }

  setTheme(): void {}
}
