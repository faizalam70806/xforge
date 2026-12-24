// Checks names and types, and writes what it finds into the syntax tree for the code generator.

import { BUILTINS, builtinIndex, memberIndex, SYSTEM_CLASSES, SYSTEM_OBJECTS, type Builtin } from './builtins.ts';
import type { BinaryOp, CatchBlock, ClassDecl, Expr, FieldDecl, FileAst, MethodDecl, Stmt, TypeRef, Variable } from './ast.ts';
import { findElement, SYSTEM_ENUMS, type EnumInfo } from './enums.ts';
import type { DiagnosticBag } from './source.ts';
import {
  ANYTYPE, aType, BOOLEAN, CONTAINER, DATE, ERROR, EXTENDED_TYPES, GUID, INT, INT64, isNumber, isWhole, NULL, REAL, sameType, STR,
  typeName, UTCDATETIME, VOID, type Type,
} from './types.ts';
import { runtimeFunctionName } from './words.ts';

export interface FieldSymbol {
  name: string;
  owner: string;
  decl: FieldDecl;
  type: Type;
  isStatic: boolean;
  isConst: boolean;
  /** Position in the object, or in the static fields of the program. */
  index: number;
}

export interface ClassSymbol {
  name: string;
  file: string;
  decl: ClassDecl;
  /** Position in the class table of the program. */
  index: number;
  methods: Map<string, MethodDecl>;
  fields: Map<string, FieldSymbol>;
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
  /** Set for an enum file. */
  enum?: EnumInfo;
  bag: DiagnosticBag;
  locals: LocalInfo[];
  /** Ids of the files whose classes and enums this file uses. */
  uses: Set<string>;
}

export interface MethodEntry {
  method: MethodDecl;
  unit: FileUnit;
  owner?: ClassDecl;
}

export interface ProjectSymbols {
  units: FileUnit[];
  classes: Map<string, ClassSymbol>;
  enums: Map<string, EnumInfo>;
  statics: FieldSymbol[];
  /** All methods. The position is the number the VM calls them by. */
  methods: MethodEntry[];
}

export function checkProject(units: FileUnit[]): ProjectSymbols {
  const symbols: ProjectSymbols = {
    units,
    classes: new Map(),
    enums: new Map(SYSTEM_ENUMS.map((e) => [e.name.toLowerCase(), e])),
    statics: [],
    methods: [],
  };
  const taken = (key: string, unit: FileUnit): string | undefined => {
    const file = symbols.classes.get(key)?.file ?? symbols.enums.get(key)?.file;
    if (file) return file === unit.id ? 'this file' : units.find((u) => u.id === file)!.name;
    if (symbols.enums.has(key) || SYSTEM_CLASSES.has(key)) return 'Dynamics 365';
    return undefined;
  };

  for (const unit of units) {
    if (unit.enum) {
      const key = unit.enum.name.toLowerCase();
      const where = taken(key, unit);
      if (where) unit.bag.add('name', `The name ${unit.enum.name} already exists in ${where}.`, 0, 1);
      else symbols.enums.set(key, unit.enum);
    }
  }
  for (const unit of units) {
    for (const decl of unit.ast.classes) {
      const key = decl.name.toLowerCase();
      const where = taken(key, unit);
      if (where) {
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
      symbols.classes.set(key, { name: decl.name, file: unit.id, decl, index: symbols.classes.size, methods, fields: new Map() });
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
  /** The method whose frame holds the variable: a local function also sees those around it. */
  method: MethodDecl;
  isConst: boolean;
}

interface LocalFunction {
  name: string;
  method: MethodDecl;
}

interface Scope {
  locals: Local[];
  functions: LocalFunction[];
}

interface TryContext {
  phase: 'body' | 'catch';
  hasFinally: boolean;
}

/** What can be left from a place in a method. */
interface Context {
  loops: number;
  switches: number;
  tries: TryContext[];
  inFinally: boolean;
}

const newContext = (inFinally = false): Context => ({ loops: 0, switches: 0, tries: [], inFinally });

const PRIMITIVES: Record<string, Type> = {
  int: INT, int64: INT64, real: REAL, str: STR, boolean: BOOLEAN, date: DATE, utcdatetime: UTCDATETIME, guid: GUID,
  container: CONTAINER, anytype: ANYTYPE,
  // timeOfDay counts the seconds since midnight and works like an int (conformance pF21).
  timeofday: INT,
};

const ORDER = new Set<BinaryOp>(['<', '<=', '>', '>=']);
const EQUALITY = new Set<BinaryOp>(['==', '!=']);

/** A value that is known before the program runs: a literal, an enum value or a const (conformance pI07 to pI14). */
function isConstant(e: Expr): boolean {
  switch (e.k) {
    case 'int':
    case 'int64':
    case 'real':
    case 'str':
    case 'bool':
    case 'date':
    case 'datetime':
      return true;
    case 'name':
      return e.constant === true;
    case 'static':
      return e.constant === true;
    case 'unary':
    case 'convert':
      return isConstant(e.x);
    case 'binary':
      return isConstant(e.left) && isConstant(e.right);
    default:
      return false;
  }
}

class FileChecker {
  private readonly unit: FileUnit;
  private readonly bag: DiagnosticBag;
  private readonly symbols: ProjectSymbols;

  private method!: MethodDecl;
  /** The method of the class. It differs from "method" inside of a local function. */
  private host: MethodDecl | undefined;
  private cls: ClassSymbol | undefined;
  private scopes: Scope[] = [];
  private context = newContext();

  constructor(unit: FileUnit, symbols: ProjectSymbols) {
    this.unit = unit;
    this.bag = unit.bag;
    this.symbols = symbols;
  }

  private symbolOf(decl: ClassDecl): ClassSymbol | undefined {
    const symbol = this.symbols.classes.get(decl.name.toLowerCase());
    return symbol?.decl === decl ? symbol : undefined;
  }

  signatures(): void {
    for (const decl of this.unit.ast.classes) {
      const symbol = this.symbolOf(decl);
      if (symbol) this.fields(symbol);
      for (const method of decl.methods) this.signature(method, decl);
    }
    if (this.unit.ast.loose) this.signature(this.unit.ast.loose);
  }

  private fields(cls: ClassSymbol): void {
    let position = 0;
    for (const decl of cls.decl.fields) {
      const { variable, modifiers } = decl;
      const isConst = modifiers.includes('const');
      const isStatic = isConst || modifiers.includes('static');
      if (cls.fields.has(variable.name.toLowerCase())) {
        this.bag.add('name', `The class ${cls.name} already has a variable ${variable.name}.`, variable.start, variable.end);
        continue;
      }
      const type = this.variableType(this.resolve(decl.type), variable);
      variable.type = type;
      const field: FieldSymbol = {
        name: variable.name, owner: cls.name, decl, type, isStatic, isConst, index: isStatic ? this.symbols.statics.length : position,
      };
      if (isStatic) this.symbols.statics.push(field);
      else position++;
      cls.fields.set(variable.name.toLowerCase(), field);
    }
  }

  private signature(method: MethodDecl, owner?: ClassDecl): void {
    const returns = method.returns.name.toLowerCase() === 'void' ? VOID : this.resolve(method.returns);
    const self = owner && !method.modifiers.includes('static') ? 1 : 0;
    method.info = {
      index: this.symbols.methods.length,
      returns,
      params: method.params.map((p) => (p.isArray ? { k: 'array', of: this.resolve(p.type) } : this.resolve(p.type))),
      self,
      slots: self ? [{ name: 'this', type: { k: 'class', name: owner!.name } }] : [],
    };
    this.symbols.methods.push({ method, unit: this.unit, owner });
  }

  bodies(): void {
    for (const decl of this.unit.ast.classes) {
      this.cls = this.symbolOf(decl);
      this.fieldValues(decl);
      for (const method of decl.methods) this.body(method);
    }
    this.cls = undefined;
    if (this.unit.ast.loose) this.body(this.unit.ast.loose);
  }

  /** The start values of the variables of a class. */
  private fieldValues(decl: ClassDecl): void {
    this.scopes = [];
    this.host = undefined;
    for (const { variable: v, modifiers } of decl.fields) {
      const isConst = modifiers.includes('const');
      if (!v.init) {
        if (isConst) this.bag.add('type', `The const ${v.name} needs a value.`, v.start, v.end);
        continue;
      }
      if (v.isArray) {
        this.bag.unsupported('a start value for an array', v.init.start, v.init.end);
        continue;
      }
      v.init = this.assignable(this.value(v.init), v.type ?? ERROR, `The variable ${v.name} is`);
      if (v.init.type!.k !== 'error' && !isConstant(v.init)) {
        if (isConst) this.bag.add('type', `The value of the const ${v.name} must be known before the program runs.`, v.init.start, v.init.end);
        else this.bag.unsupported('a start value that is not a plain value for a variable of a class', v.init.start, v.init.end);
      }
    }
  }

  private body(method: MethodDecl): void {
    const before = { method: this.method, context: this.context };
    this.method = method;
    if (!method.info!.isLocal) this.host = method;
    this.context = newContext();
    this.scopes.push({ locals: [], functions: [] });
    const info = method.info!;
    method.params.forEach((p, i) => {
      if (p.init) {
        p.init = p.isArray ? this.refuse('a default value for an array', p.init) : this.assignable(this.value(p.init), info.params[i], `The parameter ${p.name} is`);
      } else if (method.params.slice(0, i).some((other) => other.init)) {
        this.bag.unsupported('a parameter without a default value after one with a default value', p.start, p.end);
      }
      this.addLocal(p.name, info.params[i], p.start, p.end, method.end);
    });
    this.statements(method.body, method.end);
    this.scopes.pop();
    this.method = before.method;
    this.context = before.context;
  }

  private refuse(feature: string, e: Expr): Expr {
    this.bag.unsupported(feature, e.start, e.end);
    e.type = ERROR;
    return e;
  }

  // ---- types and names

  private resolve(ref: TypeRef): Type {
    const word = ref.name.toLowerCase();
    if (Object.hasOwn(PRIMITIVES, word)) return word === 'str' && ref.length ? { k: 'str', length: ref.length } : PRIMITIVES[word];
    if (word === 'void') {
      this.bag.add('type', 'void is only for a method that returns nothing.', ref.start, ref.end);
      return ERROR;
    }
    if (Object.hasOwn(EXTENDED_TYPES, word)) return EXTENDED_TYPES[word];
    const found = this.symbols.enums.get(word);
    if (found) {
      if (found.file) this.unit.uses.add(found.file);
      return { k: 'enum', name: found.name };
    }
    const cls = this.symbols.classes.get(word);
    if (cls) {
      this.unit.uses.add(cls.file);
      return { k: 'class', name: cls.name };
    }
    const system = SYSTEM_CLASSES.get(word);
    if (system) return { k: 'class', name: system };
    this.unknown(`type ${ref.name}`, ref.start, ref.end);
    return ERROR;
  }

  /** The type of a variable, which is an array when it has a [ ]. */
  private variableType(type: Type, v: Variable): Type {
    if (!v.isArray) return type;
    if (!v.size) return { k: 'array', of: type };
    v.size = this.assignable(this.value(v.size), INT, 'The size of an array is');
    if (v.size.type!.k === 'error') return { k: 'array', of: type };
    if (!isConstant(v.size)) {
      this.bag.unsupported('an array whose size is not a plain number', v.size.start, v.size.end);
    } else if (v.size.k === 'int' && v.size.value < 1) {
      this.bag.unsupported('an array without elements', v.size.start, v.size.end);
    }
    return { k: 'array', of: type, size: v.size.k === 'int' ? v.size.value : undefined };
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
      const local = this.scopes[i].locals.find((l) => l.name === key);
      if (local) return local;
    }
    return undefined;
  }

  private findFunction(name: string): MethodDecl | undefined {
    const key = name.toLowerCase();
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const found = this.scopes[i].functions.find((f) => f.name === key);
      if (found) return found.method;
    }
    return undefined;
  }

  private addLocal(name: string, type: Type, start: number, end: number, scopeEnd: number, isConst = false): number {
    const existing = this.find(name);
    if (existing && existing.method !== this.method) {
      this.bag.unsupported(`a second variable ${name} inside of a function`, start, end);
    } else if (existing) {
      // Conformance pG48: a variable cannot have the name of one in an outer block.
      this.bag.add('name', `There is already a variable ${name} here. Choose another name.`, start, end);
    } else if (SYSTEM_OBJECTS.has(name.toLowerCase())) {
      this.bag.add('name', `${name} is a variable of the system. Choose another name.`, start, end);
    }
    this.unit.locals.push({ name, type, start: end, end: scopeEnd });
    const slot = this.slot(name, type);
    this.scopes.at(-1)!.locals.push({ name: name.toLowerCase(), slot, type, method: this.method, isConst });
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
    this.scopes.push({ locals: [], functions: [] });
    run(end);
    this.scopes.pop();
  }

  private statement(s: Stmt, scopeEnd: number): void {
    const { context } = this;
    switch (s.k) {
      case 'empty':
        return;
      case 'block':
        return this.scoped(s.end, (end) => this.statements(s.body, end));
      case 'declare':
        return this.declaration(s, scopeEnd);
      case 'function':
        return this.localFunction(s.method);
      case 'assign':
        return this.assignment(s);
      case 'step': {
        s.target = this.target(s.target);
        const type = s.target.type!;
        if (type.k === 'error') return;
        if (type.k === 'real' || type.k === 'enum' || type.k === 'anytype') {
          this.bag.unsupported(`++ and -- on ${aType(type)}`, s.start, s.end);
        } else if (!isWhole(type) && type.k !== 'date') {
          this.bag.add('type', `++ and -- need a number, but this is ${aType(type)}.`, s.start, s.end);
        }
        return;
      }
      case 'unpack': {
        s.value = this.value(s.value);
        const type = s.value.type!;
        if (type.k === 'anytype') s.value = this.convert(s.value, CONTAINER);
        else if (type.k !== 'container' && type.k !== 'error') {
          this.bag.add('type', `[ ] = needs a container, but this value is ${aType(type)}.`, s.value.start, s.value.end);
        }
        s.slot = this.slot('', CONTAINER);
        s.targets = s.targets.map((t) => this.target(t));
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
      case 'switch':
        return this.switch(s);
      case 'try':
        return this.try(s);
      case 'throw':
        if (context.inFinally) {
          // Conformance pK46 and pK47.
          this.bag.add('syntax', 'throw cannot leave a finally block.', s.start, s.end);
        }
        if (s.value) {
          s.value = this.value(s.value);
          const type = s.value.type!;
          if (type.k !== 'error' && !(type.k === 'enum' && type.name === 'Exception')) {
            this.bag.unsupported(`throw with ${aType(type)}. Use a value of the enum Exception`, s.value.start, s.value.end);
          }
        } else if (!context.tries.some((t) => t.phase === 'catch')) {
          this.bag.add('syntax', 'throw without a value belongs inside a catch.', s.start, s.end);
        }
        return;
      case 'retry': {
        const inner = context.tries.findLastIndex((t) => t.phase === 'catch');
        if (inner < 0) {
          this.bag.add('syntax', 'retry belongs inside a catch.', s.start, s.end);
        } else if (context.tries.slice(inner).some((t) => t.hasFinally)) {
          // Conformance pK31: one form of this crashes the real compiler.
          this.bag.unsupported('retry together with finally', s.start, s.end);
        }
        return;
      }
      case 'tts':
        return;
      case 'company':
        s.company = this.assignable(this.value(s.company), STR, 'The name of a company is');
        s.slot = this.slot('', STR);
        return this.scoped(s.body.end, (end) => this.statement(s.body, end));
      case 'print':
        s.args = s.args.map((a) => this.value(a));
        return;
      case 'break':
        if (!context.loops && !context.switches) this.leaves('break', 'break belongs inside a loop or a switch.', s);
        return;
      case 'continue':
        if (!context.loops) this.leaves('continue', 'continue belongs inside a loop.', s);
        return;
      case 'return': {
        if (context.inFinally) this.leaves('return', '', s);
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

  /** The reference: finally works as in C#, where no jump can leave it. */
  private leaves(word: string, message: string, s: Stmt): void {
    this.bag.add('syntax', this.context.inFinally ? `${word} cannot leave a finally block.` : message, s.start, s.end);
  }

  private loop(body: Stmt): void {
    this.context.loops++;
    this.scoped(body.end, (end) => this.statement(body, end));
    this.context.loops--;
  }

  private switch(s: Extract<Stmt, { k: 'switch' }>): void {
    s.value = this.value(s.value);
    const type = s.value.type!;
    s.slot = this.slot('', type);
    for (const part of s.cases) {
      part.values = part.values.map((v) => {
        const value = this.value(v);
        const common = this.comparable(type, value.type!, '==', v);
        if (common && !sameType(common, type)) {
          this.bag.unsupported(`${aType(value.type!)} in a switch over ${aType(type)}`, v.start, v.end);
        }
        return common ? this.convert(value, common) : value;
      });
    }
    this.context.switches++;
    this.scoped(s.end, (end) => {
      for (const part of s.cases) this.statements(part.body, end);
    });
    this.context.switches--;
  }

  private try(s: Extract<Stmt, { k: 'try' }>): void {
    const { tries } = this.context;
    const own: TryContext = { phase: 'body', hasFinally: s.last !== undefined };
    tries.push(own);
    this.scoped(s.body.end, (end) => this.statement(s.body, end));
    own.phase = 'catch';
    for (const c of s.catches) {
      if (c.what) this.catch(c);
      this.scoped(c.body.end, (end) => this.statement(c.body, end));
    }
    tries.pop();
    if (s.last) {
      s.slot = this.slot('', INT);
      this.slot('', ANYTYPE);
      const outer = this.context;
      this.context = newContext(true);
      this.scoped(s.last.end, (end) => this.statement(s.last!, end));
      this.context = outer;
    }
  }

  private catch(c: CatchBlock): void {
    const what = this.value(c.what!);
    if (what.type!.k === 'error') return;
    if (what.k === 'int' && what.type!.k === 'enum' && what.type!.name === 'Exception') c.exception = what.value;
    else this.bag.unsupported('catch with something else than a value of the enum Exception', what.start, what.end);
  }

  private localFunction(method: MethodDecl): void {
    const start = method.nameStart;
    if (this.method.info!.isLocal) this.bag.unsupported('a function inside of another function', start, method.nameEnd);
    if (this.findFunction(method.name) || this.find(method.name)) {
      this.bag.add('name', `There is already something with the name ${method.name} here.`, start, method.nameEnd);
    }
    this.signature(method);
    method.info!.isLocal = true;
    // The function can call itself, but nothing before this line can (conformance pD17 and pI33).
    this.scopes.at(-1)!.functions.push({ name: method.name.toLowerCase(), method });
    this.body(method);
  }

  private declaration(s: Extract<Stmt, { k: 'declare' }>, scopeEnd: number): void {
    const inferred = s.type.name.toLowerCase() === 'var';
    const type = inferred ? ERROR : this.resolve(s.type);
    for (const v of s.vars) {
      let own = type;
      if (v.isArray) {
        if (inferred) this.bag.add('type', 'An array needs a type. var is not enough.', v.start, v.end);
        own = this.variableType(type, v);
        if (v.init) this.bag.unsupported('a start value for an array', v.init.start, v.init.end);
      } else if (v.init) {
        v.init = this.value(v.init);
        if (inferred) {
          own = v.init.type!.k === 'str' ? STR : v.init.type!;
          if (own.k === 'null') {
            this.bag.add('type', `null does not say which type ${v.name} has.`, v.init.start, v.init.end);
            own = ERROR;
          }
        } else {
          v.init = this.assignable(v.init, type, `The variable ${v.name} is`);
        }
        if (s.isConst && v.init.type!.k !== 'error' && !isConstant(v.init)) {
          this.bag.add('type', `The value of the const ${v.name} must be known before the program runs.`, v.init.start, v.init.end);
        }
      } else if (inferred) {
        this.bag.add('type', `var needs a value, so that the type of ${v.name} is known.`, v.start, v.end);
      }
      if (s.isConst && !v.init) this.bag.add('type', `The const ${v.name} needs a value.`, v.start, v.end);
      v.type = own;
      v.slot = this.addLocal(v.name, own, v.start, v.end, scopeEnd, s.isConst);
    }
  }

  private assignment(s: Extract<Stmt, { k: 'assign' }>): void {
    s.target = this.target(s.target);
    const type = s.target.type!;
    s.value = this.value(s.value);
    if (type.k === 'error' || s.value.type!.k === 'error') return;
    if (s.op === '=') {
      s.value = this.assignable(s.value, type, 'This variable is');
      return;
    }
    const held: Expr = { k: 'held', type, start: s.target.start, end: s.target.end };
    let right = s.value;
    if (type.k === 'container' && s.op === '+=' && right.type!.k !== 'container') {
      // c += 2 adds one element (conformance pF03).
      const item = this.assignable(right, ANYTYPE, 'An element is');
      right = { k: 'container', items: [item], type: CONTAINER, start: right.start, end: right.end };
    }
    // i *= 2.5 calculates with reals and cuts the result (conformance pH17).
    const sum = this.binary({ k: 'binary', op: s.op[0] as BinaryOp, left: held, right, start: s.start, end: s.end });
    s.value = this.assignable(sum, type, 'This variable is');
  }

  /** Something that gets a value. */
  private target(e: Expr): Expr {
    if (e.k === 'name' || e.k === 'member' || e.k === 'staticMember') {
      const { start, end } = e;
      const name = e.name;
      const found = this.expr(e);
      if (found.type!.k === 'error') return found;
      if ((found.k === 'name' || found.k === 'static') && found.constant) {
        this.bag.add('name', `${name} is a const, so its value cannot change.`, start, end);
        found.type = ERROR;
      } else if (found.k !== 'name' && found.k !== 'static' && found.k !== 'field') {
        this.bag.add('name', `${name} cannot get a value.`, start, end);
        found.type = ERROR;
      }
      return found;
    }
    if (e.k === 'index') return this.expr(e);
    this.bag.add('syntax', 'Only a variable can get a value.', e.start, e.end);
    e.type = ERROR;
    return e;
  }

  // ---- values

  /** Checks an expression whose value is used. */
  private value(e: Expr): Expr {
    const checked = this.expr(e);
    if (checked.type!.k === 'void') {
      this.bag.add('type', 'This method returns nothing, so there is no value to use.', e.start, e.end);
      checked.type = ERROR;
    }
    return checked;
  }

  private convert(x: Expr, type: Type): Expr {
    if (sameType(x.type!, type) && !(type.k === 'str' && type.length)) return x;
    return { k: 'convert', x, type, start: x.start, end: x.end };
  }

  /**
   * Makes a value fit a variable, parameter or result of the given type.
   * "what" starts the message, up to the type: "The variable total is".
   */
  private assignable(x: Expr, type: Type, what: string): Expr {
    const from = x.type!;
    if (from.k === 'error' || type.k === 'error') return x;
    const refuse = (): Expr => this.refuse(`${aType(from)} as the value of ${aType(type)}`, { ...x });
    if (from.k === 'array' || type.k === 'array') {
      if (from.k !== 'array' || type.k !== 'array') {
        this.bag.add('type', `${what} ${aType(type)}, but this value is ${aType(from)}.`, x.start, x.end);
        return x;
      }
      return !sameType(from.of, type.of) || (from.size && type.size && from.size !== type.size) ? refuse() : x;
    }
    if (sameType(from, type)) return this.convert(x, type);
    if (type.k === 'anytype') return from.k === 'null' || (from.k === 'enum' && !from.name) ? refuse() : this.convert(x, type);
    if (from.k === 'anytype') return this.convert(x, type);
    if (from.k === 'null' && type.k === 'class') return x;
    if (from.k === 'enum' && type.k === 'enum') return from.name === '' || type.name === '' ? this.convert(x, type) : refuse();
    if (isNumber(from) && (isNumber(type) || type.k === 'boolean' || type.k === 'enum')) return this.convert(x, type);
    if (from.k === 'enum' && (isNumber(type) || type.k === 'boolean')) return this.convert(x, type);
    if (type.k === 'str' || from.k === 'str' || from.k === 'date' || type.k === 'date' || from.k === 'utcdatetime' || type.k === 'utcdatetime') {
      if (type.k === 'boolean' || type.k === 'guid' || from.k === 'guid' || (from.k === 'date' && type.k === 'utcdatetime') || (from.k === 'utcdatetime' && type.k === 'date')) {
        return refuse();
      }
      let hint = '';
      if (type.k === 'str') {
        const by: Partial<Record<Type['k'], string>> = { int: 'int2Str', int64: 'int642Str', enum: 'enum2Str', container: 'con2Str' };
        hint = by[from.k] ? ` Use ${by[from.k]} or strFmt.` : from.k === 'class' || from.k === 'null' ? '' : ' Use strFmt.';
      }
      // The reference: there are no automatic conversions for these types.
      this.bag.add('type', `${what} ${aType(type)}, but this value is ${aType(from)}.${hint}`, x.start, x.end);
      return x;
    }
    return refuse();
  }

  private condition(e: Expr): Expr {
    return this.truth(this.value(e));
  }

  /** Every value works as a condition: 0, an empty text and an object that is not set are false (reference, boolean). */
  private truth(x: Expr): Expr {
    const type = x.type!;
    if (type.k === 'error' || type.k === 'boolean') return x;
    if (type.k === 'array' || type.k === 'null') {
      this.bag.unsupported(`${aType(type)} as a condition`, x.start, x.end);
      return x;
    }
    return this.convert(x, BOOLEAN);
  }

  /** The type in which two values are compared, or nothing after an error. */
  private comparable(a: Type, b: Type, op: BinaryOp, at: Expr): Type | undefined {
    if (a.k === 'error' || b.k === 'error') return undefined;
    const equality = EQUALITY.has(op);
    if (a.k === 'enum' || b.k === 'enum') {
      const extensible = [a, b].find((t) => t.k === 'enum' && this.symbols.enums.get(t.name.toLowerCase())?.extensible);
      if (extensible && !equality) {
        this.bag.add('type', `The enum ${typeName(extensible)} is extensible, so its values compare only with == and !=.`, at.start, at.end);
        return undefined;
      }
    }
    if (sameType(a, b)) {
      switch (a.k) {
        case 'int':
        case 'int64':
        case 'real':
        case 'str':
        case 'date':
        case 'utcdatetime':
        case 'enum':
          return a.k === 'str' ? STR : a;
        case 'boolean':
        case 'guid':
        case 'container':
        case 'class':
          if (equality) return a;
      }
    } else {
      // A boolean and an enum count as their number (conformance pA44, pD06 and pF45).
      const counts = (t: Type): boolean => isNumber(t) || t.k === 'boolean' || t.k === 'enum';
      if (counts(a) && counts(b) && !(a.k === 'enum' && b.k === 'enum')) {
        return a.k === 'real' || b.k === 'real' ? REAL : a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
      }
      if (equality && ((a.k === 'class' && b.k === 'null') || (a.k === 'null' && b.k === 'class'))) return a.k === 'class' ? a : b;
      if ((a.k === 'str' && counts(b)) || (b.k === 'str' && counts(a))) {
        this.bag.add('type', `This compares ${aType(a)} with ${aType(b)}. That does not work.`, at.start, at.end);
        return undefined;
      }
    }
    this.bag.unsupported(`${op} between ${aType(a)} and ${aType(b)}`, at.start, at.end);
    return undefined;
  }

  private expr(e: Expr): Expr {
    switch (e.k) {
      case 'int':
        // The value of an enum has its type already.
        e.type ??= INT;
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
      case 'date':
        e.type = DATE;
        return e;
      case 'datetime':
        e.type = UTCDATETIME;
        return e;
      case 'null':
        e.type = NULL;
        return e;
      case 'this':
        return this.self(e.start, e.end);
      case 'name':
        return this.name(e);
      case 'unary':
        return this.unary(e);
      case 'binary':
        e.left = this.value(e.left);
        e.right = this.value(e.right);
        return this.binary(e);
      case 'conditional':
        return this.conditional(e);
      case 'container':
        e.items = e.items.map((item) => this.assignable(this.value(item), ANYTYPE, 'An element is'));
        e.type = CONTAINER;
        return e;
      case 'index': {
        e.x = this.value(e.x);
        e.index = this.value(e.index);
        const type = e.x.type!;
        e.type = ERROR;
        if (type.k === 'array') {
          e.type = type.of;
          // Conformance pA28: an int64 and an enum value work too.
          if (['int', 'int64', 'enum'].includes(e.index.type!.k)) e.index = this.convert(e.index, INT);
          else if (e.index.type!.k !== 'error') return this.refuse(`${aType(e.index.type!)} as the position in an array`, e.index);
        } else if (type.k !== 'error') {
          const hint = type.k === 'container' ? ' Use conPeek for a container.' : '';
          this.bag.add('type', `[ ] needs an array, but this is ${aType(type)}.${hint}`, e.start, e.end);
        }
        return e;
      }
      case 'call':
        return this.call(e);
      case 'staticCall':
        return this.staticCall(e);
      case 'staticMember':
        return this.staticMember(e);
      case 'member':
        return this.member(e);
      case 'methodCall':
        return this.methodCall(e);
      case 'new':
        return this.new(e);
      default:
        // Something the checker made itself.
        return e;
    }
  }

  private self(start: number, end: number): Expr {
    if (!this.cls || !this.host?.info!.self) {
      this.bag.add('name', 'this belongs inside a method of a class that is not static.', start, end);
      return { k: 'null', type: ERROR, start, end };
    }
    const type: Type = { k: 'class', name: this.cls.name };
    return { k: 'name', name: 'this', slot: 0, outer: this.host !== this.method, constant: true, type, start, end };
  }

  private name(e: Extract<Expr, { k: 'name' }>): Expr {
    const local = this.find(e.name);
    if (local) {
      e.slot = local.slot;
      e.type = local.type;
      e.outer = local.method !== this.method;
      e.constant = local.isConst;
      return e;
    }
    const key = e.name.toLowerCase();
    const field = this.cls?.fields.get(key);
    if (field) {
      if (field.isStatic) return this.staticField(field, e.start, e.end);
      if (this.host?.info!.self) return { k: 'field', x: this.self(e.start, e.end), index: field.index, type: field.type, start: e.start, end: e.end };
      this.bag.add('name', `${field.name} belongs to an object of ${this.cls!.name}, but this method is static.`, e.start, e.end);
      e.type = ERROR;
      return e;
    }
    const system = SYSTEM_OBJECTS.get(key);
    if (system) return { k: 'system', name: system, type: { k: 'class', name: system }, start: e.start, end: e.end };
    e.type = ERROR;
    this.bag.add('name', `There is no variable ${e.name} here. Declare it first, such as int ${e.name};`, e.start, e.end);
    return e;
  }

  private staticField(field: FieldSymbol, start: number, end: number): Expr {
    return { k: 'static', index: field.index, constant: field.isConst, type: field.type, start, end };
  }

  private staticMember(e: Extract<Expr, { k: 'staticMember' }>): Expr {
    e.type = ERROR;
    const key = e.cls.toLowerCase();
    const info = this.symbols.enums.get(key);
    if (info) {
      if (info.file) this.unit.uses.add(info.file);
      const element = findElement(info, e.name);
      if (element) return { k: 'int', value: element.value, type: { k: 'enum', name: info.name }, start: e.start, end: e.end };
      const names = info.elements.map((x) => x.name);
      const list = names.length > 6 ? `${names.slice(0, 6).join(', ')} and others` : names.join(', ');
      this.bag.add('name', `The enum ${info.name} has no value ${e.name}. It has: ${list}.`, e.nameStart, e.end);
      return e;
    }
    const cls = this.symbols.classes.get(key);
    if (cls) {
      this.unit.uses.add(cls.file);
      const field = cls.fields.get(e.name.toLowerCase());
      if (field?.isStatic) {
        this.access(field.decl.modifiers, cls, field.name, e.nameStart, e.end);
        return this.staticField(field, e.start, e.end);
      }
      const problem = field ? `${cls.name}.${field.name} is not static, so it needs an object.` : `The class ${cls.name} has no static variable ${e.name}.`;
      this.bag.add('name', problem, e.nameStart, e.end);
      return e;
    }
    this.unknown(`enum or class ${e.cls}`, e.start, e.start + e.cls.length);
    return e;
  }

  /** Private members belong to their class. Without inheritance, so do protected ones. */
  private access(modifiers: string[], cls: ClassSymbol, name: string, start: number, end: number): void {
    const word = modifiers.find((m) => m === 'private' || m === 'protected');
    if (word && this.cls !== cls) this.bag.add('name', `${cls.name}.${name} is ${word}, so only ${cls.name} can use it.`, start, end);
  }

  private member(e: Extract<Expr, { k: 'member' }>): Expr {
    e.x = this.value(e.x);
    const type = e.x.type!;
    e.type = ERROR;
    if (type.k === 'error') return e;
    if (type.k !== 'class') {
      this.bag.add('type', `${aType(type)} has no variables, so .${e.name} does not work.`.replace(/^a/, 'A'), e.nameStart, e.end);
      return e;
    }
    const cls = this.symbols.classes.get(type.name.toLowerCase());
    if (!cls) {
      this.unknown(`variable ${e.name} of ${type.name}`, e.nameStart, e.end);
      return e;
    }
    const field = cls.fields.get(e.name.toLowerCase());
    if (!field || field.isStatic) {
      const problem = field ? `${field.name} is static. Write ${cls.name}::${field.name}.` : `The class ${cls.name} has no variable ${e.name}.`;
      this.bag.add('name', problem, e.nameStart, e.end);
      return e;
    }
    // Without a modifier, a variable of a class is protected (reference, classes).
    const { modifiers } = field.decl;
    this.access(modifiers.includes('public') ? modifiers : [...modifiers, 'protected'], cls, field.name, e.nameStart, e.end);
    return { k: 'field', x: e.x, index: field.index, type: field.type, start: e.start, end: e.end };
  }

  private conditional(e: Extract<Expr, { k: 'conditional' }>): Expr {
    e.test = this.condition(e.test);
    e.yes = this.value(e.yes);
    e.no = this.value(e.no);
    const [a, b] = [e.yes.type!, e.no.type!];
    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') return e;
    if (isNumber(a) && isNumber(b)) {
      // Conformance pI32: with an int and a real, the result is a real.
      e.type = a.k === 'real' || b.k === 'real' ? REAL : a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
      e.yes = this.convert(e.yes, e.type);
      e.no = this.convert(e.no, e.type);
    } else if (a.k === 'str' && b.k === 'str') {
      e.type = STR;
    } else if (sameType(a, b) && a.k !== 'array') {
      e.type = a;
    } else if (a.k === 'class' && b.k === 'null') {
      e.type = a;
    } else if (a.k === 'null' && b.k === 'class') {
      e.type = b;
    } else {
      this.bag.unsupported(`? : with ${aType(a)} and ${aType(b)}`, e.start, e.end);
    }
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
      if (['boolean', 'enum', 'anytype'].includes(type.k)) this.bag.unsupported(`${e.op} on ${aType(type)}`, e.start, e.end);
      else this.bag.add('type', `${e.op} needs a number, but this is ${aType(type)}.`, e.start, e.end);
      e.type = ERROR;
    }
    return e;
  }

  /** The operands are checked already. */
  private binary(e: Extract<Expr, { k: 'binary' }>): Expr {
    const { op } = e;
    let a = e.left.type!;
    let b = e.right.type!;

    if (op === '&&' || op === '||') {
      e.left = this.truth(e.left);
      e.right = this.truth(e.right);
      e.type = BOOLEAN;
      return e;
    }
    if (op === 'as' || op === 'is') return this.refuse(op, e);
    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') {
      if (ORDER.has(op) || EQUALITY.has(op) || op === 'like') e.type = BOOLEAN;
      return e;
    }
    if (op === 'like') {
      e.left = this.assignable(e.left, STR, 'like needs a text, and this is');
      e.right = this.assignable(e.right, STR, 'like needs a text, and this is');
      e.type = BOOLEAN;
      return e;
    }
    if (a.k === 'anytype' || b.k === 'anytype') {
      if (a.k === 'null' || b.k === 'null') return this.refuse(`${op} between ${aType(a)} and ${aType(b)}`, e);
      const type = ORDER.has(op) || EQUALITY.has(op) ? BOOLEAN : ANYTYPE;
      const [left, right] = [e.left, e.right].map((x) => this.assignable(x, ANYTYPE, 'This value is'));
      return { k: 'anyBinary', op, left, right, type, start: e.start, end: e.end };
    }
    if (ORDER.has(op) || EQUALITY.has(op)) {
      const type = this.comparable(a, b, op, e);
      if (type) {
        e.left = this.convert(e.left, type);
        e.right = this.convert(e.right, type);
      }
      e.type = BOOLEAN;
      return e;
    }

    if (op === '+' && a.k === 'str' && b.k === 'str') {
      e.type = STR;
      return e;
    }
    if (op === '+' && a.k === 'container' && b.k === 'container') {
      e.type = CONTAINER;
      return e;
    }
    // An enum value counts as its number (conformance pF45).
    if (a.k === 'enum' && (isNumber(b) || b.k === 'enum' || b.k === 'date')) e.left = this.convert(e.left, (a = INT));
    if (b.k === 'enum' && (isNumber(a) || a.k === 'date')) e.right = this.convert(e.right, (b = INT));
    if (a.k === 'date' || b.k === 'date') {
      if (op === '-' && a.k === 'date' && b.k === 'date') {
        e.type = INT;
        return e;
      }
      if ((op === '+' && (isWhole(a) || isWhole(b))) || (op === '-' && isWhole(b))) {
        if (a.k !== 'date') e.left = this.convert(e.left, INT);
        else e.right = this.convert(e.right, INT);
        e.type = DATE;
        return e;
      }
    }
    if (!isNumber(a) || !isNumber(b)) {
      if (a.k === 'str' || b.k === 'str') {
        const hint = op === '+' ? ' Use strFmt to put a value into a text.' : '';
        this.bag.add('type', `${op} does not work between ${aType(a)} and ${aType(b)}.${hint}`, e.start, e.end);
        return e;
      }
      return this.refuse(`${op} between ${aType(a)} and ${aType(b)}`, e);
    }
    const whole: Type = a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
    let type: Type = a.k === 'real' || b.k === 'real' ? REAL : whole;
    if (op === '/') type = REAL;
    // The reference: an operator for whole numbers turns a real into a whole number first (conformance pD10).
    else if (op !== '+' && op !== '-' && op !== '*') type = whole;
    if (op === '<<' || op === '>>') {
      type = a.k === 'real' ? INT : a;
      e.right = this.convert(e.right, INT);
    } else {
      e.right = this.convert(e.right, type);
    }
    e.left = this.convert(e.left, type);
    e.type = type;
    return e;
  }

  // ---- calls

  private call(e: Extract<Expr, { k: 'call' }>): Expr {
    const own = this.findFunction(e.name);
    if (own) {
      e.args = e.args.map((a) => this.value(a));
      const args = this.passed(own, own.name, e);
      e.type = own.info!.returns;
      if (!args) return e;
      return { k: 'invoke', method: own, args, link: this.method.info!.isLocal ? 'outer' : 'here', type: own.info!.returns, start: e.start, end: e.end };
    }
    const special = this.special(e);
    if (special) return special;
    e.args = e.args.map((a) => this.value(a));
    const index = builtinIndex(e.name);
    if (index !== undefined) return this.builtin(index, e.args, e);
    e.type = ERROR;
    const known = runtimeFunctionName(e.name);
    const method = this.cls?.methods.get(e.name.toLowerCase());
    if (known) this.bag.unsupported(`the function ${known}`, e.start, e.nameEnd);
    else if (method) {
      const how = method.info!.self ? `this.${method.name}(...) to call this method` : `${this.cls!.name}::${method.name}(...) to call this static method`;
      this.bag.add('name', `Write ${how}.`, e.start, e.nameEnd);
    } else if (this.declaredLater(e.name)) {
      this.bag.add('name', `The function ${e.name} must stand before the place where it is called.`, e.start, e.nameEnd);
    } else this.unknown(`function ${e.name}`, e.start, e.nameEnd);
    return e;
  }

  /** Is there a function of this name further down in the method? (conformance pI33) */
  private declaredLater(name: string): boolean {
    const key = name.toLowerCase();
    const search = (list: Stmt[]): boolean =>
      list.some((s) => (s.k === 'function' && s.method.name.toLowerCase() === key) || (s.k === 'block' && search(s.body)));
    return this.method !== undefined && search(this.method.body);
  }

  /** Functions that look at the name of something instead of its value. */
  private special(e: Extract<Expr, { k: 'call' }>): Expr | undefined {
    const { start, end } = e;
    const [first] = e.args;
    const word = e.name.toLowerCase();
    const text = (value: string): Expr => ({ k: 'str', value, type: STR, start, end });
    const wrong = (what: string): Expr => {
      this.bag.add('name', `${e.name} needs ${what}.`, start, end);
      e.type = ERROR;
      return e;
    };
    switch (word) {
      case 'prmisdefault': {
        const local = first?.k === 'name' && e.args.length === 1 ? this.find(first.name) : undefined;
        const info = this.method.info!;
        if (!local || local.method !== this.method || local.slot < info.self || local.slot >= info.self + info.params.length) {
          return wrong('a parameter of this method');
        }
        return { k: 'isDefault', slot: local.slot, type: { k: 'enum', name: 'NoYes' }, start, end };
      }
      case 'dimof': {
        if (e.args.length !== 1) return undefined;
        e.args[0] = this.value(first);
        const type = e.args[0].type!;
        if (type.k !== 'array') return type.k === 'error' ? { ...e, type: INT } : this.refuse(`dimOf for ${aType(type)}`, e);
        // The reference: dimOf always gives 0 for an array of anytype.
        if (type.of.k === 'anytype') return { k: 'int', value: 0, type: INT, start, end };
        if (type.of.k === 'class' || type.of.k === 'container') return this.refuse(`dimOf for ${aType(type)}`, e);
        return { k: 'builtin', index: builtinIndex('dimOf')!, args: e.args, type: INT, start, end };
      }
      case 'enumcnt':
      case 'enumstr': {
        const info = first?.k === 'name' && e.args.length === 1 ? this.symbols.enums.get(first.name.toLowerCase()) : undefined;
        if (!info) return first?.k === 'name' ? (this.unknown(`enum ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of an enum');
        if (info.file) this.unit.uses.add(info.file);
        if (word === 'enumstr') return text(info.name);
        return { k: 'int', value: info.elements.length, type: INT, start, end };
      }
      case 'symbol2enum': {
        // The number of an enum is known only in a real environment, so it works only as part of this call.
        const [id, symbol] = e.args;
        const named = id?.k === 'call' && id.name.toLowerCase() === 'enumnum' && id.args[0]?.k === 'name' ? id.args[0].name : undefined;
        const info = named && e.args.length === 2 ? this.symbols.enums.get(named.toLowerCase()) : undefined;
        if (!info) return this.refuse('symbol2Enum without enumNum(...) of an enum of this project', e);
        if (info.file) this.unit.uses.add(info.file);
        const sample: Expr = { k: 'int', value: info.elements[0]?.value ?? 0, type: { k: 'enum', name: info.name }, start, end };
        return this.builtin(builtinIndex('symbol2Enum')!, [sample, this.value(symbol)], e);
      }
      case 'classstr': {
        const cls = first?.k === 'name' && e.args.length === 1 ? this.symbols.classes.get(first.name.toLowerCase()) : undefined;
        if (!cls) return first?.k === 'name' ? (this.unknown(`class ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of a class');
        this.unit.uses.add(cls.file);
        return text(cls.name);
      }
      case 'varstr': {
        if (first?.k !== 'name' || e.args.length !== 1) return wrong('the name of a variable');
        const checked = this.value(first);
        return checked.type!.k === 'error' ? { ...e, type: ERROR } : text(first.name);
      }
      case 'identifierstr':
        return first?.k === 'name' && e.args.length === 1 ? text(first.name) : wrong('a name');
      case 'funcname':
        if (e.args.length) return undefined;
        if (this.method.info!.isLocal || !this.cls) return this.refuse('funcName outside of a method of a class', e);
        // The reference: the name of the class stands in front.
        return text(`${this.cls.name}${this.method.info!.self ? '.' : '::'}${this.method.name}`);
    }
    return undefined;
  }

  /** The values are checked already. For a method, the first one is the object. */
  private builtin(index: number, given: Expr[], at: Expr): Expr {
    const builtin: Builtin = BUILTINS[index];
    const self = builtin.instance ? 1 : 0;
    const node: Expr = { k: 'builtin', index, args: given, type: ERROR, start: at.start, end: at.end };
    const values = given.slice(self);
    const least = builtin.params.filter((p) => !p.optional).length;
    const title = builtin.cls ? `${builtin.cls}${self ? '.' : '::'}${builtin.name}` : builtin.name;
    if (values.length < least || (!builtin.variadic && values.length > builtin.params.length)) {
      this.wrongCount(title, least, builtin.params.length, values.length, at);
      if (typeof builtin.returns !== 'function') node.type = builtin.returns;
      return node;
    }
    if (values.some((v) => v.type!.k === 'error')) {
      if (typeof builtin.returns !== 'function') node.type = builtin.returns;
      return node;
    }
    if (builtin.name === 'min' || builtin.name === 'max') {
      const [a, b] = values.map((v) => v.type!);
      const same = sameType(a, b) && ['int', 'int64', 'real', 'date'].includes(a.k);
      if (!same && !(isNumber(a) && isNumber(b))) return this.refuse(`${builtin.name} with ${aType(a)} and ${aType(b)}`, node);
      // An int and a real: the winner keeps its type (conformance pF69).
      node.type = same ? a : ANYTYPE;
      return node;
    }
    node.args = [
      ...given.slice(0, self),
      ...values.map((v, i) => {
        const parameter = builtin.params[i];
        if (parameter?.onlyEnum && v.type!.k !== 'enum') {
          this.bag.add('type', `${title} needs the value of an enum, but this is ${aType(v.type!)}.`, v.start, v.end);
          return v;
        }
        if (!parameter && ['class', 'container', 'array', 'null'].includes(v.type!.k) && !builtin.elements) {
          return this.refuse(`${aType(v.type!)} in ${title}`, v);
        }
        return this.assignable(v, parameter?.type ?? ANYTYPE, `${title} needs`);
      }),
    ];
    node.type = typeof builtin.returns === 'function' ? builtin.returns(values.map((v) => v.type!)) : builtin.returns;
    return node;
  }

  /** The values for the parameters of a method, or nothing after an error. */
  private passed(method: MethodDecl, title: string, e: Extract<Expr, { args: Expr[] }>): Expr[] | undefined {
    const required = method.params.filter((p) => !p.init).length;
    if (e.args.length < required || e.args.length > method.params.length) {
      this.wrongCount(title, required, method.params.length, e.args.length, e);
      return undefined;
    }
    return e.args.map((a, i) => this.assignable(a, method.info!.params[i], `The parameter ${method.params[i].name} is`));
  }

  private staticCall(e: Extract<Expr, { k: 'staticCall' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    const key = e.cls.toLowerCase();
    const cls = this.symbols.classes.get(key);
    if (!cls) {
      const system = SYSTEM_CLASSES.get(key);
      const index = memberIndex(key, e.name);
      if (index !== undefined && !BUILTINS[index].instance) return this.builtin(index, e.args, e);
      if (!system) this.unknown(`class ${e.cls}`, e.start, e.start + e.cls.length);
      else if (system === 'Global' && (builtinIndex(e.name) !== undefined || runtimeFunctionName(e.name))) {
        // Conformance pI38.
        this.bag.add('name', `${e.name} does not belong to the class Global. Leave out Global::.`, e.start, e.nameEnd);
      } else this.unknown(`method ${system}::${e.name}`, e.nameStart, e.nameEnd);
      return e;
    }
    this.unit.uses.add(cls.file);
    const method = cls.methods.get(e.name.toLowerCase());
    if (!method || method.info!.self) {
      const problem = method ? `${cls.name}.${method.name} is not static, so it needs an object.` : `The class ${cls.name} has no static method ${e.name}.`;
      this.bag.add('name', problem, e.nameStart, e.nameEnd);
      return e;
    }
    this.access(method.modifiers, cls, method.name, e.nameStart, e.nameEnd);
    e.type = method.info!.returns;
    const args = this.passed(method, `${cls.name}::${method.name}`, e);
    return args ? { k: 'invoke', method, args, type: e.type, start: e.start, end: e.end } : e;
  }

  private methodCall(e: Extract<Expr, { k: 'methodCall' }>): Expr {
    e.x = this.value(e.x);
    e.args = e.args.map((a) => this.value(a));
    const type = e.x.type!;
    e.type = ERROR;
    if (type.k === 'error') return e;
    if (type.k === 'anytype') return this.refuse('a method of an anytype', e);
    if (type.k !== 'class') {
      this.bag.add('type', `${aType(type)} has no methods, so .${e.name}() does not work.`.replace(/^a/, 'A'), e.nameStart, e.nameEnd);
      return e;
    }
    const cls = this.symbols.classes.get(type.name.toLowerCase());
    if (!cls) {
      const index = memberIndex(type.name.toLowerCase(), e.name);
      if (index !== undefined && BUILTINS[index].instance) return this.builtin(index, [e.x, ...e.args], e);
      this.unknown(`method ${type.name}.${e.name}`, e.nameStart, e.nameEnd);
      return e;
    }
    const method = cls.methods.get(e.name.toLowerCase());
    if (!method || !method.info!.self) {
      const problem = method ? `${method.name} is static. Write ${cls.name}::${method.name}(...).` : `The class ${cls.name} has no method ${e.name}.`;
      this.bag.add('name', problem, e.nameStart, e.nameEnd);
      return e;
    }
    this.access(method.modifiers, cls, method.name, e.nameStart, e.nameEnd);
    e.type = method.info!.returns;
    const args = this.passed(method, `${cls.name}.${method.name}`, e);
    return args ? { k: 'send', x: e.x, name: method.name, args, type: e.type, start: e.start, end: e.end } : e;
  }

  private new(e: Extract<Expr, { k: 'new' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    const cls = this.symbols.classes.get(e.cls.toLowerCase());
    if (!cls) {
      const system = SYSTEM_CLASSES.get(e.cls.toLowerCase());
      const index = memberIndex(e.cls.toLowerCase(), 'new');
      if (index !== undefined) return this.builtin(index, e.args, e);
      if (system) this.bag.unsupported(`new ${system}`, e.start, e.end);
      else this.unknown(`class ${e.cls}`, e.start, e.end);
      return e;
    }
    this.unit.uses.add(cls.file);
    e.type = { k: 'class', name: cls.name };
    e.index = cls.index;
    const creator = cls.methods.get('new');
    if (creator) {
      this.access(creator.modifiers, cls, 'new', e.start, e.end);
      const args = this.passed(creator, `new ${cls.name}`, e);
      if (args) e.args = args;
      e.creator = creator;
    } else if (e.args.length) {
      this.wrongCount(`new ${cls.name}`, 0, 0, e.args.length, e);
    }
    return e;
  }

  private wrongCount(name: string, least: number, most: number, got: number, at: Expr): void {
    const wanted = least === most ? `${least}` : `${least} to ${most}`;
    this.bag.add('type', `${name} needs ${wanted} ${most === 1 ? 'value' : 'values'}, but gets ${got}.`, at.start, at.end);
  }
}
