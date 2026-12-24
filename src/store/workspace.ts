// Projects, folders and files, without any knowledge of the screen or of the storage.

import { readEnumFile } from '../engine/enums.ts';

export type ItemKind = 'project' | 'folder' | 'class' | 'enum';

export interface Item {
  id: string;
  kind: ItemKind;
  name: string;
  /** A project has none. */
  parent: string | null;
  /** The code of a file. */
  text?: string;
  created: number;
  changed: number;
}

export interface Change {
  put: Item[];
  remove: string[];
}

export interface SearchHit {
  item: Item;
  /** The first line whose text matches, when the name does not. */
  line?: number;
  excerpt?: string;
}

/** A message for the person at the keyboard. */
export class NameProblem extends Error {}

const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/;

export const isFile = (item: Item): boolean => item.kind === 'class' || item.kind === 'enum';

export class Workspace {
  private readonly items = new Map<string, Item>();
  private readonly deleted: Item[][] = [];
  private readonly listeners: ((change: Change, remote: boolean) => void)[] = [];

  constructor(items: Item[] = []) {
    for (const item of items) this.items.set(item.id, item);
  }

  /** "remote" is true for a change that another tab of the browser made and stored. */
  onChange(listener: (change: Change, remote: boolean) => void): void {
    this.listeners.push(listener);
  }

  private tell(change: Change, remote = false): void {
    for (const listener of this.listeners) listener(change, remote);
  }

  get(id: string): Item | undefined {
    return this.items.get(id);
  }

  get projects(): Item[] {
    return this.sorted([...this.items.values()].filter((i) => i.kind === 'project'));
  }

  children(parent: string): Item[] {
    return this.sorted([...this.items.values()].filter((i) => i.parent === parent));
  }

  private sorted(items: Item[]): Item[] {
    const rank = (i: Item): number => (i.kind === 'folder' ? 0 : 1);
    return items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }

  /** The item and everything inside it. */
  tree(id: string): Item[] {
    const item = this.items.get(id);
    return item ? [item, ...this.children(id).flatMap((c) => this.tree(c.id))] : [];
  }

  files(project: string): Item[] {
    return this.tree(project).filter(isFile);
  }

  projectOf(id: string): Item | undefined {
    let item = this.items.get(id);
    while (item?.parent) item = this.items.get(item.parent);
    return item?.kind === 'project' ? item : undefined;
  }

  /** The names from the project down to the item. */
  path(id: string): string[] {
    const names: string[] = [];
    for (let item = this.items.get(id); item; item = item.parent ? this.items.get(item.parent) : undefined) names.unshift(item.name);
    return names;
  }

  /** Checks a name for a new or renamed item, and gives it back without blanks around it. */
  checkName(kind: ItemKind, name: string, parent: string | null, self?: string): string {
    const clean = name.trim();
    if (!clean) throw new NameProblem('Type a name.');
    if (clean.length > 80) throw new NameProblem('Use at most 80 characters.');
    if (FORBIDDEN.test(clean) || clean === '.' || clean === '..') throw new NameProblem('A name cannot contain \\ / : * ? " < > or |.');
    if (kind === 'enum' && !isClassName(clean)) throw new NameProblem('The name of an enum has only letters, digits and _, and no digit in front.');
    const siblings = parent === null ? this.projects : this.children(parent);
    const twin = siblings.find((i) => i.id !== self && i.name.toLowerCase() === clean.toLowerCase());
    if (twin) throw new NameProblem(`${twin.name} already exists here.`);
    return clean;
  }

  /** The name itself, or with the first free number behind it. */
  freeName(kind: ItemKind, name: string, parent: string | null): string {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? name : `${name}${n}`;
      try {
        return this.checkName(kind, candidate, parent);
      } catch (e) {
        if (!(e instanceof NameProblem) || n > 9999) throw e;
      }
    }
  }

  create(kind: ItemKind, name: string, parent: string | null, text = ''): Item {
    if ((kind === 'project') !== (parent === null)) throw new Error(`A ${kind} cannot be here`);
    if (parent !== null && !this.canHold(parent)) throw new Error('Only a project or a folder can hold items');
    const now = Date.now();
    const item: Item = { id: crypto.randomUUID(), kind, name: this.checkName(kind, name, parent), parent, created: now, changed: now };
    if (isFile(item)) item.text = text;
    this.items.set(item.id, item);
    this.tell({ put: [item], remove: [] });
    return item;
  }

  private canHold(id: string): boolean {
    const item = this.items.get(id);
    return item !== undefined && !isFile(item);
  }

  private update(id: string, fields: Partial<Item>): Item {
    const item = { ...this.items.get(id)!, ...fields, changed: Date.now() };
    this.items.set(id, item);
    this.tell({ put: [item], remove: [] });
    return item;
  }

  rename(id: string, name: string): Item {
    const item = this.items.get(id)!;
    const clean = this.checkName(item.kind, name, item.parent, id);
    if (clean === item.name) return item;
    // In F&O the file and the class always have the same name, so the class follows.
    const text = item.kind === 'class' ? renameClass(item.text!, item.name, clean) : undefined;
    return this.update(id, text === undefined ? { name: clean } : { name: clean, text });
  }

  setText(id: string, text: string): void {
    const item = this.items.get(id);
    if (item && isFile(item) && item.text !== text) this.update(id, { text });
  }

  canMove(id: string, parent: string): boolean {
    const item = this.items.get(id);
    if (!item || item.kind === 'project' || item.parent === parent || !this.canHold(parent)) return false;
    return !this.tree(id).some((i) => i.id === parent);
  }

  move(id: string, parent: string): Item {
    if (!this.canMove(id, parent)) throw new NameProblem('This cannot be moved there.');
    const { kind, name } = this.items.get(id)!;
    this.checkName(kind, name, parent, id);
    return this.update(id, { parent });
  }

  /** Deletes the item with everything inside it. undoDelete brings it back. */
  remove(id: string): Item[] {
    const gone = this.tree(id);
    for (const item of gone) this.items.delete(item.id);
    this.deleted.push(gone);
    this.tell({ put: [], remove: gone.map((i) => i.id) });
    return gone;
  }

  get canUndoDelete(): boolean {
    return this.deleted.length > 0;
  }

  undoDelete(): Item | undefined {
    const back = this.deleted.pop();
    if (!back) return undefined;
    const [top, ...rest] = back;
    // The place or the name can be taken by now.
    let { parent } = top;
    if (parent !== null && !this.canHold(parent)) {
      parent = (this.projects[0] ?? this.create('project', 'Restored', null)).id;
    }
    const restored = { ...top, parent, name: this.freeName(top.kind, top.name, parent) };
    for (const item of [restored, ...rest]) this.items.set(item.id, item);
    this.tell({ put: [restored, ...rest], remove: [] });
    return restored;
  }

  /** Takes over what another tab has stored. */
  applyRemote(change: Change): void {
    for (const item of change.put) this.items.set(item.id, item);
    for (const id of change.remove) this.items.delete(id);
    this.tell(change, true);
  }

  /** Looks in names first, then in the code. */
  search(words: string): SearchHit[] {
    const wanted = words.trim().toLowerCase();
    if (!wanted) return [];
    const byName: SearchHit[] = [];
    const byText: SearchHit[] = [];
    for (const item of this.sorted([...this.items.values()])) {
      if (item.name.toLowerCase().includes(wanted)) {
        byName.push({ item });
      } else if (isFile(item)) {
        const lines = linesOf(item);
        const index = lines.findIndex((l) => l.toLowerCase().includes(wanted));
        if (index >= 0) byText.push({ item, line: index + 1, excerpt: lines[index].trim() });
      }
    }
    return [...byName, ...byText];
  }
}

/** The lines of a file as somebody reads them. Line 2 of an enum file is its first element. */
function linesOf({ kind, text = '' }: Item): string[] {
  if (kind !== 'enum') return text.split('\n');
  return ['', ...(readEnumFile(text)?.elements ?? []).map((e) => `${e.name} = ${e.value}${e.label && ` (${e.label})`}`)];
}

export const isClassName = (name: string): boolean => /^[A-Za-z_]\w*$/.test(name);

/** Changes "class OldName" to the new name, if the file declares a class with its own name. */
export function renameClass(text: string, from: string, to: string): string {
  if (!isClassName(from) || !isClassName(to)) return text;
  return text.replace(new RegExp(`(^|[^\\w'"/])(class\\s+)${from}(?!\\w)`, 'i'), (_all, before: string, word: string) => before + word + to);
}
