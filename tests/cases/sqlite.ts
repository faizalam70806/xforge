// Runs the same work here in X++ and in SQLite, which is an independent database inside of Node.
// How X++ becomes SQL is known from the statements that the real kernel sends to its database (conformance pM54 to pM77):
// an inner join is a CROSS JOIN with its conditions in WHERE, an outer join has them in ON, an exists join is WHERE EXISTS,
// && and || have the same precedence, div is / with decimals (pM52), a field alone is "not empty", like has * and ?.

import { DatabaseSync } from 'node:sqlite';
import type { StoredData } from '../../src/engine/data/store.ts';
import { dayNumber } from '../../src/engine/dates.ts';
import { decFromNumber } from '../../src/engine/decimal.ts';
import { writeTableFile } from '../../src/engine/tables.ts';
import { more } from './sqlite-more.ts';
import { Dice, generate, LEARN, messagesOf, sameLines, type Case, type Kind, type Verdict } from './case.ts';

export type Type = 'int' | 'str' | 'real' | 'flag' | 'date';
export const FIELDS: [name: string, type: Type][] = [['No', 'int'], ['Qty', 'int'], ['Kind', 'int'], ['Code', 'str'], ['Amount', 'real'], ['Open', 'flag'], ['Day', 'date']];
export const TABLES = ['CaseA', 'CaseB', 'CaseC'];
const TYPES: Record<Type, string> = { int: 'int', str: 'str 20', real: 'real', flag: 'NoYes', date: 'date' };
const KEYS: Record<Type, string> = { int: 'int', str: 'str:20', real: 'real', flag: 'enum:NoYes', date: 'date' };
/** Upper and lower case are the same for a database of F&O. */
const WORDS = ['red', 'Red', 'blue', 'green', 'dark red', 'gold', 'bluebell', ''];
const DAYS = [[2024, 1, 31], [2024, 2, 29], [2024, 12, 31], [2025, 3, 1], [2026, 7, 15]];

export const FILES: Record<string, string> = Object.fromEntries(TABLES.map((name) => [`${name}.table`, writeTableFile('', {
  label: '', type: 'Regular', company: true, created: false, modified: false, indexes: name === 'CaseB' ? [{ name: 'NoIdx', fields: ['No'], unique: true }] : [],
  fields: FIELDS.map(([field, type]) => ({ name: field, type: TYPES[type], label: '', mandatory: false })),
})]));

type Cell = string | number;
/** RecId, company, then the fields. A date is a number such as 20240131. */
type Row = Cell[];

const rows: Record<string, Row[]> = {};
{
  const dice = new Dice('rows');
  let id = 1;
  for (const [t, name] of TABLES.entries()) {
    rows[name] = [];
    for (const [company, count] of [['dat', 13 - t], ['usmf', 5]] as const) {
      for (let i = 0; i < count; i++) {
        const [y, m, d] = dice.one(DAYS);
        // A number is there once in a table, so that a join by it finds at most one row.
        rows[name].push([id++, company, i + 1 + t * 2, dice.from(-3, 9), dice.below(5), dice.one(WORDS), dice.from(-20, 60) / 4, dice.below(2), dice.chance(10) ? 0 : y * 10000 + m * 100 + d]);
      }
    }
  }
}

export function dataHere(): StoredData {
  const cell = (v: Cell, type: Type): never => (type === 'real' ? decFromNumber(v as number) : type === 'date' ? (v ? dayNumber(Math.floor(+v / 10000), Math.floor(+v / 100) % 100, +v % 100) : 0) : v) as never;
  return {
    nextRecId: 1000n,
    tables: Object.fromEntries(TABLES.map((name) => [name.toLowerCase(), {
      fields: ['RecId', 'DataAreaId', ...FIELDS.map(([f]) => f)],
      types: ['int64', 'str:4', ...FIELDS.map(([, type]) => KEYS[type])],
      rows: rows[name].map(([id, company, ...rest]) => [BigInt(id), company, ...rest.map((v, i) => cell(v, FIELDS[i][1]))]),
    }])),
  };
}

const SQL_TYPES: Record<Type, string> = { int: 'INTEGER', str: 'TEXT COLLATE NOCASE', real: 'REAL', flag: 'INTEGER', date: 'INTEGER' };
function databaseThere(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const name of TABLES) {
    db.exec(`CREATE TABLE ${name} (RecId INTEGER PRIMARY KEY, DataAreaId TEXT, ${FIELDS.map(([f, type]) => `${f} ${SQL_TYPES[type]}`).join(', ')})`);
    const insert = db.prepare(`INSERT INTO ${name} VALUES (${Array(FIELDS.length + 2).fill('?').join(', ')})`);
    for (const row of rows[name]) insert.run(...row);
  }
  return db;
}

// ---- the same expression in both languages

export interface Two {
  xpp: string;
  sql: string;
}
export interface Source {
  /** The variable in X++ and the alias in SQL. */
  name: string;
  table: string;
}

export const text = (dice: Dice): Two => {
  const word = dice.one(WORDS);
  return { xpp: `"${word}"`, sql: `'${word}'` };
};
export const day = (dice: Dice): Two => {
  const [y, m, d] = dice.one(DAYS);
  return { xpp: `${d}\\${m}\\${y}`, sql: String(y * 10000 + m * 100 + d) };
};
const field = (from: Source, name: string): Two => ({ xpp: `${from.name}.${name}`, sql: `${from.name}.${name}` });
export const COMPARE = [['==', '='], ['!=', '<>'], ['<', '<'], ['<=', '<='], ['>', '>'], ['>=', '>=']] as const;
const EQUAL = COMPARE.slice(0, 2);

/** The database divides with decimals (pM52). A half and a quarter have no digits that somebody has to cut. */
function number(dice: Dice, from: Source[], divides: boolean, depth = 0): Two {
  if (depth > 1 || dice.chance(55)) {
    const n = String(dice.from(1, 9));
    return dice.chance(80) ? field(dice.one(from), dice.one(['Qty', 'Kind', 'No'])) : { xpp: n, sql: n };
  }
  const a = number(dice, from, divides, depth + 1);
  // Without a field, X++ calculates before it asks the database (pM74), and then with whole numbers.
  if (divides && dice.chance(30) && /[a-c]\./.test(a.sql)) {
    const by = dice.one([2, 4]);
    return { xpp: `(${a.xpp} div ${by})`, sql: `(${a.sql} / ${by}.0)` };
  }
  const b = number(dice, from, divides, depth + 1);
  const op = dice.one(['+', '-', '*']);
  return { xpp: `(${a.xpp} ${op} ${b.xpp})`, sql: `(${a.sql} ${op} ${b.sql})` };
}

export function condition(dice: Dice, from: Source[], depth = 0): Two {
  if (depth < 2 && dice.chance(35)) {
    const [a, b] = [condition(dice, from, depth + 1), condition(dice, from, depth + 1)];
    const isAnd = dice.chance(50);
    // Without brackets, && and || go from left to right (pM57).
    if (depth === 0 && dice.chance(40)) {
      const c = condition(dice, from, 2);
      return { xpp: `${a.xpp} ${isAnd ? '&&' : '||'} ${b.xpp} ${isAnd ? '||' : '&&'} ${c.xpp}`, sql: `((${a.sql} ${isAnd ? 'AND' : 'OR'} ${b.sql}) ${isAnd ? 'OR' : 'AND'} ${c.sql})` };
    }
    return { xpp: `(${a.xpp} ${isAnd ? '&&' : '||'} ${b.xpp})`, sql: `(${a.sql} ${isAnd ? 'AND' : 'OR'} ${b.sql})` };
  }
  if (depth < 2 && dice.chance(10)) {
    const a = condition(dice, from, depth + 1);
    return { xpp: `!(${a.xpp})`, sql: `NOT (${a.sql})` };
  }
  const own = dice.one(from);
  switch (dice.below(9)) {
    case 0:
    case 1:
    case 2: {
      const [a, b] = [number(dice, from, true), number(dice, from, true)];
      const [here, there] = dice.one(COMPARE);
      return { xpp: `${a.xpp} ${here} ${b.xpp}`, sql: `${a.sql} ${there} ${b.sql}` };
    }
    case 3: {
      const b = dice.chance(70) || from.length < 2 ? text(dice) : field(dice.one(from), 'Code');
      const [here, there] = dice.one(COMPARE);
      const a = field(own, 'Code');
      return { xpp: `${a.xpp} ${here} ${b.xpp}`, sql: `${a.sql} ${there} ${b.sql}` };
    }
    case 4: {
      const pattern = dice.one(['*e*', 'b*', '*d', '?e*', 'red', '*?l*', 'g*n', '????', '*']);
      const a = field(own, 'Code');
      return { xpp: `${a.xpp} like "${pattern}"`, sql: `${a.sql} LIKE '${pattern.replaceAll('*', '%').replaceAll('?', '_')}'` };
    }
    case 5: {
      const amount = dice.from(-10, 40) / 4;
      const [here, there] = dice.one(COMPARE);
      const a = dice.chance(50) ? field(own, 'Amount') : { xpp: `(${own.name}.Amount * ${own.name}.Kind)`, sql: `(${own.name}.Amount * ${own.name}.Kind)` };
      return { xpp: `${a.xpp} ${here} ${amount.toFixed(2)}`, sql: `${a.sql} ${there} ${amount.toFixed(2)}` };
    }
    case 6: {
      const [here, there] = dice.one(COMPARE);
      const b = day(dice);
      return { xpp: `${own.name}.Day ${here} ${b.xpp}`, sql: `${own.name}.Day ${there} ${b.sql}` };
    }
    case 7: {
      // A field alone (pM67).
      const [name, sql] = dice.one([['Open', '<> 0'], ['Kind', '<> 0'], ['Code', "> ''"]]);
      const isNot = dice.chance(40);
      return { xpp: `${isNot ? '!' : ''}${own.name}.${name}`, sql: `${isNot ? 'NOT ' : ''}(${own.name}.${name} ${sql})` };
    }
    default: {
      const [here, there] = dice.one(EQUAL);
      const isYes = dice.below(2);
      return { xpp: `${own.name}.Open ${here} NoYes::${isYes ? 'Yes' : 'No'}`, sql: `${own.name}.Open ${there} ${isYes}` };
    }
  }
}

// ---- how a row is shown

/** A field as a text in X++, and as a value in SQL. */
const shown = (from: Source, name: string, isOuter = false): Two => shownAs(`${from.name}.${name}`, typeOf(name), isOuter);
export const typeOf = (name: string): Type => FIELDS.find(([f]) => f === name)?.[1] ?? 'int';
export function shownAs(f: string, type: Type, isOuter = false): Two {
  const xpp = { int: `int2Str(${f})`, str: `strUpr(${f})`, real: `num2Str(${f}, 0, 6, 1, 0)`, flag: `int2Str(enum2int(${f}))`, date: `int2Str(year(${f}) * 10000 + mthOfYr(${f}) * 100 + dayOfMth(${f}))` }[type];
  // The empty date has no month here. X++ calls it 1 January 1900.
  const xppDate = `(${f} == dateNull() ? "0" : ${xpp})`;
  const sql = type === 'str' ? `UPPER(${f})` : f;
  return { xpp: type === 'date' ? xppDate : xpp, sql: isOuter ? `COALESCE(${sql}, ${type === 'str' ? "''" : 0})` : sql };
}
const cellText = (v: unknown, isReal: boolean): string => (isReal ? Number(v).toFixed(6).replace(/^-(0\.0+)$/, '$1') : String(v ?? 0));

export interface Column {
  two: Two;
  isReal?: boolean;
}
export const column = (from: Source, name: string, isOuter = false): Column => ({ two: shown(from, name, isOuter), isReal: name === 'Amount' });
export const lineOf = (columns: Column[]): string => columns.map((c) => c.two.xpp).join(' + "|" + ');

/** Asks SQLite for rows. A case without a row in the answer shows little, so the generators leave it out. Without an order, or among rows with the same keys, any order is right, so both sides sort the lines. */
export function askThere(sql: string, columns: Column[], db = databaseThere()): string[] {
  const found = db.prepare(sql).all().map((row) => Object.values(row));
  return found.map((row) => columns.map((c, i) => cellText(row[i], Boolean(c.isReal))).join('|'));
}

const TITLE = 'node:sqlite with the SQL that the real kernel makes of such a statement (conformance pM54 to pM77)';

/** In a line, the first values are those that the rows are sorted by. */
export function compareRows(code: string, expected: string[], keys: number, isSorted: boolean, files: Record<string, string> = FILES): Verdict {
  const got = messagesOf(code, { others: files, data: dataHere() });
  if ('is' in got) return got.is === 'wrong' ? { ...got, there: expected.join('\n') } : got;
  if (isSorted) {
    const order = (lines: string[]): string[] => lines.map((l) => l.split('|').slice(0, keys).join('|'));
    const verdict = sameLines(order(got.log), order(expected));
    if (verdict.is !== 'right') return verdict;
  }
  return sameLines([...got.log].sort(), [...expected].sort());
}

export const variables = (from: Source[], more = ''): string => `${from.map((f) => `${f.table} ${f.name};`).join(' ')}${more}\n`;
export const own = (f: Source): string => `${f.name}.DataAreaId = 'dat'`;
export const ALIASES = ['a', 'b', 'c'];
export const NAMES = FIELDS.map(([f]) => f);

/** A condition that ties a table to those in front of it. */
export function tie(dice: Dice, from: Source, before: Source[]): Two {
  const other = dice.one(before);
  const [left, right] = dice.one([['No', 'No'], ['Kind', 'Kind'], ['No', 'Qty'], ['Code', 'Code'], ['Kind', 'No']]);
  return { xpp: `${from.name}.${left} == ${other.name}.${right}`, sql: `${from.name}.${left} = ${other.name}.${right}` };
}
export const both = (a: Two, b?: Two): Two => (b ? { xpp: `${a.xpp} && (${b.xpp})`, sql: `${a.sql} AND (${b.sql})` } : a);

export interface Joined {
  from: Source[];
  /** How each table after the first is joined. */
  kinds: ('join' | 'outer join' | 'exists join' | 'notexists join')[];
  on: Two[];
  where?: Two;
}

function joined(dice: Dice, count: number, isFree = true): Joined {
  const from = dice.some(TABLES, count).map((table, i) => ({ name: ALIASES[i], table }));
  const kinds: Joined['kinds'] = [];
  for (let i = 1; i < count; i++) {
    // What the kernel does with a table behind an exists join is not known, and neither an inner join behind an outer one.
    const isLast = i === count - 1;
    kinds.push(kinds.includes('outer join') ? 'outer join' : dice.one(isLast && isFree ? ['join', 'outer join', 'exists join', 'notexists join'] : ['join', 'join', 'outer join']));
  }
  // The rows in front of an outer join can be empty themselves, so its conditions name the first table.
  const on = kinds.map((kind, i) => both(tie(dice, from[i + 1], kind === 'outer join' ? [from[0]] : from.slice(0, i + 1)), dice.chance(35) ? condition(dice, [from[i + 1]], 1) : undefined));
  return { from, kinds, on, where: dice.chance(65) ? condition(dice, [from[0]]) : undefined };
}

export function sqlFrom({ from, kinds, on, where }: Joined): string {
  let sql = `FROM ${from[0].table} ${from[0].name}`;
  const wheres = [own(from[0]), ...(where ? [`(${where.sql})`] : [])];
  kinds.forEach((kind, i) => {
    const f = from[i + 1];
    if (kind === 'join') {
      sql += ` CROSS JOIN ${f.table} ${f.name}`;
      wheres.push(own(f), `(${on[i].sql})`);
    } else if (kind === 'outer join') sql += ` LEFT OUTER JOIN ${f.table} ${f.name} ON ${own(f)} AND ${on[i].sql}`;
    else wheres.push(`${kind === 'notexists join' ? 'NOT ' : ''}EXISTS (SELECT 'x' FROM ${f.table} ${f.name} WHERE ${own(f)} AND ${on[i].sql})`);
  });
  return `${sql} WHERE ${wheres.join(' AND ')}`;
}

/** The parts of a select in X++. What stands behind a table: order by or group by, then where. */
const xppFrom = ({ from, kinds, on, where }: Joined, first: string, behind: string[] = []): string =>
  `${first}${behind[0] ?? ''}${where ? ` where ${where.xpp}` : ''}${kinds.map((kind, i) => `\n    ${kind} ${from[i + 1].name}${behind[i + 1] ?? ''} where ${on[i].xpp}`).join('')}`;

function selects(dice: Dice): Omit<Case, 'id'> | undefined {
  const j = joined(dice, dice.one([1, 2, 2, 3]));
  const isSeen = (i: number): boolean => i === 0 || /^(outer )?join$/.test(j.kinds[i - 1]);
  const seen = j.from.map((f, i) => ({ f, i, isOuter: j.kinds[i - 1] === 'outer join' })).filter(({ i }) => isSeen(i));
  const orders = seen.flatMap(({ f, i, isOuter }) => (dice.chance(i === 0 ? 70 : 25) ? [{ i, f, isOuter, fields: dice.some(NAMES, dice.from(1, 2)).map((name) => ({ name, isDown: dice.chance(40) })) }] : []));
  const behind: string[] = [];
  for (const o of orders) behind[o.i] = ` order by ${o.fields.map((x) => `${o.i === 0 && dice.chance(50) ? '' : `${o.f.name}.`}${x.name}${x.isDown ? ' desc' : ''}`).join(', ')}`;
  const keys = orders.flatMap((o) => o.fields.map((x) => column(o.f, x.name, o.isOuter)));
  const columns = [...keys, ...seen.flatMap(({ f, isOuter }) => dice.some(NAMES, dice.from(1, 3)).map((name) => column(f, name, isOuter)))];
  const order = orders.flatMap((o) => o.fields.map((x) => `${o.f.name}.${x.name}${x.isDown ? ' DESC' : ''}`)).join(', ');
  // With the unique number at the end of the order, the first rows are always the same.
  const isFirst = j.from.length === 1 && dice.chance(30);
  const limit = isFirst ? dice.one([1, 10, 100]) : 0;
  let sql = `SELECT ${columns.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} ${sqlFrom(j)}`;
  if (isFirst) {
    const list = behind[0] ? `${behind[0]}, No` : ' order by No';
    behind[0] = /\bNo\b/.test(behind[0] ?? '') ? behind[0] : list;
    sql += ` ORDER BY ${order && !/\bNo\b/.test(order) ? `${order}, a.No` : order || 'a.No'} LIMIT ${limit}`;
  } else if (order) sql += ` ORDER BY ${order}`;
  const words = `${isFirst ? `firstonly${limit === 1 ? '' : limit} ` : ''}`;
  const code = `${variables(j.from)}while select ${words}${xppFrom(j, 'a', behind)}\n{\n    info(${lineOf(columns)});\n}`;
  const there = askThere(sql, columns);
  return there.length ? { source: TITLE, code, check: () => compareRows(code, there, keys.length, keys.length > 0) } : undefined;
}

/** A total with its field in X++ and SQL. */
function total(dice: Dice, from: Source): { list: string; column: Column; name: string } {
  const [f, name] = dice.one([['count', 'RecId'], ['sum', 'Qty'], ['sum', 'Amount'], ['minof', 'Qty'], ['maxof', 'Amount'], ['avg', 'Amount'], ['maxof', 'Kind'], ['minof', 'Code'], ['maxof', 'Day'], ['sum', 'Kind'], ['minof', 'Amount']]);
  const sql = `${{ count: 'COUNT', sum: 'SUM', minof: 'MIN', maxof: 'MAX', avg: 'AVG' }[f]}(${from.name}.${name})`;
  const two = shown(from, name);
  return { list: `${f}(${name})`, name, column: { two: { xpp: name === 'RecId' ? `int642Str(${from.name}.RecId)` : two.xpp, sql: name === 'Code' ? `UPPER(${sql})` : sql }, isReal: name === 'Amount' } };
}

function groups(dice: Dice): Omit<Case, 'id'> | undefined {
  const j = joined(dice, dice.one([1, 1, 2, 2, 3]));
  j.kinds = j.kinds.map((k) => (k === 'outer join' ? 'join' : k));
  const seen = j.from.filter((_, i) => i === 0 || j.kinds[i - 1] === 'join');
  const isAll = dice.chance(20);
  const by = isAll ? [] : seen.flatMap((f, i) => (dice.chance(i === 0 ? 85 : 40) ? dice.some(['Kind', 'Code', 'Open', 'Day'], dice.from(1, i === 0 ? 2 : 1)).map((name) => ({ f, name })) : []));
  const totals = seen.flatMap((f, i) => (i === 0 || dice.chance(40) ? Array.from({ length: dice.from(1, 2) }, () => ({ f, t: total(dice, f) })) : []));
  // A variable has one place for each field, so a field is in the list once.
  const used = new Set(by.map((b) => `${b.f.name}.${b.name}`));
  const list = totals.filter(({ f, t }) => !used.has(`${f.name}.${t.name}`) && used.add(`${f.name}.${t.name}`));
  if (!list.length) return groups(dice);
  const listOf = (f: Source): string => list.filter((x) => x.f === f).map((x) => x.t.list).join(', ');
  const behind = j.from.map((f) => {
    const names = by.filter((b) => b.f === f).map((b) => b.name);
    return names.length ? ` group by ${names.join(', ')}` : '';
  });
  const columns = [...by.map((b) => column(b.f, b.name)), ...list.map((x) => x.t.column)];
  const part = (f: Source): string => (listOf(f) ? `${listOf(f)} from ${f.name}` : f.name);
  const from: Joined = { ...j, from: j.from.map((f) => ({ ...f })) };
  const body = `${part(j.from[0])}${behind[0]}${j.where ? ` where ${j.where.xpp}` : ''}${j.kinds.map((kind, i) => `\n    ${kind} ${part(j.from[i + 1])}${behind[i + 1]} where ${j.on[i].xpp}`).join('')}`;
  const groupBy = by.length ? ` GROUP BY ${by.map((b) => `${b.f.name}.${b.name}`).join(', ')}` : '';
  const code = `${variables(j.from)}${by.length ? 'while ' : ''}select ${body}${by.length ? '\n{\n    ' : ';\n'}info(${lineOf(columns)});${by.length ? '\n}' : ''}`;
  // The totals of no rows are empty values in X++ and NULL in SQL.
  const sql = `SELECT ${columns.map((c, i) => (by.length ? c.two.sql : `COALESCE(${c.two.sql}, ${/Code/.test(c.two.sql) ? "''" : 0})`) + ` AS v${i}`).join(', ')} ${sqlFrom(from)}${groupBy}`;
  const there = askThere(sql, columns);
  return there.length ? { source: `${TITLE}; group by: pM60 and pM61`, code, check: () => compareRows(code, there, 0, false) } : undefined;
}

// ---- changes

const DUMP: Column[] = NAMES.map((name) => column({ name: 'a', table: 'CaseA' }, name));
export const dump = (table: string): { code: string; sql: string } => ({
  code: `${table} z;\nwhile select crosscompany z { info(z.DataAreaId + "|" + ${lineOf(DUMP).replace(/\ba\./g, 'z.')}); }`,
  sql: `SELECT a.DataAreaId, ${DUMP.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} FROM ${table} a`,
});

/** All rows of a table after some statements, or nothing when these change nothing. */
function afterwards(ask: string, statements: string[]): string[] | undefined {
  const db = databaseThere();
  const columns = [{ two: { xpp: '', sql: '' } }, ...DUMP];
  const before = askThere(ask, columns, db).join('\n');
  for (const s of statements) db.exec(s);
  const after = askThere(ask, columns, db);
  return after.join('\n') === before ? undefined : after;
}

/** One set-based statement for the first table. */
function change(dice: Dice, target: string): Two {
  const a = { name: 'a', table: target };
  const other = dice.one(TABLES.filter((t) => t !== target));
  const b = { name: 'b', table: other };
  const where = dice.chance(80) ? condition(dice, [a], dice.below(2)) : undefined;
  const values: Record<string, () => Two> = {
    Qty: () => number(dice, [a], false), Kind: () => number(dice, [a], false), Code: () => (dice.chance(60) ? text(dice) : { xpp: '(a.Code + "x")', sql: "SUBSTR(a.Code || 'x', 1, 20)" }),
    Amount: () => ({ xpp: '(a.Amount * 2 + a.Kind)', sql: '(a.Amount * 2 + a.Kind)' }), Open: () => ({ xpp: 'NoYes::Yes', sql: '1' }), Day: () => day(dice),
  };
  const set = dice.some(Object.keys(values), dice.from(1, 3)).map((name) => ({ name, value: values[name]() }));
  switch (dice.below(7)) {
    case 0:
    case 1:
      return {
        xpp: `update_recordset a setting ${set.map((s) => `${s.name} = ${s.value.xpp}`).join(', ')}${where ? ` where ${where.xpp}` : ''};`,
        sql: `UPDATE ${target} AS a SET ${set.map((s) => `${s.name} = ${s.value.sql}`).join(', ')} WHERE ${own(a)}${where ? ` AND (${where.sql})` : ''};`,
      };
    case 2: {
      // No is there once in each table, so each row gets the values of one other row at most.
      const names = dice.some(['Qty', 'Kind', 'Code', 'Amount', 'Day'], dice.from(1, 2));
      const more = dice.chance(50) ? condition(dice, [b], 1) : undefined;
      return {
        xpp: `update_recordset a setting ${names.map((n) => `${n} = b.${n}`).join(', ')}${where ? ` where ${where.xpp}` : ''}\n    join b where b.No == a.No${more ? ` && (${more.xpp})` : ''};`,
        sql: `UPDATE ${target} AS a SET ${names.map((n) => `${n} = b.${n}`).join(', ')} FROM ${other} b WHERE ${own(a)}${where ? ` AND (${where.sql})` : ''} AND ${own(b)} AND b.No = a.No${more ? ` AND (${more.sql})` : ''};`,
      };
    }
    case 3:
      return { xpp: `delete_from a${where ? ` where ${where.xpp}` : ' where a.Kind == 2'};`, sql: `DELETE FROM ${target} AS a WHERE ${own(a)} AND (${where?.sql ?? 'a.Kind = 2'});` };
    case 4: {
      const isNot = dice.chance(50);
      const on = tie(dice, b, [a]);
      const both_ = { xpp: `${where ? ` where ${where.xpp}` : ''}\n    ${isNot ? 'notexists' : 'exists'} join b where ${on.xpp}`, sql: `${where ? ` AND (${where.sql})` : ''} AND ${isNot ? 'NOT ' : ''}EXISTS (SELECT 'x' FROM ${other} b WHERE ${own(b)} AND ${on.sql})` };
      return dice.chance(50)
        ? { xpp: `delete_from a${both_.xpp};`, sql: `DELETE FROM ${target} AS a WHERE ${own(a)}${both_.sql};` }
        : { xpp: `update_recordset a setting ${set[0].name} = ${set[0].value.xpp}${both_.xpp};`, sql: `UPDATE ${target} AS a SET ${set[0].name} = ${set[0].value.sql} WHERE ${own(a)}${both_.sql};` };
    }
    case 5: {
      const names = dice.some(NAMES.filter((n) => n !== 'No'), dice.from(2, 4));
      const own_ = condition(dice, [b], dice.below(2));
      // The number of a new row is 100 more, so that a unique index has no reason to stop.
      return target === 'CaseB'
        ? change(dice, target)
        : { xpp: `insert_recordset a (${names.join(', ')}) select ${names.join(', ')} from b where ${own_.xpp};`, sql: `INSERT INTO ${target} (DataAreaId, No, Qty, Kind, Code, Amount, Open, Day) SELECT 'dat', ${NAMES.map((n) => (names.includes(n) ? `b.${n}` : n === 'Code' ? "''" : '0')).join(', ')} FROM ${other} b WHERE ${own(b)} AND (${own_.sql});` };
    }
    default: {
      if (target === 'CaseB') return change(dice, target);
      const own_ = condition(dice, [b], 1);
      return {
        xpp: `insert_recordset a (Kind, Qty, Amount) select Kind, sum(Qty), maxof(Amount) from b group by Kind where ${own_.xpp};`,
        sql: `INSERT INTO ${target} (DataAreaId, No, Qty, Kind, Code, Amount, Open, Day) SELECT 'dat', 0, SUM(b.Qty), b.Kind, '', MAX(b.Amount), 0, 0 FROM ${other} b WHERE ${own(b)} AND (${own_.sql}) GROUP BY b.Kind;`,
      };
    }
  }
}

function changes(dice: Dice): Omit<Case, 'id'> | undefined {
  const target = dice.one(TABLES);
  const count = dice.from(1, 4);
  const xpp: string[] = [];
  const sql: string[] = [];
  let used = '';
  for (let i = 0; i < count; i++) {
    // b is another table each time, so each statement has a block of its own.
    const one = change(dice, target);
    const other = /(?:FROM|INSERT INTO \w+ [^]*FROM) (Case\w) b\b/.exec(one.sql)?.[1];
    if (other && used && used !== other) continue;
    used ||= other ?? '';
    const isBack = dice.chance(25);
    xpp.push(isBack ? `ttsbegin;\n${one.xpp}\nttsabort;` : `ttsbegin;\n${one.xpp}\nttscommit;`);
    if (!isBack) sql.push(one.sql);
  }
  const { code: show, sql: ask } = dump(target);
  const code = `${target} a;${used ? ` ${used} b;` : ''}\n${xpp.join('\n')}\n${show}`;
  const there = afterwards(ask, sql);
  if (!there) return undefined;
  return {
    source: `node:sqlite; the meaning of the statements: ${LEARN}xpp-data/xpp-update, xpp-insert and xpp-delete`,
    code,
    check: () => compareRows(code, there, 0, false),
  };
}

/** A whole number that X++ calculates in memory, so div and mod give whole numbers. */
function inMemory(dice: Dice, f: string, depth = 0): Two {
  if (depth > 1 || dice.chance(35)) {
    const n = String(dice.from(1, 9));
    const name = `${f}.${dice.one(['Qty', 'Kind', 'No'])}`;
    return dice.chance(80) ? { xpp: name, sql: name.replace(/^a\./, '') } : { xpp: n, sql: n };
  }
  const [a, b] = [inMemory(dice, f, depth + 1), inMemory(dice, f, depth + 1)];
  const by = dice.from(2, 5);
  switch (dice.below(6)) {
    case 0:
      return { xpp: `(${a.xpp} div ${by})`, sql: `(${a.sql} / ${by})` };
    case 1:
      return { xpp: `(${a.xpp} mod ${by})`, sql: `(${a.sql} % ${by})` };
    case 2:
      return { xpp: `(${a.xpp} > ${b.xpp} ? ${a.xpp} : ${by})`, sql: `(CASE WHEN ${a.sql} > ${b.sql} THEN ${a.sql} ELSE ${by} END)` };
    default: {
      const op = dice.one(['+', '-', '*']);
      return { xpp: `(${a.xpp} ${op} ${b.xpp})`, sql: `(${a.sql} ${op} ${b.sql})` };
    }
  }
}

/** Rows one by one: insert, update and delete of a record. */
function records(dice: Dice): Omit<Case, 'id'> | undefined {
  const target = dice.one(['CaseA', 'CaseC']);
  const xpp: string[] = [];
  const sql: string[] = [];
  const a = { name: 'a', table: target };
  let no = 200;
  for (let i = dice.from(2, 4); i; i--) {
    const where = condition(dice, [a], dice.below(2));
    const names = dice.some(['Qty', 'Kind', 'Amount', 'Code'], dice.from(1, 2));
    // The second line sees what the first one has put into the record. SQL sees only the old values, so each statement is one field.
    const set = names.map((name) => {
      const value = name === 'Code' ? { xpp: 'strFmt("%1-%2", a.Kind, a.Qty)', sql: "(Kind || '-' || Qty)" } : inMemory(dice, 'a');
      return { xpp: `a.${name} = ${value.xpp};`, sql: `UPDATE ${target} SET ${name} = ${value.sql} WHERE RecId IN (SELECT id FROM found);` };
    });
    const find = (more = ''): string => `DROP TABLE IF EXISTS found; CREATE TEMP TABLE found AS SELECT a.RecId AS id FROM ${target} a WHERE ${own(a)} AND (${where.sql})${more};`;
    const did: string[] = [];
    let statement = '';
    switch (dice.below(6)) {
      case 0:
      case 1:
        statement = `while select forupdate a where ${where.xpp}\n{\n    ${set.map((x) => x.xpp).join(' ')}\n    a.update();\n}`;
        did.push(find(), ...set.map((x) => x.sql));
        break;
      case 2:
        statement = `while select forupdate a where ${where.xpp}\n{\n    if (a.Kind mod 2 == 0) { a.delete(); } else { ${set[0].xpp} a.doUpdate(); }\n}`;
        did.push(find(), `DELETE FROM ${target} WHERE Kind % 2 = 0 AND RecId IN (SELECT id FROM found);`, set[0].sql);
        break;
      case 3:
        statement = `select firstonly forupdate a order by No desc where ${where.xpp};\nif (a)\n{\n    ${set[0].xpp}\n    a.update();\n}`;
        did.push(find(' ORDER BY a.No DESC LIMIT 1'), set[0].sql);
        break;
      case 4: {
        no++;
        const [qty, kind] = [dice.from(-5, 9), dice.below(5)];
        statement = `a.clear();\na.initValue();\na.No = ${no};\na.Qty = ${qty};\na.Kind = ${kind};\na.${dice.one(['insert', 'doInsert', 'write'])}();`;
        did.push(`INSERT INTO ${target} (DataAreaId, No, Qty, Kind, Code, Amount, Open, Day) VALUES ('dat', ${no}, ${qty}, ${kind}, '', 0, 0, 0);`);
        break;
      }
      default:
        statement = `while select a where ${where.xpp}\n{\n    copy.data(a);\n    copy.No = a.No + 50;\n    copy.insert();\n}`;
        did.push(find(), `INSERT INTO ${target} (DataAreaId, No, Qty, Kind, Code, Amount, Open, Day) SELECT DataAreaId, No + 50, Qty, Kind, Code, Amount, Open, Day FROM ${target} WHERE RecId IN (SELECT id FROM found);`);
    }
    const isBack = dice.chance(25);
    const isDeep = !isBack && dice.chance(25);
    xpp.push(`ttsbegin;${isDeep ? ' ttsbegin;' : ''}\n${statement}\n${isDeep ? 'ttscommit; ' : ''}${isBack ? 'ttsabort' : 'ttscommit'};`);
    if (!isBack) sql.push(...did);
  }
  const { code: show, sql: ask } = dump(target);
  const code = `${target} a, copy;\n${xpp.join('\n')}\n${show}`;
  const there = afterwards(ask, sql);
  if (!there) return undefined;
  return {
    source: `node:sqlite; the meaning of the statements: ${LEARN}xpp-data/xpp-insert, xpp-update, xpp-delete and xpp-transaction`,
    code,
    check: () => compareRows(code, there, 0, false),
  };
}

// ---- the classes for queries

/** A value of a range, with what it means. "1..5" includes both ends, a comma means "or", ! means "not". */
export function range(dice: Dice, type: Type, f: string): Two {
  const n = (): number => dice.from(-1, 8);
  const word = (): string => dice.one(WORDS.filter(Boolean));
  if (type === 'str') {
    const part = (): Two => {
      const w = word();
      return dice.one<Two>([{ xpp: w, sql: `${f} = '${w}'` }, { xpp: `${w[0]}*`, sql: `${f} LIKE '${w[0]}%'` }, { xpp: `*${w.at(-1)}`, sql: `${f} LIKE '%${w.at(-1)}'` }, { xpp: `?${w[1]}*`, sql: `${f} LIKE '_${w[1]}%'` }]);
    };
    if (dice.chance(25)) {
      const w = word();
      return { xpp: `!${w}`, sql: `${f} <> '${w}'` };
    }
    const parts = Array.from({ length: dice.from(1, 3) }, part);
    return { xpp: parts.map((p) => p.xpp).join(','), sql: parts.map((p) => p.sql).join(' OR ') };
  }
  const part = (): Two => {
    const [a, b] = [n(), n() + 2];
    return dice.one<Two>([{ xpp: `${a}`, sql: `${f} = ${a}` }, { xpp: `${a}..${b}`, sql: `(${f} >= ${a} AND ${f} <= ${b})` }, { xpp: `${a}..`, sql: `${f} >= ${a}` }, { xpp: `..${a}`, sql: `${f} <= ${a}` }, { xpp: `>${a}`, sql: `${f} > ${a}` }, { xpp: `<${a}`, sql: `${f} < ${a}` }]);
  };
  if (dice.chance(20)) {
    const a = n();
    return { xpp: `!${a}`, sql: `${f} <> ${a}` };
  }
  const parts = Array.from({ length: dice.from(1, 3) }, part);
  return { xpp: parts.map((p) => p.xpp).join(','), sql: parts.map((p) => p.sql).join(' OR ') };
}

function queries(dice: Dice): Omit<Case, 'id'> | undefined {
  const from = dice.some(TABLES, dice.one([1, 1, 2])).map((table, i) => ({ name: ALIASES[i], table }));
  const kind = from.length > 1 ? dice.one([['InnerJoin', 'join'], ['OuterJoin', 'outer join'], ['ExistsJoin', 'exists join'], ['NoExistsJoin', 'notexists join']] as const) : undefined;
  const ranges = from.map((f) => dice.some(FIELDS.filter(([, type]) => type === 'int' || type === 'str'), dice.from(f.name === 'a' ? 1 : 0, 2)).map(([name, type]) => ({ name, two: range(dice, type, `${f.name}.${name}`) })));
  const sorts = dice.some(NAMES, dice.from(0, 2)).map((name) => ({ name, isDown: dice.chance(40) }));
  const [left, right] = dice.one([['No', 'No'], ['Kind', 'Kind'], ['Qty', 'No'], ['Code', 'Code']]);
  const isOuter = kind?.[1] === 'outer join';
  const seen = !kind || /^(outer )?join$/.test(kind[1]) ? from : from.slice(0, 1);
  const keys = sorts.map((s) => column(from[0], s.name));
  const columns = [...keys, ...seen.flatMap((f, i) => dice.some(NAMES, 2).map((name) => column(f, name, i > 0 && isOuter)))];
  const add = (f: Source, ds: string, i: number): string =>
    ranges[i].map((r) => `${ds}.addRange(fieldNum(${f.table}, ${r.name})).value("${r.two.xpp}");`).join('\n');
  const lines = [
    'Query q = new Query();', `QueryBuildDataSource ds1 = q.addDataSource(tableNum(${from[0].table}));`, add(from[0], 'ds1', 0),
    ...sorts.map((s) => `ds1.addSortField(fieldNum(${from[0].table}, ${s.name}), SortOrder::${s.isDown ? 'Descending' : 'Ascending'});`),
  ];
  if (kind) {
    lines.push(`QueryBuildDataSource ds2 = ds1.addDataSource(tableNum(${from[1].table}));`, `ds2.joinMode(JoinMode::${kind[0]});`, 'ds2.fetchMode(QueryFetchMode::One2One);', `ds2.addLink(fieldNum(${from[0].table}, ${left}), fieldNum(${from[1].table}, ${right}));`, add(from[1], 'ds2', 1));
  }
  lines.push('QueryRun r = new QueryRun(q);', `while (r.next())\n{\n${seen.map((f) => `    ${f.name} = r.get(tableNum(${f.table}));`).join('\n')}\n    info(${lineOf(columns)});\n}`);
  const code = `${variables(from)}${lines.filter(Boolean).join('\n')}`;
  const wheres = (i: number): Two | undefined => (ranges[i].length ? { xpp: '', sql: ranges[i].map((r) => `(${r.two.sql})`).join(' AND ') } : undefined);
  const j: Joined = { from, kinds: kind ? [kind[1]] : [], on: kind ? [both({ xpp: '', sql: `b.${right} = a.${left}` }, wheres(1))] : [], where: wheres(0) };
  const order = sorts.length ? ` ORDER BY ${sorts.map((s) => `a.${s.name}${s.isDown ? ' DESC' : ''}`).join(', ')}` : '';
  const sql = `SELECT ${columns.map((c, i) => `${c.two.sql} AS v${i}`).join(', ')} ${sqlFrom(j)}${order}`;
  const there = askThere(sql, columns);
  if (!there.length) return undefined;
  return {
    source: 'node:sqlite; the values of a range: https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/fin-ops/get-started/advanced-filtering-query-options',
    code, check: () => compareRows(code, there, keys.length, keys.length > 0),
  };
}

const kind: Kind = {
  title: 'SQLite: select, join, group, queries, SysDa, views, set-based changes, loops over rows, and T-SQL',
  goal: 1000,
  cases: () => [...generate('select', 200, selects), ...generate('group', 120, groups), ...generate('change', 140, changes), ...generate('record', 80, records), ...generate('query', 100, queries), ...more()],
};
export default kind;
