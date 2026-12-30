// The rows of a table as text, for the Data panel.

import type { Program } from '../bytecode.ts';
import { decToText, type Dec } from '../decimal.ts';
import { enumInfo, finish, formatValue, isRec, toAny, type Context, type Value } from '../runtime.ts';
import { DATAAREAID, RECID, SYSTEM_FIELDS } from '../tables.ts';
import { newMemory } from '../memory.ts';
import { viewRows } from './query.ts';
import { isKind, loadData, type Row, type StoredData } from './store.ts';

export interface TableView {
  label: string;
  columns: { name: string; label: string; isNumber: boolean }[];
  /** SQL has NULL, which is null here. */
  rows: (string | null)[][];
  /** Rows of the table. The list above can be shorter. */
  total: number;
  isView?: boolean;
}

const NUMBERS = ['int', 'int64', 'real'];

export function showTable(program: Program, name: string, stored: StoredData, limit: number): TableView | undefined {
  const key = name.toLowerCase();
  const table = program.classes.find((c) => c.table?.name.toLowerCase() === key)?.table;
  if (!table) return undefined;
  const data = loadData(program, stored);
  // A search needs no more of a running program than its rows.
  const context = { program, state: { data, company: '', tts: 0, memory: newMemory() } } as unknown as Context;
  const rows = table.view ? finish(viewRows(table, context)) : [...(data.tables[table.root] ?? new Map<bigint, Row>()).values()].filter((row) => isKind(table, row));
  const columns = [
    ...table.fields.map((f, i) => ({ name: f.name, label: f.label, type: f.type, at: SYSTEM_FIELDS.length + i })),
    ...(table.company ? [{ name: 'DataAreaId', label: 'Company', type: 'str', at: DATAAREAID }] : []),
    { name: 'RecId', label: 'Record number', type: 'int64', at: RECID },
  ];
  return {
    label: table.label,
    columns: columns.map(({ name: column, label, type }) => ({ name: column, label, isNumber: NUMBERS.includes(type.split(':')[0]) })),
    rows: rows.slice(0, limit).map((row) => columns.map(({ at, type }) => cell(row[at], type, program))),
    total: rows.length,
    isView: Boolean(table.view),
  };
}

export function cell(value: Value, type: string, program: Program): string {
  if (type.startsWith('real')) return decToText(value as Dec);
  if (type.startsWith('enum')) {
    // The panel is not a program: it can show the name of a value whose label nobody knows.
    const element = enumInfo(program, type.slice(5)).elements.find((e) => e.value === value);
    return element?.label ?? String(value);
  }
  if (type.startsWith('container')) {
    const { items } = value as { items: Value[] };
    return `[${items.map((x) => (x !== null && typeof x === 'object' && ('items' in x || isRec(x) || 'f' in x) ? '…' : formatValue(x, program))).join(', ')}]`;
  }
  return formatValue(toAny(value, type), program);
}
