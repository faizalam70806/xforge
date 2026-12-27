// Runs the code examples of Microsoft's X++ reference as somebody would paste them, and counts why the others do not run.
// The pages come from learn.microsoft.com and stay beside the packages, in node_modules/.cache. Nothing of them is in this repo.
//
//   npm run learn               the numbers and the reasons
//   npm run learn -- open       also where each example is that does not run
//   npm run learn -- math:40    one example with what it says
//   npm run learn -- fresh      gets the pages again

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { practiceData } from '../src/engine/practice/rows.ts';
import { run } from './helpers.ts';

const SITE = 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/';
const FOLDER = join(new URL('../node_modules/.cache/', import.meta.url).pathname, 'learn');
/** The reference had 48 pages in December 2026. Far fewer mean that the site has changed. */
const FEWEST_PAGES = 40;

// ---- the pages

async function get(address: string): Promise<string> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await fetch(address, { signal: AbortSignal.timeout(30_000) });
      if (!answer.ok) throw new Error(`${answer.status} ${answer.statusText}`);
      return await answer.text();
    } catch (e) {
      if (tries === 4) throw new Error(`${address} did not come: ${(e as Error).message}`);
      await new Promise((done) => setTimeout(done, 1000 * tries));
    }
  }
}

interface Entry {
  href?: string;
  children?: Entry[];
  items?: Entry[];
}

/** The names of the pages of the reference, in the order of the contents. */
function pagesIn(contents: string): string[] {
  const found = new Set<string>();
  const visit = ({ href, children, items }: Entry): void => {
    const [, page] = /^dev-ref\/([^?#]+)/.exec(href ?? '') ?? [];
    if (page) found.add(page);
    (children ?? items ?? []).forEach(visit);
  };
  visit(JSON.parse(contents) as Entry);
  return [...found];
}

const fileOf = (page: string): string => `${page.replaceAll('/', '_')}.md`;

async function fetchPages(): Promise<void> {
  const fresh = `${FOLDER}.new`;
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  const contents = await get(`${SITE}toc.json`);
  const pages = pagesIn(contents);
  if (pages.length < FEWEST_PAGES) throw new Error(`The contents name only ${pages.length} pages of the reference. Look at ${SITE}toc.json`);
  const left = [...pages];
  const worker = async (): Promise<void> => {
    for (let page = left.shift(); page; page = left.shift()) writeFileSync(join(fresh, fileOf(page)), await get(`${SITE}dev-ref/${page}?accept=text/markdown`));
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  writeFileSync(join(fresh, 'toc.json'), contents);
  writeFileSync(join(fresh, 'date.txt'), new Date().toISOString().slice(0, 10));
  rmSync(FOLDER, { recursive: true, force: true });
  renameSync(fresh, FOLDER);
}

// ---- the examples

interface Example {
  page: string;
  /** Of the first line of the code in the page. */
  line: number;
  code: string;
  /** The lines that the Infolog shows, when the page names them in a comment of the code or in a block below it. */
  output?: string[];
}

/** A block is an example when it has a statement or a method, and not only the form of a call. */
const hasCode = (text: string): boolean => /[;{]/.test(text.replace(/\/\/.*$/gm, ''));

const OUTPUT = /\b(output|infolog)\b/i;
const linesOf = (text: string): string[] => text.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);

/** What the comments of an example say about its messages. */
function outputInCode(code: string): string[] | undefined {
  // /**** Infolog display. ... ****/ The line with the title is no message.
  const comment = [...code.matchAll(/\/\*([\s\S]*?)\*\//g)].findLast(([, text]) => OUTPUT.test(text.trimStart().split('\n')[0]))?.[1];
  const found = comment
    ? linesOf(comment.replace(/^.*\n/, '')).map((l) => l.replace(/\s*\*{2,}$/, ''))
    // "// Example output:" with a line for each message
    : linesOf(/\/\/ *(?:example )?output:\s*\n((?:\s*\/\/.*\n?)+)/i.exec(code)?.[1].replaceAll('//', '') ?? '');
  if (found.length) return found.filter((l) => !/^[*=-]*$/.test(l));
  // // The output is "one" and "two".
  const quoted = [...code.matchAll(/\/\/ *(?:the )?output is ((?:"[^"]*"(?:, | and )?)+)/gi)].flatMap((m) => [...m[1].matchAll(/"([^"]*)"/g)].map((t) => t[1]));
  // info(...); // returns 5 as a string.
  const returned = [...code.matchAll(/^\s*info\(.*\); *\/\/ *returns (?:the value )?'?([^'\s]+?)'?(?:\.$| )/gim)].map((m) => m[1]);
  return quoted.length ? quoted : returned.length ? returned : undefined;
}

function examplesOf(page: string): Example[] {
  const lines = readFileSync(join(FOLDER, fileOf(page)), 'utf8').split(/\r?\n/);
  const found: Example[] = [];
  let open: { line: number; isCode: boolean } | undefined;
  /** What stands between two blocks. */
  let between: string[] = [];
  lines.forEach((text, i) => {
    const [, language] = /^\s*```(.*)$/.exec(text) ?? [];
    if (language === undefined) return void between.push(text);
    if (open?.isCode) {
      const code = lines.slice(open.line, i).join('\n');
      const last = found.at(-1);
      // A block with nothing but messages belongs to the example above it.
      const isNamed = between.some((l) => OUTPUT.test(l)) && !between.some((l) => /^(\||#+ (?!.*\boutput\b))/i.test(l));
      const isOutput = last && !last.output && isNamed && !/;\s*(\/\/.*)?$/m.test(code);
      if (isOutput) last.output = linesOf(code);
      if (hasCode(code)) found.push({ page, line: open.line + 1, code, output: outputInCode(code) });
    }
    if (open) between = [];
    // Two blocks have only an X behind the signs.
    open = open ? undefined : { line: i + 1, isCode: /^x\s*(pp|\+\+)?$/i.test(language.trim()) };
  });
  return found;
}

type Kind = 'runs' | 'missing' | 'part' | 'nothing' | 'unsupported' | 'fails' | 'wrong';

const TITLES: Record<Kind, string> = {
  runs: 'run',
  missing: 'need a table, field, class or name of F&O that is neither on the page nor in the playground',
  part: 'are a part of something: the variables or the class around it are not there',
  nothing: 'have a class or a method that somebody has to call',
  unsupported: 'use something that is not supported yet',
  fails: 'end with an error',
  wrong: 'have a mistake',
};

/** The first kind whose words are in the reason. */
const KINDS: [Kind, RegExp][] = [
  ['part', /^There is no variable|This method comes from a class|Code without a method cannot return|^case belongs|is already a (variable|method)|^new is a word|has no closing|a value belongs here|the name of a variable belongs/],
  ['missing', /does not exist|does not keep|has no (field|index)|which the playground does not have|has no (label|query) files?|Invalid object name|needs the name of a class/],
  ['unsupported', /^Not supported yet/],
];

interface Result extends Example {
  kind: Kind;
  reason: string;
  log: string[];
}

function resultOf(example: Example): Result {
  let kind: Kind = 'runs';
  let reason = '';
  let log: string[] = [];
  try {
    const { errors, failure, log: said } = run(example.code, {}, {}, [], { data: practiceData() });
    log = said;
    if (errors.length || failure) {
      const isMistake = /^\d+:\d+ /.test(errors[0] ?? '');
      reason = errors[0]?.replace(/^\d+:\d+ /, '') ?? failure!.message;
      kind = errors.length && !isMistake ? 'nothing' : (KINDS.find(([, words]) => words.test(reason))?.[0] ?? (failure ? 'fails' : 'wrong'));
    }
  } catch (e) {
    kind = 'fails';
    reason = (e as Error).message;
  }
  return { ...example, kind, reason, log };
}

/** Why the messages can differ although both are right. */
const DIFFERENT: Record<string, string> = {
  'data-primitive:205': 'the example makes a new guid each time',
  'loops:101': 'the page shows the message once, and the loop writes it 100 times',
  'data/xpp-select-statement:168': 'the page has other rows than the practice data',
  'data/xpp-select-statement:129': 'the page has other rows than the practice data',
  'conversion-run-time-functions:376': 'the day of today',
  'date-run-time-functions:474': 'the day of today',
  'conversion-run-time-functions:923': 'the page shows the title of an old Infolog and leaves out what the second method says',
};

// ---- the report

const wanted = process.argv.slice(2);
if (wanted.includes('fresh') || !existsSync(FOLDER)) await fetchPages();
const pages = pagesIn(readFileSync(join(FOLDER, 'toc.json'), 'utf8'));
const place = (e: Example): string => `${e.page.replace(/^(data\/)?xpp-/, '$1')}:${e.line}`;
const results = pages.flatMap(examplesOf).map(resultOf);

const one = wanted.find((w) => w.includes(':'));
if (one) {
  for (const r of results.filter((x) => place(x).includes(one))) console.log(`${place(r)}\n\n${r.code}\n\n${[...r.log.map((l) => `  ${l}`), r.reason || 'It runs.'].join('\n')}\n`);
} else {
  console.log(`${results.length} examples with code on ${pages.length} pages of the X++ reference, from ${readFileSync(join(FOLDER, 'date.txt'), 'utf8')}\n`);
  for (const [kind, title] of Object.entries(TITLES)) {
    const all = results.filter((r) => r.kind === kind);
    console.log(`${String(all.length).padStart(4)} ${title}`);
    if (kind === 'runs') continue;
    const reasons = [...Map.groupBy(all, (r) => r.reason)].sort((a, b) => b[1].length - a[1].length);
    for (const [reason, list] of wanted.includes('open') ? reasons : reasons.slice(0, 5)) {
      console.log(`     ${String(list.length).padStart(3)} ${reason}`);
      if (wanted.includes('open')) console.log(`         ${list.map(place).join(', ')}`);
    }
  }
  // "Runs" is not "right". Where the page names the messages, they must be the same.
  const named = results.filter((r) => r.output && r.kind === 'runs');
  const other = named.filter((r) => r.log.flatMap(linesOf).join('\n') !== r.output!.join('\n'));
  console.log(`\nThe page names the messages of ${named.length} examples that run. ${named.length - other.length} say the same here${other.length ? ', these do not:' : '.'}`);
  for (const r of other) {
    const known = DIFFERENT[place(r)];
    console.log(`     ${place(r)}${known ? `, ${known}` : ''}`);
    if (!known) console.log(`         page: ${r.output!.join(' | ').slice(0, 600)}\n         here: ${r.log.flatMap(linesOf).join(' | ').slice(0, 600)}`);
  }
}
