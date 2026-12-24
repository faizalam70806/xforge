// The editor of an enum file: a grid with one row per element.

import { readEnumFile, writeEnumFile, type EnumFile } from '../engine/enums.ts';
import type { Diagnostic } from '../engine/source.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import { Grid } from './grid.ts';

type Element = EnumFile['elements'][number];

/** Line 2 of the file is the first element. */
const FIRST_LINE = 2;

export class EnumEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: Pick<EditorEvents, 'changed' | 'cursor'>;
  private readonly grid: Grid<Element>;
  private readonly extensible: HTMLInputElement;
  private readonly damaged = h('p', { hidden: true }, 'This file is damaged and cannot be shown. Delete it and create the enum again.');
  private readonly form: HTMLElement;
  private id = '';
  private text = '';
  private file: EnumFile = { extensible: false, elements: [] };
  private readOnly = false;

  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>) {
    this.events = events;
    this.extensible = h('input', { type: 'checkbox', onchange: () => {
      this.file.extensible = this.extensible.checked;
      this.store();
    } });
    this.grid = new Grid<Element>({
      what: 'element',
      columns: [
        { label: 'Name', get: (e) => e.name, set: (e, v) => (e.name = String(v).trim()) },
        { label: 'Label', get: (e) => e.label, set: (e, v) => (e.label = String(v)), placeholder: (e) => e.name },
        { label: 'Value', className: 'grid-number', get: (e) => String(e.value), set: (e, v) => (e.value = /^\d+$/.test(String(v).trim()) ? Number(v) : -1), props: { inputmode: 'numeric' } },
      ],
      create: (all) => ({ name: '', label: '', value: all.length ? Math.max(...all.map((e) => e.value)) + 1 : 0 }),
      changed: () => this.store(),
    });
    this.form = h('div', { class: 'form form-enum' }, this.grid.element, h('label', { class: 'form-check' }, this.extensible, 'Extensible. The values can then only be compared with == and !='));
    this.element = h('div', { class: 'form-editor', tabindex: '-1' }, this.form, this.damaged);
  }

  show(id: string, text: string, { readOnly = false }: ShowOptions = {}): void {
    if (id === this.id) return;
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
    const file = readEnumFile(text);
    this.form.hidden = !file;
    this.damaged.hidden = Boolean(file);
    this.file = file ?? { extensible: false, elements: [] };
    this.extensible.checked = this.file.extensible;
    this.extensible.disabled = this.readOnly;
    this.grid.load(this.file.elements, this.readOnly);
  }

  private store(): void {
    this.text = writeEnumFile(this.file);
    this.events.changed(this.id, this.text);
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    if (id === this.id) this.grid.setErrors(FIRST_LINE, errors);
  }

  goTo(line: number): void {
    this.grid.focusRow(Math.max(0, line - FIRST_LINE));
  }

  focus(): void {
    this.grid.focusRow(0);
  }

  setTheme(): void {}
}
