// Label files: the texts of a program in one place, as @File:Key in the code.
// The file is the one of F&O: Key=Text, and below it a line with ; for a comment.

import type { DiagnosticBag, SourceFile } from './source.ts';

export interface LabelRow {
  key: string;
  text: string;
  /** For the people who translate it. */
  comment: string;
}

export interface LabelFile {
  name: string;
  file: string;
  /** The rows, by key in lower case. */
  rows: Map<string, LabelRow & { start: number; end: number }>;
}

/**
 * A text that is nothing but a label id. Conformance pH53 to pH60: the program gets the text of the label, in every
 * kind of quotes, and an id that nobody knows stays as it is.
 */
export const LABEL_ID = /^@([A-Za-z]+\d+|[A-Za-z_]\w*:\w+)$/;

export function readLabels(text: string): LabelRow[] {
  const rows: LabelRow[] = [];
  let first = '';
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const comment = /^\s*;\s?(.*)$/.exec(line)?.[1];
    const last = rows.at(-1);
    if (comment !== undefined) {
      if (last) last.comment += (last.comment && ' ') + comment;
      else first += (first && ' ') + comment;
    } else if (line.trim()) {
      const at = line.indexOf('=');
      rows.push(at < 0 ? { key: line.trim(), text: '', comment: '' } : { key: line.slice(0, at).trim(), text: line.slice(at + 1).trim(), comment: '' });
      if (rows.length === 1) rows[0].comment = first;
    }
  }
  return rows;
}

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ').trim();

export const writeLabels = (rows: LabelRow[]): string => rows.map(({ key, text, comment }) => `${oneLine(key)}=${oneLine(text)}\n${comment.trim() ? ` ;${oneLine(comment)}\n` : ''}`).join('');

/** Reads a label file and reports what is wrong with its lines. */
export function parseLabels(file: SourceFile, bag: DiagnosticBag): LabelFile {
  const found: LabelFile = { name: file.name, file: file.id, rows: new Map() };
  const rows = readLabels(file.text);
  let start = 0;
  for (const line of file.text.split('\n')) {
    const row = /^\s*(;|$)/.test(line) ? undefined : rows.shift();
    const end = start + line.length;
    if (row) {
      const key = row.key.toLowerCase();
      if (!/^\w+$/.test(row.key)) bag.add('name', row.key ? `${row.key} cannot be the id of a label. Use letters, digits and _.` : 'This label has no id.', start, end);
      else if (found.rows.has(key)) bag.add('name', `The label ${row.key} is there twice.`, start, end);
      else found.rows.set(key, { ...row, start, end: start + row.key.length });
    }
    start = end + 1;
  }
  return found;
}

/** The label with an id such as @Shop:Toy, when its file belongs to the project. */
export function findLabel(files: Map<string, LabelFile>, id: string): { file: LabelFile; row?: LabelRow & { start: number; end: number } } | undefined {
  const [, name, key] = /^@(\w+):(\w+)$/.exec(id) ?? [];
  const file = name === undefined ? undefined : files.get(name.toLowerCase());
  return file && { file, row: file.rows.get(key.toLowerCase()) };
}
