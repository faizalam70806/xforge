import { compile, start, type RunFailure } from '../src/engine/engine.ts';
import type { LogLevel } from '../src/engine/runtime.ts';

export interface Run {
  log: string[];
  levels: LogLevel[];
  /** "line:col message" of each compile error, or the reason why nothing could start. */
  errors: string[];
  failure?: RunFailure;
  steps: number;
}

/** Compiles the files, runs the first one and gives back everything it said. */
export function run(first: string, others: Record<string, string> = {}): Run {
  const files = [
    { id: 'first', name: 'first', text: first },
    ...Object.entries(others).map(([name, text]) => ({ id: name, name, text })),
  ];
  const result: Run = { log: [], levels: [], errors: [], steps: 0 };
  const started = start(compile(files), 'first', {
    log: (level, text) => {
      result.log.push(text);
      result.levels.push(level);
    },
  });
  if (!started.ok) {
    result.errors = 'reason' in started ? [started.reason] : started.diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`);
    return result;
  }
  for (let slices = 0; started.execution.run(10_000) === 'running'; slices++) {
    if (slices > 10_000) throw new Error('The program does not end');
  }
  result.failure = started.execution.failure;
  result.steps = started.execution.state.steps;
  return result;
}
