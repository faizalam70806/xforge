import type { Context, Value } from '../runtime.ts';
import type { Type } from '../types.ts';

export interface BuiltinParameter {
  name: string;
  /** Without a type, every value fits. */
  type?: Type;
  optional?: boolean;
  /** Only the value of an enum fits. The function gets it with the name of its enum. */
  onlyEnum?: boolean;
}

/** A function or method of the system. The list drives the checker, the VM and the suggestions of the editor. */
export interface Builtin {
  name: string;
  /** The class of a method. */
  cls?: string;
  /** Works on an object, which is then the first value. */
  instance?: boolean;
  /** A method of the class Global, so it also works with Global:: in front. */
  global?: boolean;
  params: BuiltinParameter[];
  /** True when more values can follow the parameters. */
  variadic?: boolean;
  /** True when these can be containers and objects. */
  elements?: boolean;
  returns: Type | ((given: Type[]) => Type);
  help: string;
  run(args: Value[], context: Context): Value;
}

/** a, b? : parameters that all have a type. A ? marks an optional one. */
export function params(...list: [string, Type][]): BuiltinParameter[] {
  return list.map(([name, type]) => (name.endsWith('?') ? { name: name.slice(0, -1), type, optional: true } : { name, type }));
}
