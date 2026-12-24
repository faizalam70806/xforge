// Runs the engine outside of the page. The page starts two of these: one checks the code
// while somebody types, the other one runs programs and can be thrown away.

import { suggest } from '../engine/complete.ts';
import { compile, start, type Execution } from '../engine/engine.ts';
import type { Host } from '../engine/runtime.ts';
import { MAX_LOG, MAX_LOG_TEXT, type LogItem, type Outcome, type Reply, type Request } from './protocol.ts';

const scope = globalThis as unknown as { postMessage(m: Reply): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

/** How long a slice may take before the worker looks for messages such as Stop. */
const SLICE_MS = 24;
const INSTRUCTIONS = 20_000;

let current: { id: number; stopped: boolean } | undefined;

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
      if (current?.id === data.id) current.stopped = true;
      return;
  }
};

function run({ id, files, file }: Extract<Request, { t: 'run' }>): void {
  if (current) current.stopped = true;
  const me = { id, stopped: false };
  current = me;

  let waiting: LogItem[] = [];
  let logged = 0;
  let dropped = 0;
  const host: Host = {
    log(level, text) {
      if (logged >= MAX_LOG) {
        dropped++;
        return;
      }
      logged++;
      const long = text.length > MAX_LOG_TEXT;
      waiting.push({ level, text: long ? `${text.slice(0, MAX_LOG_TEXT)}… (${text.length} characters)` : text });
    },
  };
  let droppedBefore = 0;
  const flush = (): void => {
    if (waiting.length || dropped !== droppedBefore) scope.postMessage({ t: 'log', id, items: waiting, dropped });
    waiting = [];
    droppedBefore = dropped;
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
  const from = performance.now();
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
    turn.port1.close();
    const ms = performance.now() - from;
    finish(execution.failure ? { kind: 'failed', ms, failure: execution.failure } : { kind: 'done', ms });
  };
  turn.port2.postMessage(0);
}
