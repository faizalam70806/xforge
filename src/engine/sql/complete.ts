// What the editor suggests inside of a script. The text is usually unfinished, so this reads words and not statements.

import type { Suggestion } from '../complete.ts';
import type { Catalog } from './catalog.ts';
import { AGGREGATES, FUNCTIONS, SPECIAL, TABLE_FUNCTIONS, WINDOWS } from './functions.ts';
import { typeText } from './values.ts';
import { SQL_KEYWORDS, SQL_TYPES } from './words.ts';

const WORDS = new Set(SQL_KEYWORDS);

/** Behind these words stands the name of a table. */
const BEFORE_TABLE = new Set(['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'USING', 'MERGE', 'APPLY', 'VIEW']);
const STARTERS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'WITH', 'DECLARE', 'SET', 'IF', 'WHILE', 'PRINT', 'EXEC', 'EXECUTE', 'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'THROW', 'RETURN', 'OPEN', 'FETCH', 'CLOSE', 'GO']);
/** A SELECT behind one of these belongs to the statement that is there already. */
const GOES_ON = new Set(['UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'AS', '(', ')', 'FOR', 'THEN']);

interface Word {
  /** Names have no brackets here, and words are as somebody wrote them. */
  text: string;
  up: string;
  at: number;
  end: number;
  isName: boolean;
}

/** Nothing when the cursor is in a comment or in a text. */
function wordsOf(text: string, offset: number): Word[] | undefined {
  const words: Word[] = [];
  for (const m of text.matchAll(/--[^\n]*|\/\*[^]*?(?:\*\/|$)|'(?:[^']|'')*(?:'|$)|\[[^\]\n]*\]?|"[^"\n]*"?|[\p{L}_@#][\p{L}\p{N}_@#$]*|\d[\w.]*|\S/gu)) {
    const [raw] = m;
    const end = m.index + raw.length;
    if (/^(--|\/\*|')/.test(raw)) {
      const isClosed = raw.startsWith('--') ? false : raw.startsWith('/*') ? raw.endsWith('*/') && raw.length > 3 : raw.length > 1 && raw.endsWith("'");
      if (offset > m.index && (offset < end || (offset === end && !isClosed))) return undefined;
      if (!raw.startsWith("'")) continue;
    }
    const isQuoted = /^["[]/.test(raw) && raw.length > 1;
    words.push({ text: isQuoted ? raw.replace(/^["[]|["\]]$/g, '') : raw, up: isQuoted ? '' : raw.toUpperCase(), at: m.index, end, isName: isQuoted || /^[\p{L}_@#]/u.test(raw) });
  }
  return words;
}

interface Place {
  name: string;
  alias: string;
  at: number;
}

export function suggestSql(catalog: Catalog, text: string, offset: number): Suggestion[] {
  const words = wordsOf(text, offset);
  if (!words) return [];
  // The word that somebody types does not count as one that is there.
  const cursor = words.findIndex((w) => w.at < offset && w.end >= offset && w.isName);
  const next = cursor >= 0 ? cursor : words.findIndex((w) => w.at >= offset);
  const last = (next < 0 ? words.length : next) - 1;
  const typed = cursor >= 0 ? words[cursor].text.slice(0, offset - words[cursor].at) : '';
  const others = words.filter((_, i) => i !== cursor);

  const made = madeInScript(words);
  const columnsOf = (name: string): Suggestion[] => {
    const own = made.get(name.toLowerCase());
    if (own) return own.map((c) => ({ label: c, kind: 'field', detail: `column of ${name}` }));
    const table = catalog.find([name]);
    return table && !('kind' in table) ? table.columns.filter((c) => !c.hidden).map((c) => ({ label: c.name, kind: 'field', detail: `${typeText(c.type)}, ${table.name}` })) : [];
  };
  const tables = (): Suggestion[] => [
    ...[...made.keys()].map((name): Suggestion => ({ label: name.startsWith('#') || name.startsWith('@') ? name : (words.find((w) => w.text.toLowerCase() === name)?.text ?? name), kind: 'class', detail: 'of this script' })),
    ...catalog.names.filter((n) => !made.has(n.toLowerCase())).map((label): Suggestion => ({ label, kind: 'class', detail: catalog.isProject(label) ? 'table' : 'table or view made with SQL' })),
    { label: 'INFORMATION_SCHEMA.TABLES', kind: 'class', detail: 'lists the tables' },
    { label: 'INFORMATION_SCHEMA.COLUMNS', kind: 'class', detail: 'lists the columns' },
  ];

  const before = words[last];
  if (before?.text === '.') {
    const front = words[last - 1];
    if (!front?.isName) return [];
    const wanted = front.text.toLowerCase();
    if (wanted === 'dbo') return tables();
    if (wanted === 'inserted' || wanted === 'deleted') return places(statementAt(others, offset)).slice(0, 1).flatMap((p) => columnsOf(p.name));
    // The nearest table with this alias is the one that somebody means.
    const near = places(words).filter((p) => p.alias.toLowerCase() === wanted || p.name.toLowerCase() === wanted).sort((a, b) => Math.abs(a.at - offset) - Math.abs(b.at - offset));
    return columnsOf(near[0]?.name ?? front.text);
  }

  const variables: Suggestion[] = [...new Map(words.filter((w, i) => i !== cursor && /^@[^@]/.test(w.text)).map((w) => [w.text.toLowerCase(), w])).values()]
    .map((w) => {
      const type = words[words.indexOf(w) + 1];
      return { label: w.text, kind: 'variable', detail: type && SQL_TYPES.includes(type.text.toLowerCase()) ? type.text.toLowerCase() : '' };
    });
  if (typed.startsWith('@')) return [...variables, ...['@@ROWCOUNT', '@@ERROR', '@@TRANCOUNT', '@@FETCH_STATUS', '@@IDENTITY'].map((label): Suggestion => ({ label, kind: 'function', detail: '' }))];
  if (before && ['EXEC', 'EXECUTE', 'PROCEDURE', 'PROC'].includes(before.up)) {
    return [...catalog.code.values()].filter((c) => c.kind === 'procedure').map((c) => ({ label: c.name, kind: 'function', detail: 'procedure' }));
  }
  if (before && (BEFORE_TABLE.has(before.up) || (before.text === ',' && inFrom(words, last)))) {
    return [...tables(), ...help(TABLE_FUNCTIONS, 'function'), ...(before.up === 'UPDATE' || before.up === 'DELETE' ? places(statementAt(others, offset)).map((p): Suggestion => ({ label: p.alias, kind: 'variable', detail: p.name })) : [])];
  }

  const here = places(statementAt(others, offset));
  const columns = new Map<string, Suggestion>();
  for (const p of here) for (const c of columnsOf(p.name)) if (!columns.has(c.label.toLowerCase())) columns.set(c.label.toLowerCase(), c);
  return [
    ...columns.values(),
    ...here.filter((p) => p.alias.toLowerCase() !== p.name.toLowerCase()).map((p): Suggestion => ({ label: p.alias, kind: 'variable', detail: p.name })),
    ...variables,
    ...help(Object.fromEntries(Object.entries(FUNCTIONS).map(([name, f]) => [name, f.help])), 'function'),
    ...help(SPECIAL, 'function'), ...help(AGGREGATES, 'function'), ...help(WINDOWS, 'function'),
    ...SQL_KEYWORDS.map((label): Suggestion => ({ label, kind: 'keyword', detail: '' })),
    ...SQL_TYPES.map((label): Suggestion => ({ label, kind: 'keyword', detail: 'type' })),
    ...[...catalog.code.values()].filter((c) => c.kind === 'function').map((c): Suggestion => ({ label: `dbo.${c.name}`, kind: 'function', detail: 'function made with SQL' })),
    ...(here.length ? [] : tables()),
  ];
}

const help = (list: Record<string, string>, kind: 'function'): Suggestion[] =>
  Object.entries(list).filter(([name]) => !name.startsWith('@@')).map(([label, text]) => ({ label, kind, detail: '', help: text }));

/** The words around the cursor, from the start of its statement to the start of the next one. */
function statementAt(words: Word[], offset: number): Word[] {
  let from = 0;
  let depth = 0;
  for (let i = 0; i < words.length; i++) {
    const { text, up, at } = words[i];
    if (text === '(') depth++;
    if (text === ')') depth--;
    const isStart = text === ';' || (depth <= 0 && STARTERS.has(up) && !((up === 'SELECT' || up === 'UPDATE' || up === 'DELETE' || up === 'INSERT' || up === 'SET') && belongs(words, i)));
    if (!isStart) continue;
    if (at >= offset) return words.slice(from, i);
    from = i;
    depth = 0;
  }
  return words.slice(from);
}

/** INSERT INTO t SELECT, WITH x AS (...) SELECT, UPDATE t SET and WHEN MATCHED THEN UPDATE are one statement. */
function belongs(words: Word[], i: number): boolean {
  const before = words[i - 1];
  if (!before) return false;
  if (GOES_ON.has(before.up) || before.text === '(' || before.text === ')') return true;
  if (words[i].up === 'SET') return words.slice(Math.max(0, i - 5), i).some((w) => w.up === 'UPDATE');
  return words[i].up === 'SELECT' && words.slice(Math.max(0, i - 5), i).some((w) => w.up === 'INTO');
}

/** The tables of a statement with their other names. */
function places(words: Word[]): Place[] {
  const found: Place[] = [];
  for (let i = 0; i < words.length; i++) {
    const isList = words[i].text === ',' && inFrom(words, i);
    if (!isList && !['FROM', 'JOIN', 'INTO', 'UPDATE', 'USING', 'MERGE', 'APPLY'].includes(words[i].up)) continue;
    let j = i + 1;
    if (words[j]?.text === '(') {
      // An inner query: its name stands behind it.
      for (let depth = 0; j < words.length; j++) {
        if (words[j].text === '(') depth++;
        if (words[j].text === ')' && --depth === 0) break;
      }
      const name = words[j + 1]?.up === 'AS' ? words[j + 2] : words[j + 1];
      if (name?.isName && !WORDS.has(name.up)) found.push({ name: name.text, alias: name.text, at: name.at });
      continue;
    }
    if (words[j]?.up === 'TOP') continue;
    while (words[j + 1]?.text === '.' && words[j + 2]?.isName) j += 2;
    const table = words[j];
    if (!table?.isName || WORDS.has(table.up)) continue;
    const alias = words[j + 1]?.up === 'AS' ? words[j + 2] : words[j + 1];
    const has = alias?.isName && !WORDS.has(alias.up) && !STARTERS.has(alias.up) && !/^@/.test(alias.text);
    found.push({ name: table.text, alias: has ? alias.text : table.text, at: table.at });
  }
  return found;
}

/** Is this comma between two tables of a FROM? */
function inFrom(words: Word[], i: number): boolean {
  for (let j = i - 1, depth = 0; j >= 0; j--) {
    const { text, up } = words[j];
    if (text === ')') depth++;
    else if (text === '(' && --depth < 0) return false;
    if (depth) continue;
    if (up === 'FROM') return true;
    if (text === ';' || ['SELECT', 'WHERE', 'SET', 'BY', 'ON', 'VALUES', 'HAVING', 'DECLARE'].includes(up)) return false;
  }
  return false;
}

/** The columns of what the script itself makes: tables, table variables, inner queries with a name and SELECT INTO. */
function madeInScript(words: Word[]): Map<string, string[]> {
  const made = new Map<string, string[]>();
  const close = (open: number): number => {
    for (let j = open, depth = 0; j < words.length; j++) {
      if (words[j].text === '(') depth++;
      if (words[j].text === ')' && --depth === 0) return j;
    }
    return words.length;
  };
  const parts = (from: number, to: number): Word[][] => {
    const list: Word[][] = [[]];
    for (let j = from, depth = 0; j < to; j++) {
      if (words[j].text === '(') depth++;
      if (words[j].text === ')') depth--;
      if (words[j].text === ',' && !depth) list.push([]);
      else list.at(-1)!.push(words[j]);
    }
    return list.filter((p) => p.length);
  };
  const design = (open: number): string[] => parts(open + 1, close(open)).filter(([w]) => w.isName && !['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK', 'INDEX'].includes(w.up)).map(([w]) => w.text);
  const selected = (select: number): string[] => {
    let to = select + 1;
    for (let depth = 0; to < words.length; to++) {
      if (words[to].text === '(') depth++;
      if (words[to].text === ')' && --depth < 0) break;
      if (!depth && ['FROM', 'INTO', 'UNION', 'WHERE'].includes(words[to].up)) break;
    }
    return parts(select + 1, to).flatMap((p) => (p.length > 1 && p[1].text === '=' ? [p[0]] : [p.at(-1)!])).filter((w) => w.isName && !WORDS.has(w.up)).map((w) => w.text);
  };
  words.forEach((w, i) => {
    const [a, b] = [words[i + 1], words[i + 2]];
    if (w.up === 'TABLE' && a?.isName) {
      const open = b?.text === '.' ? i + 4 : i + 2;
      if (words[open]?.text === '(') made.set(words[open - 1].text.toLowerCase(), design(open));
    } else if (/^@[^@]/.test(w.text) && (a?.up === 'TABLE' || (a?.up === 'AS' && b?.up === 'TABLE'))) {
      const open = a.up === 'TABLE' ? i + 2 : i + 3;
      if (words[open]?.text === '(') made.set(w.text.toLowerCase(), design(open));
    } else if (w.up === 'AS' && a?.text === '(' && (b?.up === 'SELECT' || b?.up === 'WITH')) {
      // WITH name AS (SELECT ...) or WITH name (columns) AS (SELECT ...)
      const front = words[i - 1];
      if (front?.text === ')') {
        let open = i - 1;
        for (let depth = 0; open >= 0; open--) {
          if (words[open].text === ')') depth++;
          if (words[open].text === '(' && --depth === 0) break;
        }
        const name = words[open - 1];
        if (name?.isName) made.set(name.text.toLowerCase(), parts(open + 1, i - 1).map(([p]) => p.text));
      } else if (front?.isName) made.set(front.text.toLowerCase(), selected(i + 2));
    } else if (w.text === '(' && a?.up === 'SELECT' && ['FROM', 'JOIN', 'APPLY', 'USING', ','].includes(words[i - 1]?.up)) {
      const end = close(i);
      const name = words[end + 1]?.up === 'AS' ? words[end + 2] : words[end + 1];
      if (name?.isName && !WORDS.has(name.up)) made.set(name.text.toLowerCase(), selected(i + 1));
    } else if (w.up === 'INTO' && a?.isName) {
      // SELECT a, b INTO #c
      for (let j = i - 1, depth = 0; j >= 0; j--) {
        if (words[j].text === ')') depth++;
        if (words[j].text === '(') depth--;
        if (depth) continue;
        if (words[j].up === 'INSERT' || words[j].up === 'MERGE' || words[j].text === ';') break;
        if (words[j].up !== 'SELECT') continue;
        made.set(a.text.toLowerCase(), selected(j));
        break;
      }
    }
  });
  return made;
}
