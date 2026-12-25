// Table files: what a table looks like, how its file is written, and the fields that every table has.

import type { ClassDecl, FieldDecl } from './ast.ts';
import type { Aggregate, Term } from './data/query.ts';
import type { DiagnosticBag, SourceFile } from './source.ts';
import { INT, INT64, UTCDATETIME, type Type } from './types.ts';

/** Regular rows stay after the program ends. The other two belong to a variable. */
export type TableKind = 'Regular' | 'InMemory' | 'TempDB';
export const TABLE_KINDS: TableKind[] = ['Regular', 'InMemory', 'TempDB'];

export type Total = 'Sum' | 'Avg' | 'Min' | 'Max' | 'Count';
export const TOTALS: Total[] = ['Sum', 'Avg', 'Min', 'Max', 'Count'];

export interface FieldDesign {
  name: string;
  /** As in the code: str 20, int, NoYes, CustAccount. A field of a view has the type of the field behind it. */
  type: string;
  label: string;
  mandatory: boolean;
  /** Only for a view: the field behind it, such as CustTable.AccountNum, and what to calculate for a group. */
  from?: string;
  total?: Total;
}

/** What makes a view of a table file. */
export interface ViewDesign {
  /** The tables behind the view. All after the first are joined, with a condition such as SalesLine.SalesId == SalesTable.SalesId. */
  sources: { table: string; /** Another name, for a table that is there twice. */ name: string; on: string }[];
  /** Which rows the view has. The values are those of a range in a Query. */
  ranges: { field: string; value: string }[];
}

export interface IndexDesign {
  name: string;
  fields: string[];
  /** Two rows cannot have the same values in the fields of a unique index. */
  unique: boolean;
}

/** Each row counts only for a time: from its field ValidFrom to its field ValidTo. */
export interface PeriodDesign {
  type: 'Date' | 'UtcDateTime';
  /** The unique index with ValidFrom, ValidTo and the fields that say what the rows are about. */
  index: string;
  /** Can there be a time without a row? */
  gaps: boolean;
}
export const VALID_FROM = 'ValidFrom';
export const VALID_TO = 'ValidTo';

/** The part of a table file that is not code. */
export interface TableDesign {
  label: string;
  type: TableKind;
  /** Each company has its own rows. */
  company: boolean;
  /** Does the table have CreatedDateTime and CreatedBy, ModifiedDateTime and ModifiedBy? */
  created: boolean;
  modified: boolean;
  /** The table whose fields and methods this one has too. Without it, that is Common. */
  extends?: string;
  /** Only the tables that extend this one have rows. */
  abstract?: boolean;
  /** The field that keeps to which table a row belongs. A table that others extend needs it. */
  relation?: string;
  periods?: PeriodDesign;
  fields: FieldDesign[];
  indexes: IndexDesign[];
  view?: ViewDesign;
}

/** F&O lets a table name this field as it wants. This is the usual name. */
export const RELATION = 'InstanceRelationType';
export const relationOf = ({ relation, fields }: Pick<TableDesign, 'relation' | 'fields'>): FieldDesign | undefined => fields.find((f) => f.name.toLowerCase() === (relation || RELATION).toLowerCase());

/** A table as the checker knows it. */
export interface TableInfo extends TableDesign {
  /** One of the tables that come with the playground. */
  practice?: boolean;
  /** A search over a unique index gives all fields, even with a field list: the record comes from the cache (conformance pM24). */
  cached?: boolean;
  /** Where the settings of the table start in the file. */
  settingsAt: number;
  /** Where the lines of the fields and indexes start in the file. */
  fieldAt: number[];
  indexAt: number[];
  sourceAt?: number[];
  rangeAt?: number[];
}

/** What the running program knows about a table. */
export interface TableCode {
  id: number;
  name: string;
  label: string;
  type: TableKind;
  company: boolean;
  created: boolean;
  modified: boolean;
  fields: { name: string; label: string; type: string; mandatory: boolean; id: number; isExtended: boolean }[];
  indexes: { name: string; fields: number[]; unique: boolean }[];
  /** All rows of an inheritance are together. This is the key of its first table, in lower case. */
  root: string;
  /** For a table of an inheritance: its number and those of the tables that extend it. */
  kinds?: number[];
  /** The unique indexes of all tables of the inheritance, with the kinds of rows that each one looks at. */
  unique: { name: string; fields: number[]; kinds?: number[] }[];
  /** The place of the field that keeps the number of the table. */
  relation?: number;
  isAbstract: boolean;
  view?: ViewCode;
  periods?: PeriodCode;
}

export interface PeriodCode {
  /** The places of ValidFrom and ValidTo. */
  from: number;
  to: number;
  /** The other fields of the key: what the rows are about. */
  key: number[];
  isDay: boolean;
  gaps: boolean;
}

/** How a view gets its rows. */
export interface ViewCode {
  sources: { cls: number; where?: Term }[];
  /** With a total, the fields without one make the groups. */
  fields: { source: number; at: number; fn?: Aggregate }[];
}

// ---- fields of the system

/** Every record starts with these, so they have the same place in all tables. */
export const RECID = 0;
export const TABLEID = 1;
export const DATAAREAID = 2;
export const RECVERSION = 3;
export const CREATEDDATETIME = 4;
export const CREATEDBY = 5;
export const MODIFIEDDATETIME = 6;
export const MODIFIEDBY = 7;

export const SYSTEM_FIELDS: { name: string; type: Type }[] = [
  { name: 'RecId', type: INT64 },
  { name: 'TableId', type: INT },
  { name: 'DataAreaId', type: { k: 'str', length: 4 } },
  { name: 'RecVersion', type: INT },
  { name: 'CreatedDateTime', type: UTCDATETIME },
  { name: 'CreatedBy', type: { k: 'str', length: 20 } },
  { name: 'ModifiedDateTime', type: UTCDATETIME },
  { name: 'ModifiedBy', type: { k: 'str', length: 20 } },
];

/** A field of the system that this table does not keep. */
export const isOff = ({ created, modified }: Pick<TableDesign, 'created' | 'modified'>, at: number): boolean =>
  (!created && (at === CREATEDDATETIME || at === CREATEDBY)) || (!modified && (at === MODIFIEDDATETIME || at === MODIFIEDBY));

/** The number of a field, as fieldNum gives it. Only equality means something: a real environment has other numbers. */
export const FIRST_SYSTEM_FIELD = 60_000;
export const fieldId = (at: number): number => (at < SYSTEM_FIELDS.length ? FIRST_SYSTEM_FIELD + at : at - SYSTEM_FIELDS.length + 1);

/** The place of a field in the record, or -1. */
export function fieldAt(id: number, count: number): number {
  const at = id >= FIRST_SYSTEM_FIELD ? id - FIRST_SYSTEM_FIELD : id + SYSTEM_FIELDS.length - 1;
  return (id >= FIRST_SYSTEM_FIELD ? at < SYSTEM_FIELDS.length : id > 0 && at < count) ? at : -1;
}

/** A field looks like a public variable of a class to the checker. */
export function fieldDecl(name: string, start = 0, end = 0): FieldDecl {
  return {
    modifiers: ['public'], attributes: [], type: { name: '', start, end }, variable: { name, isArray: false, start, end }, start, end,
  };
}

// ---- table files

const END = '\n*/\n';
const markOf = (kind: string): string => `\n/*@${kind}\n`;

/** The code comes first, so that its lines have the same numbers in the file and in the editor. A form file has the same two parts. */
export function splitFile(text: string): { code: string; design: string; at: number; kind: string } {
  const [at, kind] = ['table', 'form'].map((k): [number, string] => [text.lastIndexOf(markOf(k)), k]).sort((a, b) => b[0] - a[0])[0];
  if (at < 0) return { code: text, design: '', at: text.length, kind: '' };
  const start = at + markOf(kind).length;
  return { code: text.slice(0, at + 1), design: text.slice(start).replace(/\n\*\/\s*$/, ''), at: start, kind };
}
export const splitTableFile = splitFile;

/** A text with a star and a slash in the design would end the comment. */
export const writeFile = (code: string, kind: string, design: string): string => `${code.replace(/\n*$/, '')}${markOf(kind)}${design.replaceAll('*/', '*\\/')}${END}`;

/** The file with other code and the same design. */
export function withCode(text: string, code: string): string {
  const { design, kind } = splitFile(text);
  return `${code.replace(/\n*$/, '')}${markOf(kind || 'table')}${design}${END}`;
}

/** One field or index per line. The messages about them and the comparison of versions need that. */
export function writeTableFile(code: string, d: TableDesign): string {
  const { fields, indexes, view, ...rest } = d;
  const more = { ...(rest.extends ? { extends: rest.extends } : {}), ...(rest.abstract ? { abstract: true } : {}), ...(rest.relation ? { relation: rest.relation } : {}), ...(rest.periods ? { periods: rest.periods } : {}) };
  const head = JSON.stringify({ label: rest.label, type: rest.type, company: rest.company, created: rest.created, modified: rest.modified, ...more }).slice(0, -1);
  const lines = (list: object[]): string => (list.length ? `${list.map((x) => JSON.stringify(x)).join(',\n')}\n` : '');
  if (view) {
    const own = fields.map(({ name, label, from = '', total }) => ({ name, label, from, ...(total ? { total } : {}) }));
    const sources = view.sources.map(({ table, name, on }) => ({ table, name, on }));
    const ranges = view.ranges.map(({ field, value }) => ({ field, value }));
    const settings = JSON.stringify({ label: rest.label }).slice(0, -1);
    return writeFile(code, 'table', `${settings},"fields":[\n${lines(own)}],"sources":[\n${lines(sources)}],"ranges":[\n${lines(ranges)}]}`);
  }
  const f = fields.map(({ name, type, label, mandatory }) => ({ name, type, label, mandatory }));
  const i = indexes.map(({ name, fields: list, unique }) => ({ name, fields: list, unique }));
  return writeFile(code, 'table', `${head},"fields":[\n${lines(f)}],"indexes":[\n${lines(i)}]}`);
}

export function readDesign(design: string): TableDesign | undefined {
  try {
    const data = JSON.parse(design) as Partial<TableDesign & ViewDesign>;
    if (Array.isArray(data.fields) && Array.isArray(data.sources) && Array.isArray(data.ranges)) {
      return {
        label: String(data.label ?? ''), type: 'Regular', company: false, created: false, modified: false, indexes: [],
        fields: data.fields.map((f) => ({ name: String(f.name || (f.from ?? '').split('.').at(-1)!.trim()), type: '', label: String(f.label ?? ''), mandatory: false, from: String(f.from ?? ''), total: TOTALS.find((t) => t === f.total) })),
        view: {
          sources: data.sources.map((s) => ({ table: String(s.table ?? ''), name: String(s.name ?? ''), on: String(s.on ?? '') })),
          ranges: data.ranges.map((r) => ({ field: String(r.field ?? ''), value: String(r.value ?? '') })),
        },
      };
    }
    if (!Array.isArray(data.fields) || !Array.isArray(data.indexes)) return undefined;
    return {
      label: String(data.label ?? ''),
      type: TABLE_KINDS.find((k) => k === data.type) ?? 'Regular',
      company: data.company !== false,
      created: data.created === true,
      modified: data.modified === true,
      ...(data.extends ? { extends: String(data.extends) } : {}),
      ...(data.abstract === true ? { abstract: true } : {}),
      ...(data.relation ? { relation: String(data.relation) } : {}),
      ...(data.periods ? { periods: { type: data.periods.type === 'UtcDateTime' ? 'UtcDateTime' : 'Date', index: String(data.periods.index ?? ''), gaps: data.periods.gaps !== false } } : {}),
      fields: data.fields.map((f) => ({ name: String(f.name ?? ''), type: String(f.type ?? ''), label: String(f.label ?? ''), mandatory: f.mandatory === true })),
      indexes: data.indexes.map((i) => ({ name: String(i.name ?? ''), fields: (Array.isArray(i.fields) ? i.fields : []).map(String), unique: i.unique === true })),
    };
  } catch {
    return undefined;
  }
}

/** Is this table file a view? Cheap enough to ask for each row of the file list. */
export const isViewFile = (text = ''): boolean => text.includes('\n],"sources":[\n');

/** Does this table extend another one? */
export const extendsOther = (text: string): boolean => readDesign(splitTableFile(text).design)?.extends !== undefined;

/** Reads the design of a table file and reports what is wrong with the names. The checker looks at the types. */
export function parseTable(file: SourceFile, bag: DiagnosticBag): TableInfo {
  const { design, at } = splitTableFile(file.text);
  const data = readDesign(design);
  const empty: TableDesign = { label: '', type: 'Regular', company: true, created: false, modified: false, fields: [], indexes: [] };
  if (!data) {
    bag.add('syntax', 'This table file is damaged. Its fields and indexes cannot be read.', Math.min(at, file.text.length - 1), file.text.length);
    return { ...empty, settingsAt: at, fieldAt: [], indexAt: [] };
  }
  const first = bag.lineOf(at);
  const start = (line: number): number => bag.starts[line] ?? 0;
  const fieldLines = data.fields.map((_, i) => start(first + i));
  const indexLines = data.indexes.map((_, i) => start(first + data.fields.length + 1 + i));
  const info: TableInfo = { ...data, fields: [], indexes: [], settingsAt: at, fieldAt: [], indexAt: [] };
  if (data.view) {
    info.sourceAt = data.view.sources.map((_, i) => start(first + data.fields.length + 1 + i));
    info.rangeAt = data.view.ranges.map((_, i) => start(first + data.fields.length + data.view!.sources.length + 2 + i));
  }
  const report = (message: string, from: number): void => bag.add('name', message, from, endOfLine(file.text, from));
  const taken = new Set(SYSTEM_FIELDS.map((f) => f.name.toLowerCase()));
  data.fields.forEach((f, i) => {
    const key = f.name.toLowerCase();
    if (!/^[A-Za-z_]\w*$/.test(f.name)) return report(f.name ? `${f.name} cannot be the name of a field. Use letters, digits and _.` : 'This field has no name.', fieldLines[i]);
    if (SYSTEM_FIELDS.some((s) => s.name.toLowerCase() === key)) return report(`${f.name} is a field of the system. Every ${data.view ? 'view' : 'table'} has it already.`, fieldLines[i]);
    if (taken.has(key)) return report(`There are two fields with the name ${f.name}.`, fieldLines[i]);
    taken.add(key);
    info.fields.push(f);
    info.fieldAt.push(fieldLines[i]);
  });
  const names = new Set<string>();
  data.indexes.forEach((x, i) => {
    if (!/^[A-Za-z_]\w*$/.test(x.name)) return report(x.name ? `${x.name} cannot be the name of an index. Use letters, digits and _.` : 'This index has no name.', indexLines[i]);
    if (names.has(x.name.toLowerCase())) return report(`There are two indexes with the name ${x.name}.`, indexLines[i]);
    if (!x.fields.length) return report(`The index ${x.name} has no fields.`, indexLines[i]);
    const wrong = x.fields.find((f) => !taken.has(f.toLowerCase()));
    if (wrong !== undefined) return report(`The index ${x.name} has the field ${wrong}, but the table does not${data.extends ? ' have it itself' : ''}.`, indexLines[i]);
    names.add(x.name.toLowerCase());
    info.indexes.push(x);
    info.indexAt.push(indexLines[i]);
  });
  return info;
}

export function endOfLine(text: string, from: number): number {
  const at = text.indexOf('\n', from);
  return at < 0 ? text.length : at;
}

/** The code of a table is a class with the name of the table. Without code, the table has only its fields. */
export function tableDecl(file: SourceFile, table: TableInfo, classes: ClassDecl[], bag: DiagnosticBag): ClassDecl {
  const [decl, second] = classes;
  if (second) bag.add('syntax', `A table file has only the class ${file.name}.`, second.nameStart, second.nameEnd);
  if (decl) {
    if (decl.name.toLowerCase() !== file.name.toLowerCase()) bag.add('name', `The code of this table must be the class ${file.name}.`, decl.nameStart, decl.nameEnd);
    const base = decl.base?.name.toLowerCase();
    const above = table.extends?.toLowerCase();
    if (base !== undefined && base !== 'common' && base !== above) bag.add('name', `${above ? `This table extends ${table.extends}` : 'This table extends no other one'}. The design of the table says that, under Extends.`, decl.base!.start, decl.base!.end);
    else if (base === undefined) bag.add('name', `Write public class ${file.name} extends ${table.extends ?? 'common'}.`, decl.nameStart, decl.nameEnd);
    if (decl.interfaces.length) bag.unsupported('a table that implements an interface', decl.interfaces[0].start, decl.interfaces[0].end);
    if (decl.fields.length) bag.unsupported('variables in the code of a table', decl.fields[0].start, decl.fields[0].end);
    return { ...decl, base: undefined, interfaces: [], fields: [] };
  }
  return {
    name: file.name, nameStart: 0, nameEnd: 1, isInterface: false, modifiers: ['public'], attributes: [], interfaces: [], fields: [], methods: [], start: 0, end: 1,
  };
}
