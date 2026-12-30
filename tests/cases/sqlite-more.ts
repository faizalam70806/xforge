// More that SQLite can check: searches and totals that a program puts together from objects, views, loops that remember something from row to row
// (window functions in SQL), and the T-SQL of the .sql files.

import { writeTableFile, type Total } from '../../src/engine/tables.ts';
import { compareWithSqlite, randomQueries } from '../sql-compare.ts';
import { Dice, generate, LEARN, type Case } from './case.ts';
import {
  ALIASES, askThere, both, column, compareRows, condition, day, FIELDS, FILES, lineOf, NAMES, own, range, shownAs, sqlFrom, TABLES, text, typeOf, variables, type Column, type Joined, type Source, type Two, type Type,
} from './sqlite.ts';

type Made = Omit<Case, 'id'> | undefined;

// ---- SysDa

const CLASSES = [['Equals', '='], ['NotEquals', '<>'], ['LessThan', '<'], ['LessThanOrEquals', '<='], ['GreaterThan', '>'], ['GreaterThanOrEquals', '>=']] as const;
const make = (name: string, ...values: string[]): string => `new SysDa${name}Expression(${values.join(', ')})`;
const field = (f: Source, name: string): Two => ({ xpp: make('Field', f.name, `fieldStr(${f.table}, ${name})`), sql: `${f.name}.${name}` });
const value = (v: Two): Two => ({ xpp: make('Value', v.xpp), sql: v.sql });
const pair = (name: string, a: Two, op: string, b: Two): Two => ({ xpp: make(name, a.xpp, b.xpp), sql: `(${a.sql} ${op} ${b.sql})` });

function sysDaNumber(dice: Dice, f: Source, depth = 0): Two {
  const n = String(dice.from(1, 9));
  const own_ = field(f, dice.one(['Qty', 'Kind', 'No']));
  if (depth > 0 || dice.chance(55)) return depth && dice.chance(30) ? value({ xpp: n, sql: n }) : own_;
  const [name, op] = dice.one([['Plus', '+'], ['Minus', '-'], ['Multiply', '*']] as const);
  return pair(name, own_, op, sysDaNumber(dice, f, depth + 1));
}

function sysDaTest(dice: Dice, f: Source, depth = 0): Two {
  if (depth < 2 && dice.chance(45)) {
    const [a, b] = [sysDaTest(dice, f, depth + 1), sysDaTest(dice, f, depth + 1)];
    return dice.chance(50) ? pair('And', a, 'AND', b) : pair('Or', a, 'OR', b);
  }
  if (depth < 2 && dice.chance(12)) {
    const a = sysDaTest(dice, f, depth + 1);
    return { xpp: make('Not', a.xpp), sql: `NOT ${a.sql}` };
  }
  const [name, op] = dice.one(CLASSES);
  switch (dice.below(6)) {
    case 0:
      return pair(name, field(f, 'Code'), op, value(text(dice)));
    case 1: {
      const pattern = dice.one(['*e*', 'b*', '*d', '?e*', 'red']);
      return pair('Like', field(f, 'Code'), 'LIKE', value({ xpp: `"${pattern}"`, sql: `'${pattern.replaceAll('*', '%').replaceAll('?', '_')}'` }));
    }
    case 2:
      return pair(name, field(f, 'Day'), op, value(day(dice)));
    case 3: {
      const amount = (dice.from(-10, 40) / 4).toFixed(2);
      return pair(name, field(f, 'Amount'), op, value({ xpp: amount, sql: amount }));
    }
    default:
      return pair(name, sysDaNumber(dice, f), op, sysDaNumber(dice, f, 1));
  }
}

const SYSDA = `node:sqlite; the classes: ${LEARN}sysda`;
const JOINS = [['InnerJoin', 'join'], ['ExistsJoin', 'exists join'], ['NotExistsJoin', 'notexists join']] as const;

function sysDa(dice: Dice): Made {
  const from = dice.some(TABLES, dice.one([1, 1, 2])).map((table, i) => ({ name: ALIASES[i], table }));
  const [a, b] = from;
  const kind = b && dice.one(JOINS);
  const where = dice.chance(80) || !b ? sysDaTest(dice, a) : undefined;
  const [left, right] = dice.one([['No', 'No'], ['Kind', 'Kind'], ['No', 'Qty'], ['Code', 'Code']]);
  const tie = b && pair('Equals', field(b, left), '=', field(a, right));
  const more = b && dice.chance(40) ? sysDaTest(dice, b, 1) : undefined;
  const on = tie && (more ? pair('And', tie, 'AND', more) : tie);
  const isTotal = dice.chance(30);
  const lines: string[] = [];
  const columns: Column[] = [];
  let keys = 0;
  let by = '';
  let order = '';
  if (isTotal) {
    const [name] = dice.some(['Kind', 'Open', 'Code'], 1);
    lines.push(`qa.projection().add(fieldStr(${a.table}, ${name}))`);
    columns.push(column(a, name));
    const used = new Set<string>();
    for (const [method, sql, f] of dice.some([['addSum', 'SUM', 'Qty'], ['addMax', 'MAX', 'Amount'], ['addMin', 'MIN', 'No'], ['addSum', 'SUM', 'Amount'], ['addMin', 'MIN', 'Qty'], ['addCount', 'COUNT', 'RecId'], ['addMax', 'MAX', 'Day']], dice.from(1, 3))) {
      if (used.has(f)) continue;
      used.add(f);
      lines[0] += `.${method}(fieldStr(${a.table}, ${f}))`;
      columns.push(f === 'RecId' ? { two: { xpp: 'int642Str(a.RecId)', sql: 'COUNT(a.RecId)' } } : { two: { xpp: column(a, f).two.xpp, sql: `${sql}(a.${f})` }, isReal: f === 'Amount' });
    }
    lines[0] += ';';
    lines.push(`qa.groupByClause().add(fieldStr(${a.table}, ${name}));`);
    by = ` GROUP BY a.${name}`;
  } else {
    const sorts = dice.some(NAMES, dice.from(0, 2)).map((name) => ({ name, isDown: dice.chance(40) }));
    lines.push(...sorts.map((s) => `qa.orderByClause().${s.isDown ? 'addDescending' : 'add'}(fieldStr(${a.table}, ${s.name}));`));
    order = sorts.length ? ` ORDER BY ${sorts.map((s) => `a.${s.name}${s.isDown ? ' DESC' : ''}`).join(', ')}` : '';
    keys = sorts.length;
    columns.push(...sorts.map((s) => column(a, s.name)), ...dice.some(NAMES, dice.from(1, 3)).map((name) => column(a, name)), ...(kind?.[1] === 'join' ? dice.some(NAMES, 1).map((name) => column(b, name)) : []));
  }
  if (where) lines.push(`qa.whereClause(${where.xpp});`);
  if (b) lines.push(`SysDaQueryObject qb = new SysDaQueryObject(b);`, `qb.whereClause(${on!.xpp});`, `qa.joinClause(SysDaJoinKind::${kind![0]}, qb);`);
  const code = `${variables(from)}SysDaQueryObject qa = new SysDaQueryObject(a);\n${lines.join('\n')}
SysDaSearchObject so = new SysDaSearchObject(qa);
SysDaSearchStatement ss = new SysDaSearchStatement();
while (ss.findNext(so))
{
    info(${lineOf(columns)});
}`;
  const joined: Joined = { from, kinds: b ? [kind![1]] : [], on: b ? [on!] : [], where };
  const there = askThere(`SELECT ${columns.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} ${sqlFrom(joined)}${by}${order}`, columns);
  return there.length ? { source: SYSDA, code, check: () => compareRows(code, there, keys, keys > 0) } : undefined;
}

// ---- totals of a Query

const TOTALS: [selection: string, sql: string, name: string][] = [['Sum', 'SUM', 'Qty'], ['Max', 'MAX', 'Amount'], ['Min', 'MIN', 'No'], ['Sum', 'SUM', 'Amount'], ['Min', 'MIN', 'Qty'], ['Count', 'COUNT', 'RecId'], ['Avg', 'AVG', 'Amount'], ['Max', 'MAX', 'Day'], ['Max', 'MAX', 'Qty']];

function queryTotals(dice: Dice): Made {
  const from = dice.some(TABLES, dice.one([1, 1, 2])).map((table, i) => ({ name: ALIASES[i], table }));
  const [a, b] = from;
  const by = dice.some(['Kind', 'Open', 'Code', 'Day'], dice.from(1, 2));
  // One variable has one place for a field.
  const totals = dice.some(TOTALS, dice.from(1, 3)).filter(([, , name], i, all) => all.findIndex((t) => t[2] === name) === i && !by.includes(name));
  if (!totals.length) return undefined;
  const of = b && dice.chance(40) ? b : a;
  const ranges = (f: Source, count: number): { name: string; two: Two }[] => dice.some(FIELDS.filter(([, type]) => type === 'int' || type === 'str'), count).map(([name, type]) => ({ name, two: range(dice, type, `${f.name}.${name}`) }));
  const [ra, rb] = [ranges(a, dice.from(0, 2)), b ? ranges(b, dice.from(0, 1)) : []];
  const kind = b && (of === b ? JOINS[0] : dice.one(JOINS));
  const [left, right] = dice.one([['No', 'No'], ['Kind', 'Kind'], ['Qty', 'No'], ['Code', 'Code']]);
  const isMode = dice.chance(50);
  const ds = (f: Source): string => (f === a ? 'ds1' : 'ds2');
  const add = (f: Source, list: typeof ra): string[] => list.map((r) => `${ds(f)}.addRange(fieldNum(${f.table}, ${r.name})).value("${r.two.xpp}");`);
  const groups = isMode
    ? [`ds1.orderMode(OrderMode::GroupBy);`, ...by.map((name) => `ds1.addSortField(fieldNum(${a.table}, ${name}));`)]
    : by.map((name) => `ds1.addGroupByField(fieldNum(${a.table}, ${name}));`);
  const picks = totals.map(([selection, , name]) => `${ds(of)}.addSelectionField(fieldNum(${of.table}, ${name}), SelectionField::${selection});`);
  const columns: Column[] = [
    ...by.map((name) => column(a, name)),
    ...totals.map(([, sql, name]): Column => (name === 'RecId' ? { two: { xpp: `int642Str(${of.name}.RecId)`, sql: `COUNT(${of.name}.RecId)` } } : { two: { xpp: column(of, name).two.xpp, sql: `${sql}(${of.name}.${name})` }, isReal: name === 'Amount' })),
  ];
  const lines = ['Query q = new Query();', `QueryBuildDataSource ds1 = q.addDataSource(tableNum(${a.table}));`, ...add(a, ra), ...groups, ...(of === a ? picks : [])];
  if (b) {
    const joinMode = kind![0] === 'NotExistsJoin' ? 'NoExistsJoin' : kind![0];
    lines.push(`QueryBuildDataSource ds2 = ds1.addDataSource(tableNum(${b.table}));`, `ds2.joinMode(JoinMode::${joinMode});`, 'ds2.fetchMode(QueryFetchMode::One2One);', `ds2.addLink(fieldNum(${a.table}, ${left}), fieldNum(${b.table}, ${right}));`, ...add(b, rb), ...(of === b ? picks : []));
  }
  const seen = of === b ? from : [a];
  lines.push('QueryRun r = new QueryRun(q);', `while (r.next())\n{\n${seen.map((f) => `    ${f.name} = r.get(tableNum(${f.table}));`).join('\n')}\n    info(${lineOf(columns)});\n}`);
  const code = `${variables(from)}${lines.join('\n')}`;
  const wheres = (list: typeof ra): Two | undefined => (list.length ? { xpp: '', sql: list.map((r) => `(${r.two.sql})`).join(' AND ') } : undefined);
  const joined: Joined = { from, kinds: b ? [kind![1]] : [], on: b ? [both({ xpp: '', sql: `b.${right} = a.${left}` }, wheres(rb))] : [], where: wheres(ra) };
  const there = askThere(`SELECT ${columns.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} ${sqlFrom(joined)} GROUP BY ${by.map((name) => `a.${name}`).join(', ')}`, columns);
  return there.length ? { source: 'node:sqlite; totals of a query: https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/walkthrough-creating-an-aot-query-that-has-group-by-and-having-nodes', code, check: () => compareRows(code, there, 0, false) } : undefined;
}

// ---- views

const FUNCTIONS: [total: Total, sql: string, name: string][] = [['Sum', 'SUM', 'Qty'], ['Max', 'MAX', 'Amount'], ['Min', 'MIN', 'No'], ['Sum', 'SUM', 'Amount'], ['Min', 'MIN', 'Qty'], ['Avg', 'AVG', 'Amount'], ['Max', 'MAX', 'Kind']];

function views(dice: Dice): Made {
  const tables = dice.some(TABLES, dice.one([1, 2, 2, 3]));
  const isTotal = dice.chance(45);
  const fields: { name: string; type: Type; from: string; total?: Total; sql: string }[] = [];
  const add = (table: string, name: string, total?: Total, sql = ''): void => {
    if (fields.some((f) => f.name === `F${name}`)) return;
    const type = typeOf(name);
    fields.push({ name: `F${name}`, type, from: `${table}.${name}`, total, sql: total ? `${sql}(${table}.${name})` : `${table}.${name}` });
  };
  for (const name of dice.some(isTotal ? ['Kind', 'Code', 'Open'] : NAMES, dice.from(1, isTotal ? 2 : 3))) add(dice.one(tables), name);
  if (isTotal) for (const [total, sql, name] of dice.some(FUNCTIONS, dice.from(1, 3))) add(dice.one(tables), name, total, sql);
  else for (const name of dice.some(NAMES, 2)) add(tables[tables.length - 1], name);
  const ties = tables.slice(1).map((t, i) => {
    const [left, right] = dice.one([['No', 'No'], ['Kind', 'Kind'], ['No', 'Qty'], ['Code', 'Code']]);
    return `${t}.${left} == ${tables[dice.below(i + 1)]}.${right}`;
  });
  const ranges = dice.some(FIELDS.filter(([, type]) => type === 'int' || type === 'str'), dice.from(0, 2)).map(([name, type]) => {
    const f = `${dice.one(tables)}.${name}`;
    return { field: f, two: range(dice, type, f) };
  });
  const file = writeTableFile('', {
    label: '', type: 'Regular', company: false, created: false, modified: false, indexes: [],
    fields: fields.map((f) => ({ name: f.name, type: '', label: '', mandatory: false, from: f.from, total: f.total })),
    view: { sources: tables.map((table, i) => ({ table, name: '', on: i ? ties[i - 1] : '' })), ranges: ranges.map((r) => ({ field: r.field, value: r.two.xpp })) },
  });
  const inner = `SELECT ${fields.map((f) => `${f.sql} AS ${f.name}`).join(', ')} FROM ${tables.join(' CROSS JOIN ')} WHERE ${[...tables.map((t) => `${t}.DataAreaId = 'dat'`), ...ties.map((t) => t.replace('==', '=')), ...ranges.map((r) => `(${r.two.sql})`)].join(' AND ')}${isTotal ? ` GROUP BY ${fields.filter((f) => !f.total).map((f) => f.from).join(', ')}` : ''}`;
  // The search in the view has an order and a condition of its own.
  const sorts = dice.some(fields, dice.from(1, 2)).map((f) => ({ f, isDown: dice.chance(40) }));
  const number_ = fields.find((f) => f.type === 'int');
  const than = dice.from(-1, 5);
  const [here, there_] = dice.one([['>', '>'], ['!=', '<>'], ['<=', '<=']]);
  const where = number_ && dice.chance(50) ? { xpp: ` where v.${number_.name} ${here} ${than}`, sql: ` WHERE v.${number_.name} ${there_} ${than}` } : { xpp: '', sql: '' };
  const col = (f: (typeof fields)[number]): Column => ({ two: shownAs(`v.${f.name}`, f.type), isReal: f.type === 'real' });
  const columns = [...sorts.map((s) => col(s.f)), ...fields.map(col)];
  const code = `CaseView v;\nwhile select v order by ${sorts.map((s) => `${s.f.name}${s.isDown ? ' desc' : ''}`).join(', ')}${where.xpp}\n{\n    info(${lineOf(columns)});\n}`;
  const there = askThere(`SELECT ${columns.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} FROM (${inner}) v${where.sql} ORDER BY ${sorts.map((s) => `v.${s.f.name}${s.isDown ? ' DESC' : ''}`).join(', ')}`, columns);
  if (!there.length) return undefined;
  const design = `// CaseView: ${fields.map((f) => `${f.name} is ${f.total ? `${f.total} of ` : ''}${f.from}`).join(', ')}; ${ties.join(', ')}; ${ranges.map((r) => `${r.field}: ${r.two.xpp}`).join(', ')}\n`;
  return {
    source: `node:sqlite; what a view is: https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/view-basics`,
    code: design + code, check: () => compareRows(code, there, sorts.length, true, { ...FILES, 'CaseView.table': file }),
  };
}

// ---- loops that remember something, and window functions

interface Metric {
  declare: string;
  /** At the start of a group. */
  reset: string;
  step: string;
  /** After the line is shown. */
  after?: string;
  column: Column;
}
/** P stands for the group, O for the order. */
const over = (sql: string, frame = ''): string => `${sql} OVER (P O${frame})`;
const METRICS: ((name: string) => Metric)[] = [
  (f) => ({ declare: 'int64 sum;', reset: 'sum = 0;', step: `sum += a.${f};`, column: { two: { xpp: 'int642Str(sum)', sql: over(`SUM(a.${f})`) } } }),
  () => ({ declare: 'int row;', reset: 'row = 0;', step: 'row++;', column: { two: { xpp: 'int2Str(row)', sql: over('ROW_NUMBER()') } } }),
  (f) => ({ declare: 'int before;', reset: 'before = 0;', step: '', after: `before = a.${f};`, column: { two: { xpp: `int2Str(a.${f} - before)`, sql: `a.${f} - ${over(`LAG(a.${f}, 1, 0)`)}` } } }),
  (f) => ({ declare: 'int most;', reset: 'most = minInt();', step: `most = max(most, a.${f});`, column: { two: { xpp: 'int2Str(most)', sql: over(`MAX(a.${f})`) } } }),
  (f) => ({ declare: 'int least;', reset: 'least = maxInt();', step: `if (a.${f} < least) { least = a.${f}; }`, column: { two: { xpp: 'int2Str(least)', sql: over(`MIN(a.${f})`) } } }),
  (f) => ({ declare: 'int plus;', reset: 'plus = 0;', step: `plus = a.${f} > 0 ? plus + 1 : plus;`, column: { two: { xpp: 'int2Str(plus)', sql: over(`SUM(CASE WHEN a.${f} > 0 THEN 1 ELSE 0 END)`) } } }),
  (f) => ({
    declare: 'container last; int three, k;', reset: 'last = conNull();', step: `last += a.${f}; if (conLen(last) > 3) { last = conDel(last, 1, 1); } three = 0; for (k = 1; k <= conLen(last); k++) { three += conPeek(last, k); }`,
    column: { two: { xpp: 'int2Str(three)', sql: over(`SUM(a.${f})`, ' ROWS BETWEEN 2 PRECEDING AND CURRENT ROW') } },
  }),
  (f) => ({ declare: 'str all;', reset: 'all = "";', step: `all += (all ? "," : "") + int2Str(a.${f});`, column: { two: { xpp: 'all', sql: over(`GROUP_CONCAT(a.${f}, ',')`) } } }),
  () => ({ declare: 'real money;', reset: 'money = 0;', step: 'money += a.Amount * a.Qty;', column: { two: { xpp: 'num2Str(money, 0, 6, 1, 0)', sql: over('SUM(a.Amount * a.Qty)') }, isReal: true } }),
  (f) => ({ declare: 'List seen; ListEnumerator en; int bigger;', reset: 'seen = new List(Types::Integer);', step: `en = seen.getEnumerator(); bigger = 0; while (en.moveNext()) { if (en.current() > a.${f}) { bigger++; } } seen.addEnd(a.${f});`,
    column: { two: { xpp: 'int2Str(bigger)', sql: `(SELECT COUNT(*) FROM base p WHERE p.grp = a.grp AND p.place < a.place AND p.${f} > a.${f})` } } }),
];

function loops(dice: Dice): Made {
  const table = dice.one(TABLES);
  const a = { name: 'a', table };
  const group = dice.one(['Kind', 'Open', 'Day', undefined]);
  const isDown = dice.chance(35);
  const where = dice.chance(70) ? condition(dice, [a], 1) : undefined;
  const picked = dice.some(METRICS, dice.from(1, 3)).map((m) => m(dice.one(['Qty', 'Kind', 'No'])));
  const columns: Column[] = [...(group ? [column(a, group)] : []), column(a, 'No'), ...picked.map((m) => m.column)];
  const top = dice.chance(25) ? dice.from(2, 4) : 0;
  const order = `${group ? `a.${group}, ` : ''}a.No${isDown ? ' DESC' : ''}`;
  const show = `info(${lineOf(columns)});`;
  const body = [
    ...(group ? [`if (isFirst || a.${group} != group)`, '{', `    ${['isFirst = false;', `group = a.${group};`, 'place = 0;', ...picked.map((m) => m.reset)].join(' ')}`, '}'] : []),
    'place++;', ...(top ? [`if (place > ${top}) { ${group ? 'continue' : 'break'}; }`] : []), ...picked.flatMap((m) => (m.step ? [m.step] : [])), show, ...picked.flatMap((m) => (m.after ? [m.after] : [])),
  ];
  const type = group ? { Kind: 'int', Open: 'NoYes', Day: 'date' }[group as 'Kind' | 'Open' | 'Day'] : '';
  const code = `${table} a;\nint place;${group ? ` ${type} group; boolean isFirst = true;` : ''}\n${picked.map((m) => m.declare).join('\n')}\n${group ? '' : `${picked.map((m) => m.reset).join(' ')}\n`}while select a order by ${group ? `${group}, ` : ''}No${isDown ? ' desc' : ''}${where ? ` where ${where.xpp}` : ''}\n{\n${body.map((l) => `    ${l}`).join('\n')}\n}`;
  const p = group ? `PARTITION BY a.${group}` : '';
  const o = `ORDER BY a.No${isDown ? ' DESC' : ''}`;
  const base = `WITH base AS (SELECT a.*, ${group ? `a.${group}` : '0'} AS grp, ROW_NUMBER() OVER (${p} ${o}) AS place FROM ${table} a WHERE ${own(a)}${where ? ` AND (${where.sql})` : ''})`;
  const sql = `${base} SELECT ${columns.map((c, i) => `${c.two.sql.replace('(P O', `(${p} ${o}`)} AS v${i}`).join(', ')} FROM base a${top ? ` WHERE a.place <= ${top}` : ''} ORDER BY ${order}`;
  const there = askThere(sql, columns);
  return there.length > 2 ? { source: 'node:sqlite with window functions: https://www.sqlite.org/windowfunctions.html', code, check: () => compareRows(code, there, columns.length, true) } : undefined;
}

// ---- the T-SQL of the .sql files

function tSql(count: number): Case[] {
  return generate('t-sql', count, (dice) => {
    const [query] = randomQueries(1, dice.below(2 ** 30));
    return {
      source: 'node:sqlite with the same query', code: query.sql,
      check: () => {
        const [wrong] = compareWithSqlite([query]);
        return wrong === undefined ? { is: 'right' } : { is: 'wrong', here: wrong, there: 'the same rows' };
      },
    };
  });
}

export const more = (): Case[] => [...generate('sysda', 100, sysDa), ...generate('total', 80, queryTotals), ...generate('view', 40, views), ...generate('loop', 70, loops), ...tSql(80)];
