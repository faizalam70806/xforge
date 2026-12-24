// Keeps a project and a folder of the computer the same. Changes can come from both sides: from the page,
// and from any other program that works with the files. What both had after the last look decides who changed something.

import { ENDINGS } from './archive.ts';
import { isFile, NameProblem, type FileKind, type Item, type Workspace } from './workspace.ts';

export interface DiskFile {
  /** From the folder down, with / between the names. */
  path: string;
  /** Changes with the file. */
  stamp: string;
  read(): Promise<string>;
}

/** The folder. The page has the real one, and the tests one in memory. */
export interface Disk {
  /** Only files that the playground knows, and the folders on the way to them. */
  list(): Promise<{ files: DiskFile[]; folders: string[] }>;
  /** Gives back the new stamp. Makes the folders on the way. */
  write(path: string, text: string): Promise<string>;
  remove(path: string): Promise<void>;
  makeFolder(path: string): Promise<void>;
  /** Leaves a folder that is not empty. It can hold files that the playground does not know. */
  removeEmptyFolder(path: string): Promise<void>;
}

interface Known {
  path: string;
  hash: string;
  /** Files from Windows have \r\n at the end of a line, and some have a mark at the start. They keep both. */
  crlf?: true;
  mark?: true;
}

/** What both sides had after the last look. */
export interface FolderState {
  /** By the id of the item. */
  files: Record<string, Known>;
  folders: string[];
}

export const NO_STATE: FolderState = { files: {}, folders: [] };

export interface SyncReport {
  state: FolderState;
  /** Names of files that changed here because the folder changed. */
  fromFolder: string[];
  /** Names of files that went away here because they are gone in the folder. */
  gone: string[];
  /** Both sides changed these. The page now has the text of the folder. This is what it had before. */
  conflicts: { item: Item; mine: string }[];
  /** Files of the folder that the playground cannot take over, such as two names that differ only in capital letters. */
  skipped: string[];
  written: number;
}

/** What the text of a file was the last time, so that nobody has to read it again. */
export type TextCache = Map<string, { stamp: string; text: string }>;

export function hashOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
}

const MARK = '\uFEFF';
const plain = (raw: string): string => (raw.startsWith(MARK) ? raw.slice(1) : raw).replace(/\r\n?/g, '\n');
const styleOf = (raw: string): Pick<Known, 'crlf' | 'mark'> => ({ ...(raw.includes('\r\n') ? { crlf: true } : {}), ...(raw.startsWith(MARK) ? { mark: true } : {}) });
const written = (text: string, { crlf, mark }: Pick<Known, 'crlf' | 'mark'>): string => (mark ? MARK : '') + (crlf ? text.replaceAll('\n', '\r\n') : text);

/** The path of an item inside of its project. */
export function pathOf(workspace: Workspace, item: Item): string {
  const [, ...names] = workspace.path(item.id);
  return names.join('/') + (isFile(item) ? ENDINGS.find(([, kind]) => kind === item.kind)![0] : '');
}

/** The deepest one first. */
const inward = (paths: string[]): string[] => [...paths].sort((a, b) => b.split('/').length - a.split('/').length);
const outward = (paths: string[]): string[] => inward(paths).reverse();

export async function syncFolder(workspace: Workspace, project: string, before: FolderState, disk: Disk, cache: TextCache): Promise<SyncReport> {
  // First everything that has to wait, then the decisions. Somebody can type in between.
  const listed = await disk.list();
  const texts = new Map<string, string>();
  for (const file of listed.files) {
    let known = cache.get(file.path);
    if (known?.stamp !== file.stamp) cache.set(file.path, (known = { stamp: file.stamp, text: await file.read() }));
    texts.set(file.path, known.text);
  }

  const report: SyncReport = { state: { files: {}, folders: [] }, fromFolder: [], gone: [], conflicts: [], skipped: [], written: 0 };
  const { files } = report.state;
  if (!workspace.get(project)) return { ...report, state: before };
  const jobs: (() => Promise<void>)[] = [];
  const seen = new Set<string>();
  const owned = new Map(Object.values(before.files).map((f) => [f.path, f.hash]));
  /** Files that go when all others are written, unless another file has their name by then. */
  const old: string[] = [];
  /** Takes over the text of the folder. */
  const take = (item: Item, path: string, raw: string): void => {
    const text = plain(raw);
    files[item.id] = { path, hash: hashOf(text), ...styleOf(raw) };
    if (item.text === text) return;
    report.fromFolder.push(item.name);
    workspace.setText(item.id, text);
  };
  const put = (item: Item, { crlf, mark }: Pick<Known, 'crlf' | 'mark'> = {}, from?: string): void => {
    const path = pathOf(workspace, item);
    const text = item.text ?? '';
    // Another program can have made a file with this name in the meantime.
    const other = path === before.files[item.id]?.path ? undefined : listed.files.find((f) => f.path.toLowerCase() === path.toLowerCase() && f.path !== from)?.path;
    if (other !== undefined && owned.get(other) !== hashOf(plain(texts.get(other)!))) {
      seen.add(other);
      if (from !== undefined) old.push(from);
      if (plain(texts.get(other)!) !== text) report.conflicts.push({ item, mine: text });
      return take(item, other, texts.get(other)!);
    }
    const style = { ...(crlf ? { crlf } : {}), ...(mark ? { mark } : {}) };
    files[item.id] = { path, hash: hashOf(text), ...style };
    if (from !== undefined && from.toLowerCase() !== path.toLowerCase()) old.push(from);
    jobs.push(async () => {
      // On Windows and macOS a.xpp and A.xpp are the same file, so the old one has to go first.
      if (from !== undefined && from !== path && from.toLowerCase() === path.toLowerCase()) await disk.remove(from);
      const raw = written(text, style);
      cache.set(path, { stamp: await disk.write(path, raw), text: raw });
      report.written++;
    });
  };
  // Files that both sides had.
  for (const [id, base] of Object.entries(before.files)) {
    const item = workspace.get(id);
    const raw = texts.get(base.path);
    seen.add(base.path);
    const isHere = item && workspace.projectOf(id)?.id === project;
    const inFolder = raw === undefined ? undefined : hashOf(plain(raw));
    if (!isHere) {
      if (inFolder === base.hash) old.push(base.path);
      else if (inFolder !== undefined) seen.delete(base.path);
      continue;
    }
    const path = pathOf(workspace, item);
    const isMine = hashOf(item.text ?? '') !== base.hash;
    if (raw === undefined) {
      if (isMine || path !== base.path) put(item, base);
      else {
        report.gone.push(item.name);
        workspace.remove(id);
      }
    } else if (inFolder === base.hash) {
      if (isMine || path !== base.path) put(item, base, path === base.path ? undefined : base.path);
      else files[id] = base;
    } else {
      if (isMine && plain(raw) !== item.text) report.conflicts.push({ item, mine: item.text ?? '' });
      take(item, path, raw);
      if (path !== base.path) put(workspace.get(id)!, styleOf(raw), base.path);
    }
  }

  // Files that only one side has.
  const byPath = new Map(workspace.files(project).filter((f) => !files[f.id]).map((f) => [pathOf(workspace, f), f]));
  for (const { path } of listed.files) {
    if (seen.has(path)) continue;
    const twin = byPath.get(path);
    const raw = texts.get(path)!;
    if (twin) {
      byPath.delete(path);
      if (plain(raw) !== twin.text) report.conflicts.push({ item: twin, mine: twin.text ?? '' });
      take(twin, path, raw);
      continue;
    }
    const [ending, kind] = ENDINGS.find(([end]) => path.toLowerCase().endsWith(end))!;
    try {
      const names = path.split('/');
      const parent = folderAt(workspace, project, names.slice(0, -1));
      const item = workspace.create(kind as FileKind, names.at(-1)!.slice(0, -ending.length), parent, plain(raw));
      files[item.id] = { path, hash: hashOf(plain(raw)), ...styleOf(raw) };
      report.fromFolder.push(item.name);
    } catch (e) {
      if (!(e instanceof NameProblem)) throw e;
      report.skipped.push(path);
    }
  }
  for (const item of byPath.values()) if (workspace.get(item.id)) put(item);

  // Folders. An empty one of the page is made, and one that is gone on one side goes on the other side when nothing is in it.
  const mine = (): Item[] => workspace.tree(project).filter((i) => i.kind === 'folder');
  for (const path of inward(before.folders)) {
    if (listed.folders.includes(path)) continue;
    const folder = mine().find((f) => pathOf(workspace, f) === path);
    if (folder && !workspace.children(folder.id).length) workspace.remove(folder.id);
  }
  const folders = mine().map((f) => pathOf(workspace, f));
  report.state.folders = folders;
  for (const path of outward(folders)) if (!listed.folders.includes(path)) jobs.push(() => disk.makeFolder(path));
  for (const job of jobs) await job();
  const taken = new Set(Object.values(files).map((f) => f.path.toLowerCase()));
  for (const path of old) {
    if (taken.has(path.toLowerCase())) continue;
    await disk.remove(path);
    cache.delete(path);
  }
  for (const path of inward(before.folders)) if (!folders.includes(path) && listed.folders.includes(path)) await disk.removeEmptyFolder(path);
  return report;
}

/** The folder with these names, which is made when it is not there. */
function folderAt(workspace: Workspace, project: string, names: string[]): string {
  let parent = project;
  for (const name of names) {
    const there = workspace.children(parent).find((i) => i.kind === 'folder' && i.name.toLowerCase() === name.toLowerCase());
    parent = (there ?? workspace.create('folder', name, parent)).id;
  }
  return parent;
}
