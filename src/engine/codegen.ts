// Turns a checked method into bytecode. It only sees methods of files without an error.

import type { BinaryOp, Expr, MethodDecl, Stmt } from './ast.ts';
import { Op, type FunctionCode } from './bytecode.ts';
import { builtinIndex } from './builtins.ts';
import { DEC_ZERO } from './decimal.ts';
import type { Value } from './runtime.ts';
import type { Type } from './types.ts';

export function defaultValue(type: Type): Value {
  switch (type.k) {
    case 'int':
      return 0;
    case 'int64':
      return 0n;
    case 'real':
      return DEC_ZERO;
    case 'str':
      return '';
    case 'boolean':
      return false;
    default:
      return null;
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
};

/** Jumps that wait for their target. */
interface Exits {
  breaks: number[];
  /** Missing for a switch: continue goes to the loop around it. */
  continues?: number[];
}

export function generate(method: MethodDecl, name: string, file: string): FunctionCode {
  return new Generator(method).run(name, file);
}

class Generator {
  private readonly method: MethodDecl;
  private readonly code: number[] = [];
  private readonly constants: Value[] = [];
  private readonly constantIndex = new Map<string, number>();
  private readonly positions: number[] = [];
  private exits: Exits[] = [];

  constructor(method: MethodDecl) {
    this.method = method;
  }

  run(name: string, file: string): FunctionCode {
    const info = this.method.info!;
    this.method.info!.params.forEach((type, slot) => {
      if (type.k === 'str' && type.length) this.emit(Op.LOAD, slot, Op.FIT_TEXT, type.length, Op.STORE, slot);
    });
    for (const s of this.method.body) this.statement(s);
    // A method that ends without return gives the empty value of its type.
    this.at(Math.max(this.method.start, this.method.end - 1));
    this.constant(defaultValue(info.returns));
    this.emit(Op.RETURN);
    return {
      name,
      file,
      code: Int32Array.from(this.code),
      constants: this.constants,
      initial: info.slots.map((s) => defaultValue(s.type)),
      variables: info.slots.map((s) => s.name),
      params: info.params.length,
      positions: Int32Array.from(this.positions),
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

  private jump(op: number): number {
    this.emit(op, -1);
    return this.code.length - 1;
  }

  private land(...jumps: number[]): void {
    for (const j of jumps) this.code[j] = this.code.length;
  }

  private constant(value: Value): void {
    if (typeof value === 'number') {
      this.emit(Op.INT, value);
      return;
    }
    const key = value !== null && typeof value === 'object' ? `real ${value.m} ${value.s}` : `${typeof value} ${value}`;
    let index = this.constantIndex.get(key);
    if (index === undefined) {
      index = this.constants.push(value) - 1;
      this.constantIndex.set(key, index);
    }
    this.emit(Op.CONST, index);
  }

  // ---- statements

  private statement(s: Stmt): void {
    this.at(s.start);
    switch (s.k) {
      case 'empty':
        return;
      case 'block':
        for (const inner of s.body) this.statement(inner);
        return;
      case 'declare':
        for (const v of s.vars) {
          this.at(v.start);
          if (v.init) this.expr(v.init);
          else this.constant(defaultValue(v.type!));
          this.emit(Op.STORE, v.slot!);
        }
        return;
      case 'assign':
        this.expr(s.value);
        this.emit(Op.STORE, this.slot(s.target));
        return;
      case 'step':
        this.emit(s.target.type!.k === 'int64' ? Op.STEP_LONG : Op.STEP_INT, this.slot(s.target), s.by);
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
        const top = this.code.length;
        const out = this.jumpUnless(s.test);
        const exits = this.loop(s.body);
        this.land(...exits.continues!);
        this.emit(Op.JUMP, top);
        this.land(...out, ...exits.breaks);
        return;
      }
      case 'doWhile': {
        const top = this.code.length;
        const exits = this.loop(s.body);
        this.land(...exits.continues!);
        this.at(s.test.start);
        this.expr(s.test);
        this.emit(Op.JUMP_TRUE, top);
        this.land(...exits.breaks);
        return;
      }
      case 'for': {
        if (s.init) this.statement(s.init);
        const top = this.code.length;
        const out = s.test ? this.jumpUnless(s.test) : [];
        const exits = this.loop(s.body);
        this.land(...exits.continues!);
        if (s.update) this.statement(s.update);
        this.emit(Op.JUMP, top);
        this.land(...out, ...exits.breaks);
        return;
      }
      case 'switch':
        return this.switch(s);
      case 'break':
        this.exits.at(-1)!.breaks.push(this.jump(Op.JUMP));
        return;
      case 'continue':
        this.exits.findLast((e) => e.continues)!.continues!.push(this.jump(Op.JUMP));
        return;
      case 'return':
        if (s.value) this.expr(s.value);
        else this.constant(null);
        this.emit(Op.RETURN);
        return;
    }
  }

  private slot(e: Expr): number {
    if (e.k !== 'name') throw new Error(`Cannot store into ${e.k}`);
    return e.slot!;
  }

  private loop(body: Stmt): Exits {
    const exits: Exits = { breaks: [], continues: [] };
    this.exits.push(exits);
    this.statement(body);
    this.exits.pop();
    return exits;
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
    const exits: Exits = { breaks: [] };
    this.exits.push(exits);
    let hasDefault = false;
    s.cases.forEach((part, i) => {
      this.land(...entries[i]);
      if (part.values.length === 0) {
        this.land(none);
        hasDefault = true;
      }
      for (const inner of part.body) this.statement(inner);
    });
    this.exits.pop();
    if (!hasDefault) this.land(none);
    this.land(...exits.breaks);
  }

  // ---- expressions

  private jumpUnless(test: Expr): number[] {
    this.at(test.start);
    this.expr(test);
    return [this.jump(Op.JUMP_FALSE)];
  }

  /** Two values of the same type are on the stack. */
  private compare(op: BinaryOp, type: Type): void {
    if (type.k === 'real') this.emit(Op.COMPARE_REAL, Op.INT, 0);
    else if (type.k === 'str') this.emit(Op.COMPARE_TEXT, Op.INT, 0);
    this.emit(COMPARE[op]!);
  }

  private expr(e: Expr): void {
    switch (e.k) {
      case 'int':
      case 'int64':
      case 'real':
      case 'str':
      case 'bool':
        this.constant(e.value);
        return;
      case 'name':
        this.emit(Op.LOAD, e.slot!);
        return;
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
      case 'conditional': {
        const no = this.jumpUnless(e.test);
        this.expr(e.yes);
        const end = this.jump(Op.JUMP);
        this.land(...no);
        this.expr(e.no);
        this.land(end);
        return;
      }
      case 'call':
        for (const a of e.args) this.expr(a);
        this.at(e.start);
        this.emit(Op.CALL_BUILTIN, builtinIndex(e.name)!, e.args.length);
        return;
      case 'staticCall': {
        const method = e.method!;
        for (const a of e.args) this.expr(a);
        for (const p of method.params.slice(e.args.length)) this.expr(p.init!);
        this.at(e.start);
        this.emit(Op.CALL, method.info!.index, method.params.length);
        return;
      }
      case 'convert': {
        this.expr(e.x);
        const to = e.type!;
        if (to.k === 'str') {
          if (to.length) this.emit(Op.FIT_TEXT, to.length);
          return;
        }
        const op = CONVERSIONS[`${e.x.type!.k}>${to.k}`];
        if (op === undefined) throw new Error(`No conversion from ${e.x.type!.k} to ${to.k}`);
        this.emit(op);
        return;
      }
      default:
        throw new Error(`No code for ${e.k}`);
    }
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
    if (e.op in COMPARE) {
      this.compare(e.op, e.left.type!);
      return;
    }
    const type = e.type!;
    if (type.k === 'str') {
      this.emit(Op.CONCAT);
      return;
    }
    const op = ARITHMETIC[type.k as 'int' | 'int64' | 'real'][e.op];
    if (op === undefined) throw new Error(`No code for ${e.op} on ${type.k}`);
    this.emit(op);
  }
}
