// Runs the snippets of conformance.txt: what the real X++ compiler did with 817 pieces of code.
// The file is from https://github.com/milnet92/MXTXppInterpreter, see LICENSE-MXTXppInterpreter.

import { readFileSync } from 'node:fs';
import { compile, start } from '../../src/engine/engine.ts';
import { formatValue } from '../../src/engine/runtime.ts';

export interface Case {
  name: string;
  /** Marked [D365]: the snippet needs types of a real environment. */
  d365: boolean;
  source: string;
  /** The value the real compiler gave, or nothing when it refused the snippet or crashed. */
  expected?: string;
  note?: string;
}

export interface Outcome {
  /** "open" means: the playground says that it does not support the snippet yet. */
  status: 'pass' | 'open' | 'wrong';
  detail: string;
}

export function loadCases(): Case[] {
  const text = readFileSync(new URL('./conformance.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const cases: Case[] = [];
  let current: (Case & { lines: string[]; after: string[] }) | undefined;
  const finish = (): void => {
    if (!current) return;
    const { lines, after, ...rest } = current;
    cases.push({ ...rest, source: lines.join('\n') });
  };
  for (const line of text.split('\n')) {
    const head = /^### (\S+)( \[D365\])?/.exec(line);
    if (head) {
      finish();
      current = { name: head[1], d365: Boolean(head[2]), source: '', lines: [], after: [] };
    } else if (!current) {
      continue;
    } else if (line.startsWith('=>')) {
      current.expected = line.slice(3);
    } else if (line.startsWith('!!')) {
      current.note = line.slice(3);
    } else if (current.expected === undefined && current.note === undefined) {
      current.lines.push(line);
    }
  }
  finish();
  return cases;
}

const LIMIT = 5_000_000;

export function runCase(c: Case): Outcome {
  // Some snippets use the methods and fields of the class they were compiled in.
  const helper = /\b(DEVXppProbe|staticValue)\b/.exec(c.source);
  if (helper) return { status: 'open', detail: `needs the test class DEVXppProbe` };

  const text = `class ConformanceCase { static str run() {\n${c.source}\n} }`;
  const compilation = compile([{ id: 'case', name: c.name, text }]);
  const errors = compilation.diagnostics;
  const open = errors.find((d) => d.code === 'unsupported' || d.code === 'unknown');
  if (open) return { status: 'open', detail: open.message };

  const refused = c.note?.startsWith('REJECTED') ?? false;
  if (errors.length) {
    const detail = `line ${errors[0].line - 1}: ${errors[0].message}`;
    return { status: refused ? 'pass' : 'wrong', detail };
  }
  if (refused) return { status: 'wrong', detail: 'compiles here, but the real compiler refuses it' };

  const started = start(compilation, 'case', { log: () => {} }, { cls: 'ConformanceCase', method: 'run' });
  if (!started.ok) return { status: 'wrong', detail: 'did not start' };
  const { execution } = started;
  if (execution.run(LIMIT) === 'running') return { status: 'wrong', detail: 'does not end' };
  if (execution.failure) {
    const { kind, message } = execution.failure;
    return { status: kind === 'unsupported' ? 'open' : 'wrong', detail: message };
  }
  if (c.expected === undefined) return { status: 'open', detail: `no value to compare: ${c.note}` };
  const got = formatValue(execution.result);
  return got === c.expected ? { status: 'pass', detail: got } : { status: 'wrong', detail: `expected ${c.expected} but got ${got}` };
}
