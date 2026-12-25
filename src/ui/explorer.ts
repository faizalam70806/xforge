// The tree of projects, folders and files.

import { isViewFile } from '../engine/tables.ts';
import { isBound, NameProblem, isFile, type Item, type ItemKind, type Workspace } from '../store/workspace.ts';
import { h, icon, iconButton, type IconName } from './dom.ts';
import { choosePlace, showMenu, showMenuAt, type MenuEntry } from './overlay.ts';

export interface ExplorerHost {
  workspace: Workspace;
  expanded: Set<string>;
  open(id: string, line?: number): void;
  activeFile(): string | undefined;
  /** How many errors a file has. */
  errors(id: string): number;
  create(kind: ItemKind, name: string, parent: string | null, isView?: boolean): Item;
  /** Throws a NameProblem when the name does not work. */
  rename(id: string, name: string): void;
  remove(id: string): void;
  undoDelete(): void;
  /** Copies a file or folder that comes with the playground into a project of the person. */
  copy(id: string): void;
  /** The folder on the computer that holds a project. */
  folder(project: string): { name: string; status: 'connected' | 'waiting' | 'lost' } | undefined;
  connect(project: string): void;
  /** Makes a link to a file or a project. */
  share(item: Item): void;
  /** What somebody can do with a whole project. */
  projectMenu(project: string): MenuEntry[];
  openFolder(): void;
  upload(): void;
  importModel(): void;
  /** The set of open folders has changed. */
  viewChanged(): void;
}

type Editing = { id: string } | { kind: ItemKind; parent: string | null; isView?: boolean };

/** A view is a table file, but it looks different. */
export const fileIcon = ({ kind, text }: Pick<Item, 'kind' | 'text'>): IconName => (kind === 'table' && isViewFile(text) ? 'view' : ICON[kind]);

const ICON: Record<ItemKind, IconName> = { project: 'project', folder: 'folder', class: 'class', enum: 'enum', table: 'table', form: 'form', label: 'label', sql: 'sql', text: 'text' };
const FIRST_NAME: Record<ItemKind, string> = { project: 'New project', folder: 'New folder', class: 'NewClass', enum: 'NewEnum', table: 'NewTable', form: 'NewForm', label: 'Texts', sql: 'Query', text: 'data.csv' };

export class Explorer {
  readonly element: HTMLElement;
  private readonly host: ExplorerHost;
  private readonly tree: HTMLElement;
  private readonly searchBox: HTMLInputElement;
  private selected: string | undefined;
  private editing: Editing | undefined;
  private drawnEditing: Editing | undefined;

  constructor(host: ExplorerHost) {
    this.host = host;
    this.searchBox = h('input', { type: 'search', placeholder: 'Search files and code', 'aria-label': 'Search files and code', oninput: () => this.render() });
    this.searchBox.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') this.tree.querySelector<HTMLElement>('[role=treeitem]')?.focus();
      else if (e.key === 'Escape') this.clearSearch();
      else return;
      e.preventDefault();
    });
    this.tree = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Projects and files' });
    this.tree.addEventListener('keydown', (e) => this.key(e));
    this.tree.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const row = (e.target as Element).closest<HTMLElement>('[data-id]');
      const item = row && host.workspace.get(row.dataset.id!);
      if (item) this.selected = item.id;
      const entries = item ? this.itemMenu(item) : this.newMenu();
      if (entries.length) showMenu(entries, e.clientX, e.clientY);
    });
    const add = iconButton('plus', 'New class, enum, table, folder or project', () => showMenuAt(this.newMenu(), add));
    this.element = h(
      'nav',
      { class: 'explorer', 'aria-label': 'Files' },
      h('div', { class: 'explorer-head' }, h('div', { class: 'search' }, icon('search'), this.searchBox), add),
      this.tree,
      h(
        'p',
        { class: 'legal' },
        'A learning tool. It is not Microsoft’s compiler and not affiliated with Microsoft. Code that runs here must still be compiled in F&O.',
      ),
    );
  }

  /** Shows a button under the files while the browser can install the page. */
  offerInstall(install: (() => void) | undefined): void {
    this.element.querySelector('.install')?.remove();
    if (install) this.element.lastElementChild!.before(h('button', { type: 'button', class: 'key install', onclick: install }, icon('download'), h('span', {}, 'Install as an app')));
  }

  private clearSearch(): void {
    this.searchBox.value = '';
    this.render();
  }

  // ---- drawing

  render(): void {
    // Drawing again would throw away the name somebody is typing.
    if (this.editing && this.editing === this.drawnEditing) return;
    this.drawnEditing = this.editing;
    const focused = this.tree.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id
      : undefined;
    const { host } = this;
    const { workspace } = host;
    const rows: HTMLElement[] = [];
    if (this.searchBox.value.trim() && !this.editing) {
      const hits = workspace.search(this.searchBox.value);
      for (const hit of hits) rows.push(this.row(hit.item, 0, hit));
      if (!hits.length) rows.push(h('p', { class: 'tree-empty' }, 'No file, folder or line of code matches.'));
    } else {
      const { editing } = this;
      const creating = editing && 'kind' in editing ? editing : undefined;
      if (creating?.parent === null) rows.push(this.nameRow(creating.kind, FIRST_NAME.project, 0));
      const add = (item: Item, level: number): void => {
        rows.push(editing && 'id' in editing && editing.id === item.id ? this.nameRow(item.kind, item.name, level) : this.row(item, level));
        if (creating?.parent === item.id) rows.push(this.nameRow(creating.kind, workspace.freeName(creating.kind, FIRST_NAME[creating.kind], item.id), level + 1));
        if (this.isOpen(item)) for (const child of workspace.children(item.id)) add(child, level + 1);
      };
      for (const project of workspace.projects) add(project, 0);
      if (!rows.length) {
        rows.push(
          h('p', { class: 'tree-empty' }, 'There is no project yet.'),
          h('button', { type: 'button', class: 'key tree-start', onclick: () => this.startCreate('project') }, 'Create a project'),
          h('button', { type: 'button', class: 'key tree-start', onclick: () => host.openFolder() }, 'Open a folder'),
        );
      }
      for (const project of workspace.fixedProjects) add(project, 0);
    }
    this.tree.replaceChildren(...rows);

    const input = this.tree.querySelector<HTMLInputElement>('.name-input');
    if (input) {
      input.focus();
      input.select();
      return;
    }
    // One row can be reached with Tab, the arrow keys go to the others.
    const items = [...this.tree.querySelectorAll<HTMLElement>('[role=treeitem]')];
    const current = items.find((r) => r.dataset.id === (focused ?? this.selected)) ?? items.find((r) => r.classList.contains('active')) ?? items[0];
    if (current) current.tabIndex = 0;
    if (focused) current?.focus();
  }

  private isOpen(item: Item): boolean {
    return !isFile(item) && this.host.expanded.has(item.id);
  }

  private row(item: Item, level: number, hit?: { line?: number; excerpt?: string }): HTMLElement {
    const { host } = this;
    const folder = !isFile(item);
    const errors = folder ? 0 : host.errors(item.id);
    const path = host.workspace.path(item.id);
    const linked = item.kind === 'project' ? host.folder(item.id) : undefined;
    const row = h(
      'div',
      {
        class: `row${item.id === host.activeFile() ? ' active' : ''}${errors ? ' has-errors' : ''}${item.fixed ? ' fixed' : ''}`,
        role: 'treeitem',
        tabindex: -1,
        draggable: item.kind !== 'project' && !isBound(item),
        'data-id': item.id,
        'aria-level': level + 1,
        'aria-expanded': folder && !hit ? String(this.isOpen(item)) : undefined,
        'aria-selected': String(item.id === host.activeFile()),
        style: `--level: ${level}`,
        title: linked ? `Saved in the folder ${linked.name}` : path.join(' / '),
        onclick: (e: MouseEvent) => {
          if ((e.target as Element).closest('button')) return;
          this.activate(item, hit?.line);
        },
      },
      hit ? undefined : h('span', { class: 'twist' }, folder && icon('chevron')),
      icon(item.fixed && item.kind === 'project' ? 'book' : linked ? 'drive' : fileIcon(item)),
      h('span', { class: 'row-name' }, item.name, item.kind === 'sql' && h('span', { class: 'ending' }, '.sql'), hit?.excerpt !== undefined && h('span', { class: 'excerpt' }, `${hit.line}: ${hit.excerpt}`)),
      item.kind === 'project' && this.solved(item.id),
      item.solved !== undefined && h('span', { class: 'solved', role: 'img', 'aria-label': 'Solved', title: 'Solved' }, icon('check')),
      linked && linked.status !== 'connected' && iconButton('unplugged', linked.status === 'lost' ? `Cannot find the folder ${linked.name}. Try again` : `Reconnect the folder ${linked.name}`, () => host.connect(item.id), 'row-link'),
      errors > 0 && h('span', { class: 'count', title: `${errors} ${errors === 1 ? 'error' : 'errors'}` }, String(errors)),
      this.itemMenu(item).length > 0 && iconButton('more', `More for ${item.name}`, (e) => showMenuAt(this.itemMenu(item), e.currentTarget as Element), 'row-more'),
    );
    row.querySelector<HTMLElement>('.row-more')?.setAttribute('tabindex', '-1');
    this.makeDraggable(row, item);
    return row;
  }

  /** How many exercises of a project are solved. */
  private solved(project: string): HTMLElement | undefined {
    const tasks = this.host.workspace.children(project).filter((i) => i.task !== undefined);
    const done = tasks.filter((i) => i.solved !== undefined).length;
    return tasks.length ? h('span', { class: 'row-note' }, `${done} of ${tasks.length}`) : undefined;
  }

  private makeDraggable(row: HTMLElement, item: Item): void {
    const { workspace } = this.host;
    const TYPE = 'application/x-xpp-item';
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer!.setData(TYPE, item.id);
      e.dataTransfer!.effectAllowed = 'move';
      dragged = item.id;
    });
    row.addEventListener('dragend', () => (dragged = undefined));
    // A file stands for the folder it is in.
    const place = isFile(item) ? item.parent! : item.id;
    row.addEventListener('dragover', (e) => {
      if (!dragged || !workspace.canMove(dragged, place)) return;
      e.preventDefault();
      row.classList.add('drop');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop');
      if (dragged) this.moveTo(dragged, place);
    });
  }

  private nameRow(kind: ItemKind, name: string, level: number): HTMLElement {
    const problem = h('span', { class: 'name-problem', role: 'alert' });
    const input = h('input', { class: 'name-input', value: name, 'aria-label': 'Name', spellcheck: 'false', autocomplete: 'off', maxlength: 80 });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      const { editing } = this;
      if (!editing) return;
      if (save) {
        try {
          if ('id' in editing) this.host.rename(editing.id, input.value);
          else {
            this.host.workspace.checkName(editing.kind, input.value, editing.parent);
            done = true;
            this.editing = undefined;
            this.selected = this.host.create(editing.kind, input.value, editing.parent, editing.isView).id;
          }
        } catch (e) {
          if (!(e instanceof NameProblem)) throw e;
          problem.textContent = e.message;
          return;
        }
      }
      done = true;
      this.editing = undefined;
      this.render();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        // The editor gets the focus now, and must not get the key as well.
        e.preventDefault();
        finish(true);
      }
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('input', () => (problem.textContent = ''));
    input.addEventListener('blur', () => {
      finish(true);
      // A name that does not work is dropped when somebody goes on with something else.
      finish(false);
    });
    return h('div', { class: 'row editing', style: `--level: ${level}` }, h('span', { class: 'twist' }), icon(ICON[kind]), h('span', { class: 'row-name' }, input, problem));
  }

  // ---- actions

  private activate(item: Item, line?: number): void {
    this.selected = item.id;
    if (isFile(item)) return this.host.open(item.id, line);
    if (this.searchBox.value) {
      this.reveal(item.id);
      this.host.expanded.add(item.id);
      this.clearSearch();
    } else if (!this.host.expanded.delete(item.id)) {
      this.host.expanded.add(item.id);
    }
    this.host.viewChanged();
    this.render();
  }

  /** Opens the folders around an item. */
  reveal(id: string): void {
    for (let item = this.host.workspace.get(id); item?.parent; item = this.host.workspace.get(item.parent)) this.host.expanded.add(item.parent);
  }

  startCreate(kind: ItemKind, inside?: string, isView = false): void {
    const { workspace, expanded } = this.host;
    this.searchBox.value = '';
    let parent: string | null = null;
    if (kind !== 'project') {
      const near = workspace.get(inside ?? this.selected ?? this.host.activeFile() ?? '');
      const place = near && !isBound(near) ? near : workspace.projects[0];
      if (!place) return this.startCreate('project');
      parent = isFile(place) ? place.parent! : place.id;
      expanded.add(parent);
      this.reveal(parent);
    }
    this.editing = { kind, parent, isView };
    this.render();
  }

  private startRename(id: string): void {
    this.searchBox.value = '';
    this.reveal(id);
    this.editing = { id };
    this.render();
  }

  private moveTo(id: string, place: string): void {
    try {
      this.host.expanded.add(place);
      this.host.workspace.move(id, place);
    } catch (e) {
      if (!(e instanceof NameProblem)) throw e;
      alert(e.message);
    }
  }

  private async askMove(item: Item): Promise<void> {
    const { workspace } = this.host;
    const places = workspace.projects
      .flatMap((p) => workspace.tree(p.id))
      .filter((i) => workspace.canMove(item.id, i.id))
      .map((i) => ({ id: i.id, label: workspace.path(i.id).join(' / ') }));
    const place = await choosePlace(`Move ${item.name} to`, places, 'Move');
    if (place) this.moveTo(item.id, place);
  }

  private newMenu(inside?: string): MenuEntry[] {
    return [
      { label: 'New class', icon: 'class', run: () => this.startCreate('class', inside) },
      { label: 'New enum', icon: 'enum', run: () => this.startCreate('enum', inside) },
      { label: 'New table', icon: 'table', run: () => this.startCreate('table', inside) },
      { label: 'New view', icon: 'view', run: () => this.startCreate('table', inside, true) },
      { label: 'New form', icon: 'form', run: () => this.startCreate('form', inside) },
      { label: 'New label file', icon: 'label', run: () => this.startCreate('label', inside) },
      { label: 'New SQL script', icon: 'sql', run: () => this.startCreate('sql', inside) },
      { label: 'New text file', icon: 'text', run: () => this.startCreate('text', inside) },
      { label: 'New folder', icon: 'folder', run: () => this.startCreate('folder', inside) },
      ...(inside === undefined
        ? [
            { label: 'New project', icon: 'project', run: () => this.startCreate('project') } as const,
            { label: 'Open a folder…', icon: 'drive', keys: 'Ctrl+O', run: () => this.host.openFolder() } as const,
            { label: 'Upload a .zip…', icon: 'upload', run: () => this.host.upload() } as const,
            { label: 'Bring in F&O files…', icon: 'upload', run: () => this.host.importModel() } as const,
          ]
        : []),
    ];
  }

  private itemMenu(item: Item): MenuEntry[] {
    const { workspace } = this.host;
    if (isBound(item)) {
      return [
        ...(isFile(item) ? [{ label: 'Open', run: () => this.host.open(item.id) }] : []),
        ...(item.copyAs !== undefined ? [{ label: 'Copy to my files', run: () => this.host.copy(item.id) }] : []),
        ...(isFile(item) && item.copyAs !== undefined ? [{ label: 'Copy a link', run: () => this.host.share(item) }] : []),
      ];
    }
    const movable = item.kind !== 'project' && workspace.projects.flatMap((p) => workspace.tree(p.id)).some((i) => workspace.canMove(item.id, i.id));
    return [
      ...(isFile(item) ? [{ label: 'Open', run: () => this.host.open(item.id) }] : this.newMenu(item.id)),
      { label: 'Rename', keys: 'F2', run: () => this.startRename(item.id) },
      ...(item.kind === 'project' ? [] : [{ label: 'Move to…', disabled: !movable, run: () => void this.askMove(item) }]),
      ...(item.kind === 'folder' ? [] : [{ label: 'Copy a link', run: () => this.host.share(item) }]),
      ...(item.kind === 'project' ? this.host.projectMenu(item.id) : []),
      { label: item.kind === 'project' && this.host.folder(item.id) ? 'Take off the list' : 'Delete', keys: 'Del', run: () => this.host.remove(item.id) },
    ];
  }

  private key(e: KeyboardEvent): void {
    const row = (e.target as Element).closest<HTMLElement>('[role=treeitem]');
    if (!row || e.target !== row) return;
    const { workspace, expanded } = this.host;
    const item = workspace.get(row.dataset.id!);
    if (!item) return;
    const rows = [...this.tree.querySelectorAll<HTMLElement>('[role=treeitem]')];
    const at = rows.indexOf(row);
    const go = (target?: HTMLElement): void => {
      if (!target) return;
      row.tabIndex = -1;
      target.tabIndex = 0;
      target.focus();
      this.selected = target.dataset.id;
    };
    const toggle = (open: boolean): void => {
      if (open) expanded.add(item.id);
      else expanded.delete(item.id);
      this.host.viewChanged();
      this.render();
    };
    if (e.key === 'ArrowDown') go(rows[at + 1]);
    else if (e.key === 'ArrowUp') go(rows[at - 1]);
    else if (e.key === 'Home') go(rows[0]);
    else if (e.key === 'End') go(rows.at(-1));
    else if (e.key === 'ArrowRight' && !isFile(item)) {
      if (this.isOpen(item)) go(rows[at + 1]);
      else toggle(true);
    } else if (e.key === 'ArrowLeft') {
      if (this.isOpen(item)) toggle(false);
      else go(rows.find((r) => r.dataset.id === item.parent));
    } else if (e.key === 'Enter' || e.key === ' ') this.activate(item);
    else if (e.key === 'F2' && !item.fixed) this.startRename(item.id);
    else if (e.key === 'Delete' && !item.fixed) this.host.remove(item.id);
    else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) this.host.undoDelete();
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) showMenuAt(this.itemMenu(item), row);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}

/** The item that is being dragged. A browser hides the data of a drag until the drop. */
let dragged: string | undefined;
