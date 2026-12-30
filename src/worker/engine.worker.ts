// Runs the engine outside of the page. The page starts two of these: one checks the code
// while somebody types, the other one runs programs and can be thrown away.

import { suggest } from '../engine/complete.ts';
import { checkScript, compile as compileFresh, linesToStop, neededFiles, start, startScript, suggestInScript, viewTable, withFiles, type Breakpoint, type Compilation, type Go, type Shown, type Stop, type StoredData } from '../engine/engine.ts';
import { format } from '../engine/format.ts';
import { Scene } from '../engine/insight.ts';
import type { Answer, Question } from '../engine/library/dialogs.ts';
import { judge } from '../engine/judge.ts';
import { businessTables } from '../engine/practice/business.ts';
import { practiceData } from '../engine/practice/rows.ts';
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
/** How often a program that runs for long says so. */
const ALIVE_MS = 1000;

type RunRequest = Extract<Request, { t: 'run' }>;

let current: { id: number; stopped: boolean; answer?: (given?: Answer) => void; go?: (go?: Go) => void; debug?: Debugger } | undefined;
/** The variables of the last program are there until the next one starts. */
let inside: ((ref: number) => Shown[]) | undefined;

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
    case 'needs':
      return scope.postMessage({ t: 'needs', id: data.id, needs: neededFiles(compile(data.files), data.file) });
    case 'format':
      return scope.postMessage({ t: 'formatted', id: data.id, text: format(data.text) });
    case 'view':
      return scope.postMessage({ t: 'view', id: data.id, view: viewTable(compile(naming(data.files, data.table)), data.table, data.data, MAX_ROWS) });
    case 'lines':
      return scope.postMessage({ t: 'lines', id: data.id, lines: linesToStop(compile(data.files), data.file) });
    case 'run':
      return run(data);
    case 'judge':
      return scope.postMessage({ t: 'judged', id: data.id, verdict: judge(data.files, data.checks, practiceData, () => performance.now(), data.memory) });
    case 'go':
      if (current?.id === data.id) current.go?.(data.go);
      return;
    case 'breaks':
      if (current?.id === data.id) current.debug?.setBreaks(data.breaks);
      return;
    case 'inside':
      return scope.postMessage({ t: 'inside', id: data.id, ref: data.ref, list: inside?.(data.ref) ?? [] });
    case 'stop':
      if (current?.id !== data.id) return;
      scope.postMessage({ t: 'stopping', id: data.id });
      current.stopped = true;
      current.answer?.();
      current.go?.();
      return;
    case 'answer':
      if (current?.id === data.id) current.answer?.(data.answer);
      return;
  }
};

/** The Data panel also shows a business table that no file of the project names. */
const naming = (files: SourceFile[], table: string): SourceFile[] => (businessTables(files.concat(asked(table))).length > businessTables(files).length ? files.concat(asked(table)) : files);
const asked = (table: string): SourceFile => ({ id: 'asked', name: 'asked', kind: 'sql', text: `[${table}]` });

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

interface Debugger {
  readonly stop: Stop | undefined;
  goOn(go: Go): void;
  setBreaks(points: Breakpoint[]): void;
  inside(ref: number): Shown[];
}

/** A program or a script that runs in slices. */
interface Job {
  /** Works for a moment, up to a time of performance.now(). */
  run(until: number): 'running' | 'waiting' | 'paused' | 'ended';
  /** So many milliseconds it sleeps. */
  readonly rest?: number;
  readonly question?: Question;
  answer?(answer: Answer): void;
  readonly debug?: Debugger;
  readonly changes: StoredData | undefined;
  /** Nobody runs it any further. */
  end?(): void;
  outcome(ms: number): Outcome;
}

function program({ files, file, data, debug, memory }: RunRequest, log: LogBuffer): Job | Outcome {
  const host: Host = {
    log: (level, text, at, path) => log.add({ level, text, at, path }),
    cutLog: (count) => log.cut(count),
  };
  const started = start(compile(files), file, host, undefined, { data: withFiles(data, files), debug, memory });
  if (!started.ok) return 'reason' in started ? { kind: 'nothing', reason: started.reason, fixes: started.fixes } : { kind: 'errors', diagnostics: started.diagnostics };
  const { execution, note } = started;
  return {
    run(until) {
      const status = execution.run(INSTRUCTIONS, until);
      return status === 'running' || status === 'waiting' || status === 'paused' ? status : 'ended';
    },
    get rest() {
      return execution.rest;
    },
    get question() {
      return execution.question;
    },
    answer: (given) => execution.answer(given),
    end: () => execution.end(),
    debug: execution,
    get changes() {
      return execution.changes;
    },
    outcome(ms) {
      const { failure, files: used, isClean } = execution;
      return failure ? { kind: 'failed', ms, failure, left: execution.stop, note } : { kind: 'done', ms, files: used, isClean, note };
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
  inside = undefined;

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
  me.debug = job.debug;
  inside = job.debug && ((ref) => job.debug!.inside(ref));

  let from = performance.now();
  let said = from;
  // A message to ourselves goes to the end of the queue, behind a Stop that waits there.
  const turn = new MessageChannel();
  turn.port1.onmessage = () => {
    if (me.stopped) {
      turn.port1.close();
      job.end?.();
      return finish({ kind: 'stopped', ms: performance.now() - from }, job.changes);
    }
    const until = performance.now() + SLICE_MS;
    let status = job.run(until);
    while (status === 'running' && !job.rest && performance.now() < until) status = job.run(until);
    if (status === 'running') {
      flush();
      if (performance.now() - said > ALIVE_MS) {
        said = performance.now();
        scope.postMessage({ t: 'alive', id });
      }
      // A program that sleeps takes no time of the computer. It still looks for a Stop.
      if (job.rest) setTimeout(() => turn.port2.postMessage(0), Math.min(job.rest, 50));
      else turn.port2.postMessage(0);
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
    if (status === 'paused') {
      flush();
      const since = performance.now();
      me.go = (go) => {
        me.go = undefined;
        from += performance.now() - since;
        if (go) job.debug!.goOn(go);
        turn.port2.postMessage(0);
      };
      return scope.postMessage({ t: 'paused', id, stop: job.debug!.stop! });
    }
    turn.port1.close();
    finish(job.outcome(performance.now() - from), job.changes);
  };
  turn.port2.postMessage(0);
}
