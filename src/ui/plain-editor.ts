import type { Diagnostic } from '../engine/source.ts';
import { h } from './dom.ts';
import type { CodeEditor, EditorEvents } from './editor.ts';

/** A text area for phones and tablets. Errors are only in the Error List. */
export class PlainEditor implements CodeEditor {
  readonly element: HTMLTextAreaElement;
  private id = '';
  private readonly places = new Map<string, number>();

  constructor(events: EditorEvents) {
    this.element = h('textarea', {
      class: 'plain-editor', 'aria-label': 'Code', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off',
      oninput: () => events.changed(this.id, this.element.value),
    });
    document.addEventListener('selectionchange', () => {
      if (document.activeElement !== this.element) return;
      const before = this.element.value.slice(0, this.element.selectionStart).split('\n');
      events.cursor(before.length, before.at(-1)!.length + 1);
    });
  }

  show(id: string, text: string, readOnly = false): void {
    this.element.readOnly = readOnly;
    if (id === this.id) return;
    this.places.set(this.id, this.element.selectionStart);
    this.id = id;
    this.element.value = text;
    const place = this.places.get(id) ?? 0;
    this.element.setSelectionRange(place, place);
  }

  close(id: string): void {
    this.places.delete(id);
  }

  setText(id: string, text: string): void {
    if (id === this.id && this.element.value !== text) this.element.value = text;
  }

  setErrors(_id: string, errors: Diagnostic[]): void {
    this.element.setAttribute('aria-invalid', String(errors.length > 0));
  }

  goTo(line: number, col: number): void {
    const lines = this.element.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + col - 1;
    this.element.focus();
    this.element.setSelectionRange(start, start);
    this.element.scrollTop = (this.element.scrollHeight / lines.length) * Math.max(0, line - 4);
  }

  focus(): void {
    this.element.focus();
  }

  setDark(): void {}
}
