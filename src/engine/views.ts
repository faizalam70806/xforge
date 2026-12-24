// Views: a view has fields like a table, but no rows of its own. Each search reads them from the tables behind it.
// The rules are those of Microsoft's page "View Basics": inner joins only, totals for each field, and nothing to write.

import type { Program } from './bytecode.ts';
import type { FileUnit, ProjectSymbols } from './checker.ts';
import { findField, type ClassSymbol, type FieldSymbol } from './classes.ts';
import { rangeTest, type Aggregate, type Term } from './data/query.ts';
import { RunError } from './runtime.ts';
import { DATAAREAID, endOfLine, isOff, SYSTEM_FIELDS, type TableInfo, type Total, type ViewCode } from './tables.ts';
import { typeKey } from './types.ts';

/** A field of one of the tables behind a view. */
interface Reference {
  source: number;
  name: string;
}
export interface ViewLinks {
  sources: ClassSymbol[];
  /** In the order of the fields of the view. */
  fields: (Reference & { total?: Total })[];
  joins: { source: number; left: Reference; right: Reference; line: number }[];
  ranges: (Reference & { value: string; line: number })[];
}

const FUNCTIONS: Record<Total, Aggregate> = { Sum: 'sum', Avg: 'avg', Min: 'minof', Max: 'maxof', Count: 'count' };
/** The types of the fields that every table has, as the design of a table writes them. */
const SYSTEM_DESIGN = ['int64', 'int', 'str 4', 'int', 'utcdatetime', 'str 20', 'utcdatetime', 'str 20'];

/** Finds the tables behind the views, and gives the fields of the views their types. */
export function linkViews(symbols: ProjectSymbols): void {
  const open = new Set<ClassSymbol>();
  const done = new Set<ClassSymbol>();
  const units = new Map(symbols.units.map((u) => [u.id, u]));
  const link = (cls: ClassSymbol): void => {
    if (!cls.table?.view || done.has(cls)) return;
    const unit = units.get(cls.file)!;
    if (open.has(cls)) return report(unit, cls.table.settingsAt, `${cls.name} reads itself in a circle.`);
    open.add(cls);
    for (const { table } of cls.table.view.sources) {
      const found = symbols.classes.get(table.toLowerCase());
      if (found) link(found);
    }
    linkView(symbols, unit, cls);
    open.delete(cls);
    done.add(cls);
  };
  symbols.classes.forEach(link);
}

function report({ bag }: FileUnit, at: number, message: string): void {
  bag.add('name', message, at, endOfLine(bag.file.text, at));
}

function linkView(symbols: ProjectSymbols, unit: FileUnit, cls: ClassSymbol): void {
  const table = cls.table!;
  const view = table.view!;
  const links: ViewLinks = { sources: [], fields: [], joins: [], ranges: [] };
  cls.view = links;
  if (!view.sources.length) report(unit, table.settingsAt, 'This view has no table yet. Add one under Tables.');
  const names = view.sources.map((s) => s.name || s.table);
  view.sources.forEach((s, i) => {
    const at = table.sourceAt![i];
    const found = symbols.classes.get(s.table.toLowerCase());
    if (!found?.table || found.name === 'Common') return report(unit, at, found ? `${found.name} is no table.` : s.table ? `The table ${s.table} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.` : 'This line needs the name of a table.');
    if (names.findIndex((n) => n.toLowerCase() === names[i].toLowerCase()) < i) return report(unit, at, `There are two tables with the name ${names[i]}. Give one of them another name.`);
    if (found.table.type !== 'Regular') return report(unit, at, `${found.name} is a temporary table. A view needs tables whose rows stay.`);
    unit.uses.add(found.file);
    links.sources[i] = found;
  });
  // Without all of its tables, every other message would be about the same mistake.
  if (Object.keys(links.sources).length < view.sources.length) links.sources = [];

  /** Table.Field, or only the field when just one table has it. */
  const find = (text: string, at: number): (Reference & { type: string; label: string }) | undefined => {
    const no = (message: string): undefined => void report(unit, at, message);
    if (!links.sources.length) return undefined;
    const [, prefix, name] = /^\s*(?:(\w+)\s*\.\s*)?(\w+)\s*$/.exec(text) ?? [];
    if (!name) return no(text.trim() ? `Write a field as Table.Field, such as ${names[0]}.RecId.` : 'This line needs a field, such as CustTable.AccountNum.');
    const wanted = names.flatMap((n, i) => (prefix === undefined || n.toLowerCase() === prefix.toLowerCase() ? [i] : []));
    if (!wanted.length) return no(`This view has no table with the name ${prefix}. It has ${names.join(', ')}.`);
    const found = wanted.flatMap((source) => {
      const field = fieldOf(links.sources[source].table!, name);
      return field ? [{ ...field, source }] : [];
    });
    if (found.length > 1) return no(`${found.map((f) => names[f.source]).join(' and ')} have a field ${found[0].name}. Write ${names[found[0].source]}.${found[0].name}.`);
    if (found.length) return found[0];
    const [source] = wanted.map((i) => links.sources[i]);
    for (let above = source.base; above?.table && above.name !== 'Common'; above = above.base) {
      const field = fieldOf(above.table, name);
      if (field) return no(`${source.name} has ${field.name} from ${above.name}. A view sees only the fields of a table itself. Add ${above.name} to its tables, where ${above.name}.RecId == ${source.name}.RecId.`);
    }
    return no(`${prefix ?? names.join(' and ')} has no field ${name}.`);
  };

  // A company belongs to each row of a view when its first table keeps one.
  table.company = links.sources[0]?.table!.company ?? false;
  links.fields = table.fields.map((f, i) => {
    const found = find(f.from ?? '', table.fieldAt[i]);
    f.type = found?.type ?? 'int';
    f.label ||= found?.label ?? '';
    return { source: found?.source ?? 0, name: found?.name ?? 'RecId', total: f.total };
  });
  view.sources.forEach(({ on }, source) => {
    const at = table.sourceAt![source];
    if (!links.sources.length) return;
    if (source === 0) return on.trim() ? report(unit, at, 'The first table needs no condition. Write it at the table that is joined.') : undefined;
    const example = `such as ${names[source]}.RecId == ${names[0]}.RecId`;
    if (!on.trim()) return report(unit, at, `Write how ${names[source]} belongs to the tables above it, ${example}.`);
    for (const part of on.split('&&')) {
      const sides = part.split(/==?/);
      if (sides.length !== 2) return report(unit, at, `Write two fields with == between them, ${example}.`);
      const [left, right] = sides.map((side) => find(side, at));
      if (!left || !right) return;
      if (Math.max(left.source, right.source) !== source || left.source === right.source) return report(unit, at, `One of the two fields must be of ${names[source]}, and the other of a table above it.`);
      links.joins.push({ source, left, right, line: at });
    }
  });
  view.ranges.forEach(({ field, value }, i) => {
    const at = table.rangeAt![i];
    const found = find(field, at);
    if (found && !value.trim()) report(unit, at, 'This condition has no value. Write one, such as 10 or 10..20 or A*.');
    else if (found) links.ranges.push({ source: found.source, name: found.name, value, line: at });
  });
}

function fieldOf(table: TableInfo, name: string): { name: string; type: string; label: string } | undefined {
  const key = name.toLowerCase();
  const own = table.fields.find((f) => f.name.toLowerCase() === key);
  if (own) return { name: own.name, type: own.type, label: own.label };
  const at = SYSTEM_FIELDS.findIndex((f) => f.name.toLowerCase() === key);
  return at < 0 || isOff(table, at) ? undefined : { name: SYSTEM_FIELDS[at].name, type: SYSTEM_DESIGN[at], label: '' };
}

const placed = (cls: ClassSymbol, name: string): FieldSymbol => findField(cls, name)!;

/** What needs the types of all fields. */
export function checkViews(symbols: ProjectSymbols): void {
  for (const cls of symbols.classes.values()) {
    const { view, table } = cls;
    if (!view?.sources.length) continue;
    const unit = symbols.units.find((u) => u.id === cls.file)!;
    const kind = (r: Reference): string => typeKey(placed(view.sources[r.source], r.name).type).split(':')[0];
    view.fields.forEach((f, i) => {
      // The same page: these three are only for integers and reals.
      if (f.total && f.total !== 'Min' && f.total !== 'Max' && !['int', 'int64', 'real'].includes(kind(f))) report(unit, table!.fieldAt[i], `${f.total} needs a field with numbers. ${f.name} has the type ${kind(f)}${f.total === 'Count' ? '. Count RecId' : ''}.`);
    });
    for (const { left, right, line } of view.joins) if (kind(left) !== kind(right)) report(unit, line, `${left.name} has the type ${kind(left)}, but ${right.name} has the type ${kind(right)}.`);
    for (const range of view.ranges) {
      try {
        rangeTest(range.value, typeKey(placed(view.sources[range.source], range.name).type), { enums: Object.fromEntries(symbols.enums) } as Program);
      } catch (error) {
        if (!(error instanceof RunError)) throw error;
        unit.bag.add(error.kind === 'unsupported' ? 'unsupported' : 'name', error.message, range.line, endOfLine(unit.bag.file.text, range.line));
      }
    }
  }
}

/** The search of a view, for the running program. */
export function viewCode({ view, table }: ClassSymbol): ViewCode | undefined {
  if (!view?.sources.length) return undefined;
  const at = (r: Reference): number => placed(view.sources[r.source], r.name).index;
  const column = (r: Reference): Term => ({ k: 'field', source: r.source, at: at(r) });
  return {
    sources: view.sources.map((cls, source) => {
      const terms: Term[] = view.joins.filter((j) => j.source === source).map(({ left, right }) => {
        const type = typeKey(placed(view.sources[left.source], left.name).type).split(':')[0];
        return { k: 'compare', op: '==', type, left: column(left), right: column(right) };
      });
      // Tables with rows for each company are joined inside of a company. Behind a table without, all rows count.
      if (source > 0 && table!.company && cls.table!.company) terms.push({ k: 'compare', op: '==', type: 'str', left: { k: 'field', source, at: DATAAREAID }, right: { k: 'field', source: 0, at: DATAAREAID } });
      // As in a Query: of two conditions for the same field one must hold, of those for different fields all.
      const byField = new Map<number, Term>();
      for (const range of view.ranges.filter((r) => r.source === source)) {
        const term: Term = { k: 'range', x: column(range), type: typeKey(placed(cls, range.name).type), text: range.value };
        const before = byField.get(at(range));
        byField.set(at(range), before ? { k: 'logic', op: '||', left: before, right: term } : term);
      }
      terms.push(...byField.values());
      return { cls: cls.index, where: terms.length ? terms.reduce((left, right) => ({ k: 'logic', op: '&&', left, right })) : undefined };
    }),
    fields: view.fields.map((f) => ({ source: f.source, at: at(f), fn: f.total && FUNCTIONS[f.total] })),
  };
}
