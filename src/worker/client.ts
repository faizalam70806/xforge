// The page's side of the workers.

import type { Answer, Question } from '../engine/library/dialogs.ts';
import type { Suggestion } from '../engine/complete.ts';
import type { Breakpoint, Go, Shown, Stop, StoredData, TableView } from '../engine/engine.ts';
import type { Checks, Verdict } from '../engine/judge.ts';
import type { CallHint, Hint, Place } from '../engine/insight.ts';
import type { Renamed } from '../engine/rename.ts';
import type { Diagnostic, SourceFile } from '../engine/source.ts';
import type { SqlStore } from '../engine/sql/tables.ts';
import type { LogUpdate } from './log-buffer.ts';
import type { DebugStart, Outcome, Reply, Request } from './protocol.ts';

function createWorker(): Worker {
  return new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'xpp-engine' });
}

/** Checks code and finds suggestions. */
export class Language {
  private readonly worker = createWorker();
  private readonly open = new Map<number, (reply: Reply) => void>();
  private id = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      this.open.get(data.id)?.(data);
      this.open.delete(data.id);
    };
  }

  private ask(request: Request): Promise<Reply> {
    return new Promise((resolve) => {
      this.open.set(request.id, resolve);
      this.worker.postMessage(request);
    });
  }

  async check(files: SourceFile[], sql?: SqlStore): Promise<Diagnostic[]> {
    const reply = await this.ask({ t: 'check', id: ++this.id, files, sql });
    return reply.t === 'checked' ? reply.diagnostics : [];
  }

  async view(files: SourceFile[], table: string, data: StoredData): Promise<TableView | undefined> {
    const reply = await this.ask({ t: 'view', id: ++this.id, files, table, data });
    return reply.t === 'view' ? reply.view : undefined;
  }

  async suggest(files: SourceFile[], file: string, offset: number, sql?: SqlStore): Promise<Suggestion[]> {
    const reply = await this.ask({ t: 'suggest', id: ++this.id, files, file, offset, sql });
    return reply.t === 'suggestions' ? reply.items : [];
  }

  async look(files: SourceFile[], file: string, offset: number, what: 'hint' | 'call' | 'same'): Promise<{ hint?: Hint; call?: CallHint; same?: Place[] }> {
    const reply = await this.ask({ t: 'look', id: ++this.id, files, file, offset, what });
    return reply.t === 'look' ? reply : {};
  }

  async needs(files: SourceFile[], file: string): Promise<string[]> {
    const reply = await this.ask({ t: 'needs', id: ++this.id, files, file });
    return reply.t === 'needs' ? reply.needs : [file];
  }

  async rename(files: SourceFile[], file: string, to: string, offset?: number): Promise<Renamed> {
    const reply = await this.ask({ t: 'rename', id: ++this.id, files, file, offset, to });
    return reply.t === 'renamed' ? reply.result : { ok: false, reason: '' };
  }

  /** The lines of a file at which a program can pause. Nothing while it has mistakes. */
  async lines(files: SourceFile[], file: string): Promise<number[] | undefined> {
    const reply = await this.ask({ t: 'lines', id: ++this.id, files, file });
    return reply.t === 'lines' ? reply.lines : undefined;
  }

  async format(text: string): Promise<string | undefined> {
    const reply = await this.ask({ t: 'format', id: ++this.id, text });
    return reply.t === 'formatted' ? reply.text : undefined;
  }
}

export interface RunListener {
  log(update: LogUpdate): void;
  /** The program waits until somebody answers. "stopped" ends when that is no longer needed. */
  ask(question: Question, stopped: AbortSignal): Promise<Answer | undefined>;
  /** The program stands at a line until somebody calls go. */
  paused(stop: Stop): void;
  finished(outcome: Outcome, changes?: StoredData): void;
}

/** How long a program may ignore Stop before its worker is thrown away. */
const PATIENCE_MS = 700;

export class Runner {
  private worker = createWorker();
  private id = 0;
  private listener: RunListener | undefined;
  private started = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: AbortController | undefined;
  private isPaused = false;
  private readonly looks = new Map<number, (list: Shown[]) => void>();

  get running(): boolean {
    return this.listener !== undefined;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  run(files: SourceFile[], file: string, data: StoredData, listener: RunListener, debug?: DebugStart): void {
    if (this.running) return;
    this.listener = listener;
    this.forget();
    this.started = performance.now();
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.t === 'judged') return this.judging?.(data.verdict);
      if (data.id !== this.id) return;
      if (data.t === 'log') this.listener?.log(data.update);
      else if (data.t === 'ask') void this.ask(data.question);
      else if (data.t === 'paused') {
        this.isPaused = true;
        this.forget();
        this.listener?.paused(data.stop);
      } else if (data.t === 'inside') {
        this.looks.get(data.ref)?.(data.list);
        this.looks.delete(data.ref);
      } else if (data.t === 'finished') this.end(data.outcome, data.changes);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.replace(`The playground itself has a mistake: ${e.message}`);
    };
    this.worker.postMessage({ t: 'run', id: ++this.id, files, file, data, debug } satisfies Request);
  }

  private judging: ((verdict?: Verdict) => void) | undefined;

  /** Checks the answer to an exercise after it has run. This ends by itself after a few seconds. */
  judge(files: SourceFile[], checks: Checks): Promise<Verdict | undefined> {
    this.judging?.();
    // A worker that has replaced another one has not run anything yet.
    if (!this.worker.onmessage) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      this.judging = (verdict) => (this.judging = undefined, resolve(verdict));
      this.worker.postMessage({ t: 'judge', id: this.id, files, checks } satisfies Request);
    });
  }

  /** Lets a paused program go on. */
  go(go: Go): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.worker.postMessage({ t: 'go', id: this.id, go } satisfies Request);
  }

  setBreaks(breaks: Breakpoint[]): void {
    if (this.running) this.worker.postMessage({ t: 'breaks', id: this.id, breaks } satisfies Request);
  }

  /** What is inside of a variable, while the program is paused or after an error has ended it. */
  inside(ref: number): Promise<Shown[]> {
    return new Promise((resolve) => {
      const earlier = this.looks.get(ref);
      this.looks.set(ref, (list) => (earlier?.(list), resolve(list)));
      if (!earlier) this.worker.postMessage({ t: 'inside', id: this.id, ref } satisfies Request);
    });
  }

  /** The numbers of the variables are valid only for one pause. */
  private forget(): void {
    for (const answer of this.looks.values()) answer([]);
    this.looks.clear();
  }

  private async ask(question: Question): Promise<void> {
    const { id } = this;
    this.waiting = new AbortController();
    const answer = await this.listener!.ask(question, this.waiting.signal);
    if (id !== this.id || !this.running) return;
    if (answer) this.worker.postMessage({ t: 'answer', id, answer } satisfies Request);
    else this.stop();
  }

  stop(): void {
    if (!this.running || this.timer !== undefined) return;
    this.worker.postMessage({ t: 'stop', id: this.id } satisfies Request);
    this.timer = setTimeout(() => this.replace(), PATIENCE_MS);
  }

  private replace(problem?: string): void {
    this.worker.terminate();
    this.worker = createWorker();
    this.judging?.();
    this.forget();
    this.end(problem ? { kind: 'nothing', reason: problem } : { kind: 'stopped', ms: performance.now() - this.started });
  }

  private end(outcome: Outcome, changes?: StoredData): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.isPaused = false;
    this.waiting?.abort();
    this.waiting = undefined;
    const { listener } = this;
    this.listener = undefined;
    listener?.finished(outcome, changes);
  }
}
