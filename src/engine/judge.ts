// Checks the answer to an exercise: runs it, calls its methods, and says in plain words what is still wrong.

import { compile, start, type Execution, type StoredData } from './engine.ts';
import { pastedIn } from './pasted.ts';
import { positionAt, type SourceFile } from './source.ts';

export interface Checks {
  /** What the program must say in the Infolog. */
  output?: string[];
  /** Calls and the value that each one must give, both as X++. */
  calls?: [call: string, expected: string][];
  /** Programs that look closer. They call problem("...") when something is wrong. */
  programs?: { title: string; code: string }[];
  /** What the code must contain, outside of comments and texts. */
  uses?: { word: RegExp; title: string }[];
}

export interface CheckResult {
  ok: boolean;
  /** What must be true. */
  title: string;
  /** What is true instead. */
  detail?: string;
}

export interface Verdict {
  passed: boolean;
  results: CheckResult[];
}

const CHECK = 'check';
/** Tells the messages of a check from those of the answer. */
const MARK = '§check§';
const LIMIT_MS = 3000;
const INSTRUCTIONS = 20_000;
/** No exercise says so much. */
const MOST_LINES = 10_000;

interface Ended {
  log: string[];
  /** Why the program did not get to its end. */
  problem?: string;
}

class Judge {
  private readonly files: SourceFile[];
  private readonly data: () => StoredData;
  private readonly until: number;
  private readonly now: () => number;
  private readonly memory?: number;

  constructor(files: SourceFile[], data: () => StoredData, now: () => number, memory?: number) {
    this.files = files;
    this.data = data;
    this.now = now;
    this.memory = memory;
    this.until = now() + LIMIT_MS;
  }

  /** Runs the answer itself, or a program that uses it. */
  private run(program?: string): Ended {
    const [answer] = this.files;
    const files = program === undefined ? this.files : [{ id: CHECK, name: CHECK, text: program }, ...this.files];
    const log: string[] = [];
    const compilation = compile(files);
    // Run on the page starts a function that nobody calls. An answer has to call it itself.
    const alone = program === undefined && pastedIn(compilation.symbols.units[0].ast)?.methods[0];
    if (alone) return { log, problem: `Nothing calls ${alone.name} yet. Write the call below it.` };
    const started = start(compilation, program === undefined ? answer.id : CHECK, {
      log: (_, text) => void (log.length < MOST_LINES && log.push(text)),
      cutLog: (count) => void (log.length = Math.min(log.length, count)),
    }, undefined, { data: this.data(), memory: this.memory });
    if (!started.ok) {
      if ('reason' in started) return { log, problem: started.reason };
      const own = started.diagnostics.find((d) => d.file === answer.id);
      return { log, problem: own ? `Repair line ${own.line} first: ${own.message}` : started.diagnostics[0].message };
    }
    return { log, problem: this.finish(started.execution) };
  }

  private finish(execution: Execution): string | undefined {
    for (;;) {
      const status = execution.run(INSTRUCTIONS, this.until);
      if (status === 'waiting') return 'The program asks a question, but this task needs none.';
      if (status === 'failed') {
        const { message, file, line } = execution.failure!;
        return `It ended with an error${file === CHECK ? '' : ` in line ${line}`}: ${message}`;
      }
      if (status !== 'running') return undefined;
      if (this.now() > this.until) return 'The program does not come to an end. Look at the condition of the loop.';
    }
  }

  output(expected: string[]): CheckResult {
    const title = expected.length === 1 ? 'The Infolog shows the right line' : `The Infolog shows the right ${expected.length} lines`;
    const { log, problem } = this.run();
    const lines = log.map((l) => l.trimEnd());
    const at = expected.findIndex((line, i) => line !== lines[i]);
    let detail: string | undefined;
    if (at >= 0) {
      const [wanted, given] = [expected[at], lines[at]];
      const place = expected.length === 1 ? 'It' : `Line ${at + 1}`;
      if (problem) detail = problem;
      else if (!lines.length) detail = 'The program does not say anything yet.';
      else if (given === undefined) detail = `Line ${at + 1} is missing: ${wanted}`;
      else detail = `${place} should be “${wanted}”, but it is “${given}”.${given.toLowerCase() === wanted.toLowerCase() ? ' Look at the upper and lower case letters.' : given.replace(/\s/g, '') === wanted.replace(/\s/g, '') ? ' Look at the blanks.' : ''}`;
    } else if (lines.length > expected.length) detail = `There is one line too many: ${lines[expected.length]}`;
    else detail = problem;
    return { ok: detail === undefined, title, detail };
  }

  call(call: string, expected: string): CheckResult {
    const title = `${call} gives ${expected}`;
    const isYesNo = /^(true|false)$/i.test(expected);
    const show = (value: string): string => (isYesNo ? `(${value} ? "true" : "false")` : `strFmt("%1", ${value})`);
    const { log, problem } = this.run(`var given = ${call};\ninfo("${MARK}" + ${show('given')});\ninfo("${MARK}" + ${show(expected)});`);
    if (problem) return { ok: false, title, detail: problem };
    const [given, wanted] = log.filter((l) => l.startsWith(MARK)).map((l) => l.slice(MARK.length));
    if (given === wanted) return { ok: true, title };
    return { ok: false, title, detail: `It gave ${expected.startsWith('"') ? `"${given}"` : given || 'nothing'}.` };
  }

  program(title: string, code: string): CheckResult {
    const { log, problem } = this.run(`void problem(str _text)\n{\n    error("${MARK}" + _text);\n}\n${code}`);
    const detail = log.find((l) => l.startsWith(MARK))?.slice(MARK.length) ?? problem;
    return { ok: detail === undefined, title, detail };
  }
}

/** The code without comments and without what stands in texts. */
const bare = (code: string): string => code.replace(/\/\/.*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => (/^["']/.test(m) ? '""' : ' '));

/** The first file is the answer, the others belong to the exercise. */
export function judge(files: SourceFile[], checks: Checks, data: () => StoredData, now: () => number, memory?: number): Verdict {
  const { symbols, diagnostics } = compile(files);
  const mistake = (line: number, message: string): Verdict => ({ passed: false, results: [{ ok: false, title: 'The code has no mistakes', detail: `Line ${line}: ${message}` }] });
  const [own] = diagnostics.filter((d) => d.file === files[0].id);
  if (own) return mistake(own.line, own.message);
  const [unit] = symbols.units;
  const outside = pastedIn(unit.ast)?.methods.find((m) => m.modifiers.length || m.attributes.length);
  if (outside) return mistake(positionAt(unit.bag.starts, outside.start).line, `${outside.name} is a method, but it stands outside of a class.`);
  const judging = new Judge(files, data, now, memory);
  const code = bare(files[0].text);
  const results = [
    ...(checks.output ? [judging.output(checks.output)] : []),
    ...(checks.calls ?? []).map(([call, expected]) => judging.call(call, expected)),
    ...(checks.programs ?? []).map((p) => judging.program(p.title, p.code)),
    ...(checks.uses ?? []).map(({ word, title }): CheckResult => ({ ok: word.test(code), title, detail: word.test(code) ? undefined : 'The code does not have it yet.' })),
  ];
  return { passed: results.every((r) => r.ok), results };
}
