// The editor of a table file. Its fields and indexes are in a grid, its methods in the code editor.

import { readDesign, relationOf, splitTableFile, TABLE_KINDS, VALID_FROM, VALID_TO, writeTableFile, type FieldDesign, type IndexDesign, type PeriodDesign, type TableDesign } from '../engine/tables.ts';
import type { Diagnostic, Fix } from '../engine/source.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import { Grid } from './grid.ts';
import { ViewForm } from './view-form.ts';

const KIND_TEXT: Record<TableDesign['type'], string> = {
  Regular: 'Regular: the rows stay',
  InMemory: 'InMemory: each variable has its own rows',
  TempDB: 'TempDB: temporary, but it can be joined',
};
const PERIOD_TEXT: Record<PeriodDesign['type'], string> = {
  Date: `Days: from ${VALID_FROM} to ${VALID_TO}`,
  UtcDateTime: `Days with a time: from ${VALID_FROM} to ${VALID_TO}`,
};
const EMPTY: TableDesign = { label: '', type: 'Regular', company: true, created: false, modified: false, fields: [], indexes: [] };

/** Another table of the project, which this one can extend. */
export interface TableChoice {
  name: string;
  design: TableDesign;
}
export interface TableHost {
  /** The names that a field can have as its type. */
  types(): string[];
  tables(): TableChoice[];
  /** Those that a view can read: also all practice tables. */
  readable(): TableChoice[];
  nameOf(id: string): string;
  /** Gives a table the field that it needs before others can extend it. */
  makeBase(name: string): void;
}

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
  private readonly base = h('select', { onchange: () => this.extend(this.base.value) });
  private readonly above = h('p', { class: 'form-note' });
  private readonly periods = h(
    'select', { onchange: () => this.setPeriods((this.periods.value || undefined) as PeriodDesign['type'] | undefined) },
    h('option', { value: '' }, 'None: a row always counts'), ...Object.entries(PERIOD_TEXT).map(([value, text]) => h('option', { value }, text)),
  );
  private readonly periodKey = h('select', { onchange: () => this.set({ periods: { ...this.design.periods!, index: this.periodKey.value } }) });
  private readonly periodKeyLine = h('label', {}, 'Index with the key of the periods', this.periodKey);
  private readonly checks = {
    abstract: h('input', { type: 'checkbox', onchange: () => this.set({ abstract: this.checks.abstract.checked || undefined }) }),
    company: h('input', { type: 'checkbox', onchange: () => this.set({ company: this.checks.company.checked }) }),
    created: h('input', { type: 'checkbox', onchange: () => this.set({ created: this.checks.created.checked }) }),
    modified: h('input', { type: 'checkbox', onchange: () => this.set({ modified: this.checks.modified.checked }) }),
    gaps: h('input', { type: 'checkbox', onchange: () => this.set({ periods: { ...this.design.periods!, gaps: this.checks.gaps.checked } }) }),
  };
  private readonly abstractLine = h('label', { class: 'form-check' }, this.checks.abstract, 'Abstract: only the tables that extend it have rows');
  private readonly gapsLine = h('label', { class: 'form-check' }, this.checks.gaps, 'There can be a gap between two periods');
  private readonly host: TableHost;
  private readonly fields: Grid<FieldDesign>;
  private readonly indexes: Grid<IndexDesign>;
  private readonly form: HTMLElement;
  private readonly view: ViewForm;
  private readonly damaged = h('p', { hidden: true }, 'The fields of this table are damaged and cannot be shown. Delete the file and create the table again.');
  private id = '';
  private text = '';
  private design: TableDesign = EMPTY;
  private readOnly = false;

  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>, host: TableHost) {
    this.events = events;
    this.host = host;
    this.fields = new Grid<FieldDesign>({
      what: 'field',
      columns: [
        { label: 'Name', get: (f) => f.name, set: (f, v) => (f.name = String(v).trim()) },
        {
          label: 'Type', get: (f) => f.type, set: (f, v) => (f.type = String(v).trim()),
          props: { list: 'field-types', onfocus: () => this.types.replaceChildren(...host.types().map((t) => h('option', { value: t }))) },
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
      changed: () => {
        this.store();
        this.showPeriods();
      },
    });
    this.form = h(
      'div',
      { class: 'form' },
      h(
        'div',
        { class: 'form-settings' },
        h('label', {}, 'Label', this.label),
        h('label', {}, 'Rows', this.kind),
        h('label', {}, 'Extends', this.base),
        h('label', {}, 'Validity periods', this.periods),
        this.periodKeyLine,
        h(
          'div',
          { class: 'form-checks' },
          h('label', { class: 'form-check' }, this.checks.company, 'Each company has its own rows'),
          h('label', { class: 'form-check' }, this.checks.created, 'Keep who created a row, and when'),
          h('label', { class: 'form-check' }, this.checks.modified, 'Keep who changed a row, and when'),
          this.abstractLine,
          this.gapsLine,
        ),
      ),
      h('h2', {}, 'Fields'),
      this.above,
      this.fields.element,
      h('h2', {}, 'Indexes'),
      this.indexes.element,
      this.types,
    );
    this.view = new ViewForm(() => host.readable(), () => this.store());
    this.element = h('div', { class: 'form-editor', tabindex: '-1' }, this.form, this.view.element, this.damaged);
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
    this.form.hidden = !design || Boolean(design.view);
    this.view.element.hidden = !design?.view;
    this.damaged.hidden = Boolean(design);
    this.design = design ?? EMPTY;
    const { readOnly } = this;
    if (design?.view) return this.view.load(design, readOnly);
    this.label.value = this.design.label;
    this.label.readOnly = readOnly;
    this.showBase();
    this.showPeriods();
    this.fields.load(this.design.fields, readOnly);
    this.indexes.load(this.design.indexes, readOnly);
  }

  /** The base table decides about the rows, so these settings are those of the first table. */
  private showBase(): void {
    const { design, readOnly } = this;
    const own = this.name();
    const all = this.host.tables();
    const find = (name: string | undefined): TableChoice | undefined => all.find((t) => t.name.toLowerCase() === name?.toLowerCase());
    /** The tables above one, the next one first. A circle ends the list. */
    const above = (name: string | undefined): TableChoice[] => {
      const list: TableChoice[] = [];
      for (let t = find(name); t && !list.includes(t); t = find(t.design.extends)) list.push(t);
      return list;
    };
    const names = all.filter((t) => !t.design.view && t.name.toLowerCase() !== own.toLowerCase() && t.design.type === 'Regular' && !above(t.name).some((x) => x.name.toLowerCase() === own.toLowerCase())).map((t) => t.name);
    if (design.extends && !names.some((n) => n.toLowerCase() === design.extends!.toLowerCase())) names.push(design.extends);
    this.base.replaceChildren(h('option', { value: '' }, 'Common, as every table'), ...names.sort().map((n) => h('option', { value: n }, n)));
    this.base.value = names.find((n) => n.toLowerCase() === design.extends?.toLowerCase()) ?? '';
    this.base.disabled = readOnly;
    const bases = above(design.extends);
    const root = bases.at(-1)?.design ?? design;
    this.kind.value = root.type;
    this.kind.disabled = readOnly || root !== design;
    for (const name of ['company', 'created', 'modified'] as const) {
      this.checks[name].checked = root[name];
      this.checks[name].disabled = readOnly || root !== design;
    }
    this.checks.abstract.checked = design.abstract === true;
    this.checks.abstract.disabled = readOnly;
    this.abstractLine.hidden = !design.abstract && !relationOf(design) && !all.some((t) => t.design.extends?.toLowerCase() === own.toLowerCase());
    this.above.hidden = !bases.length;
    this.above.replaceChildren(...bases.toReversed().flatMap((t, i) => [`${i ? '. ' : ''}From `, h('b', {}, t.name), `: ${t.design.fields.map((f) => f.name).join(', ')}`]));
  }

  private showPeriods(): void {
    const { design: { periods, indexes }, readOnly } = this;
    this.periods.value = periods?.type ?? '';
    this.periods.disabled = readOnly || (!periods && Boolean(this.design.extends));
    this.periodKeyLine.hidden = this.gapsLine.hidden = !periods;
    if (!periods) return;
    const names = indexes.map((x) => x.name).filter(Boolean);
    const own = names.find((n) => n.toLowerCase() === periods.index.toLowerCase());
    this.periodKey.replaceChildren(...[...(own ? [] : [periods.index]), ...names].map((n) => h('option', { value: n }, n || 'None')));
    this.periodKey.value = own ?? periods.index;
    this.periodKey.disabled = this.checks.gaps.disabled = readOnly;
    this.checks.gaps.checked = periods.gaps;
  }

  /** F&O adds the two fields itself. Their index is made here too, with the first field as the thing that the rows are about. */
  private setPeriods(type: PeriodDesign['type'] | undefined): void {
    const { design } = this;
    const names = [VALID_FROM, VALID_TO];
    const isOne = (name: string): boolean => names.some((n) => n.toLowerCase() === name.toLowerCase());
    if (!type) design.periods = undefined;
    else {
      for (const name of names) {
        const field = design.fields.find((f) => f.name.toLowerCase() === name.toLowerCase());
        const wanted = type === 'Date' ? 'date' : 'utcdatetime';
        if (field) field.type = wanted;
        else design.fields.push({ name, type: wanted, label: '', mandatory: true });
      }
      let index = design.indexes.find((x) => x.unique && names.every((n) => x.fields.some((f) => f.toLowerCase() === n.toLowerCase())));
      if (!index) {
        const about = design.fields.find((f) => f.name && !isOne(f.name));
        index = { name: ['PeriodIdx', 'PeriodIdx2'].find((n) => !design.indexes.some((x) => x.name.toLowerCase() === n.toLowerCase())) ?? 'ValidIdx', fields: [...(about ? [about.name] : []), ...names], unique: true };
        design.indexes.push(index);
      }
      design.periods = { type, index: index.name, gaps: design.periods?.gaps ?? true };
    }
    this.store();
    this.load(this.text);
  }

  private name(): string {
    return this.host.nameOf(this.id);
  }

  /** The code names the base table too. */
  private extend(name: string): void {
    if (name) this.host.makeBase(name);
    const { code } = splitTableFile(this.text);
    this.text = writeTableFile(code.replace(/^(\s*(?:(?:public|internal|final|abstract)\s+)*class\s+\w+\s+extends\s+)\w+/im, `$1${name || 'common'}`), this.design);
    this.set({ extends: name || undefined });
    this.showBase();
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
    if (this.design.view) return this.view.setErrors(lines.settings, errors);
    this.fields.setErrors(lines.fields, errors);
    this.indexes.setErrors(lines.indexes, errors);
  }

  goTo(line: number): void {
    const lines = designLines(this.text);
    if (this.design.view) this.view.goTo(line - lines.settings);
    else if (line >= lines.indexes) this.indexes.focusRow(line - lines.indexes);
    else if (line >= lines.fields) this.fields.focusRow(Math.min(line - lines.fields, this.design.fields.length - 1));
    else this.label.focus();
  }

  focus(): void {
    if (this.readOnly) this.element.focus();
    else if (this.design.view) this.view.focus();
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
