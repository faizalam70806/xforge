// The editor of an enum file: a table with one row per element.

import { readEnumFile, writeEnumFile, type EnumFile } from '../engine/enums.ts';
import type { Diagnostic } from '../engine/source.ts';
import { h, icon, iconButton } from './dom.ts';
import type { CodeEditor, EditorEvents } from './editor.ts';

type Element = EnumFile['elements'][number];

export class EnumEditor implements CodeEditor {
  readonly element: HTMLElement;
  private readonly events: Pick<EditorEvents, 'changed' | 'cursor'>;
  private readonly rows = h('tbody');
  private readonly extensible: HTMLInputElement;
  private readonly damaged = h('p', { class: 'enum-damaged', hidden: true }, 'This file is damaged and cannot be shown. Delete it and create the enum again.');
  private readonly form: HTMLElement;
  private id = '';
  private text = '';
  private file: EnumFile = { extensible: false, elements: [] };
  private errors: Diagnostic[] = [];

  constructor(events: Pick<EditorEvents, 'changed' | 'cursor'>) {
    this.events = events;
    this.extensible = h('input', { type: 'checkbox', onchange: () => {
      this.file.extensible = this.extensible.checked;
      this.store();
    } });
    this.form = h(
      'div',
      { class: 'enum-form' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col' }, 'Label'), h('th', { scope: 'col' }, 'Value'), h('td', {}))),
        this.rows,
      ),
      h('button', { type: 'button', class: 'enum-add', onclick: () => this.add() }, icon('plus'), 'Add element'),
      h('label', { class: 'enum-extensible' }, this.extensible, 'Extensible. The values can then only be compared with == and !='),
    );
    this.element = h('div', { class: 'enum-editor' }, this.form, this.damaged);
  }

  show(id: string, text: string): void {
    if (id === this.id) return;
    this.id = id;
    this.errors = [];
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
    this.draw();
  }

  private store(): void {
    this.text = writeEnumFile(this.file);
    this.events.changed(this.id, this.text);
  }

  private draw(): void {
    this.rows.replaceChildren(...this.file.elements.map((e, i) => this.row(e, i)));
    this.markErrors();
  }

  private row(element: Element, index: number): HTMLElement {
    const field = (label: string, value: string, change: (value: string) => void, props: Record<string, unknown> = {}): HTMLElement =>
      h('td', {}, h('input', {
        value, 'aria-label': `${label} of element ${index + 1}`, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', ...props,
        oninput: (e: Event) => {
          change((e.target as HTMLInputElement).value);
          this.store();
        },
        onkeydown: (e: KeyboardEvent) => this.key(e, index),
      }));
    return h(
      'tr',
      {},
      field('Name', element.name, (v) => (element.name = v.trim())),
      field('Label', element.label, (v) => (element.label = v), { placeholder: element.name }),
      field('Value', String(element.value), (v) => (element.value = /^\d+$/.test(v.trim()) ? Number(v) : -1), { inputmode: 'numeric', class: 'enum-value' }),
      h('td', {}, iconButton('close', `Remove ${element.name || 'this element'}`, () => this.remove(index))),
    );
  }

  private key(e: KeyboardEvent, index: number): void {
    const column = [...this.rows.rows[index].querySelectorAll('input')].indexOf(e.target as HTMLInputElement);
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      if (index === this.file.elements.length - 1) this.add();
      else this.focusRow(index + 1, column);
    } else if (e.key === 'ArrowDown') this.focusRow(index + 1, column);
    else if (e.key === 'ArrowUp') this.focusRow(index - 1, column);
    else return;
    e.preventDefault();
  }

  private focusRow(index: number, column = 0): void {
    const input = this.rows.rows[index]?.querySelectorAll('input')[column];
    input?.focus();
    input?.select();
  }

  private add(): void {
    const { elements } = this.file;
    const value = elements.length ? Math.max(...elements.map((e) => e.value)) + 1 : 0;
    elements.push({ name: '', label: '', value });
    this.store();
    this.draw();
    this.focusRow(elements.length - 1);
  }

  private remove(index: number): void {
    this.file.elements.splice(index, 1);
    this.store();
    this.draw();
    if (this.file.elements.length) this.focusRow(Math.min(index, this.file.elements.length - 1));
    else this.form.querySelector<HTMLElement>('.enum-add')?.focus();
  }

  setErrors(id: string, errors: Diagnostic[]): void {
    if (id !== this.id) return;
    this.errors = errors;
    this.markErrors();
  }

  /** Line 2 of the file is the first element. */
  private markErrors(): void {
    [...this.rows.rows].forEach((row, i) => {
      const error = this.errors.find((d) => d.line === i + 2);
      row.classList.toggle('has-error', Boolean(error));
      row.title = error?.message ?? '';
      row.querySelector('input')!.setAttribute('aria-invalid', String(Boolean(error)));
    });
  }

  goTo(line: number): void {
    this.focusRow(Math.max(0, line - 2));
  }

  focus(): void {
    // On a phone this would open the keyboard, which covers half of the table.
    if (!matchMedia('(pointer: coarse)').matches) this.focusRow(0);
  }

  setDark(): void {}
}
