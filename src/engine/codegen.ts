// Turns a checked method into bytecode. It only sees methods of files without an error.

import type { BinaryOp, Expr, MethodDecl, Query, Stmt, Variable } from './ast.ts';
import { ANY_OPERATORS, GOES_ON_THROWING, Op, type ArrayStart, type FunctionCode, type SearchCode, type TryCode } from './bytecode.ts';
import { memberIndex } from './builtins.ts';
import { zeroOf } from './clr/types.ts';
import { findMethod, initializers, type ClassSymbol } from './classes.ts';
import { DEC_ZERO, decFromInt } from './decimal.ts';
import { SYSTEM_ENUMS } from './enums.ts';
import { EMPTY_CON, EMPTY_GUID, type Value } from './runtime.ts';
import { typeKey, type Type } from './types.ts';

export function defaultValue(type: Type): Value {
  switch (type.k) {
    case 'int':
    case 'enum':
    case 'date':
    case 'utcdatetime':
      return 0;
    case 'int64':
      return 0n;
    case 'real':
      return DEC_ZERO;
    case 'str':
      return '';
    case 'boolean':
      return false;
    case 'guid':
      return EMPTY_GUID;
    case 'container':
      return EMPTY_CON;
    case 'clr':
      return zeroOf(type.name);
    default:
      return null;
  }
}

/** The array a variable of a class starts with, or nothing for a plain variable. */
export function arrayStart(v: Variable, index: number): ArrayStart | undefined {
  if (v.type!.k === 'record') return { index, size: 0, zero: null, record: v.type!.cls };
  if (v.type!.k !== 'array') return undefined;
  return { index, size: v.type!.size ?? 0, zero: defaultValue(v.type!.of) };
}

/** The value of a literal, for the start values of the variables of a class. */
export function constantValue(e: Expr): Value | undefined {
  switch (e.k) {
    case 'int':
    case 'int64':
    case 'real':
    case 'str':
    case 'bool':
    case 'date':
    case 'datetime':
      return e.value;
    default:
      return undefined;
  }
}

const COMPARE: Partial<Record<BinaryOp, number>> = {
  '<': Op.LT, '<=': Op.LE, '>': Op.GT, '>=': Op.GE, '==': Op.EQ, '!=': Op.NE,
};

const ARITHMETIC: Record<'int' | 'int64' | 'real', Partial<Record<BinaryOp, number>>> = {
  int: {
    '+': Op.ADD_INT, '-': Op.SUB_INT, '*': Op.MUL_INT, div: Op.DIV_INT, mod: Op.MOD_INT,
    '&': Op.AND_INT, '|': Op.OR_INT, '^': Op.XOR_INT, '<<': Op.SHL_INT, '>>': Op.SHR_INT,
  },
  int64: {
    '+': Op.ADD_LONG, '-': Op.SUB_LONG, '*': Op.MUL_LONG, div: Op.DIV_LONG, mod: Op.MOD_LONG,
    '&': Op.AND_LONG, '|': Op.OR_LONG, '^': Op.XOR_LONG, '<<': Op.SHL_LONG, '>>': Op.SHR_LONG,
  },
  real: { '+': Op.ADD_REAL, '-': Op.SUB_REAL, '*': Op.MUL_REAL, '/': Op.DIV_REAL },
};

const CONVERSIONS: Record<string, number> = {
  'int>int64': Op.INT_TO_LONG,
  'int>real': Op.INT_TO_REAL,
  'int>boolean': Op.NUMBER_TO_BOOL,
  'int64>int': Op.LONG_TO_INT,
  'int64>real': Op.LONG_TO_REAL,
  'int64>boolean': Op.NUMBER_TO_BOOL,
  'real>int': Op.REAL_TO_INT,
  'real>int64': Op.REAL_TO_LONG,
  'real>boolean': Op.REAL_TO_BOOL,
  'str>boolean': Op.TEXT_TO_BOOL,
  'date>boolean': Op.NUMBER_TO_BOOL,
  'utcdatetime>boolean': Op.NUMBER_TO_BOOL,
  'boolean>int': Op.BOOL_TO_INT,
  'guid>boolean': Op.TRUTH,
  'container>boolean': Op.TRUTH,
  'class>boolean': Op.TRUTH,
  'record>boolean': Op.TRUTH,
};

/** The enums of the system with values whose number no source confirms. */
const UNCERTAIN = new Set(SYSTEM_ENUMS.filter((e) => e.elements.some((x) => x.numberUnknown)).map((e) => e.name));

type Exit = 'return' | { jump: 'break' | 'continue'; to: LoopRegion };

/** Jumps that wait for their target. */
interface LoopRegion {
  k: 'loop' | 'switch';
  breaks: number[];
  continues: number[];
}

/** What a jump has to clean up on its way out. */
type Region =
  | LoopRegion
  | { k: 'company'; slot: number }
  | {
      k: 'try';
      /** The first instruction of the body. retry goes back to it. */
      top: number;
      inCatch: boolean;
      /** The end of a using statement. retry does it on its way out. */
      dispose?: Stmt;
      /** Missing without finally. */
      last?: { slot: number; exits: Exit[]; jumps: number[] };
    };

/** With canPause, a HALT stands in front of each statement. */
export function generate(method: MethodDecl, name: string, file: string, canPause = false): FunctionCode {
  return new Generator(method, canPause).run(name, file);
}

/** The first function of a program. It calls the method that the user starts. */
export function starter(method: MethodDecl, file: string, inits: MethodDecl[] = []): FunctionCode {
  const info = method.info!;
  const code: number[] = [];
  for (const init of inits) code.push(Op.CALL, init.info!.index, 0, Op.POP);
  // The only parameter that a started method can have is the Args of main.
  for (let i = 0; i < info.params.length; i++) code.push(Op.CALL_BUILTIN, memberIndex('args', 'new')!, 0);
  code.push(Op.CALL, info.index, info.params.length, Op.RETURN);
  return { name: '', file, code: Int32Array.from(code), constants: [], initial: [], variables: [], params: 0, required: 0, types: [], returns: 'anytype', tries: [], searches: [], positions: Int32Array.of(0, method.start) };
}

/** Opens a form by its name. */
export function formStarter(open: MethodDecl, name: string, file: string, inits: MethodDecl[]): FunctionCode {
  const at = { start: 0, end: 1 };
  const none = { name: 'void', ...at };
  const run = (method: MethodDecl, args: Expr[]): Stmt => ({ k: 'call', call: { k: 'invoke', method, args, type: { k: 'void' }, ...at }, ...at });
  return generate({
    ...none, nameStart: 0, nameEnd: 1, modifiers: [], attributes: [], returns: none, params: [],
    body: [...inits.map((init) => run(init, [])), run(open, [{ k: 'str', value: name, type: { k: 'str' }, ...at }])],
    info: { index: -1, returns: { k: 'void' }, params: [], self: 0, slots: [] },
  }, '', file);
}

/** Makes an object of a class whose constructor needs no values. */
export function maker(cls: ClassSymbol): FunctionCode {
  const { nameStart: start, nameEnd: end } = cls.decl;
  const type: Type = { k: 'class', name: cls.name };
  const none = { name: 'void', start, end };
  const value: Expr = { k: 'new', cls: cls.name, index: cls.index, creator: findMethod(cls, 'new')?.method, inits: initializers(cls), args: [], type, start, end };
  const method: MethodDecl = {
    ...none, nameStart: start, nameEnd: end, modifiers: [], attributes: [], returns: none, params: [], body: [{ k: 'return', value, start, end }],
    info: { index: -1, returns: type, params: [], self: 0, slots: [] },
  };
  return generate(method, '', cls.file);
}

/** Runs one test method with an object of its own: new, setUp, the test and tearDown, even after an error. */
export function testStarter(cls: ClassSymbol, test: MethodDecl, file: string, inits: MethodDecl[]): FunctionCode {
  const { nameStart: start, nameEnd: end } = test;
  const at = { start, end };
  const type: Type = { k: 'class', name: cls.name };
  const none = { name: 'void', ...at };
  const object: Expr = { k: 'name', name: 'object', slot: 0, type, ...at };
  const send = (name: string): Stmt => ({ k: 'call', call: { k: 'send', x: object, name, args: [], type: { k: 'void' }, ...at }, ...at });
  const creator = findMethod(cls, 'new')?.method;
  const method: MethodDecl = {
    ...none, nameStart: start, nameEnd: end, modifiers: [], attributes: [], returns: none, params: [],
    body: [
      ...inits.map((init): Stmt => ({ k: 'call', call: { k: 'invoke', method: init, args: [], type: { k: 'void' }, ...at }, ...at })),
      { k: 'assign', op: '=', target: object, value: { k: 'new', cls: cls.name, index: cls.index, creator, inits: initializers(cls), args: [], type, ...at }, ...at },
      send('setUp'),
      { k: 'try', slot: 1, catches: [], body: send(test.name), last: send('tearDown'), ...at },
    ],
    info: { index: -1, returns: { k: 'void' }, params: [], self: 0, slots: [{ name: '', type }, { name: '', type: { k: 'int' } }, { name: '', type: { k: 'anytype' } }] },
  };
  return generate(method, '', file);
}

/** Runs methods that stand in a file without a class, one after the other. Those that are not static get an object each. */
export function pastedStarter(cls: ClassSymbol, methods: MethodDecl[], inits: MethodDecl[]): FunctionCode {
  const run = (method: MethodDecl, args: Expr[], x?: Expr): Stmt => {
    const { start, end } = method;
    return { k: 'call', call: { k: 'invoke', method, x, args, type: { k: 'void' }, start, end }, start, end };
  };
  const value = ({ start, end }: MethodDecl): Expr => ({
    k: 'new', cls: cls.name, index: cls.index, creator: findMethod(cls, 'new')?.method, inits: initializers(cls), args: [], type: { k: 'class', name: cls.name }, start, end,
  });
  // The only parameter without a value that a started method can have is the Args.
  const args = ({ params, start, end }: MethodDecl): Expr[] =>
    params.slice(0, params.findLastIndex((p) => !p.init) + 1).map(() => ({ k: 'builtin', index: memberIndex('args', 'new')!, args: [], type: { k: 'class', name: 'Args' }, start, end }));
  const { start, end } = methods[0];
  const none = { name: 'void', start, end };
  return generate({
    ...none, nameStart: start, nameEnd: end, modifiers: [], attributes: [], returns: none, params: [],
    body: [...inits.map((init) => run(init, [])), ...methods.map((m) => run(m, args(m), m.info!.self ? value(m) : undefined))],
    info: { index: -1, returns: { k: 'void' }, params: [], self: 0, slots: [] },
  }, '', cls.file);
}

/** A function that only calculates the start value of a field. */
export function calculation(init: Expr, file: string): FunctionCode {
  const { start, end } = init;
  const none = { name: '', start, end };
  const method: MethodDecl = {
    ...none, nameStart: start, nameEnd: end, modifiers: [], attributes: [], returns: none, params: [], body: [{ k: 'return', value: init, start, end }],
    info: { index: -1, returns: init.type!, params: [], self: 0, slots: [] },
  };
  return generate(method, '', file);
}

/** The static fields that a start value uses. */
export function staticsOf(e: Expr): number[] {
  switch (e.k) {
    case 'static':
      return [e.index];
    case 'unary':
    case 'convert':
      return staticsOf(e.x);
    case 'binary':
      return [...staticsOf(e.left), ...staticsOf(e.right)];
    default:
      return [];
  }
}

/** Loops do it at the place where each round begins, and a block leaves it to what is inside. */
function pausesBefore(s: Stmt): boolean {
  if (s.k === 'declare') return s.vars.some((v) => v.init);
  return !['empty', 'function', 'block', 'while', 'doWhile', 'for', 'try', 'using'].includes(s.k);
}

class Generator {
  private readonly method: MethodDecl;
  private readonly code: number[] = [];
  private readonly constants: Value[] = [];
  private readonly constantIndex = new Map<string, number>();
  private readonly positions: number[] = [];
  private readonly tries: TryCode[] = [];
  private readonly searches: SearchCode[] = [];
  private readonly stops: number[] = [];
  private readonly pauses: number[] = [];
  private canPause: boolean;
  private regions: Region[] = [];

  constructor(method: MethodDecl, canPause: boolean) {
    this.method = method;
    this.canPause = canPause;
  }

  run(name: string, file: string): FunctionCode {
    const { method } = this;
    const info = method.info!;
    if (info.subscribers) return this.delegate(name, file, info.subscribers, info.handlers!);
    method.params.forEach((p, i) => {
      const slot = i + info.self;
      const type = info.params[i];
      // A wrapper has the default values of the method that it wraps.
      const init = p.init ?? info.wraps?.params[i].init;
      if (init) {
        // The default value belongs to the called method: it can use the parameters before it (conformance pD24).
        this.at(p.start);
        this.emit(Op.SKIP_PASSED, slot, -1);
        const skip = this.code.length - 1;
        this.expr(init);
        this.emit(Op.STORE, slot);
        this.land(skip);
      }
      if (type.k === 'str' && type.length) this.emit(Op.LOAD, slot, Op.FIT_TEXT, type.length, Op.STORE, slot);
    });
    for (const s of method.body) this.statement(s);
    // A method that ends without return gives the empty value of its type.
    this.at(Math.max(method.start, method.end - 1));
    // Before it ends, somebody can look at its variables once more.
    if (name) this.halt(method.end - 1);
    this.empty(info.returns);
    this.emit(Op.RETURN);
    return this.finish(name, file);
  }

  /** A delegate calls its handlers one after the other: first those with an attribute, then the added ones. */
  private delegate(name: string, file: string, list: { index: number; isStatic: boolean }, handlers: MethodDecl[]): FunctionCode {
    const info = this.method.info!;
    const count = info.params.length;
    const counter = info.slots.length;
    info.slots.push({ name: '', type: { k: 'int' } });
    this.at(this.method.start);
    for (const handler of handlers) {
      for (let i = 0; i < count; i++) this.emit(Op.LOAD, i + info.self);
      this.emit(Op.CALL, handler.info!.index, count, Op.POP);
    }
    const top = this.code.length;
    if (list.isStatic) this.emit(Op.LOAD_STATIC, list.index);
    else this.emit(Op.LOAD, 0, Op.LOAD_FIELD, list.index);
    this.emit(Op.NEXT_HANDLER, counter, count, -1);
    const out = this.code.length - 1;
    this.emit(Op.POP, Op.JUMP, top);
    this.land(out);
    this.constant(null);
    this.emit(Op.RETURN);
    return this.finish(name, file);
  }

  private finish(name: string, file: string): FunctionCode {
    const info = this.method.info!;
    return {
      name,
      file,
      code: Int32Array.from(this.code),
      constants: this.constants,
      initial: info.slots.map((s) => defaultValue(s.type)),
      variables: info.slots,
      params: info.self + info.params.length,
      required: info.self + this.method.params.filter((p) => !p.init).length,
      types: info.params.map(typeKey),
      returns: typeKey(info.returns),
      tries: this.tries,
      searches: this.searches,
      positions: Int32Array.from(this.positions),
      isLocal: info.isLocal,
      stops: this.canPause ? this.stops : undefined,
      pauses: this.pauses.length ? this.pauses : undefined,
    };
  }

  // ---- output

  private emit(...words: number[]): void {
    this.code.push(...words);
  }

  /** The instructions from here on belong to this place in the source text. */
  private at(offset: number): void {
    const { positions } = this;
    if (positions.length && positions.at(-1) === offset) return;
    if (positions.length && positions.at(-2) === this.code.length) positions[positions.length - 1] = offset;
    else positions.push(this.code.length, offset);
  }

  /** A program with the debugger can pause here. */
  private halt(offset: number): void {
    if (!this.canPause) return;
    this.at(offset);
    this.emit(Op.HALT, offset);
    this.stops.push(offset);
  }

  private jump(op: number): number {
    this.emit(op, -1);
    return this.code.length - 1;
  }

  private land(...jumps: number[]): void {
    for (const j of jumps) this.code[j] = this.code.length;
  }

  private constant(value: Value): void {
    if (typeof value === 'number' && (value | 0) === value) this.emit(Op.INT, value);
    else this.emit(Op.CONST, this.pool(value));
  }

  /** The value of a variable that has no start value. */
  private empty(type: Type): void {
    if (type.k === 'record') this.emit(Op.NEW_RECORD, type.cls);
    else this.constant(defaultValue(type));
  }

  /** The variables and values of a select, and the instruction that uses them. */
  private search(op: number, q: Query, change?: SearchCode['change']): void {
    this.values(q.buffers!);
    this.values(q.params!);
    this.at(q.start);
    this.emit(op, this.searches.push({ plan: q.plan!, change, buffers: q.buffers!.length }) - 1, q.params!.length);
  }

  /** The position of a value in the list of constants. */
  private pool(value: Value): number {
    const key = value !== null && typeof value === 'object' && 'm' in value ? `real ${value.m} ${value.s}` : typeof value === 'object' ? JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v)) : `${typeof value} ${value}`;
    let index = this.constantIndex.get(key);
    if (index === undefined) {
      index = this.constants.push(value) - 1;
      this.constantIndex.set(key, index);
    }
    return index;
  }

  // ---- statements

  private statement(s: Stmt): void {
    if (pausesBefore(s)) this.halt(s.start);
    this.at(s.start);
    switch (s.k) {
      case 'empty':
      case 'function':
        return;
      case 'block':
        for (const inner of s.body) this.statement(inner);
        return;
      case 'declare':
        for (const v of s.vars) {
          this.at(v.start);
          if (v.type!.k === 'array') this.emit(Op.NEW_ARRAY, v.type!.size ?? 0, this.pool(defaultValue(v.type!.of)));
          else if (v.init) this.expr(v.init);
          else this.empty(v.type!);
          this.emit(Op.STORE, v.slot!);
        }
        return;
      case 'assign':
        this.address(s.target);
        if (s.op !== '=') this.current(s.target);
        this.expr(s.value);
        this.at(s.start);
        this.store(s.target);
        return;
      case 'step': {
        const type = s.target.type!;
        if (s.target.k === 'name' && !s.target.outer && type.k !== 'real') {
          this.emit(type.k === 'int64' ? Op.STEP_LONG : Op.STEP_INT, s.target.slot!, s.by);
          return;
        }
        this.address(s.target);
        this.current(s.target);
        this.constant(type.k === 'int64' ? BigInt(s.by) : type.k === 'real' ? decFromInt(s.by) : s.by);
        this.emit(type.k === 'int64' ? Op.ADD_LONG : type.k === 'real' ? Op.ADD_REAL : Op.ADD_INT);
        this.store(s.target);
        return;
      }
      case 'unpack':
        this.expr(s.value);
        this.emit(Op.STORE, s.slot!);
        s.targets.forEach((target, i) => {
          this.at(target.start);
          this.address(target);
          this.emit(Op.LOAD, s.slot!, Op.ELEMENT, i + 1);
          this.convert({ k: 'anytype' }, target.type!);
          this.store(target);
        });
        return;
      case 'call':
        this.expr(s.call);
        this.emit(Op.POP);
        return;
      case 'if': {
        const no = this.jumpUnless(s.test);
        this.statement(s.yes);
        if (s.no) {
          const end = this.jump(Op.JUMP);
          this.land(...no);
          this.statement(s.no);
          this.land(end);
        } else {
          this.land(...no);
        }
        return;
      }
      case 'while': {
        // Each round looks at the condition again.
        const top = this.code.length;
        this.halt(s.start);
        const out = this.jumpUnless(s.test);
        const loop = this.loop(s.body);
        this.land(...loop.continues);
        this.emit(Op.JUMP, top);
        this.land(...out, ...loop.breaks);
        return;
      }
      case 'doWhile': {
        const top = this.code.length;
        const loop = this.loop(s.body);
        this.land(...loop.continues);
        this.halt(s.test.start);
        this.at(s.test.start);
        this.expr(s.test);
        this.emit(Op.JUMP_TRUE, top);
        this.land(...loop.breaks);
        return;
      }
      case 'for': {
        if (s.init) this.statement(s.init);
        else this.halt(s.start);
        const top = this.code.length;
        const out = s.test ? this.jumpUnless(s.test) : [];
        const loop = this.loop(s.body);
        this.land(...loop.continues);
        if (s.update) this.statement(s.update);
        this.emit(Op.JUMP, top);
        this.land(...out, ...loop.breaks);
        return;
      }
      case 'switch':
        return this.switch(s);
      case 'try':
        return this.try(s);
      case 'using': {
        this.statement(s.resource);
        const { slot, body, dispose, start, end } = s;
        return this.try({ k: 'try', slot, body, catches: [], last: dispose, start, end }, dispose);
      }
      case 'subscribe': {
        const { target, handler } = s;
        this.address(target);
        this.current(target);
        if (handler.k === 'handler' && handler.x) {
          this.expr(handler.x);
          const isPrivate = handler.method!.modifiers.includes('private');
          this.emit(Op.MAKE_HANDLER, isPrivate ? 1 : 2, isPrivate ? handler.method!.info!.index : this.pool(handler.name.toLowerCase()));
        } else if (handler.k === 'handler') this.emit(Op.MAKE_HANDLER, 0, handler.method!.info!.index);
        this.emit(Op.SUBSCRIBE, s.add ? 1 : 0);
        this.store(target);
        return;
      }
      case 'throw':
        if (s.value) {
          this.expr(s.value);
          this.at(s.start);
          this.emit(Op.THROW);
        } else {
          this.emit(Op.RETHROW);
        }
        return;
      case 'retry':
        return this.retry();
      case 'select':
        this.search(Op.SEARCH, s.query);
        if (!s.query.noFetch) this.emit(Op.FETCH, 0);
        this.emit(Op.POP);
        return;
      case 'whileSelect': {
        this.search(Op.SEARCH, s.query);
        this.emit(Op.STORE, s.slot!);
        const top = this.code.length;
        this.at(s.query.start);
        this.emit(Op.LOAD, s.slot!, Op.FETCH, 1);
        const out = this.jump(Op.JUMP_FALSE);
        const loop = this.loop(s.body);
        this.land(...loop.continues);
        this.halt(s.start);
        this.emit(Op.JUMP, top);
        this.land(out, ...loop.breaks);
        return;
      }
      case 'nextRecord':
        this.expr(s.buffer);
        this.emit(Op.NEXT_RECORD);
        return;
      case 'change': {
        const { query, plan, kind } = s.change;
        this.search(Op.CHANGE, query, plan);
        this.emit(Op.STORE, s.slot!);
        // A table with its own method insert, update or delete gets a call for each record.
        const top = this.code.length;
        this.emit(Op.NEXT_CHANGE, s.slot!, -1);
        const done = this.code.length - 1;
        this.emit(Op.SEND, this.pool(kind), 0, Op.POP, Op.JUMP, top);
        this.land(done);
        return;
      }
      case 'tts':
        this.emit(Op.TTS, s.op === 'begin' ? 0 : s.op === 'commit' ? 1 : 2);
        return;
      case 'company':
        this.expr(s.company);
        this.emit(Op.ENTER_COMPANY, s.slot!);
        this.regions.push({ k: 'company', slot: s.slot! });
        this.statement(s.body);
        this.regions.pop();
        this.emit(Op.LEAVE_COMPANY, s.slot!);
        return;
      case 'breakpoint':
        // The HALT in front of it is there with the debugger only.
        this.pauses.push(s.start);
        return;
      case 'print':
        // The window that print wrote to does not exist any more. The values are still calculated.
        for (const a of s.args) {
          this.expr(a);
          this.emit(Op.POP);
        }
        return;
      case 'break':
        return this.leave({ jump: 'break', to: this.regions.findLast((r) => r.k === 'loop' || r.k === 'switch') as LoopRegion });
      case 'continue':
        return this.leave({ jump: 'continue', to: this.regions.findLast((r) => r.k === 'loop') as LoopRegion });
      case 'return':
        if (s.value) this.expr(s.value);
        else this.constant(null);
        return this.leave('return');
    }
  }

  private loop(body: Stmt): LoopRegion {
    const region: LoopRegion = { k: 'loop', breaks: [], continues: [] };
    this.regions.push(region);
    this.statement(body);
    this.regions.pop();
    return region;
  }

  /** Jumps out of the regions around this place. For a return, the value is on the stack. */
  private leave(exit: Exit): void {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const region = this.regions[i];
      if (region.k === 'company') {
        this.emit(Op.LEAVE_COMPANY, region.slot);
      } else if (region.k === 'try') {
        this.emit(Op.END_TRY);
        const { last } = region;
        if (last) {
          // First the code of finally. It then goes on to where this jump wanted to go.
          if (exit === 'return') this.emit(Op.STORE, last.slot + 1);
          this.emit(Op.INT, GOES_ON_THROWING + last.exits.push(exit), Op.STORE, last.slot);
          last.jumps.push(this.jump(Op.JUMP));
          return;
        }
      } else if (exit !== 'return' && exit.to === region) {
        (exit.jump === 'break' ? region.breaks : region.continues).push(this.jump(Op.JUMP));
        return;
      }
    }
    this.emit(Op.RETURN);
  }

  /** The end of a using statement is no line of the program. */
  private quietly(s: Stmt): void {
    const { canPause } = this;
    this.canPause = false;
    this.statement(s);
    this.canPause = canPause;
  }

  private try(s: Extract<Stmt, { k: 'try' }>, dispose?: Stmt): void {
    const info: TryCode = { catches: [], slot: s.slot ?? -1 };
    const region: Extract<Region, { k: 'try' }> = {
      k: 'try',
      top: this.code.length + 2,
      inCatch: false,
      dispose,
      last: s.last && { slot: s.slot!, exits: [], jumps: [] },
    };
    this.emit(Op.TRY, this.tries.push(info) - 1);
    this.regions.push(region);
    const ends: number[] = [];
    const end = (): void => {
      this.emit(Op.END_TRY);
      if (region.last) this.emit(Op.INT, 0, Op.STORE, region.last.slot);
      ends.push(this.jump(Op.JUMP));
    };
    this.statement(s.body);
    end();
    region.inCatch = true;
    for (const c of s.catches) {
      info.catches.push({ exception: c.exception, clr: c.clr, target: this.code.length });
      if (c.clr) {
        this.address(c.what!);
        this.net('caught', 0);
        this.store(c.what!);
      }
      this.statement(c.body);
      end();
    }
    this.regions.pop();
    this.land(...ends);
    const { last } = region;
    if (!last) return;

    info.finally = this.code.length;
    this.land(...last.jumps);
    if (dispose) this.quietly(s.last!);
    else this.statement(s.last!);
    // Slot 0: go on behind the try. 1: an exception waits. From 2 on: a return, break or continue waits.
    this.emit(Op.LOAD, last.slot);
    const done = this.jump(Op.JUMP_FALSE);
    last.exits.forEach((exit, i) => {
      this.emit(Op.LOAD, last.slot, Op.INT, GOES_ON_THROWING + i + 1, Op.EQ);
      const next = this.jump(Op.JUMP_FALSE);
      if (exit === 'return') this.emit(Op.LOAD, last.slot + 1);
      this.leave(exit);
      this.land(next);
    });
    this.emit(Op.LOAD, last.slot + 1, Op.THROW_AGAIN);
    this.land(done);
  }

  /** Back to the start of the try whose catch this is. The checker refuses it together with finally. */
  private retry(): void {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const region = this.regions[i];
      if (region.k === 'company') this.emit(Op.LEAVE_COMPANY, region.slot);
      if (region.k !== 'try') continue;
      if (region.inCatch) {
        this.emit(Op.RETRY, region.top);
        return;
      }
      this.emit(Op.END_TRY);
      if (region.dispose) this.quietly(region.dispose);
    }
  }

  private switch(s: Extract<Stmt, { k: 'switch' }>): void {
    this.expr(s.value);
    this.emit(Op.STORE, s.slot!);
    const entries = s.cases.map((part) => {
      this.at(part.start);
      return part.values.map((value) => {
        this.emit(Op.LOAD, s.slot!);
        this.expr(value);
        this.compare('==', value.type!);
        return this.jump(Op.JUMP_TRUE);
      });
    });
    const none = this.jump(Op.JUMP);
    const region: LoopRegion = { k: 'switch', breaks: [], continues: [] };
    this.regions.push(region);
    let hasDefault = false;
    s.cases.forEach((part, i) => {
      this.land(...entries[i]);
      if (part.values.length === 0) {
        this.land(none);
        hasDefault = true;
      }
      for (const inner of part.body) this.statement(inner);
    });
    this.regions.pop();
    if (!hasDefault) this.land(none);
    this.land(...region.breaks);
  }

  // ---- places that keep a value

  /** Puts on the stack what "store" needs below the value. */
  /** The object that a field belongs to. */
  private owner({ x, guard, start }: Extract<Expr, { k: 'field' }>): void {
    this.expr(x);
    if (!guard) return;
    this.at(start);
    this.emit(Op.AS_A, this.pool(guard), 2);
  }

  private address(e: Expr): void {
    if (e.k === 'field') {
      this.owner(e);
    } else if (e.k === 'fieldById') {
      this.expr(e.x);
      this.expr(e.id);
    } else if (e.k === 'index') {
      this.expr(e.x);
      this.expr(e.index);
    }
  }

  /** The value a place holds. Its address stays on the stack. */
  private current(e: Expr): void {
    if (e.k === 'field') this.emit(Op.DUP, Op.LOAD_FIELD, e.index);
    else if (e.k === 'index') this.emit(Op.DUP2, Op.LOAD_INDEX);
    else if (e.k === 'fieldById') this.emit(Op.DUP2, Op.LOAD_ID);
    else this.expr(e);
  }

  private store(e: Expr): void {
    switch (e.k) {
      case 'name':
        this.emit(e.outer ? Op.STORE_OUTER : Op.STORE, e.slot!);
        return;
      case 'static':
        this.emit(Op.STORE_STATIC, e.index);
        return;
      case 'field':
        this.emit(Op.STORE_FIELD, e.index);
        return;
      case 'index':
        this.emit(Op.STORE_INDEX);
        return;
      case 'fieldById':
        this.emit(Op.STORE_ID);
        return;
      default:
        throw new Error(`Cannot store into ${e.k}`);
    }
  }

  // ---- expressions

  private jumpUnless(test: Expr): number[] {
    this.at(test.start);
    this.expr(test);
    return [this.jump(Op.JUMP_FALSE)];
  }

  /** Two values of the same type are on the stack. */
  private compare(op: BinaryOp, type: Type): void {
    if (type.k === 'container') {
      this.emit(Op.SAME_CONTAINER);
      if (op === '!=') this.emit(Op.NOT);
      return;
    }
    if (type.k === 'real') this.emit(Op.COMPARE_REAL, Op.INT, 0);
    else if (type.k === 'str') this.emit(Op.COMPARE_TEXT, Op.INT, 0);
    this.emit(COMPARE[op]!);
  }

  private net(does: string, count: number): void {
    this.emit(Op.CLR, this.pool(does), count);
  }

  private values(list: Expr[]): void {
    for (const e of list) this.expr(e);
  }

  private expr(e: Expr): void {
    switch (e.k) {
      case 'int':
      case 'int64':
      case 'real':
      case 'str':
      case 'bool':
      case 'date':
      case 'datetime':
        this.constant(e.value);
        return;
      case 'null':
        this.constant(null);
        return;
      case 'system':
        this.constant({ cls: e.name, f: [] });
        return;
      case 'held':
        return;
      case 'name':
        this.emit(e.outer ? Op.LOAD_OUTER : Op.LOAD, e.slot!);
        return;
      case 'static':
        this.emit(Op.LOAD_STATIC, e.index);
        return;
      case 'field':
        this.owner(e);
        this.at(e.start);
        this.emit(Op.LOAD_FIELD, e.index);
        return;
      case 'index':
        this.expr(e.x);
        this.expr(e.index);
        this.at(e.start);
        this.emit(Op.LOAD_INDEX);
        if (e.type!.k === 'record') this.emit(Op.RECORD, e.type!.cls);
        return;
      case 'fieldById':
        this.expr(e.x);
        this.expr(e.id);
        this.at(e.start);
        this.emit(Op.LOAD_ID);
        return;
      case 'newRecord':
        this.empty(e.type!);
        return;
      case 'selectExpr': {
        const { buffers } = e.query;
        for (const b of buffers!) {
          this.empty(b.type!);
          this.store(b);
        }
        this.search(Op.SEARCH, e.query);
        this.emit(Op.FETCH, 0, Op.POP);
        this.expr(buffers![0]);
        return;
      }
      case 'unary':
        if (e.op === '-' && e.x.k === 'int') {
          this.constant(-e.x.value | 0);
          return;
        }
        this.expr(e.x);
        if (e.op === '!') this.emit(Op.NOT);
        else if (e.op === '~') this.emit(e.type!.k === 'int' ? Op.BITNOT_INT : Op.BITNOT_LONG);
        else this.emit(e.type!.k === 'int' ? Op.NEG_INT : e.type!.k === 'int64' ? Op.NEG_LONG : Op.NEG_REAL);
        return;
      case 'binary':
        return this.binary(e);
      case 'anyBinary':
        this.expr(e.left);
        this.expr(e.right);
        this.at(e.start);
        this.emit(Op.ANY_BINARY, ANY_OPERATORS.indexOf(e.op));
        return;
      case 'conditional': {
        const no = this.jumpUnless(e.test);
        this.expr(e.yes);
        const end = this.jump(Op.JUMP);
        this.land(...no);
        this.expr(e.no);
        this.land(end);
        return;
      }
      case 'container':
        this.values(e.items);
        this.emit(Op.CONTAINER, e.items.length);
        return;
      case 'builtin':
        this.values(e.args);
        this.at(e.start);
        this.emit(Op.CALL_BUILTIN, e.index, e.args.length);
        return;
      case 'invoke': {
        if (e.x) {
          this.expr(e.x);
          if (e.x.k !== 'name' || e.x.name !== 'this') {
            this.at(e.start);
            this.emit(Op.NOT_NULL);
          }
        }
        this.values(e.args);
        this.at(e.start);
        const index = e.method.info!.index;
        if (e.link) this.emit(Op.CALL_LOCAL, index, e.args.length, e.link === 'outer' ? 1 : 0);
        else this.emit(Op.CALL, index, e.args.length + (e.x ? 1 : 0));
        return;
      }
      case 'sendLate':
        this.expr(e.x);
        this.values(e.args);
        this.at(e.start);
        this.emit(Op.SEND_LATE, this.pool(e.name), e.args.length);
        return;
      case 'isA':
        this.expr(e.x);
        this.emit(Op.IS_A, this.pool(e.key));
        return;
      case 'asA':
        this.expr(e.x);
        this.at(e.start);
        this.emit(Op.AS_A, this.pool(e.key), e.strict ? 1 : 0);
        return;
      case 'send':
        this.expr(e.x);
        this.values(e.args);
        this.at(e.start);
        this.emit(Op.SEND, this.pool(e.name.toLowerCase()), e.args.length);
        return;
      case 'new':
        this.emit(Op.NEW_OBJECT, e.index!);
        for (const init of e.inits ?? []) this.emit(Op.DUP, Op.CALL, init.info!.index, 1, Op.POP);
        if (e.creator) {
          this.emit(Op.DUP);
          this.values(e.args);
          this.at(e.start);
          this.emit(Op.CALL, e.creator.info!.index, e.args.length + 1, Op.POP);
        }
        return;
      case 'isDefault':
        this.emit(Op.IS_DEFAULT, e.slot);
        return;
      case 'convert':
        this.expr(e.x);
        if (e.same) {
          this.at(e.start);
          this.emit(Op.HOLDS, this.pool(typeKey(e.type!)));
        }
        this.convert(e.x.type!, e.type!);
        return;
      case 'byref':
        return this.expr(e.x);
      case 'clr': {
        this.values(e.args);
        this.at(e.start);
        this.net(e.does, e.args.length);
        if (!e.outs) return;
        // The call left its result and the values of its byref parameters.
        this.emit(Op.STORE, e.slot!);
        e.outs.forEach(({ target, from }, i) => {
          this.address(target);
          this.emit(Op.LOAD, e.slot!, Op.ELEMENT, i + 2);
          const type = target.type!;
          if (type.k !== 'clr') this.net(`from\t${from}\t${typeKey(type)}`, 1);
          else if (type.name !== from) this.net(`cast\t${type.name}`, 1);
          this.store(target);
        });
        this.emit(Op.LOAD, e.slot!, Op.ELEMENT, 1);
        return;
      }
      default:
        throw new Error(`No code for ${e.k}`);
    }
  }

  private convert(from: Type, to: Type): void {
    if (from.k === 'anytype') {
      if (to.k !== 'anytype') this.emit(Op.FROM_ANY, this.pool(typeKey(to)));
      return;
    }
    if (to.k === 'anytype') {
      if (['date', 'utcdatetime', 'guid', 'enum'].includes(from.k)) this.emit(Op.BOX, this.pool(typeKey(from)));
      return;
    }
    if (to.k === 'str') {
      if (to.length) this.emit(Op.FIT_TEXT, to.length);
      return;
    }
    if (from.k === 'enum') {
      if (to.k === 'enum') {
        // The result of any2Enum is only a number until here.
        if (!from.name && UNCERTAIN.has(to.name)) this.emit(Op.INT_TO_ENUM, this.pool(to.name));
        return;
      }
      if (UNCERTAIN.has(from.name)) this.emit(Op.ENUM_TO_INT, this.pool(from.name));
      from = { k: 'int' };
    } else if (from.k === 'boolean') {
      this.emit(Op.BOOL_TO_INT);
      from = { k: 'int' };
    }
    if (to.k === 'enum') {
      if (from.k !== 'int') this.emit(CONVERSIONS[`${from.k}>int`]);
      if (UNCERTAIN.has(to.name)) this.emit(Op.INT_TO_ENUM, this.pool(to.name));
      return;
    }
    if (from.k === to.k || from.k === 'null') return;
    const op = CONVERSIONS[`${from.k}>${to.k}`];
    if (op === undefined) throw new Error(`No conversion from ${from.k} to ${to.k}`);
    this.emit(op);
  }

  private binary(e: Extract<Expr, { k: 'binary' }>): void {
    if (e.op === '&&' || e.op === '||') {
      this.expr(e.left);
      const skip = this.jump(e.op === '&&' ? Op.JUMP_FALSE : Op.JUMP_TRUE);
      this.expr(e.right);
      const end = this.jump(Op.JUMP);
      this.land(skip);
      this.constant(e.op === '||');
      this.land(end);
      return;
    }
    this.expr(e.left);
    this.expr(e.right);
    this.at(e.start);
    if (e.op === 'like') {
      this.emit(Op.LIKE);
      return;
    }
    if (e.op in COMPARE) {
      this.compare(e.op, e.left.type!);
      return;
    }
    const type = e.type!;
    if (type.k === 'str' || type.k === 'container') {
      this.emit(type.k === 'str' ? Op.CONCAT : Op.JOIN);
      return;
    }
    const op = ARITHMETIC[type.k === 'date' ? 'int' : (type.k as 'int' | 'int64' | 'real')][e.op];
    if (op === undefined) throw new Error(`No code for ${e.op} on ${type.k}`);
    this.emit(op);
  }
}
