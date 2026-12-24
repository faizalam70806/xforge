// The projects that live in a folder of the computer. Chrome and Edge can open one. Firefox and Safari cannot, there a .zip does the job.

import { ENDINGS, readRows, ROWS, writeRows } from './archive.ts';
import type { Database } from './db.ts';
import { NO_STATE, syncFolder, type Disk, type DiskFile, type FolderState, type SyncReport, type TextCache } from './folder.ts';
import type { StoredData } from '../engine/data/store.ts';
import type { Workspace } from './workspace.ts';

type Permission = 'granted' | 'denied' | 'prompt';
/** What the types of the browser do not have yet. */
interface Handle extends FileSystemDirectoryHandle {
  queryPermission?(options: { mode: 'readwrite' }): Promise<Permission>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<Permission>;
}
type Picker = (options: { id: string; mode: 'readwrite'; startIn?: string }) => Promise<Handle>;

const page = globalThis as { showDirectoryPicker?: Picker };
export const canOpenFolders = (): boolean => page.showDirectoryPicker !== undefined;

/** A message for the person at the keyboard. */
export class FolderProblem extends Error {}

/** connected: every change goes into the folder. waiting: the browser wants to ask first. lost: the folder is gone. */
export type LinkStatus = 'connected' | 'waiting' | 'lost';

export interface StoredLink {
  handle: Handle;
  state: FolderState;
}
interface Link extends StoredLink {
  status: LinkStatus;
  cache: TextCache;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
  again: boolean;
  /** Files that the page cannot take over, and that somebody has read about. */
  told: Set<string>;
}

export interface LinkEvents {
  /** Stores the files in the browser. Gives back false when that did not work. */
  save(): Promise<boolean>;
  /** The status of a link, or what is linked, is another one now. */
  changed(): void;
  synced(project: string, report: SyncReport): void;
  failed(project: string, problem: string): void;
}

const DELAY = 350;

export class FolderLinks {
  private readonly links = new Map<string, Link>();
  private readonly workspace: Workspace;
  private readonly db: Database | undefined;
  private readonly events: LinkEvents;

  constructor(workspace: Workspace, db: Database | undefined, events: LinkEvents) {
    this.workspace = workspace;
    this.db = db;
    this.events = events;
    const look = (): void => {
      if (!document.hidden) for (const project of this.links.keys()) this.soon(project, 0);
    };
    // Another program can have changed the files while the page was not in front.
    addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
  }

  async load(): Promise<void> {
    for (const [project, { handle, state }] of (await this.db?.loadLinks()) ?? []) {
      if (!this.workspace.get(project)) continue;
      const status = (await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted' ? 'connected' : 'waiting';
      this.links.set(project, { handle, state, status, cache: new Map(), again: false, told: new Set() });
      this.soon(project, 0);
    }
    this.events.changed();
  }

  status(project: string): { name: string; status: LinkStatus } | undefined {
    const link = this.links.get(project);
    return link && { name: link.handle.name, status: link.status };
  }

  // ---- open and save

  /** Lets somebody choose a folder and makes a project out of it. Gives back nothing after Cancel. */
  async open(dropped?: FileSystemDirectoryHandle): Promise<string | undefined> {
    const handle = (dropped as Handle | undefined) ?? (await pick());
    if (!handle) return undefined;
    for (const [project, link] of this.links) {
      if (!(await link.handle.isSameEntry(handle))) continue;
      link.handle = handle;
      await this.connect(project);
      return project;
    }
    await allow(handle);
    const disk = new BrowserDisk(handle);
    const rows = await disk.text(ROWS);
    // Look first, so that a folder with far too many files leaves no project behind.
    await disk.list();
    const name = this.workspace.freeName('project', handle.name.slice(0, 80), null);
    const { id } = this.workspace.create('project', name, null);
    this.links.set(id, { handle, state: NO_STATE, status: 'connected', cache: new Map(), again: false, told: new Set() });
    this.events.changed();
    await this.sync(id);
    const data = rows === undefined ? undefined : readRows(rows);
    if (data) await this.db?.saveData(id, data);
    return id;
  }

  /** Puts a project into a new folder with its name. Gives back the name of the place, or nothing after Cancel. */
  async saveAs(project: string, rows?: StoredData): Promise<string | undefined> {
    const place = await pick();
    if (!place) return undefined;
    await allow(place);
    const { name } = this.workspace.get(project)!;
    let handle = place;
    if (place.name !== name || !(await isEmpty(place))) {
      const there = await place.getDirectoryHandle(name).catch(() => undefined);
      if (there && !(await isEmpty(there))) throw new FolderProblem(`${place.name} already has a folder ${name} with files in it. Choose another place, or open that folder.`);
      handle = await place.getDirectoryHandle(name, { create: true });
    }
    this.links.set(project, { handle, state: NO_STATE, status: 'connected', cache: new Map(), again: false, told: new Set() });
    this.events.changed();
    await this.sync(project);
    if (rows) await this.saveRows(project, rows);
    return place.name;
  }

  /** Asks for the permission again. A browser takes it back when the page closes. */
  async connect(project: string): Promise<void> {
    const link = this.links.get(project);
    if (!link) return;
    await allow(link.handle);
    link.status = 'connected';
    this.events.changed();
    await this.sync(project);
  }

  /** The files stay in the folder and in the browser, but no longer know each other. */
  async forget(project: string): Promise<void> {
    clearTimeout(this.links.get(project)?.timer);
    this.links.delete(project);
    await this.db?.saveLink(project, undefined);
    this.events.changed();
  }

  /** The rows of the tables, next to the files. */
  async saveRows(project: string, rows: StoredData | undefined): Promise<void> {
    const link = this.links.get(project);
    if (link?.status !== 'connected') return;
    const disk = new BrowserDisk(link.handle);
    if (rows) await disk.write(ROWS, writeRows(rows));
    else await disk.remove(ROWS);
  }

  // ---- keeping both the same

  soon(project: string, delay = DELAY): void {
    const link = this.links.get(project);
    if (!link || link.status === 'waiting') return;
    clearTimeout(link.timer);
    link.timer = setTimeout(() => void this.sync(project), delay);
  }

  isBusy(project: string): boolean {
    const link = this.links.get(project);
    return Boolean(link?.running);
  }

  async sync(project: string): Promise<void> {
    const link = this.links.get(project);
    if (!link) return;
    clearTimeout(link.timer);
    if (link.running) {
      link.again = true;
      return link.running;
    }
    link.running = this.work(project, link).finally(() => (link.running = undefined));
    await link.running;
    if (link.again) {
      link.again = false;
      await this.sync(project);
    }
  }

  private async work(project: string, link: Link): Promise<void> {
    try {
      // Two tabs can have the same project open.
      await navigator.locks.request(`folder-${project}`, async () => {
        const stored = await this.db?.loadLink(project);
        if (stored) link.state = stored.state;
        const report = await syncFolder(this.workspace, project, link.state, new BrowserDisk(link.handle), link.cache);
        if (!this.links.has(project)) return;
        link.state = report.state;
        report.skipped = report.skipped.filter((path) => !link.told.has(path) && link.told.add(path));
        // The files first: a state without its files would look like a change on this side the next time.
        if (await this.events.save()) await this.db?.saveLink(project, { handle: link.handle, state: link.state });
        if (link.status !== 'connected') {
          link.status = 'connected';
          this.events.changed();
        }
        this.events.synced(project, report);
      });
    } catch (e) {
      const { name } = e as Error;
      const { name: folder } = link.handle;
      const status: LinkStatus = name === 'NotAllowedError' ? 'waiting' : name === 'NotFoundError' ? 'lost' : link.status;
      const isNew = status !== link.status || (status === 'connected' && !(e instanceof FolderProblem));
      link.status = status;
      this.events.changed();
      if (e instanceof FolderProblem) this.events.failed(project, e.message);
      else if (isNew && status !== 'waiting') {
        console.error(e);
        this.events.failed(project, status === 'lost' ? `The folder ${folder} is gone or has another name. Your files are still here.` : `The browser could not write into the folder ${folder}. Your files are still here.`);
      }
    }
  }
}

export async function pick(): Promise<Handle | undefined> {
  if (!canOpenFolders()) throw new FolderProblem('This browser cannot open folders. Chrome and Edge on a computer can. Here you can download and upload a project as a .zip file.');
  try {
    return await page.showDirectoryPicker!({ id: 'xpp', mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return undefined;
    throw e;
  }
}

async function allow(handle: Handle): Promise<void> {
  const options = { mode: 'readwrite' } as const;
  if (!handle.queryPermission || (await handle.queryPermission(options)) === 'granted') return;
  if ((await handle.requestPermission!(options)) !== 'granted') throw new FolderProblem(`Without your permission, the page cannot save into ${handle.name}.`);
}

/** Files such as .DS_Store do not count. */
async function isEmpty(folder: FileSystemDirectoryHandle): Promise<boolean> {
  for await (const name of folder.keys()) if (!name.startsWith('.')) return false;
  return true;
}

/** Folders with the results of other tools. */
const SKIPPED = new Set(['node_modules', 'bin', 'obj', 'dist', '__pycache__']);
const MOST_FILES = 2000;
const MOST_ENTRIES = 20_000;

/** A folder behind the File System Access API. */
export class BrowserDisk implements Disk {
  private readonly root: FileSystemDirectoryHandle;

  constructor(root: FileSystemDirectoryHandle) {
    this.root = root;
  }

  async list(): Promise<{ files: DiskFile[]; folders: string[] }> {
    const files: DiskFile[] = [];
    const folders: string[] = [];
    let entries = 0;
    const visit = async (folder: FileSystemDirectoryHandle, before: string): Promise<boolean> => {
      let isWanted = false;
      let isEmptyFolder = true;
      const inner: [FileSystemDirectoryHandle, string][] = [];
      const found: Promise<void>[] = [];
      for await (const entry of folder.values()) {
        isEmptyFolder = false;
        if (++entries > MOST_ENTRIES) throw new FolderProblem(`${this.root.name} has too many files for the playground. Choose a folder that only holds your programs.`);
        if (entry.name.startsWith('.')) continue;
        const path = before + entry.name;
        if (entry.kind === 'directory') {
          if (!SKIPPED.has(entry.name.toLowerCase())) inner.push([entry as FileSystemDirectoryHandle, path]);
        } else if (ENDINGS.some(([end]) => path.toLowerCase().endsWith(end))) {
          isWanted = true;
          if (files.length + found.length >= MOST_FILES) throw new FolderProblem(`${this.root.name} has more than ${MOST_FILES} program files. Choose a smaller folder.`);
          found.push((entry as FileSystemFileHandle).getFile().then((file) => void files.push({ path, stamp: stampOf(file), read: () => textOf(file) })));
        }
      }
      await Promise.all(found);
      for (const [child, path] of inner) {
        // A folder with other things in it, such as pictures, does not belong into the tree.
        const at = folders.push(path) - 1;
        if (await visit(child, `${path}/`)) isWanted = true;
        else folders.splice(at, 1);
      }
      return isWanted || isEmptyFolder;
    };
    await visit(this.root, '');
    return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), folders };
  }

  private async folderOf(path: string, create = false): Promise<[FileSystemDirectoryHandle, string]> {
    const names = path.split('/');
    let folder = this.root;
    for (const name of names.slice(0, -1)) folder = await folder.getDirectoryHandle(name, { create });
    return [folder, names.at(-1)!];
  }

  /** The text of a file, or nothing when it is not there. */
  async text(path: string): Promise<string | undefined> {
    try {
      const [folder, name] = await this.folderOf(path);
      return await textOf(await (await folder.getFileHandle(name)).getFile());
    } catch (e) {
      if ((e as Error).name === 'NotFoundError') return undefined;
      throw e;
    }
  }

  async write(path: string, text: string): Promise<string> {
    const [folder, name] = await this.folderOf(path, true);
    const handle = await folder.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    await stream.write(text);
    await stream.close();
    return stampOf(await handle.getFile());
  }

  async remove(path: string): Promise<void> {
    await ignoreMissing(async () => {
      const [folder, name] = await this.folderOf(path);
      await folder.removeEntry(name);
    });
  }

  async makeFolder(path: string): Promise<void> {
    const [folder, name] = await this.folderOf(path, true);
    await folder.getDirectoryHandle(name, { create: true });
  }

  async removeEmptyFolder(path: string): Promise<void> {
    await ignoreMissing(async () => {
      const [folder, name] = await this.folderOf(path);
      if (await isTrulyEmpty(await folder.getDirectoryHandle(name))) await folder.removeEntry(name);
    });
  }
}

async function isTrulyEmpty(folder: FileSystemDirectoryHandle): Promise<boolean> {
  for await (const _ of folder.keys()) return false;
  return true;
}

const stampOf = (file: File): string => `${file.lastModified}:${file.size}`;
/** file.text() would take away the mark at the start. */
const textOf = async (file: File): Promise<string> => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());

async function ignoreMissing(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (e) {
    if ((e as Error).name !== 'NotFoundError') throw e;
  }
}
