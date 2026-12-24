// Runs the engine outside of the page. The page starts two of these: one checks the code
// while somebody types, the other one runs programs and can be thrown away.

import { suggest } from '../engine/complete.ts';
import { compile, start, viewTable, type Execution, type StoredData } from '../engine/engine.ts';
import type { Answer } from '../engine/library/dialogs.ts';
import type { Host } from '../engine/runtime.ts';
import { LogBuffer } from './log-buffer.ts';
import { MAX_ROWS, type Outcome, type Reply, type Request } from './protocol.ts';

const scope = globalThis as unknown as { postMessage(m: Reply): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

/** How long a slice may take before the worker looks for messages such as Stop. */
const SLICE_MS = 24;
const INSTRUCTIONS = 20_000;

let current: { id: number; stopped: boolean; answer?: (given?: Answer) => void } | undefined;

scope.onmessage = ({ data }) => {
  switch (data.t) {
    case 'check':
      return scope.postMessage({ t: 'checked', id: data.id, diagnostics: compile(data.files).diagnostics });
    case 'suggest': {
      const text = data.files.find((f) => f.id === data.file)?.text ?? '';
      return scope.postMessage({ t: 'suggestions', id: data.id, items: suggest(compile(data.files), data.file, text, data.offset) });
    }
    case 'view':
      return scope.postMessage({ t: 'view', id: data.id, view: viewTable(compile(data.files), data.table, data.data, MAX_ROWS) });
    case 'run':
      return run(data);
    case 'stop':
      if (current?.id !== data.id) return;
      current.stopped = true;
      current.answer?.();
      return;
    case 'answer':
      if (current?.id === data.id) current.answer?.(data.answer);
      return;
  }
};

function run({ id, files, file, data }: Extract<Request, { t: 'run' }>): void {
  if (current) current.stopped = true;
  const me: NonNullable<typeof current> = { id, stopped: false };
  current = me;

  const log = new LogBuffer();
  const host: Host = {
    log: (level, text, at) => log.add(level, text, at),
    cutLog: (count) => log.cut(count),
  };
  const flush = (): void => {
    const update = log.take();
    if (update) scope.postMessage({ t: 'log', id, update });
  };
  const finish = (outcome: Outcome, changes?: StoredData): void => {
    flush();
    scope.postMessage({ t: 'finished', id, outcome, changes });
    if (current === me) current = undefined;
  };

  const started = start(compile(files), file, host, undefined, { data });
  if (!started.ok) {
    finish('reason' in started ? { kind: 'nothing', reason: started.reason } : { kind: 'errors', diagnostics: started.diagnostics });
    return;
  }

  const execution: Execution = started.execution;
  let from = performance.now();
  // A message to ourselves goes to the end of the queue, behind a Stop that waits there.
  const turn = new MessageChannel();
  turn.port1.onmessage = () => {
    if (me.stopped) {
      turn.port1.close();
      return finish({ kind: 'stopped', ms: performance.now() - from }, execution.changes);
    }
    const until = performance.now() + SLICE_MS;
    let status = execution.run(INSTRUCTIONS);
    while (status === 'running' && performance.now() < until) status = execution.run(INSTRUCTIONS);
    if (status === 'running') {
      flush();
      turn.port2.postMessage(0);
      return;
    }
    if (status === 'waiting') {
      flush();
      const since = performance.now();
      me.answer = (given) => {
        me.answer = undefined;
        // The time in which somebody thinks does not count.
        from += performance.now() - since;
        if (given) execution.answer(given);
        turn.port2.postMessage(0);
      };
      return scope.postMessage({ t: 'ask', id, question: execution.question! });
    }
    turn.port1.close();
    const ms = performance.now() - from;
    const { failure, files: used, isClean, changes } = execution;
    finish(failure ? { kind: 'failed', ms, failure } : { kind: 'done', ms, files: used, isClean }, changes);
  };
  turn.port2.postMessage(0);
}
