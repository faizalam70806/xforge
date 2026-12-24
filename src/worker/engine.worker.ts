// Runs the engine outside of the page. The page starts two of these: one checks the code
// while somebody types, the other one runs programs and can be thrown away.

import { suggest } from '../engine/complete.ts';
import { checkScript, compile as compileFresh, start, startScript, suggestInScript, viewTable, type Compilation, type StoredData } from '../engine/engine.ts';
import { format } from '../engine/format.ts';
import { Scene } from '../engine/insight.ts';
import type { Answer, Question } from '../engine/library/dialogs.ts';
import { occurrences, rename, usesOfType } from '../engine/rename.ts';
import type { Host } from '../engine/runtime.ts';
import { lineStarts, positionAt, type SourceFile } from '../engine/source.ts';
import type { SqlItem } from '../engine/sql/session.ts';
import type { SqlStore } from '../engine/sql/tables.ts';
import { LogBuffer } from './log-buffer.ts';
import { MAX_ROWS, type LogItem, type Outcome, type Reply, type Request } from './protocol.ts';

const scope = globalThis as unknown as { postMessage(m: Reply): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

/** How long a slice may take before the worker looks for messages such as Stop. */
const SLICE_MS = 24;
const INSTRUCTIONS = 20_000;

type RunRequest = Extract<Request, { t: 'run' }>;

let current: { id: number; stopped: boolean; answer?: (given?: Answer) => void } | undefined;

/** The pointer, the suggestions and the check ask about the same files many times. */
let last: { files: SourceFile[]; compilation: Compilation } | undefined;

function compile(files: SourceFile[]): Compilation {
  const isSame = last?.files.length === files.length && last.files.every((f, i) => f.id === files[i].id && f.name === files[i].name && f.kind === files[i].kind && f.text === files[i].text);
  if (!isSame) last = { files, compilation: compileFresh(files) };
  return last!.compilation;
}

scope.onmessage = ({ data }) => {
  switch (data.t) {
    case 'check': {
      const compilation = compile(data.files);
      const scripts = data.files.filter((f) => f.kind === 'sql').flatMap((f) => checkScript(compilation, f, designs(data.sql)));
      return scope.postMessage({ t: 'checked', id: data.id, diagnostics: [...compilation.diagnostics, ...scripts] });
    }
    case 'suggest': {
      const file = data.files.find((f) => f.id === data.file);
      const text = file?.text ?? '';
      const compilation = compile(data.files);
      const items = file?.kind === 'sql' ? suggestInScript(compilation, text, data.offset, designs(data.sql)) : suggest(compilation, data.file, text, data.offset);
      return scope.postMessage({ t: 'suggestions', id: data.id, items });
    }
    case 'look': {
      const { files, file, offset, what } = data;
      const own = files.find((f) => f.id === file);
      if (!own || own.kind === 'sql') return scope.postMessage({ t: 'look', id: data.id });
      const compilation = compile(files);
      if (what === 'same') return scope.postMessage({ t: 'look', id: data.id, same: occurrences(compilation, files, file, offset) });
      return scope.postMessage({ t: 'look', id: data.id, [what]: new Scene(compilation, file, own.text)[what](offset) });
    }
    case 'rename': {
      const { files, file, offset, to } = data;
      const result = offset === undefined ? { ok: true as const, old: '', uses: usesOfType(files, file), isClass: true } : rename(files, file, offset, to);
      return scope.postMessage({ t: 'renamed', id: data.id, result });
    }
    case 'format':
      return scope.postMessage({ t: 'formatted', id: data.id, text: format(data.text) });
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

/** What a script needs to know of the database before it runs. */
const designs = (sql?: SqlStore): StoredData => ({ nextRecId: 1n, tables: {}, sql });

/** What a script says, as an entry of the Infolog. */
function entryOf(item: SqlItem, file: SourceFile, starts: number[]): LogItem {
  const at = 'at' in item && item.at !== undefined ? { file: file.id, ...positionAt(starts, item.at) } : undefined;
  switch (item.k) {
    case 'text':
      return { level: 'info', text: item.text };
    case 'warning':
      return { level: 'warning', text: item.text, at };
    case 'grid':
      return { level: 'info', text: item.grid.total === 1 ? '1 row' : `${item.grid.total.toLocaleString('en')} rows`, grid: item.grid, at };
    case 'error':
      return { level: 'error', text: item.isOurs ? item.text : `Msg ${item.number}: ${item.text}${item.procedure ? ` (${item.procedure}, line ${item.line})` : ''}`, at };
  }
}

/** A program or a script that runs in slices. */
interface Job {
  /** Works for a moment. */
  run(): 'running' | 'waiting' | 'ended';
  readonly question?: Question;
  answer?(answer: Answer): void;
  readonly changes: StoredData | undefined;
  outcome(ms: number): Outcome;
}

function program({ files, file, data }: RunRequest, log: LogBuffer): Job | Outcome {
  const host: Host = {
    log: (level, text, at, path) => log.add({ level, text, at, path }),
    cutLog: (count) => log.cut(count),
  };
  const started = start(compile(files), file, host, undefined, { data });
  if (!started.ok) return 'reason' in started ? { kind: 'nothing', reason: started.reason } : { kind: 'errors', diagnostics: started.diagnostics };
  const { execution } = started;
  return {
    run() {
      const status = execution.run(INSTRUCTIONS);
      return status === 'running' || status === 'waiting' ? status : 'ended';
    },
    get question() {
      return execution.question;
    },
    answer: (given) => execution.answer(given),
    get changes() {
      return execution.changes;
    },
    outcome(ms) {
      const { failure, files: used, isClean } = execution;
      return failure ? { kind: 'failed', ms, failure } : { kind: 'done', ms, files: used, isClean };
    },
  };
}

function script({ files, data }: RunRequest, file: SourceFile, log: LogBuffer): Job {
  const starts = lineStarts(file.text);
  let errors = 0;
  const run = startScript(compile(files), file.text, data, {
    show: (item) => {
      if (item.k === 'error') errors++;
      log.add(entryOf(item, file, starts));
    },
    now: Date.now, random: Math.random, company: 'dat', user: 'Admin',
  });
  return {
    run: () => (run.steps.next().done ? 'ended' : 'running'),
    get changes() {
      return run.changes;
    },
    outcome: (ms) => ({ kind: 'done', ms, files: [file.id], isClean: errors === 0, errors }),
  };
}

function run(request: RunRequest): void {
  if (current) current.stopped = true;
  const { id } = request;
  const me: NonNullable<typeof current> = { id, stopped: false };
  current = me;

  const log = new LogBuffer();
  const flush = (): void => {
    const update = log.take();
    if (update) scope.postMessage({ t: 'log', id, update });
  };
  const finish = (outcome: Outcome, changes?: StoredData): void => {
    flush();
    scope.postMessage({ t: 'finished', id, outcome, changes });
    if (current === me) current = undefined;
  };

  const file = request.files.find((f) => f.id === request.file);
  const job = file?.kind === 'sql' ? script(request, file, log) : program(request, log);
  if ('kind' in job) return finish(job);

  let from = performance.now();
  // A message to ourselves goes to the end of the queue, behind a Stop that waits there.
  const turn = new MessageChannel();
  turn.port1.onmessage = () => {
    if (me.stopped) {
      turn.port1.close();
      return finish({ kind: 'stopped', ms: performance.now() - from }, job.changes);
    }
    const until = performance.now() + SLICE_MS;
    let status = job.run();
    while (status === 'running' && performance.now() < until) status = job.run();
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
        if (given) job.answer!(given);
        turn.port2.postMessage(0);
      };
      return scope.postMessage({ t: 'ask', id, question: job.question! });
    }
    turn.port1.close();
    finish(job.outcome(performance.now() - from), job.changes);
  };
  turn.port2.postMessage(0);
}
