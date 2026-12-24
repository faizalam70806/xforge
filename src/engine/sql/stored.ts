// The tables of scripts between two runs: what a check needs of them, and what a file from outside may bring in.

import type { Dec } from '../decimal.ts';
import { parseExpr } from './parser.ts';
import type { Column, OwnIndex, OwnTableData, SqlStore } from './tables.ts';
import { isText, isTime, type SqlType, type V } from './values.ts';

/** The designs alone are enough to check a script. */
export function withoutRows(store: SqlStore): SqlStore {
  return { tables: Object.fromEntries(Object.entries(store.tables).map(([key, table]) => [key, { ...table, rows: [] }])), code: store.code };
}

// ---- a store from a file

const isList = Array.isArray;
const isWord = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !isList(v);

class Wrong extends Error {}
function need(ok: boolean): asserts ok {
  if (!ok) throw new Wrong();
}

/** Takes over only what the engine can work with. Expressions are read again from their text. Anything odd throws. */
export function readStore(value: unknown): SqlStore {
  need(isRecord(value) && isRecord(value.tables) && isRecord(value.code));
  const tables = Object.entries(value.tables).map(([key, t]): [string, OwnTableData] => [key, table(key, t)]);
  const sizes = new Map(tables);
  for (const [, t] of tables) for (const f of t.foreign) need(f.others.every((i) => i < (sizes.get(f.table.toLowerCase()) ?? t).columns.length));
  return {
    tables: Object.fromEntries(tables),
    code: Object.fromEntries(Object.entries(value.code).map(([key, c]) => {
      need(isRecord(c) && isWord(c.name) && c.name.toLowerCase() === key && typeof c.text === 'string');
      const { kind, name, text } = c;
      need(kind === 'view' || kind === 'procedure' || kind === 'function');
      return [key, { kind, name, text }];
    })),
  };
}

function table(key: string, t: unknown): OwnTableData {
  need(isRecord(t) && isWord(t.name) && t.name.toLowerCase() === key && isList(t.columns) && t.columns.length > 0 && isList(t.rows) && isList(t.unique) && isList(t.checks) && isList(t.foreign));
  const columns = t.columns.map(column);
  const places = (v: unknown): number[] => {
    need(isList(v) && v.length > 0 && v.every((i) => Number.isInteger(i) && i >= 0));
    return v as number[];
  };
  const own = (v: unknown): number[] => {
    need(places(v).every((i) => i < columns.length));
    return v as number[];
  };
  const index = (x: unknown): OwnIndex => {
    need(isRecord(x) && isWord(x.name));
    return { name: x.name, columns: own(x.columns), isConstraint: x.isConstraint === true };
  };
  const rows = t.rows.map((row: unknown): V[] => {
    need(isList(row) && row.length === columns.length && row.every((v, i) => isValue(v, columns[i].type)));
    return row as V[];
  });
  need(t.nextIdentity === undefined || typeof t.nextIdentity === 'bigint');
  return {
    name: t.name,
    columns,
    primary: t.primary === undefined ? undefined : index(t.primary),
    unique: t.unique.map(index),
    checks: t.checks.map((c: unknown) => {
      need(isRecord(c) && isWord(c.name) && typeof c.text === 'string');
      return { name: c.name, test: parseExpr(c.text), text: c.text };
    }),
    foreign: t.foreign.map((f: unknown) => {
      need(isRecord(f) && isWord(f.name) && isWord(f.table));
      const { onDelete } = f;
      need(onDelete === 'no action' || onDelete === 'cascade' || onDelete === 'set null');
      const [mine, others] = [own(f.columns), places(f.others)];
      need(mine.length === others.length);
      return { name: f.name, columns: mine, table: f.table, others, onDelete };
    }),
    others: isList(t.others) ? t.others.filter(isWord) : undefined,
    rows,
    nextIdentity: t.nextIdentity,
  };
}

function column(c: unknown): Column {
  need(isRecord(c) && isWord(c.name) && isRecord(c.type));
  const { name, identity, defaultText, computedText } = c;
  if (identity !== undefined) need(isRecord(identity) && typeof identity.seed === 'bigint' && typeof identity.step === 'bigint');
  need((defaultText === undefined || typeof defaultText === 'string') && (computedText === undefined || typeof computedText === 'string'));
  need((c.default === undefined) === (defaultText === undefined) && (c.computed === undefined) === (computedText === undefined));
  return {
    name, type: typeOf(c.type), nullable: c.nullable === true,
    identity: identity as Column['identity'],
    ...(defaultText === undefined ? {} : { default: parseExpr(defaultText), defaultText }),
    ...(computedText === undefined ? {} : { computed: parseExpr(computedText), computedText }),
  };
}

const PLAIN = ['bit', 'tinyint', 'smallint', 'int', 'bigint', 'money', 'real', 'float', 'uniqueidentifier', 'date', 'smalldatetime', 'datetime'];

function typeOf(t: Record<string, unknown>): SqlType {
  const size = (v: unknown, from: number, to: number): number => {
    need(typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to);
    return v;
  };
  const { k } = t;
  if (k === 'decimal') {
    const p = size(t.p, 1, 38);
    return { k, p, s: size(t.s, 0, p) };
  }
  if (k === 'time' || k === 'datetime2') return { k, p: size(t.p, 0, 7) };
  if (k === 'char' || k === 'varchar' || k === 'nchar' || k === 'nvarchar') return { k, n: size(t.n, 1, 2 ** 31 - 1) };
  need(typeof k === 'string' && PLAIN.includes(k));
  return { k } as SqlType;
}

function isValue(v: unknown, t: SqlType): boolean {
  if (v === null) return true;
  if (t.k === 'decimal' || t.k === 'money') return isRecord(v) && typeof v.m === 'bigint' && (v as unknown as Dec).s === (t.k === 'decimal' ? t.s : 4);
  if (t.k === 'bigint' || isTime(t)) return typeof v === 'bigint';
  if (isText(t) || t.k === 'uniqueidentifier') return typeof v === 'string';
  return typeof v === 'number' && Number.isFinite(v) && (t.k === 'float' || t.k === 'real' || Number.isInteger(v));
}
