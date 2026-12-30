// npm run stress: programs that need much time or memory, each with a fixed limit. A name behind it runs only the cases that contain it.
// Each case runs in a process of its own, in slices like in the worker of the page.
// The programs were written for this file. Their answers come from arithmetic, not from the engine.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { compile, start, type Execution } from '../src/engine/engine.ts';
import { practiceData } from '../src/engine/practice/rows.ts';

interface Stress {
  code: string;
  /** What the last message must be, or a part of the error that must end the program. */
  says?: string;
  fails?: RegExp;
  ms: number;
  mb: number;
  /** Stop also comes at several moments of the run. */
  stop?: boolean;
}

/** The longest time in which the worker cannot hear Stop, and the longest time until the rows are ready after it. */
const SLICE_MS = 100;
const STOP_MS = 300;
/** The machines of GitHub are slower than the laptop that these limits were measured on. */
const FACTOR = process.env.CI ? 2.5 : 1;
/** A busy computer makes a program slower, never faster. So one good attempt is enough. */
const ATTEMPTS = 3;
const AT_ONCE = 2;

/** Adds rows with the keys G1, G2 and so on. */
const groups = (count: number, more: string): string => `CustGroup g; RecordInsertList list = new RecordInsertList(tableNum(CustGroup)); int i, n;
ttsbegin;
for (i = 1; i <= ${count}; i++) { g.clear(); g.CustGroup = strFmt("G%1", i); g.Name = strFmt("N%1", (i * 7919) mod 100003); list.add(g); }
list.insertDatabase();
${more}`;
const loop = (count: number, before: string, body: string, after: string): string => `int i; ${before}\nfor (i = 1; i <= ${count}; i++) { ${body} }\n${after}`;

const CASES: Record<string, Stress> = {
  // The targets of the owner.
  'container += 100,000 times': { code: loop(100_000, 'container c;', 'c += i;', 'info(strFmt("%1 %2", conLen(c), conPeek(c, 100000)));'), says: '100000 100000', ms: 2000, mb: 300 },
  'map with 200,000 text keys': { code: loop(200_000, 'Map m = new Map(Types::String, Types::Integer);', 'm.insert(int2Str(i), i);', 'info(strFmt("%1 %2", m.elements(), m.lookup("199999")));'), says: '200000 199999', ms: 2000, mb: 300 },
  '20,000 selects by key in 20,000 rows': { code: groups(20_000, 'ttscommit; for (i = 1; i <= 20000; i++) { select firstonly g where g.CustGroup == strFmt("G%1", i); if (g) n++; } info(int2Str(n));'), says: '20000', ms: 2000, mb: 350 },

  'loop of 10 million steps': { code: loop(10_000_000, 'int64 s;', 's += i mod 7;', 'info(int642Str(s));'), says: '29999997', ms: 3000, mb: 200 },
  'sums of 500,000 reals': { code: loop(500_000, 'real r;', 'r += i / 2;', 'info(num2Str(r, 0, 1, 1, 0));'), says: '62500125000.0', ms: 3000, mb: 250 },
  'text of 1 million characters': { code: loop(1_000_000, 'str s;', 's += "x";', 'info(int2Str(strLen(s)));'), says: '1000000', ms: 3000, mb: 300 },
  'functions for a text of 8 million characters': { code: `${loop(20, 'str s = "abcdefgh";', 's += s;', '')}
info(int2Str(strLen(strRem(s, "ab")))); info(int2Str(strLen(strKeep(s, "ab")))); info(int2Str(strScan(s, "zz", 1, strLen(s))));
info(int2Str(strFind(s, "z", 1, strLen(s)))); info(int2Str(strLen(strReplace(s, "abcd", "x"))));`, says: '5242880', ms: 6000, mb: 500 },
  'recursion of 40,000 calls': { code: 'int f(int n) { return n == 0 ? 0 : 1 + f(n - 1); }\ninfo(int2Str(f(40000)));', says: '40000', ms: 1000, mb: 250 },
  '3 million calls': { code: 'int f(int n) { return n < 2 ? n : f(n - 1) + f(n - 2); }\ninfo(int2Str(f(30)));', says: '832040', ms: 3000, mb: 200 },
  '200,000 exceptions': { code: loop(200_000, 'int n;', 'try { throw Exception::Error; } catch { n++; }', 'info(int2Str(n));'), says: '200000', ms: 5000, mb: 250 },
  '500,000 objects': { code: 'class P { int x; public void new(int _x) { x = _x; } public int get() { return x; } }\nclass R { public static void main(Args _args) { int i; int64 s; for (i = 1; i <= 500000; i++) { P p = new P(i); s += p.get(); } info(int642Str(s)); } }', says: '125000250000', ms: 2500, mb: 250 },
  'sieve up to 1 million': { code: 'boolean a[1000000]; int i, j, n; for (i = 2; i <= 1000000; i++) { if (!a[i]) { n++; for (j = i * 2; j <= 1000000; j += i) { a[j] = true; } } }\ninfo(int2Str(n));', says: '78498', ms: 2500, mb: 250 },
  'list, set and pack of 300,000 elements': { code: loop(300_000, 'List l = new List(Types::Integer); Set a = new Set(Types::Integer); Set b = new Set(Types::Integer);', 'l.addEnd(i); a.add(i); b.add(i + 100000);', 'Set u = Set::union(a, b); l = List::create(l.pack()); u = Set::create(u.pack()); info(strFmt("%1 %2 %3", l.elements(), u.elements(), Set::intersection(a, b).elements()));'), says: '300000 400000 200000', ms: 4000, mb: 400 },
  '50,000 messages': { code: loop(50_000, '', 'info(int2Str(i));', ''), says: '50000', ms: 1500, mb: 250 },

  'insertDatabase of 90,000 rows': { code: groups(90_000, 'ttscommit; select count(RecId) from g where g.CustGroup like "G*"; info(int642Str(g.RecId));'), says: '90000', ms: 4000, mb: 500, stop: true },
  'rollback of 90,000 rows': { code: groups(90_000, 'ttsabort; select count(RecId) from g where g.CustGroup like "G*"; info(int642Str(g.RecId));'), says: '0', ms: 4000, mb: 500, stop: true },
  'update and delete 90,000 rows, with rollback': { code: groups(90_000, 'ttscommit; ttsbegin; update_recordset g setting Name = g.Name + "x" where g.CustGroup like "G*"; delete_from g where g.CustGroup like "*1"; ttsabort; select count(RecId) from g where g.CustGroup like "G*" && g.Name like "*x"; info(int642Str(g.RecId));'), says: '0', ms: 6000, mb: 600, stop: true },
  'sort and group 90,000 rows': { code: groups(90_000, 'ttscommit; int64 all; while select g order by Name desc, CustGroup where g.CustGroup like "G*" { n++; } while select count(RecId) from g group by Name where g.CustGroup like "G*" { all += g.RecId; } info(int642Str(all + n));'), says: '180000', ms: 7000, mb: 600, stop: true },
  '20,000 updates one by one': { code: groups(20_000, 'ttscommit; ttsbegin; while select forupdate g where g.CustGroup like "G*" { g.Name = "new"; g.update(); } ttscommit; select count(RecId) from g where g.Name == "new"; info(int642Str(g.RecId));'), says: '20000', ms: 3000, mb: 400 },
  'join of 5,000 and 5,000 rows without an index': { code: groups(5000, 'ttscommit; CustGroup h; while select g join h where h.Name == g.Name && h.CustGroup like "G*" { n++; } info(int2Str(n));'), says: '5000', ms: 1500, mb: 300, stop: true },
  'count of a join of 9 million pairs': { code: groups(3000, 'ttscommit; CustGroup h; select count(RecId) from g where g.CustGroup like "G*" join h where h.CustGroup like "G*" && h.RecId != g.RecId; info(int642Str(g.RecId));'), says: '8997000', ms: 8000, mb: 300, stop: true },

  'join without a where': { code: groups(3000, 'ttscommit; CustGroup h, k; select count(RecId) from g join h join k;'), fails: /looks at more records than the playground allows/, ms: 20_000, mb: 300, stop: true },
  'endless text': { code: 'str s = "abcdefgh"; while (true) { s += s; }', fails: /^This text is longer than the playground allows/, ms: 1000, mb: 300 },
  'endless list': { code: 'List l = new List(Types::String); while (true) { l.addEnd("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"); }', fails: /^This List is longer than the playground allows/, ms: 4000, mb: 400 },
  'endless list of different texts': { code: 'int i; List l = new List(Types::String); while (true) { i++; l.addEnd(strFmt("This is the text with the number %1", i)); }', fails: /fills the memory .*(a List with|very long texts)/, ms: 12_000, mb: 900 },
  'endless map of lists': { code: 'int i; Map m = new Map(Types::Integer, Types::Class); while (true) { i++; List l = new List(Types::Integer); l.addEnd(i); m.insert(i, l); }', fails: /fills the memory .*(a Map with|objects of List)/, ms: 12_000, mb: 900 },
  'endless chain of objects': { code: 'class N { public N next; public int x; }\nclass R { public static void main(Args _args) { N first, n; while (true) { n = new N(); n.next = first; first = n; } } }', fails: /fills the memory .*objects of N/, ms: 12_000, mb: 900 },
  'endless container of containers': { code: 'container c; while (true) { c += [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "a", 1.5]; }', fails: /^This container is longer than/, ms: 8000, mb: 900 },
  'endless rows': { code: 'CustGroup g; int i; while (true) { i++; g.clear(); g.CustGroup = strFmt("G%1", i); g.insert(); }', fails: /longer than the playground allows \(100,000 rows\)/, ms: 4000, mb: 500 },
  'endless recursion': { code: 'str f(int n, str s, container c) { str t = s + int2Str(n); container d = c + [t]; return f(n + 1, t, d); }\nf(1, "", conNull());', fails: /calls are open at once|fills the memory/, ms: 12_000, mb: 900 },
  'endless ArrayList': { code: 'System.Collections.ArrayList l = new System.Collections.ArrayList(); while (true) { l.Add(1); }', fails: /more than 1 million elements/, ms: 8000, mb: 900 },
  'endless messages': { code: 'int i; while (i < 2000000) { i++; info(strFmt("message %1", i)); }', says: 'message 2000000', ms: 6000, mb: 300 },
};

interface Measured { ms: number; slice: number; mb: number; stop?: number; problem?: string }

function begin(code: string, log: { last?: string }): Execution {
  const started = start(compile([{ id: 'first', name: 'first', text: code }]), 'first', { log: (_, text) => void (log.last = text) }, undefined, { data: practiceData() });
  if (!started.ok) throw new Error('reason' in started ? started.reason : started.diagnostics.map((d) => `${d.line}: ${d.message}`).join('\n'));
  return started.execution;
}

/** Runs for some time as the worker does. Gives back the longest slice. */
function drive(execution: Execution, ms: number): number {
  const from = performance.now();
  let slice = 0;
  for (let now = from, status = 'running'; status === 'running' && now - from < ms; ) {
    status = execution.run(20_000, now + 24);
    const then = performance.now();
    slice = Math.max(slice, then - now);
    now = then;
  }
  return slice;
}

function measure({ code, says, fails, ms, stop }: Stress): Measured {
  const log: { last?: string } = {};
  const execution = begin(code, log);
  const from = performance.now();
  const slice = drive(execution, ms * FACTOR * 2);
  const result: Measured = { ms: performance.now() - from, slice, mb: process.resourceUsage().maxRSS / 1024 };
  const { failure, state } = execution;
  if (state.status === 'running') result.problem = 'does not end';
  else if (fails ? !failure || !fails.test(failure.message) : failure || log.last !== says) result.problem = `says ${failure?.message ?? log.last}`;
  if (stop) {
    result.stop = 0;
    for (const part of [0.15, 0.35, 0.55, 0.75, 0.95]) {
      const other = begin(code, {});
      drive(other, result.ms * part);
      const at = performance.now();
      other.end();
      void other.changes;
      result.stop = Math.max(result.stop, performance.now() - at + slice);
    }
  }
  return result;
}

const self = fileURLToPath(import.meta.url);
const [, , wanted = '', isChild] = process.argv;
if (isChild) {
  console.log(JSON.stringify(measure(CASES[wanted])));
} else {
  const names = Object.keys(CASES).filter((n) => n.toLowerCase().includes(wanted.toLowerCase()));
  const lines = new Map<string, string>();
  let bad = 0;
  const attempt = async (name: string): Promise<Measured> => {
    const child = spawn(process.execPath, ['--max-old-space-size=1200', self, name, 'child'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let [out, problem] = ['', ''];
    child.stdout.setEncoding('utf8').on('data', (text) => (out += text));
    child.stderr.setEncoding('utf8').on('data', (text) => (problem += text));
    await once(child, 'close');
    return out ? (JSON.parse(out) as Measured) : { ms: 0, slice: 0, mb: 0, problem: `the process died: ${/^.*(?:Error|FATAL).*$/m.exec(problem)?.[0] ?? problem.slice(0, 200)}` };
  };
  const check = async (name: string): Promise<void> => {
    const { ms, mb } = CASES[name];
    const limits = { ms: ms * FACTOR, slice: SLICE_MS * FACTOR, stop: STOP_MS * FACTOR, mb };
    for (let i = 1; ; i++) {
      const m = await attempt(name);
      const over = (['ms', 'slice', 'stop', 'mb'] as const).filter((k) => (m[k] ?? 0) > limits[k]);
      const isGood = !m.problem && !over.length;
      if (!isGood && i < ATTEMPTS && !m.problem) continue;
      if (!isGood) bad++;
      const cell = (value: number, limit: number, unit: string): string => `${Math.round(value)} of ${limit} ${unit}`.padStart(20);
      lines.set(name, `${isGood ? 'ok   ' : 'WRONG'} ${name.padEnd(48)}${cell(m.ms, limits.ms, 'ms')}${cell(m.slice, limits.slice, 'ms')}${m.stop === undefined ? ''.padStart(20) : cell(m.stop, limits.stop, 'ms')}${cell(m.mb, mb, 'MB')}${m.problem ? `\n      ${m.problem}` : ''}`);
      return;
    }
  };
  const queue = [...names];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let name; (name = queue.shift()); ) await check(name);
  }));
  console.log(`      ${''.padEnd(48)}${'time'.padStart(20)}${'longest slice'.padStart(20)}${'Stop'.padStart(20)}${'memory'.padStart(20)}`);
  for (const name of names) console.log(lines.get(name));
  console.log(`\n${names.length} programs, ${names.length - bad} within their limits, ${bad} not`);
  if (bad) process.exitCode = 1;
}
