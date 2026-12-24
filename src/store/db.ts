// Keeps the workspace, the rows of the tables and the working versions in IndexedDB,
// and tells other tabs of the browser about each change.

import type { StoredData } from '../engine/data/store.ts';
import type { StoredLink } from './folder-links.ts';
import type { Version } from './versions.ts';
import type { Change, Item } from './workspace.ts';

// The old name of the page. A new one here would hide the files that people already have.
const NAME = 'xpp-playground';
/** 1: items. 2: the rows of each project, and the versions of each file. 3: the folders of the computer that belong to projects. */
const VERSION = 3;

type Message = { t: 'items'; change: Change } | { t: 'data'; project: string } | { t: 'versions'; file: string };

export class Database {
  private readonly db: IDBDatabase;
  private readonly channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(NAME) : undefined;

  private constructor(db: IDBDatabase) {
    this.db = db;
    // A newer version of the page in another tab may need to change the storage.
    db.onversionchange = () => db.close();
  }

  static open(): Promise<Database> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = ({ oldVersion }) => {
        const { result } = request;
        if (oldVersion < 1) result.createObjectStore('items', { keyPath: 'id' });
        if (oldVersion < 2) {
          result.createObjectStore('data');
          result.createObjectStore('versions', { keyPath: ['file', 'at'] });
        }
        if (oldVersion < 3) result.createObjectStore('folders');
      };
      request.onsuccess = () => resolve(new Database(request.result));
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Another tab keeps the storage busy'));
    });
  }

  private read<T>(store: string, ask: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const request = ask(this.db.transaction(store).objectStore(store));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  }

  private write(store: string, message: Message | undefined, work: (s: IDBObjectStore) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(store, 'readwrite');
      work(transaction.objectStore(store));
      transaction.oncomplete = () => {
        if (message) this.channel?.postMessage(message);
        resolve();
      };
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }

  load(): Promise<Item[]> {
    return this.read('items', (s) => s.getAll());
  }

  save(change: Change): Promise<void> {
    return this.write('items', { t: 'items', change }, (store) => {
      for (const item of change.put) store.put(item);
      for (const id of change.remove) store.delete(id);
    });
  }

  loadData(project: string): Promise<StoredData | undefined> {
    return this.read('data', (s) => s.get(project));
  }

  /** Without data, the project starts with the practice rows again. */
  saveData(project: string, data: StoredData | undefined): Promise<void> {
    return this.write('data', { t: 'data', project }, (s) => void (data ? s.put(data, project) : s.delete(project)));
  }

  loadVersions(file: string): Promise<Version[]> {
    return this.read('versions', (s) => s.getAll(IDBKeyRange.bound([file], [file, []])));
  }

  saveVersions(file: string, put: Version[], remove: Version[]): Promise<void> {
    return this.write('versions', { t: 'versions', file }, (s) => {
      for (const version of remove) s.delete([version.file, version.at]);
      for (const version of put) s.put(version);
    });
  }

  loadLink(project: string): Promise<StoredLink | undefined> {
    return this.read('folders', (s) => s.get(project));
  }

  async loadLinks(): Promise<[string, StoredLink][]> {
    const keys = await this.read<string[]>('folders', (s) => s.getAllKeys());
    return Promise.all(keys.map(async (key): Promise<[string, StoredLink]> => [key, (await this.loadLink(key))!]));
  }

  saveLink(project: string, link: StoredLink | undefined): Promise<void> {
    return this.write('folders', undefined, (s) => void (link ? s.put(link, project) : s.delete(project)));
  }

  /** Forgets the rows and versions of files that no longer exist. */
  cleanUp(): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['items', 'data', 'versions', 'folders'], 'readwrite');
      const keys = (store: string, use: (keys: IDBValidKey[]) => void): void => {
        const request = transaction.objectStore(store).getAllKeys();
        request.onsuccess = () => use(request.result);
      };
      keys('items', (items) => {
        const known = new Set(items);
        keys('data', (list) => list.filter((key) => !known.has(key)).forEach((key) => transaction.objectStore('data').delete(key)));
        keys('folders', (list) => list.filter((key) => !known.has(key)).forEach((key) => transaction.objectStore('folders').delete(key)));
        keys('versions', (list) => list.filter((key) => !known.has((key as [string, number])[0])).forEach((key) => transaction.objectStore('versions').delete(key)));
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }

  onRemoteChange(listener: (message: Message) => void): void {
    if (this.channel) this.channel.onmessage = (e: MessageEvent<Message>) => listener(e.data);
  }
}

/** Collects changes and writes them together, a moment after the last one. */
export class Saver {
  private readonly put = new Map<string, Item>();
  private readonly remove = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing = 0;
  private last = Promise.resolve(true);
  private readonly db: Database;
  private readonly report: (state: 'saving' | 'saved' | 'failed') => void;

  constructor(db: Database, report: (state: 'saving' | 'saved' | 'failed') => void) {
    this.db = db;
    this.report = report;
  }

  add(change: Change): void {
    for (const item of change.put) {
      this.put.set(item.id, item);
      this.remove.delete(item.id);
    }
    for (const id of change.remove) {
      this.put.delete(id);
      this.remove.add(id);
    }
    this.report('saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 250);
  }

  /** Gives back false when the browser refuses to store something. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (!this.put.size && !this.remove.size) return this.last;
    const change = { put: [...this.put.values()], remove: [...this.remove] };
    this.put.clear();
    this.remove.clear();
    this.writing++;
    this.last = this.db.save(change).then(
      () => {
        this.writing--;
        if (!this.writing && !this.put.size && !this.remove.size) this.report('saved');
        return true;
      },
      () => {
        this.writing--;
        // Keep the change for the next try, unless something newer is there already.
        for (const item of change.put) if (!this.put.has(item.id) && !this.remove.has(item.id)) this.put.set(item.id, item);
        for (const id of change.remove) if (!this.put.has(id)) this.remove.add(id);
        this.report('failed');
        return false;
      },
    );
    return this.last;
  }
}
