// Runs the engine outside of the page. The page starts two of these: one checks the code
// while somebody types, the other one runs programs and can be thrown away.

import { suggest } from '../engine/complete.ts';
import { compile, start, type Execution } from '../engine/engine.ts';
import type { Answer } from '../engine/library/dialogs.ts';
import type { Host } from '../engine/runtime.ts';
import { LogBuffer } from './log-buffer.ts';
import type { Outcome, Reply, Request } from './protocol.ts';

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

function run({ id, files, file }: Extract<Request, { t: 'run' }>): void {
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
  const finish = (outcome: Outcome): void => {
    flush();
    scope.postMessage({ t: 'finished', id, outcome });
    if (current === me) current = undefined;
  };

  const started = start(compile(files), file, host);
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
      return finish({ kind: 'stopped', ms: performance.now() - from });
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
    finish(execution.failure ? { kind: 'failed', ms, failure: execution.failure } : { kind: 'done', ms });
  };
  turn.port2.postMessage(0);
}
