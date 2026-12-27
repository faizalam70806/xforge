// Methods that somebody has pasted without the class around them, such as the examples of Microsoft's reference.
// The parser puts them into a class that nobody sees. Here it gets its name, Run finds out what it starts,
// and the page gets a line about it with the changes that make real F&O code of it.

import type { ClassDecl, FileAst, MethodDecl } from './ast.ts';
import { SYSTEM_CLASSES } from './builtins.ts';
import type { FileUnit, ProjectSymbols } from './checker.ts';
import { SYSTEM_ENUMS } from './enums.ts';
import { indented } from './indent.ts';
import type { Fix } from './source.ts';
import { WRITTEN_CLASSES } from './system/files.ts';
import type { Type } from './types.ts';

/** What the page says below the messages of a run. The changes fit the text that has run. */
export interface Note {
  text: string;
  fixes: Fix[];
}

export const pastedIn = (ast: FileAst): ClassDecl | undefined => ast.classes.find((c) => c.pasted);

/** The class has the name of its file, unless something else has it. */
export function namePasted(units: FileUnit[]): void {
  const taken = new Set([...SYSTEM_ENUMS.map((e) => e.name.toLowerCase()), ...SYSTEM_CLASSES.keys(), ...WRITTEN_CLASSES.keys()]);
  for (const u of units) {
    if (u.table || u.form || u.enum) taken.add(u.name.toLowerCase());
    for (const c of u.ast.classes) if (!c.pasted) taken.add(c.name.toLowerCase());
  }
  for (const { ast, name } of units) {
    const decl = pastedIn(ast);
    if (!decl) continue;
    const base = name.replace(/\W+/g, '').replace(/^(?=\d|$)/, 'Program');
    const isFree = (word: string): boolean => !taken.has(word.toLowerCase()) && !decl.methods.some((m) => m.name.toLowerCase() === word.toLowerCase());
    let wanted = isFree(base) ? base : `${base}Class`;
    for (let i = 2; !isFree(wanted); i++) wanted = `${base}Class${i}`;
    decl.name = wanted;
    taken.add(wanted.toLowerCase());
  }
}

const isArgs = (type: Type): boolean => type.k === 'class' && type.name === 'Args';

/** The parameters that need a value from the caller. Run has an Args for everybody. */
const needs = (m: MethodDecl): string[] => m.params.filter((p, i) => !p.init && !isArgs(m.info!.params[i])).map((p) => p.name);

const isMain = (m: MethodDecl): boolean => m.name.toLowerCase() === 'main' && m.info!.self === 0 && m.params.length === 1 && isArgs(m.info!.params[0]);

/** Can somebody call it, and not only the system? A method with SubscribesTo or PreHandlerFor waits for its event. */
const isCallable = (m: MethodDecl): boolean =>
  !m.isDelegate && !m.modifiers.includes('abstract') && !/^(new|typenew|finalize)$/i.test(m.name) && !m.attributes.some((a) => /^(SubscribesTo|\w*HandlerFor|\w*EventHandler)$/i.test(a.name));

export interface PastedStart {
  /** What Run starts, one after the other. */
  started: MethodDecl[];
  /** Run cannot start these, because they need values. */
  waiting: MethodDecl[];
}

/** main, or else each method that needs no values and that no other one calls. */
export function startOf(decl: ClassDecl): PastedStart {
  const main = decl.methods.find(isMain);
  if (main) return { started: [main], waiting: [] };
  const maker = decl.methods.find((m) => m.name.toLowerCase() === 'new');
  const hasObject = !maker || !needs(maker).length;
  const callable = decl.methods.filter((m) => isCallable(m) && (hasObject || m.info!.self === 0));
  const isCalled = (m: MethodDecl): boolean => decl.pasted!.called.has(m.name.toLowerCase());
  const free = callable.filter((m) => !needs(m).length);
  const own = free.filter((m) => !isCalled(m));
  return { started: own.length ? own : free.slice(0, 1), waiting: callable.filter((m) => needs(m).length && !isCalled(m)) };
}

const listed = (names: string[], most = 3): string => {
  const shown = names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};

const needing = (m: MethodDecl): string => {
  const names = needs(m);
  return `${m.name} needs ${names.length === 1 ? 'a value' : 'values'} for ${listed(names)}`;
};

/** The line below the messages of a run, or nothing when the file is as in F&O or has only statements. */
export function noteFor(unit: FileUnit, symbols: ProjectSymbols, started: MethodDecl[]): Note | undefined {
  const { classes, loose } = unit.ast;
  const decl = pastedIn(unit.ast);
  if (!decl) return loose && classes.length ? { text: 'Run started the code outside of the class. In F&O it belongs in a method.', fixes: intoClass(unit, undefined, []) } : undefined;
  const parts: string[] = [];
  const fixes: Fix[] = [];
  if (loose) {
    const { called, calls } = decl.pasted!;
    const uncalled = decl.methods.filter((m) => isCallable(m) && !called.has(m.name.toLowerCase()) && !calls.some((c) => c.method === m));
    if (uncalled.length) {
      parts.push(`Nothing calls ${listed(uncalled.map((m) => m.name))}.`);
      fixes.push(callOf(unit, symbols, [uncalled[0]]));
    }
  } else if (started.length) {
    parts.push(`Run started ${listed(started.map((m) => m.name))}${started.length > 1 ? ', one after the other' : ''}.`);
    const [open] = startOf(decl).waiting;
    if (open) {
      parts.push(`${needing(open)}, so it did not start.`);
      fixes.push(callOf(unit, symbols, [...started, open]));
    }
  }
  const what = !decl.methods.length ? 'these variables belong' : decl.methods.length > 1 ? 'these methods belong' : 'this method belongs';
  parts.push(`In F&O ${what} in a class.`);
  return { text: parts.join(' '), fixes: [...fixes, ...intoClass(unit, decl, started)] };
}

/** Why Run has nothing to start in a file with methods or variables, and what helps. */
export function nothingFor(unit: FileUnit, symbols: ProjectSymbols, decl: ClassDecl): { reason: string; fixes: Fix[] } {
  const [open] = startOf(decl).waiting;
  if (open) return { reason: `${needing(open)}. Write a call with ${needs(open).length === 1 ? 'it' : 'them'} below the method.`, fixes: [callOf(unit, symbols, [open]), ...intoClass(unit, decl, [])] };
  const reason = decl.methods.length ? 'None of these methods can start on its own. Write statements below them that use them.' : 'There is nothing to start. Write a statement such as info("Hello"); and run it again.';
  return { reason, fixes: [] };
}

// ---- the call

/** A value to begin with. A record needs a variable. */
function sample(type: Type, name: string, symbols: ProjectSymbols): { value: string; before?: string } {
  switch (type.k) {
    case 'int':
    case 'int64':
    case 'anytype':
      return { value: '1' };
    case 'real':
      return { value: '1.0' };
    case 'str':
      return { value: '"text"' };
    case 'boolean':
      return { value: 'true' };
    case 'date':
      return { value: 'today()' };
    case 'utcdatetime':
      return { value: 'DateTimeUtil::utcNow()' };
    case 'guid':
      return { value: 'newGuid()' };
    case 'container':
      return { value: '["text", 1]' };
    case 'enum': {
      const first = symbols.enums.get(type.name.toLowerCase())?.elements[0];
      return { value: first ? `${type.name}::${first.name}` : '0' };
    }
    case 'record':
      return { value: name, before: `${type.name} ${name};\nselect firstonly ${name};\n` };
    case 'class':
      return { value: isArgs(type) ? 'new Args()' : 'null' };
    default:
      return { value: 'null' };
  }
}

/** Can strFmt show it? */
const isShown = (type: Type): boolean => ['int', 'int64', 'real', 'str', 'boolean', 'date', 'utcdatetime', 'guid', 'enum', 'anytype'].includes(type.k);

/** Writes the calls below the code. The last one is what it is about. */
function callOf(unit: FileUnit, symbols: ProjectSymbols, methods: MethodDecl[]): Fix {
  const { text } = unit.bag.file;
  const lines = methods.map((m) => {
    const values = m.params.flatMap((p, i) => (p.init ? [] : [sample(m.info!.params[i], p.name, symbols)]));
    const call = `${m.name}(${values.map((v) => v.value).join(', ')})`;
    return `${values.map((v) => v.before ?? '').join('')}${isShown(m.info!.returns) ? `info(strFmt("%1", ${call}));` : `${call};`}\n`;
  });
  const end = text.trimEnd().length;
  return { title: `Write a call of ${methods.at(-1)!.name}`, edits: [{ start: end, end: text.length, text: `\n\n${lines.join('')}` }] };
}

// ---- the class

interface Part {
  kind: 'using' | 'class' | 'member' | 'statement';
  start: number;
  end: number;
}

function partsOf({ classes, loose, usings }: FileAst): Part[] {
  const at = (kind: Part['kind']) => ({ start, end }: { start: number; end: number }): Part => ({ kind, start, end });
  const members = classes.flatMap((c) => (c.pasted ? [...c.methods, ...c.fields] : []));
  const all = [
    ...usings.map(at('using')), ...classes.filter((c) => !c.pasted).map(at('class')), ...members.map(at('member')),
    ...(loose?.body ?? []).filter((s) => s.k !== 'empty').map(at('statement')),
  ].sort((a, b) => a.start - b.start);
  // int a, b; are two variables of one declaration.
  return all.filter((p, i) => p.start !== all[i - 1]?.start);
}

/** The code with its methods inside of a class with main, which does what Run did. Nothing when that needs a person. */
function intoClass(unit: FileUnit, decl: ClassDecl | undefined, started: MethodDecl[]): Fix[] {
  const { text } = unit.bag.file;
  const { loose } = unit.ast;
  const own = decl?.methods.find((m) => m.name.toLowerCase() === 'main');
  // A second main for the statements cannot be beside the first one.
  if (own && (loose || !isMain(own))) return [];
  const parts = partsOf(unit.ast);
  // Each part takes along what stands above it, and the rest of its last line.
  const pieces: Record<Part['kind'], string[]> = { using: [], class: [], member: [], statement: [] };
  let from = 0;
  let isAbove = false;
  let isFirst = true;
  parts.forEach(({ kind, end }, i) => {
    const tail = /^[ \t]*;?[ \t]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/[ \t]*(?=\n|$))?/.exec(text.slice(end))![0].length;
    const to = i === parts.length - 1 ? text.length : Math.min(end + tail, parts[i + 1].start);
    let piece = text.slice(from, to);
    for (const { at, text: word } of [...(decl?.pasted!.calls ?? [])].sort((a, b) => b.at - a.at)) if (at >= from && at < to) piece = piece.slice(0, at - from) + word + piece.slice(at - from);
    pieces[kind].push(piece);
    if (isFirst && kind !== 'using') {
      isAbove = kind === 'class';
      isFirst = false;
    }
    from = to;
  });
  const clean = (piece: string, by: number): string => indented(piece.replace(/^(?:[ \t]*\n)+/, '').trimEnd(), by);
  const name = decl?.name ?? freeName(unit);
  const calls = started.map((m) => `        ${m.info!.self ? `new ${name}().` : `${name}::`}${m.name}(${m.params.some((p) => !p.init) ? '_args' : ''});`);
  const body = loose ? pieces.statement.map((p) => clean(p, 8)).join('\n') : calls.join('\n');
  const main = !own && body ? [`    public static void main(Args _args)\n    {\n${body}\n    }`] : [];
  const cls = `internal final class ${name}\n{\n${[...main, ...pieces.member.map((p) => clean(p, 4))].join('\n\n')}\n}`;
  const others = pieces.class.map((p) => p.trim());
  const code = [...(isAbove ? [...others, cls] : [cls, ...others])].join('\n\n');
  const head = pieces.using.join('').trim();
  return [{ title: 'Put it into a class', edits: [{ start: 0, end: text.length, text: `${head ? `${head}\n\n` : ''}${code}\n` }] }];
}

/** For statements beside a class: the name of the file, unless the class has it. */
function freeName({ name, ast }: FileUnit): string {
  const base = name.replace(/\W+/g, '').replace(/^(?=\d|$)/, 'Program');
  return ast.classes.some((c) => c.name.toLowerCase() === base.toLowerCase()) ? `${base}Job` : base;
}
