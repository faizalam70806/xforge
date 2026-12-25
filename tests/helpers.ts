import type { StoredData } from '../src/engine/data/store.ts';
import { compile, start, type RunFailure, type StartOptions } from '../src/engine/engine.ts';
import type { Answer, DialogQuestion } from '../src/engine/library/dialogs.ts';
import type { FormView } from '../src/engine/library/forms.ts';
import type { Host, LogLevel } from '../src/engine/runtime.ts';
import type { SourceFile } from '../src/engine/source.ts';

export interface Run {
  log: string[];
  levels: LogLevel[];
  /** "file:line" of the messages that belong to a place in the code. */
  places: (string | undefined)[];
  /** "line:col message" of each compile error, or the reason why nothing could start. */
  errors: string[];
  failure?: RunFailure;
  /** What the program asked with Dialog or Box. */
  questions: DialogQuestion[];
  /** How each form looked when it waited. */
  views: FormView[];
  steps: number;
  /** The tables that the program changed. */
  changes?: StoredData;
}

/** Compiles the files, runs the first one and gives back everything it said. A name that ends in .enum is an enum file, one in .table a table file, one in .label a label file, one in .form a form. With "start" the program starts with another file. */
export function run(first: string, others: Record<string, string> = {}, host: Partial<Host> = {}, answers: Answer[] = [], options: StartOptions = {}, startWith = 'first'): Run {
  const files: SourceFile[] = [
    { id: 'first', name: 'first', text: first },
    ...Object.entries(others).map(([id, text]): SourceFile => {
      const [, name, kind] = /^(.*)\.(enum|table|label|form)$/.exec(id) ?? [];
      return kind ? { id, name, text, kind: kind as SourceFile['kind'] } : { id, name: id, text };
    }),
  ];
  const result: Run = { log: [], levels: [], places: [], errors: [], questions: [], views: [], steps: 0 };
  const started = start(compile(files), startWith, {
    log: (level, text, at) => {
      result.places.push(at && `${at.file}:${at.line}`);
      result.log.push(text);
      result.levels.push(level);
    },
    cutLog: (count) => {
      result.log.length = result.levels.length = result.places.length = count;
    },
    ...host,
  }, undefined, options);
  if (!started.ok) {
    result.errors = 'reason' in started ? [started.reason] : started.diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`);
    return result;
  }
  const { execution } = started;
  for (let slices = 0; ; slices++) {
    const status = execution.run(10_000);
    if (status === 'waiting') {
      const question = execution.question!;
      if (question.kind === 'form') result.views.push(question);
      else result.questions.push(question);
      const answer = answers.shift();
      if (!answer) throw new Error('The program asks something, but the test has no answer.');
      execution.answer(answer);
    } else if (status !== 'running') break;
    if (slices > 10_000) throw new Error('The program does not end');
  }
  result.failure = execution.failure;
  result.steps = execution.state.steps;
  result.changes = execution.changes;
  return result;
}
