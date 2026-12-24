// Checks the parts of a program that use .NET: names of types, members, the choice between overloads, and conversions.
// Each of them becomes one node { k: 'clr' }, whose text says what the VM does (run.ts).

import type { BinaryOp, CatchBlock, Expr, Stmt, TypeRef, Using } from '../ast.ts';
import type { FileChecker } from '../checker.ts';
import type { ClassSymbol } from '../classes.ts';
import { near, nearest } from '../near.ts';
import { change, type DiagnosticBag, type Fix } from '../source.ts';
import { ANYTYPE, aType, BOOLEAN, ERROR, INT, INT64, isNumber, REAL, sameType, STR, GUID, typeKey, VOID, type Type } from '../types.ts';
import { twinOf } from './values.ts';
import {
  accessorOf, allTypes, choose, clrType, constructorsOf, costOf, isException, isFloat, isKnownType, isNamespace, isNumberType, isStruct, isSubtype, isWholeType, joinType, lineage, memberKey,
  membersOf, sameButCase, showMember, showType, typeParameters, type Choice, type ClrMember, type Given,
} from './types.ts';
import './library/index.ts';

type At = { start: number; end: number };
type ClrName = Extract<Type, { k: 'clr' }>;

const COMPARE = new Set<BinaryOp>(['==', '!=', '<', '<=', '>', '>=']);
const EQUALITY = new Set<BinaryOp>(['==', '!=']);
const clr = (name: string): Type => ({ k: 'clr', name });

/** Types of X++ that a .NET type becomes in a calculation. */
const TWINS: Record<string, Type> = {
  'System.String': STR, 'System.Int32': INT, 'System.Int64': INT64, 'System.Decimal': REAL, 'System.Boolean': BOOLEAN, 'System.Guid': GUID,
  'System.Byte': INT, 'System.SByte': INT, 'System.Int16': INT, 'System.UInt16': INT, 'System.UInt32': INT64,
};

/** The full name of a type after the using lines of the file. Its case counts (conformance pB74). */
export function findType(name: string, usings: Using[]): string | undefined {
  if (isKnownType(name)) return name;
  const at = name.indexOf('.');
  const head = at < 0 ? name : name.slice(0, at);
  for (const u of usings) {
    const full = u.alias === undefined ? (at < 0 ? `${u.name}.${name}` : '') : u.alias === head ? u.name + (at < 0 ? '' : name.slice(at)) : '';
    // using does not work for generic types (conformance, XppSemantics.md).
    if (isKnownType(full) && !typeParameters(full).length) return full;
  }
  return undefined;
}

/** Classes of X++ around .NET, whose names ignore case. CLRObject is the word of X++ for any object of .NET. */
export const OWN: Record<string, string> = { clrinterop: 'Microsoft.Dynamics.Ax.Xpp.CLRInterop', aifutil: 'AifUtil', clrobject: 'System.Object' };

/** The types with this short name, in any namespace. */
export const byShortName = (name: string): string[] => allTypes().filter((t) => t.slice(t.lastIndexOf('.') + 1).toLowerCase() === name.toLowerCase());

/** A variable whose value can be read twice without doing something twice. */
const isPlace = (e: Expr): boolean => e.k === 'name' || e.k === 'static' || (e.k === 'field' && isPlace(e.x));

export class ClrChecker {
  private readonly host: FileChecker;
  private readonly bag: DiagnosticBag;
  private readonly usings: Using[];

  constructor(host: FileChecker, bag: DiagnosticBag, usings: Using[]) {
    this.host = host;
    this.bag = bag;
    this.usings = usings;
  }

  private node(does: string, args: Expr[], type: Type, { start, end }: At): Expr {
    return { k: 'clr', does, args, type, start, end };
  }

  private wrong(message: string, { start, end }: At, fixes: Fix[] = []): void {
    this.bag.add('type', message, start, end, fixes);
  }

  // ---- names

  checkUsings(): void {
    for (const u of this.usings) {
      if (isKnownType(u.name) ? u.alias !== undefined : isNamespace(u.name)) continue;
      const other = isKnownType(u.name) ? undefined : sameButCase(u.name);
      if (isKnownType(u.name)) this.bag.add('name', `${u.name} is a type, not a namespace. Write using ${u.name.slice(u.name.lastIndexOf('.') + 1)} = ${u.name};`, u.start, u.end);
      else if (other) this.bag.add('name', `Capital letters count here: ${other}.`, u.start, u.end);
      else this.bag.unsupported(`the .NET namespace ${u.name}`, u.start, u.end);
    }
  }

  find(name: string): string | undefined {
    return findType(name, this.usings) ?? OWN[name.toLowerCase()];
  }

  /** The type with this name. Nothing for a plain name that .NET does not have either. */
  type(ref: TypeRef, forStatic = false): Type | undefined {
    const plain = !ref.args && !ref.ranks && !ref.name.includes('.');
    const found = ref.args ? (isKnownType(ref.name) ? ref.name : undefined) : this.find(ref.name);
    if (!found) {
      if (plain) return undefined;
      this.missing(ref);
      return ERROR;
    }
    const wanted = typeParameters(found).length;
    if ((ref.args?.length ?? 0) !== wanted) {
      this.wrong(`${found} needs ${wanted === 1 ? 'one type' : wanted === 0 ? 'no types' : `${wanted} types`} in < >${wanted ? `, such as ${found}<${['str', 'int'].slice(0, wanted).join(', ')}>` : ''}.`, ref);
      return ERROR;
    }
    const args: string[] = [];
    for (const a of ref.args ?? []) {
      const name = this.argument(a);
      if (!name) return ERROR;
      args.push(name);
    }
    const name = joinType({ name: found, args, ranks: ref.ranks ?? [] });
    if (!forStatic && !ref.ranks && clrType(name)!.kind === 'static') {
      this.wrong(`${found} has only static methods, so there are no objects of it. Write ${found}::`, ref);
      return ERROR;
    }
    return clr(name);
  }

  /** A type inside of < >. */
  private argument(ref: TypeRef): string | undefined {
    const type = this.host.typeOf(ref);
    if (type.k === 'error') return undefined;
    const name = type.k === 'clr' ? type.name : twinOf(type.k);
    if (!name) this.bag.unsupported(`${aType(type)} inside of < >`, ref.start, ref.end);
    return name;
  }

  private missing(ref: TypeRef): void {
    const { name, start, end } = ref;
    const base = { start, end: start + name.length };
    const generic = ref.args && byShortName(name).filter((t) => typeParameters(t).length === ref.args!.length);
    const other = sameButCase(name);
    if (!name.includes('.') && !ref.args) {
      // int[] a: an X++ type with the brackets of C#.
      return this.wrong(`X++ writes the [ ] of an array behind the name, such as ${name} values[];`, { start, end });
    }
    if (generic?.length) return this.wrong(`A type with < > needs its full name: ${generic[0]}. using does not help here.`, base, [change(generic[0], base.start, base.end)]);
    if (other && other !== name) return void this.bag.add('name', `Capital letters count in the name of a .NET type: ${other}.`, base.start, base.end, [change(other, base.start, base.end)]);
    const better = nearest(name, allTypes());
    this.bag.unsupported(`the .NET type ${name}${better ? `. Did you mean ${better}?` : ''}`, start, end, better ? [change(better, base.start, base.end)] : []);
  }

  /** What a plain unknown name could mean: StringBuilder without its namespace. */
  hint(name: string): { full: string; text: string } | undefined {
    const [full] = byShortName(name).filter((t) => !typeParameters(t).length && t.startsWith('System.'));
    return full ? { full, text: `Write ${full}, or using ${full.slice(0, full.lastIndexOf('.'))}; at the top of the file.` } : undefined;
  }

  /** The type in front of ::, or nothing when it is none of .NET. "error" when it has a message already. */
  owner(e: { cls: string; ref?: TypeRef } & At): string | undefined {
    if (e.ref) {
      const type = this.type(e.ref, true)!;
      return type.k === 'clr' ? type.name : 'error';
    }
    const found = this.find(e.cls);
    if (found && typeParameters(found).length) {
      this.type({ name: found, start: e.start, end: e.start + e.cls.length }, true);
      return 'error';
    }
    return found;
  }

  // ---- members

  private noMember(type: string, name: string, isStatic: boolean, at: At): Expr {
    const names = lineage(type).flatMap((t) => t.members.filter((m) => m.k !== 'new' && m.isStatic === isStatic).map((m) => m.name));
    const title = `${showType(type)}${isStatic ? '::' : '.'}${name}`;
    const better = nearest(name, names);
    const other = membersOf(type, name, !isStatic);
    if (other.length) {
      const text = isStatic ? `${name} belongs to a value of ${showType(type)}, so it needs a point and a variable in front.` : `${name} is static. Write ${showType(type)}::${other[0].name}.`;
      this.bag.add('name', text, at.start, at.end);
    } else this.bag.unsupported(`${title} of .NET.${near(name, names)}`, at.start, at.end, better === undefined ? [] : [change(better, at.start, at.end)]);
    return { k: 'null', type: ERROR, ...at };
  }

  private result(m: ClrMember): Type {
    return m.returns === 'void' ? VOID : clr(m.returns);
  }

  staticMember(type: string, e: Extract<Expr, { k: 'staticMember' }>): Expr {
    const info = clrType(type)!;
    const at = { start: e.nameStart, end: e.end };
    if (info.elements) {
      const element = Object.keys(info.elements).find((n) => n.toLowerCase() === e.name.toLowerCase());
      if (element) return this.node(`enum\t${type}\t${info.elements[element]}`, [], clr(type), e);
    }
    const found = membersOf(type, e.name, true);
    const m = found.find((x) => x.k !== 'method');
    if (!m) {
      if (!found.length) return this.noMember(type, e.name, true, at);
      this.bag.add('name', `${found[0].name} is a method. It needs ( ).`, at.start, at.end);
      return { ...e, type: ERROR };
    }
    if (m.k === 'const') {
      // Conformance pB91.
      this.bag.add('name', `X++ cannot read ${showType(type)}::${m.name}, because it is a const field of .NET.`, at.start, at.end);
      return { ...e, type: ERROR };
    }
    return this.read(m, [], e);
  }

  private read(m: ClrMember, self: Expr[], e: At): Expr {
    if (!m.run) return this.refuse(m, e);
    return this.node(`call\t${memberKey(m)}`, self, this.result(m), e);
  }

  private refuse(m: ClrMember, { start, end }: At): Expr {
    this.bag.unsupported(`${showType(m.owner)}: ${showMember(m)} of .NET`, start, end);
    return { k: 'null', type: ERROR, start, end };
  }

  /** x.Length. "ofStatic" is set when a static property stands in front of the point. */
  member(e: Extract<Expr, { k: 'member' }>, ofStatic: boolean): Expr {
    const type = (e.x.type as ClrName).name;
    const at = { start: e.nameStart, end: e.end };
    if (ofStatic) {
      // Conformance pL31.
      this.bag.add('syntax', `X++ cannot read .${e.name} directly behind a static property. Put the first part into a variable.`, e.start, e.end);
      return { ...e, type: ERROR };
    }
    const found = membersOf(type, e.name, false);
    const m = found.find((x) => x.k !== 'method');
    if (m) return this.read(m, [e.x], e);
    if (!found.length) return this.noMember(type, e.name, false, at);
    this.bag.add('name', `${found[0].name} is a method. It needs ( ).`, at.start, at.end, [{ title: 'Add ( )', edits: [{ start: at.end, end: at.end, text: '()' }] }]);
    return { ...e, type: ERROR };
  }

  staticCall(type: string, e: Extract<Expr, { k: 'staticCall' }>): Expr {
    if (type === 'System.Linq.Enumerable') {
      // Conformance pL41.
      this.bag.add('name', `The methods of ${type} are generic, and X++ cannot call generic methods.`, e.start, e.nameEnd);
      return { ...e, type: ERROR };
    }
    return this.call(type, e.name, undefined, e.args, e, { start: e.nameStart, end: e.nameEnd });
  }

  methodCall(e: Extract<Expr, { k: 'methodCall' }>): Expr {
    return this.call((e.x.type as ClrName).name, e.name, e.x, e.args, e, { start: e.nameStart, end: e.nameEnd });
  }

  private call(type: string, name: string, x: Expr | undefined, args: Expr[], e: At, at: At): Expr {
    const isStatic = x === undefined;
    const self = x ? [x] : [];
    const none: Expr = { k: 'null', type: ERROR, start: e.start, end: e.end };
    const found = membersOf(type, name, isStatic);
    const methods = found.filter((m) => m.k === 'method');
    if (!methods.length) {
      const accessor = accessorOf(type, name, isStatic);
      if (accessor) {
        const { member: m, isSet } = accessor;
        if (args.length !== (isSet ? 1 : 0)) {
          this.wrong(`${name} needs ${isSet ? 'one value' : 'no values'}.`, e);
          return none;
        }
        if (!isSet) return this.read(m, self, e);
        if (!m.canSet || (x && isStruct(type))) {
          this.bag.unsupported(`${showType(type)}.${name}()`, at.start, at.end);
          return none;
        }
        return this.node(`set\t${memberKey(m)}`, [...self, this.assignable(args[0], clr(m.returns), `${m.name} is`)], VOID, e);
      }
      if (!found.length) return this.noMember(type, name, isStatic, at);
      this.bag.add('name', `${found[0].name} is no method. Write it without ( ).`, at.start, at.end);
      return none;
    }
    if (args.some((a) => a.type!.k === 'error')) return none;
    const choice = this.choose(methods, args, `${showType(type)}${isStatic ? '::' : '.'}${methods[0].name}`, e);
    if (!choice) return none;
    if (choice.member.params.some((p) => p.byref) && x?.k === 'name' && clrType(type)!.args.length && this.host.isInferred(x.name)) {
      // Conformance pB82: the program runs there, but the variable stays 0.
      this.bag.unsupported(`byref with ${x.name}, because var declares it. The real compiler loses the value here. Write its type instead of var`, e.start, e.end);
      return none;
    }
    return this.invoke(choice, self, args, e);
  }

  private choose(members: ClrMember[], args: Expr[], title: string, e: At): Choice | undefined {
    const given: Given[] = [];
    for (const a of args) {
      const g = this.given(a);
      if (g === undefined) {
        const hint = a.type!.k === 'anytype' ? '. Put it into a variable with a type first' : '';
        this.bag.unsupported(`${aType(a.type!)} as a value for ${title}${hint}`, a.start, a.end);
        return undefined;
      }
      given.push(g);
    }
    const byref = args.map((a) => a.k === 'byref');
    const choice = choose(members, given, byref);
    if (choice === 'many') {
      this.bag.unsupported(`${title} with these values, because more than one version of it fits`, e.start, e.end);
      return undefined;
    }
    if (choice?.member.run) return choice;
    if (choice) {
      this.refuse(choice.member, e);
      return undefined;
    }
    // Conformance pL36 and pL42: without a fitting version, the program does not compile.
    const list = members.slice(0, 3).map(showMember).join(' or ');
    const values = args.length ? `(${args.map((a) => (a.type!.k === 'null' ? 'null' : showType(a.type!.k === 'clr' ? a.type!.name : a.type!.k === 'str' ? 'str' : aType(a.type!).replace(/^an? /, '')))).join(', ')})` : 'no values';
    const needsRef = members.some((m) => m.params.length === args.length && m.params.some((p, i) => p.byref && args[i].k !== 'byref'));
    const isChar = args.some((a, i) => a.type!.k === 'str' && members.some((m) => m.params[i]?.type === 'System.Char'));
    const hint = needsRef ? ' Write byref in front of the variable that gets a value.' : isChar ? ' System.Convert::ToChar("a") makes a System.Char.' : '';
    this.wrong(`${title} does not take ${values}. It is ${list}${members.length > 3 ? ' or others' : ''}.${hint}`, e);
    return undefined;
  }

  private invoke({ member: m, types, many }: Choice, self: Expr[], args: Expr[], e: At): Expr {
    const outs: { target: Expr; from: string }[] = [];
    const values = args.map((a, i) => {
      if (a.k !== 'byref') return this.pass(a, types[i]);
      outs.push({ target: a.x, from: types[i] });
      return this.pass(a.x, types[i]);
    });
    const node = this.node(`call\t${memberKey(m)}${many ? `\t${many.from}\t${many.type}` : ''}`, [...self, ...values], this.result(m), e);
    return outs.length ? { ...node, outs, slot: this.host.hiddenSlot({ k: 'null' }) } as Expr : node;
  }

  create(type: string, e: Extract<Expr, { k: 'new' }>): Expr {
    const none: Expr = { ...e, type: ERROR };
    const info = clrType(type)!;
    if (info.element !== undefined) {
      if (!e.sizes) {
        this.wrong(`A new array needs its size: new ${showType(info.element)}[2]().`, e);
        return none;
      }
      if (e.args.length) this.wrong('The ( ) behind the size of a .NET array stay empty.', e);
      const sizes = e.sizes.map((s) => this.host.assignable(this.host.value(s), INT, 'The size of an array is'));
      return sizes.some((s) => s.type!.k === 'error') ? none : this.node(`array\t${type}`, sizes, clr(type), e);
    }
    if (e.args.some((a) => a.type!.k === 'error')) return none;
    if (info.kind === 'interface' || info.kind === 'static' || info.kind === 'enum') {
      const what = info.kind === 'interface' ? 'an interface' : info.kind === 'enum' ? 'an enum' : 'a class without objects';
      this.bag.add('name', `${showType(type)} is ${what}, so new does not work.`, e.start, e.end);
      return none;
    }
    if (info.kind === 'struct' && !e.args.length) return this.node(`zero\t${type}`, [], clr(type), e);
    const list = constructorsOf(type);
    if (!list.length) {
      this.bag.unsupported(`new ${showType(type)}`, e.start, e.end);
      return none;
    }
    const choice = this.choose(list, e.args, `new ${showType(type)}`, e);
    return choice ? this.invoke(choice, [], e.args, e) : none;
  }

  // ---- values

  /** What a value counts as when a method of .NET gets it. */
  private given(x: Expr): Given | undefined {
    const type = x.type!;
    switch (type.k) {
      case 'clr':
        return type.name;
      case 'null':
        return '$null';
      case 'date':
      case 'utcdatetime':
      case 'enum':
        return `$${type.k}`;
      case 'class':
      case 'record':
      case 'container':
        return '$object';
      default:
        return twinOf(type.k);
    }
  }

  /** The value as the .NET type that a parameter has. choose() made sure that it fits. */
  private pass(x: Expr, to: string): Expr {
    const from = x.type!;
    if (from.k === 'null') return isStruct(to) ? this.node(`zero\t${to}`, [], clr(to), x) : { ...x, type: clr(to) };
    if (from.k !== 'clr') return this.node(`to\t${typeKey(from)}\t${to}`, [x], clr(to), x);
    if (from.name === to || to === 'System.Object' || (!isStruct(from.name) && isSubtype(from.name, to))) return { ...x, type: clr(to) };
    return this.node(`cast\t${to}`, [x], clr(to), x);
  }

  /** A .NET value as a value of X++. */
  private toXpp(x: Expr, type: Type): Expr {
    return this.node(`from\t${(x.type as ClrName).name}\t${typeKey(type)}`, [x], type, x);
  }

  /** The value as the type of X++ that calculates in the same way, when there is one. */
  private asTwin(x: Expr): Expr {
    const type = x.type!;
    const twin = type.k === 'clr' ? TWINS[type.name] : undefined;
    return twin ? this.toXpp(x, twin) : x;
  }

  /** For a value or a variable of .NET: makes the value fit. "what" starts the message, see FileChecker.assignable. */
  assignable(x: Expr, type: Type, what: string): Expr {
    const from = x.type!;
    if (from.k === 'error' || type.k === 'error' || sameType(from, type)) return x;
    const no = (hint = '', fixes: Fix[] = []): Expr => {
      this.wrong(`${what} ${aType(type)}, but this value is ${aType(from)}.${hint}`, x, fixes);
      return { ...x, type: ERROR };
    };
    const later = (feature: string): Expr => {
      this.bag.unsupported(feature, x.start, x.end);
      return { ...x, type: ERROR };
    };
    if (type.k === 'clr') {
      const to = type.name;
      if (from.k === 'clr') {
        if (from.name === 'System.DateTime' && to === 'System.DateTimeOffset') {
          // Conformance pC07: the real compiler makes a value in the year 1 of it.
          return later('a System.DateTime as the value of a System.DateTimeOffset. The real compiler loses the value here. Use System.DateTimeOffset::op_Implicit(...)');
        }
        if (from.name === 'System.Object') return this.node(`unbox\t${to}`, [x], type, x);
        if (from.name.includes('<') && to.includes('<') && clrType(to)!.kind === 'interface') return later(`${aType(from)} as the value of ${aType(type)}. Put it into a CLRObject first`);
        if (costOf(from.name, to) !== undefined) return this.pass(x, to);
        // As with classes of X++, the program checks the object when the type is further down.
        if (!isStruct(from.name) && isSubtype(to, from.name)) return this.node(`unbox\t${to}`, [x], type, x);
        return no();
      }
      if (from.k === 'anytype') return this.node(`to\tanytype\t${to}`, [x], type, x);
      const given = this.given(x);
      if (from.k === 'null' && isStruct(to)) return no(` ${showType(to)} always has a value.`);
      if (given !== undefined && costOf(given, to) !== undefined) return this.pass(x, to);
      if (from.k === 'str' && to === 'System.Char') {
        // Conformance pL10.
        return no(' System.Convert::ToChar makes one out of a text.', [{ title: 'Use System.Convert::ToChar', edits: [{ start: x.start, end: x.start, text: 'System.Convert::ToChar(' }, { start: x.end, end: x.end, text: ')' }] }]);
      }
      return no();
    }
    if (from.k !== 'clr') return x;
    const { name } = from;
    if (type.k === 'anytype' || name === 'System.Object') {
      if (type.k === 'array' || type.k === 'record') return later(`a System.Object as the value of ${aType(type)}`);
      return this.toXpp(x, type);
    }
    const asText: Fix[] = [{ title: 'Add .ToString()', edits: [{ start: x.end, end: x.end, text: '.ToString()' }] }];
    if (name === 'System.DateTime' && (type.k === 'date' || type.k === 'utcdatetime')) {
      if (type.k === 'utcdatetime' && x.k === 'clr' && /^(call\tSystem\.DateTime\|\d+$|zero)/.test(x.does) && this.bag.file.text.slice(x.start, x.start + 3).toLowerCase() === 'new') {
        // Conformance pB24: the program runs there, but the variable stays empty.
        return later('new System.DateTime directly as the value of an utcdatetime. The real compiler loses the value here. Put it into a variable of the type System.DateTime first');
      }
      return this.toXpp(x, type);
    }
    // Conformance pL05 and pL38.
    if (type.k === 'str' && name !== 'System.String') return no(' Use ToString().', asText);
    if (isNumberType(name) && isNumber(type)) return this.toXpp(x, type);
    if (isFloat(name)) return this.host.assignable(this.toXpp(x, REAL), type, what);
    if (name === 'System.UInt64') return later(`a System.UInt64 as the value of ${aType(type)}`);
    if (clrType(name)!.kind === 'enum') {
      if (type.k === 'enum' || type.k === 'int' || type.k === 'int64') return this.toXpp(x, type);
      return no();
    }
    // Conformance pB35.
    if (name === 'System.Boolean' && (type.k === 'int' || type.k === 'int64')) return this.toXpp(x, type);
    const twin = this.asTwin(x);
    return twin === x ? no() : this.host.assignable(twin, type, what);
  }

  truth(x: Expr): Expr {
    return this.node(`truth\t${(x.type as ClrName).name}`, [x], BOOLEAN, x);
  }

  /** A calculation or comparison with at least one value of .NET. Nothing when both sides are values of X++ now. */
  binary(e: Extract<Expr, { k: 'binary' }>): Expr | undefined {
    const { op, left, right } = e;
    const [a, b] = [left.type!, right.type!];
    const [x, y] = [a, b].map((t) => (t.k === 'clr' ? t.name : ''));
    const equality = EQUALITY.has(op);
    const no = (hint = ''): Expr => {
      // Conformance pC29 and pL04.
      this.wrong(`${op} does not work between ${aType(a)} and ${aType(b)}.${hint}`, e);
      return { ...e, type: COMPARE.has(op) ? BOOLEAN : ERROR };
    };
    const later = (hint = ''): Expr => {
      this.bag.unsupported(`${op} between ${aType(a)} and ${aType(b)}${hint}`, e.start, e.end);
      return { ...e, type: COMPARE.has(op) ? BOOLEAN : ERROR };
    };
    if (a.k === 'null' || b.k === 'null') {
      const [value, name] = a.k === 'null' ? [right, y] : [left, x];
      if (!equality || isStruct(name)) return no();
      return this.node(`isNull\t${op}`, [value], BOOLEAN, e);
    }
    if (isFloat(x) || isFloat(y)) {
      const other = [a, b].find((t) => !(t.k === 'clr' && isFloat(t.name)));
      const isWhole = !other || other.k === 'int' || other.k === 'int64' || (other.k === 'clr' && isWholeType(other.name));
      if (!isWhole) {
        const isReal = other.k === 'real' || (other.k === 'clr' && other.name === 'System.Decimal');
        // XppSemantics.md: comparing a System.Double with a real does not compile.
        return COMPARE.has(op) && isReal ? no(' Put the .NET number into a real first.') : later(isReal ? '. Put the .NET number into a real first' : '');
      }
      if (!COMPARE.has(op) && !['+', '-', '*', '/'].includes(op)) return later();
      const type = x === 'System.Double' || y === 'System.Double' ? 'System.Double' : 'System.Single';
      return this.node(`float\t${op}\t${type}`, [this.pass(left, type), this.pass(right, type)], COMPARE.has(op) ? BOOLEAN : clr(type), e);
    }
    if (x && x === y && clrType(x)!.kind === 'enum') {
      if (COMPARE.has(op)) return this.node(`compare\t${op}`, [left, right], BOOLEAN, e);
      return ['|', '&', '^'].includes(op) ? this.node(`flags\t${op}\t${x}`, [left, right], clr(x), e) : later('. Put the value into an int first');
    }
    if (x && x === y && (x === 'System.DateTime' || x === 'System.TimeSpan')) {
      if (COMPARE.has(op)) return this.node(`compare\t${op}`, [left, right], BOOLEAN, e);
      return later(`. .NET has the methods Add and Subtract for that`);
    }
    if ((x === 'System.DateTime' && y === 'System.TimeSpan') && (op === '+' || op === '-')) return later('. .NET has the methods Add and Subtract for that');
    const isReference = (t: Type, name: string): boolean => name !== '' && !isStruct(name) && t.k === 'clr' && name !== 'System.String';
    if (equality && isReference(a, x) && isReference(b, y)) {
      // Conformance pC28 and pL28.
      return isSubtype(x, y) || isSubtype(y, x) ? this.node(`same\t${op}`, [left, right], BOOLEAN, e) : no();
    }
    e.left = this.asTwin(left);
    e.right = this.asTwin(right);
    // Conformance pB87.
    if (op === '+' && e.left.type!.k === 'str' && y === 'System.Object') e.right = this.toXpp(right, STR);
    if (e.left.type!.k !== 'clr' && e.right.type!.k !== 'clr') return undefined;
    if (x === 'System.Object' && y === 'System.Object') return no();
    if (x === 'System.Object' || y === 'System.Object' || x === 'System.UInt64' || y === 'System.UInt64') return later('. Put the .NET value into a variable of X++ first');
    const isOdd = [a, b].some((t) => t.k === 'enum' || t.k === 'boolean' || t.k === 'anytype' || t.k === 'date' || t.k === 'utcdatetime') || [x, y].some((n) => n !== '' && clrType(n)!.kind === 'enum');
    if (isOdd) return later('. Put the .NET value into a variable of X++ first');
    return no((a.k === 'str' || b.k === 'str') && op === '+' ? ' Use ToString().' : '');
  }

  /** test ? a : b with a value of .NET. Nothing when both are values of X++ now. */
  conditional(e: Extract<Expr, { k: 'conditional' }>): Expr | undefined {
    const [a, b] = [e.yes.type!, e.no.type!];
    if (sameType(a, b)) return { ...e, type: a };
    const [x, y] = [a, b].map((t) => (t.k === 'clr' ? t.name : ''));
    if (b.k === 'null' && x && !isStruct(x)) return { ...e, type: a };
    if (a.k === 'null' && y && !isStruct(y)) return { ...e, type: b };
    if (x && y && !isStruct(x) && !isStruct(y) && (isSubtype(x, y) || isSubtype(y, x))) return { ...e, type: isSubtype(x, y) ? b : a };
    e.yes = this.asTwin(e.yes);
    e.no = this.asTwin(e.no);
    if (e.yes.type!.k !== 'clr' && e.no.type!.k !== 'clr') return undefined;
    this.bag.unsupported(`? : with ${aType(a)} and ${aType(b)}`, e.start, e.end);
    return { ...e, type: ERROR };
  }

  negate(e: Extract<Expr, { k: 'unary' }>): Expr | undefined {
    const { name } = e.x.type as ClrName;
    if (isFloat(name) && e.op === '-') {
      // Conformance pK13.
      this.bag.unsupported(`- in front of a ${name}. It ends the server of the real compiler. Use 0 - x`, e.start, e.end);
      return { ...e, type: ERROR };
    }
    e.x = this.asTwin(e.x);
    if (e.x.type!.k !== 'clr') return undefined;
    this.wrong(`${e.op} needs a number, but this is ${aType(e.x.type!)}.`, e);
    return { ...e, type: ERROR };
  }

  /** x is System.String, x as System.String */
  kindTest(e: At & { op: BinaryOp }, x: Expr, type: Type): Expr {
    const refuse = (what: string): Expr => {
      this.bag.unsupported(what, e.start, e.end);
      return { k: 'null', type: ERROR, start: e.start, end: e.end };
    };
    if (type.k !== 'clr' || x.type!.k !== 'clr') return refuse(`${e.op} between ${aType(x.type!)} and ${aType(type)}`);
    const { name } = type;
    if (e.op === 'as' && isStruct(name)) {
      this.wrong(`as needs a class, but ${showType(name)} always has a value.`, e);
      return { k: 'null', type: ERROR, start: e.start, end: e.end };
    }
    return this.node(`${e.op}\t${name}`, [x], e.op === 'is' ? BOOLEAN : type, e);
  }

  /** The type that var takes from a value. */
  inferred(type: Type, at: At): Type {
    if (type.k !== 'clr' || !clrType(type.name)?.isHidden) return type;
    // Conformance pC09 and pC40.
    this.wrong(`X++ has no name for the type ${showType(type.name)}, which stands inside of a generic type, so no variable can have it.`, at);
    return ERROR;
  }

  /** An enum of .NET in a switch counts as its number. */
  forSwitch(x: Expr): Expr {
    if (x.type!.k !== 'clr') return x;
    return clrType(x.type!.name)?.kind === 'enum' ? this.toXpp(x, INT) : this.asTwin(x);
  }

  indexHint(name: string): string {
    if (clrType(name)?.element !== undefined) return ' Use GetValue(0) and SetValue(value, 0) for an array of .NET.';
    return membersOf(name, 'Item', false).length ? ' Use get_Item(...) and set_Item(...).' : '';
  }

  /** Does the class or one above it have implements System.IDisposable? */
  isDisposable(cls: ClassSymbol | undefined): boolean {
    for (let c = cls; c; c = c.base) if (c.isDisposable) return true;
    return false;
  }

  // ---- statements

  /** x.Length = 2 and System.Environment::CurrentDirectory = ... */
  set(s: Extract<Stmt, { k: 'assign' }>, type: string, x?: Expr): void {
    const target = s.target as Extract<Expr, { k: 'member' | 'staticMember' }>;
    const at = { start: target.nameStart, end: target.end };
    s.value = this.host.value(s.value);
    if (s.value.type!.k === 'error') return;
    const found = membersOf(type, target.name, !x);
    const m = found.find((f) => f.k !== 'method');
    if (!m) return void this.noMember(type, target.name, !x, at);
    if (!m.canSet) return this.bag.add('name', `${m.name} can only be read.`, at.start, at.end);
    if (!m.set) return void this.refuse(m, s);
    let { value } = s;
    if (s.op !== '=') {
      if (x && !isPlace(x)) return this.bag.unsupported(`${s.op} with a property of something else than a variable`, s.start, s.end);
      value = this.host.calculate(s.op[0] as BinaryOp, this.read(m, x ? [x] : [], target), value, s);
    }
    value = this.assignable(value, clr(m.returns), `${m.name} is`);
    const place = { start: s.start, end: s.end };
    if (x && isStruct(type)) {
      if (!isPlace(x)) return this.wrong('This would change only a copy of the value. Put it into a variable first.', s);
      // A struct has no identity: the variable gets a new value (conformance pC41).
      Object.assign(s, { k: 'assign', op: '=', target: x, value: this.node(`put\t${memberKey(m)}`, [x, value], clr(type), place) });
      return;
    }
    Object.assign(s, { k: 'call', call: this.node(`set\t${memberKey(m)}`, x ? [x, value] : [value], VOID, place) });
  }

  /** catch (e) with a variable of an exception type (conformance pB75 to pB78). */
  catch(c: CatchBlock, what: Expr): void {
    const { name } = what.type as ClrName;
    if (!isException(name)) return this.wrong(`A catch needs a variable of the type System.Exception or one that comes from it, but this is ${aType(what.type!)}.`, what);
    if (!isPlace(what)) return this.wrong('A catch needs a variable.', what);
    c.what = what;
    c.clr = name;
  }

  throw(value: Expr): Expr {
    const { name } = value.type as ClrName;
    if (!isException(name)) {
      this.wrong(`throw needs an exception, but this is ${aType(value.type!)}.`, value);
      return { ...value, type: ERROR };
    }
    return this.node('throw', [value], { k: 'enum', name: 'Exception' }, value);
  }

  /** The end of a using statement. */
  dispose(x: Expr, at: At): Expr | undefined {
    const { name } = x.type as ClrName;
    if (!isSubtype(name, 'System.IDisposable')) {
      this.wrong(`using needs an object with the method Dispose, but ${showType(name)} has none.`, at);
      return undefined;
    }
    return this.node('dispose', [x], ANYTYPE, at);
  }
}
