// The syntax tree. The parser creates it and the checker fills in the fields marked "checker".

import type { ChangePlan } from './data/change.ts';
import type { Aggregate, JoinKind, QueryPlan } from './data/query.ts';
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
  | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'like' | 'as' | 'is' | 'in' | '&&' | '||';

export type Expr = ExprNode &
  (
    /** Also the value of an enum, when the checker has set its type. */
    | { k: 'int'; value: number }
    | { k: 'int64'; value: bigint }
    | { k: 'real'; value: Dec }
    | { k: 'str'; value: string }
    | { k: 'bool'; value: boolean }
    | { k: 'date'; value: number }
    | { k: 'datetime'; value: number }
    | { k: 'null' }
    | { k: 'this' }
    | { k: 'name'; name: string; /** checker */ slot?: number; /** checker: a variable of the method around this function */ outer?: boolean; /** checker: a const */ constant?: boolean }
    | { k: 'unary'; op: '-' | '~' | '!'; x: Expr }
    | { k: 'binary'; op: BinaryOp; left: Expr; right: Expr }
    | { k: 'conditional'; test: Expr; yes: Expr; no: Expr }
    | { k: 'call'; name: string; nameEnd: number; args: Expr[] }
    /** ref is set for the name of a .NET type with points or < >. */
    | { k: 'staticCall'; cls: string; ref?: TypeRef; name: string; nameStart: number; nameEnd: number; args: Expr[] }
    | { k: 'staticMember'; cls: string; ref?: TypeRef; name: string; nameStart: number }
    | { k: 'member'; x: Expr; name: string; nameStart: number }
    | { k: 'methodCall'; x: Expr; name: string; nameStart: number; nameEnd: number; args: Expr[] }
    | { k: 'new'; cls: string; ref?: TypeRef; /** new System.String[3]() */ sizes?: Expr[]; args: Expr[]; /** checker */ index?: number; /** checker: the constructor, and the methods that calculate start values */ creator?: MethodDecl; inits?: MethodDecl[] }
    | { k: 'container'; items: Expr[] }
    | { k: 'index'; x: Expr; index: Expr }
    /** super(...) */
    | { k: 'super'; args: Expr[] }
    /** next name(...) in a method that wraps another one */
    | { k: 'next'; name: string; nameStart: number; args: Expr[] }
    /** record.(number) */
    | { k: 'fieldById'; x: Expr; id: Expr }
    /** (select CustGroup from CustGroup), a record without a variable. */
    | { k: 'selectExpr'; query: Query }
    /** eventhandler(this.method) or eventhandler(Class::method) */
    /** byref x: a method of .NET can give the variable a value. */
    | { k: 'byref'; x: Expr }
    /** The type behind is and as, when it is one of .NET with points or < >. */
    | { k: 'typeName'; ref: TypeRef }
    | { k: 'handler'; x?: Expr; cls?: string; name: string; nameStart: number; /** checker */ method?: MethodDecl }
    // The checker puts the following ones into the tree.
    /** An empty record of a table. */
    | { k: 'newRecord' }
    /** Inside of a where: a field of a record that the search looks at. */
    | { k: 'column'; source: number; at: number }
    | { k: 'columnById'; source: number; id: Expr }
    /** Inside of a where: enum field in container */
    | { k: 'inList'; x: Expr; list: Expr }
    /** A value that changes its type. */
    /** same: the anytype must hold a value of this type already. */
    | { k: 'convert'; x: Expr; same?: boolean }
    /** The value that lies on the stack already: the x in x += 1. */
    | { k: 'held' }
    /** guard: the table that the record must be of, for a field that its base table does not have. */
    | { k: 'field'; x: Expr; index: number; guard?: string }
    | { k: 'static'; index: number; constant?: boolean }
    | { k: 'system'; name: string }
    /** A function or method of the system. For a method, the object is the first value. */
    | { k: 'builtin'; index: number; args: Expr[] }
    /** A static method, a constructor or a function inside of a method. */
    | { k: 'invoke'; method: MethodDecl; /** The object, for a method that is known already. */ x?: Expr; args: Expr[]; /** How a local function finds the variables around it. */ link?: 'here' | 'outer' }
    /** A method of an object. The class of the object decides which one runs. */
    | { k: 'send'; x: Expr; name: string; args: Expr[] }
    /** A method of an Object. Only the running program knows which one, so its values are anytypes. */
    | { k: 'sendLate'; x: Expr; name: string; args: Expr[] }
    /** x is Name. The key is that of the type, see typeKey. */
    | { k: 'isA'; x: Expr; key: string }
    /** x as Name: null when the object is something else. */
    | { k: 'asA'; x: Expr; key: string; /** Another object is an error: a value that goes into a variable of a class further down. */ strict?: boolean }
    /** Something with .NET values. "does" says what, see clr/run.ts. The method can give new values to the variables in "outs". */
    | { k: 'clr'; does: string; args: Expr[]; outs?: { target: Expr; from: string }[]; slot?: number }
    /** prmIsDefault */
    | { k: 'isDefault'; slot: number }
    /** Both values are anytypes. Their types are known only when the program runs. */
    | { k: 'anyBinary'; op: BinaryOp; left: Expr; right: Expr }
  );

export interface TypeRef extends Node {
  /** With points for a type of .NET: System.Text.StringBuilder */
  name: string;
  /** str 20 */
  length?: number;
  /** List<str, int> */
  args?: TypeRef[];
  /** System.String[] and System.Int32[,]: the number of positions of each [ ]. */
  ranks?: number[];
  /** Not written by the user: the name of a class or table, and never that of a data type. */
  isHidden?: boolean;
}

/** using System.IO; or using IO = System.IO; at the top of a file */
export interface Using extends Node {
  name: string;
  alias?: string;
}

export interface Variable extends Node {
  name: string;
  init?: Expr;
  isArray: boolean;
  /** The size of an array. An array without one grows. */
  size?: Expr;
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

export interface CatchBlock extends Node {
  /** Missing in a catch that takes every exception. */
  what?: Expr;
  body: Stmt;
  /** checker: the value of the enum Exception */
  exception?: number;
  /** checker: the .NET type of the variable in "what", which gets the exception */
  clr?: string;
}

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=';

export type Stmt = Node &
  (
    | { k: 'declare'; type: TypeRef; vars: Variable[]; isConst: boolean }
    | { k: 'function'; method: MethodDecl }
    | { k: 'assign'; target: Expr; op: AssignOp; value: Expr }
    | { k: 'step'; target: Expr; by: 1 | -1 }
    /** [a, b] = c */
    | { k: 'unpack'; targets: Expr[]; value: Expr; /** checker */ slot?: number }
    | { k: 'call'; call: Expr }
    | { k: 'if'; test: Expr; yes: Stmt; no?: Stmt }
    | { k: 'while'; test: Expr; body: Stmt }
    | { k: 'doWhile'; body: Stmt; test: Expr }
    | { k: 'for'; init?: Stmt; test?: Expr; update?: Stmt; body: Stmt }
    | { k: 'switch'; value: Expr; cases: SwitchCase[]; /** checker */ slot?: number }
    | { k: 'try'; body: Stmt; catches: CatchBlock[]; last?: Stmt; /** checker: two slots for what waits until finally is done */ slot?: number }
    /** using (var x = new ...) { ... }. dispose is the statement that runs at its end. */
    | { k: 'using'; resource: Extract<Stmt, { k: 'declare' }>; body: Stmt; /** checker */ dispose?: Stmt; slot?: number }
    /** object.event += eventhandler(...) */
    | { k: 'subscribe'; target: Expr; handler: Expr; add: boolean }
    /** Without a value it throws the caught exception again. */
    | { k: 'throw'; value?: Expr }
    | { k: 'retry' }
    | { k: 'tts'; op: 'begin' | 'commit' | 'abort' }
    | { k: 'company'; company: Expr; body: Stmt; /** checker */ slot?: number }
    | { k: 'select'; query: Query }
    | { k: 'whileSelect'; query: Query; body: Stmt; /** checker */ slot?: number }
    /** next buffer; */
    | { k: 'nextRecord'; buffer: Expr }
    | { k: 'change'; change: Change; /** checker */ slot?: number }
    | { k: 'print'; args: Expr[] }
    | { k: 'breakpoint' }
    | { k: 'break' }
    | { k: 'continue' }
    | { k: 'return'; value?: Expr }
    | { k: 'block'; body: Stmt[] }
    | { k: 'empty' }
  );

/** A field in the list of a select, or behind order by and group by. */
export interface FieldRef extends Node {
  name: string;
  /** The variable in front of the point. */
  buffer?: string;
  aggregate?: Aggregate;
  desc?: boolean;
}

/** One table of a select statement: the first one, or one behind join. */
export interface Source extends Node {
  join: JoinKind;
  name: string;
  /** Missing for all fields. */
  fields?: FieldRef[];
  index?: FieldRef;
  order: FieldRef[];
  group: FieldRef[];
  where?: Expr;
  /** join forupdate: only this table is read for update. */
  forUpdate?: boolean;
}

export interface Query extends Node {
  sources: Source[];
  first?: number;
  forUpdate: boolean;
  pessimistic: boolean;
  reverse: boolean;
  noFetch: boolean;
  /** true, or the container with the names of the companies. */
  companies?: true | Expr;
  /** validTimeState: one moment, or the first and the last one. */
  validTime?: Expr[];
  /** checker */
  plan?: QueryPlan;
  buffers?: Expr[];
  params?: Expr[];
}

/** insert_recordset, update_recordset and delete_from */
export interface Change extends Node {
  kind: 'insert' | 'update' | 'delete';
  query: Query;
  /** For insert: the variable of the table, and its fields. */
  target?: { name: string; start: number; end: number };
  fields: FieldRef[];
  /** For update: the new values. */
  values: Expr[];
  /** checker */
  plan?: ChangePlan;
}

export interface Parameter extends Node {
  type: TypeRef;
  name: string;
  isArray: boolean;
  init?: Expr;
}

/** [Name(1, 'a')] in front of a class or a member. */
export interface Attribute extends Node {
  name: string;
  args: Expr[];
}

export interface MethodDecl extends Node {
  name: string;
  nameStart: number;
  nameEnd: number;
  modifiers: string[];
  attributes: Attribute[];
  isDelegate?: boolean;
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
  /** 1 when the first variable is the object the method belongs to. */
  self: 0 | 1;
  /** A function inside of a method. */
  isLocal?: boolean;
  /** For a delegate: the list of its subscribers, and the methods that subscribe with an attribute. */
  subscribers?: { index: number; isStatic: boolean };
  handlers?: MethodDecl[];
  /** For a method of an extension: the method that it wraps. */
  wraps?: MethodDecl;
  /** One entry per variable: the object, the parameters, then the others. */
  slots: { name: string; type: Type; /** The part of the text in which it exists. */ from?: number; to?: number }[];
}

export interface FieldDecl extends Node {
  modifiers: string[];
  attributes: Attribute[];
  type: TypeRef;
  variable: Variable;
}

export interface ClassDecl extends Node {
  name: string;
  nameStart: number;
  nameEnd: number;
  isInterface: boolean;
  modifiers: string[];
  attributes: Attribute[];
  base?: TypeRef;
  interfaces: TypeRef[];
  fields: FieldDecl[];
  methods: MethodDecl[];
  /** The classes inside of a form, for its data source and its buttons. */
  inner?: ClassDecl[];
  /** The form that such a class belongs to. */
  outer?: string;
  /** Set when nobody has written this class: it holds the methods that stand in the file without one. */
  pasted?: {
    /** The names, in lower case, of the methods that others of them call. */
    called: Set<string>;
    /** What a call without a class needs in front of it once the methods are in a class. The checker finds the places. */
    calls: { at: number; text: string; method: MethodDecl }[];
  };
}

export interface FileAst {
  classes: ClassDecl[];
  /** Statements outside a class, as a method without parameters. */
  loose?: MethodDecl;
  usings: Using[];
  macros: string[];
}
