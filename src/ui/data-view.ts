// The Data panel: the rows of a table, as the last program left them.

import type { TableView } from '../engine/engine.ts';
import { h } from './dom.ts';
import { rowsTable } from './rows-table.ts';

export interface DataHost {
  /** The tables of the project with rows that stay, in groups. */
  tables(): Promise<{ label: string; names: string[] }[]>;
  view(table: string): Promise<TableView | undefined>;
  /** Did a program change a row of this project? */
  isChanged(): Promise<boolean>;
  reset(): void;
}

export class DataView {
  readonly element: HTMLElement;
  private readonly host: DataHost;
  private readonly choice = h('select', { 'aria-label': 'Table', onchange: () => ((this.table = this.choice.value), void this.refresh()) });
  private readonly count = h('span', { class: 'data-count', role: 'status' });
  private readonly resetButton = h('button', { type: 'button', class: 'key small data-reset', title: 'Bring back the practice rows, empty your own tables and drop what SQL made', onclick: () => this.host.reset() }, 'Reset');
  private readonly rows = h('div', { class: 'data-rows', tabindex: 0, role: 'region', 'aria-label': 'Rows' });
  private table = 'CustTable';
  private number = 0;

  constructor(host: DataHost) {
    this.host = host;
    this.element = h('div', { class: 'data' }, h('div', { class: 'data-head' }, this.choice, this.count, this.resetButton), this.rows);
  }

  /** Shows a table, when the panel is open the next time. */
  choose(table: string): void {
    this.table = table;
  }

  async refresh(): Promise<void> {
    const number = ++this.number;
    const groups = await this.host.tables();
    if (number !== this.number) return;
    const names = groups.flatMap((g) => g.names);
    if (!names.includes(this.table)) this.table = names[0];
    this.choice.replaceChildren(...groups.filter((g) => g.names.length).map((g) => h('optgroup', { label: g.label }, ...g.names.map((name) => h('option', { value: name }, name)))));
    this.choice.value = this.table;
    const [view, isChanged] = await Promise.all([this.host.view(this.table), this.host.isChanged()]);
    if (number !== this.number) return;
    this.resetButton.disabled = !isChanged;
    if (!view) {
      this.count.textContent = '';
      this.rows.replaceChildren(h('p', { class: 'panel-empty' }, `${this.table} has errors. Its rows appear when they are solved.`));
      return;
    }
    const { columns, rows, total } = view;
    this.count.textContent = rows.length < total ? `${rows.length.toLocaleString('en')} of ${total.toLocaleString('en')} rows` : total === 1 ? '1 row' : `${total.toLocaleString('en')} rows`;
    if (!total) {
      this.rows.replaceChildren(h('p', { class: 'panel-empty' }, view.isView ? `${this.table} finds no rows in its tables.` : `${this.table} is empty. A program fills it with insert, between ttsbegin and ttscommit. A SQL script fills it with INSERT.`));
      return;
    }
    const { scrollLeft, scrollTop } = this.rows;
    this.rows.replaceChildren(rowsTable(columns.map((c) => ({ ...c, title: c.label || undefined })), rows));
    this.rows.scrollTo(scrollLeft, scrollTop);
  }
}
