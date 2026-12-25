// A project as files: what is in the .zip that somebody downloads, and what an uploaded one brings back.

import type { StoredData, StoredTable } from '../engine/data/store.ts';
import { TEXT_ENDINGS } from '../engine/data/disk.ts';
import type { Value } from '../engine/runtime.ts';
import { readStore } from '../engine/sql/stored.ts';
import { NameProblem, type FileKind, type Item, type Workspace } from './workspace.ts';
import { ZipProblem, type Entry } from './zip.ts';

const ENDINGS: [string, FileKind][] = [['.enum.json', 'enum'], ['.table.xpp', 'table'], ['.form.xpp', 'form'], ['.xpp', 'class'], ['.en-us.label.txt', 'label'], ['.sql', 'sql']];
/** The rows of the tables, next to the folders of the project. */
export const ROWS = 'table-rows.json';

/** The name of a file outside of the page. A text file has its ending in the page too. */
export const fileName = ({ name, kind }: Pick<Item, 'name' | 'kind'>): string => name + (ENDINGS.find(([, k]) => k === kind)?.[0] ?? '');

/** What a file is in a project, or nothing when the page has no use for it. */
export function fileIn(path: string): { kind: FileKind; name: string } | undefined {
  const file = path.split('/').at(-1)!;
  const lower = file.toLowerCase();
  const [ending, kind] = ENDINGS.find(([end]) => lower.endsWith(end)) ?? [];
  if (kind) return { kind, name: file.slice(0, -ending!.length) };
  return lower !== ROWS && TEXT_ENDINGS.some((end) => lower.endsWith(end)) ? { kind: 'text', name: file } : undefined;
}

export function projectEntries(workspace: Workspace, project: string, rows?: StoredData): Entry[] {
  const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
  const top = workspace.get(project)!.name;
  const entries = workspace.files(project).map((item): Entry => ({
    path: [...workspace.path(item.id).slice(0, -1), fileName(item)].join('/'),
    bytes: encode(item.text ?? ''),
  }));
  if (rows) entries.push({ path: `${top}/${ROWS}`, bytes: encode(writeRows(rows)) });
  return entries;
}

export interface Uploaded {
  project: Item;
  rows?: StoredData;
  /** Files that the playground does not know, or whose name it cannot use. */
  skipped: string[];
}

/** Makes a new project from the files of a .zip. */
export function addProject(workspace: Workspace, entries: Entry[], zipName: string, what = 'This .zip file'): Uploaded {
  const files = entries.filter(({ path }) => !path.split('/').some((part) => part === '__MACOSX' || part.startsWith('.')));
  const tops = new Set(files.map(({ path }) => (path.includes('/') ? path.split('/')[0] : '')));
  // Most .zip files hold one folder with everything in it. That folder is the project.
  const isOneFolder = tops.size === 1 && !tops.has('');
  const name = (isOneFolder ? [...tops][0] : zipName.replace(/\.zip$/i, '').trim()).slice(0, 80);
  const found = files.flatMap(({ path, bytes }) => {
    const parts = path.split('/').slice(isOneFolder ? 1 : 0);
    const file = fileIn(path);
    return file ? [{ path, parts, bytes, file }] : [];
  });
  if (!found.length) throw new ZipProblem(`${what} has no X++ files. The playground reads .xpp, .table.xpp, .enum.json, .en-us.label.txt and .sql files.`);

  const project = newProject(workspace, name);
  const skipped = files.filter(({ path }) => !found.some((f) => f.path === path) && !path.endsWith(ROWS)).map(({ path }) => path);
  const folders = new Map<string, string>([['', project.id]]);
  for (const { path, parts, bytes, file: { kind, name } } of found) {
    try {
      let parent = project.id;
      for (let i = 1; i < parts.length; i++) {
        const key = parts.slice(0, i).join('/').toLowerCase();
        let folder = folders.get(key);
        if (!folder) folders.set(key, (folder = workspace.create('folder', parts[i - 1], parent).id));
        parent = folder;
      }
      const text = new TextDecoder().decode(bytes).replace(/\r\n?/g, '\n');
      workspace.create(kind, name, parent, text);
    } catch (e) {
      if (!(e instanceof NameProblem)) throw e;
      skipped.push(path);
    }
  }
  const rows = files.find(({ path }) => path === (isOneFolder ? `${name}/${ROWS}` : ROWS) || (isOneFolder && path.endsWith(`/${ROWS}`)));
  return { project, skipped, rows: rows && readRows(new TextDecoder().decode(rows.bytes)) };
}

function newProject(workspace: Workspace, name: string): Item {
  const create = (wanted: string): Item => workspace.create('project', workspace.freeName('project', wanted, null), null);
  try {
    return create(name);
  } catch (e) {
    if (!(e instanceof NameProblem)) throw e;
    return create('Uploaded project');
  }
}

// ---- rows as JSON

/** JSON has no whole numbers of any length, so each one becomes { "$": "123" }. */
export function writeRows(data: StoredData): string {
  return JSON.stringify(data, (_, value: unknown) => (typeof value === 'bigint' ? { $: String(value) } : value));
}

/** Gives back nothing when the text is not what writeRows wrote. A row with a wrong value would stop the engine later. */
export function readRows(text: string): StoredData | undefined {
  try {
    const data = JSON.parse(text, (_, value: unknown) => {
      const written = value !== null && typeof value === 'object' && '$' in value ? value.$ : undefined;
      return typeof written === 'string' && /^-?\d{1,40}$/.test(written) ? BigInt(written) : value;
    }) as StoredData;
    if (typeof data.nextRecId !== 'bigint' || typeof data.tables !== 'object') return undefined;
    const ids = new Set<bigint>();
    for (const table of Object.values(data.tables)) if (!isTable(table, ids, data.nextRecId)) return undefined;
    return { nextRecId: data.nextRecId, tables: data.tables, ...(data.sql ? { sql: readStore(data.sql) } : {}) };
  } catch {
    return undefined;
  }
}

function isTable({ fields, types, rows }: StoredTable, ids: Set<bigint>, next: bigint): boolean {
  if (![fields, types, rows].every(Array.isArray) || fields.length !== types.length || ![...fields, ...types].every((x) => typeof x === 'string')) return false;
  const at = fields.indexOf('RecId');
  return at >= 0 && rows.every((row) => {
    if (!Array.isArray(row) || row.length !== fields.length || !row.every((value, i) => isValue(value, types[i].split(':')[0]))) return false;
    const id = row[at] as bigint;
    if (ids.has(id) || id <= 0n || id >= next) return false;
    ids.add(id);
    return true;
  });
}

function isValue(value: Value, type: string): boolean {
  switch (type) {
    case 'str':
    case 'guid':
      return typeof value === 'string';
    case 'int':
    case 'enum':
    case 'date':
    case 'utcdatetime':
      return Number.isSafeInteger(value);
    case 'int64':
      return typeof value === 'bigint';
    case 'boolean':
      return typeof value === 'boolean';
    case 'real':
      return isReal(value);
    case 'container':
      return isContainer(value);
    default:
      return false;
  }
}

const isReal = (value: Value): boolean =>
  value !== null && typeof value === 'object' && 'm' in value && typeof value.m === 'bigint' && Number.isInteger(value.s) && value.s >= 0 && value.s <= 28;

function isContainer(value: Value): boolean {
  if (value === null || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return false;
  return value.items.every((x) => {
    if (x === null) return false;
    if (typeof x !== 'object') return true;
    if ('t' in x) return ['date', 'utcdatetime', 'enum'].includes(x.t) ? Number.isSafeInteger(x.v) : x.t === 'guid' && typeof x.v === 'string';
    return isReal(x) || isContainer(x);
  });
}

