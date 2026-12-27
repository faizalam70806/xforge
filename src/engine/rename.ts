// Finds every place where a name of the project is used, and gives it a new name in all of them.

import { ancestors, systemMember, type ClassSymbol } from './classes.ts';
import { compile, type Compilation } from './engine.ts';
import { Scene, type Place } from './insight.ts';
import type { SourceFile } from './source.ts';
import { isSystemFile } from './system/files.ts';
import { namesOfTable, readForm } from './forms.ts';
import { readDesign, splitTableFile } from './tables.ts';
import { RESERVED } from './words.ts';

/** The part of a file that holds code. */
const codeOf = (file: SourceFile): string => (file.kind === 'enum' || file.kind === 'label' || file.kind === 'sql' || file.kind === 'text' ? '' : file.kind === 'table' || file.kind === 'form' ? splitTableFile(file.text).code : file.text);

const same = (a: Place, b: Place): boolean => a.file === b.file && a.start === b.start;

/** A method and the ones that override it, or that wrap it with next, only work with one name. */
function family({ symbols }: Compilation, place: Place): { places: Place[]; classes: ClassSymbol[] } {
  const all = [...new Set([...symbols.classes.values()].flatMap((c) => [c, ...c.extensions]))];
  const owner = all.find((c) => c.file === place.file && [...c.methods.values()].some((m) => m.nameStart === place.start));
  if (!owner) return { places: [place], classes: [] };
  const word = [...owner.methods].find(([, m]) => m.nameStart === place.start)![0];
  const having = all.filter((c) => c.methods.has(word));
  const above = (c: ClassSymbol): ClassSymbol[] => [...ancestors(c.target ?? c), ...(c.target ? [c.target] : [])];
  const found = new Set([owner]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const c of having) if ([...found].some((f) => above(c).includes(f) || above(f).includes(c) || (c.target !== undefined && c.target === f.target))) found.add(c);
  }
  return { places: [...found].map((c) => ({ file: c.file, start: c.methods.get(word)!.nameStart, end: c.methods.get(word)!.nameEnd })), classes: [...found] };
}

/** Every use of the names that were written at one of these places. */
function usesOf(compilation: Compilation, files: SourceFile[], targets: Place[], word: string): Place[] {
  const uses: Place[] = [];
  for (const file of files) {
    const code = codeOf(file);
    if (!code.toLowerCase().includes(word)) continue;
    const scene = new Scene(compilation, file.id, code);
    scene.tokens.forEach((t, i) => {
      if (t.kind !== 'id' || t.word !== word || uses.at(-1)?.start === t.start) return;
      const place = scene.name(i)?.place ?? { file: file.id, start: t.start, end: t.end };
      if (targets.some((target) => same(target, place))) uses.push({ file: file.id, start: t.start, end: t.end });
    });
  }
  return uses;
}

/** The same name everywhere in one file, for the marks in the editor. */
export function occurrences(compilation: Compilation, files: SourceFile[], file: string, offset: number): Place[] {
  const own = files.find((f) => f.id === file);
  if (!own) return [];
  const scene = new Scene(compilation, file, codeOf(own));
  const at = scene.tokens.findIndex((t) => t.kind === 'id' && t.start <= offset && offset <= t.end);
  const place = at < 0 ? undefined : scene.name(at)?.place;
  return place ? usesOf(compilation, [own], family(compilation, place).places, scene.tokens[at].word) : [];
}

export type Renamed = { ok: true; old: string; uses: Place[]; isClass: boolean } | { ok: false; reason: string };

/** What has to change so that the name at this position gets another one. */
export function rename(files: SourceFile[], file: string, offset: number, to: string): Renamed {
  const no = (reason: string): Renamed => ({ ok: false, reason });
  if (!/^[A-Za-z_]\w*$/.test(to) || RESERVED.has(to.toLowerCase())) return no(`${to || 'An empty text'} cannot be a name. Use letters, digits and _, and no word of the language.`);
  const compilation = compile(files);
  const own = files.find((f) => f.id === file);
  const scene = new Scene(compilation, file, own ? codeOf(own) : '');
  const at = scene.tokens.findIndex((t) => t.kind === 'id' && t.start <= offset && offset <= t.end);
  const known = at < 0 ? undefined : scene.name(at);
  const { place } = known ?? {};
  if (!known || !place) return no('Only names that your code declares can change.');
  const home = files.find((f) => f.id === place.file);
  if (isSystemFile(place.file) || !home) return no('This name belongs to the system.');
  const { word, text: old } = scene.tokens[at];
  if (home.kind === 'form' && known.isType) return no(`Rename ${old} in the file list.`);
  if (home.kind === 'enum' || ((home.kind === 'table' || home.kind === 'form') && place.start >= codeOf(home).length) || (home.kind === 'table' && known.isType)) return no(`Rename ${old} in the file list or in the grid of its file.`);
  const { places, classes } = family(compilation, place);
  if (classes.length && (word === 'main' || word === 'new')) return no(`The system calls ${old} by its name.`);
  if (classes.some((c) => isSystemFile(c.file) || !files.some((f) => f.id === c.file) || systemMember(c.table ? 'Common' : c.system, word) !== undefined)) return no(`${old} replaces a method of the system, so it has to keep its name.`);
  const uses = usesOf(compilation, files, places, word);
  // The compiler decides if the new name is free, and if every use was found.
  const after = compile(applied(files, uses, to)).diagnostics;
  if (after.length > compilation.diagnostics.length) return no(`That would break the code: ${after.find((d) => !compilation.diagnostics.some((b) => b.message === d.message))?.message ?? after[0].message}`);
  return { ok: true, old, uses, isClass: known.isType === true };
}

/** The uses of a class, table or enum in the other files, after somebody has renamed its file. */
export function usesOfType(files: SourceFile[], file: string): Place[] {
  const compilation = compile(files);
  const { symbols } = compilation;
  const known = [...symbols.classes.values()].find((c) => c.file === file && !c.decl.pasted && c.name.toLowerCase() === files.find((f) => f.id === file)?.name.toLowerCase());
  const known2 = [...symbols.enums.values()].find((e) => e.file === file);
  const place = known ? { file, start: known.decl.nameStart, end: known.decl.nameEnd } : known2 ? { file, start: 0, end: 1 } : undefined;
  const name = known?.name ?? known2?.name;
  // The design of a table names the table that it extends, and types that are enums.
  const inDesigns = files.flatMap((f): Place[] => {
    if ((f.kind !== 'table' && f.kind !== 'form') || f.id === file || !name) return [];
    const { design, at } = splitTableFile(f.text);
    if (f.kind === 'form') return inForm(f, name);
    const isOurs = (m: RegExpExecArray): boolean => m[1].toLowerCase() === name.toLowerCase();
    const found = [...design.matchAll(/"(?:extends|type|table)":"(\w+)"/g)].filter(isOurs).map((m) => m.index + m[0].length - 1 - name.length);
    // A view also writes its fields as Table.Field, unless the table has another name there.
    if (readDesign(design)?.view?.sources.some((s) => !s.name && s.table.toLowerCase() === name.toLowerCase())) {
      for (const text of design.matchAll(/"(?:from|on|field)":"((?:[^"\\]|\\.)*)"/g)) {
        for (const m of text[1].matchAll(/\b(\w+)\s*\./g)) if (isOurs(m)) found.push(text.index + text[0].length - 1 - text[1].length + m.index);
      }
    }
    return found.map((start) => ({ file: f.id, start: at + start, end: at + start + name.length }));
  });
  if (!place || !name) return [];
  return inDesigns.concat(usesOf(compilation, files.filter((f) => f.id !== file), [place], name.toLowerCase()).filter((u) => !inDesigns.some((d) => same(d, u))));
}

/** A form uses the name of its table for the record, for the class of the data source, and in front of _ds. */
function inForm(file: SourceFile, name: string): Place[] {
  const { code, design, at } = splitTableFile(file.text);
  if (readForm(design)?.table.toLowerCase() !== name.toLowerCase()) return [];
  const inDesign = /"table":"/.exec(design)!;
  return [...namesOfTable(code, name), at + inDesign.index + inDesign[0].length].map((start) => ({ file: file.id, start, end: start + name.length }));
}

export function applied(files: SourceFile[], uses: Place[], to: string): SourceFile[] {
  return files.map((f) => {
    const own = uses.filter((u) => u.file === f.id).sort((a, b) => b.start - a.start);
    return own.length ? { ...f, text: own.reduce((text, u) => text.slice(0, u.start) + to + text.slice(u.end), f.text) } : f;
  });
}
