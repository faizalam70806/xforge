// The list of working versions of the open file, and the page that shows one of them.

import { compareLines, foldLines } from '../store/compare.ts';
import type { Version } from '../store/versions.ts';
import { linesOf } from '../store/workspace.ts';
import { h } from './dom.ts';
import { logEntry } from './panel.ts';

const isToday = (at: number): boolean => new Date(at).toDateString() === new Date().toDateString();

export function timeOf(at: number): string {
  const time = new Date(at).toLocaleTimeString('en-GB');
  return isToday(at) ? time : `${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}

export type VersionPart = 'code' | 'changes' | 'output';

export interface VersionsHost {
  /** The open file, when it can have versions. */
  current(): { id: string; name: string; text: string } | undefined;
  versions(file: string): Promise<Version[]>;
  open(version: Version, part: VersionPart): void;
  restore(version: Version): void;
}

const messages = (v: Version): string => {
  if (v.replaced) return 'Your text before another program changed the file';
  const count = v.output.length + v.more;
  return count === 0 ? 'no message' : count === 1 ? '1 message' : `${count.toLocaleString('en')} messages`;
};

export class VersionList {
  readonly element = h('div', { class: 'versions' });
  private readonly host: VersionsHost;
  private number = 0;

  constructor(host: VersionsHost) {
    this.host = host;
  }

  async refresh(): Promise<void> {
    const file = this.host.current();
    const number = ++this.number;
    const versions = file ? await this.host.versions(file.id) : [];
    if (number !== this.number) return;
    if (!file || !versions.length) {
      const text = file
        ? `No version of ${file.name} yet. Each run without an error keeps one: the code, the time and the output. The last 20 stay.`
        : 'Open one of your own files to see its versions.';
      this.element.replaceChildren(h('p', { class: 'panel-empty' }, text));
      return;
    }
    this.element.replaceChildren(
      h('ul', {}, ...versions.map((v) => {
        const isNow = v.text === file.text;
        const first = v.output[0]?.text.split('\n')[0];
        return h(
          'li',
          {},
          h('button', { type: 'button', class: 'version-open', title: 'Open this version', onclick: () => this.host.open(v, 'code') },
            h('span', { class: 'version-time' }, timeOf(v.at)),
            h('span', { class: 'version-output' }, `${messages(v)}${first ? `: ${first}` : ''}`)),
          isNow
            ? h('span', { class: 'version-now' }, 'Same as now')
            : h('span', { class: 'version-actions' },
                h('button', { type: 'button', onclick: () => this.host.open(v, 'changes') }, 'Compare'),
                h('button', { type: 'button', onclick: () => this.host.restore(v) }, 'Restore')),
        );
      })),
    );
  }
}

/** The lines of a version, its changes up to now, or its output. The code of a class is in the code editor instead. */
export function versionContent(version: Version, part: VersionPart, now: string | undefined, places: (file: string, line: number) => string): HTMLElement {
  if (part === 'output') {
    const list = h('ol', { class: 'log' }, ...version.output.map((m, i) => logEntry(m, i + 1, m.at && h('span', { class: 'place' }, places(m.at.file, m.at.line)))));
    if (version.more) list.append(h('li', { class: 'dropped' }, `${version.more.toLocaleString('en')} more messages were not kept.`));
    return h('div', { class: 'version-page' }, version.output.length ? list : h('p', { class: 'panel-empty' }, version.replaced ? 'No run kept this version, so it has no output.' : 'This run gave no message.'));
  }
  const lines = linesOf(version);
  if (part === 'code') {
    return h('div', { class: 'version-page lines' }, ...lines.map((text, i) => line('same', text, i + 1, undefined)));
  }
  if (now === undefined) return h('div', { class: 'version-page' }, h('p', { class: 'panel-empty' }, 'The file is deleted, so there is nothing to compare with.'));
  const compared = compareLines(lines, linesOf({ kind: version.kind, text: now }));
  if (compared.every((l) => l.kind === 'same')) return h('div', { class: 'version-page' }, h('p', { class: 'panel-empty' }, 'This version is the same as the file now.'));
  return h(
    'div',
    { class: 'version-page lines' },
    h('p', { class: 'lines-key' }, h('span', { class: 'line-old' }, '− in this version'), h('span', { class: 'line-new' }, '+ in the file now')),
    ...foldLines(compared).map((l) => (typeof l === 'number' ? h('div', { class: 'line line-fold' }, l === 1 ? '1 line without a change' : `${l} lines without a change`) : line(l.kind, l.text, l.old, l.new, true))),
  );
}

function line(kind: 'same' | 'old' | 'new', text: string, before: number | undefined, after: number | undefined, compared = false): HTMLElement {
  const label = { same: undefined, old: 'Only in this version:', new: 'Only in the file now:' }[kind];
  return h(
    'div',
    { class: `line line-${kind}` },
    h('span', { class: 'line-number', 'aria-hidden': 'true' }, before === undefined ? '' : String(before)),
    compared && h('span', { class: 'line-number', 'aria-hidden': 'true' }, after === undefined ? '' : String(after)),
    compared && h('span', { class: 'line-sign', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) }, { same: '', old: '−', new: '+' }[kind]),
    h('span', { class: 'line-text' }, text || ' '),
  );
}
