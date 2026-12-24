// The area under the editor: the Infolog of the last run, and the Error List.

import type { Diagnostic } from '../engine/source.ts';
import type { LogUpdate } from '../worker/log-buffer.ts';
import type { LogItem, Outcome } from '../worker/protocol.ts';
import { h, icon } from './dom.ts';

export interface PanelHost {
  fileName(id: string): string;
  goTo(file: string, line: number, col: number): void;
  /** The content of the views that other parts of the page fill. */
  data: HTMLElement;
  versions: HTMLElement;
  /** A view comes to the front. */
  shown(view: PanelView): void;
}

export type PanelView = 'log' | 'errors' | 'data' | 'versions';
const VIEWS: PanelView[] = ['log', 'errors', 'data', 'versions'];

export function duration(ms: number): string {
  if (ms < 1) return 'less than 1 ms';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

export function logEntry(level: LogItem['level'], text: string, number: number, place?: HTMLElement): HTMLElement {
  const names = { info: 'Info', warning: 'Warning', error: 'Error' };
  return h(
    'li',
    { class: `entry entry-${level}` },
    h('span', { class: 'entry-number', 'aria-hidden': 'true' }, String(number)),
    h('span', { class: 'entry-kind', role: 'img', 'aria-label': names[level] }, icon(level)),
    h('span', { class: 'entry-text' }, text),
    place,
  );
}

export class Panel {
  readonly element: HTMLElement;
  private readonly host: PanelHost;
  private readonly tabs: Record<PanelView, HTMLButtonElement>;
  private readonly views: Record<PanelView, HTMLElement>;
  private readonly list = h('ol', { class: 'log' });
  private readonly logEmpty = h('p', { class: 'panel-empty' }, 'Press Run to start the open file. What it says with info, warning and error appears here.');
  private readonly badge = h('span', { class: 'count', hidden: true });
  private readonly dropped = h('p', { class: 'dropped', hidden: true });

  private count = 0;

  constructor(host: PanelHost) {
    this.host = host;
    this.tabs = { log: this.tab('log', 'Infolog'), errors: this.tab('errors', 'Error List'), data: this.tab('data', 'Data'), versions: this.tab('versions', 'Versions') };
    this.tabs.errors.append(this.badge);
    const page = (view: PanelView, ...content: HTMLElement[]): HTMLElement =>
      h('div', { class: 'panel-view', role: 'tabpanel', id: `view-${view}`, 'aria-labelledby': `tab-${view}`, tabindex: 0 }, ...content);
    this.views = { log: page('log', this.logEmpty, this.list, this.dropped), errors: page('errors'), data: page('data', host.data), versions: page('versions', host.versions) };
    this.element = h(
      'section',
      { class: 'panel', 'aria-label': 'Results' },
      h(
        'div',
        { class: 'panel-head' },
        h('div', { class: 'panel-tabs', role: 'tablist', 'aria-label': 'Results' }, ...VIEWS.map((v) => this.tabs[v])),
        h('button', { type: 'button', class: 'clear', onclick: () => this.clear() }, 'Clear'),
      ),
      ...VIEWS.map((v) => this.views[v]),
    );
    this.showErrors([]);
    this.show('log', true);
  }

  private tab(view: PanelView, label: string): HTMLButtonElement {
    return h(
      'button',
      {
        type: 'button', role: 'tab', id: `tab-${view}`, 'aria-controls': `view-${view}`,
        onclick: () => this.show(view),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          const other = VIEWS[(VIEWS.indexOf(view) + (e.key === 'ArrowLeft' ? -1 : 1) + VIEWS.length) % VIEWS.length];
          this.show(other);
          this.tabs[other].focus();
        },
      },
      label,
    );
  }

  get view(): PanelView {
    return this.element.dataset.view as PanelView;
  }

  show(view: PanelView, silent = false): void {
    for (const name of VIEWS) {
      this.tabs[name].setAttribute('aria-selected', String(name === view));
      this.tabs[name].tabIndex = name === view ? 0 : -1;
      this.views[name].hidden = name !== view;
    }
    this.element.dataset.view = view;
    if (!silent) this.host.shown(view);
  }

  // ---- Infolog

  clear(): void {
    this.list.replaceChildren();
    this.count = 0;
    this.dropped.hidden = true;
    this.logEmpty.hidden = false;
  }

  start(): void {
    this.clear();
    this.logEmpty.hidden = true;
    this.show('log');
  }

  log({ keep, items, dropped }: LogUpdate): void {
    const { log } = this.views;
    const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    while (this.list.childElementCount > keep) this.list.lastElementChild!.remove();
    this.count = keep;
    this.list.append(...items.map((item) => this.entry(item.level, item.text, item.at && this.place(item.at.file, item.at.line, item.at.col))));
    this.dropped.hidden = !dropped;
    this.dropped.textContent = `${dropped.toLocaleString('en')} more messages are not shown.`;
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  private entry(level: LogItem['level'], text: string, place?: HTMLElement): HTMLElement {
    return logEntry(level, text, ++this.count, place);
  }

  private place(file: string, line: number, col: number): HTMLElement {
    return h(
      'button',
      { type: 'button', class: 'place', onclick: () => this.host.goTo(file, line, col) },
      `${this.host.fileName(file)}, line ${line}`,
    );
  }

  /** "changed" are the tables whose rows the program changed. */
  finish(outcome: Outcome, changed: string[] = []): void {
    const { log } = this.views;
    if (outcome.kind === 'failed') {
      const { failure } = outcome;
      this.list.append(this.entry('error', failure.message, this.place(failure.file, failure.line, failure.col)));
    }
    let text: string;
    switch (outcome.kind) {
      case 'done':
        text = this.list.childElementCount ? `Finished in ${duration(outcome.ms)}` : `Finished in ${duration(outcome.ms)}, without a message`;
        break;
      case 'stopped':
        text = `Stopped after ${duration(outcome.ms)}`;
        break;
      case 'failed':
        text = `Ended by an error after ${duration(outcome.ms)}`;
        break;
      case 'nothing':
        text = outcome.reason;
        break;
      case 'errors': {
        const n = outcome.diagnostics.length;
        text = `Not started: ${n === 1 ? 'one error' : `${n} errors`} in the code`;
        this.show('errors');
      }
    }
    if (changed.length) text += `. Rows changed in ${changed.join(', ')}`;
    this.list.append(h('li', { class: `total total-${outcome.kind}` }, text));
    log.scrollTop = log.scrollHeight;
  }

  // ---- Error List

  showErrors(diagnostics: Diagnostic[]): void {
    this.badge.hidden = diagnostics.length === 0;
    this.badge.textContent = String(diagnostics.length);
    if (!diagnostics.length) {
      this.views.errors.replaceChildren(h('p', { class: 'panel-empty' }, 'No errors in this project.'));
      return;
    }
    this.views.errors.replaceChildren(
      h(
        'ul',
        { class: 'errors' },
        ...diagnostics.map((d) =>
          h(
            'li',
            {},
            h(
              'button',
              { type: 'button', onclick: () => this.host.goTo(d.file, d.line, d.col) },
              h('span', { class: `entry-kind ${d.code === 'unsupported' ? 'later' : ''}` }, icon(d.code === 'unsupported' ? 'warning' : 'error')),
              h('span', { class: 'entry-text' }, d.message),
              h('span', { class: 'error-file' }, this.host.fileName(d.file)),
              h('span', { class: 'error-place' }, `Line ${d.line}, column ${d.col}`),
            ),
          ),
        ),
      ),
    );
  }
}
