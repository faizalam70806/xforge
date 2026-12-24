// The way into the engine: compile a project, start a program, run it in slices.

import type { FunctionCode, Program } from './bytecode.ts';
import { checkProject, type FieldSymbol, type FileUnit, type ProjectSymbols } from './checker.ts';
import { arrayStart, calculation, constantValue, defaultValue, generate, starter, staticsOf } from './codegen.ts';
import { parseEnum } from './enums.ts';
import { parseFile } from './parser.ts';
import { formatValue, type Host, type Value } from './runtime.ts';
import { DiagnosticBag, positionAt, type Diagnostic, type SourceFile } from './source.ts';
import { runSlice, startState, type StartOptions, type VmState } from './vm.ts';

export interface Compilation {
  symbols: ProjectSymbols;
  diagnostics: Diagnostic[];
}

/** Reads and checks all files of a project together. */
export function compile(files: SourceFile[]): Compilation {
  const units: FileUnit[] = files.map((file) => {
    const bag = new DiagnosticBag(file);
    const isEnum = file.kind === 'enum';
    return {
      id: file.id,
      name: file.name,
      ast: isEnum ? { classes: [], macros: [] } : parseFile(file.text, bag),
      enum: isEnum ? parseEnum(file, bag) : undefined,
      bag,
      locals: [],
      uses: new Set(),
    };
  });
  const symbols = checkProject(units);
  const diagnostics = units.flatMap((unit) => unit.bag.items.sort((a, b) => a.start - b.start));
  return { symbols, diagnostics };
}

/** The file and everything it uses, directly or through other files. */
function withDependencies({ units }: ProjectSymbols, file: string): FileUnit[] {
  const found = new Map<string, FileUnit>();
  const visit = (id: string): void => {
    const unit = units.find((u) => u.id === id);
    if (!unit || found.has(id)) return;
    found.set(id, unit);
    unit.uses.forEach(visit);
  };
  visit(file);
  return [...found.values()];
}

export type StartResult =
  | { ok: true; execution: Execution }
  /** The code has errors, in this file or in one that it uses. */
  | { ok: false; diagnostics: Diagnostic[] }
  /** There is nothing in the file that can be started. */
  | { ok: false; reason: string };

export type StartPoint = { cls: string; method: string } | undefined;

/** Prepares a file to run: main(Args _args) of a class, or loose statements. */
export function start(compilation: Compilation, file: string, host: Host, entry?: StartPoint, options?: StartOptions): StartResult {
  const { symbols } = compilation;
  const used = withDependencies(symbols, file);
  const diagnostics = used.flatMap((unit) => unit.bag.items);
  if (diagnostics.length) return { ok: false, diagnostics };

  const unit = used[0];
  if (!unit) return { ok: false, reason: 'This file does not exist any more.' };
  if (unit.enum) return { ok: false, reason: 'An enum cannot run. Open a class to start it.' };
  let index = unit.ast.loose?.info!.index;
  if (index === undefined || entry) {
    const candidates = unit.ast.classes.map((c) => symbols.classes.get(c.name.toLowerCase())!);
    const wanted = entry?.method.toLowerCase() ?? 'main';
    const method = candidates
      .filter((c) => !entry || c.name.toLowerCase() === entry.cls.toLowerCase())
      .map((c) => c.methods.get(wanted))
      .find((m) => m !== undefined);
    if (!method) {
      const reason = candidates.length
        ? `The class ${candidates[0].name} has no main method. Add public static void main(Args _args) to start it.`
        : 'This file is empty. Write a statement such as info("Hello"); and run it again.';
      return { ok: false, reason };
    }
    const params = method.info!.params;
    if (!entry && (params.length !== 1 || params[0].k !== 'class' || params[0].name !== 'Args')) {
      return { ok: false, reason: 'The method main needs exactly this parameter: main(Args _args).' };
    }
    index = method.info!.index;
  }

  const program = link(symbols, new Set(used));
  const wrong = fillStartValues(program, symbols, new Set(used));
  if (wrong) return { ok: false, diagnostics: [wrong] };
  const entryPoint = symbols.methods[index];
  program.functions.push(starter(entryPoint.method, entryPoint.unit.id));
  return { ok: true, execution: new Execution(symbols, program, host, options) };
}

/** Puts the bytecode of the files together. Files with errors that nobody uses stay empty. */
function link(symbols: ProjectSymbols, used: Set<FileUnit>): Program {
  const functions = symbols.methods.map(({ method, unit, owner }) =>
    used.has(unit) ? generate(method, owner ? `${owner.name}::${method.name}` : method.info!.isLocal ? method.name : '', unit.id) : EMPTY,
  );
  const files = new Set([...used].map((u) => u.id));
  const classes = [...symbols.classes.values()].map((cls) => {
    const usable = files.has(cls.file);
    const fields = usable ? [...cls.fields.values()].filter((f) => !f.isStatic) : [];
    return {
      name: cls.name,
      fields: fields.map((f) => startValue(f)),
      arrays: fields.flatMap((f) => arrayStart(f.decl.variable, f.index) ?? []),
      methods: Object.fromEntries([...cls.methods].filter(([, m]) => m.info!.self).map(([name, m]) => [name, m.info!.index])),
    };
  });
  return {
    functions,
    classes,
    enums: Object.fromEntries(symbols.enums),
    statics: symbols.statics.map((f) => startValue(f)),
    staticArrays: symbols.statics.flatMap((f) => arrayStart(f.decl.variable, f.index) ?? []),
  };
}

function startValue({ decl, type }: FieldSymbol): Value {
  const { init } = decl.variable;
  return (init && constantValue(init)) ?? defaultValue(type);
}

/** Calculates the start values that are not plain literals, such as 24 * 60 or another const. */
function fillStartValues(program: Program, symbols: ProjectSymbols, used: Set<FileUnit>): Diagnostic | undefined {
  const open = new Set<FieldSymbol>();
  const done = new Set<FieldSymbol>();
  const calculate = (field: FieldSymbol): Diagnostic | undefined => {
    const { init } = field.decl.variable;
    if (!init || constantValue(init) !== undefined || done.has(field)) return undefined;
    const cls = symbols.classes.get(field.owner.toLowerCase())!;
    const refuse = (message: string): Diagnostic => {
      const bag = new DiagnosticBag(symbols.units.find((u) => u.id === cls.file)!.bag.file);
      bag.add('type', message, init.start, init.end);
      return bag.items[0];
    };
    if (open.has(field)) return refuse(`The const ${field.name} needs its own value to get a value.`);
    open.add(field);
    for (const index of staticsOf(init)) {
      const wrong = calculate(symbols.statics[index]);
      if (wrong) return wrong;
    }
    program.functions.push(calculation(init, cls.file));
    const execution = new Execution(symbols, program, { log: () => {} });
    execution.run(10_000);
    program.functions.pop();
    if (execution.failure) return refuse(execution.failure.message);
    (field.isStatic ? program.statics : program.classes[cls.index].fields)[field.index] = execution.result;
    done.add(field);
    return undefined;
  };
  for (const cls of symbols.classes.values()) {
    if (![...used].some((u) => u.id === cls.file)) continue;
    for (const field of cls.fields.values()) {
      const wrong = calculate(field);
      if (wrong) return wrong;
    }
  }
  return undefined;
}

const EMPTY: FunctionCode = {
  name: '', file: '', code: new Int32Array(), constants: [], initial: [], variables: [], params: 0, tries: [], positions: new Int32Array(),
};

export interface RunFailure {
  message: string;
  kind: 'error' | 'limit' | 'unsupported';
  file: string;
  line: number;
  col: number;
}

export class Execution {
  readonly state: VmState;
  private readonly symbols: ProjectSymbols;
  private readonly program: Program;
  private readonly host: Host;

  constructor(symbols: ProjectSymbols, program: Program, host: Host, options?: StartOptions) {
    this.symbols = symbols;
    this.program = program;
    this.host = host;
    this.state = startState(program, program.functions.length - 1, options);
  }

  run(instructions: number): VmState['status'] {
    return runSlice(this.program, this.state, this.host, instructions);
  }

  get result(): Value {
    return this.state.result;
  }

  /** The text form of the result, as strFmt gives it. */
  get resultText(): string {
    return formatValue(this.state.result, this.program);
  }

  get failure(): RunFailure | undefined {
    const { failure } = this.state;
    if (!failure) return undefined;
    const { bag } = this.symbols.units.find((u) => u.id === failure.file)!;
    return { message: failure.message, kind: failure.kind, file: failure.file, ...positionAt(bag.starts, failure.offset) };
  }
}
