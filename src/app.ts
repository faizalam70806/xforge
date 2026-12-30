// Puts the parts of the page together.

import { Debugger } from './debugger.ts';
import type { Diagnostic, Fix, SourceFile } from './engine/source.ts';
import type { Go, Stop, StoredData } from './engine/engine.ts';
import { readForm } from './engine/forms.ts';
import { BUSINESS_NAMES, BUSINESS_TABLES } from './engine/practice/business.ts';
import { PRACTICE_NAMES, PRACTICE_TABLES } from './engine/practice/tables.ts';
import { withoutRows } from './engine/sql/stored.ts';
import type { SqlStore } from './engine/sql/tables.ts';
import { isViewFile, readDesign, extendsOther, RELATION, relationOf, splitTableFile, withCode, writeTableFile } from './engine/tables.ts';
import { EXTENDED } from './engine/types.ts';
import type { Verdict } from './engine/judge.ts';
import { EXERCISE_LIST, type Exercise } from './exercises.ts';
import { EXAMPLES, EXERCISES, exerciseFile, exerciseOf, fixedItems, givenFile, hasFreshRows, PRACTICE } from './fixed.ts';
import { FIRST_PROJECT, newFileText, newViewText, SAMPLES } from './samples.ts';
import { Database, Saver } from './store/db.ts';
import { canOpenFolders } from './store/folder-links.ts';
import { ProjectRows } from './store/rows.ts';
import { MAX_OUTPUT, shortened, Versions, type Version } from './store/versions.ts';
import { hasClass, hasDesign, isFile, renameClass, Workspace, type FileKind, type Item, type ItemKind } from './store/workspace.ts';
import { DataView } from './ui/data-view.ts';
import { addTaps, h, icon, iconButton, press, slidePlate, splitter, tap } from './ui/dom.ts';
import { onInstallable, startOffline } from './offline/page.ts';
import { createEditor, isMobileBrowser, languageOf, type CodeEditor } from './ui/editor.ts';
import { EnumEditor } from './ui/enum-editor.ts';
import { LabelEditor } from './ui/label-editor.ts';
import { Explorer, fileIcon } from './ui/explorer.ts';
import { FormEditor } from './ui/form-editor.ts';
import { FormWindows } from './ui/form-window.ts';
import { Links } from './ui/links.ts';
import { logo } from './ui/logo.ts';
import { askQuestion } from './ui/question.ts';
import { showMenuAt, showToast } from './ui/overlay.ts';
import { showPalette, type PaletteItem } from './ui/palette.ts';
import { duration, Panel, type PanelView } from './ui/panel.ts';
import { designLines, TableCodeEditor, TableEditor, type TableChoice } from './ui/table-editor.ts';
import { TaskView } from './ui/task-view.ts';
import { list, Transfer } from './ui/transfer.ts';
import { timeOf, versionContent, VersionList, type VersionPart } from './ui/versions-view.ts';
import { loadView, saveView, type Theme, type ViewState } from './ui/view-state.ts';
import { Language, Runner } from './worker/client.ts';
import type { LogItem, Outcome } from './worker/protocol.ts';

/** With the breakpoints, if there are some. step: pause at the first statement. plain: without them. */
type RunMode = 'usual' | 'step' | 'plain';

const CHECK_DELAY = 250;
/** A program with this statement pauses there, so it needs the debugger. */
const hasBreakpoint = (f: { text: string }): boolean => /\bbreakpoint\s*;/i.test(f.text);
const THEMES: { theme: Theme; name: string; sign: 'sun' | 'moon' | 'flame' | 'anchor' }[] = [
  { theme: 'light', name: 'White', sign: 'sun' }, { theme: 'dark', name: 'Dark', sign: 'moon' }, { theme: 'red', name: 'Red', sign: 'flame' }, { theme: 'navy', name: 'Navy', sign: 'anchor' },
];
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
  private readonly labelEditor: CodeEditor = new LabelEditor({
    changed: (id, text) => this.workspace.setText(id, text),
    cursor: () => (this.cursorText.textContent = ''),
  }, (id) => this.workspace.get(id)?.name ?? 'File');
  private readonly tableEditor: CodeEditor = new TableEditor(
    { changed: (id, text) => this.workspace.setText(id, text), cursor: () => (this.cursorText.textContent = '') },
    { types: () => this.fieldTypes(), tables: () => this.tableChoices(), readable: () => this.tableChoices(true), nameOf: (id) => this.workspace.get(id)?.name ?? '', makeBase: (name) => this.makeBase(name) },
  );
  private readonly formEditor: CodeEditor = new FormEditor(
    { changed: (id, text) => this.workspace.setText(id, text), cursor: () => (this.cursorText.textContent = '') },
    { readable: () => this.tableChoices(true), openCode: (id, line) => (this.codeOpen.add(id), this.showActive(), this.editor?.focus(), this.editor?.goTo(line, 13)) },
  );
  private readonly windows = new FormWindows();
  private tableCode: TableCodeEditor | undefined;
  /** The table and form files whose methods are open, not their fields. */
  private readonly codeOpen = new Set<string>();
  private readonly rows: ProjectRows;
  private readonly versions: Versions;
  private readonly dataView: DataView;
  private readonly transfer: Transfer;
  private readonly links: Links;
  private readonly versionList: VersionList;
  /** A version that covers the editor. */
  private version: { shown: Version; part: VersionPart } | undefined;
  /** The old versions that the code editor has seen since then. */
  private readonly oldCode = new Set<string>();
  /** The files of the running program as they were at its start, and what it said. */
  private started: { sources: SourceFile[]; files: Map<string, Item>; file: string; project: string; output: LogItem[]; count: number } | undefined;
  /** The file of the last run. The changes below its messages fit only this text. */
  private ran: { file: string; text: string } | undefined;
  /** What the last check of each exercise has said. */
  private readonly verdicts = new Map<string, Verdict>();
  private readonly task = new TaskView({ open: (step) => this.nextExercise(step), restart: () => this.restartExercise() });
  private readonly debug: Debugger;
  private install: (() => void) | undefined;
  private cursorLine = 1;
  /** The Variables were open before a form took over. */
  private wantsVariables = false;
  private readonly explorer: Explorer;
  private readonly panel: Panel;
  private errors = new Map<string, Diagnostic[]>();
  /** The texts that the errors belong to. */
  private checked = new Map<string, string>();
  /** Place and name of each item, as the tree shows them. */
  private readonly outline = new Map<string, string>();
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private checkNumber = 0;
  private runTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open files' });
  private readonly shareButton = iconButton('link', 'Copy a link to this program', () => this.view.active && void this.links.shareFile(this.view.active), 'share');
  private readonly bar = h('div', { class: 'editor-bar', hidden: true });
  private readonly versionHost = h('div', { class: 'version-host', hidden: true });
  private readonly editorHost = h('div', { class: 'editor-host' });
  private readonly emptyEditor = h('div', { class: 'editor-empty' });
  private readonly buildButton: HTMLButtonElement;
  private readonly runButton: HTMLButtonElement;
  private readonly runWord = h('span', {}, 'Run');
  private readonly stepButton: HTMLButtonElement;
  private readonly stopButton: HTMLButtonElement;
  private readonly themeChoice: HTMLElement;
  /** A phone has no room for the choice. There, one button goes from theme to theme. */
  private readonly nextTheme: HTMLButtonElement;
  private readonly root: HTMLElement;
  private readonly statusText = h('span', { class: 'status-text', role: 'status' }, 'Ready');
  private readonly cursorText = h('span', { class: 'status-cursor' });
  private readonly savedText = h('button', { type: 'button', class: 'status-saved', onclick: () => this.savedMenu() });
  private saveState: 'saving' | 'saved' | 'failed' | 'none' = 'none';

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
    onInstallable((install) => {
      app.install = install;
      app.explorer.offerInstall(install);
    });
    if (!items.length) app.firstVisit();
    app.restore();
    await app.loadEditor();
    await app.links.receive();
    // Versions, rows and folders of projects that are gone for good only take space.
    await db?.cleanUp().catch(console.error);
    await app.transfer.load().catch(console.error);
    await startOffline(!isMobileBrowser(), (use) =>
      showToast('A new version of XFORGE++ is ready', { label: 'Use it now', run: () => void (app.saver?.flush() ?? Promise.resolve()).then(use) }),
    ).catch(console.error);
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
    this.transfer = new Transfer({
      workspace, db, rows: this.rows, versions: this.versions,
      save: () => this.saver?.flush() ?? Promise.resolve(false),
      opened: (project) => this.showProject(project),
      changed: () => {
        this.explorer.render();
        this.showSaved(this.saveState);
      },
      undoDelete: () => this.undoDelete(),
      target: () => {
        const project = this.view.active && workspace.projectOf(this.view.active);
        return (project && !project.fixed ? project : (workspace.projects[0] ?? workspace.create('project', FIRST_PROJECT, null))).id;
      },
      openFile: (id) => this.open(id),
    });

    this.links = new Links({
      workspace,
      sources: (file) => this.sources(file),
      needs: (files, file) => this.language.needs(files, file),
      firstFile: (project) => (this.view.active && workspace.projectOf(this.view.active)?.id === project ? this.view.active : Transfer.firstFile(workspace, project)),
      hasRows: (project) => this.rows.isChanged(project),
      download: (project) => void this.transfer.download(project),
      open: (file) => (this.open(file), this.editor?.focus()),
      remove: (project) => this.remove(project),
    });

    this.explorer = new Explorer({
      workspace,
      expanded: this.expanded,
      open: (id, line) => {
        this.open(id);
        const item = workspace.get(id);
        if (line && item && hasDesign(item.kind)) {
          this.openPart(item, line);
          this.showActive();
        }
        if (line) this.editor?.goTo(line, 1);
        else this.editor?.focus();
        root.classList.remove('files-open');
      },
      activeFile: () => this.view.active,
      errors: (id) => this.errors.get(id)?.length ?? 0,
      create: (kind, name, parent, isView) => this.create(kind, name, parent, isView),
      rename: (id, name) => this.renameItem(id, name),
      remove: (id) => this.remove(id),
      undoDelete: () => this.undoDelete(),
      copy: (id) => this.copy(id),
      folder: (project) => this.transfer.folder(project),
      connect: (project) => void this.transfer.connect(project),
      share: (item) => void (isFile(item) ? this.links.shareFile(item.id) : this.links.shareProject(item.id)),
      projectMenu: (project) => this.transfer.menu(project),
      openFolder: () => void this.transfer.openFolder(),
      upload: () => this.transfer.upload(),
      importModel: () => this.transfer.importModel(),
      viewChanged: () => this.storeView(),
    });
    this.dataView = new DataView({
      tables: () => this.tables(),
      view: async (table) => {
        const project = this.dataProject;
        const { nextRecId, tables, sql } = await this.rows.of(project);
        const key = table.toLowerCase();
        const made = sql?.tables[key];
        const files = this.projectSources(project);
        // A view and a table that others extend also show rows of other tables.
        const needsAll = files.some((f) => f.kind === 'table' && (extendsOther(f.text) || (f.name.toLowerCase() === key && isViewFile(f.text))));
        return this.language.view(files, table, { nextRecId, tables: needsAll ? tables : tables[key] ? { [key]: tables[key] } : {}, sql: made && { tables: { [key]: made }, code: sql!.code } });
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
    this.debug = new Debugger({
      runner: this.runner,
      language: this.language,
      breaks: this.view.breaks,
      store: () => this.storeView(),
      sources: (file) => this.sources(file),
      fileName: (id) => workspace.get(id)?.name ?? 'a deleted file',
      editorOf: (id) => this.editorOf(id),
      open: (file, line) => {
        const item = workspace.get(file);
        if (!item) return;
        const before = this.editor;
        if (hasDesign(item.kind)) this.openPart(item, line);
        if (file !== this.view.active || this.version || before !== this.editor) this.open(file);
      },
      resumed: () => this.setRunning(true),
    });
    this.panel = new Panel({
      debug: this.debug.view.element,
      data: this.dataView.element,
      versions: this.versionList.element,
      shown: () => this.refreshPanel(),
      fileName: (id) => workspace.get(id)?.name ?? 'a deleted file',
      goTo: (file, line, col) => this.goTo(file, line, col),
      fix: (d, fix) => this.fix(d, fix),
      improve: (fix) => this.improve(fix),
    });

    this.buildButton = h('button', { type: 'button', class: 'key build', title: `Check all files of the project (${isMac ? '⌘' : 'Ctrl'}+Shift+B)`, onclick: () => void this.buildProject() }, icon('build'), 'Build');
    this.runButton = h('button', { type: 'button', class: 'key run', title: `Run the open file (F5 or ${isMac ? '⌘' : 'Ctrl'}+Enter)`, onclick: () => this.run() }, icon('play'), this.runWord, h('kbd', {}, 'F5'));
    this.stepButton = h('button', { type: 'button', class: 'key step', title: 'Run step by step (F10)', 'aria-label': 'Run step by step', onclick: () => this.step('over') }, icon('over'));
    this.stopButton = h('button', { type: 'button', class: 'key stop', title: 'Stop the program (Shift+F5)', 'aria-label': 'Stop', disabled: true, onclick: () => this.runner.stop() }, icon('stop'));
    this.themeChoice = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Theme' }, ...THEMES.map(({ theme, name }) =>
      h('label', { title: `${name} theme`, 'data-choice': theme }, h('input', { type: 'radio', name: 'theme', value: theme, 'aria-label': name, onchange: () => this.useTheme(theme) }), h('span', {}))));
    this.nextTheme = h('button', { type: 'button', class: 'next-theme', onclick: () => this.useTheme(this.themeAfter) }, h('span', {}));
    this.build();
    this.applyTheme();
    this.dark.addEventListener('change', () => this.applyTheme());

    workspace.onChange((change, remote) => {
      if (!remote) this.saver?.add(change);
      if (this.version && change.remove.includes(this.version.shown.file)) this.version = undefined;
      for (const item of change.put) if (item.text !== undefined) this.editorOf(item.id)?.setText(item.id, item.text);
      for (const id of change.remove) {
        this.closeTab(id);
        if (this.view.breaks[id]) this.debug.setLines(id, []);
      }
      // Typing changes only the text, which the tree and the tabs do not show.
      const shown = (i: Item): string => `${i.parent} ${i.name} ${i.solved ?? ''}`;
      const outline = change.put.filter((i) => this.outline.get(i.id) !== shown(i));
      for (const item of outline) this.outline.set(item.id, shown(item));
      for (const id of change.remove) this.outline.delete(id);
      if (outline.length || change.remove.length) {
        this.explorer.render();
        this.renderTabs();
      }
      this.checkSoon();
      if (this.panel.view === 'versions') this.refreshSoon();
    });

    addEventListener('keydown', (e) => this.key(e), true);
    addTaps();
    this.showSaved(db ? 'saved' : 'none');
    addEventListener('pagehide', () => void this.saver?.flush());
    document.addEventListener('visibilitychange', () => document.hidden && void this.saver?.flush());
  }

  private build(): void {
    const { root, view } = this;
    // A small window limits the sizes only while it is small, so the stylesheet does that.
    const drawSizes = (): void => {
      root.style.setProperty('--sidebar', `clamp(180px, ${view.sidebar}px, 50vw)`);
      root.style.setProperty('--panel', `clamp(90px, ${view.panel}px, 100vh - 220px)`);
    };
    const setSidebar = (size: number): void => {
      view.sidebar = Math.round(Math.min(Math.max(size, 180), innerWidth * 0.5));
      drawSizes();
      this.storeView();
    };
    const setPanel = (size: number): void => {
      view.panel = Math.round(Math.max(Math.min(size, innerHeight - 220), 90));
      drawSizes();
      this.storeView();
    };
    root.replaceChildren(
      h(
        'header',
        {},
        h(
          'div',
          { class: 'header-start' },
          iconButton('files', 'Show or hide the files', () => root.classList.toggle('files-open'), 'files-button'),
          logo(),
        ),
        h('button', { type: 'button', class: 'finder', 'aria-label': 'Find a file or a command', onclick: () => this.find() }, icon('search'), h('span', {}, 'Find a file or a command'), h('kbd', {}, isMac ? '⌘P' : 'Ctrl P')),
        h('div', { class: 'header-end' }, this.themeChoice, this.nextTheme, h('div', { class: 'keys' }, this.buildButton, this.stopButton, this.stepButton, this.runButton)),
      ),
      this.explorer.element,
      splitter({ label: 'Width of the file list', direction: 'vertical', get: () => view.sidebar, set: setSidebar, sign: 1 }),
      h('main', {}, h('div', { class: 'editor-top' }, this.tabBar, this.shareButton, this.bar), h('div', { class: 'stage' }, this.task.element, this.editorHost), splitter({ label: 'Height of the results', direction: 'horizontal', get: () => view.panel, set: setPanel, sign: -1 }), this.panel.element),
      h('footer', {}, this.statusText, this.cursorText, this.savedText),
      h('div', { class: 'shade', onclick: () => root.classList.remove('files-open') }),
    );
    drawSizes();
    // On a phone there is no room for both, so the task makes way for the code.
    this.editorHost.addEventListener('pointerdown', () => this.task.fold(true));
    this.editorHost.append(this.emptyEditor, this.enumEditor.element, this.labelEditor.element, this.tableEditor.element, this.formEditor.element, this.versionHost, this.debug.bar, ...this.windows.parts);
  }

  /** An enum file has a grid. A table file has a grid for its fields and the code editor for its methods. */
  private editorOf(id: string): CodeEditor | undefined {
    const kind = this.workspace.get(id)?.kind;
    if (kind === 'enum') return this.enumEditor;
    if (kind === 'label') return this.labelEditor;
    if (hasDesign(kind)) return this.codeOpen.has(id) ? this.tableCode : kind === 'form' ? this.formEditor : this.tableEditor;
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
        this.debug.edited(id);
        if (!hasDesign(item?.kind)) return this.workspace.setText(id, text);
        this.tableCode!.typed(text);
        this.workspace.setText(id, withCode(item!.text!, text));
      },
      cursor: (line, col) => {
        this.cursorLine = line;
        this.cursorText.textContent = `Line ${line}, column ${col}`;
      },
      toggleBreak: (id, line) => this.toggleBreak(id, line),
      breaksMoved: (id, lines) => this.debug.setLines(id, lines, true),
      suggest: async (id, offset) => this.language.suggest(this.sources(id), id, offset, await this.sqlOf(id)),
      hint: async (id, offset) => this.debug.withValue(id, this.codeOf(id), offset, (await this.language.look(this.sources(id), id, offset, 'hint')).hint),
      call: async (id, offset) => (await this.language.look(this.sources(id), id, offset, 'call')).call,
      same: async (id, offset) => (await this.language.look(this.sources(id), id, offset, 'same')).same ?? [],
      rename: (id, offset, to) => this.renameSymbol(id, offset, to),
      format: (text) => this.language.format(text),
      textOf: (id) => this.workspace.get(id)?.text ?? EXERCISE_LIST.flatMap(givenFile).find((f) => f.id === id)?.text,
      goTo: (id, line, col) => this.goTo(id, line, col),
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

  private create(kind: ItemKind, name: string, parent: string | null, isView = false): Item {
    const clean = name.trim();
    const item = this.workspace.create(kind, clean, parent, isView ? newViewText(clean) : newFileText(kind, clean));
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

  private goTo(file: string, line: number, col: number): void {
    const item = this.workspace.get(file);
    if (!item) return;
    if (hasDesign(item.kind)) this.openPart(item, line);
    this.open(file);
    this.editor?.goTo(line, col);
  }

  /** Changes many places at once. In the open file as an edit, so that Ctrl+Z works and the cursor stays. */
  private change(id: string, edits: Fix['edits']): void {
    const { editor } = this;
    if (id === this.view.active && editor?.apply) return editor.apply(edits);
    const text = this.workspace.get(id)?.text;
    if (text !== undefined) this.workspace.setText(id, [...edits].sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text));
  }

  private fix(d: Diagnostic, fix: Fix): void {
    const item = this.workspace.get(d.file);
    if (!item || item.fixed) return;
    this.goTo(d.file, d.line, d.col);
    // The next check brings a fix that fits the new text.
    if (this.checked.get(d.file) !== item.text) return this.checkSoon();
    this.change(d.file, fix.edits);
  }

  /** A button below the messages of a run. Says if the code has changed. */
  private improve(fix: Fix): boolean {
    const { ran } = this;
    const item = ran && this.workspace.get(ran.file);
    if (!item || item.fixed) return false;
    if (item.text !== ran.text) {
      showToast('The code has changed since this run. Run it again.');
      return false;
    }
    if (this.view.active !== ran.file) this.open(ran.file);
    this.change(ran.file, fix.edits);
    this.editor?.focus();
    return true;
  }

  /** F2 in the code. Gives back why it does not work. */
  private async renameSymbol(id: string, offset: number, to: string): Promise<string | undefined> {
    const files = this.sources(id);
    const result = await this.language.rename(files, id, to, offset);
    if (!result.ok) return result.reason;
    const exercise = exerciseOf(this.workspace.get(id));
    if (exercise && (result.isClass || result.uses.some((u) => u.file !== id))) return 'The exercise needs this name.';
    if (files.some((f) => this.workspace.get(f.id) && this.workspace.get(f.id)!.text !== f.text)) return 'The code has changed in the meantime. Try it again.';
    const uses = Map.groupBy(result.uses, (u) => u.file);
    for (const [file, places] of uses) this.change(file, places.map(({ start, end }) => ({ start, end, text: to })));
    // In F&O a class and its file have the same name.
    const file = result.isClass && files.find((f) => uses.has(f.id) && f.name.toLowerCase() === result.old.toLowerCase());
    if (file) this.workspace.rename(file.id, to);
    const count = result.uses.length;
    showToast(`Changed ${result.old} to ${to} in ${count === 1 ? 'one place' : `${count} places`}${uses.size > 1 ? ` of ${uses.size} files` : ''}`);
    return undefined;
  }

  /** A new name in the file list. The other files can still have the old one. */
  private renameItem(id: string, name: string): void {
    const { workspace } = this;
    const files = this.sources(id);
    const old = workspace.get(id)!;
    const item = workspace.rename(id, name);
    if (item.name === old.name || !isFile(item) || item.kind === 'sql' || !files.length) return;
    void this.language.rename(files, id, item.name).then((result) => {
      if (!result.ok || !result.uses.length) return;
      const uses = Map.groupBy(result.uses, (u) => u.file);
      showToast(`${uses.size === 1 ? 'One other file still says' : `${uses.size} other files still say`} ${old.name}`, {
        label: `Change it to ${item.name}`,
        run: () => {
          if (files.some((f) => uses.has(f.id) && workspace.get(f.id)?.text !== f.text)) return showToast('The code has changed in the meantime, so nothing was replaced');
          for (const [file, places] of uses) this.change(file, places.map(({ start, end }) => ({ start, end, text: item.name })));
        },
      });
    });
  }

  private remove(id: string): void {
    const gone = this.workspace.remove(id);
    const files = gone.filter(isFile).length;
    const inside = isFile(gone[0]) || !files ? '' : files === 1 ? ' with one file' : ` with ${files} files`;
    const folder = gone[0].kind === 'project' ? this.transfer.folder(id) : undefined;
    showToast(folder ? `Took ${gone[0].name} off the list. Its files stay in the folder ${folder.name}` : `Deleted ${gone[0].name}${inside}`, { label: 'Undo', run: () => this.undoDelete() });
  }

  /** Opens a project that has just come in. */
  private showProject(project: string): void {
    this.expanded.add(project);
    this.storeView();
    const first = Transfer.firstFile(this.workspace, project);
    if (first) this.open(first);
    else this.explorer.render();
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
    this.windows.fold();
    this.explorer.reveal(id);
    this.showActive();
  }

  private showActive(): void {
    const item = this.activeItem;
    this.storeView();
    this.renderTabs();
    this.explorer.render();
    this.renderBar(item);
    this.showTask();
    this.showSaved(this.saveState);
    if (item?.kind === 'table') this.dataView.choose(item.name);
    const shown = item?.kind === 'form' && readForm(splitTableFile(item.text!).design)?.table;
    if (shown) this.dataView.choose(shown);
    this.refreshPanel();
    if (!this.codeEditor) return;
    const { editor, version } = this;
    // The code of an old version is in the code editor too, but nobody can change it there.
    const isCode = version?.part === 'code' && (version.shown.kind === 'class' || version.shown.kind === 'sql' || version.shown.kind === 'text');
    const visible = version ? (isCode ? this.codeEditor.element : this.versionHost) : item ? editor!.element : this.emptyEditor;
    for (const each of [this.codeEditor.element, this.enumEditor.element, this.labelEditor.element, this.tableEditor.element, this.formEditor.element, this.versionHost, this.emptyEditor]) each.hidden = each !== visible;
    if (version) {
      const { shown, part } = version;
      if (isCode) {
        this.oldCode.add(`version-${shown.file}-${shown.at}`);
        this.codeEditor.show(`version-${shown.file}-${shown.at}`, shown.text, { readOnly: true, language: languageOf(shown.kind) });
      }
      else this.versionHost.replaceChildren(versionContent(shown, part, this.workspace.get(shown.file)?.text, (file, line) => `${this.workspace.get(file)?.name ?? 'a deleted file'}, line ${line}`));
    } else if (item) {
      editor!.show(item.id, item.text ?? '', { readOnly: item.fixed, language: languageOf(item.kind) });
      for (const id of this.oldCode) this.codeEditor.close(id);
      this.oldCode.clear();
      editor!.setErrors(item.id, this.errors.get(item.id) ?? []);
      this.debug.draw(item.id);
      this.checkSoon();
    } else {
      this.cursorText.textContent = '';
      const keys: [string, string][] = [['Find a file', isMac ? '⌘P' : 'Ctrl P'], ['Run', 'F5'], ['Build', isMac ? '⌘⇧B' : 'Ctrl Shift B'], ['All commands', 'F1']];
      const exercise = this.openExercise;
      this.emptyEditor.replaceChildren(
        h('h2', {}, 'No file is open'),
        h(
          'div',
          { class: 'empty-keys' },
          h('button', { type: 'button', class: 'key', onclick: () => this.explorer.startCreate('class') }, icon('class'), 'New class'),
          h('button', { type: 'button', class: 'key', onclick: () => void this.transfer.openFolder() }, icon('drive'), 'Open a folder'),
          h('button', { type: 'button', class: 'key', onclick: () => this.find() }, icon('search'), 'Find a file'),
          exercise && h('button', { type: 'button', class: 'key', onclick: () => this.open(exerciseFile(exercise)) }, icon('book'), 'Do an exercise'),
        ),
        h('dl', { class: 'shortcuts' }, ...keys.flatMap(([name, k]) => [h('dt', {}, name), h('dd', {}, h('kbd', {}, k))])),
      );
    }
    if (!this.runner.running) this.runButton.disabled = !item;
    this.stepButton.disabled = !this.canStep;
    this.buildButton.disabled = !item;
    this.shareButton.hidden = !item;
  }

  private closeTab(id: string): void {
    const { view } = this;
    const at = view.tabs.indexOf(id);
    this.codeEditor?.close(id);
    this.enumEditor.close(id);
    this.labelEditor.close(id);
    this.tableEditor.close(id);
    this.formEditor.close(id);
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
          icon(fileIcon(item)),
          h('span', {}, item.name, item.kind === 'sql' && h('span', { class: 'ending' }, '.sql')),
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
    const item = this.workspace.get(id);
    const exercise = exerciseOf(item);
    // Each exercise stands for itself. In the tree it has a title and not the name of its class.
    if (exercise) return [{ id, name: exercise.name, text: item!.text ?? '', kind: 'class' }, ...givenFile(exercise)];
    const project = this.workspace.projectOf(id);
    return project ? this.projectSources(project.id) : [];
  }

  private projectSources(project: string): SourceFile[] {
    // The engine knows the practice tables without the page, and an exercise uses only these.
    if (project === PRACTICE || project === EXERCISES) return [];
    return this.workspace.files(project).map((f) => ({ id: f.id, name: f.name, text: f.text ?? '', kind: f.kind as FileKind }));
  }

  /** What the scripts of the project have made, without the rows. Only scripts need it. */
  private async sqlOf(id: string): Promise<SqlStore | undefined> {
    const project = this.workspace.projectOf(id)?.id;
    if (!project || !this.workspace.files(project).some((f) => f.kind === 'sql')) return undefined;
    const sql = await this.rows.sql(project);
    return sql && withoutRows(sql);
  }

  private checkSoon(): void {
    // The answer to an older text would mark the wrong places.
    this.checkNumber++;
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => void this.check(), CHECK_DELAY);
  }

  private async check(): Promise<void> {
    const { active } = this.view;
    const number = ++this.checkNumber;
    const files = active ? this.sources(active) : [];
    const found = files.length ? await this.language.check(files, await this.sqlOf(active!)) : [];
    if (number !== this.checkNumber) return;
    this.checked = new Map(files.map((f) => [f.id, f.text]));
    this.showErrors(found);
  }

  /** Checks all files of the project and says so, as in Visual Studio. */
  private async buildProject(): Promise<void> {
    const { active } = this.view;
    if (!active || this.runner.running) return;
    void this.saver?.flush();
    const files = this.sources(active);
    const from = performance.now();
    const found = files.length ? await this.language.check(files, await this.sqlOf(active)) : [];
    this.checked = new Map(files.map((f) => [f.id, f.text]));
    this.showErrors(found);
    this.panel.built(this.workspace.projectOf(active)!.name, files.length || 1, found, performance.now() - from);
    this.statusText.textContent = found.length ? 'Build failed' : 'Build succeeded';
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

  /** Scripts run without the debugger. */
  private get canStep(): boolean {
    const kind = this.activeItem?.kind;
    return this.debug.isPaused || (!this.runner.running && kind !== undefined && hasClass(kind));
  }

  private step(go: Go): void {
    if (this.debug.isPaused || this.debug.isStepping) this.debug.go(go);
    else if (this.canStep && go !== 'out') this.run('step');
  }

  private toggleBreak(id: string, line: number): void {
    const item = this.workspace.get(id);
    if (item && hasClass(item.kind)) void this.debug.toggle(id, line);
  }

  private run(mode: RunMode = 'usual'): void {
    const { active } = this.view;
    if (this.debug.isPaused || this.debug.isStepping) return this.debug.go('run');
    if (!active || this.runner.running || this.started) return;
    // Run starts the file as it is now, so an old version must not stay in front of it.
    if (this.version) {
      this.version = undefined;
      this.showActive();
    }
    void this.saver?.flush();
    this.panel.start();
    this.panel.hasVariables(false);
    this.setRunning(true);
    void this.startRun(active, mode);
  }

  private async startRun(active: string, mode: RunMode): Promise<void> {
    const project = this.workspace.projectOf(active)!.id;
    const files = this.sources(active);
    const run = { sources: files, files: new Map(files.flatMap((f) => this.workspace.get(f.id) ?? []).map((i) => [i.id, i])), file: active, project, output: [] as LogItem[], count: 0 };
    this.started = run;
    this.ran = { file: active, text: files.find((f) => f.id === active)?.text ?? '' };
    if (hasFreshRows(project)) await this.rows.set(project, undefined, false);
    const data = await this.rows.of(project);
    const breaks = mode === 'plain' ? [] : this.debug.breaksIn(files);
    this.debug.start(files);
    this.runner.run(files, active, data, {
      log: (update) => {
        this.panel.log(update);
        run.output.length = Math.min(run.output.length, update.keep);
        run.output.push(...update.items.slice(0, Math.max(0, MAX_OUTPUT - update.keep)).map(shortened));
        run.count = update.keep + update.items.length + update.dropped;
      },
      ask: (question, stopped) => {
        if (question.kind !== 'form') return askQuestion(question, stopped);
        // What the form says goes to the Infolog. The variables come back when the program pauses again.
        if (this.panel.view === 'debug') {
          this.wantsVariables = true;
          this.panel.show('log', true);
        }
        return this.windows.show(question, stopped);
      },
      paused: (stop) => this.paused(stop),
      finished: (outcome, changes) => this.finished(outcome, changes),
    }, mode === 'step' || breaks.length || (mode !== 'plain' && files.some(hasBreakpoint)) ? { step: mode === 'step', breaks } : undefined);
  }

  /** The program stands at a line. Somebody looks at its variables and lets it go on. */
  private paused(stop: Stop): void {
    this.setRunning(false);
    this.runWord.textContent = 'Continue';
    this.stopButton.disabled = false;
    this.root.classList.add('paused');
    this.windows.hide();
    const isFirst = this.debug.paused(stop);
    this.stepButton.disabled = false;
    this.panel.hasVariables(true);
    // Later, somebody may rather watch the Infolog.
    if (isFirst || this.wantsVariables) this.panel.show('debug');
    this.wantsVariables = false;
    this.statusText.textContent = `Paused. ${this.debug.where}`;
  }

  private setRunning(running: boolean): void {
    clearTimeout(this.runTimer);
    this.runButton.disabled = running || !this.view.active;
    // The key stays down until the program ends.
    this.runButton.classList.toggle('down', running);
    this.stopButton.disabled = !running;
    this.stepButton.disabled = running || !this.canStep;
    // Most programs end at once. A word that flashes up for them only disturbs.
    if (running) this.runTimer = setTimeout(() => (this.root.classList.add('running'), (this.statusText.textContent = 'Running…')), 150);
    else this.root.classList.remove('running');
  }

  private finished(outcome: Outcome, changes?: StoredData): void {
    const stopHadFocus = document.activeElement === this.stopButton;
    this.setRunning(false);
    if (stopHadFocus) this.runButton.focus();
    this.windows.clear();
    this.root.classList.remove('paused');
    this.runWord.textContent = 'Run';
    const left = outcome.kind === 'failed' ? outcome.left : undefined;
    this.debug.ended(left);
    if (this.panel.view === 'debug') this.panel.show('log', true);
    this.panel.hasVariables(Boolean(left?.calls.some((c) => c.variables.length)));
    if (outcome.kind === 'errors') {
      this.checked = new Map([...(this.started?.files ?? [])].map(([id, item]) => [id, item.text ?? '']));
      this.showErrors(this.mergeErrors(outcome.diagnostics));
    }
    this.panel.finish(outcome, this.tableNames(changes), this.ran && this.workspace.get(this.ran.file)?.fixed);
    if (outcome.kind === 'failed' || outcome.kind === 'errors' || outcome.kind === 'lost') tap([14, 60, 14]);
    if (outcome.kind !== 'stopped' && outcome.kind !== 'lost') void this.judge();
    void this.keepResults(outcome, changes);
    const words = { done: 'Finished in', stopped: 'Stopped after', failed: 'Ended by an error after', lost: 'Lost after' };
    this.statusText.textContent = 'ms' in outcome ? `${words[outcome.kind]} ${duration(outcome.ms)}` : 'Not started';
  }

  /** The names of the changed tables as somebody wrote them. */
  private tableNames(changes?: StoredData): string[] {
    const keys = Object.keys(changes?.tables ?? {});
    const names = [...this.ownTables(), ...PRACTICE_NAMES, ...BUSINESS_NAMES];
    return keys.map((key) => names.find((n) => n.toLowerCase() === key) ?? 'DirPartyTable');
  }

  /** Saves the rows that the program left, and a version of each file it used. */
  private async keepResults(outcome: Outcome, changes?: StoredData): Promise<void> {
    const { started } = this;
    this.started = undefined;
    if (!started) return;
    const isKept = !hasFreshRows(started.project);
    try {
      if (changes?.files && isKept) this.takeFiles(started.project, changes.files);
      if (changes) await this.rows.merge(started.project, changes, isKept);
      if (changes && isKept) void this.transfer.saveRows(started.project);
      if (outcome.kind === 'done' && outcome.isClean) {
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

  /** Puts the text files that a program has written into its project. */
  private takeFiles(project: string, files: Record<string, string | null>): void {
    const { workspace } = this;
    const fresh: string[] = [];
    for (const [name, text] of Object.entries(files)) {
      const item = workspace.files(project).find((f) => f.kind === 'text' && f.name.toLowerCase() === name.toLowerCase());
      const clean = text?.replace(/\r\n?/g, '\n');
      if (clean === undefined) item && workspace.remove(item.id);
      else if (item) workspace.setText(item.id, clean);
      else fresh.push(workspace.create('text', name, project, clean).id);
    }
    if (fresh.length) showToast(`The program wrote ${list(fresh.map((id) => workspace.get(id)!.name))}`, { label: 'Open', run: () => this.open(fresh[0]) });
  }

  /** The run looks only at the files it needs. The errors of the others stay in the list. */
  private mergeErrors(fresh: Diagnostic[]): Diagnostic[] {
    const files = new Set(fresh.map((d) => d.file));
    return [...fresh, ...[...this.errors.values()].flat().filter((d) => !files.has(d.file))];
  }

  // ---- exercises

  /** The exercise that somebody can do next. */
  private get openExercise(): Exercise | undefined {
    return EXERCISE_LIST.find((e) => this.workspace.get(exerciseFile(e))?.solved === undefined);
  }

  private showTask(): void {
    const item = this.version ? undefined : this.activeItem;
    const exercise = exerciseOf(item);
    this.task.show(exercise && { exercise, number: EXERCISE_LIST.indexOf(exercise) + 1, count: EXERCISE_LIST.length, isSolved: item!.solved !== undefined, verdict: this.verdicts.get(item!.id) });
  }

  private nextExercise(step: number): void {
    const next = EXERCISE_LIST[EXERCISE_LIST.indexOf(exerciseOf(this.activeItem)!) + step];
    if (!next) return;
    // The answers are safe, so the tabs need not pile up.
    const before = this.view.active!;
    this.open(exerciseFile(next));
    this.closeTab(before);
    this.panel.clear();
    if (!this.runner.running) this.statusText.textContent = 'Ready';
  }

  private restartExercise(): void {
    const item = this.activeItem;
    const exercise = exerciseOf(item);
    if (!item || !exercise || item.text === exercise.starter) return;
    const before = item.text!;
    this.verdicts.delete(item.id);
    this.workspace.setText(item.id, exercise.starter);
    this.showTask();
    showToast('The first code is back', { label: 'Undo', run: () => this.workspace.setText(item.id, before) });
  }

  /** Looks closer at the answer that has just run. */
  private async judge(): Promise<void> {
    const { file, sources } = this.started ?? {};
    const exercise = file === undefined ? undefined : exerciseOf(this.workspace.get(file));
    if (!exercise) return;
    const verdict = await this.runner.judge(sources!, exercise.checks);
    if (!verdict) return;
    this.verdicts.set(file!, verdict);
    if (verdict.passed) this.workspace.solve(file!);
    if (this.runner.running || this.view.active !== file) return;
    this.panel.verdict(verdict.passed, verdict.passed ? 'Passed' : 'Not yet: look at the task');
    this.statusText.textContent = verdict.passed ? 'Passed' : 'Not yet';
    this.showTask();
    if (verdict.passed) tap([12, 50, 24]);
  }

  // ---- the line above the editor

  private renderBar(item: Item | undefined): void {
    const { version } = this;
    const choice = <T extends string>(label: string, options: [T, string][], chosen: T, choose: (value: T) => void): HTMLElement =>
      h('div', { class: 'choice', role: 'group', 'aria-label': label }, ...options.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(value === chosen), onclick: () => choose(value) }, text)));
    const button = (text: string, run: () => void, isPrimary = false): HTMLElement => h('button', { type: 'button', class: isPrimary ? 'key small strong' : 'key small', onclick: run }, text);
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
      if (hasDesign(item.kind)) {
        const [what, first] = item.kind === 'form' ? ['form', 'Design'] : [isViewFile(item.text) ? 'view' : 'table', 'Fields'];
        content.push(choice(`Part of the ${what}`, [['fields', first], ['methods', 'Methods']], this.codeOpen.has(item.id) ? 'methods' : 'fields', (part) => {
          this.windows.fold();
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
    for (const row of this.bar.querySelectorAll<HTMLElement>('.choice')) slidePlate(row.querySelector<HTMLElement>('[aria-pressed=true]')!, row.getAttribute('aria-label')!);
    if (focused) [...this.bar.querySelectorAll('button')].find((b) => b.textContent === focused)?.focus();
  }

  /** Chooses the grid or the code of a table or form, depending on where the line is. */
  private openPart(item: Item, line: number): void {
    if (line < designLines(item.text ?? '').settings - 1) this.codeOpen.add(item.id);
    else this.codeOpen.delete(item.id);
  }

  /** What somebody can choose as the type of a field. */
  /** The tables of the project of the open one, with the practice tables that it can extend, or with all of them. */
  private tableChoices(withPractice = false): TableChoice[] {
    const project = this.view.active && this.workspace.projectOf(this.view.active);
    const choices = (files: { name: string; kind?: string; text?: string }[]): TableChoice[] => files.flatMap((f) => {
      const design = f.kind === 'table' && readDesign(splitTableFile(f.text!).design);
      return design ? [{ name: f.name, design }] : [];
    });
    return [...choices(project ? this.workspace.files(project.id) : []), ...(withPractice ? choices(BUSINESS_TABLES) : []), ...choices(PRACTICE_TABLES).filter((t) => withPractice ? PRACTICE_NAMES.includes(t.name) || t.name === 'DirPartyTable' : relationOf(t.design))];
  }

  private makeBase(name: string): void {
    const project = this.workspace.projectOf(this.view.active!);
    const file = project && this.workspace.files(project.id).find((f) => f.kind === 'table' && f.name.toLowerCase() === name.toLowerCase());
    const { code, design: text } = splitTableFile(file?.text ?? '');
    const design = readDesign(text);
    if (!file || !design || design.extends || relationOf(design)) return;
    this.workspace.setText(file.id, writeTableFile(code, { ...design, fields: [{ name: RELATION, type: 'int64', label: '', mandatory: false }, ...design.fields] }));
    showToast(`${file.name} got the field ${RELATION}. It keeps to which table a row belongs.`);
  }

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
    this.workspace.setText(item.id, hasClass(version.kind) ? renameClass(version.text, version.name, item.name) : version.text);
    this.open(item.id);
    showToast(`Restored ${item.name} from ${timeOf(version.at)}`, { label: 'Undo', run: () => this.workspace.setText(item.id, before) });
  }

  // ---- rows

  /** The project whose rows the Data panel shows. */
  private get dataProject(): string {
    const project = this.view.active && this.workspace.projectOf(this.view.active);
    return project && project.id !== PRACTICE ? project.id : (this.workspace.projects[0]?.id ?? EXAMPLES);
  }

  private ownTables(): string[] {
    return this.workspace.files(this.dataProject).filter((f) => f.kind === 'table' && readDesign(splitTableFile(f.text!).design)?.type === 'Regular').map((f) => f.name);
  }

  private async tables(): Promise<{ label: string; names: string[] }[]> {
    const sqlNames = Object.values((await this.rows.sql(this.dataProject))?.tables ?? {}).map((t) => t.name);
    return [{ label: 'Tables of this project', names: this.ownTables() }, { label: 'Tables made with SQL', names: sqlNames }, { label: 'Practice tables', names: PRACTICE_NAMES }, { label: 'Stock, invoices, journals', names: BUSINESS_NAMES }];
  }

  private async resetRows(): Promise<void> {
    const project = this.dataProject;
    const isKept = !hasFreshRows(project);
    const before = await this.rows.reset(project);
    void this.transfer.saveRows(project);
    this.refreshPanel();
    showToast('The practice rows are back, and your own tables are empty', {
      label: 'Undo', run: () => void this.rows.set(project, before, isKept).then(() => (this.refreshPanel(), this.transfer.saveRows(project))),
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

  // ---- copies

  private copy(id: string): void {
    const { workspace } = this;
    const target = workspace.projects.find((p) => this.expanded.has(p.id)) ?? workspace.projects[0] ?? workspace.create('project', FIRST_PROJECT, null);
    // A file in a folder of an example needs the files next to it.
    const item = workspace.get(id)!;
    const folder = item.parent && workspace.get(item.parent)?.copyAs !== undefined ? item.parent : id;
    const copy = workspace.copy(folder, target.id);
    const given = exerciseOf(item)?.given;
    if (given && !workspace.files(target.id).some((f) => f.name.toLowerCase() === given.name.toLowerCase())) workspace.create('class', given.name, target.id, given.text);
    const files = workspace.tree(copy.id).filter(isFile);
    this.expanded.add(target.id);
    this.open(files.find((f) => f.name === item.copyAs)?.id ?? Transfer.firstFile(workspace, copy.id)!);
    this.editor?.focus();
    showToast(`Copied to ${target.name}`);
  }

  // ---- the rest

  private key(e: KeyboardEvent): void {
    const command = e.ctrlKey || e.metaKey;
    const only = command && !e.shiftKey && !e.altKey;
    const letter = e.key.toLowerCase();
    if (e.key === 'F5' && !command) {
      if (e.shiftKey) this.runner.stop();
      else this.run();
    } else if (e.key === 'F10' && !command && !e.altKey && !e.shiftKey) this.step('over');
    else if (e.key === 'F11' && !command && !e.altKey) this.step(e.shiftKey ? 'out' : 'into');
    else if (e.key === 'F9' && !command && !e.altKey && !e.shiftKey) this.breakAtCursor();
    else if (e.key === 'Enter' && command) this.run();
    else if (letter === 'b' && command && e.shiftKey) {
      press(this.buildButton);
      void this.buildProject();
    }
    else if (letter === 'p' && command && !e.altKey) this.find(e.shiftKey ? '> ' : '');
    else if (e.key === 'F1') this.find('> ');
    else if (letter === 's' && only) void this.saveNow();
    else if (letter === 'o' && only) void this.transfer.openFolder();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private breakAtCursor(): void {
    const { activeItem: item } = this;
    if (item && this.editor?.setBreaks) this.toggleBreak(item.id, this.cursorLine);
  }

  /** The text that the code editor shows. A table file has its fields behind the code. */
  private codeOf(id: string): string {
    return this.workspace.get(id)?.text ?? '';
  }

  /** The field for files and commands. */
  private find(start = ''): void {
    this.root.classList.remove('files-open');
    showPalette({ files: () => this.allFiles(), commands: () => this.commands() }, start);
  }

  private allFiles(): PaletteItem[] {
    const { workspace, view } = this;
    const files = [...workspace.projects, ...workspace.fixedProjects].flatMap((p) => workspace.files(p.id));
    const rank = (f: Item): number => (view.tabs.includes(f.id) ? 0 : 1);
    return files.sort((a, b) => rank(a) - rank(b)).map((f) => ({
      label: f.kind === 'sql' ? `${f.name}.sql` : f.name, detail: workspace.path(f.id).slice(0, -1).join(' / '), icon: fileIcon(f), run: () => (this.open(f.id), this.editor?.focus()),
    }));
  }

  private commands(): PaletteItem[] {
    const ctrl = isMac ? '⌘' : 'Ctrl+';
    const project = this.ownProject;
    const fresh = (label: string, kind: ItemKind): PaletteItem => ({ label, icon: kind, run: () => this.explorer.startCreate(kind) });
    const views: [PanelView, string][] = [['log', 'Infolog'], ['errors', 'Error List'], ['data', 'Data'], ['versions', 'Versions']];
    return [
      { label: 'Run the open file', icon: 'play', keys: 'F5', run: () => this.run() },
      { label: 'Stop the program', icon: 'stop', keys: 'Shift+F5', run: () => this.runner.stop() },
      ...(this.debug.isPaused
        ? ([['over', 'Step over', 'F10'], ['into', 'Step into', 'F11'], ['out', 'Step out', 'Shift+F11']] as const).map(([go, label, keys]): PaletteItem => ({ label, icon: go, keys, run: () => this.debug.go(go) }))
        : [{ label: 'Run step by step', icon: 'over', keys: 'F10', run: () => this.step('over') } as const]),
      { label: 'Set or remove a breakpoint', icon: 'pin', keys: 'F9', run: () => this.breakAtCursor() },
      ...(this.debug.hasBreaks() ? [{ label: 'Remove all breakpoints', icon: 'pin', run: () => this.debug.removeAll() }, { label: 'Run without breakpoints', icon: 'play', run: () => this.run('plain') }] as const : []),
      ...(this.openExercise ? [{ label: 'Do the next exercise', icon: 'book', run: () => this.open(exerciseFile(this.openExercise!)) } as const] : []),
      { label: 'Build the project', icon: 'build', keys: `${ctrl}Shift+B`, run: () => void this.buildProject() },
      { label: 'Put the code in order', icon: 'wand', keys: 'Shift+Alt+F', run: () => (this.editor?.focus(), this.editor?.format?.()) },
      fresh('New class', 'class'), fresh('New enum', 'enum'), fresh('New table', 'table'), { label: 'New view', icon: 'view', run: () => this.explorer.startCreate('table', undefined, true) }, fresh('New form', 'form'), fresh('New label file', 'label'), fresh('New SQL script', 'sql'), fresh('New text file', 'text'), fresh('New folder', 'folder'), fresh('New project', 'project'),
      { label: 'Open a folder of this computer', icon: 'drive', keys: `${ctrl}O`, run: () => void this.transfer.openFolder() },
      { label: 'Upload a .zip file', icon: 'upload', run: () => this.transfer.upload() },
      { label: 'Bring in F&O files (.xml)', icon: 'upload', run: () => this.transfer.importModel() },
      ...(project ? this.transfer.menu(project.id).map(({ label, icon: sign, run }): PaletteItem => ({ label, icon: sign, run })) : []),
      ...(this.activeItem ? [{ label: 'Copy a link to the open file', icon: 'link', run: () => void this.links.shareFile(this.view.active!) } as const] : []),
      ...(project ? [{ label: `Copy a link to the project ${project.name}`, icon: 'link', run: () => void this.links.shareProject(project.id) } as const] : []),
      ...(this.install ? [{ label: 'Install XFORGE++ as an app', icon: 'download', run: this.install } as const] : []),
      { label: 'Save now', icon: 'check', keys: `${ctrl}S`, run: () => void this.saveNow() },
      ...views.map(([view, name]): PaletteItem => ({ label: `Show ${name}`, icon: 'table', run: () => this.panel.show(view) })),
      ...THEMES.filter(({ theme }) => theme !== this.theme).map(({ theme, name, sign }): PaletteItem => ({ label: `Use the ${name.toLowerCase()} theme`, icon: sign, run: () => this.useTheme(theme) })),
      ...(this.view.active ? [{ label: 'Close the open file', icon: 'close', run: () => this.closeTab(this.view.active!) } as const] : []),
    ];
  }

  /** The project that somebody works in, unless it comes with the playground. */
  private get ownProject(): Item | undefined {
    const project = this.view.active === undefined ? undefined : this.workspace.projectOf(this.view.active);
    return project?.fixed ? undefined : project;
  }

  private async saveNow(): Promise<void> {
    await this.saver?.flush();
    const project = this.ownProject;
    if (!project || (await this.transfer.saveNow(project.id))) return;
    showToast(`${project.name} is saved in this browser`, canOpenFolders() ? { label: 'Save on this computer', run: () => void this.transfer.saveInFolder(project.id) } : { label: 'Download as .zip', run: () => void this.transfer.download(project.id) });
  }

  private savedMenu(): void {
    const project = this.ownProject;
    if (!project) return;
    const folder = this.transfer.folder(project.id);
    if (folder && folder.status !== 'connected') void this.transfer.connect(project.id);
    else showMenuAt(this.transfer.menu(project.id), this.savedText);
  }

  /** Where the open project is saved, and if that works. */
  private showSaved(state: 'saving' | 'saved' | 'failed' | 'none'): void {
    this.saveState = state;
    const project = this.ownProject;
    const folder = project && this.transfer.folder(project.id);
    const problem = state === 'failed' ? 'Not saved: the browser refuses to store the files' : state === 'none' ? 'Not saved: this browser window does not store files' : undefined;
    const [text, title] =
      folder?.status === 'connected' ? [`Saved in the folder ${folder.name}`, 'What to do with the folder']
      : folder ? [folder.status === 'lost' ? `Cannot find the folder ${folder.name}` : `Reconnect the folder ${folder.name}`, 'The browser asks for your permission again after the page was closed']
      : [problem ?? (state === 'saving' ? 'Saving…' : 'Saved in this browser'), 'Save the project somewhere else'];
    this.savedText.replaceChildren(icon('drive'), text);
    this.savedText.title = project ? title : '';
    this.savedText.disabled = !project;
    this.savedText.classList.toggle('problem', folder ? folder.status !== 'connected' : problem !== undefined);
  }

  private get theme(): Theme {
    if (this.view.theme !== 'system') return this.view.theme;
    return this.dark.matches ? 'dark' : 'light';
  }

  private get themeAfter(): Theme {
    return THEMES[(THEMES.findIndex(({ theme }) => theme === this.theme) + 1) % THEMES.length].theme;
  }

  private useTheme(theme: Theme): void {
    this.view.theme = theme;
    this.storeView();
    this.applyTheme();
  }

  private applyTheme(): void {
    const { theme } = this;
    const page = document.documentElement;
    // All colours change at once, also those that fade when the mouse is on them.
    page.classList.add('no-fade');
    page.dataset.theme = theme;
    setTimeout(() => page.classList.remove('no-fade'), 60);
    for (const input of this.themeChoice.querySelectorAll('input')) input.checked = input.value === theme;
    const nameOf = (one: Theme): string => THEMES.find((t) => t.theme === one)!.name.toLowerCase();
    this.nextTheme.dataset.choice = theme;
    this.nextTheme.title = this.nextTheme.ariaLabel = `Change from the ${nameOf(theme)} to the ${nameOf(this.themeAfter)} theme`;
    // The browser of a phone paints its own bar in this colour.
    document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = getComputedStyle(page).getPropertyValue('--body').trim();
    this.codeEditor?.setTheme(theme);
  }
}
