// What a name in the code stands for: its type, its explanation and the place where it was written.
// The hover help, the help with parameters, the suggestions behind a point and "go to definition" use it.

import { outerField } from './forms.ts';
import { findLabel, LABEL_ID } from './labels.ts';
import type { MethodDecl, Stmt, Using } from './ast.ts';
import { BUILTINS, builtinIndex, builtinSignature, memberIndex, SYSTEM_CLASSES, SYSTEM_OBJECTS, type Builtin } from './builtins.ts';
import { recordType, type FileUnit, type ProjectSymbols } from './checker.ts';
import { netConstructor, netMember, netNameAt, netNamespace, netNameTo, netType, type NetName } from './clr/help.ts';
import { ancestors, findField, findMethod, systemMember, type ClassSymbol, type FieldSymbol, type Found } from './classes.ts';
import type { Compilation } from './engine.ts';
import { findElement } from './enums.ts';
import { tokenize, type Token } from './lexer.ts';
import { DiagnosticBag } from './source.ts';
import { isSystemFile } from './system/files.ts';
import { ANYTYPE, BOOLEAN, CONTAINER, EXTENDED, INT, INT64, REAL, STR, typeName, type Type } from './types.ts';
import { PRIMITIVE_TYPES, RESERVED } from './words.ts';
import { WORD_HELP } from './word-help.ts';

export interface Place {
  file: string;
  start: number;
  end: number;
}

/** The explanation of the word at a position. */
export interface Hint {
  start: number;
  end: number;
  /** A line of code: a signature, or the type and the name. */
  title: string;
  help?: string;
  example?: string;
  /** Where the project declares it. */
  place?: Place;
}

/** The parameters of the call that somebody is writing. */
export interface CallHint {
  title: string;
  help?: string;
  /** The part of the title for each parameter, from and to. */
  params: { from: number; to: number; help?: string }[];
  active: number;
}

/** What a name stands for. */
export interface Known {
  title: string;
  help?: string;
  example?: string;
  /** The type of its value, or of what a call gives back. */
  type?: Type;
  /** The parameters as the title shows them. */
  params?: { text: string; help?: string }[];
  /** Methods of .NET with the same name and other parameters. */
  others?: Known[];
  place?: Place;
  isType?: boolean;
}

const PRIMITIVES: Record<string, Type> = { int: INT, int64: INT64, real: REAL, str: STR, boolean: BOOLEAN, container: CONTAINER, anytype: ANYTYPE };

export function methodSignature(method: MethodDecl): string {
  return `${method.returns.name} ${method.name}(${paramsOf(method).join(', ')})`;
}

const paramsOf = (method: MethodDecl): string[] => method.params.map((p) => `${p.type.name} ${p.name}${p.init ? ' = ...' : ''}`);

/** The comment above a declaration: /// with the tags of Microsoft, or plain // lines. */
export function commentAbove(text: string, start: number): { help?: string; params: Map<string, string> } {
  const lines = text.slice(0, start).split('\n').slice(0, -1);
  const found: string[] = [];
  while (lines.length) {
    const line = lines.pop()!.trim();
    // An attribute can stand between the comment and the name.
    if (!found.length && /^\[.*\]$/.test(line)) continue;
    const comment = /^\/\/+ ?(.*)$/.exec(line) ?? /^\/\*\* ?(.*?) ?\*\/$/.exec(line);
    if (!comment) break;
    found.unshift(comment[1]);
  }
  const all = found.join('\n');
  const clean = (part: string): string => part.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const params = new Map([...all.matchAll(/<param\s+name\s*=\s*["'](\w+)["']\s*>([\s\S]*?)<\/param>/gi)].map((m) => [m[1].toLowerCase(), clean(m[2])]));
  const summary = /<summary>([\s\S]*?)<\/summary>/i.exec(all)?.[1] ?? all.replace(/<(param|returns|remarks)\b[\s\S]*?<\/\1>/gi, '');
  const returns = /<returns>([\s\S]*?)<\/returns>/i.exec(all)?.[1];
  const help = [clean(summary), returns && `Gives back: ${clean(returns)}`].filter(Boolean).join('\n\n');
  return { help: help || undefined, params };
}

export class Scene {
  readonly symbols: ProjectSymbols;
  readonly tokens: Token[];
  private readonly unit: FileUnit | undefined;
  private readonly file: string;

  constructor({ symbols }: Compilation, file: string, text: string) {
    this.symbols = symbols;
    this.file = file;
    this.unit = symbols.units.find((u) => u.id === file);
    this.tokens = tokenize(text, new DiagnosticBag({ id: file, name: '', text })).tokens;
  }

  /** The position of the last word that ends at or before the offset, or that the offset is in. */
  before(offset: number): number {
    return this.tokens.findLastIndex((t) => t.start < offset && t.kind !== 'eof');
  }

  /** The class around a position. */
  classAt(offset: number): ClassSymbol | undefined {
    // A form has classes inside of its class. The innermost one counts.
    const isIn = (c: ClassSymbol, { start, end }: { start: number; end: number }): boolean => c.file === this.file && start <= offset && offset <= end;
    // Between methods without a class can be statements and other classes.
    const around = [...this.symbols.classes.values()].filter((c) => (c.decl.pasted ? c.decl.methods.some((m) => isIn(c, m)) : isIn(c, c.decl)));
    return around.sort((a, b) => a.decl.end - a.decl.start - (b.decl.end - b.decl.start))[0];
  }

  private methodAt(offset: number): MethodDecl | undefined {
    const cls = this.classAt(offset);
    return cls ? [...cls.methods.values()].find((m) => m.start <= offset && offset <= m.end) : this.unit?.ast.loose;
  }

  // ---- explaining

  hint(offset: number): Hint | undefined {
    const id = this.tokens.find((t) => t.kind === 'str' && t.start <= offset && offset <= t.end && LABEL_ID.test(t.text));
    const label = id && findLabel(this.symbols.labels, id.text);
    if (id && label) {
      const { file, row } = label;
      return { start: id.start, end: id.end, title: id.text, help: row ? `The label "${row.text}"${row.comment && `. ${row.comment}`}` : `The label file ${file.name} has no label with this id. The program gets the id itself.`, place: row && { file: file.file, start: row.start, end: row.end } };
    }
    const at = this.tokens.findIndex((t) => t.kind === 'id' && t.start <= offset && offset <= t.end);
    const known = at < 0 ? undefined : this.name(at);
    if (!known) return undefined;
    const { start, end } = this.tokens[at];
    const { title, help, example, place } = known;
    return { start, end, title, help, example, place: place && !isSystemFile(place.file) ? place : undefined };
  }

  call(offset: number): CallHint | undefined {
    let commas = 0;
    let depth = 0;
    for (let i = this.before(offset); i > 0; i--) {
      const { word } = this.tokens[i];
      if (word === ')' || word === ']' || word === '}') {
        // The closing bracket right behind the cursor does not count.
        if (this.tokens[i].end <= offset) depth++;
      } else if (depth && (word === '(' || word === '[' || word === '{')) depth--;
      else if (depth) continue;
      else if (word === ',') commas++;
      else if (word === ';' || word === '{') return undefined;
      else if (word === '[') commas = 0;
      else if (word === '(') {
        const known = this.tokens[i - 1].kind === 'id' ? this.name(i - 1) : this.netName(i - 1);
        if (known?.params) return hintOf([known, ...(known.others ?? [])].find((k) => k.params!.length > commas) ?? known, commas);
        commas = 0;
      }
    }
    return undefined;
  }

  // ---- names

  /** What the name at this position stands for. */
  name(at: number): Known | undefined {
    const token = this.tokens[at];
    const [before, after] = [this.tokens[at - 1]?.word, this.tokens[at + 1]];
    if (token.kind !== 'id') return undefined;
    if (before === '::') {
      const net = this.netNameEnding(at - 2);
      return net?.type && !this.isOwn(this.tokens[at - 2]) ? netMember(net.type, token.text, true) : this.staticMember(this.tokens[at - 2].word, token.word, after?.word === '(');
    }
    if (before === '.' || after?.word === '.' || after?.word === '<') {
      const net = this.netName(at);
      if (net) return net;
    }
    if (before === '.') {
      const owner = this.valueAt(at - 2);
      return owner && this.member(owner, token.word, after?.word === '(', this.classAt(token.start));
    }
    if (before === 'new') return this.constructorOf(token) ?? this.netName(at);
    if (token.word === 'super' && after?.word === '(') return this.aboveOf(token.start);
    const isCall = after?.word === '(';
    const word = Object.hasOwn(WORD_HELP, token.word) ? { title: token.word, ...WORD_HELP[token.word] } : undefined;
    // sum( and count( in a select are words of the language, everything else in front of a ( is a function.
    if (RESERVED.has(token.word)) return token.word === 'this' ? this.thisAt(token.start) ?? word : word && { ...word, type: PRIMITIVES[token.word], isType: PRIMITIVE_TYPES.includes(token.word) };
    if (isCall) {
      const found = this.functionNamed(token.word, token.start);
      if (found) return found;
    }
    // Between select and from, and behind by, stand fields and not variables.
    const part = this.tokens.slice(0, at).findLast((t) => [';', '{', '}', 'select', 'by', 'setting', 'from', 'where', 'join', 'on'].includes(t.word))?.word;
    const field = part === 'select' || part === 'by' || part === 'setting' ? this.fieldOfSelect(at) : undefined;
    if (field) return field;
    if (after?.word === '::' || (after?.kind === 'id' && !RESERVED.has(after.word))) {
      const type = this.typeNamed(token.word);
      if (type) return type;
    }
    return this.variable(token.word, token.start) ?? this.declared(token) ?? this.typeNamed(token.word) ?? word ?? this.fieldOfSelect(at) ?? this.netName(at);
  }

  // ---- .NET

  get usings(): Using[] {
    return this.unit?.ast.usings ?? [];
  }

  /** Does the project have a variable or type with this name? It goes before .NET. */
  private isOwn({ word, start }: Token): boolean {
    return this.variable(word, start) !== undefined || this.typeNamed(word) !== undefined;
  }

  /** A type or namespace of .NET whose name ends with this word. */
  netNameEnding(at: number): NetName | undefined {
    const net = netNameTo(this.tokens, at, this.usings);
    return net && !this.isOwn(this.tokens[net.from]) ? net : undefined;
  }

  /** The explanation for a word of such a name. Behind new, it is the one for the constructor. */
  private netName(at: number): Known | undefined {
    const net = netNameAt(this.tokens, at, this.usings);
    if (!net || this.isOwn(this.tokens[net.from])) return undefined;
    if (!net.type) return netNamespace(net.text);
    return this.tokens[net.from - 1]?.word === 'new' && this.tokens[net.to + 1]?.word === '(' ? netConstructor(net.type) : netType(net.type);
  }

  private thisAt(offset: number): Known | undefined {
    const cls = this.classAt(offset);
    return cls && { title: `${cls.name} this`, help: WORD_HELP.this.help, type: typeOf(cls.target ?? cls), place: placeOf(cls) };
  }

  /** The type of the value that ends with this word. */
  valueAt(at: number): Type | undefined {
    const token = this.tokens[at];
    if (!token) return undefined;
    if (token.kind === 'str') return STR;
    if (token.kind === 'int' || token.kind === 'int64' || token.kind === 'real') return PRIMITIVES[token.kind];
    if (token.word === ']') {
      const open = this.opening(at);
      const type = open > 0 ? this.valueAt(open - 1) : undefined;
      return type?.k === 'array' ? type.of : undefined;
    }
    if (token.word === ')') {
      const open = this.opening(at);
      const name = this.tokens[open - 1];
      if (name?.word === '>' || name?.word === '>>') return this.netName(open - 1)?.type;
      if (name?.kind === 'id' && !['if', 'while', 'return', 'switch', 'in', 'throw'].includes(name.word)) return this.name(open - 1)?.type;
      // (object as Name)
      if (this.tokens[at - 2]?.word === 'as') return this.typeNamed(this.tokens[at - 1].word)?.type;
      return this.valueAt(at - 1);
    }
    return this.name(at)?.type;
  }

  private opening(at: number): number {
    let depth = 0;
    for (let i = at; i >= 0; i--) {
      const { word } = this.tokens[i];
      if (word === ')' || word === ']' || word === '}') depth++;
      else if ((word === '(' || word === '[' || word === '{') && --depth === 0) return i;
    }
    return -1;
  }

  private variable(word: string, offset: number): Known | undefined {
    // The innermost one comes last.
    const local = this.unit?.locals.findLast((l) => l.name.toLowerCase() === word && l.start - l.name.length <= offset && offset <= l.end);
    if (local) {
      return { title: `${typeName(local.type)} ${local.name}`, help: 'A variable of this method.', type: local.type, place: { file: this.file, start: local.start - local.name.length, end: local.start } };
    }
    const cls = this.classAt(offset);
    const field = cls && (cls.fields.get(word) ?? findField(cls.target ?? cls, word));
    if (field) return this.field(field);
    const outer = cls?.form && word === 'element' ? { form: cls, field: undefined } : outerField(this.symbols, cls, word);
    if (outer) return outer.field ? this.field(outer.field) : { title: `${outer.form.name} element`, help: 'The form itself.', type: typeOf(outer.form), place: placeOf(outer.form) };
    const system = SYSTEM_OBJECTS.get(word);
    return system ? { title: `${system} ${word}`, help: 'An object that every program has.', type: { k: 'class', name: system } } : undefined;
  }

  private field(field: FieldSymbol): Known {
    const { owner, name, type, decl, isStatic } = field;
    const { table } = owner;
    const design = table?.fields.find((f) => f.name.toLowerCase() === name.toLowerCase());
    const text = this.symbols.units.find((u) => u.id === owner.file)?.bag.file.text ?? '';
    const own = !table ? commentAbove(text, decl.variable.start).help : undefined;
    const part = decl.type.isHidden && (type.k === 'record' ? `The row of ${type.name} that is current in the form.` : /_ds$/i.test(name) ? `The data source of the form. It reads and saves the rows.` : 'A button of the form.');
    const kind = part ? part : table ? `A field of the table ${owner.name}.` : isStatic ? `A variable of the class ${owner.name}, the same for all objects.` : `A variable of each ${owner.name}.`;
    return {
      title: `${typeName(type)} ${owner.name}${isStatic ? '::' : '.'}${name}`,
      help: [design?.label && design.label !== name ? `${design.label}.` : '', own ?? kind].filter(Boolean).join(' '), type,
      place: { file: owner.file, start: decl.variable.start, end: Math.max(decl.variable.start + 1, decl.variable.end) },
    };
  }

  private functionNamed(word: string, offset: number): Known | undefined {
    const inside = this.methodAt(offset);
    const search = (list: Stmt[]): MethodDecl | undefined => {
      for (const s of list) {
        if (s.k === 'function' && s.method.name.toLowerCase() === word) return s.method;
        const deeper = s.k === 'block' ? search(s.body) : undefined;
        if (deeper) return deeper;
      }
      return undefined;
    };
    const local = inside && search(inside.body);
    if (local) return this.method({ method: local, owner: undefined }, this.file);
    const index = builtinIndex(word);
    if (index !== undefined) return builtin(BUILTINS[index]);
    const global = this.symbols.systemExtensions.get('global')?.find((c) => c.methods.has(word));
    if (global) return this.method({ method: global.methods.get(word)!, owner: global });
    const cls = this.classAt(offset) ?? [...this.symbols.classes.values()].find((c) => c.file === this.file && c.decl.pasted);
    const own = cls && (cls.methods.has(word) ? { method: cls.methods.get(word)!, owner: cls } : findMethod(cls.target ?? cls, word));
    return own && this.method(own);
  }

  /** A name at the place where it is declared. */
  private declared(token: Token): Known | undefined {
    const cls = this.classAt(token.start);
    if (cls?.name.toLowerCase() === token.word && !cls.decl.pasted) return this.typeNamed(token.word);
    const method = cls && [...cls.methods.values()].find((m) => m.nameStart === token.start);
    return method && this.method({ method, owner: cls });
  }

  private method({ method, owner }: { method: MethodDecl; owner?: ClassSymbol }, file = owner?.file ?? this.file): Known {
    const text = this.symbols.units.find((u) => u.id === file)?.bag.file.text ?? '';
    const comment = commentAbove(text, method.nameStart);
    const isStatic = method.modifiers.includes('static');
    const isPasted = owner?.decl.pasted !== undefined;
    const name = isPasted ? `${isStatic ? 'static ' : ''}${method.returns.name} ${method.name}` : owner && method.name.toLowerCase() === 'new' ? `new ${owner.name}` : owner ? `${method.returns.name} ${owner.name}${isStatic ? '::' : '.'}${method.name}` : `${method.returns.name} ${method.name}`;
    const params = paramsOf(method);
    const what = isPasted ? 'A method that stands here without a class.' : !owner ? 'A function of this method.' : isSystemFile(file) ? undefined : `A ${isStatic ? 'static ' : ''}method of ${owner.name}.`;
    return {
      title: `${name}(${params.join(', ')})`, help: comment.help ?? what, type: method.info?.returns,
      params: method.params.map((p, i) => ({ text: params[i], help: comment.params.get(p.name.toLowerCase()) })),
      place: { file, start: method.nameStart, end: method.nameEnd },
    };
  }

  private constructorOf(token: Token): Known | undefined {
    const cls = this.symbols.classes.get(token.word);
    if (cls) {
      const type = typeOf(cls);
      const found = findMethod(cls, 'new');
      return found ? { ...this.method({ method: found.method, owner: found.owner }), title: this.method(found).title.replace(/^new \w+/, `new ${cls.name}`), type } : { title: `new ${cls.name}()`, params: [], help: `Creates an object of ${cls.name}.`, type, place: placeOf(cls) };
    }
    const system = SYSTEM_CLASSES.get(token.word);
    const index = memberIndex(token.word, 'new');
    if (!system) return undefined;
    const type: Type = { k: 'class', name: system };
    return index === undefined ? { title: `new ${system}()`, params: [], type } : { ...builtin(BUILTINS[index]), title: builtinSignature(BUILTINS[index]).replace(/^\S+ new/, `new ${system}`), type };
  }

  /** What super() calls. */
  private aboveOf(offset: number): Known | undefined {
    const [cls, method] = [this.classAt(offset), this.methodAt(offset)];
    const found: Found | undefined = cls?.base && method && findMethod(cls.base, method.name);
    if (found) return this.method(found);
    const index = cls && method && systemMember(cls.table ? 'Common' : cls.system, method.name);
    return index === undefined ? { title: 'super()', ...WORD_HELP.super } : builtin(BUILTINS[index]);
  }

  // ---- members

  private staticMember(owner: string, word: string, isCall: boolean): Known | undefined {
    const known = this.symbols.enums.get(owner);
    const element = known && findElement(known, word);
    if (known) {
      if (!element) return undefined;
      return { title: `${known.name}::${element.name}${element.numberUnknown ? '' : ` = ${element.value}`}`, help: element.label === element.name ? `A value of the enum ${known.name}.` : element.label, type: { k: 'enum', name: known.name }, place: known.file ? { file: known.file, start: 0, end: 1 } : undefined };
    }
    const cls = this.symbols.classes.get(owner);
    if (cls) {
      const method = [cls, ...cls.extensions].map((c) => ({ method: c.methods.get(word), owner: c })).find((f) => f.method);
      if (method?.method) return this.method(method as Found);
      const field = isCall ? undefined : findField(cls, word);
      return field && this.field(field);
    }
    const index = memberIndex(owner, word);
    return index === undefined ? undefined : builtin(BUILTINS[index]);
  }

  /** A variable or method of an object or a record. */
  member(type: Type, word: string, isCall: boolean, inside?: ClassSymbol): Known | undefined {
    if (type.k === 'clr') return netMember(type.name, word, false);
    if (type.k !== 'class' && type.k !== 'record') return undefined;
    const cls = this.symbols.classes.get(type.name.toLowerCase());
    if (cls) {
      const field = isCall ? undefined : (inside?.target === cls ? inside.fields.get(word) : undefined) ?? findField(cls, word);
      if (field) return this.field(field);
      const own = inside && (inside === cls || inside.target === cls) ? inside.methods.get(word) : undefined;
      const found = own ? { method: own, owner: inside! } : findMethod(cls, word);
      if (found) return this.method(found);
    }
    const added = this.symbols.systemExtensions.get(type.name.toLowerCase())?.find((c) => c.methods.has(word));
    if (added) return this.method({ method: added.methods.get(word)!, owner: added });
    const index = systemMember(cls ? (cls.table ? 'Common' : cls.system) : type.name, word) ?? (type.k === 'record' ? systemMember('Common', word) : undefined);
    if (index !== undefined) return builtin(BUILTINS[index]);
    const [extension] = this.symbols.staticExtensions.get(word) ?? [];
    return extension && this.method(extension);
  }

  typeNamed(word: string): Known | undefined {
    if (Object.hasOwn(PRIMITIVES, word)) return { title: word, ...WORD_HELP[word], type: PRIMITIVES[word], isType: true };
    const known = this.symbols.enums.get(word);
    if (known) {
      const names = known.elements.map((e) => e.name);
      const list = names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', ');
      return { title: `enum ${known.name}`, help: `Its values: ${list}.`, type: { k: 'enum', name: known.name }, isType: true, place: known.file ? { file: known.file, start: 0, end: 1 } : undefined };
    }
    const cls = this.symbols.classes.get(word);
    if (cls) {
      const text = this.symbols.units.find((u) => u.id === cls.file)?.bag.file.text ?? '';
      const what = cls.table?.view ? 'view' : cls.table ? 'table' : cls.decl.isInterface ? 'interface' : 'class';
      const names = cls.table ? [cls, ...ancestors(cls)].reverse().flatMap((c) => c.table?.fields.map((f) => f.name) ?? []) : [];
      const fields = names.length ? `Its fields: ${names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', ')}.` : undefined;
      const above = cls.base && cls.base.name !== 'Common' ? ` extends ${cls.base.name}` : '';
      const periods = cls.table?.periods ? 'Each row is valid from its ValidFrom to its ValidTo. A select without validTimeState finds those that are valid now.' : undefined;
      return { title: `${what} ${cls.name}${above}`, help: [commentAbove(text, cls.decl.nameStart).help ?? fields, periods].filter(Boolean).join(' ') || undefined, type: typeOf(cls), isType: true, place: placeOf(cls) };
    }
    const extended = EXTENDED.find((t) => t.name.toLowerCase() === word);
    if (extended) return { title: `${typeName(extended.type)} ${extended.name}`, help: `An extended data type: ${typeName(extended.type)} with a name that says what it is for.`, type: extended.type, isType: true };
    const system = SYSTEM_CLASSES.get(word);
    return system ? { title: `class ${system}`, help: 'A class of the system.', type: { k: 'class', name: system }, isType: true } : undefined;
  }

  /** select AccountNum from custTable, and order by AccountNum: a field without the name of its table. */
  private fieldOfSelect(at: number): Known | undefined {
    let from = at;
    while (from > 0 && ![';', '{', '}'].includes(this.tokens[from - 1].word)) from--;
    let to = at;
    while (to < this.tokens.length && ![';', '{', '}'].includes(this.tokens[to].word)) to++;
    const part = this.tokens.slice(from, to);
    if (!part.some((t) => ['select', 'update_recordset', 'insert_recordset', 'delete_from'].includes(t.word))) return undefined;
    for (const t of part) {
      const type = t.kind === 'id' ? this.variable(t.word, t.start)?.type : undefined;
      const cls = type?.k === 'record' ? this.symbols.classes.get(type.name.toLowerCase()) : undefined;
      const field = cls && findField(cls, this.tokens[at].word);
      if (field) return this.field(field);
    }
    return undefined;
  }
}

function hintOf({ title, help, params }: Known, commas: number): CallHint {
  let at = title.indexOf('(') + 1;
  const parts = params!.map(({ text, help: about }) => {
    const from = title.indexOf(text, at);
    at = from + text.length;
    return { from, to: at, help: about };
  });
  return { title, help, params: parts, active: Math.min(commas, Math.max(0, parts.length - 1)) };
}

function builtin(b: Builtin): Known {
  const signature = builtinSignature(b);
  const title = b.cls ? signature.replace(` ${b.name}(`, ` ${b.cls}${b.instance ? '.' : '::'}${b.name}(`) : signature;
  const inner = signature.slice(signature.indexOf('(') + 1, -1);
  return { title, help: b.help, type: typeof b.returns === 'function' ? undefined : b.returns, params: inner ? inner.split(', ').map((text) => ({ text })) : [] };
}

const typeOf = (cls: ClassSymbol): Type => (cls.table ? recordType(cls) : { k: 'class', name: cls.name });
const placeOf = (cls: ClassSymbol): Place => ({ file: cls.file, start: cls.decl.nameStart, end: cls.decl.nameEnd });
