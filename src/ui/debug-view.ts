// The Variables view: what every variable holds while a program is paused, and which method has called which.

import type { Shown, Stop } from '../engine/engine.ts';
import { h, icon } from './dom.ts';

export interface DebugHost {
  inside(ref: number): Promise<Shown[]>;
  /** Somebody looks at another open call. */
  chosen(call: number): void;
  fileName(id: string): string;
}

export class DebugView {
  readonly element = h('div', { class: 'debug' });
  private readonly host: DebugHost;
  private readonly tree = h('div', { class: 'vars', role: 'tree', 'aria-label': 'Variables' });
  private readonly calls = h('div', { class: 'calls' });
  private stop: Stop | undefined;
  private call = 0;
  /** What is open stays open from one step to the next. */
  private readonly open = new Set<string>();
  /** The texts at the last stop, to show what a step has changed. */
  private before = new Map<string, string>();
  private now = new Map<string, string>();

  constructor(host: DebugHost) {
    this.host = host;
    this.element.append(this.tree, this.calls);
  }

  show(stop: Stop, isFirst: boolean): void {
    this.before = isFirst ? new Map() : this.now;
    this.now = new Map();
    this.stop = stop;
    this.call = 0;
    this.element.classList.remove('stale');
    this.draw();
  }

  /** The program goes on, so what is on the screen is old. */
  leave(): void {
    this.element.classList.add('stale');
  }

  private choose(call: number): void {
    this.call = call;
    this.draw();
    this.calls.querySelectorAll<HTMLElement>('button')[call]?.focus();
    this.host.chosen(call);
  }

  private draw(): void {
    const { calls, more } = this.stop!;
    const current = calls[this.call];
    // The same method, called again, has other variables. The number of calls below tells them apart.
    const path = `${calls.length + more - this.call} ${current?.name}`;
    const rows = (current?.variables ?? []).map((v) => this.row(v, path, 1));
    this.tree.replaceChildren(...(rows.length ? rows.flat() : [h('p', { class: 'panel-empty' }, 'There are no variables here yet.')]));
    this.tree.querySelector<HTMLElement>('.var')?.setAttribute('tabindex', '0');
    this.calls.hidden = calls.length < 2;
    this.calls.replaceChildren(
      h('h2', {}, 'Open calls'),
      h('ol', {}, ...calls.map((c, i) => h('li', {}, h('button', { type: 'button', 'aria-pressed': String(i === this.call), onclick: () => this.choose(i) }, h('span', {}, c.name), h('span', { class: 'call-line' }, `line ${c.line}`)))),
      more > 0 && h('li', { class: 'calls-more' }, `and ${more.toLocaleString('en')} more`)),
    );
  }

  /** A variable, and behind it the place for what is inside. */
  private row(shown: Shown, parent: string, level: number): HTMLElement[] {
    const { name, text, type, ref } = shown;
    const path = `${parent}/${name}`;
    this.now.set(path, text);
    const old = this.before.get(path);
    const isChanged = old !== undefined && old !== text;
    const canOpen = ref !== undefined;
    const row = h(
      'div',
      {
        class: `var${isChanged ? ' changed' : ''}`, role: 'treeitem', tabindex: -1, 'aria-level': level, style: `--level: ${level - 1}`,
        'aria-expanded': canOpen ? String(this.open.has(path)) : undefined, title: isChanged ? `Before: ${old}` : undefined,
        onclick: () => canOpen && toggle(),
        onkeydown: (e: KeyboardEvent) => this.key(e, row, canOpen ? toggle : undefined),
      },
      h('span', { class: 'var-name' }, h('span', { class: 'twist' }, canOpen && icon('chevron')), name),
      h('span', { class: 'var-text' }, text),
      h('span', { class: 'var-type' }, type),
    );
    const inner = h('div', { role: 'group', hidden: true });
    const fill = async (): Promise<void> => {
      const stop = this.stop;
      const list = await this.host.inside(ref!);
      if (stop !== this.stop) return;
      inner.replaceChildren(...list.flatMap((v) => this.row(v, path, level + 1)));
      inner.hidden = false;
    };
    const toggle = (): void => {
      const isOpen = !this.open.delete(path);
      if (isOpen) this.open.add(path);
      row.setAttribute('aria-expanded', String(isOpen));
      if (!isOpen) inner.hidden = true;
      else if (inner.childElementCount) inner.hidden = false;
      else void fill();
    };
    if (canOpen && this.open.has(path)) void fill();
    return canOpen ? [row, inner] : [row];
  }

  private key(e: KeyboardEvent, row: HTMLElement, toggle?: () => void): void {
    const rows = [...this.tree.querySelectorAll<HTMLElement>('.var')].filter((r) => r.offsetParent);
    const at = rows.indexOf(row);
    const isOpen = row.getAttribute('aria-expanded') === 'true';
    const level = Number(row.getAttribute('aria-level'));
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = rows[at + 1];
    else if (e.key === 'ArrowUp') next = rows[at - 1];
    else if (e.key === 'Home') next = rows[0];
    else if (e.key === 'End') next = rows.at(-1);
    else if (e.key === 'ArrowLeft' && !isOpen) next = rows.slice(0, at).findLast((r) => Number(r.getAttribute('aria-level')) < level);
    else if (toggle && (e.key === 'Enter' || e.key === ' ' || (e.key === 'ArrowRight' && !isOpen) || e.key === 'ArrowLeft')) toggle();
    else return;
    e.preventDefault();
    if (!next) return;
    row.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }
}
