// The syntax tree. The parser creates it and the checker fills in the fields marked "checker".

import type { Dec } from './decimal.ts';
import type { Type } from './types.ts';

interface Node {
  start: number;
  end: number;
}

interface ExprNode extends Node {
  /** checker */
  type?: Type;
}

export type BinaryOp =
  | '+' | '-' | '*' | '/' | 'div' | 'mod' | '&' | '|' | '^' | '<<' | '>>'
  | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'like' | 'as' | 'is' | '&&' | '||';

export type Expr = ExprNode &
  (
    | { k: 'int'; value: number }
    | { k: 'int64'; value: bigint }
    | { k: 'real'; value: Dec }
    | { k: 'str'; value: string }
    | { k: 'bool'; value: boolean }
    | { k: 'null' }
    | { k: 'name'; name: string; /** checker */ slot?: number }
    | { k: 'unary'; op: '-' | '~' | '!'; x: Expr }
    | { k: 'binary'; op: BinaryOp; left: Expr; right: Expr }
    | { k: 'conditional'; test: Expr; yes: Expr; no: Expr }
    | { k: 'call'; name: string; nameEnd: number; args: Expr[] }
    | { k: 'staticCall'; cls: string; name: string; nameStart: number; nameEnd: number; args: Expr[]; /** checker */ method?: MethodDecl }
    | { k: 'staticMember'; cls: string; name: string }
    | { k: 'member'; x: Expr; name: string }
    | { k: 'methodCall'; x: Expr; name: string; args: Expr[] }
    | { k: 'new'; cls: string; args: Expr[] }
    | { k: 'container'; items: Expr[] }
    | { k: 'index'; x: Expr; index: Expr }
    /** Inserted by the checker: a value that changes its type. */
    | { k: 'convert'; x: Expr }
  );

export interface TypeRef extends Node {
  name: string;
  /** str 20 */
  length?: number;
}

export interface Variable extends Node {
  name: string;
  init?: Expr;
  isArray: boolean;
  /** checker */
  slot?: number;
  /** checker */
  type?: Type;
}

export interface SwitchCase extends Node {
  /** Empty for default. */
  values: Expr[];
  body: Stmt[];
}

export type Stmt = Node &
  (
    | { k: 'declare'; type: TypeRef; vars: Variable[]; isConst: boolean }
    | { k: 'assign'; target: Expr; op: '=' | '+=' | '-=' | '*=' | '/='; value: Expr }
    | { k: 'step'; target: Expr; by: 1 | -1 }
    | { k: 'call'; call: Expr }
    | { k: 'if'; test: Expr; yes: Stmt; no?: Stmt }
    | { k: 'while'; test: Expr; body: Stmt }
    | { k: 'doWhile'; body: Stmt; test: Expr }
    | { k: 'for'; init?: Stmt; test?: Expr; update?: Stmt; body: Stmt }
    | { k: 'switch'; value: Expr; cases: SwitchCase[]; /** checker */ slot?: number }
    | { k: 'break' }
    | { k: 'continue' }
    | { k: 'return'; value?: Expr }
    | { k: 'block'; body: Stmt[] }
    | { k: 'empty' }
  );

export interface Parameter extends Node {
  type: TypeRef;
  name: string;
  init?: Expr;
}

export interface MethodDecl extends Node {
  name: string;
  nameStart: number;
  nameEnd: number;
  modifiers: string[];
  returns: TypeRef;
  params: Parameter[];
  body: Stmt[];
  /** checker */
  info?: MethodInfo;
}

/** What the checker finds out about a method and the code generator needs. */
export interface MethodInfo {
  /** Position in the function table of the program. */
  index: number;
  returns: Type;
  params: Type[];
  /** One entry per variable, parameters first. */
  slots: { name: string; type: Type }[];
}

export interface ClassDecl extends Node {
  name: string;
  nameStart: number;
  nameEnd: number;
  methods: MethodDecl[];
}

export interface FileAst {
  classes: ClassDecl[];
  /** Statements outside a class, as a method without parameters. */
  loose?: MethodDecl;
}
