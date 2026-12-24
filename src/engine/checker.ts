// Checks names and types, and writes what it finds into the syntax tree for the code generator.

import { BUILTINS, builtinIndex } from './builtins.ts';
import type { BinaryOp, ClassDecl, Expr, FileAst, MethodDecl, Parameter, Stmt, TypeRef } from './ast.ts';
import type { DiagnosticBag } from './source.ts';
import { aType, BOOLEAN, ERROR, INT, INT64, isNumber, isWhole, REAL, STR, typeName, VOID, type Type } from './types.ts';
import { runtimeFunctionName } from './words.ts';

export interface ClassSymbol {
  name: string;
  file: string;
  decl: ClassDecl;
  methods: Map<string, MethodDecl>;
}

/** A variable and the part of the text where it can be used. The editor suggests from this. */
export interface LocalInfo {
  name: string;
  type: Type;
  start: number;
  end: number;
}

export interface FileUnit {
  id: string;
  name: string;
  ast: FileAst;
  bag: DiagnosticBag;
  locals: LocalInfo[];
  /** Ids of the files whose classes this file uses. */
  uses: Set<string>;
}

export interface ProjectSymbols {
  units: FileUnit[];
  classes: Map<string, ClassSymbol>;
  /** All methods. The position is the number the VM calls them by. */
  methods: { method: MethodDecl; unit: FileUnit; owner?: ClassDecl }[];
}

export function checkProject(units: FileUnit[]): ProjectSymbols {
  const symbols: ProjectSymbols = { units, classes: new Map(), methods: [] };

  for (const unit of units) {
    for (const decl of unit.ast.classes) {
      const key = decl.name.toLowerCase();
      const existing = symbols.classes.get(key);
      if (existing) {
        const where = existing.file === unit.id ? 'this file' : units.find((u) => u.id === existing.file)!.name;
        unit.bag.add('name', `The class ${decl.name} already exists in ${where}.`, decl.nameStart, decl.nameEnd);
        continue;
      }
      const methods = new Map<string, MethodDecl>();
      for (const method of decl.methods) {
        const name = method.name.toLowerCase();
        if (methods.has(name)) {
          unit.bag.add('name', `The class ${decl.name} already has a method ${method.name}.`, method.nameStart, method.nameEnd);
        } else {
          methods.set(name, method);
        }
      }
      symbols.classes.set(key, { name: decl.name, file: unit.id, decl, methods });
    }
  }

  // Signatures first: a method can call one that comes later or is in another file.
  const checkers = units.map((unit) => new FileChecker(unit, symbols));
  for (const checker of checkers) checker.signatures();
  for (const checker of checkers) checker.bodies();
  return symbols;
}

interface Local {
  name: string;
  slot: number;
  type: Type;
  info: LocalInfo;
}

const PRIMITIVES: Record<string, Type> = { int: INT, int64: INT64, real: REAL, str: STR, boolean: BOOLEAN };
const LATER_PRIMITIVES = new Set(['anytype', 'container', 'date', 'guid', 'timeofday', 'utcdatetime']);
const SYSTEM_VARIABLES = new Set(['appl', 'infolog', 'classfactory', 'xsession']);

class FileChecker {
  private readonly unit: FileUnit;
  private readonly bag: DiagnosticBag;
  private readonly symbols: ProjectSymbols;

  private method!: MethodDecl;
  private owner: ClassDecl | undefined;
  private scopes: Local[][] = [];
  private loops = 0;
  private switches = 0;

  constructor(unit: FileUnit, symbols: ProjectSymbols) {
    this.unit = unit;
    this.bag = unit.bag;
    this.symbols = symbols;
  }

  signatures(): void {
    for (const cls of this.unit.ast.classes) for (const method of cls.methods) this.signature(method, cls);
    if (this.unit.ast.loose) this.signature(this.unit.ast.loose);
  }

  private signature(method: MethodDecl, owner?: ClassDecl): void {
    const returns = method.returns.name.toLowerCase() === 'void' ? VOID : this.resolve(method.returns);
    method.info = {
      index: this.symbols.methods.length,
      returns,
      params: method.params.map((p) => this.resolve(p.type)),
      slots: [],
    };
    this.symbols.methods.push({ method, unit: this.unit, owner });
  }

  bodies(): void {
    for (const cls of this.unit.ast.classes) for (const method of cls.methods) this.body(method, cls);
    if (this.unit.ast.loose) this.body(this.unit.ast.loose);
  }

  private body(method: MethodDecl, owner?: ClassDecl): void {
    this.method = method;
    this.owner = owner;
    this.scopes = [[]];
    this.loops = this.switches = 0;
    method.params.forEach((p, i) => {
      if (p.init) p.init = this.assignable(this.constant(p), method.info!.params[i], `The parameter ${p.name} is`);
      this.addLocal(p.name, method.info!.params[i], p.start, p.end, method.end);
    });
    this.statements(method.body, method.end);
  }

  private constant(p: Parameter): Expr {
    const init = p.init!;
    const literal = init.k === 'unary' && init.op === '-' ? init.x : init;
    if (!['int', 'int64', 'real', 'str', 'bool'].includes(literal.k)) {
      this.bag.unsupported('default values that are not a plain value', init.start, init.end);
    }
    return this.expr(init);
  }

  // ---- types and names

  private resolve(ref: TypeRef): Type {
    const word = ref.name.toLowerCase();
    if (word in PRIMITIVES) return word === 'str' && ref.length ? { k: 'str', length: ref.length } : PRIMITIVES[word];
    if (LATER_PRIMITIVES.has(word)) {
      this.bag.unsupported(`the type ${word}`, ref.start, ref.end);
      return ERROR;
    }
    if (word === 'void') {
      this.bag.add('type', 'void is only for a method that returns nothing.', ref.start, ref.end);
      return ERROR;
    }
    if (word === 'args') return { k: 'class', name: 'Args' };
    const cls = this.symbols.classes.get(word);
    if (cls) {
      this.unit.uses.add(cls.file);
      this.bag.unsupported(`objects (a variable of type ${cls.name})`, ref.start, ref.end);
      return ERROR;
    }
    this.unknown(`type ${ref.name}`, ref.start, ref.end);
    return ERROR;
  }

  private unknown(what: string, start: number, end: number): void {
    this.bag.add(
      'unknown',
      `The ${what} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.`,
      start,
      end,
    );
  }

  private find(name: string): Local | undefined {
    const key = name.toLowerCase();
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const local = this.scopes[i].find((l) => l.name === key);
      if (local) return local;
    }
    return undefined;
  }

  private addLocal(name: string, type: Type, start: number, end: number, scopeEnd: number): number {
    // Conformance pG48: a variable cannot have the name of one in an outer block.
    if (this.find(name)) {
      this.bag.add('name', `There is already a variable ${name} here. Choose another name.`, start, end);
    } else if (SYSTEM_VARIABLES.has(name.toLowerCase())) {
      this.bag.add('name', `${name} is a variable of the system. Choose another name.`, start, end);
    }
    const info = { name, type, start: end, end: scopeEnd };
    this.unit.locals.push(info);
    const slot = this.slot(name, type);
    this.scopes.at(-1)!.push({ name: name.toLowerCase(), slot, type, info });
    return slot;
  }

  private slot(name: string, type: Type): number {
    const { slots } = this.method.info!;
    slots.push({ name, type });
    return slots.length - 1;
  }

  // ---- statements

  private statements(list: Stmt[], end: number): void {
    for (const statement of list) this.statement(statement, end);
  }

  private scoped(end: number, run: (end: number) => void): void {
    this.scopes.push([]);
    run(end);
    this.scopes.pop();
  }

  private statement(s: Stmt, scopeEnd: number): void {
    switch (s.k) {
      case 'empty':
        return;
      case 'block':
        return this.scoped(s.end, (end) => this.statements(s.body, end));
      case 'declare':
        return this.declaration(s, scopeEnd);
      case 'assign':
        return this.assignment(s);
      case 'step': {
        const type = this.target(s.target);
        if (type.k !== 'error' && !isWhole(type)) {
          if (type.k === 'real') this.bag.unsupported('++ and -- on a real', s.start, s.end);
          else this.bag.add('type', `++ and -- need a number, but this is ${aType(type)}.`, s.start, s.end);
        }
        return;
      }
      case 'call':
        s.call = this.expr(s.call);
        return;
      case 'if':
        s.test = this.condition(s.test);
        this.scoped(s.yes.end, (end) => this.statement(s.yes, end));
        if (s.no) this.scoped(s.no.end, (end) => this.statement(s.no!, end));
        return;
      case 'while':
        s.test = this.condition(s.test);
        return this.loop(s.body);
      case 'doWhile':
        this.loop(s.body);
        s.test = this.condition(s.test);
        return;
      case 'for':
        return this.scoped(s.end, (end) => {
          if (s.init) this.statement(s.init, end);
          if (s.test) s.test = this.condition(s.test);
          if (s.update) this.statement(s.update, end);
          this.loop(s.body);
        });
      case 'switch': {
        s.value = this.value(s.value);
        const type = s.value.type!;
        s.slot = this.slot('', type);
        this.switches++;
        for (const part of s.cases) {
          part.values = part.values.map((v) => {
            const value = this.value(v);
            const common = this.comparable(type, value.type!, '==', v);
            if (common && typeName(common) !== typeName(type) && !(common.k === 'str' && type.k === 'str')) {
              this.bag.unsupported(`${aType(value.type!)} in a switch over ${aType(type)}`, v.start, v.end);
            }
            return common ? this.convert(value, common) : value;
          });
        }
        this.scoped(s.end, (end) => {
          for (const part of s.cases) this.statements(part.body, end);
        });
        this.switches--;
        return;
      }
      case 'break':
        if (!this.loops && !this.switches) this.bag.add('syntax', 'break belongs inside a loop or a switch.', s.start, s.end);
        return;
      case 'continue':
        if (!this.loops) this.bag.add('syntax', 'continue belongs inside a loop.', s.start, s.end);
        return;
      case 'return': {
        const { returns } = this.method.info!;
        if (returns.k === 'void') {
          if (s.value) {
            s.value = this.value(s.value);
            const what = this.method.name ? `The method ${this.method.name} is void, so it` : 'Code without a method';
            this.bag.add('type', `${what} cannot return a value.`, s.start, s.end);
          }
        } else if (!s.value) {
          this.bag.add('type', `This method must return ${aType(returns)}.`, s.start, s.end);
        } else {
          s.value = this.assignable(this.value(s.value), returns, 'The method returns');
        }
        return;
      }
    }
  }

  private loop(body: Stmt): void {
    this.loops++;
    this.scoped(body.end, (end) => this.statement(body, end));
    this.loops--;
  }

  private declaration(s: Extract<Stmt, { k: 'declare' }>, scopeEnd: number): void {
    const inferred = s.type.name.toLowerCase() === 'var';
    const type = inferred ? ERROR : this.resolve(s.type);
    for (const v of s.vars) {
      let own = type;
      if (v.init) {
        v.init = this.value(v.init);
        if (inferred) own = v.init.type!.k === 'str' ? STR : v.init.type!;
        else v.init = this.assignable(v.init, type, `The variable ${v.name} is`);
      } else if (inferred) {
        this.bag.add('type', `var needs a value, so that the type of ${v.name} is known.`, v.start, v.end);
      }
      v.type = own;
      v.slot = this.addLocal(v.name, own, v.start, v.end, scopeEnd);
    }
  }

  private assignment(s: Extract<Stmt, { k: 'assign' }>): void {
    const type = this.target(s.target);
    const value = this.value(s.value);
    s.value = value;
    if (type.k === 'error' || value.type!.k === 'error') return;
    if (s.op === '=') {
      s.value = this.assignable(value, type, 'This variable is');
      return;
    }
    if (isWhole(type) && value.type!.k === 'real') {
      this.bag.unsupported(`${s.op} with a real on an ${type.k}. Write x = x ${s.op[0]} y`, s.start, s.end);
      return;
    }
    // x += y is x = x + y. The target is a plain variable, so reading it twice is safe.
    const left: Expr = { ...s.target };
    const sum = this.binary({ k: 'binary', op: s.op[0] as BinaryOp, left, right: value, start: s.start, end: s.end });
    s.value = this.assignable(sum, type, 'This variable is');
  }

  /** The type of something that gets a value. */
  private target(e: Expr): Type {
    if (e.k === 'name') return this.expr(e).type!;
    if (e.k === 'index') this.bag.unsupported('arrays', e.start, e.end);
    else if (e.k === 'member') this.bag.unsupported('fields of an object', e.start, e.end);
    else this.bag.add('syntax', 'Only a variable can get a value.', e.start, e.end);
    e.type = ERROR;
    return ERROR;
  }

  // ---- values

  /** Checks an expression whose value is used. */
  private value(e: Expr): Expr {
    const checked = this.expr(e);
    if (checked.type!.k === 'void') {
      this.bag.add('type', 'This method returns nothing, so there is no value to use.', e.start, e.end);
      checked.type = ERROR;
    } else if (checked.type!.k === 'unsupported') {
      this.bag.unsupported((checked.type as { feature: string }).feature, e.start, e.end);
      checked.type = ERROR;
    }
    return checked;
  }

  private convert(x: Expr, type: Type): Expr {
    if (x.type!.k === type.k && !(type.k === 'str' && type.length)) return x;
    return { k: 'convert', x, type, start: x.start, end: x.end };
  }

  /**
   * Makes a value fit a variable, parameter or result of the given type.
   * "what" starts the message, up to the type: "The variable total is".
   */
  private assignable(x: Expr, type: Type, what: string): Expr {
    const from = x.type!;
    if (from.k === 'error' || type.k === 'error') return x;
    if (from.k === type.k) {
      if (from.k === 'class') return x;
      return this.convert(x, type);
    }
    if (isNumber(from) && (isNumber(type) || type.k === 'boolean')) return this.convert(x, type);
    if (from.k === 'boolean' && isNumber(type)) {
      this.bag.unsupported(`a boolean as the value of ${aType(type)}`, x.start, x.end);
      return x;
    }
    if (type.k === 'boolean' || type.k === 'class' || from.k === 'class') {
      this.bag.unsupported(`${aType(from)} as the value of ${aType(type)}`, x.start, x.end);
      return x;
    }
    let hint = '';
    if (type.k === 'str') {
      hint = from.k === 'int' ? ' Use int2Str or strFmt.' : from.k === 'int64' ? ' Use int642Str or strFmt.' : ' Use strFmt.';
    }
    this.bag.add('type', `${what} ${aType(type)}, but this value is ${aType(from)}.${hint}`, x.start, x.end);
    return x;
  }

  private condition(e: Expr): Expr {
    return this.truth(this.value(e));
  }

  /** 0 and an empty text are false (conformance pA23). */
  private truth(x: Expr): Expr {
    const type = x.type!;
    if (type.k === 'error' || type.k === 'boolean') return x;
    if (isNumber(type) || type.k === 'str') return this.convert(x, BOOLEAN);
    this.bag.unsupported(`${aType(type)} as a condition`, x.start, x.end);
    return x;
  }

  /** The type in which two values are compared, or nothing after an error. */
  private comparable(a: Type, b: Type, op: string, at: Expr): Type | undefined {
    if (a.k === 'error' || b.k === 'error') return undefined;
    if (isNumber(a) && isNumber(b)) return a.k === 'real' || b.k === 'real' ? REAL : a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
    if (a.k === 'str' && b.k === 'str') return STR;
    if (a.k === 'boolean' && b.k === 'boolean' && (op === '==' || op === '!=')) return BOOLEAN;
    if ((a.k === 'str') !== (b.k === 'str') && (isNumber(a) || isNumber(b))) {
      this.bag.add('type', `This compares ${aType(a)} with ${aType(b)}. That does not work.`, at.start, at.end);
    } else {
      this.bag.unsupported(`${op} between ${aType(a)} and ${aType(b)}`, at.start, at.end);
    }
    return undefined;
  }

  private expr(e: Expr): Expr {
    switch (e.k) {
      case 'int':
        e.type = INT;
        return e;
      case 'int64':
        e.type = INT64;
        return e;
      case 'real':
        e.type = REAL;
        return e;
      case 'str':
        e.type = STR;
        return e;
      case 'bool':
        e.type = BOOLEAN;
        return e;
      case 'name': {
        const local = this.find(e.name);
        if (local) {
          e.slot = local.slot;
          e.type = local.type;
        } else {
          e.type = ERROR;
          if (SYSTEM_VARIABLES.has(e.name.toLowerCase())) this.bag.unsupported(e.name, e.start, e.end);
          else this.bag.add('name', `There is no variable ${e.name} here. Declare it first, such as int ${e.name};`, e.start, e.end);
        }
        return e;
      }
      case 'unary':
        return this.unary(e);
      case 'binary':
        e.left = this.value(e.left);
        e.right = this.value(e.right);
        return this.binary(e);
      case 'conditional': {
        e.test = this.condition(e.test);
        e.yes = this.value(e.yes);
        e.no = this.value(e.no);
        const [a, b] = [e.yes.type!, e.no.type!];
        e.type = a.k === 'error' ? b : a;
        if (a.k === 'str') e.type = STR;
        if (a.k !== b.k && a.k !== 'error' && b.k !== 'error') {
          this.bag.unsupported(`? : with ${aType(a)} and ${aType(b)}`, e.start, e.end);
          e.type = ERROR;
        }
        return e;
      }
      case 'call':
        return this.call(e);
      case 'staticCall':
        return this.staticCall(e);
      case 'convert':
        return e;
      case 'null':
        this.bag.unsupported('null', e.start, e.end);
        break;
      case 'staticMember':
        this.bag.unsupported(`enums (${e.cls}::${e.name})`, e.start, e.end);
        break;
      case 'member':
        this.value(e.x);
        this.bag.unsupported(`fields of an object (${e.name})`, e.start, e.end);
        break;
      case 'methodCall':
        e.args = e.args.map((a) => this.value(a));
        if (this.value(e.x).type!.k !== 'error') this.bag.unsupported(`methods of an object (${e.name})`, e.start, e.end);
        break;
      case 'new':
        e.args = e.args.map((a) => this.value(a));
        this.bag.unsupported(`objects (new ${e.cls})`, e.start, e.end);
        break;
      case 'container':
        this.bag.unsupported('containers', e.start, e.end);
        break;
      case 'index':
        this.bag.unsupported('arrays', e.start, e.end);
        break;
    }
    e.type = ERROR;
    return e;
  }

  private unary(e: Extract<Expr, { k: 'unary' }>): Expr {
    e.x = this.value(e.x);
    const type = e.x.type!;
    if (e.op === '!') {
      e.x = this.truth(e.x);
      e.type = BOOLEAN;
      return e;
    }
    e.type = type;
    if (type.k === 'error') return e;
    if (e.op === '-' ? !isNumber(type) : !isWhole(type)) {
      if (type.k === 'boolean') this.bag.unsupported(`${e.op} on a boolean`, e.start, e.end);
      else this.bag.add('type', `${e.op} needs a number, but this is ${aType(type)}.`, e.start, e.end);
      e.type = ERROR;
    }
    return e;
  }

  /** The operands are checked already. */
  private binary(e: Extract<Expr, { k: 'binary' }>): Expr {
    const { op } = e;
    const a = e.left.type!;
    const b = e.right.type!;

    if (op === '&&' || op === '||') {
      e.left = this.truth(e.left);
      e.right = this.truth(e.right);
      e.type = BOOLEAN;
      return e;
    }
    if (op === 'like' || op === 'as' || op === 'is') {
      this.bag.unsupported(op, e.start, e.end);
      e.type = BOOLEAN;
      return e;
    }
    if (op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
      const type = this.comparable(a, b, op, e);
      if (type) {
        e.left = this.convert(e.left, type);
        e.right = this.convert(e.right, type);
      }
      e.type = BOOLEAN;
      return e;
    }

    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') return e;
    if (op === '+' && a.k === 'str' && b.k === 'str') {
      e.type = STR;
      return e;
    }
    if (!isNumber(a) || !isNumber(b)) {
      if (a.k === 'str' || b.k === 'str') {
        const hint = op === '+' ? ' Use strFmt to put a value into a text.' : '';
        this.bag.add('type', `${op} does not work between ${aType(a)} and ${aType(b)}.${hint}`, e.start, e.end);
      } else {
        this.bag.unsupported(`${op} between ${aType(a)} and ${aType(b)}`, e.start, e.end);
      }
      return e;
    }
    const whole: Type = a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
    const real = a.k === 'real' || b.k === 'real';
    let type: Type = real ? REAL : whole;
    if (op === '/') {
      type = REAL;
    } else if (real && op !== '+' && op !== '-' && op !== '*') {
      this.bag.unsupported(`${op} with a real`, e.start, e.end);
      return e;
    }
    if (op === '<<' || op === '>>') {
      type = a;
      e.right = this.convert(e.right, INT);
    } else {
      e.right = this.convert(e.right, type);
    }
    e.left = this.convert(e.left, type);
    e.type = type;
    return e;
  }

  private call(e: Extract<Expr, { k: 'call' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    const index = builtinIndex(e.name);
    if (index === undefined) {
      e.type = ERROR;
      const known = runtimeFunctionName(e.name);
      const own = this.owner && this.symbols.classes.get(this.owner.name.toLowerCase())?.methods.get(e.name.toLowerCase());
      if (known) this.bag.unsupported(`the function ${known}`, e.start, e.nameEnd);
      else if (own) this.bag.add('name', `Write ${this.owner!.name}::${own.name}(...) to call this static method.`, e.start, e.nameEnd);
      else this.unknown(`function ${e.name}`, e.start, e.nameEnd);
      return e;
    }
    const builtin = BUILTINS[index];
    e.type = builtin.returns;
    if (e.args.length < builtin.params.length || (!builtin.variadic && e.args.length > builtin.params.length)) {
      this.wrongCount(builtin.name, builtin.params.length, builtin.params.length, e.args.length, e);
      return e;
    }
    e.args = e.args.map((a, i) => {
      const parameter = builtin.params[i];
      return parameter?.type ? this.assignable(a, parameter.type, `${builtin.name} needs`) : a;
    });
    for (const a of e.args.slice(builtin.params.length)) {
      if (a.type!.k === 'class') this.bag.unsupported('an object in strFmt', a.start, a.end);
    }
    return e;
  }

  private staticCall(e: Extract<Expr, { k: 'staticCall' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    const cls = this.symbols.classes.get(e.cls.toLowerCase());
    if (!cls) {
      this.unknown(`class ${e.cls}`, e.start, e.start + e.cls.length);
      return e;
    }
    this.unit.uses.add(cls.file);
    const method = cls.methods.get(e.name.toLowerCase());
    if (!method) {
      this.bag.add('name', `The class ${cls.name} has no static method ${e.name}.`, e.nameStart, e.nameEnd);
      return e;
    }
    if (method.modifiers.includes('private') && this.owner?.name.toLowerCase() !== cls.name.toLowerCase()) {
      this.bag.add('name', `${cls.name}::${method.name} is private, so only ${cls.name} can call it.`, e.nameStart, e.nameEnd);
    }
    if (method.modifiers.includes('protected') && this.owner?.name.toLowerCase() !== cls.name.toLowerCase()) {
      this.bag.add('name', `${cls.name}::${method.name} is protected, so only ${cls.name} can call it.`, e.nameStart, e.nameEnd);
    }
    const required = method.params.filter((p) => !p.init).length;
    if (e.args.length < required || e.args.length > method.params.length) {
      this.wrongCount(`${cls.name}::${method.name}`, required, method.params.length, e.args.length, e);
      return e;
    }
    e.args = e.args.map((a, i) => this.assignable(a, method.info!.params[i], `The parameter ${method.params[i].name} is`));
    e.method = method;
    e.type = method.info!.returns;
    return e;
  }

  private wrongCount(name: string, least: number, most: number, got: number, at: Expr): void {
    const wanted = least === most ? `${least}` : `${least} to ${most}`;
    this.bag.add('type', `${name} needs ${wanted} ${most === 1 ? 'value' : 'values'}, but gets ${got}.`, at.start, at.end);
  }
}
