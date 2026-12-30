// The engine under load: the index of the rows, work in parts, the memory of a program and Stop.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { compile, start, type Execution, type StoredData } from '../src/engine/engine.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import { writeTableFile } from '../src/engine/tables.ts';
import { memoryBudget, Runner } from '../src/worker/client.ts';
import { LogBuffer } from '../src/worker/log-buffer.ts';
import { MAX_LOG_SIZE, MAX_LOG_TEXT, type Outcome, type Reply, type Request } from '../src/worker/protocol.ts';
import { run } from './helpers.ts';

/** Numbers that look like chance but are the same each time. */
function dice(seed: number): (below: number) => number {
  return (below) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * below);
  };
}

const THING = writeTableFile('public class Thing extends common\n{\n}\n', {
  label: 'Things', type: 'Regular', company: true, created: false, modified: false,
  fields: [
    { name: 'No', type: 'int', label: 'No', mandatory: false },
    { name: 'Code', type: 'str 10', label: 'Code', mandatory: false },
    { name: 'Kind', type: 'int', label: 'Kind', mandatory: false },
  ],
  indexes: [{ name: 'NoIdx', fields: ['No'], unique: true }],
});

interface Thing { no: number; code: string; kind: number; company: string }

/** Changes rows by chance and says after each step what several selects must find. The answer comes from plain lists. */
function changes(seed: number, count: number): { code: string; expected: string[] } {
  const next = dice(seed);
  const lines = ['Thing t, u; str found; int no;', 'void say(str _found) { info(_found); }'];
  const expected: string[] = [];
  let things: Thing[] = [];
  let before: Thing[] | undefined;
  let company = 'dat';
  let no = 0;
  const code = (): string => `c${next(6)}`;
  const mine = (): Thing[] => things.filter((t) => t.company === company);
  const ask = (select: string, answer: Thing[]): void => {
    lines.push(`found = ""; while select ${select} { found += int2Str(t.No) + " "; } say(found);`);
    expected.push(answer.map((t) => `${t.no} `).join(''));
  };
  for (let i = 0; i < count; i++) {
    const [c, d, k] = [code(), code(), next(4)];
    switch (next(9)) {
      case 0:
      case 1:
      case 2:
        no++;
        lines.push(`t.clear(); t.No = ${no}; t.Code = "${c}"; t.Kind = ${k}; t.insert();`);
        things = [...things, { no, code: c, kind: k, company }];
        break;
      case 3: {
        lines.push(`${before ? '' : 'ttsbegin; '}while select forupdate t where t.Code == "${c}" { t.Code = "${d}"; t.Kind = ${k}; t.update(); }${before ? '' : ' ttscommit;'}`);
        things = things.map((t) => (t.code === c && t.company === company ? { ...t, code: d, kind: k } : t));
        break;
      }
      case 4:
        lines.push(`update_recordset t setting Code = "${d}" where t.Kind == ${k};`);
        things = things.map((t) => (t.kind === k && t.company === company ? { ...t, code: d } : t));
        break;
      case 5:
        lines.push(`delete_from t where t.Code == "${c}" && t.Kind == ${k};`);
        things = things.filter((t) => t.code !== c || t.kind !== k || t.company !== company);
        break;
      case 6:
        if (before) {
          const isBack = next(3) > 0;
          lines.push(isBack ? 'ttsabort;' : 'ttscommit;');
          if (isBack) things = before;
          before = undefined;
        } else {
          lines.push('ttsbegin;');
          before = things;
        }
        break;
      case 7:
        if (company === 'dat') lines.push('changecompany("usmf") {');
        else lines.push('}');
        company = company === 'dat' ? 'usmf' : 'dat';
        lines.push('t = null;');
        break;
    }
    // Case does not matter in a database.
    ask(`t where t.Code == "${c.toUpperCase()}"`, mine().filter((t) => t.code === c));
    ask(`t where t.Kind == ${k} && t.Code == "${d}"`, mine().filter((t) => t.kind === k && t.code === d));
    lines.push(`no = ${next(no + 1)}; select firstonly t where t.No == no; say(t ? t.Code : "none");`);
    expected.push(mine().find((t) => t.no === Number(/no = (\d+)/.exec(lines.at(-1)!)![1]))?.code ?? 'none');
    if (i % 10 === 0) {
      ask(`t exists join u where u.Code == t.Code && u.No != t.No && u.Kind == ${k}`, mine().filter((t) => mine().some((u) => u.code === t.code && u.no !== t.no && u.kind === k)));
      lines.push('select count(RecId) from t join u where u.Kind == t.Kind; say(int642Str(t.RecId));');
      expected.push(String(mine().reduce((sum, t) => sum + mine().filter((u) => u.kind === t.kind).length, 0)));
    }
  }
  if (company !== 'dat') lines.push('}');
  if (before) lines.push('ttscommit;');
  return { code: lines.join('\n'), expected };
}

test('selects by an index find the same as a look at all rows, after every kind of change', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { code, expected } = changes(seed, 120);
    const { log, errors, failure } = run(code, { 'Thing.table': THING });
    assert.deepEqual(errors, []);
    assert.equal(failure, undefined);
    assert.deepEqual(log, expected, `seed ${seed}`);
  }
});

const FILES = [{ id: 'first', name: 'first', text: '' }];
function begin(text: string, data: StoredData = practiceData(), memory?: number): { execution: Execution; log: string[] } {
  const log: string[] = [];
  const started = start(compile([{ ...FILES[0], text }]), 'first', { log: (_, t) => void log.push(t), cutLog: (n) => void (log.length = n) }, undefined, { data, memory });
  assert.ok(started.ok, 'reason' in started ? started.reason : JSON.stringify('diagnostics' in started && started.diagnostics));
  return { execution: started.execution, log };
}

const GROUPS = `CustGroup g; RecordInsertList l = new RecordInsertList(tableNum(CustGroup)); int i;
for (i = 1; i <= 3000; i++) { g.clear(); g.CustGroup = strFmt("G%1", i); g.Name = strFmt("N%1", (i * 7919) mod 1009); l.add(g); }
`;

test('a program gives the same when each long step is cut into parts', () => {
  const code = `${GROUPS}
ttsbegin; l.insertDatabase(); ttscommit;
str s; int n;
while select g order by Name desc, CustGroup where g.CustGroup like "G*" { n++; if (n mod 500 == 0) s += g.CustGroup + " "; }
info(s);
CustGroup h;
select count(RecId) from g join h where h.Name == g.Name && h.CustGroup != g.CustGroup; info(int642Str(g.RecId));
while select maxof(CustGroup), count(RecId) from g group by Name where g.Name like "N10*" { s += g.CustGroup; } info(s);
ttsbegin; update_recordset g setting Name = g.Name + "x" where g.CustGroup like "G1*"; ttscommit;
ttsbegin; delete_from g where g.Name like "*x"; ttsabort;
select count(RecId) from g where g.Name like "*x"; info(int642Str(g.RecId));
Query q = new Query(); q.addDataSource(tableNum(CustGroup)).addSortField(fieldNum(CustGroup, Name));
QueryRun r = new QueryRun(q); n = 0; while (r.next()) { n++; } info(int2Str(n));
Set a = new Set(Types::Integer); Set b = new Set(Types::Integer); List c = new List(Types::Integer);
for (i = 1; i <= 3000; i++) { a.add(i); b.add(i * 2); c.addEnd(i); }
info(int2Str(Set::union(a, b).elements() + Set::intersection(a, b).elements() * 10000)); c.appendList(c); info(int2Str(c.elements()));`;
  const whole = begin(code);
  while (whole.execution.run(1_000_000) === 'running');
  const cut = begin(code);
  let slices = 0;
  while (cut.execution.run(1_000_000, 0) === 'running') slices++;
  assert.equal(whole.execution.failure, undefined);
  assert.deepEqual(cut.log, whole.log);
  assert.equal(cut.execution.state.steps, whole.execution.state.steps, 'waiting is no step');
  assert.ok(slices > 100);
  assert.deepEqual(whole.log.slice(-3), ['3004', '15004500', '6000']);
});

/** Runs until a step is half done, and stops there. */
function stopInside(execution: Execution, parts: number): void {
  let inside = 0;
  while (inside < parts) {
    assert.equal(execution.run(1_000_000, 0), 'running');
    if (execution.state.work) inside++;
  }
  execution.end();
}

test('Stop inside of a change of many rows takes back what the statement did', () => {
  const rows = (data?: StoredData): number | undefined => data?.tables.custgroup?.rows.length;
  const { execution } = begin(`${GROUPS} l.insertDatabase();`);
  const before = practiceData().tables.custgroup.rows.length;
  stopInside(execution, 12);
  assert.equal(rows(execution.changes) ?? before, before);

  const filled = begin(`${GROUPS} l.insertDatabase();`);
  while (filled.execution.run(1_000_000) === 'running');
  const data = { ...practiceData(), ...filled.execution.changes, tables: { ...practiceData().tables, ...filled.execution.changes!.tables } };
  assert.equal(rows(data), before + 3000);
  for (const change of ['update_recordset g setting Name = "new";', 'delete_from g;']) {
    for (const parts of [2, 6, 11]) {
      const stopped = begin(`CustGroup g; ${change}`, data).execution;
      stopInside(stopped, parts);
      const left = stopped.changes?.tables.custgroup ?? data.tables.custgroup;
      assert.deepEqual(left.rows, data.tables.custgroup.rows, `${change} after ${parts} parts`);
    }
  }
});

test('an open transaction changes no table for the page, only the numbers it used are gone', () => {
  const ends = (code: string): StoredData | undefined => {
    const { execution } = begin(`CustGroup g; PaymTerm v; ${code}`);
    while (execution.run(1_000_000) === 'running');
    return execution.changes;
  };
  const add = 'g.CustGroup = "NEW"; g.insert();';
  assert.equal(ends('select g; info(g.Name);'), undefined);
  for (const code of [`ttsbegin; ${add} ttsabort;`, `ttsbegin; ${add} throw error("no");`]) {
    const changes = ends(code)!;
    assert.deepEqual(Object.keys(changes.tables), [], code);
    assert.equal(changes.nextRecId, practiceData().nextRecId + 1n, code);
  }
  assert.deepEqual(Object.keys(ends(`ttsbegin; ${add} ttscommit; ttsbegin; v.PaymTermId = "NEW"; v.insert(); ttsabort;`)!.tables), ['custgroup']);
  assert.deepEqual(Object.keys(ends(`ttsbegin; ttsbegin; ${add} ttscommit; ttscommit;`)!.tables), ['custgroup']);
});

test('a container keeps its value when another one grows out of it', () => {
  const { log } = run(`container a, b, c; int i;
for (i = 1; i <= 100; i++) { a += i; }
b = a; b += "b"; c = a; c += "c"; a += a;
info(strFmt("%1 %2 %3", conLen(a), conLen(b), conLen(c)));
info(strFmt("%1 %2 %3", conPeek(a, 101), conPeek(b, 101), conPeek(c, 101)));
container d = b; d += 1; b = conPoke(b, 1, 9); info(strFmt("%1 %2 %3", conPeek(b, 1), conPeek(d, 1), conLen(d)));
void grow(container _c) { _c += 5; info(int2Str(conLen(_c))); } grow(c); info(int2Str(conLen(c)));`);
  assert.deepEqual(log, ['200 101 101', '1 b c', '9 1 102', '102', '101']);
});

test('a program that fills the memory ends with the line and the likely cause', () => {
  const small = 8 * 2 ** 20;
  const ends = (code: string, others: Record<string, string> = {}): string => {
    const { failure, errors } = run(code, others, {}, [], { memory: small, data: practiceData() });
    assert.deepEqual(errors, []);
    assert.equal(failure?.kind, 'limit', code);
    return `${failure.line}: ${failure.message}`;
  };
  const START = 'The program fills the memory of the playground (8 MB). The likely cause: ';
  const cause = (code: string, others?: Record<string, string>): string => {
    const text = ends(code, others);
    assert.ok(text.includes(START), text);
    assert.match(text, /Does a loop go on without an end\?$/);
    return text.replace(START, '').replace(/ Does a loop.*$/, '').replace(/[\d,]{4,}/, 'n');
  };
  assert.equal(cause('List l = new List(Types::String);\nwhile (true)\n{\n    l.addEnd("a");\n}'), '4: a List with n elements.');
  assert.equal(cause('int i; Map m = new Map(Types::Integer, Types::Integer);\nwhile (true) { i++; m.insert(i, i); }'), '2: a Map with n keys.');
  assert.equal(cause('int i; Set s = new Set(Types::Integer);\nwhile (true) { i++; s.add(i); }'), '2: a Set with n elements.');
  assert.equal(cause('int i; Map m = new Map(Types::Integer, Types::Class);\nwhile (true) { i++; List l = new List(Types::Integer); l.addEnd(i); m.insert(i, l); }'), '2: a Map with n keys.');
  assert.equal(cause('container c;\nwhile (true) { c += [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]; }'), '2: a container with n elements.');
  assert.equal(cause('int i; Map m = new Map(Types::Integer, Types::String);\nwhile (true) { i++; m.insert(i, strRep("ab", 5000) + int2Str(i)); }'), '2: very long texts, n characters together.');
  assert.equal(cause('int a[]; int i;\nwhile (true) { i++; a[i] = i; }'), '2: an array with n elements.');
  assert.equal(cause('CustGroup g; int i;\nwhile (true) { i++; g.clear(); g.CustGroup = strFmt("G%1", i); g.insert(); }'), '2: the table CustGroup with n rows.');
  assert.equal(cause('var l = new System.Collections.ArrayList();\nwhile (true) { l.Add(1); }'), '2: an ArrayList with n elements.');
  assert.equal(cause('class N { public N next; }\nclass R { public static void main(Args _args) { N first, n; while (true) { n = new N(); n.next = first; first = n; } } }'), '2: n objects of N.');
});

test('memory that nobody can reach any more does not count', () => {
  const { failure, log } = run(`int i, n; str s; container c; List l;
for (i = 1; i <= 100000; i++) { s = strRep("x", 1000) + int2Str(i); c = [i, s]; l = new List(Types::String); l.addEnd(s); n += l.elements(); }
info(int2Str(n));`, {}, {}, [], { memory: 4 * 2 ** 20 });
  assert.equal(failure, undefined);
  assert.deepEqual(log, ['100000']);
});

test('deep recursion has a limit of its own', () => {
  assert.deepEqual(run('int f(int n) { return n == 0 ? 0 : 1 + f(n - 1); }\ninfo(int2Str(f(40000)));').log, ['40000']);
  assert.match(run('void f() { f(); }\nf();').failure!.message, /^More than 50,000 calls are open at once/);
});

test('lists that are too long for a call of JavaScript', () => {
  const { failure, log, errors } = run(`int i; var a = new System.Collections.Generic.List<System.Int32>(); for (i = 200000; i > 0; i--) { a.Add(i); }
var b = new System.Collections.Generic.List<System.Int32>(a); b.AddRange(a); b.Sort(); b.InsertRange(1, a); i = b.get_Count(); info(int2Str(i)); i = b.get_Item(1); info(int2Str(i));
System.Int32[] x = a.ToArray(); System.Array::Sort(x); i = x.GetValue(0); info(int2Str(i));`);
  assert.deepEqual(errors, []);
  assert.equal(failure, undefined);
  assert.deepEqual(log, ['600000', '200000', '1']);
});

test('the messages of a run together have a limit', () => {
  const buffer = new LogBuffer();
  const text = 'x'.repeat(MAX_LOG_TEXT);
  const most = MAX_LOG_SIZE / MAX_LOG_TEXT + 1;
  for (let i = 0; i < most + 5; i++) buffer.add({ level: 'info', text });
  const update = buffer.take()!;
  assert.equal(update.items.length, most);
  assert.equal(update.dropped, 5);
  // retry takes messages back, so there is room again.
  buffer.cut(1);
  buffer.add({ level: 'info', text: 'y' });
  assert.deepEqual(buffer.take(), { keep: 1, items: [{ level: 'info', text: 'y' }], dropped: 0 });
});

test('a phone has a smaller budget', () => {
  const mb = (gigabytes: number, isPhone: boolean): number => memoryBudget(gigabytes, isPhone) / 2 ** 20;
  assert.deepEqual([mb(8, false), mb(4, false), mb(2, false), mb(8, true)], [256, 160, 96, 96]);
});

// ---- the page's side of a worker

class FakeWorker {
  static all: FakeWorker[] = [];
  sent: Request[] = [];
  isOver = false;
  onmessage?: (e: { data: Reply }) => void;
  onerror?: (e: { message: string; preventDefault(): void }) => void;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: Request): void {
    this.sent.push(m);
  }
  terminate(): void {
    this.isOver = true;
  }
}

test('a worker that dies or does not react is replaced, and the next run works', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  Object.assign(globalThis, { Worker: FakeWorker, matchMedia: () => ({ matches: false }) });
  t.after(() => mock.timers.reset());
  const runner = new Runner();
  const ends: { outcome: Outcome; changes?: StoredData }[] = [];
  const data = practiceData();
  const begin = (): FakeWorker => {
    runner.run(FILES, 'first', data, { log() {}, ask: async () => undefined, paused() {}, finished: (outcome, changes) => void ends.push({ outcome, changes }) });
    assert.ok(runner.running);
    return FakeWorker.all.at(-1)!;
  };
  const reply = (w: FakeWorker, m: Record<string, unknown>): void => w.onmessage!({ data: { id: (w.sent.at(-1) as { id: number }).id, ...m } as Reply });

  // It says nothing any more.
  let worker = begin();
  t.mock.timers.tick(11_000);
  reply(worker, { t: 'alive' });
  t.mock.timers.tick(11_000);
  assert.equal(ends.length, 0, 'a program that says something goes on');
  t.mock.timers.tick(2000);
  assert.ok(worker.isOver);
  assert.match((ends[0].outcome as { reason: string }).reason, /^The program no longer answers\..*The rows are those from before the run\.$/);

  // Stop: no word from the worker.
  worker = begin();
  assert.equal(FakeWorker.all.length, 2);
  runner.stop();
  t.mock.timers.tick(249);
  assert.equal(ends.length, 1);
  t.mock.timers.tick(1);
  assert.ok(worker.isOver);
  assert.equal(ends[1].outcome.kind === 'stopped' && ends[1].outcome.isLost, true);

  // Stop: the worker says that it has heard it, and then sends the rows.
  worker = begin();
  runner.stop();
  reply(worker, { t: 'stopping' });
  t.mock.timers.tick(3000);
  assert.ok(!worker.isOver);
  reply(worker, { t: 'finished', outcome: { kind: 'stopped', ms: 5 }, changes: data });
  assert.deepEqual(ends[2], { outcome: { kind: 'stopped', ms: 5 }, changes: data });
  t.mock.timers.tick(20_000);
  assert.equal(ends.length, 3, 'nobody watches a program that has ended');

  // An error that no part of the engine has expected.
  worker = begin();
  worker.onerror!({ message: 'Uncaught RangeError: Out of memory', preventDefault() {} });
  assert.match((ends[3].outcome as { reason: string }).reason, /needs more memory/);
  worker = begin();
  reply(worker, { t: 'finished', outcome: { kind: 'done', ms: 1, files: [], isClean: true } });
  assert.equal(ends[4].outcome.kind, 'done');
});
