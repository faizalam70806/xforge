// The 20 complex programs. Each file has several classes and tables, and what each run must print. The rules in them are simple ones of our own,
// not the posting logic of Dynamics 365. The expected lines were worked out by hand, or by the way that the head of the file names, before the engine ran the program.
//
// # title                      then lines with # that show how the answers were found
// @table Name: Field type, Field type | Field Field     a table with a unique index over the fields behind the |
// @enum Name: One, Two
// @file Name                   the code of a class, or with Name.table the methods of a table
// @form Name                   the design of a form in one line of JSON, and then its code
// @run Name                    starts this file, and each line with => is a message
// @answers {"button":"OK"}     what somebody does in a dialog or a form, one line for each answer

import { readdirSync, readFileSync } from 'node:fs';
import type { StoredData } from '../../src/engine/data/store.ts';
import { writeEnumFile } from '../../src/engine/enums.ts';
import { writeFormFile, type FormDesign } from '../../src/engine/forms.ts';
import type { Answer } from '../../src/engine/library/dialogs.ts';
import { writeTableFile, type TableDesign } from '../../src/engine/tables.ts';
import { run, type Run } from '../helpers.ts';

export interface BigProgram {
  id: string;
  title: string;
  files: Record<string, string>;
  runs: { start: string; expected: string[]; answers: Answer[] }[];
  /** Lines of X++. */
  lines: number;
}

function tableDesign(fields: string, unique: string | undefined): TableDesign {
  return {
    label: '', type: 'Regular', company: true, created: false, modified: false, indexes: unique ? [{ name: 'Idx', fields: unique.split(' '), unique: true }] : [],
    fields: fields.split(', ').map((f) => ({ name: f.slice(0, f.indexOf(' ')), type: f.slice(f.indexOf(' ') + 1), label: '', mandatory: false })),
  };
}

export function readProgram(id: string, text: string): BigProgram {
  const files: Record<string, string> = {};
  const designs = new Map<string, TableDesign>();
  const runs: BigProgram['runs'] = [];
  let lines = 0;
  const parts = text.split(/^@/m);
  for (const part of parts.slice(1)) {
    const end = part.indexOf('\n');
    const [, kind, rest] = /^(\w+) (.*)$/.exec(part.slice(0, end))!;
    const body = part.slice(end + 1);
    if (kind === 'table') {
      const [, name, fields, unique] = /^(\w+): ([^|]+?)(?: \| (.+))?$/.exec(rest)!;
      designs.set(name, tableDesign(fields, unique));
      files[`${name}.table`] = writeTableFile('', designs.get(name)!);
    } else if (kind === 'enum') {
      const [, name, elements] = /^(\w+): (.+)$/.exec(rest)!;
      files[`${name}.enum`] = writeEnumFile({ extensible: false, elements: elements.split(', ').map((e, value) => ({ name: e, label: '', value })) });
    } else if (kind === 'file') {
      lines += body.trim().split('\n').length;
      const table = /^(\w+)\.table$/.exec(rest)?.[1];
      files[rest] = table ? writeTableFile(body, designs.get(table)!) : body;
    } else if (kind === 'form') {
      const first = body.indexOf('\n');
      const xpp = body.slice(first + 1);
      lines += xpp.trim().split('\n').length;
      files[`${rest}.form`] = writeFormFile(xpp, JSON.parse(body.slice(0, first)) as FormDesign);
    } else if (kind === 'run') runs.push({ start: rest, expected: body.split('\n').filter((l) => l.startsWith('=>')).map((l) => l.slice(3)), answers: [] });
    else if (kind === 'answers') {
      const last = runs.at(-1)!;
      last.answers = [rest, ...body.split('\n').filter((l) => l.startsWith('{'))].map((l) => JSON.parse(l) as Answer);
      last.expected.push(...body.split('\n').filter((l) => l.startsWith('=>')).map((l) => l.slice(3)));
    } else throw new Error(`${id}: @${kind}`);
  }
  if (!runs.length || runs.some((r) => !r.expected.length)) throw new Error(`${id} has no answers`);
  return { id, title: /^# (.+)$/m.exec(text)![1], files, runs, lines };
}

export function bigPrograms(): BigProgram[] {
  const names = readdirSync(new URL('.', import.meta.url)).filter((n) => n.endsWith('.txt')).sort();
  return names.map((n) => readProgram(n.slice(0, -4), readFileSync(new URL(n, import.meta.url), 'utf8')));
}

export function runProgram({ files }: BigProgram, { start, answers }: BigProgram['runs'][number], data: StoredData): Run {
  const { [start]: first, ...others } = files;
  return run(first, others, {}, structuredClone(answers), { data });
}
