// Puts the parts of the page together.

import type { Diagnostic, SourceFile } from './engine/source.ts';
import type { StoredData } from './engine/engine.ts';
import { PRACTICE_NAMES } from './engine/practice/tables.ts';
import { readDesign, splitTableFile, withCode } from './engine/tables.ts';
import { EXTENDED } from './engine/types.ts';
import { EXAMPLES, fixedItems, PRACTICE } from './fixed.ts';
import { FIRST_PROJECT, newFileText, SAMPLES } from './samples.ts';
import { addProject, projectEntries } from './store/archive.ts';
import { Database, Saver } from './store/db.ts';
import { ProjectRows } from './store/rows.ts';
import { MAX_OUTPUT, Versions, type Version } from './store/versions.ts';
import { isFile, renameClass, Workspace, type FileKind, type Item, type ItemKind } from './store/workspace.ts';
import { readZip, writeZip, ZipProblem } from './store/zip.ts';
import { DataView } from './ui/data-view.ts';
import { h, icon, iconButton, splitter } from './ui/dom.ts';
import { createEditor, type CodeEditor } from './ui/editor.ts';
import { EnumEditor } from './ui/enum-editor.ts';
import { Explorer } from './ui/explorer.ts';
import { askQuestion } from './ui/question.ts';
import { showToast } from './ui/overlay.ts';
import { duration, Panel } from './ui/panel.ts';
import { designLines, TableCodeEditor, TableEditor } from './ui/table-editor.ts';
import { timeOf, versionContent, VersionList, type VersionPart } from './ui/versions-view.ts';
import { loadView, saveView, type ViewState } from './ui/view-state.ts';
import { Language, Runner } from './worker/client.ts';
import type { LogItem, Outcome } from './worker/protocol.ts';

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
  private readonly tableEditor: CodeEditor = new TableEditor(
    { changed: (id, text) => this.workspace.setText(id, text), cursor: () => (this.cursorText.textContent = '') },
    () => this.fieldTypes(),
  );
  private tableCode: TableCodeEditor | undefined;
  /** The table files whose methods are open, not their fields. */
  private readonly codeOpen = new Set<string>();
  private readonly rows: ProjectRows;
  private readonly versions: Versions;
  private readonly dataView: DataView;
  private readonly versionList: VersionList;
  /** A version that covers the editor. */
  private version: { shown: Version; part: VersionPart } | undefined;
  /** The old versions that the code editor has seen since then. */
  private readonly oldCode = new Set<string>();
  /** The files of the running program as they were at its start, and what it said. */
  private started: { files: Map<string, Item>; file: string; project: string; output: LogItem[]; count: number } | undefined;
  private readonly explorer: Explorer;
  private readonly panel: Panel;
  private errors = new Map<string, Diagnostic[]>();
  /** Place and name of each item, as the tree shows them. */
  private readonly outline = new Map<string, string>();
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private checkNumber = 0;
  private runTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open files' });
  private readonly bar = h('div', { class: 'editor-bar', hidden: true });
  private readonly versionHost = h('div', { class: 'version-host', hidden: true });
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
    const app = new App(root, new Workspace(items, fixedItems()), db);
    if (!items.length) app.firstVisit();
    app.restore();
    await app.loadEditor();
    // Versions and rows of files that are gone for good only take space.
    void db?.cleanUp().catch(console.error);
  }

  private constructor(root: HTMLElement, workspace: Workspace, db: Database | undefined) {
    this.root = root;
    this.workspace = workspace;
    this.saver = db && new Saver(db, (state) => this.showSaved(state));
    this.rows = new ProjectRows(db);
    this.versions = new Versions(db);
    db?.onRemoteChange((message) => {
      if (message.t === 'items') return workspace.applyRemote(message.change);
      if (message.t === 'data') this.rows.forget(message.project);
      else this.versions.forget(message.file);
      this.refreshPanel();
    });
    this.showSaved(db ? 'saved' : 'none');

    this.explorer = new Explorer({
      workspace,
      expanded: this.expanded,
      open: (id, line) => {
        this.open(id);
        const item = workspace.get(id);
        if (line && item?.kind === 'table') {
          this.openTablePart(item, line);
          this.showActive();
        }
        if (line) this.editor?.goTo(line, 1);
        else this.editor?.focus();
        root.classList.remove('files-open');
      },
      activeFile: () => this.view.active,
      errors: (id) => this.errors.get(id)?.length ?? 0,
      create: (kind, name, parent) => this.create(kind, name, parent),
      remove: (id) => this.remove(id),
      undoDelete: () => this.undoDelete(),
      copy: (id) => this.copy(id),
      download: (project) => void this.download(project),
      upload: () => this.upload(),
      viewChanged: () => this.storeView(),
    });
    this.dataView = new DataView({
      tables: () => this.tables(),
      view: async (table) => {
        const project = this.dataProject;
        const { nextRecId, tables } = await this.rows.of(project);
        const key = table.toLowerCase();
        return this.language.view(this.projectSources(project), table, { nextRecId, tables: tables[key] ? { [key]: tables[key] } : {} });
      },
      isChanged: () => this.rows.isChanged(this.dataProject),
      reset: () => void this.resetRows(),
    });
    this.versionList = new VersionList({
      current: () => {
        const item = this.activeItem;
        return item && !item.fixed ? { id: item.id, name: item.name, text: item.text ?? '' } : undefined;
      },
      versions: (file) => this.versions.of(file),
      open: (shown, part) => this.showVersion(shown, part),
      restore: (version) => this.restoreVersion(version),
    });
    this.panel = new Panel({
      data: this.dataView.element,
      versions: this.versionList.element,
      shown: () => this.refreshPanel(),
      fileName: (id) => workspace.get(id)?.name ?? 'a deleted file',
      goTo: (file, line, col) => {
        const item = workspace.get(file);
        if (!item) return;
        if (item.kind === 'table') this.openTablePart(item, line);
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
      if (this.version && change.remove.includes(this.version.shown.file)) this.version = undefined;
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
      if (this.panel.view === 'versions') this.refreshSoon();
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
      h('main', {}, h('div', { class: 'editor-top' }, this.tabBar, this.bar), this.editorHost, splitter({ label: 'Height of the results', direction: 'horizontal', get: () => view.panel, set: setPanel, sign: -1 }), this.panel.element),
      h('footer', {}, this.statusText, this.cursorText, this.savedText),
      h('div', { class: 'shade', onclick: () => root.classList.remove('files-open') }),
    );
    setSidebar(view.sidebar);
    setPanel(view.panel);
    this.editorHost.append(this.emptyEditor, this.enumEditor.element, this.tableEditor.element, this.versionHost);
  }

  /** An enum file has a grid. A table file has a grid for its fields and the code editor for its methods. */
  private editorOf(id: string): CodeEditor | undefined {
    const kind = this.workspace.get(id)?.kind;
    if (kind === 'enum') return this.enumEditor;
    if (kind === 'table') return this.codeOpen.has(id) ? this.tableCode : this.tableEditor;
    return this.codeEditor;
  }

  private get activeItem(): Item | undefined {
    return this.view.active === undefined ? undefined : this.workspace.get(this.view.active);
  }

  /** The editor of the open file. */
  private get editor(): CodeEditor | undefined {
    return this.view.active === undefined ? undefined : this.editorOf(this.view.active);
  }

  private async loadEditor(): Promise<void> {
    this.emptyEditor.replaceChildren(h('p', {}, 'Loading the editor…'));
    this.codeEditor = await createEditor({
      changed: (id, text) => {
        const item = this.workspace.get(id);
        if (item?.kind !== 'table') return this.workspace.setText(id, text);
        this.tableCode!.typed(text);
        this.workspace.setText(id, withCode(item.text!, text));
      },
      cursor: (line, col) => (this.cursorText.textContent = `Line ${line}, column ${col}`),
      suggest: (id, offset) => this.language.suggest(this.sources(id), id, offset),
    });
    this.tableCode = new TableCodeEditor(this.codeEditor);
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
    this.version = undefined;
    if (!view.tabs.includes(id)) view.tabs.push(id);
    view.active = id;
    this.explorer.reveal(id);
    this.showActive();
  }

  private showActive(): void {
    const item = this.activeItem;
    this.storeView();
    this.renderTabs();
    this.explorer.render();
    this.renderBar(item);
    if (item?.kind === 'table') this.dataView.choose(item.name);
    this.refreshPanel();
    if (!this.codeEditor) return;
    const { editor, version } = this;
    // The code of an old version is in the code editor too, but nobody can change it there.
    const isCode = version?.part === 'code' && version.shown.kind === 'class';
    const visible = version ? (isCode ? this.codeEditor.element : this.versionHost) : item ? editor!.element : this.emptyEditor;
    for (const each of [this.codeEditor.element, this.enumEditor.element, this.tableEditor.element, this.versionHost, this.emptyEditor]) each.hidden = each !== visible;
    if (version) {
      const { shown, part } = version;
      if (isCode) {
        this.oldCode.add(`version-${shown.file}-${shown.at}`);
        this.codeEditor.show(`version-${shown.file}-${shown.at}`, shown.text, true);
      }
      else this.versionHost.replaceChildren(versionContent(shown, part, this.workspace.get(shown.file)?.text, (file, line) => `${this.workspace.get(file)?.name ?? 'a deleted file'}, line ${line}`));
    } else if (item) {
      editor!.show(item.id, item.text ?? '', item.fixed);
      for (const id of this.oldCode) this.codeEditor.close(id);
      this.oldCode.clear();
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
    this.tableEditor.close(id);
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
    return project ? this.projectSources(project.id) : [];
  }

  private projectSources(project: string): SourceFile[] {
    // The engine knows the practice tables without the page.
    if (project === PRACTICE) return [];
    return this.workspace.files(project).map((f) => ({ id: f.id, name: f.name, text: f.text ?? '', kind: f.kind as FileKind }));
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
    if (!active || this.runner.running || this.started) return;
    // Run starts the file as it is now, so an old version must not stay in front of it.
    if (this.version) {
      this.version = undefined;
      this.showActive();
    }
    this.saver?.flush();
    this.panel.start();
    this.setRunning(true);
    void this.startRun(active);
  }

  private async startRun(active: string): Promise<void> {
    const project = this.workspace.projectOf(active)!.id;
    const files = this.sources(active);
    const run = { files: new Map(files.map((f) => [f.id, this.workspace.get(f.id)!])), file: active, project, output: [] as LogItem[], count: 0 };
    this.started = run;
    // An example always starts with the same rows, so that it always gives the same result.
    if (project === EXAMPLES) await this.rows.set(EXAMPLES, undefined, false);
    const data = await this.rows.of(project);
    this.runner.run(files, active, data, {
      log: (update) => {
        this.panel.log(update);
        run.output.length = Math.min(run.output.length, update.keep);
        run.output.push(...update.items.slice(0, Math.max(0, MAX_OUTPUT - update.keep)));
        run.count = update.keep + update.items.length + update.dropped;
      },
      ask: (question, stopped) => askQuestion(question, stopped),
      finished: (outcome, changes) => this.finished(outcome, changes),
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

  private finished(outcome: Outcome, changes?: StoredData): void {
    const stopHadFocus = document.activeElement === this.stopButton;
    this.setRunning(false);
    if (stopHadFocus) this.runButton.focus();
    if (outcome.kind === 'errors') this.showErrors(this.mergeErrors(outcome.diagnostics));
    this.panel.finish(outcome, this.tableNames(changes));
    void this.keepResults(outcome, changes);
    const words = { done: 'Finished in', stopped: 'Stopped after', failed: 'Ended by an error after' };
    this.statusText.textContent = 'ms' in outcome ? `${words[outcome.kind]} ${duration(outcome.ms)}` : 'Not started';
  }

  /** The names of the changed tables as somebody wrote them. */
  private tableNames(changes?: StoredData): string[] {
    const keys = Object.keys(changes?.tables ?? {});
    const names = this.tables().flatMap((t) => t.names);
    return keys.map((key) => names.find((n) => n.toLowerCase() === key) ?? 'DirPartyTable');
  }

  /** Saves the rows that the program left, and a version of each file it used. */
  private async keepResults(outcome: Outcome, changes?: StoredData): Promise<void> {
    const { started } = this;
    this.started = undefined;
    if (!started) return;
    const isExample = started.project === EXAMPLES;
    try {
      if (changes) await this.rows.merge(started.project, changes, !isExample);
      if (outcome.kind === 'done' && outcome.isClean && !isExample) {
        const { output, count, file } = started;
        for (const id of outcome.files) {
          const item = started.files.get(id);
          if (!item || item.fixed) continue;
          await this.versions.keep({
            file: id, at: Date.now(), kind: item.kind as FileKind, name: item.name, text: item.text ?? '', started: started.files.get(file)!.name, output, more: count - output.length,
          });
        }
      }
    } catch (e) {
      console.error(e);
      this.showSaved('failed');
    }
    this.refreshPanel();
  }

  /** The run looks only at the files it needs. The errors of the others stay in the list. */
  private mergeErrors(fresh: Diagnostic[]): Diagnostic[] {
    const files = new Set(fresh.map((d) => d.file));
    return [...fresh, ...[...this.errors.values()].flat().filter((d) => !files.has(d.file))];
  }

  // ---- the line above the editor

  private renderBar(item: Item | undefined): void {
    const { version } = this;
    const choice = <T extends string>(label: string, options: [T, string][], chosen: T, choose: (value: T) => void): HTMLElement =>
      h('div', { class: 'choice', role: 'group', 'aria-label': label }, ...options.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(value === chosen), onclick: () => choose(value) }, text)));
    const button = (text: string, run: () => void, isPrimary = false): HTMLElement => h('button', { type: 'button', class: isPrimary ? 'bar-button primary' : 'bar-button', onclick: run }, text);
    let content: HTMLElement[] = [];
    if (version) {
      const { shown, part } = version;
      const choose = (next: VersionPart): void => this.showVersion(shown, next);
      const now = this.workspace.get(shown.file);
      content = [
        choice('Part of the version', [['code', 'Code'], ['changes', 'Changes'], ['output', 'Output']], part, choose),
        h('span', { class: 'bar-text' }, `${shown.name}, version of ${timeOf(shown.at)}`),
        ...(now && now.text !== shown.text ? [button('Restore', () => this.restoreVersion(shown), true)] : []),
        button('Close', () => this.closeVersion()),
      ];
    } else if (item) {
      if (item.kind === 'table') {
        content.push(choice('Part of the table', [['fields', 'Fields'], ['methods', 'Methods']], this.codeOpen.has(item.id) ? 'methods' : 'fields', (part) => {
          if (part === 'methods') this.codeOpen.add(item.id);
          else this.codeOpen.delete(item.id);
          this.showActive();
          this.editor?.focus();
        }));
      }
      if (item.fixed) {
        const isExample = this.workspace.projectOf(item.id)?.id === EXAMPLES;
        content.push(h('span', { class: 'bar-text' }, isExample ? 'An example. Run it, or copy it to change it.' : 'A practice table. Every project can use it.'));
        if (isExample) content.push(button('Copy to my files', () => this.copy(item.id), true));
      }
    }
    const focused = this.bar.contains(document.activeElement) ? document.activeElement!.textContent : undefined;
    this.bar.replaceChildren(...content);
    this.bar.hidden = !content.length;
    if (focused) [...this.bar.querySelectorAll('button')].find((b) => b.textContent === focused)?.focus();
  }

  /** Chooses the grid or the code of a table, depending on where the line is. */
  private openTablePart(item: Item, line: number): void {
    if (line < designLines(item.text ?? '').settings - 1) this.codeOpen.add(item.id);
    else this.codeOpen.delete(item.id);
  }

  /** What somebody can choose as the type of a field. */
  private fieldTypes(): string[] {
    const project = this.view.active && this.workspace.projectOf(this.view.active);
    const enums = project ? this.workspace.files(project.id).filter((f) => f.kind === 'enum').map((f) => f.name) : [];
    return ['str 20', 'int', 'int64', 'real', 'date', 'utcdatetime', 'NoYes', ...enums.sort(), ...EXTENDED.map((t) => t.name).sort()];
  }

  // ---- versions

  private showVersion(shown: Version, part: VersionPart): void {
    this.version = { shown, part };
    this.showActive();
  }

  private closeVersion(): void {
    this.version = undefined;
    this.showActive();
    this.editor?.focus();
  }

  private restoreVersion(version: Version): void {
    const item = this.workspace.get(version.file);
    if (!item) return;
    const before = item.text!;
    this.workspace.setText(item.id, version.kind === 'enum' ? version.text : renameClass(version.text, version.name, item.name));
    this.open(item.id);
    showToast(`Restored ${item.name} from ${timeOf(version.at)}`, { label: 'Undo', run: () => this.workspace.setText(item.id, before) });
  }

  // ---- rows

  /** The project whose rows the Data panel shows. */
  private get dataProject(): string {
    const project = this.view.active && this.workspace.projectOf(this.view.active);
    return project && project.id !== PRACTICE ? project.id : (this.workspace.projects[0]?.id ?? EXAMPLES);
  }

  private tables(): { label: string; names: string[] }[] {
    const own = this.workspace.files(this.dataProject).filter((f) => f.kind === 'table' && readDesign(splitTableFile(f.text!).design)?.type === 'Regular');
    return [{ label: 'Tables of this project', names: own.map((f) => f.name) }, { label: 'Practice tables', names: PRACTICE_NAMES }];
  }

  private async resetRows(): Promise<void> {
    const project = this.dataProject;
    const isKept = project !== EXAMPLES;
    const before = await this.rows.reset(project);
    this.refreshPanel();
    showToast('The practice rows are back, and your own tables are empty', {
      label: 'Undo', run: () => void this.rows.set(project, before, isKept).then(() => this.refreshPanel()),
    });
  }

  private refreshPanel(): void {
    if (this.panel.view === 'data') void this.dataView.refresh();
    else if (this.panel.view === 'versions') void this.versionList.refresh();
  }

  private refreshSoon(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refreshPanel(), CHECK_DELAY);
  }

  // ---- copies, download and upload

  private copy(id: string): void {
    const { workspace } = this;
    const target = workspace.projects.find((p) => this.expanded.has(p.id)) ?? workspace.projects[0] ?? workspace.create('project', FIRST_PROJECT, null);
    // A file in a folder of an example needs the files next to it.
    const item = workspace.get(id)!;
    const folder = item.parent && workspace.get(item.parent)?.copyAs !== undefined ? item.parent : id;
    const copy = workspace.copy(folder, target.id);
    const files = workspace.tree(copy.id).filter(isFile);
    this.expanded.add(target.id);
    const starts = (f: Item): boolean => /\bmain\s*\(|\bextends\s+SysTestCase\b/i.test(f.text ?? '');
    this.open((files.find((f) => f.name === item.copyAs) ?? files.find(starts) ?? files[0]).id);
    this.editor?.focus();
    showToast(`Copied to ${target.name}`);
  }

  private async download(project: string): Promise<void> {
    const rows = (await this.rows.isChanged(project)) ? await this.rows.of(project) : undefined;
    const bytes = await writeZip(projectEntries(this.workspace, project, rows));
    const { name } = this.workspace.get(project)!;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    h('a', { href: url, download: `${name}.zip` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showToast(`Downloaded ${name}.zip. It holds the files and the rows, but not the old versions`);
  }

  private upload(): void {
    const input = h('input', { type: 'file', accept: '.zip,application/zip' });
    input.addEventListener('change', () => input.files?.[0] && void this.addZip(input.files[0]));
    input.click();
  }

  private async addZip(file: File): Promise<void> {
    try {
      const entries = await readZip(new Uint8Array(await file.arrayBuffer()));
      const { project, rows, skipped } = addProject(this.workspace, entries, file.name);
      if (rows) await this.rows.set(project.id, rows);
      this.expanded.add(project.id);
      this.storeView();
      this.explorer.render();
      const [first] = this.workspace.files(project.id);
      if (first) this.open(first.id);
      const left = skipped.length === 1 ? `. Left out ${skipped[0]}` : skipped.length ? `. Left out ${skipped.length} files, such as ${skipped[0]}` : '';
      showToast(`Uploaded ${project.name}${left}`);
    } catch (e) {
      if (!(e instanceof ZipProblem)) console.error(e);
      showToast(e instanceof ZipProblem ? e.message : 'This file cannot be read');
    }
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
