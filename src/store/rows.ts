// The database of each project: the rows that its programs left in the tables.

import type { StoredData } from '../engine/data/store.ts';
import type { SqlStore } from '../engine/sql/tables.ts';
import { completeData, practiceData } from '../engine/practice/rows.ts';

export interface Storage {
  loadData(project: string): Promise<StoredData | undefined>;
  saveData(project: string, data: StoredData | undefined): Promise<void>;
}

export class ProjectRows {
  private readonly db: Storage | undefined;
  private readonly cache = new Map<string, Promise<StoredData | undefined>>();

  constructor(db?: Storage) {
    this.db = db;
  }

  /** Nothing means: no program changed a row yet. */
  private read(project: string): Promise<StoredData | undefined> {
    let data = this.cache.get(project);
    if (!data) {
      data = (this.db?.loadData(project) ?? Promise.resolve(undefined)).catch(() => undefined);
      this.cache.set(project, data);
    }
    return data;
  }

  async of(project: string): Promise<StoredData> {
    const data = await this.read(project);
    return data ? completeData(data) : practiceData();
  }

  /** The tables that the scripts of the project have made. */
  async sql(project: string): Promise<SqlStore | undefined> {
    return (await this.read(project))?.sql;
  }

  async isChanged(project: string): Promise<boolean> {
    return (await this.read(project)) !== undefined;
  }

  /** Another tab has stored something. */
  forget(project: string): void {
    this.cache.delete(project);
  }

  /** Takes over the tables that a program changed. The rows of the other tables stay. */
  async merge(project: string, changes: StoredData, isKept = true): Promise<void> {
    const before = await this.of(project);
    // A script gives back all of its own tables, because it may have dropped some.
    await this.set(project, { nextRecId: changes.nextRecId, tables: { ...before.tables, ...changes.tables }, sql: changes.sql ?? before.sql }, isKept);
  }

  /** Brings back the practice rows. Gives back what was there, for an undo. */
  async reset(project: string): Promise<StoredData | undefined> {
    const before = await this.read(project);
    await this.set(project, undefined);
    return before;
  }

  /** With isKept false, the rows last until the page closes. */
  async set(project: string, data: StoredData | undefined, isKept = true): Promise<void> {
    this.cache.set(project, Promise.resolve(data));
    if (isKept) await this.db?.saveData(project, data);
  }
}
