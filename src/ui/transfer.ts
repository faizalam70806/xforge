// How projects come in and go out: folders of the computer, .zip files, and what somebody drops on the page.

import { addProject, ENDINGS, projectEntries, ROWS } from '../store/archive.ts';
import type { Database } from '../store/db.ts';
import { addModel, looksLikeFo, readModel, writeModel, type FoFile } from '../store/fo-files.ts';
import type { SyncReport } from '../store/folder.ts';
import { canOpenFolders, FolderLinks, FolderProblem, pick, type LinkStatus } from '../store/folder-links.ts';
import type { ProjectRows } from '../store/rows.ts';
import type { Versions } from '../store/versions.ts';
import { isFile, NameProblem, type FileKind, type Workspace } from '../store/workspace.ts';
import { readZip, writeZip, ZipProblem, type Entry } from '../store/zip.ts';
import { h, icon } from './dom.ts';
import { showReport, showToast, type MenuEntry } from './overlay.ts';

export interface TransferHost {
  workspace: Workspace;
  rows: ProjectRows;
  versions: Versions;
  db: Database | undefined;
  /** Stores the files in the browser. */
  save(): Promise<boolean>;
  /** A project came in and wants to be seen. */
  opened(project: string): void;
  /** What the tree and the status line say about a folder is another thing now. */
  changed(): void;
  undoDelete(): void;
  /** Where a file goes that somebody drops on the page. */
  target(): string;
  openFile(id: string): void;
}

/** A model of somebody has some hundreds of files. The ones of Microsoft have many thousands. */
const MAX_MODEL_FILES = 5_000;

const list = (names: string[]): string => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(names.length === 2 ? ' and ' : ', '));

/** The files of a model of F&O in a folder, or nothing when it is no model. */
async function modelFiles(top: FileSystemDirectoryHandle): Promise<Entry[] | undefined> {
  const found: { path: string; handle: FileSystemFileHandle }[] = [];
  let isModel = false;
  const look = async (folder: FileSystemDirectoryHandle, path: string, depth: number): Promise<void> => {
    for await (const handle of folder.values()) {
      const inside = `${path}/${handle.name}`;
      if (handle.kind === 'directory') {
        if (/^Ax(Class|Enum|Table)$/.test(handle.name)) isModel = true;
        if (depth < 6 && !handle.name.startsWith('.') && !/^(node_modules|bin|Reports|Resources)$/.test(handle.name)) await look(handle as FileSystemDirectoryHandle, inside, depth + 1);
      } else if (/\.(xml|label\.txt)$/i.test(handle.name)) {
        found.push({ path: inside, handle: handle as FileSystemFileHandle });
        if (found.length > MAX_MODEL_FILES) throw new ZipProblem('This folder has too many XML files. Choose the folder of one model');
      }
    }
  };
  await look(top, top.name, 0);
  if (!isModel) return undefined;
  return Promise.all(found.map(async ({ path, handle }) => ({ path, bytes: new Uint8Array(await (await handle.getFile()).arrayBuffer()) })));
}

export class Transfer {
  private readonly host: TransferHost;
  private readonly links: FolderLinks;

  constructor(host: TransferHost) {
    this.host = host;
    this.links = new FolderLinks(host.workspace, host.db, {
      save: () => host.save(),
      changed: () => host.changed(),
      synced: (project, report) => void this.synced(project, report),
      failed: (_, problem) => showToast(problem),
    });
    host.workspace.onChange((change, remote) => {
      // The tab in which somebody typed also writes into the folder.
      if (remote) return;
      const projects = change.remove.length ? host.workspace.projects : change.put.flatMap((item) => host.workspace.projectOf(item.id) ?? []);
      for (const id of new Set(projects.map((p) => p.id))) this.links.soon(id);
    });
    this.makeDropZone();
  }

  load(): Promise<void> {
    return this.links.load();
  }

  folder(project: string): { name: string; status: LinkStatus } | undefined {
    return this.links.status(project);
  }

  // ---- folders

  private async attempt(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (e) {
      if (!(e instanceof FolderProblem || e instanceof ZipProblem)) console.error(e);
      showToast(e instanceof FolderProblem || e instanceof ZipProblem ? e.message : 'The browser could not do this. Your files are as they were');
    }
  }

  openFolder(dropped?: FileSystemDirectoryHandle): Promise<void> {
    return this.attempt(async () => {
      if (!canOpenFolders() && !dropped) return this.importFolder();
      const handle = dropped ?? (await pick());
      if (!handle) return;
      // The files of F&O are XML. The page brings them in, but does not write into a model.
      const model = await modelFiles(handle);
      if (model) return this.addModel(model, handle.name);
      const project = await this.links.open(handle);
      if (project === undefined) return;
      this.host.rows.forget(project);
      this.host.opened(project);
      showToast(`Opened the folder ${this.folder(project)!.name}. What you write is saved there`);
    });
  }

  /** Firefox and Safari can read a folder once, but cannot write into it. */
  private importFolder(): void {
    const input = h('input', { type: 'file', webkitdirectory: true, multiple: true });
    input.addEventListener('change', () => void this.attempt(async () => {
      const wanted = [...(input.files ?? [])].filter((f) => f.name === ROWS || ENDINGS.some(([end]) => f.name.toLowerCase().endsWith(end)));
      const entries = await Promise.all(wanted.map(async (f): Promise<Entry> => ({ path: f.webkitRelativePath, bytes: new Uint8Array(await f.arrayBuffer()) })));
      await this.add(entries, 'Project', 'This folder');
    }));
    input.click();
  }

  saveInFolder(project: string): Promise<void> {
    return this.attempt(async () => {
      const { rows, workspace } = this.host;
      const place = await this.links.saveAs(project, (await rows.isChanged(project)) ? await rows.of(project) : undefined);
      if (place === undefined) return;
      const folder = this.folder(project)!.name;
      showToast(place === folder ? `${workspace.get(project)!.name} is now saved in the folder ${folder}` : `${workspace.get(project)!.name} is now saved in ${place}, in the folder ${folder}`);
    });
  }

  connect(project: string): Promise<void> {
    return this.attempt(() => this.links.connect(project));
  }

  /** Ctrl+S. Gives back false when the project has no folder. */
  async saveNow(project: string): Promise<boolean> {
    const link = this.folder(project);
    if (!link) return false;
    if (link.status === 'waiting') await this.connect(project);
    else await this.links.sync(project);
    return true;
  }

  async saveRows(project: string): Promise<void> {
    const { rows } = this.host;
    if (!this.folder(project)) return;
    await this.attempt(async () => this.links.saveRows(project, (await rows.isChanged(project)) ? await rows.of(project) : undefined));
  }

  menu(project: string): MenuEntry[] {
    const link = this.folder(project);
    const zip: MenuEntry[] = [
      { label: 'Download as .zip', icon: 'download', run: () => void this.download(project) },
      { label: 'Download for F&O (.xml)', icon: 'download', run: () => void this.downloadModel(project) },
    ];
    if (!link) return [...(canOpenFolders() ? [{ label: 'Save in a folder on this computer…', icon: 'drive', run: () => void this.saveInFolder(project) } as const] : []), ...zip];
    return [
      ...(link.status === 'connected' ? [] : [{ label: `Reconnect the folder ${link.name}`, icon: 'drive', run: () => void this.connect(project) } as const]),
      { label: `Stop saving in the folder ${link.name}`, icon: 'close', run: () => void this.links.forget(project).then(() => showToast(`The files stay in the folder ${link.name} and in this browser, but changes no longer go there`)) },
      ...zip,
    ];
  }

  private async synced(project: string, report: SyncReport): Promise<void> {
    const { workspace, versions } = this.host;
    const folder = this.folder(project)?.name ?? '';
    const now = Date.now();
    for (const { item, mine } of report.conflicts) {
      await versions.keep({ file: item.id, at: now, kind: item.kind as FileKind, name: item.name, text: mine, started: '', output: [], more: 0, replaced: true }).catch(console.error);
    }
    const [first] = report.conflicts;
    if (first) {
      const names = list(report.conflicts.map((c) => c.item.name));
      const isOne = report.conflicts.length === 1;
      showToast(`${names} changed here and in the folder ${folder}. You see the text of the folder. Yours is under Versions`, isOne ? { label: 'Use mine', run: () => workspace.setText(first.item.id, first.mine) } : undefined);
    } else if (report.gone.length) {
      showToast(`${list(report.gone)} ${report.gone.length === 1 ? 'is' : 'are'} no longer in the folder ${folder}`, { label: 'Undo', run: () => this.host.undoDelete() });
    } else if (report.skipped.length) {
      showToast(`Left out ${list(report.skipped)}. A name needs letters, digits or _, and cannot be there twice`);
    }
  }

  // ---- .zip files

  async download(project: string): Promise<void> {
    const { rows, workspace } = this.host;
    const data = (await rows.isChanged(project)) ? await rows.of(project) : undefined;
    const bytes = await writeZip(projectEntries(workspace, project, data));
    const { name } = workspace.get(project)!;
    this.give(bytes, `${name}.zip`);
    showToast(`Downloaded ${name}.zip. It holds the files and the rows, but not the old versions`);
  }

  private give(bytes: Uint8Array<ArrayBuffer>, file: string): void {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    h('a', { href: url, download: file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // ---- F&O

  async downloadModel(project: string): Promise<void> {
    const { workspace } = this.host;
    const { name } = workspace.get(project)!;
    const { entries, left } = writeModel(name, workspace.files(project).map((f): FoFile => ({ kind: f.kind as FileKind, name: f.name, text: f.text ?? '' })));
    const file = `${name} for FandO.zip`;
    this.give(await writeZip(entries.map(({ path, text }) => ({ path, bytes: new TextEncoder().encode(text) }))), file);
    if (left.length) showReport(`Downloaded ${file}`, 'READ ME.txt in it says how to use the files. These could not go along:', left);
    else showToast(`Downloaded ${file}. READ ME.txt in it says how to use the files`);
  }

  /** Lets somebody choose the folder of a model, or single files. */
  importModel(): void {
    const dialog = h('dialog', { class: 'dialog', 'aria-label': 'Bring in files from F&O' });
    const pick = (isFolder: boolean): void => {
      dialog.close();
      const input = h('input', isFolder ? { type: 'file', webkitdirectory: true, multiple: true } : { type: 'file', multiple: true, accept: '.xml,.txt,.zip' });
      input.addEventListener('change', () => void this.attempt(async () => {
        const files = [...(input.files ?? [])];
        const zip = files.find((f) => f.name.toLowerCase().endsWith('.zip'));
        if (zip) return this.addZip(zip);
        const wanted = files.filter((f) => /\.(xml|label\.txt)$/i.test(f.name));
        if (wanted.length > MAX_MODEL_FILES) throw new ZipProblem(`This folder has ${wanted.length.toLocaleString('en')} XML files. Choose the folder of one model`);
        await this.addModel(await Promise.all(wanted.map(async (f): Promise<Entry> => ({ path: f.webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))), 'Model');
      }));
      input.click();
    };
    dialog.append(
      h('h2', {}, 'Bring in files from F&O'),
      h('p', {}, 'Choose the folder of your model. It has folders such as AxClass, AxEnum and AxTable. The files stay on your computer: the page only reads them, and nothing is sent anywhere.'),
      h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', class: 'key', onclick: () => pick(false) }, 'Single files'), h('button', { type: 'button', class: 'key strong', onclick: () => pick(true) }, 'Choose a folder')),
    );
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  private async addModel(entries: Entry[], fallback: string): Promise<void> {
    const found = readModel(entries);
    if (!found.files.length) throw new ZipProblem('There are no classes, enums or tables of F&O in it');
    const { project, left } = addModel(this.host.workspace, found, fallback);
    this.host.opened(project.id);
    const count = (kind: FileKind, one: string, many: string): string[] => {
      const n = found.files.filter((f) => f.kind === kind).length;
      return n ? [`${n} ${n === 1 ? one : many}`] : [];
    };
    const what = list([...count('class', 'class', 'classes'), ...count('enum', 'enum', 'enums'), ...count('table', 'table', 'tables'), ...count('label', 'label file', 'label files')]);
    if (left.length) showReport(`Brought in ${what}`, `They are in the project ${project.name}. The playground does not have everything of F&O, so these stayed out:`, left);
    else showToast(`Brought in ${what}. They are in the project ${project.name}`);
  }

  upload(): void {
    const input = h('input', { type: 'file', accept: '.zip,application/zip' });
    input.addEventListener('change', () => input.files?.[0] && void this.addZip(input.files[0]));
    input.click();
  }

  private addZip(file: File): Promise<void> {
    return this.attempt(async () => {
      const entries = await readZip(new Uint8Array(await file.arrayBuffer()));
      if (looksLikeFo(entries.map((e) => e.path))) await this.addModel(entries, file.name.replace(/\.\w+$/, ''));
      else await this.add(entries, file.name);
    });
  }

  private async add(entries: Entry[], fallbackName: string, what?: string): Promise<void> {
    const { project, rows, skipped } = addProject(this.host.workspace, entries, fallbackName, what);
    if (rows) await this.host.rows.set(project.id, rows);
    this.host.opened(project.id);
    const left = skipped.length ? `. Left out ${list(skipped)}` : '';
    showToast(what ? `Copied the folder ${project.name}${left}. This browser cannot write into it, so download a .zip to keep your changes` : `Uploaded ${project.name}${left}`);
  }

  // ---- drop

  private makeDropZone(): void {
    const cover = h('div', { class: 'drop-cover', 'aria-hidden': 'true' }, h('div', { class: 'drop-card' }, icon('drive'), h('strong', {}, 'Drop it here'), h('span', {}, 'A folder, a .zip, or single .xpp, .sql and F&O .xml files')));
    const isOutside = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    addEventListener('dragover', (e) => {
      if (!isOutside(e)) return;
      e.preventDefault();
      if (!cover.isConnected) document.body.append(cover);
      // No event says for sure that the pointer has left the window, but this one comes again and again while it is here.
      clearTimeout(timer);
      timer = setTimeout(() => cover.remove(), 200);
    }, true);
    addEventListener('drop', (e) => {
      if (!isOutside(e)) return;
      e.preventDefault();
      e.stopPropagation();
      cover.remove();
      void this.dropped(e.dataTransfer!);
    }, true);
  }

  private async dropped(data: DataTransfer): Promise<void> {
    // The browser empties the list after the event, so ask for everything before the first wait.
    const handles = [...data.items].map((item) => (item as { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.());
    const files = [...data.files];
    const folder = (await Promise.all(handles)).find((handle) => handle?.kind === 'directory');
    if (folder) return this.openFolder(folder as FileSystemDirectoryHandle);
    const zip = files.find((f) => f.name.toLowerCase().endsWith('.zip'));
    if (zip) return this.addZip(zip);
    await this.attempt(async () => {
      const { workspace } = this.host;
      const added: string[] = [];
      const left: string[] = [];
      for (const file of files) {
        const ending = ENDINGS.find(([end]) => file.name.toLowerCase().endsWith(end));
        try {
          if (/\.xml$/i.test(file.name)) {
            const found = readModel([{ path: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }]).files[0];
            if (found) added.push(workspace.create(found.kind, found.name, this.host.target(), found.text).id);
            else left.push(file.name);
          } else if (!ending) left.push(file.name);
          else added.push(workspace.create(ending[1], file.name.slice(0, -ending[0].length), this.host.target(), (await file.text()).replace(/\r\n?/g, '\n')).id);
        } catch (e) {
          if (!(e instanceof NameProblem)) throw e;
          left.push(file.name);
        }
      }
      if (added.length) this.host.openFile(added[0]);
      const names = added.map((id) => workspace.get(id)!.name);
      showToast([added.length && `Added ${list(names)}`, left.length && `Left out ${list(left)}`].filter(Boolean).join('. '));
    });
  }

  /** The file to show first: one that can start, else the first one. */
  static firstFile(workspace: Workspace, id: string): string | undefined {
    const files = workspace.tree(id).filter(isFile);
    return (files.find((f) => /\bmain\s*\(|\bextends\s+SysTestCase\b/i.test(f.text ?? '')) ?? files[0])?.id;
  }
}
