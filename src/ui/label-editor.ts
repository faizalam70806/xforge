// The editor of a label file: a grid with one row per label.

import { readLabels, writeLabels, type LabelRow } from '../engine/labels.ts';
import type { Diagnostic } from '../engine/source.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents, ShowOptions } from './editor.ts';
import { Grid } from './grid.ts';

export class LabelEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: Pick<EditorEvents, 'changed' | 'cursor'>;
  private readonly grid: Grid<LabelRow>;
  private id = '';
  private text = '';
  private rows: LabelRow[] = [];

  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>, nameOf: (id: string) => string) {
    this.events = events;
    this.grid = new Grid<LabelRow>({
      what: 'label',
      columns: [
        { label: 'Id', get: (r) => r.key, set: (r, v) => (r.key = String(v).trim()) },
        { label: 'Text', get: (r) => r.text, set: (r, v) => (r.text = String(v)) },
        { label: 'Comment', get: (r) => r.comment, set: (r, v) => (r.comment = String(v)) },
      ],
      create: () => ({ key: '', text: '', comment: '' }),
      changed: () => {
        this.text = writeLabels(this.rows);
        this.events.changed(this.id, this.text);
      },
    });
    const help = h('p', { class: 'form-help' });
    this.element = h('div', { class: 'form-editor', tabindex: '-1' }, h('div', { class: 'form form-labels' }, help, this.grid.element));
    this.explain = (id) => help.replaceChildren('In the code, write ', h('code', {}, `"@${nameOf(id)}:${this.rows[0]?.key || 'Id'}"`), ' to get the text. Labels of enums, tables and fields can have it too.');
  }

  private readonly explain: (id: string) => void;

  show(id: string, text: string, { readOnly = false }: ShowOptions = {}): void {
    if (id === this.id) return;
    this.id = id;
    this.load(text, readOnly);
    this.events.cursor(0, 0);
  }

  close(id: string): void {
    if (id === this.id) this.id = '';
  }

  setText(id: string, text: string): void {
    if (id === this.id && text !== this.text) this.load(text, false);
  }

  private load(text: string, readOnly: boolean): void {
    this.text = text;
    this.rows = readLabels(text);
    this.grid.load(this.rows, readOnly);
    this.explain(this.id);
  }

  /** Comments and empty lines have no row of their own. */
  private rowOf(line: number): number {
    return this.text.split('\n').slice(0, line).filter((l) => !/^\s*(;|$)/.test(l)).length - 1;
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    if (id === this.id) this.grid.setErrors(0, errors.map((d) => ({ ...d, line: this.rowOf(d.line) })));
  }

  goTo(line: number): void {
    this.grid.focusRow(Math.max(0, this.rowOf(line)));
  }

  focus(): void {
    this.grid.focusRow(0);
  }

  setTheme(): void {}
}
