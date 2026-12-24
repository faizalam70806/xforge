// The grids of a view: the tables behind it, its fields, and which rows it has.

import { RELATIONS } from '../engine/practice/relations.ts';
import type { Diagnostic } from '../engine/source.ts';
import { TOTALS, type FieldDesign, type TableDesign, type Total, type ViewDesign } from '../engine/tables.ts';
import { h } from './dom.ts';
import { Grid } from './grid.ts';
import type { TableChoice } from './table-editor.ts';

type Source = ViewDesign['sources'][number];
type Range = ViewDesign['ranges'][number];

/** The lines of the parts, counted from the one with the settings. */
const starts = ({ fields, view }: TableDesign): [number, number, number] => [1, 2 + fields.length, 3 + fields.length + view!.sources.length];

export class ViewForm {
  readonly element: HTMLElement;
  private readonly tables: () => TableChoice[];
  private readonly label: HTMLInputElement;
  private readonly lists = { tables: h('datalist', { id: 'view-tables' }), fields: h('datalist', { id: 'view-fields' }), joins: h('datalist', { id: 'view-joins' }), totals: h('datalist', { id: 'view-totals' }, ...TOTALS.map((value) => h('option', { value }))) };
  private readonly sources: Grid<Source>;
  private readonly fields: Grid<FieldDesign>;
  private readonly ranges: Grid<Range>;
  private design!: TableDesign;

  constructor(tables: () => TableChoice[], changed: () => void) {
    this.tables = tables;
    this.label = h('input', { autocomplete: 'off', oninput: () => ((this.design.label = this.label.value), changed()) });
    const fieldList = { list: 'view-fields', onfocus: () => fill(this.lists.fields, this.allFields()) };
    this.sources = new Grid<Source>({
      what: 'table',
      columns: [
        {
          label: 'Table', get: (s) => s.table, set: (s, v) => (s.table = String(v).trim()),
          props: { list: 'view-tables', onfocus: () => fill(this.lists.tables, tables().filter((t) => t.design !== this.design && t.design.type === 'Regular').map((t) => t.name).sort()) },
        },
        {
          label: 'Joined where', get: (s) => s.on, set: (s, v) => (s.on = String(v)), className: 'grid-widest',
          placeholder: (s) => (s === this.design.view!.sources[0] ? 'empty for the first' : 'Table.Field == Other.Field'),
          props: { list: 'view-joins', onfocus: (e: FocusEvent) => fill(this.lists.joins, this.joinsOf((e.target as HTMLElement).closest('tr')!.rowIndex - 1)) },
        },
        { label: 'Other name', get: (s) => s.name, set: (s, v) => (s.name = String(v).trim()), placeholder: (s) => s.table },
      ],
      create: () => ({ table: '', name: '', on: '' }),
      changed,
    });
    this.fields = new Grid<FieldDesign>({
      what: 'field',
      columns: [
        { label: 'From', get: (f) => f.from ?? '', set: (f, v) => (f.from = String(v).trim()), className: 'grid-wide', props: fieldList },
        { label: 'Total', get: (f) => f.total ?? '', set: (f, v) => (f.total = TOTALS.find((t) => t.toLowerCase() === String(v).trim().toLowerCase()) as Total | undefined), placeholder: () => 'none', props: { list: 'view-totals' } },
        { label: 'Name', get: (f) => f.name, set: (f, v) => (f.name = String(v).trim()), placeholder: (f) => f.from?.split('.').at(-1) ?? '' },
        { label: 'Label', get: (f) => f.label, set: (f, v) => (f.label = String(v)) },
      ],
      create: () => ({ name: '', type: '', label: '', mandatory: false, from: '' }),
      changed,
    });
    this.ranges = new Grid<Range>({
      what: 'condition',
      columns: [
        { label: 'Field', get: (r) => r.field, set: (r, v) => (r.field = String(v).trim()), className: 'grid-wide', props: fieldList },
        { label: 'Value', get: (r) => r.value, set: (r, v) => (r.value = String(v)), placeholder: () => '10, 10..20, >5, A* or !B' },
      ],
      create: () => ({ field: '', value: '' }),
      changed,
    });
    this.element = h(
      'div',
      { class: 'form' },
      h('div', { class: 'form-settings' }, h('label', {}, 'Label', this.label)),
      h('h2', {}, 'Tables'),
      h('p', { class: 'form-note' }, 'A view keeps no rows. Each search reads them from these tables.'),
      this.sources.element,
      h('h2', {}, 'Fields'),
      h('p', { class: 'form-note' }, 'With a total, such as Sum, the fields without one make the groups.'),
      this.fields.element,
      h('h2', {}, 'Only rows where'),
      this.ranges.element,
      ...Object.values(this.lists),
    );
  }

  load(design: TableDesign, readOnly: boolean): void {
    this.design = design;
    this.label.value = design.label;
    this.label.readOnly = readOnly;
    this.sources.load(design.view!.sources, readOnly);
    this.fields.load(design.fields, readOnly);
    this.ranges.load(design.view!.ranges, readOnly);
  }

  private choice(source: Source): TableChoice | undefined {
    return this.tables().find((t) => t.name.toLowerCase() === source.table.toLowerCase());
  }

  private allFields(): string[] {
    return this.design.view!.sources.flatMap((s) => [...(this.choice(s)?.design.fields.map((f) => f.name) ?? []), 'RecId'].map((f) => `${s.name || s.table}.${f}`));
  }

  /** The conditions that make sense for a table: the known relations, and fields with the same name. */
  private joinsOf(row: number): string[] {
    const { sources } = this.design.view!;
    const own = sources[row];
    const mine = this.choice(own)?.design.fields.map((f) => f.name) ?? [];
    return sources.slice(0, row).flatMap((other) => {
      const [a, b] = [own.name || own.table, other.name || other.table];
      const known = RELATIONS.flatMap(([one, key, many, reference]) => (one === own.table && many === other.table ? [[key, reference]] : one === other.table && many === own.table ? [[reference, key]] : []));
      const theirs = new Set(this.choice(other)?.design.fields.map((f) => f.name.toLowerCase()));
      const alike = known.length ? [] : mine.filter((f) => theirs.has(f.toLowerCase())).map((f) => [f, f]);
      return [...known, ...alike].map(([x, y]) => `${a}.${x} == ${b}.${y}`);
    });
  }

  /** The line of the settings, and the errors of the whole file. */
  setErrors(settings: number, errors: Diagnostic[]): void {
    const [fields, sources, ranges] = starts(this.design);
    this.fields.setErrors(settings + fields, errors);
    this.sources.setErrors(settings + sources, errors);
    this.ranges.setErrors(settings + ranges, errors);
  }

  /** The number of the line below the settings. */
  goTo(line: number): void {
    const [fields, sources, ranges] = starts(this.design);
    if (line >= ranges) this.ranges.focusRow(line - ranges);
    else if (line >= sources) this.sources.focusRow(line - sources);
    else if (line >= fields) this.fields.focusRow(line - fields);
    else this.label.focus();
  }

  focus(): void {
    if (this.design.view!.sources.length) this.sources.focusRow(0);
    else this.label.focus();
  }
}

const fill = (list: HTMLDataListElement, values: string[]): void => list.replaceChildren(...[...new Set(values)].map((value) => h('option', { value })));
