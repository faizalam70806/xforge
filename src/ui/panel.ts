// The area under the editor: the Infolog of the last run, and the Error List.

import type { Diagnostic, Fix } from '../engine/source.ts';
import type { LogUpdate } from '../worker/log-buffer.ts';
import type { LogItem, Outcome } from '../worker/protocol.ts';
import { h, icon, slidePlate } from './dom.ts';
import { rowsTable, rowsText } from './rows-table.ts';

export interface PanelHost {
  fileName(id: string): string;
  goTo(file: string, line: number, col: number): void;
  /** Solves a problem with the change that the compiler offers. */
  fix(d: Diagnostic, fix: Fix): void;
  /** Changes the file that has run, and says if that worked. */
  improve(fix: Fix): boolean;
  /** The content of the views that other parts of the page fill. */
  data: HTMLElement;
  versions: HTMLElement;
  debug: HTMLElement;
  /** A view comes to the front. */
  shown(view: PanelView): void;
}

export type PanelView = 'log' | 'errors' | 'debug' | 'data' | 'versions';
/** "debug" is there only while there are variables to look at. */
const VIEWS: PanelView[] = ['log', 'errors', 'debug', 'data', 'versions'];

export function duration(ms: number): string {
  if (ms < 1) return 'less than 1 ms';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

export function logEntry({ level, text, path, grid }: Omit<LogItem, 'at'>, number: number, place?: HTMLElement): HTMLElement {
  const names = { info: 'Info', warning: 'Warning', error: 'Error' };
  const mark = h('span', { class: 'entry-number', 'aria-hidden': 'true' }, String(number));
  if (grid) {
    const { columns, rows, total } = grid;
    const left = rows.length < total ? `, the first ${rows.length.toLocaleString('en')} are here` : '';
    const table = columns.map((c) => ({ ...c, title: c.type }));
    return h(
      'li',
      { class: 'entry entry-grid' },
      mark,
      h('span', { class: 'entry-kind', role: 'img', 'aria-label': 'Rows' }, icon('table')),
      h('span', { class: 'entry-text' }, text + left),
      total > 0 && copyButton('Copy', 'Copy the rows for a spreadsheet', () => rowsText(table, rows)),
      place,
      rowsTable(table, rows, 50),
    );
  }
  return h(
    'li',
    { class: `entry entry-${level}` },
    mark,
    h('span', { class: 'entry-kind', role: 'img', 'aria-label': names[level] }, icon(level)),
    h('span', { class: 'entry-text' }, path && h('span', { class: 'entry-path' }, path.join(' / ')), text),
    place,
  );
}

/** The word on the button says for a moment that it worked. */
export function copyButton(label: string, title: string, text: () => string): HTMLButtonElement {
  const button = h('button', {
    type: 'button', class: 'copy', title,
    onclick: () => void navigator.clipboard.writeText(text()).then(
      () => (button.textContent = 'Copied'),
      () => (button.textContent = 'The browser did not allow it'),
    ).then(() => setTimeout(() => (button.textContent = label), 1600)),
  }, label);
  return button;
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
    this.tabs = { log: this.tab('log', 'Infolog'), errors: this.tab('errors', 'Error List'), debug: this.tab('debug', 'Variables'), data: this.tab('data', 'Data'), versions: this.tab('versions', 'Versions') };
    this.tabs.errors.append(this.badge);
    const page = (view: PanelView, ...content: HTMLElement[]): HTMLElement =>
      h('div', { class: 'panel-view', role: 'tabpanel', id: `view-${view}`, 'aria-labelledby': `tab-${view}`, tabindex: 0 }, ...content);
    this.views = { log: page('log', this.logEmpty, this.list, this.dropped), errors: page('errors'), debug: page('debug', host.debug), data: page('data', host.data), versions: page('versions', host.versions) };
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
    this.tabs.debug.hidden = true;
    this.show('log', true);
    // The number of errors makes its tab wider, and the font comes a little later than the page.
    const watch = new ResizeObserver(() => this.slide());
    for (const v of VIEWS) watch.observe(this.tabs[v]);
  }

  private tab(view: PanelView, label: string): HTMLButtonElement {
    return h(
      'button',
      {
        type: 'button', role: 'tab', id: `tab-${view}`, 'aria-controls': `view-${view}`,
        onclick: () => this.show(view),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          const views = VIEWS.filter((v) => !this.tabs[v].hidden);
          const other = views[(views.indexOf(view) + (e.key === 'ArrowLeft' ? -1 : 1) + views.length) % views.length];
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

  private slide(): void {
    slidePlate(this.tabs[this.view], 'panel');
  }

  show(view: PanelView, silent = false): void {
    for (const name of VIEWS) {
      this.tabs[name].setAttribute('aria-selected', String(name === view));
      this.tabs[name].tabIndex = name === view ? 0 : -1;
      this.views[name].hidden = name !== view;
    }
    this.element.dataset.view = view;
    this.slide();
    if (!silent) this.host.shown(view);
  }

  /** Shows or hides the tab with the variables. */
  hasVariables(is: boolean): void {
    this.tabs.debug.hidden = !is;
    if (!is && this.view === 'debug') this.show('log', true);
    else this.slide();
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
    const lines = items.map((item) => this.entry(item, item.at && this.place(item.at.file, item.at.line, item.at.col)));
    // A few lines are printed one after the other. A thousand are simply there.
    if (lines.length <= 24) lines.forEach((line, i) => (line.classList.add('fresh'), (line.style.animationDelay = `${i * 14}ms`)));
    this.list.append(...lines);
    this.dropped.hidden = !dropped;
    this.dropped.textContent = `${dropped.toLocaleString('en')} more messages are not shown.`;
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  private entry(item: LogItem, place?: HTMLElement): HTMLElement {
    return logEntry(item, ++this.count, place);
  }

  private place(file: string, line: number, col: number): HTMLElement {
    return h(
      'button',
      { type: 'button', class: 'place', onclick: () => this.host.goTo(file, line, col) },
      `${this.host.fileName(file)}, line ${line}`,
    );
  }

  /** "changed" are the tables whose rows the program changed. A file that nobody can change gets no buttons for that. */
  finish(outcome: Outcome, changed: string[] = [], isFixed = false): void {
    const { log } = this.views;
    if (outcome.kind === 'failed') {
      const { failure } = outcome;
      this.list.append(this.entry({ level: 'error', text: failure.message }, this.place(failure.file, failure.line, failure.col)));
    }
    let text: string;
    switch (outcome.kind) {
      case 'done':
        text = `Finished in ${duration(outcome.ms)}`;
        if (outcome.errors) text += outcome.errors === 1 ? ', with one error' : `, with ${outcome.errors} errors`;
        else if (!this.list.childElementCount) text += ', without a message';
        break;
      case 'stopped':
        text = `Stopped after ${duration(outcome.ms)}`;
        if (outcome.isLost) text += '. The rows are those from before the run';
        break;
      case 'failed':
        text = `Ended by an error after ${duration(outcome.ms)}`;
        break;
      case 'nothing':
      case 'lost':
        text = outcome.reason;
        break;
      case 'errors': {
        const n = outcome.diagnostics.length;
        text = `Not started: ${n === 1 ? 'one error' : `${n} errors`} in the code`;
        this.show('errors');
      }
    }
    if (changed.length) text += `. Rows changed in ${changed.join(', ')}`;
    const left = outcome.kind === 'failed' && outcome.left?.calls.some((c) => c.variables.length);
    this.list.append(h('li', { class: `total total-${outcome.kind} fresh` }, text, left && h('button', { type: 'button', class: 'place', onclick: () => this.show('debug') }, 'See the variables')));
    // About code without a class. It is no problem, so it stays quiet.
    const note = 'note' in outcome ? outcome.note : outcome.kind === 'nothing' && outcome.fixes ? { text: '', fixes: outcome.fixes } : undefined;
    const buttons = isFixed || !note ? [] : note.fixes.map((fix) => h('button', { type: 'button', class: 'key small fix', title: 'Let the playground change the code', onclick: () => this.host.improve(fix) && line.remove() }, icon('wand'), fix.title));
    const line = h('li', { class: 'about fresh' }, note?.text && h('span', {}, note.text), ...buttons);
    if (line.childElementCount) this.list.append(line);
    // Rows are read from the first one. An error at the end is more important.
    const rows = outcome.kind === 'done' && !outcome.errors ? this.list.querySelector<HTMLElement>('.entry-grid') : null;
    log.scrollTop = log.scrollHeight;
    // On a phone the line about the class takes half of the room. The messages go first, and its first row says that there is more.
    if (line.isConnected) log.scrollTop -= Math.max(0, line.offsetHeight - 40);
    if (rows) log.scrollTop = Math.min(log.scrollTop, rows.offsetTop - this.list.offsetTop);
  }

  /** What the check of an exercise says, below the messages of the program. */
  verdict(passed: boolean, text: string): void {
    this.list.append(h('li', { class: `total ${passed ? 'total-passed' : 'total-failed'} fresh` }, passed && icon('check'), text));
    this.views.log.scrollTop = this.views.log.scrollHeight;
  }

  /** What Build found. The errors themselves are in the Error List. */
  built(project: string, files: number, diagnostics: Diagnostic[], ms: number): void {
    this.clear();
    this.logEmpty.hidden = true;
    const count = `${files === 1 ? 'one file' : `${files} files`}`;
    const n = diagnostics.length;
    this.list.append(
      this.entry({ level: 'info', text: `Build of ${project}, ${count}` }),
      h('li', { class: `total total-${n ? 'errors' : 'done'} fresh` }, n ? `Build failed with ${n === 1 ? 'one error' : `${n} errors`}` : `Build succeeded in ${duration(ms)}`),
    );
    this.show(n ? 'errors' : 'log');
  }

  // ---- Error List

  showErrors(diagnostics: Diagnostic[]): void {
    const count = String(diagnostics.length);
    this.badge.hidden = diagnostics.length === 0;
    if (this.badge.textContent !== count) {
      this.badge.textContent = count;
      this.badge.classList.remove('bump');
      requestAnimationFrame(() => this.badge.classList.add('bump'));
    }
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
              { type: 'button', class: 'error', onclick: () => this.host.goTo(d.file, d.line, d.col) },
              h('span', { class: `entry-kind ${d.code === 'unsupported' ? 'later' : ''}` }, icon(d.code === 'unsupported' ? 'warning' : 'error')),
              h('span', { class: 'entry-text' }, d.message),
              h('span', { class: 'error-file' }, this.host.fileName(d.file)),
              h('span', { class: 'error-place' }, `Line ${d.line}, column ${d.col}`),
            ),
            d.fixes && h('button', { type: 'button', class: 'key small fix', title: 'Let the playground change the code', onclick: () => this.host.fix(d, d.fixes![0]) }, icon('wand'), d.fixes[0].title),
          ),
        ),
      ),
    );
  }
}
