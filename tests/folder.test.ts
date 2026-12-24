import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENDINGS } from '../src/store/archive.ts';
import { NO_STATE, pathOf, syncFolder, type Disk, type SyncReport, type TextCache } from '../src/store/folder.ts';
import { isFile, NameProblem, Workspace } from '../src/store/workspace.ts';

/** A folder in memory. With ignoreCase, a.xpp and A.xpp are the same file, as on Windows and macOS. */
class MemoryDisk implements Disk {
  files = new Map<string, string>();
  folders = new Set<string>();
  writes = 0;
  private clock = 0;
  private readonly stamps = new Map<string, number>();
  private readonly ignoreCase: boolean;

  constructor(files: Record<string, string> = {}, ignoreCase = false) {
    this.ignoreCase = ignoreCase;
    for (const [path, text] of Object.entries(files)) this.change(path, text);
  }

  private real(path: string): string {
    return (this.ignoreCase && [...this.files.keys()].find((p) => p.toLowerCase() === path.toLowerCase())) || path;
  }

  /** What another program does. */
  change(path: string, text: string): void {
    const names = path.split('/').slice(0, -1);
    names.forEach((_, i) => this.folders.add(names.slice(0, i + 1).join('/')));
    const real = this.real(path);
    this.files.set(real, text);
    this.stamps.set(real, ++this.clock);
  }

  async list(): ReturnType<Disk['list']> {
    return {
      files: [...this.files].filter(([path]) => ENDINGS.some(([end]) => path.endsWith(end))).map(([path, text]) => ({ path, stamp: String(this.stamps.get(path)), read: async () => text })),
      folders: [...this.folders],
    };
  }
  async write(path: string, text: string): Promise<string> {
    this.writes++;
    this.change(path, text);
    return String(this.stamps.get(this.real(path)));
  }
  async remove(path: string): Promise<void> {
    this.files.delete(this.real(path));
  }
  async makeFolder(path: string): Promise<void> {
    this.folders.add(path);
  }
  async removeEmptyFolder(path: string): Promise<void> {
    if (![...this.files.keys(), ...this.folders].some((p) => p.startsWith(`${path}/`))) this.folders.delete(path);
  }
  get all(): string[] {
    return [...this.files].map(([path, text]) => `${path}=${text}`).sort();
  }
}

class Both {
  readonly w = new Workspace();
  readonly id = this.w.create('project', 'P', null).id;
  readonly disk: MemoryDisk;
  state = NO_STATE;
  private readonly cache: TextCache = new Map();

  constructor(files: Record<string, string> = {}, ignoreCase = false) {
    this.disk = new MemoryDisk(files, ignoreCase);
  }
  async sync(): Promise<SyncReport> {
    const report = await syncFolder(this.w, this.id, this.state, this.disk, this.cache);
    this.state = report.state;
    return report;
  }
  get page(): string[] {
    return this.w.files(this.id).map((f) => `${pathOf(this.w, f)}=${f.text}`).sort();
  }
  file(path: string): string {
    return this.w.files(this.id).find((f) => pathOf(this.w, f) === path)!.id;
  }
}

test('a folder becomes a project, and later changes go both ways', async () => {
  const b = new Both({ 'A.xpp': 'info("a");', 'Rules/B.xpp': 'class B\n{\n}\n', 'Rules/Q.sql': 'SELECT 1', 'photo.png': 'x' });
  await b.sync();
  assert.deepEqual(b.page, ['A.xpp=info("a");', 'Rules/B.xpp=class B\n{\n}\n', 'Rules/Q.sql=SELECT 1']);
  assert.equal(b.disk.writes, 0);
  b.w.setText(b.file('A.xpp'), 'info("b");');
  b.disk.change('Rules/Q.sql', 'SELECT 2');
  const report = await b.sync();
  assert.deepEqual([report.fromFolder, report.conflicts], [['Q'], []]);
  assert.equal(b.disk.files.get('A.xpp'), 'info("b");');
  assert.equal(b.w.get(b.file('Rules/Q.sql'))!.text, 'SELECT 2');
  // Nothing changed, so nothing is written.
  const { writes } = b.disk;
  await b.sync();
  assert.equal(b.disk.writes, writes);
});

test('renames, moves and deletes reach the folder, and other files stay', async () => {
  const b = new Both({ 'Old/A.xpp': 'class A\n{\n}\n', 'Old/photo.png': 'x', 'B.xpp': '1', 'C.xpp': '2' });
  await b.sync();
  b.w.rename(b.file('Old/A.xpp'), 'Z');
  const folder = b.w.create('folder', 'New', b.id);
  b.w.move(b.file('Old/Z.xpp'), folder.id);
  b.w.remove(b.w.children(b.id).find((i) => i.name === 'Old')!.id);
  b.w.remove(b.file('B.xpp'));
  await b.sync();
  assert.deepEqual(b.disk.all, ['C.xpp=2', 'New/Z.xpp=class Z\n{\n}\n', 'Old/photo.png=x']);
  b.w.undoDelete();
  await b.sync();
  assert.equal(b.disk.files.get('B.xpp'), '1');
});

test('two files can swap their names', async () => {
  const b = new Both({ 'A.xpp': '1', 'B.xpp': '2' });
  await b.sync();
  const [a, c] = [b.file('A.xpp'), b.file('B.xpp')];
  b.w.rename(a, 'T');
  b.w.rename(c, 'A');
  b.w.rename(a, 'B');
  await b.sync();
  assert.deepEqual(b.disk.all, ['A.xpp=2', 'B.xpp=1']);
});

test('a new name that differs only in capital letters works on Windows too', async () => {
  for (const ignoreCase of [true, false]) {
    const b = new Both({ 'price.xpp': '1' }, ignoreCase);
    await b.sync();
    b.w.rename(b.file('price.xpp'), 'Price');
    await b.sync();
    assert.deepEqual(b.disk.all, ['Price.xpp=1']);
  }
});

test('when both sides changed a file, the text of the page is not lost', async () => {
  const b = new Both({ 'A.xpp': '1' });
  await b.sync();
  b.w.setText(b.file('A.xpp'), 'mine');
  b.disk.change('A.xpp', 'theirs');
  const { conflicts } = await b.sync();
  assert.deepEqual(conflicts.map((c) => c.mine), ['mine']);
  assert.deepEqual([b.page, b.disk.all], [['A.xpp=theirs'], ['A.xpp=theirs']]);
  // Deleted there, changed here: the change wins.
  b.w.setText(b.file('A.xpp'), 'again');
  b.disk.files.delete('A.xpp');
  await b.sync();
  assert.deepEqual(b.disk.all, ['A.xpp=again']);
  // Deleted here, changed there: the same the other way round.
  b.w.remove(b.file('A.xpp'));
  b.disk.change('A.xpp', 'new');
  await b.sync();
  assert.deepEqual([b.page, b.disk.all], [['A.xpp=new'], ['A.xpp=new']]);
});

test('files from Windows keep the ends of their lines and their mark', async () => {
  const b = new Both({ 'A.xpp': '\uFEFFinfo("a");\r\ninfo("b");\r\n', 'B.xpp': 'x\n' });
  await b.sync();
  assert.equal(b.w.get(b.file('A.xpp'))!.text, 'info("a");\ninfo("b");\n');
  assert.equal(b.disk.writes, 0);
  b.w.setText(b.file('A.xpp'), 'info("c");\n');
  await b.sync();
  assert.equal(b.disk.files.get('A.xpp'), '\uFEFFinfo("c");\r\n');
});

test('a file that the page cannot take is named and stays as it is', async () => {
  const b = new Both({ 'A.xpp': '1', 'a.xpp': '2', '1st.table.xpp': '3' });
  const { skipped } = await b.sync();
  assert.deepEqual(skipped, ['a.xpp', '1st.table.xpp']);
  await b.sync();
  assert.equal(b.disk.all.length, 3);
});

test('after random changes on both sides, both have the same files and no text is lost', async () => {
  let seed = 5;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor(((seed >>> 8) / 2 ** 24) * n);
  };
  for (let round = 0; round < 150; round++) {
    const b = new Both({ 'A.xpp': 'a', 'F/B.xpp': 'b', 'F/G/C.sql': 'c' }, round % 2 === 0);
    await b.sync();
    for (let step = 0; step < 6; step++) {
      const fresh: string[] = [];
      const text = (): string => fresh[fresh.push(`text ${round}-${step}-${fresh.length}`) - 1];
      /** Texts that somebody replaced or deleted on purpose. */
      const gone = new Set<string>();
      for (let i = next(5); i >= 0; i--) {
        const items = b.w.tree(b.id);
        const item = items[next(items.length)];
        const parents = items.filter((x) => !isFile(x));
        const paths = [...b.disk.files.keys()];
        const path = paths[next(paths.length)];
        try {
          switch (next(9)) {
            case 0:
            case 1:
              if (!isFile(item)) break;
              gone.add(item.text!);
              b.w.setText(item.id, text());
              break;
            case 2:
              if (item.kind !== 'project') b.w.rename(item.id, 'ABCDFG'[next(6)]);
              break;
            case 3:
              if (item.kind !== 'project') b.w.remove(item.id).forEach((x) => gone.add(x.text ?? ''));
              break;
            case 4:
              b.w.move(item.id, parents[next(parents.length)].id);
              break;
            case 5: {
              const [kind, name, parent] = [next(2) ? 'class' : 'sql', 'ABCDFG'[next(6)], parents[next(parents.length)].id] as const;
              b.w.create(kind, b.w.checkName(kind, name, parent), parent, text());
              break;
            }
            case 6:
              if (!path) break;
              gone.add(b.disk.files.get(path)!);
              b.disk.change(path, text());
              break;
            case 7:
              if (!path) break;
              gone.add(b.disk.files.get(path)!);
              b.disk.files.delete(path);
              break;
            default: {
              const to = `${['', 'F/', 'H/'][next(3)]}${'ABCD'[next(4)]}.xpp`;
              gone.add(b.disk.files.get(to) ?? '');
              b.disk.change(to, text());
            }
          }
        } catch (e) {
          if (!(e instanceof NameProblem)) throw e;
        }
      }
      const { conflicts, skipped } = await b.sync();
      const taken = b.disk.all.filter((x) => !skipped.some((s) => x.startsWith(`${s}=`)));
      assert.deepEqual(b.page, taken, `round ${round}, step ${step}`);
      const there = new Set([...b.disk.files.values(), ...conflicts.map((c) => c.mine), ...gone]);
      assert.deepEqual(fresh.filter((t) => !there.has(t)), [], `round ${round}, step ${step}`);
    }
  }
});
