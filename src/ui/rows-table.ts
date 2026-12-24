// Rows as a table to read, in the Data panel and under a SELECT.

import { h } from './dom.ts';

export interface RowsColumn {
  name: string;
  /** Shown when the pointer rests on the name. */
  title?: string;
  isNumber: boolean;
}

const FIRST = 100;
const MORE = 500;

/** Draws the first rows. A button brings the next ones, because a table with thousands of rows makes a page slow. */
export function rowsTable(columns: RowsColumn[], rows: (string | null)[][], first = FIRST): HTMLElement {
  const kind = columns.map((c) => (c.isNumber ? 'is-number' : undefined));
  const cell = (text: string | null, i: number): HTMLElement =>
    text === null ? h('td', { class: 'is-null' }, 'NULL') : h('td', { class: kind[i] }, text);
  const body = h('tbody');
  let shown = 0;
  const more = h('button', { type: 'button', class: 'rows-more', onclick: () => add(MORE) });
  const add = (count: number): void => {
    body.append(...rows.slice(shown, shown + count).map((row) => h('tr', {}, ...row.map(cell))));
    shown = Math.min(rows.length, shown + count);
    const left = rows.length - shown;
    more.hidden = left === 0;
    more.textContent = `Show ${Math.min(left, MORE).toLocaleString('en')} more`;
  };
  add(first);
  const table = h('table', { class: 'rows' }, h('thead', {}, h('tr', {}, ...columns.map((c, i) => h('th', { scope: 'col', title: c.title, class: kind[i] }, c.name)))), body);
  return h('div', { class: 'rows-host' }, table, more);
}

/** For a spreadsheet: tabs between the cells. */
export function rowsText(columns: RowsColumn[], rows: (string | null)[][]): string {
  const clean = (text: string | null): string => (text ?? 'NULL').replace(/[\t\r\n]+/g, ' ');
  return [columns.map((c) => c.name), ...rows].map((row) => row.map(clean).join('\t')).join('\n');
}
