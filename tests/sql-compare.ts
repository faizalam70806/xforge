// Runs the same random queries here and in SQLite, which is an independent database inside of Node.
// Only queries that mean the same in both are made: whole numbers and texts in lower case, no AVG of whole numbers.

import { DatabaseSync } from 'node:sqlite';
import { compile, startScript } from '../src/engine/engine.ts';
import type { SqlItem } from '../src/engine/sql/session.ts';

export function runSql(text: string): { rows: (string | null)[][][]; errors: string[]; texts: string[] } {
  const items: SqlItem[] = [];
  const run = startScript(compile([]), text, { nextRecId: 1n, tables: {} }, { show: (i) => items.push(i), now: () => Date.UTC(2026, 11, 24, 10, 30), random: () => 0.5, company: 'dat', user: 'Admin' });
  for (const _ of run.steps);
  return {
    rows: items.flatMap((i) => (i.k === 'grid' ? [i.grid.rows] : [])),
    errors: items.flatMap((i) => (i.k === 'error' ? [`${i.number}: ${i.text}`] : [])),
    texts: items.flatMap((i) => (i.k === 'text' || i.k === 'warning' ? [i.text] : [])),
  };
}

const TABLES = {
  a: ['id', 'n', 'g', 't'],
  b: ['id', 'n', 'g', 't'],
  c: ['id', 'n', 'g', 't'],
};
const WORDS = ['red', 'blue', 'green', 'dark red', 'gold', 'bluebell', ''];

export function randomQueries(count: number, start = 7): { sql: string; lite: string }[] {
  let seed = start;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor(((seed >>> 8) / 2 ** 24) * n);
  };
  const one = <T>(list: T[]): T => list[next(list.length)];
  const chance = (percent: number): boolean => next(100) < percent;

  /** Aliases with the columns that a query can use. */
  type From = { alias: string }[];
  const num = (from: From, depth = 0): string => {
    const col = `${one(from).alias}.${one(['id', 'n', 'g'])}`;
    if (depth > 2 || chance(45)) return chance(75) ? col : String(next(9));
    switch (next(7)) {
      case 0:
        return `(${num(from, depth + 1)} ${one(['+', '-', '*'])} ${num(from, depth + 1)})`;
      case 1:
        return `(${num(from, depth + 1)} / ${1 + next(4)})`;
      case 2:
        return `(${num(from, depth + 1)} % ${1 + next(4)})`;
      case 3:
        return `COALESCE(${num(from, depth + 1)}, ${next(5)})`;
      case 4:
        return `CASE WHEN ${test(from, depth + 1)} THEN ${num(from, depth + 1)} ELSE ${num(from, depth + 1)} END`;
      case 5:
        return `NULLIF(${num(from, depth + 1)}, ${next(4)})`;
      default:
        return `ABS(${num(from, depth + 1)})`;
    }
  };
  const text = (from: From): string => (chance(80) ? `${one(from).alias}.t` : chance(50) ? `UPPER(${one(from).alias}.t)` : `'${one(WORDS)}'`);
  const op = (): string => one(['=', '<>', '<', '<=', '>', '>=']);
  const test = (from: From, depth = 0): string => {
    if (depth < 2 && chance(35)) return `(${test(from, depth + 1)} ${one(['AND', 'OR'])} ${test(from, depth + 1)})`;
    if (depth < 2 && chance(10)) return `NOT ${test(from, depth + 1)}`;
    switch (next(9)) {
      case 0:
        return `${num(from, 2)} IS ${chance(50) ? 'NOT ' : ''}NULL`;
      case 1:
        return `${num(from, 2)} ${chance(30) ? 'NOT ' : ''}BETWEEN ${next(4)} AND ${3 + next(6)}`;
      case 2:
        return `${num(from, 2)} ${chance(30) ? 'NOT ' : ''}IN (${next(5)}, ${next(9)}${chance(15) ? ', NULL' : ''})`;
      case 3:
        return `${text(from)} ${chance(30) ? 'NOT ' : ''}LIKE '${one(['%e%', 'b%', '%d', '_e%', 'red'])}'`;
      case 4:
        return `LOWER(${text(from)}) = '${one(WORDS)}'`;
      case 5: {
        const outer = one(from).alias;
        return `${chance(30) ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${one(Object.keys(TABLES))} x WHERE x.${one(['id', 'g'])} ${chance(75) ? '=' : op()} ${outer}.${one(['id', 'n', 'g'])})`;
      }
      case 6:
        return `${num(from, 2)} ${chance(40) ? 'NOT ' : ''}IN (SELECT x.${one(['id', 'n'])} FROM ${one(Object.keys(TABLES))} x WHERE x.g > ${next(3)})`;
      case 7:
        return `${num(from, 2)} ${op()} (SELECT MAX(x.n) FROM ${one(Object.keys(TABLES))} x WHERE x.g = ${one(from).alias}.g)`;
      default:
        return `${num(from, 1)} ${op()} ${num(from, 1)}`;
    }
  };
  const source = (): { sql: string; from: From } => {
    const from: From = [];
    let sql = '';
    const joins = 1 + next(3);
    for (let i = 0; i < joins; i++) {
      const alias = `x${i}`;
      const table = chance(15) ? `(SELECT id, n, g, t FROM ${one(Object.keys(TABLES))} WHERE id > ${next(3)})` : one(Object.keys(TABLES));
      if (i === 0) sql = `${table} ${alias}`;
      from.push({ alias });
      if (i === 0) continue;
      const kind = one(['INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'INNER JOIN', 'LEFT JOIN', 'CROSS JOIN']);
      const other = `x${next(i)}`;
      const on = `${other}.${one(['id', 'n', 'g'])} = ${alias}.${one(['id', 'g'])}${chance(30) ? ` AND ${kind === 'FULL JOIN' || kind === 'RIGHT JOIN' ? `${alias}.n > ${next(5)}` : test(from, 2)}` : ''}`;
      sql += ` ${kind} ${table} ${alias}${kind === 'CROSS JOIN' ? '' : ` ON ${on}`}`;
    }
    return { sql, from };
  };
  const aggregate = (from: From): string => {
    const f = one(['COUNT', 'SUM', 'MIN', 'MAX', 'COUNT(*)', 'COUNT D', 'SUM D']);
    if (f === 'COUNT(*)') return f;
    return f.endsWith('D') ? `${f.slice(0, -2)}(DISTINCT ${num(from, 2)})` : `${f}(${num(from, 1)})`;
  };
  const window = (from: From): string => {
    const id = from.map((f) => `${f.alias}.id`).join(', ');
    const part = chance(60) ? `PARTITION BY ${one(from).alias}.g ` : '';
    const order = `ORDER BY ${one(from).alias}.n${chance(40) ? ' DESC' : ''}`;
    switch (next(6)) {
      case 0:
        return `ROW_NUMBER() OVER (${part}${order}, ${id})`;
      case 1:
        return `${one(['RANK', 'DENSE_RANK'])}() OVER (${part}${order})`;
      case 2:
        return `${one(['SUM', 'COUNT', 'MIN', 'MAX'])}(${one(from).alias}.n) OVER (${part}${chance(60) ? order : ''})`;
      case 3:
        return `SUM(${one(from).alias}.n) OVER (${part}${order}, ${id} ROWS BETWEEN ${one(['UNBOUNDED PRECEDING', '2 PRECEDING', 'CURRENT ROW'])} AND ${one(['CURRENT ROW', '1 FOLLOWING', 'UNBOUNDED FOLLOWING'])})`;
      case 4:
        return `${one(['LAG', 'LEAD'])}(${one(from).alias}.n${chance(50) ? `, ${1 + next(2)}, -1` : ''}) OVER (${part}${order}, ${id})`;
      default:
        return `NTILE(${2 + next(3)}) OVER (${part}${order}, ${id})`;
    }
  };
  const select = (columns: number): string => {
    const { sql, from } = source();
    const where = chance(60) ? ` WHERE ${test(from)}` : '';
    if (chance(35)) {
      const keys = Array.from({ length: 1 + next(2) }, () => (chance(70) ? `${one(from).alias}.${one(['g', 'n'])}` : `(${one(from).alias}.${one(['id', 'n'])} % 3)`));
      const items = Array.from({ length: columns }, (_, i) => (i < keys.length && chance(80) ? keys[i] : chance(20) ? `${keys[0]} + ${aggregate(from)}` : aggregate(from)));
      return `SELECT ${items.map((x, i) => `${x} AS c${i}`).join(', ')} FROM ${sql}${where} GROUP BY ${keys.join(', ')}${chance(40) ? ` HAVING ${aggregate(from)} ${op()} ${next(6)}` : ''}`;
    }
    if (chance(10)) return `SELECT ${Array.from({ length: columns }, (_, i) => `${aggregate(from)} AS c${i}`).join(', ')} FROM ${sql}${where}`;
    const items = Array.from({ length: columns }, (_, i) => `${chance(20) ? window(from) : num(from)} AS c${i}`);
    return `SELECT ${chance(20) ? 'DISTINCT ' : ''}${items.join(', ')} FROM ${sql}${where}`;
  };

  return Array.from({ length: count }, () => {
    const columns = 1 + next(4);
    const order = Array.from({ length: columns }, (_, i) => `c${i}${chance(30) ? ' DESC' : ''}`).join(', ');
    let body = select(columns);
    if (chance(20)) body += ` ${one(['UNION', 'UNION ALL', 'EXCEPT', 'INTERSECT'])} ${select(columns)}`;
    const limit = chance(25) ? 1 + next(8) : 0;
    if (chance(20)) return { sql: `WITH q AS (${body}) SELECT ${limit ? `TOP ${limit} ` : ''}* FROM q ORDER BY ${order}`, lite: `WITH q AS (${body}) SELECT * FROM q ORDER BY ${order}${limit ? ` LIMIT ${limit}` : ''}` };
    const skip = limit && chance(50) ? next(4) : 0;
    return {
      sql: `${body} ORDER BY ${order}${limit ? ` OFFSET ${skip} ROWS FETCH NEXT ${limit} ROWS ONLY` : ''}`,
      lite: `${body} ORDER BY ${order}${limit ? ` LIMIT ${limit} OFFSET ${skip}` : ''}`,
    };
  });
}

/** The tables for both databases, with NULL, doubles and gaps. */
export function randomTables(): string {
  let seed = 3;
  const next = (n: number): number => ((seed = (Math.imul(seed, 69069) + 1) >>> 0) >>> 8) % n;
  return Object.keys(TABLES).map((name) => {
    const rows = Array.from({ length: 9 }, (_, i) => `(${i + (name === 'a' ? 0 : 2)}, ${next(6) === 0 ? 'NULL' : next(9)}, ${next(8) === 0 ? 'NULL' : next(4)}, ${next(7) === 0 ? 'NULL' : `'${WORDS[next(WORDS.length)]}'`})`);
    return `CREATE TABLE ${name} (id INT, n INT, g INT, t VARCHAR(20));\nINSERT INTO ${name} (id, n, g, t) VALUES ${rows.join(', ')};`;
  }).join('\n');
}

/** The queries whose results differ. */
/** Queries in one script. */
const SHARED = 25;

export function compareWithSqlite(queries: { sql: string; lite: string }[]): string[] {
  const tables = randomTables();
  const lite = new DatabaseSync(':memory:');
  lite.exec(tables);
  const wrong: string[] = [];
  const expect = ({ lite: other }: { lite: string }): string => JSON.stringify(lite.prepare(other).all().map((row) => Object.values(row).map((v) => (v === null ? null : String(v)))));
  const alone = (query: { sql: string; lite: string }): void => {
    const expected = expect(query);
    const { rows, errors } = runSql(`${tables}\n${query.sql}`);
    const got = errors.length ? errors.join('; ') : JSON.stringify(rows[0]);
    if (got !== expected) wrong.push(`${query.sql}\n  here:   ${got.slice(0, 300)}\n  sqlite: ${expected.slice(0, 300)}`);
  };
  // To make the tables takes longer than a query, and a SELECT changes nothing. So many queries share a script.
  // When anything in it is not as expected, each of them runs again by itself.
  for (let i = 0; i < queries.length; i += SHARED) {
    const some = queries.slice(i, i + SHARED);
    const { rows, errors } = runSql([tables, ...some.map((q) => `${q.sql};`)].join('\n'));
    if (errors.length || rows.length !== some.length || some.some((q, n) => JSON.stringify(rows[n]) !== expect(q))) some.forEach(alone);
  }
  return wrong;
}
