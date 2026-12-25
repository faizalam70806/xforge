// The window of a running form. It lies over the editor, so the Infolog stays in view.
// The program and the window take turns: the window shows a view, and gives back one thing that somebody did in it.

import type { Answer, QuestionField } from '../engine/library/dialogs.ts';
import type { FormView } from '../engine/library/forms.ts';
import { h, icon, iconButton } from './dom.ts';

type Send = (button: string, ...values: string[]) => void;

/** What somebody did while the program was still busy with the thing before. */
interface Waiting extends Answer {
  form: number;
  /** A row is only the right one while the list has not changed. */
  rows: number;
}

export class FormWindows {
  readonly element = h('div', { class: 'windows', hidden: true });
  private readonly pill = h('button', { type: 'button', class: 'key small windows-back', hidden: true, onclick: () => this.unfold() });
  private readonly open: FormWindow[] = [];
  private queue: Waiting[] = [];
  private resolve: ((answer: Answer | undefined) => void) | undefined;
  private busyTimer: ReturnType<typeof setTimeout> | undefined;
  private before: HTMLElement | null = null;

  get parts(): HTMLElement[] {
    return [this.element, this.pill];
  }

  /** Gives back nothing when somebody stops the program instead. */
  show(view: FormView, stopped: AbortSignal): Promise<Answer | undefined> {
    let at = this.open.findIndex((w) => w.id === view.id);
    if (at < 0) {
      if (!this.open.length) this.before = document.activeElement as HTMLElement | null;
      const id = view.id;
      const window = new FormWindow(id, (button, ...values) => this.send({ button, values, form: id, rows: this.open.find((w) => w.id === id)?.rowCount ?? 0 }));
      at = this.open.push(window) - 1;
      this.element.append(window.element);
    }
    // Forms that lay on top of this one have closed.
    for (const closed of this.open.splice(at + 1)) closed.element.remove();
    this.open.forEach((w, i) => (w.element.inert = i !== at));
    clearTimeout(this.busyTimer);
    this.element.classList.remove('busy');
    this.unfold();
    const top = this.open[at];
    top.update(view);
    this.queue = view.isRefused ? [] : this.queue.filter((w) => w.form === view.id && (w.button !== 'row' || w.rows === view.rows.length));
    return new Promise((resolve) => {
      const stop = (): void => this.answer(undefined);
      this.resolve = (answer) => {
        stopped.removeEventListener('abort', stop);
        resolve(answer);
      };
      stopped.addEventListener('abort', stop);
      const next = this.queue.shift();
      if (next) this.answer(next);
      else top.settle();
    });
  }

  private send(did: Waiting): void {
    if (this.resolve) this.answer(did);
    else this.queue.push(did);
  }

  private answer(did: Answer | undefined): void {
    const { resolve } = this;
    this.resolve = undefined;
    // Most methods end at once. Only a long one shows that the form is busy.
    clearTimeout(this.busyTimer);
    this.busyTimer = setTimeout(() => this.element.classList.add('busy'), 300);
    resolve?.(did && { button: did.button, values: did.values });
  }

  /** Lets somebody look at the files while the form waits. */
  fold(): void {
    if (!this.open.length || this.element.hidden) return;
    this.element.hidden = true;
    this.pill.hidden = false;
    this.pill.replaceChildren(icon('form'), `Back to ${this.open.at(-1)!.title}`);
  }

  private unfold(): void {
    if (this.element.hidden) {
      this.element.hidden = false;
      if (!this.pill.hidden) this.open.at(-1)?.focus();
    }
    this.pill.hidden = true;
  }

  /** The program has ended, or it stands at a line of the debugger. */
  hide(): void {
    this.element.hidden = this.pill.hidden = true;
  }

  clear(): void {
    if (!this.open.length) return;
    const hadFocus = this.element.contains(document.activeElement);
    clearTimeout(this.busyTimer);
    for (const window of this.open.splice(0)) window.element.remove();
    this.element.classList.remove('busy');
    this.queue = [];
    this.resolve = undefined;
    this.hide();
    if (hadFocus) this.before?.focus();
  }
}

type Control = HTMLInputElement | HTMLSelectElement;

class FormWindow {
  readonly element: HTMLElement;
  readonly id: number;
  private readonly send: Send;
  private readonly name = h('h2', {});
  private readonly tools: Record<'new' | 'save' | 'undo' | 'delete', HTMLButtonElement>;
  private readonly toolRow: HTMLElement;
  private readonly own = h('div', { class: 'window-own' });
  private readonly head = h('tr', {});
  private readonly body = h('tbody', {});
  private readonly list: HTMLElement;
  private readonly empty = h('p', { class: 'window-empty' });
  private readonly foot = h('p', { class: 'window-foot', 'aria-live': 'polite' });
  private view: FormView | undefined;
  private controls: (Control | undefined)[] = [];
  /** The texts that the controls had when the program last set them. */
  private shown: string[] = [];
  /** The column that gets the cursor when the program has answered. -1 is the first one that takes a value. */
  private wanted: number | undefined;
  private isFirst = true;

  constructor(id: number, send: Send) {
    this.id = id;
    this.send = send;
    const tool = (name: string, sign: Parameters<typeof icon>[0], label: string, title: string): HTMLButtonElement =>
      h('button', { type: 'button', class: 'key small', title, onclick: () => this.act(name) }, icon(sign), h('span', {}, label));
    this.tools = {
      new: tool('new', 'plus', 'New', 'Add a row'),
      save: tool('save', 'check', 'Save', 'Save this row (Ctrl+S)'),
      undo: tool('undo', 'undo', 'Undo', 'Bring back the values that this row had'),
      delete: tool('delete', 'bin', 'Delete', 'Delete this row'),
    };
    this.toolRow = h('div', { class: 'window-tools' }, ...Object.values(this.tools));
    this.list = h('div', { class: 'window-list', tabindex: 0, role: 'group', 'aria-label': 'Rows' }, h('table', { class: 'rows' }, h('thead', {}, this.head), this.body), this.empty);
    this.list.addEventListener('keydown', (e) => this.key(e));
    this.list.addEventListener('click', (e) => this.pick(e));
    this.list.addEventListener('focusout', (e) => this.commit(e.target));
    this.element = h(
      'section',
      { class: 'window', 'aria-label': 'Form' },
      h('header', { class: 'window-head' }, icon('form'), this.name, iconButton('close', 'Close the form', () => this.act('close'))),
      h('div', { class: 'window-bar' }, this.toolRow, this.own),
      this.list,
      this.foot,
    );
    this.element.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() !== 's' || !(e.ctrlKey || e.metaKey) || e.altKey || !this.view?.hasRows) return;
      e.preventDefault();
      e.stopPropagation();
      this.commit(document.activeElement);
      this.act('save');
    });
  }

  get title(): string {
    return this.view?.title || 'the form';
  }

  get rowCount(): number {
    return this.view?.rows.length ?? 0;
  }

  private act(name: string): void {
    if (name === 'new') this.wanted = -1;
    this.send(name);
  }

  /** Changes only what is different, so that the cursor and a half-done click survive. */
  update(view: FormView): void {
    const { view: before } = this;
    this.view = view;
    this.name.textContent = view.title;
    this.element.setAttribute('aria-label', view.title || 'Form');
    this.toolRow.hidden = this.list.hidden = this.foot.hidden = !view.hasRows;
    this.tools.new.hidden = !view.canCreate;
    this.tools.save.disabled = !view.isChanged && !view.isNew;
    this.tools.undo.disabled = !view.isChanged && !view.isNew;
    this.tools.delete.hidden = !view.canDelete && !before?.canDelete && !view.canCreate;
    this.tools.delete.disabled = !view.canDelete;
    this.tools.save.hidden = this.tools.undo.hidden = !view.canCreate && !view.fields.some((f) => !f.isLocked) && !view.isChanged;
    this.showButtons(view);
    if (view.hasRows) this.showRows(view, before);
    this.foot.textContent = this.sentence(view);
    this.foot.classList.toggle('is-open', view.isChanged || view.isNew);
  }

  private sentence(view: FormView): string {
    const count = view.rows.length - (view.isNew ? 1 : 0);
    const rows = view.hasMore ? `The first ${count.toLocaleString('en')} rows` : count === 1 ? '1 row' : `${count.toLocaleString('en')} rows`;
    if (view.isNew) return `${rows} and a new one that is not saved yet`;
    return view.isChanged ? `${rows}. The changes of this one are not saved yet` : rows;
  }

  private showButtons({ buttons, hasRows }: FormView): void {
    const all = new Map([...this.own.querySelectorAll('button')].map((b) => [b.value, b]));
    buttons.forEach(({ name, label, isOff }, i) => {
      const button = all.get(name) ?? h('button', { type: 'button', class: hasRows ? 'key small' : 'key', value: name, onclick: () => this.send('click', name) });
      all.delete(name);
      if (button.textContent !== label) button.textContent = label;
      button.disabled = isOff;
      if (this.own.children[i] !== button) this.own.insertBefore(button, this.own.children[i] ?? null);
    });
    for (const gone of all.values()) gone.remove();
    this.own.hidden = !buttons.length;
  }

  private showRows(view: FormView, before: FormView | undefined): void {
    const { body } = this;
    const names = (v?: FormView): string => JSON.stringify(v?.columns);
    const isOther = names(view) !== names(before);
    if (isOther) {
      this.head.replaceChildren(...view.columns.map((c) => h('th', { scope: 'col', class: c.isNumber && 'is-number', title: c.mandatory && `${c.label} needs a value` }, c.label, c.mandatory && h('span', { class: 'window-must', 'aria-hidden': 'true' }, '*'))));
      body.replaceChildren();
      this.controls = [];
    }
    while (body.rows.length > view.rows.length) body.deleteRow(-1);
    while (body.rows.length < view.rows.length) body.append(h('tr', {}, ...view.columns.map((c) => h('td', { class: c.isNumber && 'is-number' }))));
    // The controls of a row that is no longer the current one become text again.
    const isSame = !isOther && before?.current === view.current && this.kinds(before) === this.kinds(view);
    view.rows.forEach((row, i) => {
      const line = body.rows[i];
      line.setAttribute('aria-current', String(i === view.current));
      if (i === view.current) return;
      row.forEach((text, c) => {
        const cell = line.cells[c];
        if (cell.firstElementChild || cell.textContent !== text) cell.textContent = text;
      });
    });
    if (view.current >= 0) {
      const line = body.rows[view.current];
      if (!isSame || !this.controls.length) {
        this.controls = view.fields.map((f, c) => (f.isLocked ? undefined : control(f, view.columns[c].label)));
        this.shown = view.fields.map((f) => f.value);
        view.fields.forEach((f, c) => {
          line.cells[c].classList.toggle('has-control', !f.isLocked);
          line.cells[c].replaceChildren(this.controls[c] ?? f.value);
        });
        for (const [i, other] of [...body.rows].entries()) if (i !== view.current) for (const cell of other.cells) cell.classList.remove('has-control');
        line.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        view.fields.forEach((f, c) => {
          const field = this.controls[c];
          if (!field) return void (line.cells[c].textContent = f.value);
          // Somebody can be typing in the next field already.
          const isTyping = field === document.activeElement && field.value !== this.shown[c];
          this.shown[c] = f.value;
          if (!isTyping && field.value !== f.value) field.value = f.value;
        });
      }
    } else this.controls = [];
    this.empty.hidden = view.rows.length > 0;
    this.empty.textContent = view.canCreate ? 'There are no rows yet. New adds the first one.' : 'There are no rows.';
  }

  /** Which controls a row has. */
  private kinds(view: FormView | undefined): string {
    return JSON.stringify([view?.isNew, view?.fields.map((f) => [f.input, f.isLocked === true])]);
  }

  /** The program waits again: the cursor goes where somebody wanted it. */
  settle(): void {
    if (this.isFirst) this.focus();
    else if (this.wanted !== undefined) {
      const field = this.controls[this.wanted] ?? this.controls.find(Boolean);
      if (field) focusOn(field);
      else this.list.focus();
    } else if (document.activeElement === document.body && !this.list.hidden) this.list.focus();
    this.isFirst = false;
    this.wanted = undefined;
  }

  focus(): void {
    const target = this.controls.find(Boolean) ?? (this.list.hidden ? this.own.querySelector<HTMLElement>('button:not(:disabled)') : this.list);
    if (target && matchMedia('(pointer: fine)').matches) target.focus({ preventScroll: true });
  }

  /** Tells the program about a changed value. */
  private commit(target: EventTarget | null): void {
    const at = this.controls.indexOf(target as Control);
    if (at < 0 || !this.view) return;
    const { value } = this.controls[at]!;
    if (value === this.shown[at]) return;
    this.shown[at] = value;
    this.send('edit', this.view.columns[at].name, value);
  }

  private pick(e: MouseEvent): void {
    const cell = (e.target as Element).closest('td');
    const line = cell?.parentElement as HTMLTableRowElement | undefined;
    if (!cell || !line || !this.view || line.parentElement !== this.body) return;
    // A row that somebody marks as text is not a click.
    if (!getSelection()?.isCollapsed && line.sectionRowIndex !== this.view.current) return;
    this.goTo(line.sectionRowIndex, cell.cellIndex);
  }

  private goTo(row: number, column: number): void {
    if (!this.view || row === this.view.current || row < 0 || row >= this.view.rows.length) return;
    this.commit(document.activeElement);
    this.wanted = column;
    this.send('row', String(row));
  }

  private key(e: KeyboardEvent): void {
    if (!this.view || e.ctrlKey || e.metaKey || e.altKey) return;
    const at = this.controls.indexOf(e.target as Control);
    const field = at < 0 ? undefined : this.controls[at];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    // A list and a date use the arrow keys themselves.
    if (step && (!field || (field instanceof HTMLInputElement && field.type !== 'date'))) this.goTo(this.view.current + step, at);
    else if (e.key === 'Enter' && field) {
      const next = this.controls.slice(at + 1).find(Boolean);
      if (next) focusOn(next);
      else this.commit(field);
    } else if (e.key === 'Escape' && field && field.value !== this.shown[at]) field.value = this.shown[at];
    else return;
    e.preventDefault();
  }
}

function focusOn(field: Control): void {
  field.focus();
  if (field instanceof HTMLInputElement && field.type !== 'date') field.select();
}

function control(field: QuestionField, label: string): Control {
  if (field.input === 'choice') {
    const select = h('select', { 'aria-label': label }, ...field.choices!.map((c) => h('option', { value: c.value }, c.label)));
    select.value = field.value;
    return select;
  }
  return h('input', { type: field.input === 'date' ? 'date' : 'text', 'aria-label': label, inputmode: field.input === 'number' ? 'decimal' : undefined, maxlength: field.length, value: field.value, autocomplete: 'off', spellcheck: 'false' });
}
