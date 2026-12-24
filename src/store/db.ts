// Keeps the workspace in IndexedDB, and tells other tabs of the browser about each change.

import type { Change, Item } from './workspace.ts';

const NAME = 'xpp-playground';
const VERSION = 1;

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
      request.onupgradeneeded = () => {
        request.result.createObjectStore('items', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(new Database(request.result));
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Another tab keeps the storage busy'));
    });
  }

  load(): Promise<Item[]> {
    return new Promise((resolve, reject) => {
      const request = this.db.transaction('items').objectStore('items').getAll();
      request.onsuccess = () => resolve(request.result as Item[]);
      request.onerror = () => reject(request.error);
    });
  }

  save(change: Change): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('items', 'readwrite');
      const store = transaction.objectStore('items');
      for (const item of change.put) store.put(item);
      for (const id of change.remove) store.delete(id);
      transaction.oncomplete = () => {
        this.channel?.postMessage(change);
        resolve();
      };
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }

  onRemoteChange(listener: (change: Change) => void): void {
    if (this.channel) this.channel.onmessage = (e: MessageEvent<Change>) => listener(e.data);
  }
}

/** Collects changes and writes them together, a moment after the last one. */
export class Saver {
  private readonly put = new Map<string, Item>();
  private readonly remove = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing = 0;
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
    this.timer = setTimeout(() => this.flush(), 250);
  }

  flush(): void {
    clearTimeout(this.timer);
    if (!this.put.size && !this.remove.size) return;
    const change = { put: [...this.put.values()], remove: [...this.remove] };
    this.put.clear();
    this.remove.clear();
    this.writing++;
    this.db.save(change).then(
      () => {
        this.writing--;
        if (!this.writing && !this.put.size && !this.remove.size) this.report('saved');
      },
      () => {
        this.writing--;
        // Keep the change for the next try, unless something newer is there already.
        for (const item of change.put) if (!this.put.has(item.id) && !this.remove.has(item.id)) this.put.set(item.id, item);
        for (const id of change.remove) if (!this.put.has(id)) this.remove.add(id);
        this.report('failed');
      },
    );
  }
}
