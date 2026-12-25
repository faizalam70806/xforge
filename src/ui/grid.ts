// A list of rows with fields to fill in, for enum files and table files.

import type { Diagnostic } from '../engine/source.ts';
import { h, icon, iconButton, type IconName } from './dom.ts';

export interface Column<T> {
  label: string;
  className?: string;
  /** A box to tick instead of a text. */
  check?: boolean;
  get(row: T): string | boolean;
  set(row: T, value: string | boolean): void;
  placeholder?(row: T): string;
  /** More attributes of the text field. */
  props?: Record<string, unknown>;
}

export interface GridOptions<T> {
  /** What a row is, such as element or field. */
  what: string;
  columns: Column<T>[];
  /** A new row. */
  create(rows: T[]): T;
  changed(): void;
  /** One more thing that somebody can do with a row. */
  action?: { icon: IconName; label(row: T): string; run(row: T): void };
}

export class Grid<T> {
  readonly element: HTMLElement;
  private readonly options: GridOptions<T>;
  private readonly body = h('tbody');
  private readonly addButton: HTMLButtonElement;
  private rows: T[] = [];
  private readOnly = false;

  constructor(options: GridOptions<T>) {
    this.options = options;
    this.addButton = h('button', { type: 'button', class: 'key small grid-add', onclick: () => this.add() }, icon('plus'), `Add ${options.what}`);
    this.element = h(
      'div',
      { class: 'grid' },
      h('table', {}, h('thead', {}, h('tr', {}, ...options.columns.map((c) => h('th', { scope: 'col', class: c.className }, c.label)), ...(options.action ? [h('td', { class: 'grid-remove' })] : []), h('td', { class: 'grid-remove' }))), this.body),
      this.addButton,
    );
  }

  /** The grid changes the rows themselves. */
  load(rows: T[], readOnly = false): void {
    this.rows = rows;
    this.readOnly = readOnly;
    this.addButton.hidden = readOnly;
    this.draw();
  }

  private draw(): void {
    this.body.replaceChildren(...this.rows.map((row, i) => this.row(row, i)));
  }

  private row(row: T, index: number): HTMLElement {
    const { columns, what, changed, action } = this.options;
    const name = String(columns[0].get(row)) || `this ${what}`;
    return h(
      'tr',
      {},
      ...columns.map((c) => {
        const label = `${c.label} of ${what} ${index + 1}`;
        const onkeydown = (e: KeyboardEvent): void => this.key(e, index);
        const value = c.get(row);
        const input = c.check
          ? h('input', {
              type: 'checkbox', 'aria-label': label, checked: Boolean(value), disabled: this.readOnly, onkeydown,
              onchange: (e: Event) => (c.set(row, (e.target as HTMLInputElement).checked), changed()),
            })
          : h('input', {
              value, 'aria-label': label, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder: c.placeholder?.(row), readonly: this.readOnly, ...c.props, onkeydown,
              oninput: (e: Event) => (c.set(row, (e.target as HTMLInputElement).value), changed()),
            });
        return h('td', { class: c.className }, input);
      }),
      ...(action ? [h('td', { class: 'grid-remove' }, iconButton(action.icon, action.label(row), () => action.run(row)))] : []),
      h('td', { class: 'grid-remove' }, !this.readOnly && iconButton('close', `Remove ${name}`, () => this.remove(index))),
    );
  }

  private key(e: KeyboardEvent, index: number): void {
    const column = [...this.body.rows[index].querySelectorAll('input')].indexOf(e.target as HTMLInputElement);
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      if (index < this.rows.length - 1) this.focusRow(index + 1, column);
      else if (!this.readOnly) this.add();
    } else if (e.key === 'ArrowDown' && !this.hasList(e.target)) this.focusRow(index + 1, column);
    else if (e.key === 'ArrowUp' && !this.hasList(e.target)) this.focusRow(index - 1, column);
    else return;
    e.preventDefault();
  }

  /** In a field with a list of values, the arrow keys go through the list. */
  private hasList(target: EventTarget | null): boolean {
    return (target as HTMLInputElement).hasAttribute('list');
  }

  focusRow(index: number, column = 0): void {
    const input = this.body.rows[index]?.querySelectorAll('input')[column];
    input?.focus();
    if (input?.type !== 'checkbox') input?.select();
  }

  private add(): void {
    this.rows.push(this.options.create(this.rows));
    this.options.changed();
    this.draw();
    this.focusRow(this.rows.length - 1);
  }

  private remove(index: number): void {
    this.rows.splice(index, 1);
    this.options.changed();
    this.draw();
    if (this.rows.length) this.focusRow(Math.min(index, this.rows.length - 1));
    else this.addButton.focus();
  }

  /** Marks the rows with errors. The first row is in this line of the file. */
  setErrors(first: number, errors: Diagnostic[]): void {
    [...this.body.rows].forEach((row, i) => {
      const error = errors.find((d) => d.line === first + i);
      row.classList.toggle('has-error', Boolean(error));
      row.title = error?.message ?? '';
      row.querySelector('input')!.setAttribute('aria-invalid', String(Boolean(error)));
    });
  }
}
