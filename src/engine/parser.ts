// Recursive descent parser. After an error it goes on with the next statement,
// so that the Error List shows more than the first mistake.

import type {
  AssignOp, Attribute, BinaryOp, CatchBlock, Change, ClassDecl, Expr, FieldDecl, FieldRef, FileAst, MethodDecl, Parameter, Query, Source, Stmt,
  SwitchCase, TypeRef, Using, Variable,
} from './ast.ts';
import type { Aggregate, JoinKind } from './data/query.ts';
import type { Dec } from './decimal.ts';
import { tokenize, type Token } from './lexer.ts';
import { FUNCTION_HABITS, OPERATOR_HABITS, STATEMENT_HABITS } from './habits.ts';
import { change, type DiagnosticBag, type Fix } from './source.ts';
import { PRIMITIVE_TYPES, RESERVED, UNSUPPORTED_STATEMENTS } from './words.ts';

/** Thrown to leave the current statement. The message is already in the bag. */
class Abandon extends Error {}

const MODIFIERS = new Set(['public', 'private', 'protected', 'internal', 'static', 'final', 'abstract', 'server', 'client', 'display', 'edit']);

// X++ has its own levels: & ^ and shifts bind like *, | binds like +, && and || are equal.
const MULTIPLICATIVE = new Set(['*', '/', 'div', 'mod', '<<', '>>', '&', '^']);
const ADDITIVE = new Set(['+', '-', '|']);
const RELATIONAL = new Set(['<', '<=', '==', '!=', '>', '>=', 'like', 'as', 'is', 'in']);
const LOGICAL = new Set(['&&', '||']);

/** Words between select and the fields that only tell a database how to work. The result stays the same. */
const HINTS = new Set(['firstfast', 'forceplaceholders', 'forceliterals', 'forceselectorder', 'forcenestedloop', 'repeatableread', 'optimisticlock', 'generateonly']);
const FIRST: Record<string, number> = { firstonly: 1, firstonly1: 1, firstonly10: 10, firstonly100: 100, firstonly1000: 1000 };
const AGGREGATES = new Set(['count', 'sum', 'avg', 'minof', 'maxof']);
/** Words that can follow a field in a statement for tables. */
const BEHIND_FIELDS = new Set(['where', 'join', 'outer', 'exists', 'notexists', 'order', 'group', 'index', 'in', 'setting', 'from', 'asc', 'desc', 'having']);
const JOINS = new Set(['join', 'outer', 'exists', 'notexists']);

const MAX_NESTING = 200;

/** Only a file of the system can have methods such as ttsbegin (Connection). */
export function parseFile(text: string, bag: DiagnosticBag, isSystem = false, isForm = false, canPaste = false): FileAst {
  const { tokens, macros } = tokenize(text, bag);
  return { ...new Parser(tokens, bag, isSystem, isForm, canPaste).file(), macros };
}

/** Does the name have points, < > or [ ]? */
const isNetName = (ref: TypeRef): boolean => ref.name.includes('.') || ref.args !== undefined || ref.ranks !== undefined;

class Parser {
  private at = 0;
  private depth = 0;
  private readonly tokens: Token[];
  private readonly bag: DiagnosticBag;

  private readonly isSystem: boolean;
  /** Only a form has classes inside of its class. */
  private readonly isForm: boolean;
  /** Methods can stand in the file without a class. */
  private readonly canPaste: boolean;

  constructor(tokens: Token[], bag: DiagnosticBag, isSystem = false, isForm = false, canPaste = false) {
    this.tokens = tokens;
    this.bag = bag;
    this.isSystem = isSystem;
    this.isForm = isForm;
    this.canPaste = canPaste;
  }

  // ---- token helpers

  private get token(): Token {
    return this.tokens[this.at];
  }

  private peek(offset = 1): Token {
    return this.tokens[Math.min(this.at + offset, this.tokens.length - 1)];
  }

  private get previousEnd(): number {
    return this.at > 0 ? this.tokens[this.at - 1].end : 0;
  }

  private atEnd(): boolean {
    return this.token.kind === 'eof';
  }

  private next(): Token {
    const t = this.token;
    if (t.kind !== 'eof') this.at++;
    return t;
  }

  private is(word: string): boolean {
    return this.token.word === word;
  }

  private accept(word: string): boolean {
    if (!this.is(word)) return false;
    this.at++;
    return true;
  }

  private expect(word: string, where: string): Token {
    if (this.is(word)) return this.next();
    const add: Fix = { title: `Add ${word}`, edits: [{ start: this.previousEnd, end: this.previousEnd, text: word }] };
    if (word === ';') {
      // The mistake is at the end of the statement, not at the next word.
      const end = this.previousEnd;
      this.bag.add('syntax', `A ; is missing ${where}.`, Math.max(0, end - 1), end, [add]);
      if (this.is('}') || this.bag.lineOf(this.token.start) > this.bag.lineOf(end)) return this.token;
      throw new Abandon();
    }
    this.foreign();
    return this.fail(`${this.describe()}, but a ${word} belongs ${where}.`, this.token.start, this.token.end, (word === ')' || word === ']') && ['', ';', '{', ')'].includes(this.token.word) && this.token.kind !== 'str' ? [add] : []);
  }

  private describe(): string {
    const t = this.token;
    if (t.kind === 'broken') throw new Abandon();
    if (t.kind === 'eof') return 'The code ends here';
    if (t.kind === 'str') return 'Here is a text';
    return `Here is ${t.text}`;
  }

  private fail(message: string, start = this.token.start, end = this.token.end, fixes: Fix[] = []): never {
    this.bag.add('syntax', message, start, end, fixes);
    throw new Abandon();
  }

  /** A word of another language stands where X++ has its own. */
  private foreign(): void {
    const { text, word, start, end } = this.token;
    const ours = Object.hasOwn(OPERATOR_HABITS, word) ? OPERATOR_HABITS[word] : undefined;
    if (ours) this.fail(`X++ writes ${ours} instead of ${text}.`, start, end, [change(ours, start, end)]);
  }

  private foreignStatement(): void {
    const t = this.token;
    const after = this.peek();
    const ours = after.word === '(' && Object.hasOwn(STATEMENT_HABITS, t.word) ? STATEMENT_HABITS[t.word] : undefined;
    if (ours) this.fail(`X++ writes ${ours} instead of ${t.text}.`, t.start, t.end, [change(ours, t.start, t.end)]);
    if (t.word === 'foreach' && after.word === '(') this.fail('X++ has no foreach. Use for with a number, while select for the rows of a table, or getEnumerator for a List.', t.start, t.end);
    if (MODIFIERS.has(t.word) && after.kind === 'id') {
      this.fail(`${t.text} belongs to a method of a class. Leave it out here.`, t.start, t.end, [{ title: `Remove ${t.text}`, edits: [{ start: t.start, end: after.start, text: '' }] }]);
    }
    // System.out.println(...), Console.WriteLine(...) and console.log(...)
    if ((t.word !== 'system' && t.word !== 'console') || after.word !== '.') return;
    let i = 0;
    while (this.peek(i + 1).word === '.' && this.peek(i + 2).kind === 'id') i += 2;
    const last = this.peek(i);
    if (this.peek(i + 1).word !== '(' || !(Object.hasOwn(FUNCTION_HABITS, last.word) || ['print', 'write'].includes(last.word))) return;
    this.fail('X++ shows a line of text with info(...).', t.start, last.end, [change('info', t.start, last.end)]);
  }

  private noAssignment(): void {
    const { start, end } = this.token;
    if (this.is('=')) this.fail('One = gives a variable a value. Use == to compare.', start, end, [change('==', start, end)]);
  }

  /** <> and === are two signs for the lexer. */
  private foreignComparison(first: Token): void {
    const { word, start, end } = this.token;
    const ours = first.end !== start ? undefined : first.word === '<' && word === '>' ? '!=' : (first.word === '==' || first.word === '!=') && word === '=' ? first.word : undefined;
    if (ours) this.fail(`X++ writes ${ours} instead of ${first.word}${word}.`, first.start, end, [change(ours, first.start, end)]);
  }

  private unsupported(feature: string, start = this.token.start, end = this.token.end): never {
    this.bag.unsupported(feature, start, end);
    throw new Abandon();
  }

  private name(what: string): Token {
    const t = this.token;
    if (t.kind !== 'id') return this.fail(`${this.describe()}, but the name of ${what} belongs here.`);
    if (RESERVED.has(t.word)) return this.fail(`${t.text} is a word of the language, so it cannot be the name of ${what}.`);
    return this.next();
  }

  /** Skips to the end of the broken statement: behind its ; or its block, or before the } that ends the outer block. */
  private skipStatement(from: number): void {
    if (this.at === from) this.next();
    let depth = 0;
    for (let i = from; i < this.at; i++) {
      if (this.tokens[i].word === '{') depth++;
      else if (this.tokens[i].word === '}') depth--;
    }
    depth = Math.max(0, depth);
    while (this.token.kind !== 'eof') {
      if (this.is('{')) depth++;
      else if (this.is('}')) {
        if (depth === 0) return;
        depth--;
        this.next();
        if (depth === 0 && !['catch', 'finally', 'else', 'while'].includes(this.token.word)) return;
        continue;
      } else if (this.is(';') && depth === 0) {
        this.next();
        return;
      }
      this.next();
    }
  }

  // ---- files and classes

  file(): Omit<FileAst, 'macros'> {
    const classes: ClassDecl[] = [];
    const statements: Stmt[] = [];
    const usings: Using[] = [];
    const methods: MethodDecl[] = [];
    const fields: FieldDecl[] = [];
    let looseStart = -1;
    while (this.token.kind !== 'eof') {
      const from = this.at;
      this.depth = 0;
      if (this.is('}')) {
        this.bag.add('syntax', 'This } closes nothing. Remove it, or check the { before.', this.token.start, this.token.end);
        this.next();
        continue;
      }
      try {
        if (this.startsClass()) {
          classes.push(this.classDecl());
        } else if (this.startsUsing()) {
          const directive = this.usingDirective();
          if (classes.length || statements.length || methods.length || fields.length) this.bag.add('syntax', 'using with the name of a namespace belongs at the top of the file.', directive.start, directive.end);
          usings.push(directive);
        } else if (this.canPaste && this.startsMember()) {
          this.member(methods, fields, [], false);
        } else {
          if (looseStart < 0) looseStart = this.token.start;
          const statement = this.statement();
          statements.push(statement);
          if (classes.length > 0 && !this.canPaste) {
            this.bag.add('syntax', 'Code next to a class must be inside a method of the class.', statement.start, statement.end);
          }
        }
      } catch (e) {
        if (!(e instanceof Abandon)) throw e;
        this.skipStatement(from);
      }
    }
    // Functions with nothing that calls them are methods, too.
    const isCode = statements.some((s) => s.k !== 'function' && s.k !== 'empty');
    if (this.canPaste && !isCode) {
      for (const s of statements) if (s.k === 'function') methods.push({ ...s.method, modifiers: [] });
      methods.sort((a, b) => a.start - b.start);
      if (methods.length || fields.length) looseStart = -1;
    }
    if (methods.length || fields.length) classes.push(this.pastedClass(methods, fields));
    if (looseStart < 0) return { classes, usings };
    const end = this.previousEnd;
    return {
      classes,
      usings,
      loose: {
        name: '', nameStart: looseStart, nameEnd: looseStart, modifiers: ['static'], attributes: [], params: [], body: statements,
        returns: { name: 'void', start: looseStart, end: looseStart }, start: looseStart, end,
      },
    };
  }

  /** static void go(), a method behind an attribute, or a variable as in a class. */
  private startsMember(): boolean {
    const i = this.attributesLength();
    if (i < 0) return false;
    const [word, after] = [this.peek(i), this.peek(i + 1)];
    if ((MODIFIERS.has(word.word) || word.word === 'delegate') && after.kind === 'id') return true;
    // [a, b] = c; begins with a [ as well.
    return i > 0 && word.kind === 'id';
  }

  /** The class around methods that have none. compile() gives it a name. */
  private pastedClass(methods: MethodDecl[], fields: FieldDecl[]): ClassDecl {
    const names = new Set(methods.map((m) => m.name.toLowerCase()));
    const called = new Set<string>();
    this.tokens.forEach(({ kind, word, start }, i) => {
      if (kind !== 'id' || !names.has(word) || this.tokens[i + 1].word !== '(') return;
      const isOther = this.tokens[i - 1]?.word === '.' && this.tokens[i - 2]?.word !== 'this';
      if (!isOther && methods.some((m) => m.start < start && start < m.end && m.nameStart !== start && m.name.toLowerCase() !== word)) called.add(word);
    });
    const all = [...methods, ...fields].sort((a, b) => a.start - b.start);
    const { start } = all[0];
    const [nameStart, nameEnd] = methods.length ? [methods[0].nameStart, methods[0].nameEnd] : [start, all[0].end];
    return {
      name: '', nameStart, nameEnd, isInterface: false, modifiers: [], attributes: [], interfaces: [], fields, methods,
      start, end: Math.max(...all.map((m) => m.end)), pasted: { called, calls: [] },
    };
  }

  private startsUsing(): boolean {
    return this.is('using') && this.peek().kind === 'id' && ['.', ';', '='].includes(this.peek(2).word);
  }

  /** using System.IO; or using IO = System.IO; */
  private usingDirective(): Using {
    const { start } = this.next();
    let name = this.dottedName();
    let alias: string | undefined;
    if (this.accept('=')) {
      alias = name;
      name = this.dottedName();
    }
    this.expect(';', 'after this using');
    return { name, alias, start, end: this.previousEnd };
  }

  /** System.Text.StringBuilder */
  private dottedName(): string {
    let name = this.name('a type').text;
    while (this.accept('.')) {
      const part = this.token;
      if (part.kind !== 'id') this.fail(`${this.describe()}, but a name belongs after the point.`);
      name += `.${this.next().text}`;
    }
    return name;
  }

  /** How many tokens the [ ] in front of a class or a method take, or -1 when one is not closed. Looks ahead only. */
  private attributesLength(): number {
    let i = 0;
    while (this.peek(i).word === '[') {
      let depth = 0;
      do {
        const { kind, word } = this.peek(i++);
        if (kind === 'eof') return -1;
        if (word === '[') depth++;
        else if (word === ']') depth--;
      } while (depth > 0);
    }
    return i;
  }

  private startsClass(): boolean {
    let i = this.attributesLength();
    if (i < 0) return false;
    while (MODIFIERS.has(this.peek(i).word)) i++;
    const word = this.peek(i).word;
    return word === 'class' || word === 'interface';
  }

  /** [Name, Other('value')] */
  private attributes(): Attribute[] {
    const list: Attribute[] = [];
    while (this.accept('[')) {
      do {
        const name = this.name('an attribute');
        this.noDotNet(name);
        const args = this.is('(') ? this.args() : [];
        list.push({ name: name.text, args, start: name.start, end: this.previousEnd });
      } while (this.accept(','));
      this.expect(']', 'after the attribute');
    }
    return list;
  }

  private noDotNet(name: Token): void {
    if (this.is('.') || this.is('<')) this.unsupported('a .NET type as a base class or an attribute', name.start, this.token.end);
  }

  private classRef(what: string): TypeRef {
    const name = this.name(what);
    this.noDotNet(name);
    return { name: name.text, start: name.start, end: name.end };
  }

  private modifiers(allowed: (word: string) => boolean): string[] {
    const list: string[] = [];
    while (allowed(this.token.word)) {
      if (list.includes(this.token.word)) this.fail(`${this.token.text} stands here twice.`);
      list.push(this.next().word);
    }
    return list;
  }

  private classDecl(): ClassDecl {
    const start = this.token.start;
    const attributes = this.attributes();
    return this.classRest(start, attributes, this.modifiers((w) => MODIFIERS.has(w)));
  }

  /** From the word class or interface on. */
  private classRest(start: number, attributes: Attribute[], modifiers: string[]): ClassDecl {
    const isInterface = this.next().word === 'interface';
    const what = isInterface ? 'interface' : 'class';
    const name = this.name(isInterface ? 'an interface' : 'a class');
    const base = this.accept('extends') ? this.classRef(isInterface ? 'an interface' : 'a class') : undefined;
    if (base && this.is(',')) this.fail(`${isInterface ? 'An interface' : 'A class'} can extend only one other ${what}.`);
    const interfaces: TypeRef[] = [];
    if (this.accept('implements')) {
      if (isInterface) this.fail('An interface cannot implement another one. Use extends.');
      do {
        // System.IDisposable makes the class fit a using statement.
        const at = this.token.start;
        interfaces.push(this.peek().word === '.' ? { name: this.dottedName(), start: at, end: this.previousEnd } : this.classRef('an interface'));
      }
      while (this.accept(','));
    }
    if (this.is('extends')) this.fail('extends belongs in front of implements.');
    this.expect('{', `after the name of the ${what}`);
    const methods: MethodDecl[] = [];
    const fields: FieldDecl[] = [];
    const inner: ClassDecl[] = [];
    while (!this.is('}')) {
      if (this.token.kind === 'eof') {
        this.bag.add('syntax', `The ${what} ${name.text} has no closing }.`, name.start, name.end);
        break;
      }
      const from = this.at;
      try {
        this.member(methods, fields, inner, isInterface);
      } catch (e) {
        if (!(e instanceof Abandon)) throw e;
        this.skipStatement(from);
      }
    }
    this.accept('}');
    return {
      name: name.text, nameStart: name.start, nameEnd: name.end, isInterface, modifiers, attributes, base, interfaces, fields, methods, ...(inner.length ? { inner } : {}),
      start, end: this.previousEnd,
    };
  }

  private member(methods: MethodDecl[], fields: FieldDecl[], inner: ClassDecl[], inInterface: boolean): void {
    if (this.accept(';')) return;
    if (this.token.kind === 'broken') {
      this.next();
      return;
    }
    const start = this.token.start;
    const attributes = this.attributes();
    const modifiers = this.modifiers((w) => MODIFIERS.has(w) || w === 'const' || w === 'readonly' || w === 'delegate');
    const isDelegate = modifiers.includes('delegate');
    if (this.isForm && this.is('class')) return void inner.push(this.classRest(start, attributes, modifiers));
    if (this.is('class') || this.is('interface')) this.fail('A class cannot be inside another class.');

    // The return type can be left out: void new() and new() are the same.
    let returns: TypeRef = { name: 'void', start, end: start };
    if (!(this.token.kind === 'id' && this.peek().word === '(')) {
      returns = this.typeRef();
    }
    const name = this.is('new') || (this.isSystem && this.peek().word === '(') ? this.next() : this.name('a method or variable');
    if (!this.is('(')) {
      if (isDelegate) this.fail('A delegate needs parameters in ( ), even if it has none.', name.start, name.end);
      if (inInterface) this.fail('An interface has only methods.', name.start, name.end);
      for (const variable of this.variables(name)) {
        fields.push({ modifiers, attributes, type: returns, variable, start, end: this.previousEnd });
      }
      this.expect(';', 'after this declaration');
      return;
    }
    if (modifiers.includes('const') || modifiers.includes('readonly')) this.fail('A method cannot be const or readonly.', name.start, name.end);
    const empty = isDelegate ? 'delegate' : inInterface ? 'method of an interface' : modifiers.includes('abstract') ? 'abstract method' : '';
    const method = this.methodRest(name, returns, modifiers, start, empty);
    method.attributes = attributes;
    if (isDelegate) {
      method.isDelegate = true;
      // Learn, "X++ and C# comparison": access modifiers aren't allowed on delegate declarations.
      const access = modifiers.find((m) => /^(public|protected|private|internal)$/.test(m));
      if (access) this.bag.add('syntax', `A delegate has no ${access} in front of it.`, start, name.end);
      if (returns.name.toLowerCase() !== 'void') this.bag.add('type', 'A delegate returns nothing. Write void.', returns.start, returns.end);
      for (const p of method.params) if (p.init) this.bag.add('syntax', 'A parameter of a delegate cannot have a default value.', p.init.start, p.init.end);
    }
    methods.push(method);
  }

  /** From the ( on: the parameters and the code. */
  private methodRest(name: Token, returns: TypeRef, modifiers: string[], start: number, withoutCode = ''): MethodDecl {
    const params = this.parameters();
    let body: Stmt[] = [];
    if (!withoutCode || !this.accept(';')) {
      this.expect('{', 'before the code of the method');
      body = this.statementsUntilBrace(`The method ${name.text}`, name);
      if (withoutCode && body.length) {
        this.bag.add('syntax', `${/^[aeiou]/.test(withoutCode) ? 'An' : 'A'} ${withoutCode} has no code. Leave the { } empty.`, body[0].start, body[0].end);
      }
    }
    return {
      name: name.text, nameStart: name.start, nameEnd: name.end, modifiers, attributes: [], returns, params, body, start, end: this.previousEnd,
    };
  }

  private parameters(): Parameter[] {
    const params: Parameter[] = [];
    this.expect('(', 'before the parameters');
    if (this.accept(')')) return params;
    do {
      const start = this.token.start;
      if (this.is('byref')) this.unsupported('byref in front of a parameter. It belongs in front of a value that a call gives to a method of .NET');
      const type = this.typeRef();
      const name = this.name('a parameter');
      const isArray = this.accept('[');
      if (isArray) {
        if (this.token.kind === 'int') this.next();
        this.expect(']', 'after the [');
      }
      const init = this.accept('=') ? this.expression() : undefined;
      if (!init && params.at(-1)?.init) {
        this.fail('A parameter without a default value cannot follow one that has a default value.', name.start, name.end);
      }
      params.push({ type, name: name.text, isArray, init, start, end: this.previousEnd });
    } while (this.accept(','));
    this.expect(')', 'after the parameters');
    return params;
  }

  private typeRef(): TypeRef {
    const t = this.token;
    if (t.kind !== 'id' || (RESERVED.has(t.word) && !PRIMITIVE_TYPES.includes(t.word))) {
      return this.fail(`${this.describe()}, but a type such as int or str belongs here.`);
    }
    if (!PRIMITIVE_TYPES.includes(t.word)) return this.netTypeRef();
    this.next();
    let length: number | undefined;
    if (t.word === 'str' && this.token.kind === 'int') {
      length = this.next().value as number;
      if (length < 1) this.fail('The length of a str must be at least 1.', t.start, this.previousEnd);
    }
    return this.arrayRef({ name: t.text, length, start: t.start, end: this.previousEnd });
  }

  /** A name, which can have points, < > and [ ] when it is a type of .NET. */
  private netTypeRef(): TypeRef {
    const { start } = this.token;
    const ref: TypeRef = { name: this.dottedName(), start, end: this.previousEnd };
    if (this.is('<')) {
      ref.args = this.typeArguments();
      // Conformance pL18.
      if (this.is('.')) this.fail('X++ has no name for a type inside of a generic type.', start, this.peek().end);
    }
    return this.arrayRef(ref);
  }

  /** The [ ] behind a type, such as System.String[] and System.Int32[,]. */
  private arrayRef(ref: TypeRef): TypeRef {
    while (this.is('[') && [']', ','].includes(this.peek().word)) {
      this.next();
      let rank = 1;
      while (this.accept(',')) rank++;
      this.expect(']', 'after the [');
      (ref.ranks ??= []).push(rank);
    }
    ref.end = this.previousEnd;
    return ref;
  }

  /** <str, System.Int32> */
  private typeArguments(): TypeRef[] {
    this.next();
    const list: TypeRef[] = [];
    do list.push(this.typeRef());
    while (this.accept(','));
    // The lexer reads the end of List<List<int>> as one sign.
    if (this.is('>>')) this.tokens[this.at] = { ...this.token, text: '>', word: '>', start: this.token.start + 1 };
    else this.expect('>', 'after the types');
    return list;
  }

  /** How many tokens a type takes when one starts here, or 0. Looks ahead only. */
  private typeLength(): number {
    let i = 0;
    const dotted = (): boolean => {
      if (this.peek(i).kind !== 'id') return false;
      while (this.peek(i + 1).word === '.' && this.peek(i + 2).kind === 'id') i += 2;
      i++;
      return true;
    };
    if (!dotted()) return 0;
    if (this.peek(i).word === '<') {
      i = this.argumentsLength(i);
      if (!i) return 0;
    }
    while (this.peek(i).word === '[' && [']', ','].includes(this.peek(i + 1).word)) {
      i++;
      while (this.peek(i).word === ',') i++;
      if (this.peek(i).word !== ']') return 0;
      i++;
    }
    return i;
  }

  /** The position behind the > that closes the < at "from", or 0 when this is a comparison. */
  private argumentsLength(from: number): number {
    let depth = 0;
    for (let i = from; i < from + 200; i++) {
      const { kind, word } = this.peek(i);
      if (word === '<') depth++;
      else if (word === '>' || word === '>>') {
        depth -= word.length;
        if (depth <= 0) return depth === 0 ? i + 1 : 0;
      } else if (kind !== 'id' && !['.', ',', '[', ']'].includes(word)) return 0;
    }
    return 0;
  }

  // ---- statements

  private statementsUntilBrace(what: string, opener: Token): Stmt[] {
    const body: Stmt[] = [];
    while (!this.is('}')) {
      if (this.token.kind === 'eof') {
        this.bag.add('syntax', `${what} has no closing }.`, opener.start, opener.end);
        return body;
      }
      const from = this.at;
      const depth = this.depth;
      try {
        body.push(this.statement());
      } catch (e) {
        if (!(e instanceof Abandon)) throw e;
        this.depth = depth;
        this.skipStatement(from);
      }
    }
    this.next();
    return body;
  }

  private startsDeclaration(): boolean {
    const t = this.token;
    if (t.kind !== 'id') return false;
    const after = this.peek();
    if (after.kind === 'id') {
      return !['like', 'is', 'as', 'in', 'div', 'mod'].includes(after.word) && (!RESERVED.has(t.word) || PRIMITIVE_TYPES.includes(t.word));
    }
    if (t.word === 'str' && after.kind === 'int') return true;
    const length = this.typeLength();
    if (length > 1) {
      const name = this.peek(length);
      return name.kind === 'id' && !['like', 'is', 'as', 'in', 'div', 'mod'].includes(name.word) && !BEHIND_FIELDS.has(name.word);
    }
    return PRIMITIVE_TYPES.includes(t.word) && !RESERVED.has(after.word) && after.word !== '(' && after.word !== '=' && RESERVED.has(t.word);
  }

  private statement(): Stmt {
    if (++this.depth > MAX_NESTING) this.fail('The blocks are nested too deeply.');
    const statement = this.statementInner();
    this.depth--;
    return statement;
  }

  private statementInner(): Stmt {
    if (this.token.kind === 'broken') {
      // The macro has its message already. What stands behind it can still be read.
      const { start, end } = this.next();
      return { k: 'empty', start, end };
    }
    const t = this.token;
    const start = t.start;
    const done = <T extends object>(node: T): T & { start: number; end: number } => ({ ...node, start, end: this.previousEnd });

    switch (t.word) {
      case ';':
        this.next();
        return done({ k: 'empty' as const });
      case '{': {
        const open = this.next();
        return done({ k: 'block' as const, body: this.statementsUntilBrace('This {', open) });
      }
      case 'if': {
        this.next();
        const test = this.condition('if');
        const yes = this.body('if');
        const no = this.accept('else') ? this.body('else') : undefined;
        return done({ k: 'if' as const, test, yes, no });
      }
      case 'while': {
        this.next();
        if (this.is('select')) {
          this.next();
          const query = this.query(start);
          return done({ k: 'whileSelect' as const, query, body: this.body('while select') });
        }
        const test = this.condition('while');
        return done({ k: 'while' as const, test, body: this.body('while') });
      }
      case 'select': {
        this.next();
        const query = this.query(start);
        this.expect(';', 'after this select');
        return done({ k: 'select' as const, query });
      }
      case 'next': {
        if (this.peek().kind !== 'id' || this.peek(2).word !== ';') break;
        this.next();
        const { text: name, start: from, end } = this.next();
        this.expect(';', 'after next');
        return done({ k: 'nextRecord' as const, buffer: { k: 'name' as const, name, start: from, end } });
      }
      case 'insert_recordset':
      case 'update_recordset':
      case 'delete_from': {
        this.next();
        const change = t.word === 'insert_recordset' ? this.insertRecordset(start) : this.changeRecordset(start, t.word === 'delete_from' ? 'delete' : 'update');
        this.expect(';', `after this ${t.word}`);
        return done({ k: 'change' as const, change });
      }
      case 'do': {
        this.next();
        const body = this.body('do');
        this.expect('while', 'after the block of do');
        const test = this.condition('while');
        this.expect(';', 'after this do while loop');
        return done({ k: 'doWhile' as const, body, test });
      }
      case 'for':
        return done(this.forLoop());
      case 'switch':
        return done(this.switchStatement());
      case 'break':
      case 'continue':
        this.next();
        this.expect(';', `after ${t.word}`);
        return done({ k: t.word as 'break' | 'continue' });
      case 'return': {
        this.next();
        const value = this.is(';') ? undefined : this.expression();
        this.expect(';', 'after return');
        return done({ k: 'return' as const, value });
      }
      case 'pause':
        if (this.peek().word === ';') this.fail('pause does not exist any more. Use info to show a value.');
        break;
      case 'else':
        this.fail('This else belongs to no if. Check the ; or } before it.');
        break;
      case 'catch':
      case 'finally':
        this.fail(`This ${t.text} belongs to no try. Check the } before it.`);
        break;
      case 'case':
      case 'default':
        this.fail(`${t.text} belongs directly inside a switch.`);
        break;
      case 'const': {
        this.next();
        const declaration = this.declaration();
        this.expect(';', 'after this declaration');
        return done({ ...declaration, isConst: true });
      }
      case '[': {
        this.next();
        const targets: Expr[] = [];
        do targets.push(this.unary());
        while (this.accept(','));
        this.expect(']', 'after the last variable');
        if (!this.is('=')) this.fail(`${this.describe()}, but after [ ] an = and a container belong here.`);
        this.next();
        const value = this.expression();
        this.expect(';', 'after this statement');
        return done({ k: 'unpack' as const, targets, value });
      }
      case 'try':
        return done(this.tryStatement());
      case 'throw': {
        this.next();
        const value = this.is(';') ? undefined : this.expression();
        this.expect(';', 'after throw');
        return done({ k: 'throw' as const, value });
      }
      case 'retry':
        this.next();
        this.expect(';', 'after retry');
        return done({ k: 'retry' as const });
      case 'ttsbegin':
      case 'ttscommit':
      case 'ttsabort':
        this.next();
        this.expect(';', `after ${t.word}`);
        return done({ k: 'tts' as const, op: t.word.slice(3) as 'begin' | 'commit' | 'abort' });
      case 'changecompany': {
        if (this.peek().word !== '(') break;
        this.next();
        const company = this.condition('changecompany');
        return done({ k: 'company' as const, company, body: this.blockOnly('changecompany') });
      }
      case 'unchecked': {
        if (this.peek().word !== '(') break;
        this.next();
        this.condition('unchecked');
        return this.blockOnly('unchecked');
      }
      case 'print': {
        if (this.peek().word === '=' || this.peek().word === '.') break;
        this.next();
        const args: Expr[] = [];
        do args.push(this.expression());
        while (this.accept(','));
        this.expect(';', 'after print');
        return done({ k: 'print' as const, args });
      }
      case 'breakpoint':
        // It can be the name of a variable, too.
        if (this.peek().word !== ';') break;
        this.next();
        this.expect(';', 'after breakpoint');
        return done({ k: 'breakpoint' as const });
    }

    if (t.word === 'using' && this.peek().word === '(') return this.usingStatement();
    if (this.startsUsing()) this.fail('using with the name of a namespace belongs at the top of the file.', t.start, t.end);

    const wraps = t.word === 'next' && this.peek(2).word === '(';
    if (!wraps && Object.hasOwn(UNSUPPORTED_STATEMENTS, t.word)) {
      const variable = this.peek().word === '=' || this.peek().word === '.';
      if (!variable || RESERVED.has(t.word)) this.unsupported(UNSUPPORTED_STATEMENTS[t.word]);
    }

    this.foreignStatement();
    if (!wraps && this.startsDeclaration()) {
      if (this.startsFunction()) return done(this.localFunction());
      const declaration = this.declaration();
      this.expect(';', 'after this declaration');
      return done(declaration);
    }
    const simple = this.simpleStatement();
    this.expect(';', 'after this statement');
    return done(simple);
  }

  /** int twice(int _n) { ... } inside of a method */
  private startsFunction(): boolean {
    const name = this.peek().kind === 'int' ? 2 : this.typeLength() || 1;
    return this.peek(name).kind === 'id' && this.peek(name + 1).word === '(';
  }

  private localFunction(): Stmt {
    const start = this.token.start;
    const returns = this.typeRef();
    const name = this.name('a function');
    const method = this.methodRest(name, returns, ['static'], start);
    return { k: 'function', method, start, end: this.previousEnd };
  }

  /** using (var x = new System.IO.StringWriter()) { ... } */
  private usingStatement(): Stmt {
    const { start } = this.next();
    this.next();
    if (!this.startsDeclaration()) this.fail(`${this.describe()}, but using needs a new variable, such as using (var writer = new System.IO.StringWriter()).`);
    const resource = this.declaration();
    const [first, second] = resource.vars;
    if (second) this.fail('using takes one variable.', second.start, second.end);
    if (!first.init) this.fail(`${first.name} needs a value here, such as = new System.IO.StringWriter().`, first.start, first.end);
    this.expect(')', 'after the variable of using');
    const body = this.blockOnly('using');
    return { k: 'using', resource, body, start, end: this.previousEnd };
  }

  private blockOnly(owner: string): Stmt {
    if (!this.is('{')) this.fail(`${this.describe()}, but a { belongs after ${owner}.`);
    return this.statement();
  }

  private tryStatement(): Stmt {
    const { start, end } = this.next();
    const body = this.blockOnly('try');
    const catches: CatchBlock[] = [];
    while (this.is('catch')) {
      const at = this.next();
      let what: Expr | undefined;
      if (this.accept('(')) {
        what = this.expression();
        if (this.is(',')) this.unsupported('a table in catch');
        if (what.k === 'member' && this.token.kind === 'id') {
          const type = this.bag.file.text.slice(what.start, what.end);
          this.fail(`X++ declares this variable before try: ${type} ${this.token.text}; and then writes catch (${this.token.text}).`, what.start, this.token.end);
        }
        if (what.k === 'name' && this.token.kind === 'id') this.fail('A catch takes a value of the enum Exception, not a variable.', what.start, this.token.end, [change('Exception::Error', what.start, this.token.end)]);
        this.expect(')', 'after the exception');
      }
      const before = catches.at(-1);
      if (before && !before.what) this.fail('A catch without an exception takes everything, so it must be the last one.', before.start, before.end);
      catches.push({ what, body: this.blockOnly('catch'), start: at.start, end: at.end });
    }
    const last = this.accept('finally') ? this.blockOnly('finally') : undefined;
    if (!catches.length && !last) this.fail('A try needs a catch or a finally.', start, end);
    return { k: 'try', body, catches, last, start, end: this.previousEnd };
  }

  /** The statement an if or a loop controls. */
  private body(owner: string): Stmt {
    if (this.is(';')) this.fail(`This ; ends the ${owner} without doing anything. Use { } for an empty block.`);
    if (this.startsDeclaration()) this.fail(`A variable cannot be declared directly after ${owner}. Put { } around it.`);
    return this.statement();
  }

  private condition(owner: string): Expr {
    this.expect('(', `after ${owner}`);
    const test = this.expression();
    this.noAssignment();
    this.expect(')', `after the condition of ${owner}`);
    return test;
  }

  private declaration(): Extract<Stmt, { k: 'declare' }> {
    const start = this.token.start;
    const type = this.typeRef();
    const vars = this.variables(this.name('a variable'));
    return { k: 'declare', type, vars, isConst: false, start, end: this.previousEnd };
  }

  /** a, b = 1, c[3] */
  private variables(first: Token): Variable[] {
    const vars: Variable[] = [];
    let name = first;
    for (;;) {
      let size: Expr | undefined;
      const isArray = this.accept('[');
      if (isArray) {
        if (!this.is(']') && !this.is(',')) size = this.expression();
        // int a[100, 5]: the second number only says how many elements stay in memory.
        if (this.accept(',')) this.expression();
        this.expect(']', 'after the size of the array');
      }
      const init = this.accept('=') ? this.expression() : undefined;
      if (this.is('=')) this.fail('Only one variable can get a value at a time.');
      vars.push({ name: name.text, init, isArray, size, start: name.start, end: name.end });
      if (!this.accept(',')) return vars;
      name = this.name('a variable');
    }
  }

  /** An assignment, a step such as i++, or a call. */
  private simpleStatement(): Stmt {
    const start = this.token.start;
    if (this.is('++') || this.is('--')) {
      const by = this.next().word === '++' ? 1 : -1;
      const target = this.unary();
      return { k: 'step', target, by, start, end: this.previousEnd };
    }
    const target = this.unary();
    const op = this.token.word;
    if (op === '++' || op === '--') {
      this.next();
      return { k: 'step', target, by: op === '++' ? 1 : -1, start, end: this.previousEnd };
    }
    if (op === '=' || op === '+=' || op === '-=' || op === '*=' || op === '/=') {
      this.next();
      const value = this.expression();
      if (this.is('=')) this.fail('Only one variable can get a value at a time.');
      return { k: 'assign', target, op: op as AssignOp, value, start, end: this.previousEnd };
    }
    if (/^(\||&|\^|%|<<|>>)=$/.test(op)) {
      this.fail(`X++ has no ${op}. Only +=, -=, *= and /= exist.`);
    }
    if (['call', 'staticCall', 'methodCall', 'new', 'super', 'next'].includes(target.k)) {
      return { k: 'call', call: target, start, end: this.previousEnd };
    }
    if (this.is(';') || target.k !== 'name') {
      return this.fail('This line does nothing. A statement is an assignment or a call.', start, this.previousEnd);
    }
    return this.fail(`${this.describe()}, but after ${target.name} an = or a ( is expected.`);
  }

  private forLoop(): Stmt {
    const start = this.next().start;
    this.expect('(', 'after for');
    let init: Stmt | undefined;
    if (!this.is(';')) init = this.startsDeclaration() ? this.declaration() : this.simpleStatement();
    this.expect(';', 'after the start of the for loop');
    const test = this.is(';') ? undefined : this.expression();
    this.noAssignment();
    this.expect(';', 'after the condition of the for loop');
    const update = this.is(')') ? undefined : this.simpleStatement();
    this.expect(')', 'after the step of the for loop');
    const body = this.body('for');
    return { k: 'for', init, test, update, body, start, end: this.previousEnd };
  }

  private switchStatement(): Stmt {
    const start = this.next().start;
    const value = this.condition('switch');
    const open = this.expect('{', 'after switch (...)');
    const cases: SwitchCase[] = [];
    while (!this.is('}')) {
      if (this.token.kind === 'eof') {
        this.bag.add('syntax', 'This { has no closing }.', open.start, open.end);
        break;
      }
      const caseStart = this.token.start;
      const values: Expr[] = [];
      if (this.accept('default')) {
        // Conformance pK48: the real compiler refuses a default that is not the last part.
      } else if (this.accept('case')) {
        do values.push(this.expression());
        while (this.accept(','));
      } else {
        this.fail(`${this.describe()}, but inside a switch a case or default comes first.`);
      }
      this.expect(':', values.length ? 'after the value of the case' : 'after default');
      const caseEnd = this.previousEnd;
      if (cases.length && cases.at(-1)!.values.length === 0) {
        this.fail('default must be the last part of a switch.', cases.at(-1)!.start, cases.at(-1)!.end);
      }
      const body: Stmt[] = [];
      while (!this.is('case') && !this.is('default') && !this.is('}') && !this.atEnd()) {
        const from = this.at;
        const depth = this.depth;
        try {
          body.push(this.statement());
        } catch (e) {
          if (!(e instanceof Abandon)) throw e;
          this.depth = depth;
          this.skipStatement(from);
        }
      }
      cases.push({ values, body, start: caseStart, end: caseEnd });
    }
    this.accept('}');
    return { k: 'switch', value, cases, start, end: this.previousEnd };
  }

  // ---- tables

  /** Everything behind the word select. */
  private query(start: number): Query {
    const query: Query = { sources: [], forUpdate: false, pessimistic: false, reverse: false, noFetch: false, start, end: start };
    for (;;) {
      const { word } = this.token;
      // A variable can have the name of one of these words.
      const after = this.peek();
      const isOption = after.kind === 'id' ? !['where', 'join', 'order', 'group', 'index', 'exists', 'notexists', 'outer'].includes(after.word) || after.word === word : ['*', ':', '('].includes(after.word);
      if (!isOption) break;
      if (HINTS.has(word)) this.next();
      else if (Object.hasOwn(FIRST, word)) query.first = FIRST[this.next().word];
      else if (word === 'forupdate') query.forUpdate = Boolean(this.next());
      else if (word === 'pessimisticlock') query.forUpdate = query.pessimistic = Boolean(this.next());
      else if (word === 'reverse') query.reverse = Boolean(this.next());
      else if (word === 'nofetch') query.noFetch = Boolean(this.next());
      else if (word === 'crosscompany') {
        this.next();
        query.companies = this.accept(':') ? this.unary() : true;
      } else if (word === 'validtimestate') {
        this.next();
        this.expect('(', 'after validTimeState');
        query.validTime = [this.expression()];
        if (this.accept(',')) query.validTime.push(this.expression());
        this.expect(')', 'after the dates of validTimeState');
      }
      else break;
    }
    query.sources.push(this.source('inner'));
    while (JOINS.has(this.token.word)) {
      const { word } = this.token;
      if (word !== 'join') {
        this.next();
        if (!this.is('join')) this.fail(`${this.describe()}, but join belongs after ${word}.`);
      }
      this.next();
      // The reference allows the options of a select behind join too. Real code uses this one.
      const forUpdate = this.is('forupdate') && !JOINS.has(this.peek().word) && this.peek().word !== 'where' && Boolean(this.next());
      const source = this.source(word === 'join' ? 'inner' : (word as JoinKind));
      query.sources.push(forUpdate ? { ...source, forUpdate } : source);
    }
    query.end = this.previousEnd;
    return query;
  }

  /** The fields and the variable of one table, with its index, order by, group by and where. */
  private source(join: JoinKind): Source {
    const { start } = this.token;
    let fields: FieldRef[] | undefined;
    if (this.accept('*')) this.expect('from', 'after the *');
    else if (this.is('from')) this.next();
    else if (this.peek().word === 'from' || this.peek().word === ',' || (AGGREGATES.has(this.token.word) && this.peek().word === '(')) {
      fields = this.fieldList(true);
      this.expect('from', 'after the fields');
    }
    const name = this.name('a variable of a table');
    if (this.is('.') || this.is('(')) this.fail('Only the name of a variable belongs here.', name.start, this.token.end);
    const source: Source = { join, name: name.text, fields, order: [], group: [], start: name.start, end: name.end };
    for (;;) {
      if (this.is('index')) {
        this.next();
        this.accept('hint');
        const index = this.name('an index');
        source.index = { name: index.text, start: index.start, end: index.end };
      } else if (this.is('order') || this.is('group')) {
        const { word } = this.next();
        this.accept('by');
        source[word as 'order' | 'group'].push(...this.fieldList(false));
      } else break;
    }
    if (this.accept('where')) {
      source.where = this.expression();
      this.noAssignment();
    }
    if (this.is('order') || this.is('group') || this.is('index')) this.fail(`${this.token.text} belongs in front of where.`);
    if (this.is('having')) this.fail('X++ has no having.');
    if (this.is('where')) this.fail('There is one where already. Combine the conditions with &&.');
    source.end = name.end;
    if (start < source.start && fields) source.start = name.start;
    return source;
  }

  private fieldList(aggregates: boolean): FieldRef[] {
    const list: FieldRef[] = [];
    do {
      const { start, word } = this.token;
      if (AGGREGATES.has(word) && this.peek().word === '(') {
        if (!aggregates) this.fail(`${this.token.text} belongs between select and from.`);
        this.next();
        this.next();
        const field = this.name('a field');
        this.expect(')', 'after the field');
        list.push({ name: field.text, aggregate: word as Aggregate, start, end: this.previousEnd });
        continue;
      }
      let field = this.name('a field');
      let buffer: string | undefined;
      if (this.accept('.')) {
        buffer = field.text;
        field = this.name('a field');
      }
      const ref: FieldRef = { name: field.text, buffer, start, end: field.end };
      if (!aggregates && (this.is('asc') || this.is('desc'))) ref.desc = this.next().word === 'desc';
      list.push(ref);
    } while (this.accept(','));
    return list;
  }

  /** insert_recordset target (A, B) select A, B from source ... */
  private insertRecordset(start: number): Change {
    const name = this.name('a variable of a table');
    this.expect('(', 'before the fields');
    const fields = this.fieldList(false);
    this.expect(')', 'after the fields');
    if (!this.is('select')) this.fail(`${this.describe()}, but select belongs here.`);
    const query = this.query(this.next().start);
    return { kind: 'insert', query, target: { name: name.text, start: name.start, end: name.end }, fields, values: [], start, end: this.previousEnd };
  }

  /** update_recordset buffer setting A = 1 where ...   delete_from buffer where ... */
  private changeRecordset(start: number, kind: 'update' | 'delete'): Change {
    const fields: FieldRef[] = [];
    const values: Expr[] = [];
    const name = this.name('a variable of a table');
    if (kind === 'update') {
      this.expect('setting', 'after the variable');
      do {
        const field = this.name('a field');
        this.expect('=', 'after the field');
        fields.push({ name: field.text, start: field.start, end: field.end });
        values.push(this.expression());
      } while (this.accept(','));
    }
    const first: Source = { join: 'inner', name: name.text, order: [], group: [], start: name.start, end: name.end };
    if (this.accept('where')) {
      first.where = this.expression();
      this.noAssignment();
    }
    const query: Query = { sources: [first], forUpdate: false, pessimistic: false, reverse: false, noFetch: false, start, end: start };
    while (JOINS.has(this.token.word)) {
      const { word } = this.token;
      // Learn, "Delete data": inner joins aren't supported on delete_from.
      if (word === 'join' && kind === 'delete') this.fail('delete_from cannot use an inner join. Use exists join or notexists join.', this.token.start, this.token.end);
      if (word !== 'join') this.next();
      this.expect('join', `after ${word}`);
      query.sources.push(this.source(word === 'join' ? 'inner' : (word as JoinKind)));
    }
    query.end = this.previousEnd;
    return { kind, query, fields, values, start, end: this.previousEnd };
  }

  // ---- expressions

  private expression(): Expr {
    if (++this.depth > MAX_NESTING) this.fail('This expression is nested too deeply.');
    const test = this.binaryLevel(0);
    if (!this.is('?')) {
      this.depth--;
      return test;
    }
    this.next();
    const yes = this.expression();
    this.expect(':', 'between the two values of ? :');
    const no = this.expression();
    this.depth--;
    return { k: 'conditional', test, yes, no, start: test.start, end: no.end };
  }

  private binaryLevel(level: number): Expr {
    if (level === 4) return this.unary();
    const operators = [LOGICAL, RELATIONAL, ADDITIVE, MULTIPLICATIVE][level];
    let left = this.binaryLevel(level + 1);
    while (operators.has(this.token.word)) {
      const sign = this.next();
      this.foreignComparison(sign);
      const op = sign.word as BinaryOp;
      const right = (op === 'is' || op === 'as') && this.typeLength() > 1 ? this.typeName() : this.binaryLevel(level + 1);
      left = { k: 'binary', op, left, right, start: left.start, end: right.end };
      if (operators === RELATIONAL && RELATIONAL.has(this.token.word)) {
        this.fail('Two comparisons in a row need parentheses, such as (a < b) == true.');
      }
    }
    return left;
  }

  private unary(): Expr {
    const t = this.token;
    if (t.word === '-' || t.word === '~' || t.word === '!') {
      this.next();
      if (++this.depth > MAX_NESTING) this.fail('This expression is nested too deeply.');
      const x = this.unary();
      this.depth--;
      return { k: 'unary', op: t.word, x, start: t.start, end: x.end };
    }
    return this.postfix();
  }

  private typeName(): Expr {
    const ref = this.typeRef();
    return { k: 'typeName', ref, start: ref.start, end: ref.end };
  }

  private args(): Expr[] {
    const args: Expr[] = [];
    this.expect('(', 'before the values of the call');
    if (this.accept(')')) return args;
    do {
      const { start } = this.token;
      if (this.is('byref') && this.peek().kind === 'id') {
        this.next();
        const x = this.unary();
        args.push({ k: 'byref', x, start, end: x.end });
      } else args.push(this.expression());
    }
    while (this.accept(','));
    this.expect(')', 'after the values of the call');
    return args;
  }

  private postfix(): Expr {
    let x = this.primary();
    for (;;) {
      if (this.is('.')) {
        // Conformance pI60: "Invalid token '.'"
        if (x.k === 'index') this.fail('A point cannot follow an element of an array. Put the element into a variable first.');
        this.next();
        if (this.accept('(')) {
          const id = this.expression();
          this.expect(')', 'after the number of the field');
          x = { k: 'fieldById', x, id, start: x.start, end: this.previousEnd };
          continue;
        }
        const name = this.token;
        if (name.kind !== 'id') this.fail(`${this.describe()}, but a name belongs after the point.`);
        this.next();
        this.noGenericMethod(name);
        if (this.is('(')) {
          const args = this.args();
          x = { k: 'methodCall', x, name: name.text, nameStart: name.start, nameEnd: name.end, args, start: x.start, end: this.previousEnd };
        } else {
          x = { k: 'member', x, name: name.text, nameStart: name.start, start: x.start, end: name.end };
        }
      } else if (this.is('[')) {
        this.next();
        const index = this.expression();
        this.expect(']', 'after the number of the element');
        x = { k: 'index', x, index, start: x.start, end: this.previousEnd };
      } else {
        return x;
      }
    }
  }

  /** Conformance pB88. */
  private noGenericMethod(name: Token): void {
    if (!this.is('<')) return;
    const end = this.argumentsLength(0);
    if (end && this.peek(end).word === '(') this.fail(`${name.text} is a generic method, and X++ cannot call these.`, name.start, this.peek(end - 1).end);
  }

  private primary(): Expr {
    const t = this.token;
    const { start, end } = t;
    switch (t.kind) {
      case 'int':
        this.next();
        return { k: 'int', value: t.value as number, start, end };
      case 'int64':
        this.next();
        return { k: 'int64', value: t.value as bigint, start, end };
      case 'real':
        this.next();
        return { k: 'real', value: t.value as Dec, start, end };
      case 'str':
        this.next();
        return { k: 'str', value: t.text, start, end };
      case 'date':
      case 'datetime':
        this.next();
        return { k: t.kind, value: t.value as number, start, end };
      case 'broken':
        throw new Abandon();
      case 'op':
        if (this.accept('(')) {
          if (this.is('select')) {
            const from = this.next().start;
            const query = this.query(from);
            this.expect(')', 'after this select');
            // Learn, "Select statements as expressions": only one table, and no join.
            const second = query.sources[1];
            if (second) this.bag.add('syntax', 'A select inside of an expression reads one table, so it has no join.', second.start, second.end);
            return { k: 'selectExpr', query, start, end: this.previousEnd };
          }
          const inner = this.expression();
          this.noAssignment();
          this.expect(')', 'to close the (');
          return inner;
        }
        if (this.accept('[')) {
          const items: Expr[] = [];
          if (!this.is(']')) {
            do items.push(this.expression());
            while (this.accept(','));
          }
          this.expect(']', 'after the last value of the container');
          return { k: 'container', items, start, end: this.previousEnd };
        }
        if (t.word === '{') this.fail('An array gets its values one by one, as in a[1] = 5; and a[2] = 7; while a container takes them together, as in [5, 7].');
        if (t.word === '++' || t.word === '--') this.fail(`${t.word} is a statement of its own, not part of an expression.`);
        break;
      case 'id':
        return this.nameExpression(t);
    }
    return this.fail(`${this.describe()}, but a value belongs here.`);
  }

  private eventHandler(): Expr {
    const { start } = this.next();
    this.next();
    const x = this.postfix();
    this.expect(')', 'after the name of the method');
    const end = this.previousEnd;
    if (x.k === 'member') return { k: 'handler', x: x.x, name: x.name, nameStart: x.nameStart, start, end };
    if (x.k === 'staticMember') return { k: 'handler', cls: x.cls, name: x.name, nameStart: x.nameStart, start, end };
    return this.fail('eventhandler needs the name of a method without ( ), such as this.changed or Shop::changed.', x.start, x.end);
  }

  private nameExpression(t: Token): Expr {
    const { start } = t;
    if (t.word === 'true' || t.word === 'false') {
      this.next();
      return { k: 'bool', value: t.word === 'true', start, end: t.end };
    }
    if (t.word === 'null') {
      this.next();
      return { k: 'null', start, end: t.end };
    }
    if (t.word === 'new') {
      this.next();
      if (this.token.kind !== 'id' || RESERVED.has(this.token.word)) this.name('a class');
      const ref = this.typeRef();
      const sizes: Expr[] = [];
      if (this.is('[')) {
        this.next();
        do sizes.push(this.expression());
        while (this.accept(','));
        this.expect(']', 'after the size of the array');
        const more = this.arrayRef({ ...ref, ranks: undefined }).ranks ?? [];
        ref.ranks = [sizes.length, ...more];
        ref.end = this.previousEnd;
        if (!this.is('(')) this.fail('X++ needs ( ) behind the size of a .NET array: new System.String[2]().', start, this.previousEnd);
      }
      const args = this.args();
      return { k: 'new', cls: ref.name, ref: isNetName(ref) ? ref : undefined, sizes: sizes.length ? sizes : undefined, args, start, end: this.previousEnd };
    }
    if (t.word === 'this') {
      this.next();
      return { k: 'this', start, end: t.end };
    }
    if (t.word === 'super') {
      this.next();
      if (!this.is('(')) this.fail('super needs ( ), such as super();');
      const args = this.args();
      return { k: 'super', args, start, end: this.previousEnd };
    }
    if (t.word === 'select') this.fail('A select that gives a value stands in ( ), such as (select CustTable).Name.');
    if (t.word === 'next' && this.peek().kind === 'id' && this.peek(2).word === '(') {
      this.next();
      const name = this.next();
      const args = this.args();
      return { k: 'next', name: name.text, nameStart: name.start, args, start, end: this.previousEnd };
    }
    if (t.word === 'eventhandler' && this.peek().word === '(') return this.eventHandler();
    if (RESERVED.has(t.word) && !(PRIMITIVE_TYPES.includes(t.word) && this.peek().word === '::')) {
      this.fail(`${this.describe()}, but a value belongs here.`);
    }
    const length = this.typeLength();
    const ref = length > 1 && this.peek(length).word === '::' ? this.typeRef() : undefined;
    if (!ref) this.next();
    if (this.accept('::')) {
      const name = this.token;
      const cls = ref?.name ?? t.text;
      if (name.kind !== 'id') this.fail(`${this.describe()}, but a name belongs after ::.`);
      this.next();
      this.noGenericMethod(name);
      if (this.is('(')) {
        const args = this.args();
        return {
          k: 'staticCall', cls, ref, name: name.text, nameStart: name.start, nameEnd: name.end, args, start, end: this.previousEnd,
        };
      }
      return { k: 'staticMember', cls, ref, name: name.text, nameStart: name.start, start, end: name.end };
    }
    if (this.is('(')) {
      const args = this.args();
      return { k: 'call', name: t.text, nameEnd: t.end, args, start, end: this.previousEnd };
    }
    return { k: 'name', name: t.text, start, end: t.end };
  }
}
