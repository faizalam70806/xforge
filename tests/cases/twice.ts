// The same work done in two ways must give the same messages: a program that runs normally and step by step in the debugger,
// and a program that is written in two styles. Nobody has to know the answer for this, only that both ways mean the same.

import { practiceData } from '../../src/engine/practice/rows.ts';
import { compile, start } from '../../src/engine/engine.ts';
import type { SourceFile } from '../../src/engine/source.ts';
import { EXAMPLE_LIST } from '../../src/examples.ts';
import { EXERCISE_LIST } from '../../src/exercises.ts';
import { generate, LEARN, messagesOf, sameLines, type Case, type Dice, type Kind, type Setting, type Verdict } from './case.ts';
import { knownPrograms, readCases, tablesOf, withoutTables } from './known.ts';
import { truth, whole } from './second-values.ts';
import { column, condition, dataHere, dump, FILES, lineOf, NAMES, tie, TABLES, type Source } from './sqlite.ts';

// ---- normally, and step by step

/** After so many stops the program runs on to its end. */
const STOPS = 4000;

/** Goes through a program with "step into" and looks at its variables now and then, which must not change anything. */
function stepped(files: SourceFile[], data = practiceData()): { log: string[]; stops: number } | string {
  const log: string[] = [];
  const started = start(compile(files), files[0].id, {
    log: (_level, text) => log.push(text),
    cutLog: (count) => (log.length = count),
  }, undefined, { data, debug: { step: true, breaks: [] } });
  if (!started.ok) return 'reason' in started ? started.reason : started.diagnostics.map((d) => d.message).join(' | ');
  const { execution } = started;
  let stops = 0;
  for (;;) {
    const status = execution.run(1000);
    if (status === 'paused') {
      stops++;
      if (stops % 7 === 0) for (const v of execution.stop!.calls[0]?.variables ?? []) if (v.ref) execution.inside(v.ref);
      execution.goOn(stops < STOPS ? (stops % 5 === 0 ? 'over' : 'into') : 'run');
    } else if (status === 'waiting') return 'asks something';
    else if (status !== 'running') return execution.failure ? `stops: ${execution.failure.message}` : { log, stops };
  }
}

function inDebugger(id: string, code: string, others: Record<string, string> = {}): Case {
  return {
    id: `step-${id}`,
    source: 'The same program without the debugger',
    code,
    check: () => {
      const normal = messagesOf(code, { others, data: practiceData() });
      if ('is' in normal) return normal;
      const steps = stepped([{ id: 'first', name: 'first', text: code }, ...Object.entries(others).map(([name, text]): SourceFile => {
        const [, short, kind] = /^(.*)\.(enum|table|label|form)$/.exec(name) ?? [];
        return kind ? { id: name, name: short, text, kind: kind as SourceFile['kind'] } : { id: name, name, text };
      })]);
      if (typeof steps === 'string') return { is: 'wrong', here: steps, there: normal.log.join('\n') };
      return steps.stops ? sameLines(steps.log, normal.log) : { is: 'wrong', here: 'no stop', there: 'some stops' };
    },
  };
}

const steps = (): Case[] => [
  // The ones with a window ask something, the ones with a text file need the page around them, and the ones with the time or the version of the page say something else each time.
  ...EXAMPLE_LIST.filter(({ files }) => files.every((f) => f.kind !== 'form' && f.kind !== 'sql' && f.kind !== 'text') && !/new Dialog|Box::|systemDateGet|getSystemDateTime|utcNow|newGuid|Random/.test(files.map((f) => f.text).join(''))).map(({ files }) =>
    inDebugger(files[0].name, files[0].text, Object.fromEntries(files.slice(1).map((f) => [f.kind && f.kind !== 'class' ? `${f.name}.${f.kind}` : f.name, f.text])))),
  ...EXERCISE_LIST.map((e) => inDebugger(e.id, e.solution, e.given ? { [e.given.name]: e.given.text } : {})),
  ...knownPrograms().map((c) => inDebugger(c.id, withoutTables(c.code), tablesOf(c.code))),
];

// ---- in two styles

const FAILS = /divided by zero/;
/** Two programs that mean the same. A pair that shows less than two different lines says little. */
function pair(source: string, first: string, second: string, setting?: () => Setting, isSorted = true): Omit<Case, 'id'> | undefined {
  const a = messagesOf(first, setting?.());
  if (!('is' in a) ? new Set(a.log).size < 2 : a.is === 'wrong' && FAILS.test(a.here)) return undefined;
  return {
    source,
    code: `${first}\n// and in another way\n${second}`,
    check: (): Verdict => {
      if ('is' in a) return a;
      const b = messagesOf(second, setting?.());
      if ('is' in b) return b;
      return isSorted ? sameLines(b.log, a.log) : sameLines([...b.log].sort(), [...a.log].sort());
    },
  };
}
const indent = (text: string, by = 1): string => text.replace(/^(?=.)/gm, '    '.repeat(by));
const twoOf = <T>(dice: Dice, list: T[]): [T, T] => dice.some(list, 2) as [T, T];

/** One loop: for, while, do, a method that calls itself, a loop that a break ends, and one over a List. */
function loops(dice: Dice): Omit<Case, 'id'> | undefined {
  const [from, step] = [dice.from(-3, 5), dice.from(1, 3)];
  const to = from + dice.from(4, 14);
  const names = ['i', 'a', 'b'];
  const body: string[] = [];
  for (let n = dice.from(1, 3); n; n--) {
    const to = dice.one(['a', 'b']);
    const set = `${to} = ${whole(dice, names, 32, dice.from(1, 2)).x};`;
    body.push(dice.chance(40) ? `if (${truth(dice, names, 32, 1).x})\n{\n    ${set}\n}` : set);
  }
  body.push('info(strFmt("%1 %2 %3", i, a, b));');
  const text = body.join('\n');
  const vars = `int a = ${dice.from(1, 9)};\nint b = ${dice.from(1, 9)};\n`;
  const styles = [
    `${vars}for (int i = ${from}; i <= ${to}; i += ${step})\n{\n${indent(text)}\n}`,
    `${vars}int i = ${from};\nwhile (i <= ${to})\n{\n${indent(text)}\n    i += ${step};\n}`,
    `${vars}int i = ${from};\ndo\n{\n${indent(text)}\n    i = i + ${step};\n} while (i <= ${to});`,
    `void go(int i, int a, int b)\n{\n    if (i > ${to})\n    {\n        return;\n    }\n${indent(text)}\n    go(i + ${step}, a, b);\n}\n${vars}go(${from}, a, b);`,
    `${vars}int i = ${from} - ${step};\nwhile (true)\n{\n    i += ${step};\n    if (i > ${to})\n    {\n        break;\n    }\n${indent(text)}\n}`,
    `${vars}List list = new List(Types::Integer);\nfor (int n = ${to}; n >= ${from}; n--)\n{\n    if ((n - (${from})) mod ${step} != 0)\n    {\n        continue;\n    }\n    list.addStart(n);\n}\nListEnumerator e = list.getEnumerator();\nwhile (e.moveNext())\n{\n    int i = e.current();\n${indent(text)}\n}`,
  ];
  const [x, y] = twoOf(dice, styles);
  return pair(`${LEARN}xpp-conditional and xpp-loops: a for loop is a while loop with its three parts in one line`, x, y);
}

/** One choice: if and else, switch, ? :, methods that return early, and a Map. */
function branches(dice: Dice): Omit<Case, 'id'> | undefined {
  const values = dice.some(Array.from({ length: 12 }, (_, i) => i), dice.from(4, 7));
  const groups: number[][] = [];
  while (values.length) groups.push(values.splice(0, dice.from(1, 3)));
  const does = [...groups, []].map(() => whole(dice, ['v', 'k'], 32, dice.from(1, 2)).x);
  const other = does.pop()!;
  const show = `for (int v = 0; v < 13; v++)\n{\n    info(int2Str(pick(v, ${dice.from(2, 9)})));\n}`;
  const test = (g: number[]): string => g.map((n) => `v == ${n}`).join(' || ');
  const make = (body: string): string => `int pick(int v, int k)\n{\n${indent(body)}\n}\n${show}`;
  const styles = [
    make(`int r;\n${groups.map((g, i) => `${i ? 'else ' : ''}if (${test(g)})\n{\n    r = ${does[i]};\n}\n`).join('')}else\n{\n    r = ${other};\n}\nreturn r;`),
    make(`int r;\nswitch (v)\n{\n${groups.map((g, i) => `    case ${g.join(', ')}:\n        r = ${does[i]};\n        break;\n`).join('')}    default:\n        r = ${other};\n}\nreturn r;`),
    make(`switch (v)\n{\n${groups.map((g, i) => `${g.map((n) => `    case ${n}:\n`).join('')}        return ${does[i]};\n`).join('')}}\nreturn ${other};`),
    make(`return ${groups.map((g, i) => `(${test(g)}) ? (${does[i]}) : `).join('')}(${other});`),
    make(`${groups.map((g, i) => `if (${test(g)})\n{\n    return ${does[i]};\n}\n`).join('')}return ${other};`),
    make(`Map way = new Map(Types::Integer, Types::Integer);\n${groups.map((g, i) => g.map((n) => `way.insert(${n}, ${i + 1});\n`).join('')).join('')}int n = 0;\nif (way.exists(v))\n{\n    n = way.lookup(v);\n}\n${groups.map((_, i) => `if (n == ${i + 1})\n{\n    return ${does[i]};\n}\n`).join('')}return ${other};`),
  ];
  const [x, y] = twoOf(dice, styles);
  return pair(`${LEARN}xpp-conditional: if, switch and the ternary operator`, x, y);
}

/** De Morgan: !(a && b) is !a || !b. Each condition stands in brackets, since && and || have the same strength in X++. */
function logics(dice: Dice): Omit<Case, 'id'> | undefined {
  type Tree = { op: '&&' | '||'; a: Tree; b: Tree } | { not: Tree } | [string, string, string];
  const leaf = (): Tree => [whole(dice, ['x', 'y'], 32, 1).x, dice.one(['==', '!=', '<', '<=', '>', '>=']), whole(dice, ['x', 'y'], 32, dice.below(2)).x];
  const tree = (depth: number): Tree => (!depth || dice.chance(15) ? leaf() : dice.chance(25) ? { not: tree(depth - 1) } : { op: dice.one(['&&', '||']), a: tree(depth - 1), b: tree(depth - 1) });
  const plain = (t: Tree): string => (Array.isArray(t) ? `((${t[0]}) ${t[1]} (${t[2]}))` : 'not' in t ? `!${plain(t.not)}` : `(${plain(t.a)} ${t.op} ${plain(t.b)})`);
  const OPPOSITE: Record<string, string> = { '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
  const turned = (t: Tree, isNot: boolean): string =>
    Array.isArray(t) ? `((${t[0]}) ${isNot ? OPPOSITE[t[1]] : t[1]} (${t[2]}))` : 'not' in t ? turned(t.not, !isNot) : `(${turned(t.a, isNot)} ${isNot ? (t.op === '&&' ? '||' : '&&') : t.op} ${turned(t.b, isNot)})`;
  const t = tree(3);
  if (Array.isArray(t) || 'not' in t) return undefined;
  const show = (x: string): string => `for (int x = -3; x <= 4; x++)\n{\n    str line = "";\n    for (int y = -2; y <= 5; y++)\n    {\n        if (${x})\n        {\n            line += int2Str(y) + " ";\n        }\n    }\n    info(line);\n}`;
  return pair('The laws of De Morgan', show(plain(t)), show(turned({ not: t }, true)));
}

/** Ways to bring three numbers to the place where they are needed. */
const CARRIERS: Record<string, (x: string) => string> = {
  method: (x) => `int calc(int a, int b, int c)\n{\n    return ${x};\n}\nGO(calc(p, q, r))`,
  text: (x) => `str calc(str s)\n{\n    container parts = str2con(s, "|");\n    int a = conPeek(parts, 1);\n    int b = conPeek(parts, 2);\n    int c = conPeek(parts, 3);\n    return int2Str(${x});\n}\nGO(str2Int(calc(strFmt("%1|%2|%3", p, q, r))))`,
  container: (x) => `int calc(container box)\n{\n    int a, b, c;\n    [a, b, c] = box;\n    return ${x};\n}\nGO(calc([p, q, r]))`,
  object: (x) => `class Calc\n{\n    int a, b, c;\n    public void new(int _a, int _b, int _c)\n    {\n        a = _a;\n        b = _b;\n        c = _c;\n    }\n    public int result()\n    {\n        return ${x};\n    }\n}\nGO(new Calc(p, q, r).result())`,
  child: (x) => `abstract class Base\n{\n    protected int a, b;\n    public abstract int result(int c)\n    {\n    }\n    public void set(int _a, int _b)\n    {\n        a = _a;\n        b = _b;\n    }\n}\nclass Child extends Base\n{\n    public int result(int c)\n    {\n        return ${x};\n    }\n}\nint calc(int p, int q, int r)\n{\n    Base base = new Child();\n    base.set(p, q);\n    return base.result(r);\n}\nGO(calc(p, q, r))`,
  static: (x) => `class Calc\n{\n    static int a, b, c;\n    public static void set(int _a, int _b, int _c)\n    {\n        a = _a;\n        b = _b;\n        c = _c;\n    }\n    public static int result()\n    {\n        return ${x};\n    }\n}\nint calc(int p, int q, int r)\n{\n    Calc::set(p, q, r);\n    return Calc::result();\n}\nGO(calc(p, q, r))`,
  array: (x) => `int calc(int p, int q, int r)\n{\n    int n[3];\n    n[1] = p;\n    n[2] = q;\n    n[3] = r;\n    return ${x.replace(/\b([abc])\b/g, (v) => `n[${'abc'.indexOf(v) + 1}]`)};\n}\nGO(calc(p, q, r))`,
  map: (x) => `int calc(Map m)\n{\n    int a = m.lookup("a");\n    int b = m.lookup("b");\n    int c = m.lookup("c");\n    return ${x};\n}\nMap pack(int p, int q, int r)\n{\n    Map m = new Map(Types::String, Types::Integer);\n    m.insert("c", r);\n    m.insert("a", p);\n    m.insert("b", q);\n    return m;\n}\nGO(calc(pack(p, q, r)))`,
  anytype: (x) => `int calc(anytype _a, anytype _b, anytype _c)\n{\n    int a = _a;\n    int b = _b;\n    int c = _c;\n    return ${x};\n}\nGO(calc(p, q, r))`,
  byref: (x) => `void calc(int a, int b, int c, int _result)\n{\n    _result = ${x};\n    result = _result;\n}\nint result;\nint run(int p, int q, int r)\n{\n    calc(p, q, r, 0);\n    return result;\n}\nGO(run(p, q, r))`,
  thrown: (x) => `int calc(int a, int b, int c)\n{\n    int r;\n    try\n    {\n        r = ${x};\n        throw Exception::Error;\n    }\n    catch (Exception::Error)\n    {\n        return r;\n    }\n    return 0;\n}\nGO(calc(p, q, r))`,
  record: (x) => `int calc(CaseA t)\n{\n    int a = t.No;\n    int b = t.Qty;\n    int c = t.Kind;\n    return ${x};\n}\nCaseA pack(int p, int q, int r)\n{\n    CaseA t;\n    t.No = p;\n    t.Qty = q;\n    t.Kind = r;\n    return t;\n}\nGO(calc(pack(p, q, r)))`,
  again: (x) => `int calc(int n, int a, int b, int c)\n{\n    return n > 0 ? calc(n - 1, a, b, c) : ${x};\n}\nGO(calc(3, p, q, r))`,
};

function carriers(dice: Dice): Omit<Case, 'id'> | undefined {
  const x = whole(dice, ['a', 'b', 'c'], 32, 3).x;
  const made = (name: string): string => CARRIERS[name](x).replace(/GO\((.*)\)$/, 'for (int p = -2; p <= 3; p++)\n{\n    for (int q = 1; q <= 3; q++)\n    {\n        int r = p * q + 4;\n        info(int2Str($1));\n    }\n}');
  // A class cannot stand among statements together with functions that use it, so these two have their own place.
  const [first, second] = twoOf(dice, Object.keys(CARRIERS).filter((n) => n !== 'byref'));
  return pair(`${LEARN}xpp-classes-methods and xpp-variables: a value does not change on its way`, made(first), made(second), () => ({ others: FILES }));
}

// ---- the same rows, found in two ways

const setting = (): Setting => ({ others: FILES, data: dataHere() });
const A: Source = { name: 'a', table: 'CaseA' };
const line = (dice: Dice, from: Source): string => lineOf(['No', ...dice.some(NAMES.slice(1), dice.from(2, 4))].map((n) => column(from, n)));

/** A condition in the select, and the same one in an if. */
function filters(dice: Dice): Omit<Case, 'id'> | undefined {
  const a = { name: 'a', table: dice.one(TABLES) };
  const where = condition(dice, [a]).xpp;
  if (/ div /.test(where)) return undefined; // The database divides with decimals.
  const show = `info(${line(dice, a)});`;
  const order = dice.one([' order by No', ' order by No desc', ' order by Kind, No', ' order by Code desc, No', ' order by Day, Kind desc, No']);
  const styles = [
    `${a.table} a;\nwhile select a${order} where ${where}\n{\n    ${show}\n}`,
    `${a.table} a;\nwhile select a${order}\n{\n    if (${where})\n    {\n        ${show}\n    }\n}`,
    `${a.table} a;\nselect a${order} where ${where};\nwhile (a)\n{\n    ${show}\n    next a;\n}`,
    `${a.table} a;\nselect a${order};\nwhile (a.RecId != 0)\n{\n    if (!(${where}))\n    {\n        next a;\n        continue;\n    }\n    ${show}\n    next a;\n}`,
  ];
  const [x, y] = twoOf(dice, styles);
  return pair(`${LEARN}xpp-data/xpp-select-statement: where filters the rows, next gets the next one`, x, y, setting);
}

/** A select, and the same question as a Query object. */
function queries(dice: Dice): Omit<Case, 'id'> | undefined {
  const table = dice.one(TABLES);
  const a = { name: 'a', table };
  const RANGES: [name: string, where: string, range: string][] = [
    ['Qty', 'a.Qty > 2', '">2"'], ['Qty', 'a.Qty <= 3', '"..3"'], ['Qty', 'a.Qty >= 1 && a.Qty <= 5', '"1..5"'], ['Kind', 'a.Kind != 2', '"!2"'], ['Kind', 'a.Kind == 1 || a.Kind == 3', '"1,3"'],
    ['Code', 'a.Code == "red"', 'queryValue("red")'], ['Code', 'a.Code like "*e*"', '"*e*"'], ['Code', 'a.Code like "b*" || a.Code == "gold"', '"b*,gold"'], ['Code', 'a.Code != "blue"', '"!blue"'],
    ['Open', 'a.Open == NoYes::Yes', 'queryValue(NoYes::Yes)'], ['Amount', 'a.Amount > 4.5', '">4.5"'], ['No', 'a.No >= 4 && a.No <= 9', 'queryRange(4, 9)'], ['No', 'a.No < 8', '"..7"'],
  ];
  const ranges = dice.some(RANGES, dice.from(1, 3)).filter((r, i, all) => all.findIndex((x) => x[0] === r[0]) === i);
  const sorts = dice.some(['Kind', 'Code', 'Qty', 'Open'], dice.below(3)).map((n) => ({ n, isDown: dice.chance(40) }));
  const order = [...sorts, { n: 'No', isDown: dice.chance(30) }];
  const show = `info(${line(dice, a)});`;
  const x = `${table} a;\nwhile select a order by ${order.map((o) => `${o.n}${o.isDown ? ' desc' : ''}`).join(', ')}\n    where ${ranges.map((r) => `(${r[1]})`).join(' && ')}\n{\n    ${show}\n}`;
  const isSys = dice.chance(35);
  const source = isSys
    ? `${ranges.map((r) => `SysQuery::findOrCreateRange(ds, fieldNum(${table}, ${r[0]})).value(${r[2]});`).join('\n')}`
    : `${ranges.map((r) => `ds.addRange(fieldNum(${table}, ${r[0]})).value(${r[2]});`).join('\n')}`;
  const y = `Query query = new Query();\nQueryBuildDataSource ds = query.addDataSource(tableNum(${table}));\n${source}\n${order.map((o) => `ds.addSortField(fieldNum(${table}, ${o.n})${o.isDown ? ', SortOrder::Descending' : ''});`).join('\n')}\nQueryRun run = new QueryRun(query);\nwhile (run.next())\n{\n    ${table} a = run.get(tableNum(${table}));\n    ${show}\n}`;
  return pair(`${LEARN}xpp-data/query-object-model and the query range syntax of the filter on a page`, x, y, setting);
}

/** A join, and one select inside of another. */
function joins(dice: Dice): Omit<Case, 'id'> | undefined {
  const [ta, tb] = twoOf(dice, TABLES);
  const [a, b] = [{ name: 'a', table: ta }, { name: 'b', table: tb }];
  const on = `${tie(dice, b, [a]).xpp}${dice.chance(50) ? ` && (${condition(dice, [b], 1).xpp})` : ''}`;
  const where = dice.chance(60) ? ` where ${condition(dice, [a], 1).xpp}` : '';
  if (/ div /.test(on + where)) return undefined;
  const kind = dice.one(['join', 'exists join', 'notexists join', 'outer join']);
  const vars = `${ta} a;\n${tb} b;\n`;
  const isSeen = !/exists/.test(kind);
  const show = isSeen ? `info(${line(dice, a)} + "|" + ${line(dice, b)});` : `info(${line(dice, a)});`;
  const x = `${vars}while select a order by No${where}\n    ${kind} b${isSeen ? ' order by No' : ''} where ${on}\n{\n    ${show}\n}`;
  const inner = `while select b order by No where ${on}`;
  const styles: Record<string, string[]> = {
    join: [`${inner}\n{\n    ${show}\n}`, `while select b order by No\n{\n    if (${on})\n    {\n        ${show}\n    }\n}`],
    'exists join': [`select firstonly RecId from b where ${on};\nif (b.RecId)\n{\n    ${show}\n}`, `boolean found = false;\nwhile select b\n{\n    if (${on})\n    {\n        found = true;\n        break;\n    }\n}\nif (found)\n{\n    ${show}\n}`],
    'notexists join': [`select firstonly RecId from b where ${on};\nif (!b)\n{\n    ${show}\n}`, `select count(RecId) from b where ${on};\nif (b.RecId == 0)\n{\n    ${show}\n}`],
    'outer join': [`boolean found = false;\n${inner}\n{\n    found = true;\n    ${show}\n}\nif (!found)\n{\n    b.clear();\n    ${show}\n}`],
  };
  const y = `${vars}while select a order by No${where}\n{\n${indent(dice.one(styles[kind]))}\n}`;
  return pair(`${LEARN}xpp-data/xpp-select-statement: the kinds of join`, x, y, setting);
}

/** group by, and a loop with maps. */
function totals(dice: Dice): Omit<Case, 'id'> | undefined {
  const table = dice.one(TABLES);
  const a = { name: 'a', table };
  const key = dice.one(['Kind', 'Open']);
  const [f, sql, start, step] = dice.one([
    ['Qty', 'sum(Qty)', '0', 'now + a.Qty'], ['RecId', 'count(RecId)', '0', 'now + 1'], ['Qty', 'maxof(Qty)', 'a.Qty', 'max(now, a.Qty)'], ['Qty', 'minof(Qty)', 'a.Qty', 'min(now, a.Qty)'], ['Amount', 'sum(Amount)', '0.0', 'now + a.Amount'], ['Amount', 'maxof(Amount)', 'a.Amount', 'max(now, a.Amount)'],
  ]);
  const where = dice.chance(75) ? ` where ${condition(dice, [a], 1).xpp}` : '';
  if (/ div /.test(where)) return undefined;
  const type = f === 'Amount' ? 'real' : f === 'RecId' ? 'int64' : 'int';
  const types = { real: 'Real', int64: 'Int64', int: 'Integer' }[type];
  const x = `${table} a;\nwhile select ${sql} from a group by ${key} order by ${key}${where}\n{\n    info(strFmt("%1: %2", enum2Int(a.${key}), a.${f}));\n}`.replace(/enum2Int\(a\.Kind\)/, 'a.Kind');
  const y = `${table} a;\nMap found = new Map(Types::Integer, Types::${types});\nwhile select a${where}\n{\n    int k = ${key === 'Open' ? 'enum2Int(a.Open)' : 'a.Kind'};\n    ${type} now = ${start};\n    if (found.exists(k))\n    {\n        now = found.lookup(k);\n    }\n    now = ${step};\n    found.insert(k, now);\n}\nMapEnumerator e = found.getEnumerator();\nwhile (e.moveNext())\n{\n    info(strFmt("%1: %2", e.currentKey(), e.currentValue()));\n}`;
  return pair(`${LEARN}xpp-data/xpp-select-statement: group by and the totals`, x, y, setting);
}

/** A change of many rows in one statement, and the same change row by row. */
function changes(dice: Dice): Omit<Case, 'id'> | undefined {
  const other = dice.one(['CaseB', 'CaseC']);
  const where = condition(dice, [A]).xpp;
  if (/ div /.test(where)) return undefined;
  const kind = dice.one(['update', 'delete', 'insert']);
  const end = `\n${dump(kind === 'insert' ? other : 'CaseA').code}`;
  if (kind === 'update') {
    const fields = dice.some(['Qty', 'Kind', 'Code', 'Amount', 'Open'], dice.from(1, 3));
    const news: Record<string, string> = { Qty: whole(dice, ['a.No', 'a.Kind'], 32, 1).x, Kind: String(dice.from(0, 9)), Code: dice.one(['"new"', '"gold"']), Amount: dice.one(['a.Amount * 2', 'a.Amount + 1.25', '0.5']), Open: dice.one(['NoYes::Yes', 'NoYes::No']) };
    // In one statement, each value on the right is the old one. So nothing on the right is a field that changes.
    if (fields.some((f) => fields.some((g) => g !== f && news[f].includes(`a.${g}`))) || /div|mod|min|max|\?|&|\||\^|<<|>>|~/.test(news.Qty)) return undefined;
    const set = fields.map((f) => `${f} = ${news[f]}`).join(', ');
    return pair(`${LEARN}xpp-data/update_recordset`, `CaseA a;\nupdate_recordset a setting ${set} where ${where};${end}`,
      `CaseA a;\nttsbegin;\nwhile select forupdate a where ${where}\n{\n${fields.map((f) => `    a.${f} = ${news[f]};\n`).join('')}    a.update();\n}\nttscommit;${end}`, setting, false);
  }
  if (kind === 'delete') {
    const styles = [
      `CaseA a;\ndelete_from a where ${where};${end}`,
      `CaseA a;\nttsbegin;\nwhile select forupdate a where ${where}\n{\n    a.delete();\n}\nttscommit;${end}`,
      `CaseA a, b;\ncontainer ids;\nwhile select a where ${where}\n{\n    ids += a.RecId;\n}\nttsbegin;\nfor (int i = 1; i <= conLen(ids); i++)\n{\n    int64 id = conPeek(ids, i);\n    select firstonly forupdate b where b.RecId == id;\n    b.delete();\n}\nttscommit;${end}`,
    ];
    const [x, y] = twoOf(dice, styles);
    return pair(`${LEARN}xpp-data/xpp-delete-from`, x, y, setting, false);
  }
  const fields = ['No', ...dice.some(NAMES.slice(1), dice.from(2, 4))];
  const more = other === 'CaseB' ? 100 : 0; // The number is unique there.
  const styles = [
    more ? '' : `CaseA a;\n${other} b;\ninsert_recordset b (${fields.join(', ')})\n    select ${fields.join(', ')} from a where ${where};${end}`,
    `CaseA a;\n${other} b;\nwhile select a where ${where}\n{\n    b.clear();\n${fields.map((f) => `    b.${f} = a.${f}${f === 'No' && more ? ` + ${more}` : ''};\n`).join('')}    b.insert();\n}${end}`,
    `CaseA a;\n${other} b;\nRecordInsertList list = new RecordInsertList(tableNum(${other}));\nwhile select a where ${where}\n{\n    b.clear();\n${fields.map((f) => `    b.${f} = a.${f}${f === 'No' && more ? ` + ${more}` : ''};\n`).join('')}    list.add(b);\n}\nlist.insertDatabase();${end}`,
  ].filter(Boolean);
  const [x, y] = twoOf(dice, styles);
  return pair(`${LEARN}xpp-data/insert_recordset and RecordInsertList`, x, y, setting, false);
}

const kind: Kind = {
  title: 'the same work in two ways, or step by step in the debugger',
  goal: 400,
  cases: () => [
    ...steps(),
    ...readCases('./pairs.txt').map(({ expected, code, ...c }) => ({ ...c, code, check: () => pairOf(code, expected) })),
    ...generate('loop', 25, loops),
    ...generate('branch', 20, branches),
    ...generate('logic', 15, logics),
    ...generate('carrier', 25, carriers),
    ...generate('filter', 25, filters),
    ...generate('query', 20, queries),
    ...generate('join', 25, joins),
    ...generate('total', 12, totals),
    ...generate('change', 25, changes),
  ],
};
export default kind;

/** pairs.txt has both ways in one program: each of them gives the same line. */
function pairOf(code: string, expected: string[]): Verdict {
  const got = messagesOf(code);
  if ('is' in got) return got;
  const half = got.log.length / 2;
  if (!half || !Number.isInteger(half)) return { is: 'wrong', here: got.log.join('\n'), there: 'as many lines in the second way as in the first one' };
  return expected.length === 1 && expected[0] === 'both' ? sameLines(got.log.slice(half), got.log.slice(0, half)) : sameLines(got.log, expected);
}
