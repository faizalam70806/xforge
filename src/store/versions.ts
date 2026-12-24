// Working versions: a run without an error keeps the files it used, with the time and the output.

import type { LogItem } from '../worker/protocol.ts';
import type { FileKind } from './workspace.ts';

export interface Version {
  file: string;
  /** Milliseconds, as Date.now gives them. No two versions of a file have the same. */
  at: number;
  kind: FileKind;
  name: string;
  text: string;
  /** The file that was started. Its name is here because it can be deleted later. */
  started: string;
  output: LogItem[];
  /** Messages of the run that are not in the output. */
  more: number;
  /** No run kept this one. It is the text that the page had before another program changed the file in its folder. */
  replaced?: true;
}

export const MAX_VERSIONS = 20;
/** A version is for the eye, not for the archive. */
export const MAX_OUTPUT = 200;
const MAX_GRID = 20;

export const shortened = (item: LogItem): LogItem =>
  item.grid && item.grid.rows.length > MAX_GRID ? { ...item, grid: { ...item.grid, rows: item.grid.rows.slice(0, MAX_GRID) } } : item;

export interface Storage {
  loadVersions(file: string): Promise<Version[]>;
  saveVersions(file: string, put: Version[], remove: Version[]): Promise<void>;
}

/** The versions of all files. Without a database they last until the page closes. */
export class Versions {
  private readonly db: Storage | undefined;
  private readonly cache = new Map<string, Promise<Version[]>>();

  constructor(db?: Storage) {
    this.db = db;
  }

  /** The newest one first. */
  async of(file: string): Promise<Version[]> {
    return [...(await this.read(file))].reverse();
  }

  private read(file: string): Promise<Version[]> {
    let list = this.cache.get(file);
    if (!list) {
      list = (this.db?.loadVersions(file) ?? Promise.resolve([])).catch(() => []);
      this.cache.set(file, list);
    }
    return list;
  }

  /** Another tab has stored something. */
  forget(file: string): void {
    this.cache.delete(file);
  }

  /**
   * Keeps a version. The same text as in the newest version does not make a second one:
   * that one gets the new time and output. Otherwise 20 runs would push out every older text.
   */
  async keep(version: Version): Promise<void> {
    const list = [...(await this.read(version.file))];
    const last = list.at(-1);
    if (version.replaced && last?.text === version.text) return;
    const next = { ...version, at: Math.max(version.at, (last?.at ?? 0) + 1) };
    const remove = last && last.text === next.text ? [list.pop()!] : [];
    list.push(next);
    while (list.length > MAX_VERSIONS) remove.push(list.shift()!);
    this.cache.set(version.file, Promise.resolve(list));
    await this.db?.saveVersions(version.file, [next], remove);
  }
}
