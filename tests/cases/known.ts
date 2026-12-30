// Programs with an answer that is known from mathematics, from a standard, or worked out by hand. They are in known.txt and business.txt,
// those whose answer comes from Python are in python.txt, and the 20 long ones with several classes, tables and unit tests are in tests/programs.

import { readFileSync } from 'node:fs';
import { writeTableFile } from '../../src/engine/tables.ts';
import { practiceData } from '../../src/engine/practice/rows.ts';
import { bigPrograms, runProgram, type BigProgram } from '../programs/read.ts';
import { compare, type Case, type Kind, type Verdict } from './case.ts';
import { pythonCases } from './python.ts';

/** "@table Name: Field type, Field type | Field Field" is a table with a unique index over the fields at the end. */
export function tablesOf(code: string): Record<string, string> {
  return Object.fromEntries([...code.matchAll(/^@table (\w+): ([^|\n]+?)(?: \| (.+))?$/gm)].map(([, name, fields, unique]) => [`${name}.table`, writeTableFile('', {
    label: '', type: 'Regular', company: true, created: false, modified: false, indexes: unique ? [{ name: 'Idx', fields: unique.split(' '), unique: true }] : [],
    fields: fields.split(', ').map((f) => ({ name: f.slice(0, f.indexOf(' ')), type: f.slice(f.indexOf(' ') + 1), label: '', mandatory: false })),
  })]));
}
export const withoutTables = (code: string): string => code.replace(/^@table .*\n/gm, '');

/** "### name | source", the program, and "=> " with each message. */
export function readCases(file: string): (Omit<Case, 'check'> & { expected: string[] })[] {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  return text.split(/^### /m).slice(1).map((part) => {
    const [head, ...lines] = part.split('\n');
    const [id, source] = head.split(' | ');
    const from = lines.findIndex((l) => l.startsWith('=> ') || l === '=>');
    if (from < 0 || !source) throw new Error(`${id} in ${file} has no answer or no source`);
    return { id: id.trim(), source, code: lines.slice(0, from).join('\n').trim(), expected: lines.slice(from).filter(Boolean).map((l) => l.slice(3)) };
  });
}
export const knownPrograms = (): ReturnType<typeof readCases> => ['./known.txt', './business.txt'].flatMap(readCases);

/** One case for a whole program, with all of its runs. */
function checkBig(program: BigProgram): Verdict {
  for (const one of program.runs) {
    const { errors, failure, log } = runProgram(program, one, practiceData());
    const here = [...errors, ...log, ...(failure ? [failure.message] : [])].join('\n');
    const there = one.expected.join('\n');
    if (here !== there) return { is: 'wrong', here, there };
  }
  return { is: 'right' };
}

const kind: Kind = {
  title: 'programs with an answer from mathematics, Python or by hand',
  goal: 400,
  cases: () => [
    ...knownPrograms().map(({ expected, ...c }) => ({ ...c, check: () => compare(withoutTables(c.code), expected, { others: tablesOf(c.code) }) })),
    ...pythonCases(),
    ...bigPrograms().map((p) => ({ id: p.id, source: `by hand, see the head of tests/programs/${p.id}.txt`, code: Object.values(p.files).join('\n'), check: () => checkBig(p) })),
  ],
};
export default kind;
