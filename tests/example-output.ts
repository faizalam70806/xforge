// Runs an example and writes down what it says.

import assert from 'node:assert/strict';
import { checkScript, compile, startScript, withFiles } from '../src/engine/engine.ts';
import type { Answer } from '../src/engine/library/dialogs.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { SqlHost } from '../src/engine/sql/session.ts';
import type { Example } from '../src/examples.ts';
import type { FileKind, Item } from '../src/store/workspace.ts';
import { run } from './helpers.ts';

/** What the examples with a window get as an answer. */
export const ANSWERS: Record<string, Answer[]> = {
  AskForInput: [{ button: 'Ok', values: ['Jon', '3'] }, { button: 'Yes' }],
  LendingDesk: [
    { button: 'click', values: ['LendButton'] }, { button: 'Ok', values: ['Mia'] }, { button: 'row', values: ['1'] }, { button: 'edit', values: ['Title', 'B'] },
    { button: 'row', values: ['0'] }, { button: 'undo' }, { button: 'row', values: ['0'] }, { button: 'click', values: ['ReturnButton'] }, { button: 'close' },
  ],
};

/** Runs the first of the files and writes down what it says. */
export function outputOf(files: Pick<Item, 'name' | 'kind' | 'text'>[], answers: Answer[] = []): string {
  if (files[0].kind === 'sql') return outputOfScript(files[0].text!);
  const isForm = files[0].kind === 'form';
  const others = files.slice(isForm ? 0 : 1).filter((f) => f.kind !== 'text').map((f) => [f.kind === 'class' ? f.name : `${f.name}.${f.kind}`, f.text!]);
  const result = run(isForm ? '' : files[0].text!, Object.fromEntries(others), {}, [...answers], { data: withFiles(practiceData(), files.map((f) => ({ id: f.name, name: f.name, text: f.text!, kind: f.kind as FileKind }))) }, isForm ? `${files[0].name}.form` : undefined);
  assert.deepEqual(result.errors, [], files[0].name);
  assert.equal(result.failure, undefined, files[0].name);
  return result.log.map((text, i) => `${result.levels[i][0]} ${text}`).join('\n');
}

/** g is a grid: its columns, and then one line for each row. */
function outputOfScript(text: string): string {
  assert.deepEqual(checkScript(compile([]), { id: 's', name: 's', text, kind: 'sql' }, practiceData()), []);
  const lines: string[] = [];
  const show: SqlHost['show'] = (item) => {
    assert.notEqual(item.k, 'error', JSON.stringify(item));
    if (item.k === 'grid') lines.push(`g ${item.grid.columns.map((c) => c.name).join(' | ')}`, ...item.grid.rows.map((row) => `  ${row.map((v) => v ?? 'NULL').join(' | ')}`));
    else lines.push(`i ${item.text}`);
  };
  const { steps } = startScript(compile([]), text, practiceData(), { show, now: () => 0, random: () => 0, company: 'dat', user: 'Admin' });
  for (const _ of steps);
  return lines.join('\n');
}

export const exampleOutput = ({ files }: Example): string => outputOf(files.map((f) => ({ name: f.name, kind: f.kind ?? 'class', text: f.text })), ANSWERS[files[0].name]);
