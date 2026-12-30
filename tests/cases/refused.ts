// Code that must be refused, and limits that must hold. They are in refused.txt, each with its page on Microsoft Learn or its conformance case.

import { compile } from '../../src/engine/engine.ts';
import { practiceData } from '../../src/engine/practice/rows.ts';
import type { SourceFile } from '../../src/engine/source.ts';
import { readFileSync } from 'node:fs';
import { run } from '../helpers.ts';
import { LEARN, sameLines, type Case, type Kind, type Verdict } from './case.ts';
import { tablesOf, withoutTables } from './known.ts';

const MARK = / *\/\/! ?(.*)$/;

function complaints(text: string, tables: Record<string, string>): { line: number; message: string; isOpen: boolean }[] {
  const files: SourceFile[] = [{ id: 'first', name: 'first', text }, ...Object.entries(tables).map(([id, t]): SourceFile => ({ id, name: id.replace('.table', ''), text: t, kind: 'table' }))];
  return compile(files).diagnostics.map((d) => ({ line: d.line, message: d.message, isOpen: d.code === 'unsupported' }));
}

/** The compiler has to complain about the marked line, and about nothing when the line is right. */
function refused(code: string): Verdict {
  const tables = tablesOf(code);
  const lines = withoutTables(code).split('\n');
  const at = lines.findIndex((l) => MARK.test(l));
  const show = (list: ReturnType<typeof complaints>): string => list.map((d) => `line ${d.line}: ${d.message}`).join('\n') || 'compiles';
  const right = complaints(lines.map((l, i) => (i === at ? MARK.exec(l)![1] : l)).join('\n'), tables);
  if (right.length) return right[0].isOpen ? { is: 'left', why: right[0].message } : { is: 'wrong', here: `the right version: ${show(right)}`, there: 'compiles' };
  const wrong = complaints(lines.map((l) => l.replace(MARK, '')).join('\n'), tables);
  if (wrong[0]?.isOpen) return { is: 'left', why: wrong[0].message };
  return wrong[0]?.line === at + 1 ? { is: 'right' } : { is: 'wrong', here: show(wrong), there: `a mistake in line ${at + 1}: ${lines[at]}` };
}

function limited(code: string, expected: string[]): Verdict {
  const { log, errors, failure } = run(withoutTables(code), tablesOf(code), {}, [], { data: practiceData() });
  if (errors.length) return /upported yet/.test(errors[0]) ? { is: 'left', why: errors[0].replace(/^\d+:\d+ /, '') } : { is: 'wrong', here: `does not compile: ${errors.join(' | ')}`, there: expected.join('\n') };
  if (failure && /^Not supported yet/.test(failure.message)) return { is: 'left', why: failure.message };
  // The error of the program itself is also a message.
  const seen = failure ? [...log.slice(0, expected.length - 1), 'stops'] : log;
  return sameLines(seen, expected);
}

const kind: Kind = {
  title: 'code that must be refused, and limits that must hold',
  goal: 457,
  cases: () => {
    const text = readFileSync(new URL('./refused.txt', import.meta.url), 'utf8');
    return text.split(/^### /m).slice(1).map((part): Case => {
      const [head, ...rest] = part.split('\n');
      const [id, page] = head.split(' | ');
      const lines = rest.filter((l) => l && !l.startsWith('# --'));
      const code = lines.filter((l) => !l.startsWith('=>')).join('\n');
      const expected = lines.filter((l) => l.startsWith('=>')).map((l) => l.slice(3));
      if (!page || MARK.test(code.split('\n').find((l) => MARK.test(l)) ?? '') === expected.length > 0) throw new Error(`${id} needs a page, and a marked line or messages`);
      return { id, source: /^xpp-/.test(page) ? LEARN + page : page, code, check: () => (expected.length ? limited(code, expected) : refused(code)) };
    });
  },
};
export default kind;
