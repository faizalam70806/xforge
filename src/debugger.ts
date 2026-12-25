// The page's side of the debugger: the breakpoints, the bar with the steps, and the line at which the program stands.

import type { Breakpoint, Go, OpenCall, Shown, Stop } from './engine/engine.ts';
import type { Hint } from './engine/insight.ts';
import type { SourceFile } from './engine/source.ts';
import { DebugView } from './ui/debug-view.ts';
import { h, icon, press, type IconName } from './ui/dom.ts';
import type { CodeEditor } from './ui/editor.ts';
import { showToast } from './ui/overlay.ts';
import type { Language, Runner } from './worker/client.ts';

export interface DebuggerHost {
  runner: Runner;
  language: Language;
  /** The lines with a breakpoint, by file. The page keeps them. */
  breaks: Record<string, number[]>;
  store(): void;
  sources(file: string): SourceFile[];
  fileName(id: string): string;
  editorOf(id: string): CodeEditor | undefined;
  /** Opens a file at the part with this line, without taking the focus. */
  open(file: string, line: number): void;
  /** The program goes on. */
  resumed(): void;
}

const STEPS: { go: Go; name: string; sign: IconName; keys: string }[] = [
  { go: 'run', name: 'Continue', sign: 'resume', keys: 'F5' },
  { go: 'over', name: 'Step over', sign: 'over', keys: 'F10' },
  { go: 'into', name: 'Step into', sign: 'into', keys: 'F11' },
  { go: 'out', name: 'Step out', sign: 'out', keys: 'Shift+F11' },
];
/** What each step does, for somebody who has never used one. */
const HELP: Record<Go, string> = {
  run: 'Run on to the next breakpoint',
  over: 'Run this line and stop at the next one',
  into: 'Go into the method that this line calls',
  out: 'Run to the end of this method',
};
/** Most steps are done before somebody sees that the program runs. Then nothing on the page has to change. */
const CALM_MS = 150;

export class Debugger {
  readonly bar: HTMLElement;
  readonly view: DebugView;
  private readonly host: DebuggerHost;
  private readonly place = h('span', { class: 'steps-place' });
  private readonly buttons = new Map<Go, HTMLButtonElement>();
  /** Where the paused program stands. */
  private stop: Stop | undefined;
  private call = 0;
  private hasPaused = false;
  private hasWarned = false;
  /** Steps that somebody has asked for while the last one was not done yet. */
  private next: Go[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: DebuggerHost) {
    this.host = host;
    for (const { go, name, sign, keys } of STEPS) {
      this.buttons.set(go, h('button', { type: 'button', class: `key small${go === 'over' ? ' strong' : ''}`, title: `${HELP[go]} (${keys})`, 'aria-label': name, onclick: () => this.go(go) }, icon(sign), h('span', {}, name)));
    }
    this.bar = h('div', { class: 'steps', role: 'toolbar', 'aria-label': 'Steps', hidden: true }, this.place, ...this.buttons.values());
    this.view = new DebugView({
      inside: (ref) => host.runner.inside(ref),
      fileName: (id) => host.fileName(id),
      chosen: (call) => {
        this.call = call;
        this.look();
      },
    });
  }

  // ---- breakpoints

  hasBreaks(): boolean {
    return Object.values(this.host.breaks).some((lines) => lines.length);
  }

  /** The breakpoints in these files. */
  breaksIn(files: SourceFile[]): Breakpoint[] {
    return files.flatMap((f) => (this.host.breaks[f.id] ?? []).map((line) => ({ file: f.id, line })));
  }

  async toggle(id: string, line: number): Promise<void> {
    const { breaks, language, sources } = this.host;
    const now = breaks[id] ?? [];
    if (now.includes(line)) return this.setLines(id, now.filter((l) => l !== line));
    const lines = await language.lines(sources(id), id);
    // While the code has mistakes, nobody knows its statements yet.
    const next = lines ? lines.find((l) => l >= line) : line;
    if (next === undefined) return showToast(lines!.length ? 'No statement begins on this line or below it' : 'This file has no statement to pause at');
    if (!breaks[id]?.includes(next)) this.setLines(id, [...(breaks[id] ?? []), next].sort((a, b) => a - b));
  }

  /** The text has moved them, or somebody has clicked. */
  setLines(id: string, lines: number[], isDrawn = false): void {
    const { breaks, store, editorOf } = this.host;
    if (lines.length) breaks[id] = lines;
    else delete breaks[id];
    store();
    if (isDrawn) return;
    editorOf(id)?.setBreaks?.(id, lines);
    this.send();
  }

  removeAll(): void {
    for (const id of Object.keys(this.host.breaks)) this.setLines(id, []);
  }

  private files: string[] = [];

  private send(): void {
    this.host.runner.setBreaks(this.files.flatMap((file) => (this.host.breaks[file] ?? []).map((line) => ({ file, line }))));
  }

  /** The editor shows this file now. */
  draw(id: string): void {
    const editor = this.host.editorOf(id);
    editor?.setBreaks?.(id, this.host.breaks[id] ?? []);
    const at = this.stop?.calls[this.call];
    editor?.setStop?.(id, at?.file === id ? at.line : undefined, this.call === 0);
  }

  // ---- a program that runs

  start(files: SourceFile[]): void {
    this.files = files.map((f) => f.id);
    this.hasPaused = this.hasWarned = false;
    this.next = [];
  }

  get isPaused(): boolean {
    return this.stop !== undefined && this.host.runner.paused;
  }

  /** True at the first stop of a run. */
  paused(stop: Stop): boolean {
    clearTimeout(this.timer);
    this.timer = undefined;
    const isFirst = !this.hasPaused;
    this.hasPaused = true;
    this.stop = stop;
    this.call = 0;
    this.view.show(stop, isFirst);
    this.bar.hidden = false;
    for (const button of this.buttons.values()) button.disabled = false;
    this.place.textContent = this.where;
    this.look();
    const next = this.next.shift();
    if (next) queueMicrotask(() => this.go(next));
    return isFirst;
  }

  get where(): string {
    const at = this.stop?.calls[0];
    return at ? `Line ${at.line} of ${at.name}` : '';
  }

  private get chosen(): OpenCall | undefined {
    return this.stop?.calls[this.call];
  }

  private look(): void {
    const at = this.chosen;
    if (!at) return;
    this.host.open(at.file, at.line);
    this.draw(at.file);
    this.host.editorOf(at.file)?.reveal?.(at.line);
  }

  /** True while the program runs only from one line to the next. */
  get isStepping(): boolean {
    return this.timer !== undefined && this.host.runner.running && !this.host.runner.paused;
  }

  go(go: Go): void {
    // Somebody can press a key faster than the page draws. Three waiting steps are enough for a key that is held down.
    if (this.isStepping && this.next.length < 3) this.next.push(go);
    if (!this.isPaused) return;
    press(this.buttons.get(go)!);
    this.host.runner.go(go);
    this.host.resumed();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.view.leave();
      this.leave();
      for (const button of this.buttons.values()) button.disabled = true;
      this.place.textContent = 'Running…';
    }, CALM_MS);
  }

  private leave(): void {
    const at = this.chosen;
    this.stop = undefined;
    if (at) this.host.editorOf(at.file)?.setStop?.(at.file, undefined);
  }

  /** left: what an error has left. */
  ended(left?: Stop): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.leave();
    this.bar.hidden = true;
    this.files = [];
    if (left) this.view.show(left, !this.hasPaused);
  }

  /** Somebody types while the program is paused. */
  edited(id: string): void {
    if (!this.isPaused || this.hasWarned || !this.files.includes(id)) return;
    this.hasWarned = true;
    showToast('This program still runs the code from before your change. Stop it and run it again to try the new one');
  }

  // ---- the pointer on a name

  /** Adds the value of a variable to its explanation. */
  async withValue(id: string, text: string, offset: number, hint: Hint | undefined): Promise<Hint | undefined> {
    const call = this.isPaused ? this.chosen : undefined;
    if (!call || call.file !== id) return hint;
    const start = offset - /\w*$/.exec(text.slice(0, offset))![0].length;
    const end = offset + /^\w*/.exec(text.slice(offset))![0].length;
    const before = /(?:\w+\s*\.\s*)*$/.exec(text.slice(0, start))![0];
    const path = [...before.split('.').map((p) => p.trim()).filter(Boolean), text.slice(start, end)];
    if (!path.at(-1) || /[(:]/.test(text.slice(end).trimStart()[0] ?? '')) return hint;
    const found = await this.find(call.variables, path);
    if (!found) return hint;
    return { ...(hint ?? { title: `${found.type} ${found.name}`, start, end }), help: `Now: ${found.text}` };
  }

  private async find(variables: Shown[], path: string[]): Promise<Shown | undefined> {
    const named = (list: Shown[], name: string): Shown | undefined => list.find((v) => v.name.toLowerCase().replace(/^.*::/, '') === name.toLowerCase());
    let list = variables;
    let found: Shown | undefined;
    for (const [i, name] of path.entries()) {
      found = named(list, name);
      // A variable of the object can stand there without this. In a button of a form, so can one of the form.
      for (const around of ['this', 'element']) {
        const self = i === 0 && !found ? named(list, around) : undefined;
        if (self?.ref !== undefined) found = named(await this.host.runner.inside(self.ref), name);
      }
      if (!found) return undefined;
      if (i < path.length - 1) list = found.ref === undefined ? [] : await this.host.runner.inside(found.ref);
    }
    return found;
  }
}
