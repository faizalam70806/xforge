// Checks names and types, and writes what it finds into the syntax tree for the code generator.

import { BUILTINS, builtinIndex, memberIndex, SYSTEM_CLASSES, SYSTEM_OBJECTS, type Builtin } from './builtins.ts';
import type { Attribute, BinaryOp, CatchBlock, ClassDecl, Expr, FileAst, MethodDecl, Stmt, TypeRef, Variable } from './ast.ts';
import {
  derivesFrom, EXTENDABLE, findAttribute, findField, findMethod, initializers, layout, nextMethod, originalMethod, systemMember, systemParent, tableIndexes, type ClassSymbol,
  type FieldSymbol, type Found,
} from './classes.ts';
import { ClrChecker } from './clr/check.ts';
import { isNamespace } from './clr/types.ts';
import { linkClasses, checkMembers } from './hierarchy.ts';
import { findElement, SYSTEM_ENUMS, type EnumInfo } from './enums.ts';
import { findLabel, LABEL_ID, type LabelFile } from './labels.ts';
import { classId, enumId, FIRST_EXTENDED, tableId } from './ids.ts';
import { QueryChecker } from './select.ts';
import { FUNCTION_HABITS, METHOD_HABITS, TEXT_HABITS, TEXT_HINTS, TYPE_HABITS } from './habits.ts';
import { near, nearest } from './near.ts';
import { change, type DiagnosticBag, type DiagnosticCode, type Fix } from './source.ts';
import { checkForm, extendedPart, formDecls, outerField, type FormInfo } from './forms.ts';
import { endOfLine, fieldDecl, fieldId, isOff, SYSTEM_FIELDS, tableDecl, type TableInfo } from './tables.ts';
import {
  ANYTYPE, aType, BOOLEAN, CONTAINER, DATE, ERROR, EXTENDED, EXTENDED_TYPES, GUID, INT, INT64, isMembered, isNumber, isWhole, NULL, REAL, sameType, STR,
  typeKey, typeName, UTCDATETIME, VOID, type Type,
} from './types.ts';
import { isSystemFile, WRITTEN_CLASSES } from './system/files.ts';
import { runtimeFunctionName } from './words.ts';

export type { ClassSymbol, FieldSymbol } from './classes.ts';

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
  labels?: LabelFile;
  /** Set for a table file. */
  table?: TableInfo;
  /** Set for a form file. */
  form?: FormInfo;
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
  /** The label files of the project, by name in lower case. */
  labels: Map<string, LabelFile>;
  statics: FieldSymbol[];
  /** All methods. The position is the number the VM calls them by. */
  methods: MethodEntry[];
  /** Static methods that work like methods of their first parameter, by name (reference, original static extension syntax). */
  staticExtensions: Map<string, Found[]>;
  /** Methods that calculate the start values of static variables. They run before the program. */
  staticInits: MethodDecl[];
  /** Extensions of classes of the system, by the name of that class in lower case. */
  systemExtensions: Map<string, ClassSymbol[]>;
}

export function checkProject(units: FileUnit[]): ProjectSymbols {
  const symbols: ProjectSymbols = {
    units,
    classes: new Map(),
    enums: new Map(SYSTEM_ENUMS.map((e) => [e.name.toLowerCase(), e])),
    labels: new Map(),
    statics: [],
    methods: [],
    staticExtensions: new Map(),
    staticInits: [],
    systemExtensions: new Map(),
  };
  const practice = new Set(units.flatMap((u) => (u.table?.practice ? u.name.toLowerCase() : [])));
  const taken = (key: string, unit: FileUnit): string | undefined => {
    if (practice.has(key) && !unit.table?.practice) return 'the practice tables';
    const file = symbols.classes.get(key)?.file ?? symbols.enums.get(key)?.file;
    if (file && !isSystemFile(file)) return file === unit.id ? 'this file' : units.find((u) => u.id === file)!.name;
    if (symbols.enums.has(key) || SYSTEM_CLASSES.has(key) || (WRITTEN_CLASSES.has(key) && !isSystemFile(unit.id))) return 'Dynamics 365';
    return undefined;
  };

  for (const unit of units) {
    if (!unit.labels) continue;
    const other = symbols.labels.get(unit.name.toLowerCase());
    if (other) unit.bag.add('name', `The project has two label files with the name ${other.name}.`, 0, 1);
    else symbols.labels.set(unit.name.toLowerCase(), unit.labels);
  }
  // Fields and values of enums can have an id for a label.
  for (const unit of units) {
    for (const named of [...(unit.enum?.elements ?? []), ...(unit.table ? [unit.table, ...unit.table.fields] : []), ...(unit.form?.fields ?? [])]) {
      const found = named.label.startsWith('@') ? findLabel(symbols.labels, named.label) : undefined;
      if (!found?.row) continue;
      named.label = found.row.text;
      unit.uses.add(found.file.file);
    }
    const { form } = unit;
    if (!form) continue;
    const shown = (text: string): string => {
      const found = text.startsWith('@') ? findLabel(symbols.labels, text) : undefined;
      if (found?.row) unit.uses.add(found.file.file);
      return found?.row?.text ?? text;
    };
    form.caption = shown(form.caption);
    for (const button of form.buttons) button.text = shown(button.text);
  }
  for (const unit of units) {
    if (unit.enum) {
      const key = unit.enum.name.toLowerCase();
      const where = taken(key, unit);
      if (where) unit.bag.add('name', `The name ${unit.enum.name} already exists in ${where}.`, 0, 1);
      else symbols.enums.set(key, unit.enum);
    }
  }
  const extended = new Set(units.flatMap((u) => u.ast.classes.flatMap((c) => extendedPart(c) ?? [])));
  for (const unit of units) {
    const { table, form } = unit;
    if (table) unit.ast.classes = [tableDecl(unit.bag.file, table, unit.ast.classes, unit.bag)];
    if (form) unit.ast.classes = formDecls(unit.bag.file, form, unit.ast.classes, unit.bag, extended);
    for (const decl of unit.ast.classes) {
      const key = decl.name.toLowerCase();
      const where = taken(key, unit);
      if (where) {
        unit.bag.add('name', `${table ? `The name ${decl.name}` : `The class ${decl.name}`} already exists in ${where}.`, decl.nameStart, decl.nameEnd);
        continue;
      }
      const methods = new Map<string, MethodDecl>();
      for (const method of decl.methods) {
        const name = method.name.toLowerCase();
        if (methods.has(name)) {
          unit.bag.add('name', decl.pasted ? `There is already a method ${method.name} here. Give this one another name.` : `The class ${decl.name} already has a method ${method.name}.`, method.nameStart, method.nameEnd);
        } else {
          methods.set(name, method);
        }
      }
      symbols.classes.set(key, {
        name: decl.name, file: unit.id, decl, index: symbols.classes.size, methods, fields: new Map(), system: 'Object', interfaces: [], extensions: [], size: 0, starters: [], table, form: decl.outer ? undefined : form,
      });
    }
  }

  // Signatures first: a method can call one that comes later or is in another file.
  linkClasses(symbols);
  const checkers = units.map((unit) => new FileChecker(unit, symbols));
  for (const checker of checkers) checker.signatures();
  layout(symbols.classes.values());
  checkMembers(symbols);
  for (const cls of symbols.classes.values()) if (cls.form) checkForm(symbols, cls, units.find((u) => u.id === cls.file)!.bag);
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
  /** Declared with var. */
  isInferred?: boolean;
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

/** this.name in a method that somebody has pasted without its class. */
const comesFromClass = (name: string): string => `${name} is not here. This method comes from a class that has it, so the class belongs here, too.`;

const newContext = (inFinally = false): Context => ({ loops: 0, switches: 0, tries: [], inFinally });

const PRIMITIVES: Record<string, Type> = {
  int: INT, int64: INT64, real: REAL, str: STR, boolean: BOOLEAN, date: DATE, utcdatetime: UTCDATETIME, guid: GUID,
  container: CONTAINER, anytype: ANYTYPE,
  // timeOfDay counts the seconds since midnight and works like an int (conformance pF21).
  timeofday: INT,
};

const ORDER = new Set<BinaryOp>(['<', '<=', '>', '>=']);
/** What an anytype can hold in ? : beside a value of the same type. */
const HELD = new Set<Type['k']>(['str', 'int', 'int64', 'real', 'date', 'utcdatetime', 'guid', 'boolean', 'enum', 'container']);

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
    case 'null':
      return true;
    // Learn, "Variables and data types": const container Pair = [1, 2]; const Object Nothing = null;
    case 'container':
      return e.items.every(isConstant);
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

/** A value without a calculation. Everything else runs with the program. */
function isLiteral(e: Expr): boolean {
  if (e.k === 'unary' || e.k === 'binary') return e.k === 'unary' ? isLiteral(e.x) : isLiteral(e.left) && isLiteral(e.right);
  return ['int', 'int64', 'real', 'str', 'bool', 'date', 'datetime', 'name', 'staticMember', 'null'].includes(e.k);
}

/** Inside of an extension, this is an object of the class that it extends. */
export function thisType(cls: ClassSymbol): Type {
  const target = cls.target ?? cls;
  return target.table ? recordType(target) : { k: 'class', name: cls.systemTarget ?? target.name };
}

const around = (x: Expr, word: string, before = `${word}(`): Fix => ({ title: `Use ${word}`, edits: [{ start: x.start, end: x.start, text: before }, { start: x.end, end: x.end, text: ')' }] });

/** Puts a function around a value that belongs into a text. */
function asText(x: Expr): Fix {
  const by: Partial<Record<Type['k'], string>> = { int: 'int2Str', int64: 'int642Str', enum: 'enum2Str' };
  const word = by[x.type!.k];
  return word ? around(x, word) : around(x, 'strFmt', "strFmt('%1', ");
}

export const recordType = (cls: ClassSymbol): Type => ({ k: 'record', name: cls.name, cls: cls.index });

export function sameParameters(a: MethodDecl, b: MethodDecl): boolean {
  const [x, y] = [a.info!.params, b.info!.params];
  return x.length === y.length && x.every((t, i) => sameType(t, y[i]) || t.k === 'error' || y[i].k === 'error');
}

type Member = Extract<Type, { k: 'class' | 'record' }>;

export const delegateKey = (name: string): string => `delegate ${name.toLowerCase()}`;

export class FileChecker {
  private readonly unit: FileUnit;
  private readonly bag: DiagnosticBag;
  private readonly symbols: ProjectSymbols;

  private method!: MethodDecl;
  /** The method of the class. It differs from "method" inside of a local function. */
  private host: MethodDecl | undefined;
  private cls: ClassSymbol | undefined;
  private scopes: Scope[] = [];
  private context = newContext();
  /** The constructors in which super() was found. */
  private readonly callsSuper = new Set<MethodDecl>();
  private readonly queries = new QueryChecker(this);
  private readonly net: ClrChecker;

  constructor(unit: FileUnit, symbols: ProjectSymbols) {
    this.unit = unit;
    this.bag = unit.bag;
    this.symbols = symbols;
    this.net = new ClrChecker(this, unit.bag, unit.ast.usings);
  }

  // ---- what the checks of a select need

  report(code: DiagnosticCode, message: string, at: { start: number; end: number }): void {
    this.bag.add(code, message, at.start, at.end);
  }

  unsupported(feature: string, at: { start: number; end: number }): void {
    this.bag.unsupported(feature, at.start, at.end);
  }

  /** The table with this name. */
  tableOf(name: string): ClassSymbol | undefined {
    const cls = this.classOf(name);
    if (!cls?.table) return undefined;
    this.use(cls);
    return cls;
  }

  recordType(cls: ClassSymbol): Type {
    return recordType(cls);
  }

  isVariable(name: string): boolean {
    return this.find(name) !== undefined || this.anyField(name.toLowerCase()) !== undefined;
  }

  /** A variable of the class, or of the form around it. */
  private anyField(key: string): FieldSymbol | undefined {
    return this.ownField(key) ?? outerField(this.symbols, this.cls, key)?.field;
  }

  /** The table of a variable. */
  recordOf(name: string): ClassSymbol | undefined {
    const type = this.find(name)?.type ?? this.anyField(name.toLowerCase())?.type;
    return type?.k === 'record' ? this.classOf(type.name) : undefined;
  }

  hiddenSlot(type: Type): number {
    return this.slot('', type);
  }

  /** Does the enum have values whose number no source confirms? */
  numbersUnknown(type: Type): boolean {
    return type.k === 'enum' && (this.symbols.enums.get(type.name.toLowerCase())?.elements.some((e) => e.numberUnknown) ?? false);
  }

  /** A field of a table, or nothing after an error. */
  tableField(cls: ClassSymbol, name: string, at: { start: number; end: number }): FieldSymbol | undefined {
    const field = findField(cls, name);
    if (field && (!isOff(cls.table!, field.index) || cls.name === 'Common')) return field;
    const names = [...cls.fields.values()].filter((f) => !isOff(cls.table!, f.index)).map((f) => f.name);
    const better = field ? undefined : nearest(name, names);
    const problem = field ? `The table ${cls.name} does not keep ${field.name}. Its table file can switch that on.` : `The table ${cls.name} has no field ${name}.${near(name, names)}`;
    this.bag.add('name', problem, at.start, at.end, better === undefined ? [] : [change(better, at.start, at.end)]);
    return undefined;
  }

  private symbolOf(decl: ClassDecl): ClassSymbol | undefined {
    const symbol = this.symbols.classes.get(decl.name.toLowerCase());
    return symbol?.decl === decl ? symbol : undefined;
  }

  signatures(): void {
    this.net.checkUsings();
    for (const decl of this.unit.ast.classes) {
      const symbol = this.symbolOf(decl);
      if (symbol) this.fields(symbol);
      if (symbol?.table) this.tableFields(symbol, symbol.table);
      for (const method of decl.methods) {
        this.signature(method, symbol, decl);
        if (method.isDelegate && symbol) this.delegate(symbol, method);
      }
      if (symbol) this.startMethods(symbol);
    }
    if (this.unit.ast.loose) this.signature(this.unit.ast.loose);
  }

  private fields(cls: ClassSymbol): void {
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
      if (cls.base && findField(cls.base, variable.name)) {
        this.bag.unsupported(`a second variable ${variable.name} in a class whose base class has one`, variable.start, variable.end);
      }
      const field: FieldSymbol = {
        name: variable.name, owner: cls, decl, type, isStatic, isConst, index: isStatic ? this.symbols.statics.length : -1,
      };
      if (isStatic) this.symbols.statics.push(field);
      cls.fields.set(variable.name.toLowerCase(), field);
    }
  }

  /** The fields of a table are what the variables are for a class. Common has those of the system. */
  private tableFields(cls: ClassSymbol, table: TableInfo): void {
    const add = (name: string, type: Type, start = 0, end = 0): void => {
      const decl = fieldDecl(name, start, end);
      decl.variable.type = type;
      cls.fields.set(name.toLowerCase(), { name, owner: cls, decl, type, isStatic: false, isConst: false, index: -1 });
    };
    if (!cls.base) for (const { name, type } of SYSTEM_FIELDS) add(name, type);
    table.fields.forEach((f, i) => {
      const start = table.fieldAt[i];
      const end = endOfLine(this.bag.file.text, start);
      for (let above = cls.base; above?.base; above = above.base) {
        if (above.table!.fields.some((other) => other.name.toLowerCase() === f.name.toLowerCase())) this.bag.add('name', `${above.name} has the field ${f.name} already, so ${cls.name} has it too.`, start, end);
      }
      const [, name, length] = /^\s*(\w+)(?:\s+(\d+))?\s*$/.exec(f.type) ?? [];
      if (!name || (length && (name.toLowerCase() !== 'str' || Number(length) < 1))) {
        this.bag.add('type', `The field ${f.name} needs a type, such as int, real, str 20, date, NoYes or CustAccount.`, start, end);
        return add(f.name, ERROR, start, end);
      }
      const type = this.resolve({ name, length: length ? Number(length) : undefined, start, end }, true);
      const fits = ['int', 'int64', 'real', 'str', 'date', 'utcdatetime', 'enum', 'guid', 'container', 'error'].includes(type.k);
      if (!fits) this.bag.add('type', `A field cannot be ${aType(type)}.${type.k === 'boolean' ? ' Use the enum NoYes.' : ''}`, start, end);
      add(f.name, fits ? type : ERROR, start, end);
    });
  }

  private signature(method: MethodDecl, cls?: ClassSymbol, owner?: ClassDecl): void {
    const returns = method.returns.name.toLowerCase() === 'void' ? VOID : this.resolve(method.returns);
    const self = owner && !method.modifiers.includes('static') ? 1 : 0;
    method.info = {
      index: this.symbols.methods.length,
      returns,
      params: method.params.map((p) => (p.isArray ? { k: 'array', of: this.resolve(p.type) } : this.resolve(p.type))),
      self,
      slots: self ? [{ name: 'this', type: cls ? thisType(cls) : ERROR }] : [],
    };
    this.symbols.methods.push({ method, unit: this.unit, owner });
  }

  /** A delegate keeps its subscribers in a variable of its own, whose name nobody can write. */
  private delegate(cls: ClassSymbol, method: MethodDecl): void {
    const isStatic = method.info!.self === 0;
    const { start, end } = method;
    const variable: Variable = { name: method.name, isArray: false, type: ANYTYPE, start, end };
    const field: FieldSymbol = {
      name: method.name, owner: cls, decl: { modifiers: method.modifiers, attributes: [], type: method.returns, variable, start, end }, type: ANYTYPE,
      isStatic, isConst: false, index: isStatic ? this.symbols.statics.length : -1,
    };
    if (isStatic) this.symbols.statics.push(field);
    cls.fields.set(delegateKey(method.name), field);
    method.params.forEach((p, i) => this.slotOf(method, p.name, method.info!.params[i]));
    method.info!.handlers ??= [];
    method.info!.subscribers = field as { index: number; isStatic: boolean };
  }

  /** The start values that only a running program can calculate, such as new List(Types::String). */
  private startMethods(cls: ClassSymbol): void {
    for (const isStatic of [false, true]) {
      const fields = [...cls.fields.values()].filter((f) => f.isStatic === isStatic && !f.isConst && f.decl.variable.init && !isLiteral(f.decl.variable.init));
      if (!fields.length) continue;
      const { start } = fields[0].decl;
      const { end } = fields.at(-1)!.decl;
      const method: MethodDecl = {
        name: 'start values', nameStart: start, nameEnd: end, modifiers: isStatic ? ['static'] : [], attributes: [],
        returns: { name: 'void', start, end }, params: [], start, end,
        body: fields.map(({ decl: { variable: v } }) => {
          const init = v.init!;
          v.init = undefined;
          return { k: 'assign', op: '=', target: { k: 'name', name: v.name, start: v.start, end: v.end }, value: init, start: v.start, end: init.end };
        }),
      };
      this.signature(method, cls, cls.decl);
      if (isStatic) this.symbols.staticInits.push(method);
      else cls.init = method;
      cls.starters.push(method);
    }
    // The static constructor runs once, before anybody uses the class (reference). Here that is before the program starts.
    const first = cls.methods.get('typenew');
    if (first?.info!.self === 0 && !first.params.length) this.symbols.staticInits.push(first);
  }

  bodies(): void {
    for (const decl of this.unit.ast.classes) {
      this.cls = this.symbolOf(decl);
      this.fieldValues(decl);
      for (const method of [...decl.methods, ...(this.cls?.starters ?? [])]) if (!method.isDelegate) this.body(method);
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
      if (v.init.type!.k !== 'error' && v.init.type!.k !== 'null' && !isConstant(v.init)) {
        if (isConst) this.bag.add('type', `The value of the const ${v.name} must be known before the program runs.`, v.init.start, v.init.end);
        else this.bag.unsupported('a start value that uses another variable', v.init.start, v.init.end);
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
    if (!info.isLocal && method.name.toLowerCase() === 'new' && this.cls?.base && !this.callsSuper.has(method)) {
      if (findMethod(this.cls.base, 'new')) this.bag.unsupported('a constructor that does not call super(), although the base class has a constructor', method.nameStart, method.nameEnd);
    }
  }

  private refuse(feature: string, e: Expr): Expr {
    this.bag.unsupported(feature, e.start, e.end);
    e.type = ERROR;
    return e;
  }

  // ---- types and names

  /** The type of a reference inside of < >. */
  typeOf(ref: TypeRef): Type {
    return this.resolve(ref);
  }

  isInferred(name: string): boolean {
    return this.find(name)?.isInferred === true;
  }

  calculate(op: BinaryOp, left: Expr, right: Expr, { start, end }: { start: number; end: number }): Expr {
    return this.binary({ k: 'binary', op, left, right, start, end });
  }

  private resolve(ref: TypeRef, isField = false): Type {
    if (ref.isHidden) {
      const cls = this.symbols.classes.get(ref.name.toLowerCase());
      if (cls) this.unit.uses.add(cls.file);
      return !cls ? ERROR : cls.table ? recordType(cls) : { k: 'class', name: cls.name };
    }
    if (ref.args || ref.ranks || ref.name.includes('.')) return this.net.type(ref)!;
    const word = ref.name.toLowerCase();
    // A project can have a class Price. The practice tables still mean the type of the system, and so does a field, which cannot be a class.
    const isOurs = this.unit.table?.practice || isSystemFile(this.unit.id);
    if (Object.hasOwn(EXTENDED_TYPES, word) && (isOurs || (isField && !this.symbols.enums.has(word)))) return EXTENDED_TYPES[word];
    if (Object.hasOwn(PRIMITIVES, word)) return word === 'str' && ref.length ? { k: 'str', length: ref.length } : PRIMITIVES[word];
    if (word === 'void') {
      this.bag.add('type', 'void is only for a method that returns nothing.', ref.start, ref.end);
      return ERROR;
    }
    const found = this.symbols.enums.get(word);
    if (found) {
      if (found.file) this.unit.uses.add(found.file);
      return { k: 'enum', name: found.name };
    }
    const cls = this.symbols.classes.get(word);
    if (cls) {
      this.use(cls, ref);
      return cls.table ? recordType(cls) : { k: 'class', name: cls.name };
    }
    if (Object.hasOwn(EXTENDED_TYPES, word)) return EXTENDED_TYPES[word];
    const system = SYSTEM_CLASSES.get(word);
    if (system) return { k: 'class', name: system };
    const net = this.net.type(ref);
    if (net) return net;
    const names = [...this.typeNames()];
    // "Strng" is near to "string", which is str here.
    const habit = nearest(word, names) === undefined ? nearest(word, Object.keys(TYPE_HABITS)) : undefined;
    this.unknown(`type ${ref.name}`, ref.start, ref.start + ref.name.length, ref.name, names, TYPE_HABITS[word] ?? (habit && TYPE_HABITS[habit]));
    return ERROR;
  }

  /** The type of a variable, which is an array when it has a [ ]. */
  private variableType(type: Type, v: Variable): Type {
    if (!v.isArray) return type;
    if (type.k === 'clr') {
      this.bag.unsupported(`an array of X++ with ${aType(type)}. Use ${typeName(type)}[] ${v.name} = new ${typeName(type)}[10]();`, v.start, v.end);
      return ERROR;
    }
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

  /** With "name" and "known": what somebody wrote, and what there is instead. */
  private unknown(what: string, start: number, end: number, name = '', known: Iterable<string> = [], habit?: string): void {
    // The name can exist as something else, such as the type ClassName. That is no help.
    const better = habit ?? nearest(name, [...known].filter((n) => n.toLowerCase() !== name.toLowerCase()));
    const net = better === undefined && name ? this.net.hint(name) : undefined;
    if (/^comma(text)?io$/i.test(name)) this.bag.unsupported(`${name}, because no source tells how it puts texts in quotes. Use TextIo with inFieldDelimiter(",") or outFieldDelimiter(",")`, start, end);
    else if (net) this.bag.add('unknown', `The ${what} does not exist here, but .NET has one. ${net.text}`, start, end, [change(net.full, start, end)]);
    else if (better === undefined) this.bag.add('unknown', `The ${what} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.`, start, end);
    else this.bag.add('unknown', `The ${what} does not exist here. ${habit === undefined ? `Did you mean ${better}?` : `X++ has ${better} for that.`}`, start, end, [change(better, start, end)]);
  }

  /** The names of all types, for "Did you mean". */
  private typeNames(): string[] {
    const own = [...[...this.symbols.classes.values()].filter((c) => !c.decl.pasted), ...this.symbols.enums.values()].map((x) => x.name);
    return [...own, ...SYSTEM_CLASSES.values(), ...EXTENDED.map((t) => t.name), ...Object.keys(PRIMITIVES)].filter((n) => !/^playground|\./i.test(n));
  }

  /** The names of the methods and variables that a value has. */
  private memberNames(cls: ClassSymbol | undefined, system: string, what: 'methods' | 'fields', isStatic = false): string[] {
    const names: string[] = [];
    for (let c = cls; c; c = c.base) {
      for (const part of [c, ...c.extensions]) {
        if (what === 'fields') names.push(...[...part.fields.values()].filter((f) => f.isStatic === isStatic).map((f) => f.name));
        else names.push(...[...part.methods.values()].filter((m) => m.modifiers.includes('static') === isStatic).map((m) => m.name));
      }
    }
    if (what === 'methods') for (const b of BUILTINS) if (b.cls?.toLowerCase() === system.toLowerCase() && Boolean(b.instance) !== isStatic) names.push(b.name);
    return names;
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

  private addLocal(name: string, type: Type, start: number, end: number, scopeEnd: number, isConst = false, isInferred = false): number {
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
    Object.assign(this.method.info!.slots[slot], { from: end, to: scopeEnd });
    this.scopes.at(-1)!.locals.push({ name: name.toLowerCase(), slot, type, method: this.method, isConst, isInferred });
    return slot;
  }

  private slot(name: string, type: Type): number {
    return this.slotOf(this.method, name, type);
  }

  private slotOf(method: MethodDecl, name: string, type: Type): number {
    const { slots } = method.info!;
    slots.push({ name, type });
    return slots.length - 1;
  }

  // ---- statements

  /** The statement of the block that is being checked. A new variable goes in front of it. */
  private line: { start: number } = { start: 0 };

  private statements(list: Stmt[], end: number): void {
    for (const statement of list) {
      this.line = statement;
      this.statement(statement, end);
    }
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
        // Conformance pG75: ++ works on a real.
        if (type.k === 'enum' || type.k === 'anytype') {
          this.bag.unsupported(`++ and -- on ${aType(type)}`, s.start, s.end);
        } else if (type.k === 'clr') {
          this.bag.unsupported(`++ and -- on ${aType(type)}. Use += 1`, s.start, s.end);
        } else if (!isNumber(type) && type.k !== 'date') {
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
          if (s.value.type!.k === 'clr') s.value = this.net.throw(s.value);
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
      case 'select':
        this.queries.query(s.query);
        return;
      case 'whileSelect':
        this.queries.query(s.query);
        s.slot = this.slot('', NULL);
        return this.loop(s.body);
      case 'nextRecord':
        s.buffer = this.value(s.buffer);
        if (s.buffer.type!.k !== 'record' && s.buffer.type!.k !== 'error') this.bag.add('type', `next needs a variable of a table, but this is ${aType(s.buffer.type!)}.`, s.buffer.start, s.buffer.end);
        return;
      case 'change':
        this.queries.change(s.change);
        s.slot = this.slot('', NULL);
        return;
      case 'tts':
        return;
      case 'using':
        return this.scoped(s.end, (end) => this.using(s, end));
      case 'company':
        s.company = this.assignable(this.value(s.company), STR, 'The name of a company is');
        s.slot = this.slot('', STR);
        return this.scoped(s.body.end, (end) => this.statement(s.body, end));
      case 'breakpoint':
        return;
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
    s.value = this.net.forSwitch(this.value(s.value));
    const type = s.value.type!;
    s.slot = this.slot('', type);
    for (const part of s.cases) {
      part.values = part.values.map((v) => {
        const value = this.net.forSwitch(this.value(v));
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

  /** using (var x = new ...) { ... }: the same as try and finally with x.Dispose() (reference, exceptions). */
  private using(s: Extract<Stmt, { k: 'using' }>, scopeEnd: number): void {
    this.declaration(s.resource, scopeEnd);
    const [v] = s.resource.vars;
    const at = { start: v.start, end: v.end };
    const x: Expr = { k: 'name', name: v.name, slot: v.slot, type: v.type, ...at };
    if (v.type!.k === 'clr') {
      const call = this.net.dispose(x, at);
      if (call) s.dispose = { k: 'call', call, ...at };
    } else if (v.type!.k === 'class' && this.net.isDisposable(this.classOf(v.type!.name))) {
      const call: Expr = { k: 'send', x, name: 'Dispose', args: [], type: VOID, ...at };
      const test: Expr = { k: 'convert', x, type: BOOLEAN, ...at };
      s.dispose = { k: 'if', test, yes: { k: 'call', call, ...at }, ...at };
    } else if (v.type!.k !== 'error') {
      this.bag.add('type', `using needs an object with the method Dispose, but ${v.name} is ${aType(v.type!)}. A class of the project needs implements System.IDisposable.`, v.start, v.end);
    }
    s.slot = this.slot('', INT);
    this.slot('', ANYTYPE);
    // retry can leave a using block (conformance pI82), so it does not count as a try with finally.
    this.context.tries.push({ phase: 'body', hasFinally: false });
    this.scoped(s.body.end, (end) => this.statement(s.body, end));
    this.context.tries.pop();
  }

  private catch(c: CatchBlock): void {
    const what = this.value(c.what!);
    if (what.type!.k === 'error') return;
    if (what.type!.k === 'clr') return this.net.catch(c, what);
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
          if (own.k === 'clr') own = this.net.inferred(own, v);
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
      v.slot = this.addLocal(v.name, own, v.start, v.end, scopeEnd, s.isConst, inferred);
    }
  }

  /** A variable that was not declared: its first value says which type it needs. */
  private offerVariable(name: string, start: number, type: Type, isWhole: boolean): void {
    if (['error', 'null', 'void', 'array', 'anytype'].includes(type.k) || this.find(name)) return;
    const word = type.k === 'str' ? 'str' : typeName(type);
    const { text } = this.bag.file;
    const from = this.line.start;
    const indent = /[^\S\n]*$/.exec(text.slice(0, from))![0];
    this.bag.offer(start, { title: `Declare ${word} ${name}`, edits: [{ start: from, end: from, text: isWhole ? `${word} ` : `${word} ${name};\n${indent}` }] });
  }

  private assignment(s: Extract<Stmt, { k: 'assign' }>): void {
    if (s.value.k === 'handler') return this.subscribe(s, s.value);
    const { target } = s;
    if (target.k === 'staticMember') {
      const owner = this.netOwner(target);
      if (owner !== undefined) return owner === 'error' ? undefined : this.net.set(s, owner);
    } else if (target.k === 'member') {
      target.x = this.value(target.x);
      if (target.x.type!.k === 'clr') return this.net.set(s, target.x.type!.name, target.x);
    }
    s.target = this.target(s.target);
    const type = s.target.type!;
    s.value = this.value(s.value);
    if (type.k === 'error' && s.target.k === 'name') this.offerVariable(s.target.name, s.target.start, s.value.type!, s === this.line);
    if (type.k === 'error' || s.value.type!.k === 'error') return;
    if (s.op === '=') {
      s.value = this.assignable(s.value, type, 'This variable is');
      return;
    }
    const held: Expr = { k: 'held', type, start: s.target.start, end: s.target.end };
    let right = s.value;
    if (type.k === 'container' && s.op === '+=' && right.type!.k !== 'container') {
      // c += 2 adds one element (conformance pF03).
      const item = this.stored(this.assignable(right, ANYTYPE, 'An element is'));
      right = { k: 'container', items: [item], type: CONTAINER, start: right.start, end: right.end };
    }
    // i *= 2.5 calculates with reals and cuts the result (conformance pH17).
    const sum = this.binary({ k: 'binary', op: s.op[0] as BinaryOp, left: held, right, start: s.start, end: s.end });
    s.value = this.assignable(sum, type, 'This variable is');
  }

  /** Something that gets a value. */
  /** The record, the data source or a button of a form. The form itself makes them, and they belong together. */
  isPartOfForm(e: Expr, name: string): boolean {
    const owner = e.k === 'field' && e.x.type?.k === 'class' ? this.symbols.classes.get(e.x.type.name.toLowerCase()) : undefined;
    return owner?.form !== undefined && findField(owner, name)?.decl.type.isHidden === true;
  }

  /** A readonly field gets its value only while its class makes the object (reference, constants and read-only variables). */
  private isFixed(e: Extract<Expr, { k: 'name' | 'member' | 'staticMember' }>, found: Expr): boolean {
    if (found.k !== 'field' && found.k !== 'static') return false;
    const owner = e.k === 'name' ? undefined : e.k === 'staticMember' ? e.cls : found.k === 'field' && found.x.type?.k === 'class' ? found.x.type.name : '';
    const cls = owner === undefined ? undefined : this.symbols.classes.get(owner.toLowerCase());
    const field = owner === undefined ? this.ownField(e.name.toLowerCase()) : cls && findField(cls, e.name);
    if (!field?.decl.modifiers.includes('readonly')) return false;
    return field.owner !== this.cls || this.host?.name.toLowerCase() !== (field.isStatic ? 'typenew' : 'new');
  }

  private target(e: Expr): Expr {
    if (e.k === 'name' || e.k === 'member' || e.k === 'staticMember') {
      const { start, end } = e;
      const name = e.name;
      const found = this.expr(e);
      if (found.type!.k === 'error') return found;
      if ((found.k === 'name' || found.k === 'static') && found.constant) {
        this.bag.add('name', `${name} is a const, so its value cannot change.`, start, end);
        found.type = ERROR;
      } else if (this.isFixed(e, found)) {
        this.bag.add('name', `${name} is readonly, so it gets its value in the constructor or where it is declared, and not here.`, start, end);
        found.type = ERROR;
      } else if (found.k === 'field' && found.x.type?.k === 'record' && found.index < SYSTEM_FIELDS.length) {
        this.bag.unsupported(`a value for the field ${name}, which the system fills`, start, end);
        found.type = ERROR;
      } else if (this.isPartOfForm(found, name)) {
        this.bag.unsupported(`another value for ${name}, which belongs to the form. Change its fields, or declare another variable`, start, end);
        found.type = ERROR;
      } else if (found.k !== 'name' && found.k !== 'static' && found.k !== 'field') {
        this.bag.add('name', `${name} cannot get a value.`, start, end);
        found.type = ERROR;
      }
      return found;
    }
    if (e.k === 'index' || e.k === 'fieldById') return this.expr(e);
    if (e.k === 'byref') return this.target(e.x);
    this.bag.add('syntax', 'Only a variable can get a value.', e.start, e.end);
    e.type = ERROR;
    return e;
  }

  // ---- values

  /** A text such as "@Shop:Toy" is the text of the label. */
  private label(e: Expr & { k: 'str' }): Expr {
    const found = findLabel(this.symbols.labels, e.value);
    if (!found) {
      this.bag.unsupported(`the labels of F&O. The project has no label file ${/^@([A-Za-z_]\w*?)(:|\d+$)/.exec(e.value)![1]}`, e.start, e.end);
      return e;
    }
    this.unit.uses.add(found.file.file);
    return found.row ? { ...e, value: found.row.text } : e;
  }

  /** Checks an expression whose value is used. */
  value(e: Expr): Expr {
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
  assignable(x: Expr, type: Type, what: string): Expr {
    // The reference: byref changes nothing for a method of X++.
    if (x.k === 'byref') return this.assignable(x.x, type, what);
    const from = x.type!;
    if (from.k === 'error' || type.k === 'error') return x;
    if (from.k === 'clr' || type.k === 'clr') return this.net.assignable(x, type, what);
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
    // Conformance pN02 and pN07: null is an empty record.
    if (from.k === 'null' && type.k === 'record') return { k: 'newRecord', type, start: x.start, end: x.end };
    if (isMembered(from) && isMembered(type)) return this.castTo(x, from, type, what);
    if (from.k === 'enum' && type.k === 'enum') return from.name === '' || type.name === '' ? this.convert(x, type) : refuse();
    if (isNumber(from) && (isNumber(type) || type.k === 'boolean' || type.k === 'enum')) return this.convert(x, type);
    if (from.k === 'enum' && (isNumber(type) || type.k === 'boolean')) return this.convert(x, type);
    // Real F&O code does this: DEVSQLReportsProcess gives true to a NoYes, and a method active returns a boolean as its int (XppTools).
    if (from.k === 'boolean' && (type.k === 'int' || (type.k === 'enum' && type.name === 'NoYes'))) return this.convert(x, type);
    if (type.k === 'str' || from.k === 'str' || from.k === 'date' || type.k === 'date' || from.k === 'utcdatetime' || type.k === 'utcdatetime') {
      if (type.k === 'boolean' || type.k === 'guid' || from.k === 'guid' || (from.k === 'date' && type.k === 'utcdatetime') || (from.k === 'utcdatetime' && type.k === 'date')) {
        return refuse();
      }
      let hint = '';
      if (type.k === 'str') {
        const by: Partial<Record<Type['k'], string>> = { int: 'int2Str', int64: 'int642Str', enum: 'enum2Str', container: 'con2Str' };
        hint = by[from.k] ? ` Use ${by[from.k]} or strFmt.` : isMembered(from) || from.k === 'null' ? '' : ' Use strFmt.';
      }
      const reads = from.k === 'str' ? ({ int: 'str2Int', int64: 'str2Int64', real: 'str2Num' } as Partial<Record<Type['k'], string>>)[type.k] : undefined;
      if (reads) hint = ` Use ${reads} to read a number from a text.`;
      // The reference: there are no automatic conversions for these types.
      this.bag.add('type', `${what} ${aType(type)}, but this value is ${aType(from)}.${hint}`, x.start, x.end, reads ? [around(x, reads)] : hint ? [asText(x)] : []);
      return x;
    }
    // The reference: a simple value is never null (variables), and an Object holds no simple value (operators).
    if (from.k === 'null' || isMembered(from) !== isMembered(type)) {
      this.bag.add('type', `${what} ${aType(type)}, but this value is ${aType(from)}.${from.k === 'null' ? ' Only an object or a record can be null.' : ''}`, x.start, x.end);
      return x;
    }
    return refuse();
  }

  /** The symbol of a class of the project. */
  private classOf(name: string): ClassSymbol | undefined {
    return this.symbols.classes.get(name.toLowerCase());
  }

  /** Is each object of the class "name" also one of "other"? */
  private isKind(name: string, other: string): boolean {
    if ((other.toLowerCase() === 'object' && !this.classOf(name)?.table) || name.toLowerCase() === other.toLowerCase()) return true;
    const [cls, above] = [this.classOf(name), this.classOf(other)];
    if (above) return cls !== undefined && derivesFrom(cls, above);
    for (let c: string | undefined = cls?.system ?? name; c; c = systemParent(c)) if (c.toLowerCase() === other.toLowerCase()) return true;
    return false;
  }

  private castTo(x: Expr, { name: from, k }: Member, type: Member, what: string): Expr {
    const to = type.name;
    if (this.isKind(from, to)) return x;
    // The reference: this compiles when one class comes from the other one, and the program checks the object.
    if (this.isKind(to, from)) return { k: 'asA', x, key: typeKey(type), strict: true, type, start: x.start, end: x.end };
    if (this.classOf(from)?.decl.isInterface || this.classOf(to)?.decl.isInterface) {
      return this.refuse(`${aType({ k: 'class', name: from })} as the value of ${aType(type)}. Use as`, { ...x });
    }
    this.bag.add('type', `${what} ${aType(type)}, but this value is ${k === 'record' ? `a record of ${from}` : aType({ k: 'class', name: from })}.`, x.start, x.end);
    return x;
  }

  condition(e: Expr): Expr {
    return this.truth(this.value(e));
  }

  /** Every value works as a condition: 0, an empty text and an object that is not set are false (reference, boolean). */
  private truth(x: Expr): Expr {
    const type = x.type!;
    if (type.k === 'error' || type.k === 'boolean') return x;
    if (type.k === 'clr') return this.net.truth(x);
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
      if (equality && a.k === 'class' && b.k === 'class' && (this.isKind(a.name, b.name) || this.isKind(b.name, a.name))) return a;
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
        return LABEL_ID.test(e.value) ? this.label(e) : e;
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
        if (e.op === 'is' || e.op === 'as') return this.kindTest(e);
        if (e.op === 'in') return this.queries.isIn(e);
        e.left = this.value(e.left);
        e.right = this.value(e.right);
        return this.binary(e);
      case 'conditional':
        return this.conditional(e);
      case 'container':
        e.items = e.items.map((item) => this.stored(this.assignable(this.value(item), ANYTYPE, 'An element is')));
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
          // Conformance pL15 to pL17.
          const hint = type.k === 'container' ? ' Use conPeek for a container.' : type.k === 'clr' ? this.net.indexHint(type.name) : '';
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
      case 'super':
        return this.super(e);
      case 'next':
        return this.next(e);
      case 'fieldById': {
        const id = this.assignable(this.value(e.id), INT, 'The number of a field is');
        const column = this.queries.columnById(e.x, id, e);
        if (column) return column;
        e.id = id;
        e.x = this.value(e.x);
        const type = e.x.type!;
        e.type = type.k === 'record' ? ANYTYPE : ERROR;
        if (type.k !== 'record' && type.k !== 'error') this.bag.add('type', `.( ) needs a record of a table, but this is ${aType(type)}.`, e.x.start, e.x.end);
        return e;
      }
      case 'selectExpr':
        return this.queries.expression(e);
      case 'handler':
        return this.refuse('eventhandler outside of += and -=', e);
      case 'byref':
        e.x = this.target(e.x);
        e.type = e.x.type;
        return e;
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
    const type = thisType(this.cls);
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
    const field = this.ownField(key);
    if (field?.owner.table) {
      this.bag.add('name', `${field.name} is a field of the table. Write this.${field.name}.`, e.start, e.end, [change(`this.${field.name}`, e.start, e.end)]);
      e.type = ERROR;
      return e;
    }
    if (field) {
      if (field.owner !== this.cls) this.access(field.decl.modifiers, field.owner, field.name, e.start, e.end);
      this.obsolete(field.decl.attributes, field.name, e);
      if (field.isStatic) return this.staticField(field, e.start, e.end);
      if (this.host?.info!.self) return { k: 'field', x: this.self(e.start, e.end), index: field.index, type: field.type, start: e.start, end: e.end };
      this.bag.add('name', `${field.name} belongs to an object of ${this.cls!.name}, but this method is static.`, e.start, e.end);
      e.type = ERROR;
      return e;
    }
    const outer = this.outside(key, e);
    if (outer) return outer;
    const system = SYSTEM_OBJECTS.get(key);
    if (!system && isNamespace(e.name)) {
      this.bag.add('name', `${e.name} is a namespace of .NET. A static method or value needs :: in front of its name, such as System.Math::Abs(-1).`, e.start, e.end);
      e.type = ERROR;
      return e;
    }
    if (system) return { k: 'system', name: system, type: { k: 'class', name: system }, start: e.start, end: e.end };
    e.type = ERROR;
    const names = [...this.scopes.flatMap((s) => s.locals.map((l) => this.method.info!.slots[l.slot]?.name ?? l.name)), ...(this.cls ? this.memberNames(this.cls.target ?? this.cls, '', 'fields') : [])];
    const better = nearest(e.name, names);
    this.bag.add(
      'name', `There is no variable ${e.name} here. ${better === undefined ? `Declare it first, such as int ${e.name};` : `Did you mean ${better}?`}`,
      e.start, e.end, better === undefined ? [] : [change(better, e.start, e.end)],
    );
    return e;
  }

  /** element, which is the form, and the variables of the form for the code of its data source and buttons. */
  private outside(key: string, { start, end }: { start: number; end: number }): Expr | undefined {
    if (key === 'element' && (this.cls?.target ?? this.cls)?.form) return this.self(start, end);
    const found = outerField(this.symbols, this.cls, key);
    if (!found) return undefined;
    const { form, field, link } = found;
    if (field?.isStatic) return this.staticField(field, start, end);
    const element: Expr = { k: 'field', x: this.self(start, end), index: link, type: { k: 'class', name: form.name }, start, end };
    return field ? { k: 'field', x: element, index: field.index, type: field.type, start, end } : element;
  }

  /** A variable of this class, of its base classes, or of the class that it extends. */
  private ownField(key: string): FieldSymbol | undefined {
    const { cls } = this;
    if (!cls) return undefined;
    return cls.fields.get(key) ?? findField(cls.target ?? cls, key);
  }

  /** [SysObsolete('...', true)]: using it is an error (reference, attribute classes). */
  private obsolete(attributes: Attribute[], name: string, at: { start: number; end: number }): void {
    const found = findAttribute(attributes, 'SysObsolete');
    const [text, isError] = found?.args ?? [];
    if (isError?.k === 'bool' && isError.value) {
      this.bag.add('name', `${name} is obsolete, so it cannot be used.${text?.k === 'str' && text.value ? ` ${text.value}` : ''}`, at.start, at.end);
    }
  }

  /** An element of a container. It can be an object of .NET (conformance pB58), but not one of X++ (reference, containers). */
  private stored(item: Expr): Expr {
    const from = item.k === 'convert' ? item.x : item;
    if (from.type?.k === 'class') this.bag.add('type', `An object of ${from.type.name} cannot be added to a container. If the class has pack, add object.pack().`, item.start, item.end);
    return item;
  }

  private staticField(field: FieldSymbol, start: number, end: number): Expr {
    return { k: 'static', index: field.index, constant: field.isConst, type: field.type, start, end };
  }

  /** The .NET type in front of ::, when the name is none of X++. "error" when it has a message already. */
  private netOwner(e: Extract<Expr, { k: 'staticMember' | 'staticCall' }>): string | undefined {
    const key = e.cls.toLowerCase();
    if (!e.ref && (this.symbols.enums.has(key) || this.symbols.classes.has(key) || SYSTEM_CLASSES.has(key))) return undefined;
    return this.net.owner(e);
  }

  private staticMember(e: Extract<Expr, { k: 'staticMember' }>): Expr {
    e.type = ERROR;
    const owner = this.netOwner(e);
    if (owner !== undefined) return owner === 'error' ? e : this.net.staticMember(owner, e);
    const key = e.cls.toLowerCase();
    const info = this.symbols.enums.get(key);
    if (info) {
      if (info.file) this.unit.uses.add(info.file);
      const element = findElement(info, e.name);
      if (element) return { k: 'int', value: element.value, type: { k: 'enum', name: info.name }, start: e.start, end: e.end };
      if (info.name === 'Timezone' && /^GMT/i.test(e.name)) {
        this.bag.unsupported(`the time zone ${e.name}. The playground knows only ${info.elements[0].name}`, e.nameStart, e.end);
        return e;
      }
      const names = info.elements.map((x) => x.name);
      const list = names.length > 6 ? `${names.slice(0, 6).join(', ')} and others` : names.join(', ');
      const better = nearest(e.name, names);
      this.bag.add('name', `The enum ${info.name} has no value ${e.name}. It has: ${list}.`, e.nameStart, e.end, better === undefined ? [] : [change(better, e.nameStart, e.end)]);
      return e;
    }
    const cls = this.symbols.classes.get(key);
    if (cls) {
      this.use(cls, e);
      const field = findField(cls, e.name);
      if (field?.isStatic) {
        if (field.owner !== cls && field.owner.target !== cls) {
          return this.refuse(`${cls.name}::${field.name}, which belongs to ${field.owner.name}. Write ${field.owner.name}::${field.name}`, e);
        }
        this.access(field.decl.modifiers, field.owner, field.name, e.nameStart, e.end);
        return this.staticField(field, e.start, e.end);
      }
      const problem = field ? `${cls.name}.${field.name} is not static, so it needs an object.` : `The class ${cls.name} has no static variable ${e.name}.`;
      this.bag.add('name', problem, e.nameStart, e.end);
      return e;
    }
    this.unknown(`enum or class ${e.cls}`, e.start, e.start + e.cls.length, e.cls, this.typeNames());
    return e;
  }

  /**
   * Private members belong to their class. Protected ones also work in classes that extend it.
   * internal means the model, which is the whole project here.
   */
  private access(modifiers: string[], owner: ClassSymbol, name: string, start: number, end: number): void {
    const word = modifiers.includes('internal') ? undefined : modifiers.find((m) => m === 'private' || m === 'protected');
    if (!word || this.cls === owner) return;
    const inside = this.cls?.target ?? this.cls;
    if (word === 'protected' && inside && derivesFrom(inside, owner.target ?? owner)) return;
    const who = word === 'private' ? `only ${owner.name}` : `only ${owner.name} and the classes that extend it`;
    this.bag.add('name', `${owner.name}.${name} is ${word}, so ${who} can use it.`, start, end);
  }

  private member(e: Extract<Expr, { k: 'member' }>): Expr {
    const column = this.queries.column(e);
    if (column) return column;
    const ofStatic = e.x.k === 'staticMember';
    // An assignment looked at it already.
    if (!e.x.type) e.x = this.value(e.x);
    const type = e.x.type!;
    e.type = ERROR;
    if (type.k === 'error') return e;
    if (type.k === 'clr') return this.net.member(e, ofStatic);
    if (!isMembered(type)) {
      this.bag.add('type', `${aType(type)} has no variables, so .${e.name} does not work.`.replace(/^a/, 'A'), e.nameStart, e.end);
      return e;
    }
    const cls = this.symbols.classes.get(type.name.toLowerCase());
    if (!cls) {
      this.unknown(`variable ${e.name} of ${type.name}`, e.nameStart, e.end);
      return e;
    }
    const names = this.memberNames(cls, '', 'fields');
    const better = nearest(e.name, names);
    const field = this.cls && (this.cls === cls || this.cls.target === cls) ? this.ownField(e.name.toLowerCase()) : findField(cls, e.name);
    if (cls.table && !this.tableField(cls, e.name, { start: e.nameStart, end: e.end })) return e;
    if (!field || field.isStatic) {
      const problem = field ? `${field.name} is static. Write ${cls.name}::${field.name}.` : cls.decl.pasted ? comesFromClass(e.name) : `The class ${cls.name} has no variable ${e.name}.${near(e.name, names)}`;
      this.bag.add('name', problem, e.nameStart, e.end, field ? [change(`${cls.name}::${field.name}`, e.x.start, e.end)] : better === undefined ? [] : [change(better, e.nameStart, e.end)]);
      return e;
    }
    // Without a modifier, a variable of a class is protected (reference, classes).
    const { modifiers } = field.decl;
    this.access(modifiers.includes('public') ? modifiers : [...modifiers, 'protected'], field.owner, field.name, e.nameStart, e.end);
    this.obsolete(field.decl.attributes, field.name, { start: e.nameStart, end: e.end });
    // A variable of the base table can hold another kind of record a moment later.
    const guard = field.owner.table && field.owner.base?.base ? typeKey(recordType(field.owner)) : undefined;
    return { k: 'field', x: e.x, index: field.index, guard, type: field.type, start: e.start, end: e.end };
  }

  private conditional(e: Extract<Expr, { k: 'conditional' }>): Expr {
    e.test = this.condition(e.test);
    e.yes = this.value(e.yes);
    e.no = this.value(e.no);
    let [a, b] = [e.yes.type!, e.no.type!];
    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') return e;
    if (a.k === 'clr' || b.k === 'clr') {
      const net = this.net.conditional(e);
      if (net) return net;
      [a, b] = [e.yes.type!, e.no.type!];
    }
    if (isNumber(a) && isNumber(b)) {
      // Conformance pI32: with an int and a real, the result is a real.
      e.type = a.k === 'real' || b.k === 'real' ? REAL : a.k === 'int64' || b.k === 'int64' ? INT64 : INT;
      e.yes = this.convert(e.yes, e.type);
      e.no = this.convert(e.no, e.type);
    } else if (a.k === 'str' && b.k === 'str') {
      e.type = STR;
    } else if (sameType(a, b) && a.k !== 'array') {
      e.type = a;
    } else if (isMembered(a) && a.k === b.k && (this.isKind(a.name, b.name) || this.isKind(b.name, a.name))) {
      e.type = this.isKind(a.name, b.name) ? b : a;
    } else if (a.k === 'class' && b.k === 'null') {
      e.type = a;
    } else if (a.k === 'null' && b.k === 'class') {
      e.type = b;
    } else if (HELD.has(a.k === 'anytype' ? b.k : b.k === 'anytype' ? a.k : 'error')) {
      // Real F&O code has this (DEVSQLQueryExecute of XppTools). No source tells the type of the result, so both values must have the same one.
      e.type = a.k === 'anytype' ? b : a;
      if (a.k === 'anytype') e.yes = { ...this.convert(e.yes, b), same: true } as Expr;
      else e.no = { ...this.convert(e.no, a), same: true } as Expr;
    } else {
      this.bag.unsupported(`? : with ${aType(a)} and ${aType(b)}`, e.start, e.end);
    }
    return e;
  }

  private unary(e: Extract<Expr, { k: 'unary' }>): Expr {
    e.x = this.value(e.x);
    if (e.op === '!') {
      e.x = this.truth(e.x);
      e.type = BOOLEAN;
      return e;
    }
    if (e.x.type!.k === 'clr') {
      const net = this.net.negate(e);
      if (net) return net;
    }
    const type = e.x.type!;
    e.type = type;
    if (type.k === 'error') return e;
    if (e.op === '-' ? !isNumber(type) : !isWhole(type)) {
      if (['boolean', 'enum', 'anytype'].includes(type.k)) this.bag.unsupported(`${e.op} on ${aType(type)}`, e.start, e.end);
      else this.bag.add('type', `${e.op} needs a number, but this is ${aType(type)}.`, e.start, e.end);
      e.type = ERROR;
    }
    return e;
  }

  /** object is Name, object as Name */
  private kindTest(e: Extract<Expr, { k: 'binary' }>): Expr {
    const { start, end, right, op } = e;
    const x = this.value(e.left);
    e.type = ERROR;
    if (right.k !== 'name' && right.k !== 'typeName') {
      this.bag.add('syntax', `The name of a class belongs behind ${op}.`, right.start, right.end);
      return e;
    }
    const type = this.resolve(right.k === 'typeName' ? right.ref : { name: right.name, start: right.start, end: right.end });
    if (type.k === 'error' || x.type!.k === 'error') return e;
    if (type.k === 'clr' || x.type!.k === 'clr') return this.net.kindTest(e, x, type);
    if (!isMembered(type)) {
      this.bag.add('type', `${op} needs the name of a class or table, but ${right.k === 'name' ? right.name : right.ref.name} is ${aType(type)}.`, right.start, right.end);
      return e;
    }
    if (!isMembered(x.type!)) return this.refuse(`${op} with ${aType(x.type!)}`, e);
    const [a, b] = [this.classOf(x.type!.name), this.classOf(type.name)];
    if (!this.isKind(x.type!.name, type.name) && !this.isKind(type.name, x.type!.name) && !a?.decl.isInterface && !b?.decl.isInterface) {
      return this.refuse(`${op} between ${typeName(x.type!)} and ${type.name}, which have nothing to do with each other`, e);
    }
    const key = typeKey(type);
    return op === 'is' ? { k: 'isA', x, key, type: BOOLEAN, start, end } : { k: 'asA', x, key, type, start, end };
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
    e.type = ERROR;
    if (a.k === 'error' || b.k === 'error') {
      if (ORDER.has(op) || EQUALITY.has(op) || op === 'like') e.type = BOOLEAN;
      return e;
    }
    if ((a.k === 'clr' || b.k === 'clr') && a.k !== 'anytype' && b.k !== 'anytype' && op !== 'like') {
      const net = this.net.binary(e);
      if (net) return net;
      [a, b] = [e.left.type!, e.right.type!];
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
        const other = a.k === 'str' ? e.right : e.left;
        this.bag.add('type', `${op} does not work between ${aType(a)} and ${aType(b)}.${hint}`, e.start, e.end, hint && !isMembered(other.type!) && other.type!.k !== 'null' ? [asText(other)] : []);
        return e;
      }
      // The reference (dates): two dates have a difference, but no sum.
      if (op === '+' && a.k === 'date' && b.k === 'date') {
        this.bag.add('type', 'Two dates cannot be added. date - date gives the days between them, and date + int a later date.', e.start, e.end);
        e.type = ERROR;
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

  /** A method that stands in the file without a class. Code beside it calls it like a function. */
  private callPasted(e: Extract<Expr, { k: 'call' }>): Expr | undefined {
    const decl = this.unit.ast.classes.find((c) => c.pasted);
    const method = decl?.methods.find((m) => m.name.toLowerCase() === e.name.toLowerCase());
    if (!decl || !method || method.name.toLowerCase() === 'new') return undefined;
    // Two methods without modifiers could also be functions, and there the called one stands first.
    const isPlain = (m?: MethodDecl): boolean => m !== undefined && !m.modifiers.length && !m.attributes.length;
    if (this.cls && !(this.cls.decl === decl && isPlain(method) && isPlain(this.host) && method.start <= this.host!.start)) return undefined;
    const { start, end } = e;
    e.args = e.args.map((a) => this.value(a));
    e.type = method.info!.returns;
    const args = this.passed(method, method.name, e);
    const isStatic = method.info!.self === 0;
    decl.pasted!.calls.push({ at: start, method, text: isStatic ? `${decl.name}::` : this.cls ? 'this.' : `new ${decl.name}().` });
    const x = isStatic ? undefined : this.cls ? this.self(start, end) : this.value({ k: 'new', cls: decl.name, args: [], start, end });
    return args ? { k: 'invoke', method, x, args, type: e.type, start, end } : e;
  }

  private call(e: Extract<Expr, { k: 'call' }>): Expr {
    const own = this.findFunction(e.name);
    if (own) {
      e.args = e.args.map((a) => this.value(a));
      const args = this.passed(own, own.name, e);
      e.type = own.info!.returns;
      if (!args) return e;
      return { k: 'invoke', method: own, args, link: this.method.info!.isLocal ? 'outer' : 'here', type: own.info!.returns, start: e.start, end: e.end };
    }
    const pasted = this.callPasted(e);
    if (pasted) return pasted;
    const special = this.special(e);
    if (special) return special;
    e.args = e.args.map((a) => this.value(a));
    const index = builtinIndex(e.name);
    if (index !== undefined) return this.builtin(index, e.args, e);
    e.type = ERROR;
    const known = runtimeFunctionName(e.name);
    const owner = this.symbols.systemExtensions.get('global')?.find((c) => c.methods.get(e.name.toLowerCase())?.info!.self === 0);
    if (owner) {
      const global = owner.methods.get(e.name.toLowerCase())!;
      this.use(owner);
      const args = this.passed(global, global.name, e);
      return args ? { k: 'invoke', method: global, args, type: global.info!.returns, start: e.start, end: e.end } : e;
    }
    const method = this.cls && (this.cls.methods.get(e.name.toLowerCase()) ?? findMethod(this.cls.target ?? this.cls, e.name)?.method);
    if (known) this.bag.unsupported(`the function ${known}`, e.start, e.nameEnd);
    else if (method) {
      const how = method.info!.self ? `this.${method.name}(...) to call this method` : `${this.cls!.name}::${method.name}(...) to call this static method`;
      this.bag.add('name', `Write ${how}.`, e.start, e.nameEnd, [change(how.split('(')[0], e.start, e.nameEnd)]);
    } else if (this.declaredLater(e.name)) {
      this.bag.add('name', `The function ${e.name} must stand before the place where it is called.`, e.start, e.nameEnd);
    } else this.unknown(`function ${e.name}`, e.start, e.nameEnd, e.name, BUILTINS.filter((b) => !b.cls).map((b) => b.name), FUNCTION_HABITS[e.name.toLowerCase()]);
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
      case 'extendedtypestr': {
        const known = first?.k === 'name' && e.args.length === 1 ? EXTENDED.find((t) => t.name.toLowerCase() === first.name.toLowerCase()) : undefined;
        if (known) return text(known.name);
        return first?.k === 'name' ? (this.unknown(`extended data type ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of an extended data type');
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
      case 'tablestr':
      case 'tablenum': {
        const cls = first?.k === 'name' && e.args.length === 1 ? this.tableOf(first.name) : undefined;
        if (!cls) return this.noTable(e, first) ?? wrong('the name of a table');
        return word === 'tablestr' ? text(cls.name) : { k: 'int', value: tableId(cls.name, cls.index), type: INT, start, end };
      }
      case 'fieldstr':
      case 'fieldnum':
      case 'indexstr': {
        const [, member] = e.args;
        if (first?.k !== 'name' || member?.k !== 'name' || e.args.length !== 2) return wrong(`the names of a table and ${word === 'indexstr' ? 'an index' : 'a field'}`);
        const cls = this.tableOf(first.name);
        if (!cls) return this.noTable(e, first)!;
        if (word === 'indexstr') {
          const index = tableIndexes(cls).find((x) => x.name.toLowerCase() === member.name.toLowerCase());
          return index ? text(index.name) : wrong(`an index of ${cls.name}, but there is no ${member.name}`);
        }
        const field = this.tableField(cls, member.name, member);
        if (!field) return { ...e, type: ERROR };
        return word === 'fieldstr' ? text(field.name) : { k: 'int', value: fieldId(field.index), type: INT, start, end };
      }
      case 'fieldpname':
      case 'tablepname': {
        const [, member] = e.args;
        if (first?.k !== 'name' || (word === 'fieldpname' ? member?.k !== 'name' || e.args.length !== 2 : e.args.length !== 1)) return wrong(`the name${word === 'fieldpname' ? 's of a table and a field' : ' of a table'}`);
        const cls = this.tableOf(first.name);
        if (!cls) return this.noTable(e, first)!;
        if (member?.k !== 'name') return text(cls.table!.label || cls.name);
        const field = this.tableField(cls, member.name, member);
        if (!field) return { ...e, type: ERROR };
        if (field.index < SYSTEM_FIELDS.length) return this.refuse('fieldPName for a field of the system', e);
        return text(field.owner.table!.fields.find((f) => f.name === field.name)!.label || field.name);
      }
      case 'extendedtypenum': {
        const at = first?.k === 'name' && e.args.length === 1 ? EXTENDED.findIndex((t) => t.name.toLowerCase() === first.name.toLowerCase()) : -1;
        if (at >= 0) return { k: 'int', value: FIRST_EXTENDED + at, type: INT, start, end };
        return first?.k === 'name' ? (this.unknown(`extended data type ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of an extended data type');
      }
      case 'querystr':
        return this.refuse('queryStr, because the playground has no query files', e);
      case 'classstr':
      case 'classnum': {
        if (first?.k === 'name' && this.classOf(first.name)?.table) return wrong(`the name of a class, but ${first.name} is a table. Use ${word === 'classstr' ? 'tableStr' : 'tableNum'}`);
        const name = first?.k === 'name' && e.args.length === 1 ? (this.classOf(first.name)?.name ?? SYSTEM_CLASSES.get(first.name.toLowerCase())) : undefined;
        if (!name) return first?.k === 'name' ? (this.unknown(`class ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of a class');
        const cls = this.classOf(name);
        if (cls) this.use(cls);
        return word === 'classstr' ? text(name) : { k: 'int', value: classId(name, this.symbols.classes), type: INT, start, end };
      }
      case 'tablemethodstr':
      case 'tablestaticmethodstr':
      case 'methodstr':
      case 'staticmethodstr':
      case 'delegatestr': {
        const [, member] = e.args;
        if (first?.k !== 'name' || member?.k !== 'name' || e.args.length !== 2) return wrong('the names of a class and a method');
        const cls = this.classOf(first.name);
        if (word.startsWith('table') && !cls?.table) return this.noTable(e, first)!;
        const isStatic = word.endsWith('staticmethodstr');
        const method = cls && originalMethod(cls, member.name)?.method;
        const index = systemMember(cls?.system ?? first.name, member.name);
        if (cls) this.use(cls);
        if (!cls && !SYSTEM_CLASSES.has(first.name.toLowerCase())) return (this.unknown(`class ${first.name}`, first.start, first.end), { ...e, type: ERROR });
        const fits = word === 'delegatestr' ? method?.isDelegate : method ? method.info!.self === (isStatic ? 0 : 1) : index !== undefined && (BUILTINS[index].instance ?? false) !== isStatic;
        if (fits) return text(member.name);
        if (!cls) return (this.unknown(`method ${first.name}.${member.name}`, member.start, member.end), { ...e, type: ERROR });
        return wrong(`a ${isStatic ? 'static method' : word === 'delegatestr' ? 'delegate' : 'method'} of ${cls.name}, but there is no ${member.name}`);
      }
      case 'varstr': {
        if (first?.k !== 'name' || e.args.length !== 1) return wrong('the name of a variable');
        const checked = this.value(first);
        return checked.type!.k === 'error' ? { ...e, type: ERROR } : text(first.name);
      }
      case 'enumnum': {
        const info = first?.k === 'name' && e.args.length === 1 ? this.symbols.enums.get(first.name.toLowerCase()) : undefined;
        if (!info) return first?.k === 'name' ? (this.unknown(`enum ${first.name}`, first.start, first.end), { ...e, type: ERROR }) : wrong('the name of an enum');
        if (info.file) this.unit.uses.add(info.file);
        return { k: 'int', value: enumId(info.name, this.symbols.enums), type: INT, start, end };
      }
      case 'formdatasourcestr':
      case 'formcontrolstr': {
        const [, second] = e.args;
        if (first?.k !== 'name' || second?.k !== 'name' || e.args.length !== 2) return wrong(word === 'formcontrolstr' ? 'a form and one of its buttons' : 'a form and its data source');
        const form = this.symbols.classes.get(first.name.toLowerCase());
        if (!form?.form) return (this.unknown(`form ${first.name}`, first.start, first.end), { ...e, type: ERROR });
        this.use(form);
        const names = word === 'formcontrolstr' ? form.form.buttons.map((b) => b.name) : [form.form.table];
        const name = names.find((n) => n.toLowerCase() === second.name.toLowerCase());
        if (!name) return (this.bag.add('name', `The form ${form.name} has no ${word === 'formcontrolstr' ? 'button' : 'data source'} ${second.name}.`, second.start, second.end), { ...e, type: ERROR });
        return text(name);
      }
      case 'identifierstr':
      case 'literalstr':
      case 'formstr':
      case 'menuitemdisplaystr':
        if (word === 'literalstr' && first?.k === 'str') return text(first.value);
        if (word === 'formstr' && first?.k === 'name' && e.args.length === 1) {
          const form = this.symbols.classes.get(first.name.toLowerCase());
          if (form?.form) return (this.use(form), text(form.name));
        }
        return first?.k === 'name' && e.args.length === 1 ? text(first.name) : wrong('a name');
      case 'funcname':
        if (e.args.length) return undefined;
        if (this.method.info!.isLocal || !this.cls) return this.refuse('funcName outside of a method of a class', e);
        // The reference: the name of the class stands in front.
        return text(`${this.cls.name}${this.method.info!.self ? '.' : '::'}${this.method.name}`);
    }
    return undefined;
  }

  /** Reports a name that belongs to no table. */
  private noTable(e: Expr, name: Expr | undefined): Expr | undefined {
    if (name?.k !== 'name') return undefined;
    if (this.classOf(name.name) || this.symbols.enums.has(name.name.toLowerCase())) this.bag.add('name', `${name.name} is not a table.`, name.start, name.end);
    else this.unknown(`table ${name.name}`, name.start, name.end);
    return { ...e, type: ERROR };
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
        if (!parameter && ['class', 'record', 'container', 'array', 'null'].includes(v.type!.k) && !builtin.elements) {
          return this.refuse(`${aType(v.type!)} in ${title}`, v);
        }
        const fits = this.assignable(v, parameter?.type ?? ANYTYPE, `${title} needs`);
        return i > 1 && (builtin.name === 'conIns' || builtin.name === 'conPoke') ? this.stored(fits) : fits;
      }),
    ];
    node.type = typeof builtin.returns === 'function' ? builtin.returns(given.map((v) => v.type!)) : builtin.returns;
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
    const owner = this.netOwner(e);
    if (owner !== undefined) return owner === 'error' ? e : this.net.staticCall(owner, e);
    const key = e.cls.toLowerCase();
    const cls = this.symbols.classes.get(key);
    if (!cls) {
      const system = SYSTEM_CLASSES.get(key);
      const index = memberIndex(key, e.name);
      if (index !== undefined && !BUILTINS[index].instance) return this.builtin(index, e.args, e);
      if (!system) this.unknown(`class ${e.cls}`, e.start, e.start + e.cls.length, e.cls, this.typeNames());
      else if (system === 'Global' && (builtinIndex(e.name) !== undefined || runtimeFunctionName(e.name))) {
        // Conformance pI38.
        this.bag.add('name', `${e.name} does not belong to the class Global. Leave out Global::.`, e.start, e.nameEnd);
      } else this.unknown(`method ${system}::${e.name}`, e.nameStart, e.nameEnd, e.name, this.memberNames(undefined, system, 'methods', true));
      return e;
    }
    this.use(cls, e);
    const found = this.findStatic(cls, e.name);
    if (!found) {
      const other = findMethod(cls, e.name);
      if (other && !other.method.info!.self) {
        return this.refuse(`${cls.name}::${other.method.name}, which belongs to ${other.owner.name}. Write ${other.owner.name}::${other.method.name}`, e);
      }
      const names = this.memberNames(cls, '', 'methods', true);
      const better = other ? undefined : nearest(e.name, names);
      const problem = other ? `${cls.name}.${other.method.name} is not static, so it needs an object.` : `The class ${cls.name} has no static method ${e.name}.${near(e.name, names)}`;
      this.bag.add('name', problem, e.nameStart, e.nameEnd, better === undefined ? [] : [change(better, e.nameStart, e.nameEnd)]);
      return e;
    }
    const { method, original } = found;
    this.access(original.method.modifiers, original.owner, method.name, e.nameStart, e.nameEnd);
    this.obsolete(original.method.attributes, method.name, { start: e.nameStart, end: e.nameEnd });
    e.type = method.info!.returns;
    const args = this.passed(original.method, `${cls.name}::${method.name}`, e);
    return args ? { k: 'invoke', method, args, type: e.type, start: e.start, end: e.end } : e;
  }

  /** The files of a class and of everything that belongs to it have to run together. */
  private use(cls: ClassSymbol, at?: { start: number; end: number }): void {
    this.unit.uses.add(cls.file);
    if (at && cls.decl.pasted && cls.file !== this.unit.id && !isSystemFile(this.unit.id)) {
      this.bag.add('name', `There is no class ${cls.name}. The methods in this file stand there without a class.`, at.start, at.end);
    }
  }

  /** A static method of this class or of an extension of it. "original" is the one behind all wrappers. */
  private findStatic(cls: ClassSymbol, name: string): { method: MethodDecl; original: Found } | undefined {
    const key = name.toLowerCase();
    const inside = this.cls?.target === cls && this.cls.methods.get(key);
    if (inside && inside.info!.self === 0 && inside.modifiers.includes('private')) return { method: inside, original: { method: inside, owner: this.cls! } };
    const method = [...cls.extensions, cls].map((c) => c.methods.get(key)).find((m) => m?.info!.self === 0);
    const original = originalMethod(cls, name);
    return method && original && (original.owner === cls || cls.extensions.includes(original.owner)) ? { method, original } : undefined;
  }

  private methodCall(e: Extract<Expr, { k: 'methodCall' }>): Expr {
    e.x = this.value(e.x);
    e.args = e.args.map((a) => this.value(a));
    const type = e.x.type!;
    const { start, end, nameStart, nameEnd } = e;
    e.type = ERROR;
    if (type.k === 'error') return e;
    if (type.k === 'clr') return this.net.methodCall(e);
    if (type.k === 'anytype') return this.refuse('a method of an anytype', e);
    if (!isMembered(type)) {
      const extended = this.extensionCall(e, type);
      if (extended) return extended;
      if (type.k === 'str') {
        // .NET has methods on a text. No source here shows if the real compiler takes them for a str.
        const word = e.name.toLowerCase();
        const ours = e.args.length ? undefined : TEXT_HABITS[word];
        const fixes: Fix[] = ours ? [{ title: `Change to ${ours}(...)`, edits: [{ start: e.x.start, end: e.x.start, text: `${ours}(` }, { start: e.x.end, end, text: ')' }] }] : [];
        this.bag.unsupported(`.${e.name}() on a str.${ours ? ` X++ has the function ${ours}` : TEXT_HINTS[word] ? ` ${TEXT_HINTS[word]}` : ''}`, nameStart, nameEnd, fixes);
        return e;
      }
      this.bag.add('type', `${aType(type)} has no methods, so .${e.name}() does not work.`.replace(/^a/, 'A'), nameStart, nameEnd);
      return e;
    }
    const cls = this.classOf(type.name);
    const inside = this.cls && (!cls || this.cls === cls || this.cls.target === cls) && thisType(this.cls);
    const mine = inside && sameType(inside, type) ? this.cls!.methods.get(e.name.toLowerCase()) : undefined;
    if (cls || mine) {
      const found = mine && (mine.modifiers.includes('private') || !cls) ? { method: mine, owner: this.cls! } : cls && originalMethod(cls, e.name);
      if (found?.method.info!.self) {
        const { method, owner } = found;
        this.access(method.modifiers, owner, method.name, nameStart, nameEnd);
        this.obsolete(method.attributes, method.name, { start: nameStart, end: nameEnd });
        e.type = method.info!.returns;
        const args = this.passed(method, `${typeName(type)}.${method.name}`, e);
        if (!args) return e;
        // A private method cannot be replaced by another class, and the table of the object does not know it.
        if (!cls || method.modifiers.includes('private')) return { k: 'invoke', method, x: e.x, args, type: e.type, start, end };
        return { k: 'send', x: e.x, name: method.name, args, type: e.type, start, end };
      }
      const extended = this.extensionCall(e, type);
      if (extended) return extended;
      if (found) {
        this.bag.add('name', `${found.method.name} is static. Write ${found.owner.name}::${found.method.name}(...).`, nameStart, nameEnd, [change(`${found.owner.name}::${found.method.name}`, e.x.start, nameEnd)]);
        return e;
      }
    }
    const system = cls?.system ?? type.name;
    const index = systemMember(system, e.name);
    if (index !== undefined && BUILTINS[index].instance) {
      const call = this.builtin(index, [e.x, ...e.args], e);
      // A class of the project can have its own version of the method.
      if (call.k !== 'builtin' || !EXTENDABLE.has(system.toLowerCase())) return call;
      return { k: 'send', x: call.args[0], name: BUILTINS[index].name, args: call.args.slice(1), type: call.type, start, end };
    }
    if (!cls && type.name === 'Object') {
      // The reference calls this late binding: the program looks for the method when it runs.
      // Learn, "Variables and data types": toString belongs to Object, so the compiler knows that it takes nothing.
      if (e.name.toLowerCase() === 'tostring' && e.args.length) this.bag.add('type', `toString of an Object takes no value, but ${e.args.length === 1 ? 'one is' : `${e.args.length} are`} here.`, nameStart, end);
      return { k: 'sendLate', x: e.x, name: e.name, args: e.args.map((a) => this.assignable(a, ANYTYPE, 'This value is')), type: ANYTYPE, start, end };
    }
    const extended = this.extensionCall(e, type);
    if (extended) return extended;
    // Conformance pI28.
    if (cls?.table && e.name.toLowerCase() === 'tostring') this.bag.add('name', `The table ${cls.name} has no method ${e.name}.`, nameStart, nameEnd);
    else {
      const names = this.memberNames(cls, system, 'methods');
      const better = nearest(e.name, names);
      if (cls && system === 'Object') this.bag.add('name', cls.decl.pasted ? comesFromClass(e.name) : `The class ${cls.name} has no method ${e.name}.${near(e.name, names)}`, nameStart, nameEnd, better === undefined ? [] : [change(better, nameStart, nameEnd)]);
      else this.unknown(`method ${system}.${e.name}`, nameStart, nameEnd, e.name, names, METHOD_HABITS[system]?.[e.name.toLowerCase()]);
    }
    return e;
  }

  /** A method that an extension adds to a class of the system, or a static one whose first parameter fits the value. */
  private extensionCall(e: Extract<Expr, { k: 'methodCall' }>, type: Type): Expr | undefined {
    const key = e.name.toLowerCase();
    const added = type.k === 'class' ? this.symbols.systemExtensions.get(type.name.toLowerCase())?.find((c) => c.methods.get(key)?.info!.self) : undefined;
    if (added) {
      const method = added.methods.get(key)!;
      this.use(added);
      this.access(method.modifiers, added, method.name, e.nameStart, e.nameEnd);
      const args = this.passed(method, method.name, e);
      return args ? { k: 'invoke', method, x: e.x, args, type: method.info!.returns, start: e.start, end: e.end } : e;
    }
    const found = this.symbols.staticExtensions.get(key)?.find(({ method }) => {
      const [first] = method.info!.params;
      return first && (sameType(first, type) || (isMembered(first) && first.k === type.k && this.isKind(type.name, first.name)));
    });
    if (!found) return undefined;
    this.use(found.owner);
    const args = this.passed(found.method, found.method.name, { ...e, args: [e.x, ...e.args] });
    return args ? { k: 'invoke', method: found.method, args, type: found.method.info!.returns, start: e.start, end: e.end } : e;
  }

  private new(e: Extract<Expr, { k: 'new' }>): Expr {
    const cls = e.ref ? undefined : this.classOf(e.cls);
    // new FormRun(args) makes the form that args names, as classFactory.formRunClass(args) does.
    if (cls?.name === 'FormRun' && isSystemFile(cls.file) && !isSystemFile(this.unit.id)) {
      const { start, end, args } = e;
      return this.value({ k: 'staticCall', cls: cls.name, name: 'playgroundOpen', nameStart: start, nameEnd: end, args, start, end });
    }
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    if (!cls && (e.ref || !SYSTEM_CLASSES.has(e.cls.toLowerCase()))) {
      const net = this.net.type(e.ref ?? { name: e.cls, start: e.start, end: e.end });
      if (net) return net.k === 'clr' ? this.net.create(net.name, e) : e;
    }
    if (!cls) {
      const system = SYSTEM_CLASSES.get(e.cls.toLowerCase());
      const index = memberIndex(e.cls.toLowerCase(), 'new');
      if (index !== undefined) return this.builtin(index, e.args, e);
      if (system) this.bag.unsupported(`new ${system}`, e.start, e.end);
      else if (e.cls.toLowerCase() === 'exception') {
        this.bag.add('name', 'X++ throws a value of the enum Exception. Write throw error("What went wrong");', e.start, e.end, [change('error', e.start, e.start + this.bag.file.text.slice(e.start).indexOf('('))]);
      } else {
        const from = e.start + this.bag.file.text.slice(e.start, e.end).toLowerCase().lastIndexOf(e.cls.toLowerCase(), Math.max(4, this.bag.file.text.slice(e.start, e.end).indexOf('(')));
        this.unknown(`class ${e.cls}`, from, from + e.cls.length, e.cls, this.typeNames(), TYPE_HABITS[e.cls.toLowerCase()]);
      }
      return e;
    }
    this.use(cls, e);
    this.obsolete(cls.decl.attributes, cls.name, e);
    if (cls.table) {
      this.bag.add('name', `${cls.name} is a table. Its records need no new, only a variable: ${cls.name} record;`, e.start, e.end);
      return e;
    }
    if (cls.decl.modifiers.includes('static')) {
      this.bag.add('name', `${cls.name} is a static class, so new does not work. Call its methods with ${cls.name}:: in front.`, e.start, e.end);
      return e;
    }
    const problem = cls.decl.isInterface ? 'an interface' : cls.decl.modifiers.includes('abstract') ? 'abstract' : cls.target || cls.systemTarget ? 'an extension' : '';
    if (problem) {
      const hint = problem === 'an extension' ? '' : ` Use a class that ${problem === 'abstract' ? 'extends' : 'implements'} it.`;
      this.bag.add('name', `${cls.name} is ${problem}, so new does not work.${hint}`, e.start, e.end);
      return e;
    }
    e.type = { k: 'class', name: cls.name };
    e.index = cls.index;
    const creator = this.creator(cls, e);
    if (creator) {
      this.access(creator.method.modifiers, creator.owner, 'new', e.start, e.end);
      const args = this.passed(creator.method, `new ${cls.name}`, e);
      if (args) e.args = args;
      e.creator = creator.method;
    } else if (e.args.length) {
      this.wrongCount(`new ${cls.name}`, 0, 0, e.args.length, e);
    }
    e.inits = initializers(cls);
    return e;
  }

  /** The constructor of a class. Without its own one, that of the base class runs when it needs no values. */
  private creator(cls: ClassSymbol, at: { args: Expr[]; start: number; end: number }): Found | undefined {
    const found = findMethod(cls, 'new');
    if (found && found.owner !== cls && (at.args.length || found.method.params.some((p) => !p.init))) {
      // The reference only says that such a class gets a constructor without parameters.
      this.bag.unsupported(`the constructor of ${found.owner.name} with values for ${cls.name}, which has no method new of its own`, at.start, at.end);
      return undefined;
    }
    return found;
  }

  /** super(...): the same method of the base class. */
  private super(e: Extract<Expr, { k: 'super' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    const { cls, host: method } = this;
    const { start, end } = e;
    if (!cls || !method) {
      this.bag.add('syntax', 'super belongs inside a method of a class.', start, end);
      return e;
    }
    if (cls.target || cls.systemTarget) {
      this.bag.add('syntax', `super does not work in an extension. Use next ${method.name}(...).`, start, end);
      return e;
    }
    if (!method.info!.self) {
      this.bag.add('syntax', 'super does not work in a static method.', start, end);
      return e;
    }
    const isNew = method.name.toLowerCase() === 'new';
    const nothing: Expr = { k: 'null', type: VOID, start, end };
    if (isNew) {
      const found = cls.base && this.creator(cls.base, e);
      this.callsSuper.add(method);
      if (!found) {
        if (e.args.length) this.wrongCount('super', 0, 0, e.args.length, e);
        return nothing;
      }
      this.use(found.owner);
      const args = this.passed(found.method, 'super', e);
      return args ? { k: 'invoke', method: found.method, x: this.self(start, end), args, type: VOID, start, end } : e;
    }
    const found = cls.base && findMethod(cls.base, method.name);
    if (found && !found.method.modifiers.includes('private')) {
      if (found.method.modifiers.includes('abstract')) {
        this.bag.add('name', `${found.owner.name}.${method.name} is abstract, so super has no code to run.`, start, end);
        return e;
      }
      e.type = found.method.info!.returns;
      const args = this.passed(originalMethod(cls.base!, method.name)!.method, 'super', e);
      return args ? { k: 'invoke', method: found.method, x: this.self(start, end), args, type: e.type, start, end } : e;
    }
    const index = systemMember(cls.system, method.name);
    if (index !== undefined) return this.builtin(index, [this.self(start, end), ...e.args], e);
    this.bag.add('name', `super has nothing to call: no base class of ${cls.name} has a method ${method.name}.`, start, end);
    return e;
  }

  /** next method(...): the method behind this wrapper (Chain of Command). */
  private next(e: Extract<Expr, { k: 'next' }>): Expr {
    e.args = e.args.map((a) => this.value(a));
    e.type = ERROR;
    const { cls, host: method } = this;
    const { start, end } = e;
    if (!cls?.target || !method) {
      this.bag.add('syntax', 'next belongs inside a method of a class with [ExtensionOf(...)].', start, end);
      return e;
    }
    if (e.name.toLowerCase() !== method.name.toLowerCase()) {
      this.bag.add('name', `next must call the same method: next ${method.name}(...).`, start, end);
      return e;
    }
    const found = nextMethod(cls, method.name);
    if (found) {
      e.type = found.method.info!.returns;
      const args = this.passed(originalMethod(cls.target, method.name)!.method, `next ${method.name}`, e);
      if (!args) return e;
      const x = method.info!.self ? this.self(start, end) : undefined;
      return { k: 'invoke', method: found.method, x, args, type: e.type, start, end };
    }
    const index = systemMember(cls.target.system, method.name);
    if (index !== undefined) return this.builtin(index, [this.self(start, end), ...e.args], e);
    this.bag.add('name', `${cls.target.name} has no method ${method.name}, so there is nothing for next to call.`, start, end);
    return e;
  }

  /** object.event += eventhandler(...) */
  private subscribe(s: Extract<Stmt, { k: 'assign' }>, handler: Extract<Expr, { k: 'handler' }>): void {
    const { target } = s;
    const wrong = (message: string, at: { start: number; end: number }): void => this.bag.add('type', message, at.start, at.end);
    if (s.op !== '+=' && s.op !== '-=') return wrong('A handler is added with += and removed with -=.', s);
    let delegate: Found | undefined;
    let field: Expr | undefined;
    if (target.k === 'member') {
      const x = this.value(target.x);
      if (x.type!.k === 'error') return;
      const cls = x.type!.k === 'class' ? this.classOf(x.type!.name) : undefined;
      delegate = cls && originalMethod(cls, target.name);
      const symbol = delegate?.owner.fields.get(delegateKey(target.name));
      if (symbol && !symbol.isStatic) field = { k: 'field', x, index: symbol.index, type: ANYTYPE, start: target.start, end: target.end };
    } else if (target.k === 'staticMember') {
      const cls = this.classOf(target.cls);
      if (cls) this.use(cls);
      delegate = cls && originalMethod(cls, target.name);
      const symbol = delegate?.owner.fields.get(delegateKey(target.name));
      if (symbol?.isStatic) field = { k: 'static', index: symbol.index, type: ANYTYPE, start: target.start, end: target.end };
    }
    if (!delegate || !field) return wrong('Only a delegate gets handlers, such as shop.sold += eventhandler(this.count).', target);

    let method: Found | undefined;
    if (handler.x) {
      handler.x = this.value(handler.x);
      if (handler.x.type!.k === 'error') return;
      const cls = handler.x.type!.k === 'class' ? this.classOf(handler.x.type!.name) : undefined;
      method = cls && originalMethod(cls, handler.name);
      if (method && !method.method.info!.self) method = undefined;
    } else {
      const cls = this.classOf(handler.cls!);
      if (cls) this.use(cls);
      method = cls && this.findStatic(cls, handler.name)?.original;
    }
    if (!method) return wrong(`There is no ${handler.x ? '' : 'static '}method ${handler.name} here.`, handler);
    this.access(method.method.modifiers, method.owner, method.method.name, handler.nameStart, handler.end);
    if (!sameParameters(delegate.method, method.method)) {
      return wrong(`${method.method.name} needs the same parameters as the delegate ${delegate.method.name}.`, handler);
    }
    handler.method = method.method;
    Object.assign(s, { k: 'subscribe', target: field, handler, add: s.op === '+=' });
  }

  private wrongCount(name: string, least: number, most: number, got: number, at: Expr): void {
    const wanted = least === most ? `${least}` : `${least} to ${most}`;
    this.bag.add('type', `${name} needs ${wanted} ${most === 1 ? 'value' : 'values'}, but gets ${got}.`, at.start, at.end);
  }
}
