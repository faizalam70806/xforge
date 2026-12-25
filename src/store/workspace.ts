// Projects, folders and files, without any knowledge of the screen or of the storage.

import { TEXT_ENDINGS } from '../engine/data/disk.ts';
import { readEnumFile } from '../engine/enums.ts';
import { readForm } from '../engine/forms.ts';
import { readDesign, splitTableFile } from '../engine/tables.ts';

export type ItemKind = 'project' | 'folder' | 'class' | 'enum' | 'table' | 'form' | 'label' | 'sql' | 'text';
export type FileKind = Exclude<ItemKind, 'project' | 'folder'>;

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
  /** Comes with the playground: nobody can change it, and it is not stored. */
  fixed?: true;
  /** The name of a copy. Only items with one can be copied. */
  copyAs?: string;
  /** An exercise: its text can change, but not its name or place. */
  task?: string;
  /** When somebody has solved it for the first time. */
  solved?: number;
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

/** Does the file declare a class or table with its own name? */
export const hasClass = (kind: ItemKind): boolean => kind === 'class' || kind === 'table' || kind === 'form';
/** A table and a form have two parts: a design in grids, and code. */
export const hasDesign = (kind?: string): boolean => kind === 'table' || kind === 'form';
/** Comes with the playground, so nobody can rename, move or delete it. */
export const isBound = (item: Item): boolean => item.fixed === true || item.task !== undefined;
export const isFile = (item: Item): boolean => item.kind !== 'project' && item.kind !== 'folder';

export class Workspace {
  private readonly items = new Map<string, Item>();
  private readonly deleted: Item[][] = [];
  private readonly listeners: ((change: Change, remote: boolean) => void)[] = [];

  constructor(items: Item[] = [], fixed: Item[] = []) {
    for (const item of items) if (item.task === undefined) this.items.set(item.id, item);
    const answers = new Map(items.map((i) => [i.id, i]));
    for (const item of fixed) {
      const { text = item.text, solved, changed = item.changed } = (item.task !== undefined && answers.get(item.id)) || {};
      this.items.set(item.id, item.task === undefined ? { ...item, fixed: true } : { ...item, text, solved, changed });
    }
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
    return this.sorted([...this.items.values()].filter((i) => i.kind === 'project' && !i.fixed));
  }

  /** The projects that come with the playground, in their own order. */
  get fixedProjects(): Item[] {
    return [...this.items.values()].filter((i) => i.kind === 'project' && i.fixed);
  }

  children(parent: string): Item[] {
    return this.sorted([...this.items.values()].filter((i) => i.parent === parent));
  }

  private sorted(items: Item[]): Item[] {
    // The examples go from easy to hard, so their folders stay in the order of their numbers.
    const rank = (i: Item): number => (i.kind === 'folder' || isBound(i) ? 0 : 1);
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
    const strict = { enum: 'an enum', table: 'a table', form: 'a form', label: 'a label file' }[kind as string];
    if (strict && !isClassName(clean)) throw new NameProblem(`The name of ${strict} has only letters, digits and _, and no digit in front.`);
    // Programs find a text file by its whole name, so the ending belongs to it.
    if (kind === 'text' && !TEXT_ENDINGS.some((end) => clean.toLowerCase().endsWith(end) && clean.length > end.length)) throw new NameProblem(`The name of a text file ends in ${TEXT_ENDINGS.join(', ').replace(/, (?=[^,]*$)/, ' or ')}.`);
    const siblings = parent === null ? this.projects : this.children(parent);
    const twin = siblings.find((i) => i.id !== self && (i.kind === 'sql') === (kind === 'sql') && (i.kind === 'label') === (kind === 'label') && (i.kind === 'text') === (kind === 'text') && i.name.toLowerCase() === clean.toLowerCase());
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
    return item !== undefined && !isFile(item) && !item.fixed;
  }

  private update(id: string, fields: Partial<Item>): Item {
    const item = { ...this.items.get(id)!, ...fields, changed: Date.now() };
    this.items.set(id, item);
    this.tell({ put: [item], remove: [] });
    return item;
  }

  rename(id: string, name: string): Item {
    const item = this.items.get(id)!;
    if (isBound(item)) throw new NameProblem(READ_ONLY);
    const clean = this.checkName(item.kind, name, item.parent, id);
    if (clean === item.name) return item;
    // In F&O the file and the class always have the same name, so the class follows.
    const text = hasClass(item.kind) ? renameClass(item.text!, item.name, clean) : undefined;
    return this.update(id, text === undefined ? { name: clean } : { name: clean, text });
  }

  setText(id: string, text: string): void {
    const item = this.items.get(id);
    if (item && isFile(item) && !item.fixed && item.text !== text) this.update(id, { text });
  }

  /** Notes that somebody has solved the exercise. Gives back false when that is not new. */
  solve(id: string): boolean {
    const item = this.items.get(id);
    if (item?.task === undefined || item.solved) return false;
    this.update(id, { solved: Date.now() });
    return true;
  }

  canMove(id: string, parent: string): boolean {
    const item = this.items.get(id);
    if (!item || isBound(item) || item.kind === 'project' || item.parent === parent || !this.canHold(parent)) return false;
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
    const item = this.items.get(id);
    if (item && isBound(item)) throw new NameProblem(READ_ONLY);
    const gone = this.tree(id);
    for (const item of gone) this.items.delete(item.id);
    this.deleted.push(gone);
    this.tell({ put: [], remove: gone.map((i) => i.id) });
    return gone;
  }

  /** Copies a file or a folder with everything in it. Gives back the copy of the item itself. */
  copy(id: string, parent: string): Item {
    const { kind, name, text, copyAs = name } = this.items.get(id)!;
    const free = this.freeName(kind, copyAs, parent);
    const item = this.create(kind, free, parent, text !== undefined && hasClass(kind) ? renameClass(text, copyAs, free) : text);
    for (const child of this.children(id)) this.copy(child.id, item.id);
    return item;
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
    for (const item of [...this.sorted([...this.items.values()].filter((i) => !isBound(i))), ...this.sorted([...this.items.values()].filter(isBound))]) {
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

/** The lines of a file as somebody reads them. Each one has the number that it has in the file. */
export function linesOf({ kind, text = '' }: Pick<Item, 'kind' | 'text'>): string[] {
  if (kind === 'class' || kind === 'sql') return text.split('\n');
  if (kind === 'form') {
    const { code, design } = splitTableFile(text);
    const form = readForm(design);
    const lines = code.replace(/\n$/, '').split('\n');
    if (!form) return lines;
    const can = [form.edit && 'change', form.create && 'add', form.delete && 'delete'].filter(Boolean).join(', ') || 'only look at';
    return [
      ...lines, '', `Form${form.caption && ` (${form.caption})`}${form.table && `: rows of ${form.table}, which somebody can ${can}`}`,
      ...form.fields.map((f) => `Column ${f.name}${f.label && ` (${f.label})`}${f.edit ? '' : ', locked'}`),
      '', ...form.buttons.map((b) => `Button ${b.name}${b.text && ` (${b.text})`}`),
    ];
  }
  if (kind === 'table') {
    const { code, design } = splitTableFile(text);
    const table = readDesign(design);
    const lines = code.replace(/\n$/, '').split('\n');
    if (!table) return lines;
    if (table.view) {
      return [
        ...lines,
        '',
        `View${table.label && ` (${table.label})`}`,
        ...table.fields.map((f) => `Field ${f.name}: ${f.total ? `${f.total} of ` : ''}${f.from}${f.label && ` (${f.label})`}`),
        '',
        ...table.view.sources.map((s) => `Table ${s.table}${s.name && ` as ${s.name}`}${s.on && `, joined where ${s.on}`}`),
        '',
        ...table.view.ranges.map((r) => `Only rows where ${r.field}: ${r.value}`),
      ];
    }
    const { label, type, company, created, modified } = table;
    const settings = [type, company ? 'own rows for each company' : 'the same rows for all companies', created && 'CreatedDateTime and CreatedBy', modified && 'ModifiedDateTime and ModifiedBy'];
    return [
      ...lines,
      '',
      `Table${label && ` (${label})`}: ${settings.filter(Boolean).join(', ')}`,
      ...table.fields.map((f) => `Field ${f.name}: ${f.type}${f.label && ` (${f.label})`}${f.mandatory ? ', mandatory' : ''}`),
      '',
      ...table.indexes.map((x) => `${x.unique ? 'Unique index' : 'Index'} ${x.name}: ${x.fields.join(', ')}`),
    ];
  }
  return ['', ...(readEnumFile(text)?.elements ?? []).map((e) => `${e.name} = ${e.value}${e.label && ` (${e.label})`}`)];
}

const READ_ONLY = 'This comes with the playground and cannot be changed.';

export const isClassName = (name: string): boolean => /^[A-Za-z_]\w*$/.test(name);

/** Changes "class OldName" to the new name, if the file declares a class with its own name. */
export function renameClass(text: string, from: string, to: string): string {
  if (!isClassName(from) || !isClassName(to)) return text;
  return text.replace(new RegExp(`(^|[^\\w'"/])(class\\s+)${from}(?!\\w)`, 'i'), (_all, before: string, word: string) => before + word + to);
}
