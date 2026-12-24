// Puts the parts of the page together.

import type { Diagnostic, SourceFile } from './engine/source.ts';
import { FIRST_PROJECT, newFileText, SAMPLES } from './samples.ts';
import { Database, Saver } from './store/db.ts';
import { isFile, Workspace, type Item, type ItemKind } from './store/workspace.ts';
import { h, icon, iconButton, splitter } from './ui/dom.ts';
import { createEditor, type CodeEditor } from './ui/editor.ts';
import { EnumEditor } from './ui/enum-editor.ts';
import { Explorer } from './ui/explorer.ts';
import { askQuestion } from './ui/question.ts';
import { showToast } from './ui/overlay.ts';
import { duration, Panel } from './ui/panel.ts';
import { loadView, saveView, type ViewState } from './ui/view-state.ts';
import { Language, Runner } from './worker/client.ts';
import type { Outcome } from './worker/protocol.ts';

const CHECK_DELAY = 250;
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

export class App {
  private readonly workspace: Workspace;
  private readonly saver: Saver | undefined;
  private readonly view: ViewState = loadView();
  private readonly expanded = new Set(this.view.expanded);
  private readonly language = new Language();
  private readonly runner = new Runner();
  private readonly dark = matchMedia('(prefers-color-scheme: dark)');

  private codeEditor: CodeEditor | undefined;
  private readonly enumEditor: CodeEditor = new EnumEditor({
    changed: (id, text) => this.workspace.setText(id, text),
    cursor: () => (this.cursorText.textContent = ''),
  });
  private readonly explorer: Explorer;
  private readonly panel: Panel;
  private errors = new Map<string, Diagnostic[]>();
  /** Place and name of each item, as the tree shows them. */
  private readonly outline = new Map<string, string>();
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private checkNumber = 0;
  private runTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open files' });
  private readonly editorHost = h('div', { class: 'editor-host' });
  private readonly emptyEditor = h('div', { class: 'editor-empty' });
  private readonly runButton: HTMLButtonElement;
  private readonly stopButton: HTMLButtonElement;
  private readonly themeButton: HTMLButtonElement;
  private readonly root: HTMLElement;
  private readonly statusText = h('span', { class: 'status-text', role: 'status' }, 'Ready');
  private readonly cursorText = h('span', { class: 'status-cursor' });
  private readonly savedText = h('span', { class: 'status-saved' });

  static async start(root: HTMLElement): Promise<void> {
    let db: Database | undefined;
    let items: Item[] = [];
    try {
      db = await Database.open();
      items = await db.load();
    } catch (e) {
      console.error(e);
    }
    const app = new App(root, new Workspace(items), db);
    if (!items.length) app.firstVisit();
    app.restore();
    await app.loadEditor();
  }

  private constructor(root: HTMLElement, workspace: Workspace, db: Database | undefined) {
    this.root = root;
    this.workspace = workspace;
    this.saver = db && new Saver(db, (state) => this.showSaved(state));
    db?.onRemoteChange((change) => workspace.applyRemote(change));
    this.showSaved(db ? 'saved' : 'none');

    this.explorer = new Explorer({
      workspace,
      expanded: this.expanded,
      open: (id, line) => {
        this.open(id);
        if (line) this.editor?.goTo(line, 1);
        else this.editor?.focus();
        root.classList.remove('files-open');
      },
      activeFile: () => this.view.active,
      errors: (id) => this.errors.get(id)?.length ?? 0,
      create: (kind, name, parent) => this.create(kind, name, parent),
      remove: (id) => this.remove(id),
      undoDelete: () => this.undoDelete(),
      viewChanged: () => this.storeView(),
    });
    this.panel = new Panel({
      fileName: (id) => workspace.get(id)?.name ?? 'a deleted file',
      goTo: (file, line, col) => {
        if (!workspace.get(file)) return;
        this.open(file);
        this.editor?.goTo(line, col);
      },
    });

    this.runButton = h('button', { type: 'button', class: 'run', title: `Run the open file (F5 or ${isMac ? '⌘' : 'Ctrl'}+Enter)`, onclick: () => this.run() }, icon('play'), 'Run');
    this.stopButton = h('button', { type: 'button', class: 'stop', title: 'Stop the program (Shift+F5)', disabled: true, onclick: () => this.runner.stop() }, icon('stop'), 'Stop');
    this.themeButton = iconButton('moon', '', () => this.switchTheme());
    this.build();
    this.applyTheme();
    this.dark.addEventListener('change', () => this.applyTheme());

    workspace.onChange((change, remote) => {
      if (!remote) this.saver?.add(change);
      for (const item of change.put) if (item.text !== undefined) this.editorOf(item.id)?.setText(item.id, item.text);
      for (const id of change.remove) this.closeTab(id);
      // Typing changes only the text, which the tree and the tabs do not show.
      const outline = change.put.filter((i) => this.outline.get(i.id) !== `${i.parent} ${i.name}`);
      for (const item of outline) this.outline.set(item.id, `${item.parent} ${item.name}`);
      for (const id of change.remove) this.outline.delete(id);
      if (outline.length || change.remove.length) {
        this.explorer.render();
        this.renderTabs();
      }
      this.checkSoon();
    });

    addEventListener('keydown', (e) => this.key(e), true);
    addEventListener('pagehide', () => this.saver?.flush());
    document.addEventListener('visibilitychange', () => document.hidden && this.saver?.flush());
  }

  private build(): void {
    const { root, view } = this;
    const setSidebar = (size: number): void => {
      view.sidebar = Math.round(Math.min(Math.max(size, 180), innerWidth * 0.5));
      root.style.setProperty('--sidebar', `${view.sidebar}px`);
      this.storeView();
    };
    const setPanel = (size: number): void => {
      view.panel = Math.round(Math.min(Math.max(size, 90), innerHeight - 220));
      root.style.setProperty('--panel', `${view.panel}px`);
      this.storeView();
    };
    const mark = h('span', { class: 'mark', role: 'img', 'aria-label': 'X++' }, 'X', h('i', {}), h('i', {}));
    root.replaceChildren(
      h(
        'header',
        {},
        iconButton('files', 'Show or hide the files', () => root.classList.toggle('files-open'), 'files-button'),
        h('h1', {}, mark, h('span', { class: 'title' }, 'Playground')),
        h('div', { class: 'actions' }, this.runButton, this.stopButton),
        this.themeButton,
      ),
      this.explorer.element,
      splitter({ label: 'Width of the file list', direction: 'vertical', get: () => view.sidebar, set: setSidebar, sign: 1 }),
      h('main', {}, this.tabBar, this.editorHost, splitter({ label: 'Height of the results', direction: 'horizontal', get: () => view.panel, set: setPanel, sign: -1 }), this.panel.element),
      h('footer', {}, this.statusText, this.cursorText, this.savedText),
      h('div', { class: 'shade', onclick: () => root.classList.remove('files-open') }),
    );
    setSidebar(view.sidebar);
    setPanel(view.panel);
    this.editorHost.append(this.emptyEditor, this.enumEditor.element);
  }

  /** An enum file has a table, all other files have the code editor. */
  private editorOf(id: string): CodeEditor | undefined {
    return this.workspace.get(id)?.kind === 'enum' ? this.enumEditor : this.codeEditor;
  }

  /** The editor of the open file. */
  private get editor(): CodeEditor | undefined {
    return this.view.active === undefined ? undefined : this.editorOf(this.view.active);
  }

  private async loadEditor(): Promise<void> {
    this.emptyEditor.replaceChildren(h('p', {}, 'Loading the editor…'));
    this.codeEditor = await createEditor({
      changed: (id, text) => this.workspace.setText(id, text),
      cursor: (line, col) => (this.cursorText.textContent = `Line ${line}, column ${col}`),
      suggest: (id, offset) => this.language.suggest(this.sources(id), id, offset),
    });
    this.editorHost.append(this.codeEditor.element);
    this.applyTheme();
    this.showActive();
    void this.check();
  }

  // ---- files

  private firstVisit(): void {
    const project = this.workspace.create('project', FIRST_PROJECT, null);
    this.expanded.add(project.id);
    const files = SAMPLES.map((s) => this.workspace.create(s.kind ?? 'class', s.name, project.id, s.text));
    this.view.tabs = files.map((f) => f.id);
    this.view.active = files[0].id;
  }

  private restore(): void {
    const { view, workspace } = this;
    view.tabs = view.tabs.filter((id) => workspace.get(id));
    if (!view.active || !view.tabs.includes(view.active)) view.active = view.tabs[0];
    this.storeView();
    this.explorer.render();
    this.renderTabs();
  }

  private storeView(): void {
    this.view.expanded = [...this.expanded];
    saveView(this.view);
  }

  private create(kind: ItemKind, name: string, parent: string | null): Item {
    const clean = name.trim();
    const item = this.workspace.create(kind, clean, parent, newFileText(kind, clean));
    if (isFile(item)) {
      this.open(item.id);
      this.editor?.focus();
    } else {
      this.expanded.add(item.id);
      this.storeView();
      this.explorer.render();
    }
    return item;
  }

  private remove(id: string): void {
    const gone = this.workspace.remove(id);
    const files = gone.filter(isFile).length;
    const inside = isFile(gone[0]) || !files ? '' : files === 1 ? ' with one file' : ` with ${files} files`;
    showToast(`Deleted ${gone[0].name}${inside}`, { label: 'Undo', run: () => this.undoDelete() });
  }

  private undoDelete(): void {
    const back = this.workspace.undoDelete();
    if (!back) return;
    this.explorer.reveal(back.id);
    if (isFile(back)) this.open(back.id);
    else this.explorer.render();
    showToast(`Brought back ${back.name}`);
  }

  // ---- tabs

  private open(id: string): void {
    const { view } = this;
    if (!view.tabs.includes(id)) view.tabs.push(id);
    view.active = id;
    this.explorer.reveal(id);
    this.showActive();
  }

  private showActive(): void {
    const { active } = this.view;
    const item = active === undefined ? undefined : this.workspace.get(active);
    this.storeView();
    this.renderTabs();
    this.explorer.render();
    if (!this.codeEditor) return;
    const { editor } = this;
    for (const each of [this.codeEditor, this.enumEditor]) each.element.hidden = !item || each !== editor;
    this.emptyEditor.hidden = Boolean(item);
    if (item) {
      editor!.show(item.id, item.text ?? '');
      editor!.setErrors(item.id, this.errors.get(item.id) ?? []);
      this.checkSoon();
    } else {
      this.cursorText.textContent = '';
      this.emptyEditor.replaceChildren(h('p', {}, 'Open a file on the left, or press + there to create one.'));
    }
    if (!this.runner.running) this.runButton.disabled = !item;
  }

  private closeTab(id: string): void {
    const { view } = this;
    const at = view.tabs.indexOf(id);
    this.codeEditor?.close(id);
    this.enumEditor.close(id);
    if (at < 0) return;
    view.tabs.splice(at, 1);
    if (view.active === id) view.active = view.tabs[Math.min(at, view.tabs.length - 1)];
    this.showActive();
  }

  private renderTabs(): void {
    const { view, workspace } = this;
    const hadFocus = this.tabBar.contains(document.activeElement);
    const tabs = view.tabs.flatMap((id) => {
      const item = workspace.get(id);
      if (!item) return [];
      const active = id === view.active;
      const errors = this.errors.get(id)?.length ?? 0;
      return h(
        'div',
        { class: `tab${active ? ' active' : ''}${errors ? ' has-errors' : ''}`, onauxclick: (e: MouseEvent) => e.button === 1 && this.closeTab(id) },
        h(
          'button',
          {
            type: 'button', role: 'tab', 'aria-selected': String(active), tabindex: active ? 0 : -1, title: workspace.path(id).join(' / '),
            onclick: () => (this.open(id), this.editor?.focus()),
            onkeydown: (e: KeyboardEvent) => this.tabKey(e, id),
          },
          item.name,
        ),
        iconButton('close', `Close ${item.name}`, () => this.closeTab(id)),
      );
    });
    this.tabBar.replaceChildren(...tabs);
    const active = this.tabBar.querySelector<HTMLElement>('.tab.active');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (hadFocus) active?.querySelector('button')?.focus();
  }

  private tabKey(e: KeyboardEvent, id: string): void {
    const { tabs } = this.view;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step !== undefined) this.open(tabs[(tabs.indexOf(id) + step + tabs.length) % tabs.length]);
    else if (e.key === 'Delete') this.closeTab(id);
    else return;
    e.preventDefault();
  }

  // ---- checking and running

  /** All files of the project the given file is in. */
  private sources(id: string): SourceFile[] {
    const project = this.workspace.projectOf(id);
    if (!project) return [];
    return this.workspace.files(project.id).map((f) => ({ id: f.id, name: f.name, text: f.text ?? '', kind: f.kind === 'enum' ? 'enum' : 'class' }));
  }

  private checkSoon(): void {
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => void this.check(), CHECK_DELAY);
  }

  private async check(): Promise<void> {
    const { active } = this.view;
    const number = ++this.checkNumber;
    const found = active ? await this.language.check(this.sources(active)) : [];
    if (number === this.checkNumber) this.showErrors(found);
  }

  private showErrors(found: Diagnostic[]): void {
    const before = this.errors;
    this.errors = Map.groupBy(found, (d) => d.file);
    this.panel.showErrors(found);
    for (const id of this.view.tabs) this.editorOf(id)?.setErrors(id, this.errors.get(id) ?? []);
    const changed = [...new Set([...before.keys(), ...this.errors.keys()])].some((id) => before.get(id)?.length !== this.errors.get(id)?.length);
    if (changed) {
      this.explorer.render();
      this.renderTabs();
    }
  }

  private run(): void {
    const { active } = this.view;
    if (!active || this.runner.running) return;
    this.saver?.flush();
    this.panel.start();
    this.setRunning(true);
    this.runner.run(this.sources(active), active, {
      log: (update) => this.panel.log(update),
      ask: (question, stopped) => askQuestion(question, stopped),
      finished: (outcome) => this.finished(outcome),
    });
  }

  private setRunning(running: boolean): void {
    clearTimeout(this.runTimer);
    this.runButton.disabled = running || !this.view.active;
    this.stopButton.disabled = !running;
    // Most programs end at once. A word that flashes up for them only disturbs.
    if (running) this.runTimer = setTimeout(() => (this.root.classList.add('running'), (this.statusText.textContent = 'Running…')), 150);
    else this.root.classList.remove('running');
  }

  private finished(outcome: Outcome): void {
    const stopHadFocus = document.activeElement === this.stopButton;
    this.setRunning(false);
    if (stopHadFocus) this.runButton.focus();
    if (outcome.kind === 'errors') this.showErrors(this.mergeErrors(outcome.diagnostics));
    this.panel.finish(outcome);
    const words = { done: 'Finished in', stopped: 'Stopped after', failed: 'Ended by an error after' };
    this.statusText.textContent = 'ms' in outcome ? `${words[outcome.kind]} ${duration(outcome.ms)}` : 'Not started';
  }

  /** The run looks only at the files it needs. The errors of the others stay in the list. */
  private mergeErrors(fresh: Diagnostic[]): Diagnostic[] {
    const files = new Set(fresh.map((d) => d.file));
    return [...fresh, ...[...this.errors.values()].flat().filter((d) => !files.has(d.file))];
  }

  // ---- the rest

  private key(e: KeyboardEvent): void {
    const command = e.ctrlKey || e.metaKey;
    if (e.key === 'F5' && !command) {
      if (e.shiftKey) this.runner.stop();
      else this.run();
    } else if (e.key === 'Enter' && command) this.run();
    else if (e.key.toLowerCase() === 's' && command && !e.shiftKey && !e.altKey) this.saver?.flush();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private showSaved(state: 'saving' | 'saved' | 'failed' | 'none'): void {
    this.savedText.textContent = {
      saving: 'Saving…',
      saved: 'Saved in this browser',
      failed: 'Not saved: the browser refuses to store the files',
      none: 'Not saved: this browser window does not store files',
    }[state];
    this.savedText.classList.toggle('problem', state === 'failed' || state === 'none');
  }

  private get isDark(): boolean {
    return this.view.theme === 'system' ? this.dark.matches : this.view.theme === 'dark';
  }

  private switchTheme(): void {
    const next = this.isDark ? 'light' : 'dark';
    // Back at the setting of the computer, the page follows it again.
    this.view.theme = (next === 'dark') === this.dark.matches ? 'system' : next;
    this.storeView();
    this.applyTheme();
  }

  private applyTheme(): void {
    const { isDark } = this;
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const label = isDark ? 'Use the light theme' : 'Use the dark theme';
    this.themeButton.replaceChildren(icon(isDark ? 'sun' : 'moon'));
    this.themeButton.title = label;
    this.themeButton.setAttribute('aria-label', label);
    this.codeEditor?.setDark(isDark);
  }
}
