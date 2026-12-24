// The way into the engine: compile a project, start a program, run it in slices.

import type { FunctionCode, Program } from './bytecode.ts';
import { checkProject, type FileUnit, type ProjectSymbols } from './checker.ts';
import { generate } from './codegen.ts';
import { parseFile } from './parser.ts';
import type { Host, Value } from './runtime.ts';
import { DiagnosticBag, positionAt, type Diagnostic, type SourceFile } from './source.ts';
import { runSlice, startState, type VmState } from './vm.ts';

export interface Compilation {
  symbols: ProjectSymbols;
  diagnostics: Diagnostic[];
}

/** Reads and checks all files of a project together. */
export function compile(files: SourceFile[]): Compilation {
  const units: FileUnit[] = files.map((file) => {
    const bag = new DiagnosticBag(file);
    return { id: file.id, name: file.name, ast: parseFile(file.text, bag), bag, locals: [], uses: new Set() };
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
export function start(compilation: Compilation, file: string, host: Host, entry?: StartPoint): StartResult {
  const { symbols } = compilation;
  const used = withDependencies(symbols, file);
  const diagnostics = used.flatMap((unit) => unit.bag.items);
  if (diagnostics.length) return { ok: false, diagnostics };

  const unit = used[0];
  if (!unit) return { ok: false, reason: 'This file does not exist any more.' };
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

  const usable = new Set(used);
  const functions = symbols.methods.map(({ method, unit: owner, owner: cls }) =>
    usable.has(owner) ? generate(method, cls ? `${cls.name}::${method.name}` : '', owner.id) : EMPTY,
  );
  return { ok: true, execution: new Execution(symbols, { functions }, index, host) };
}

const EMPTY: FunctionCode = {
  name: '', file: '', code: new Int32Array(), constants: [], initial: [], variables: [], params: 0, positions: new Int32Array(),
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

  constructor(symbols: ProjectSymbols, program: Program, entry: number, host: Host) {
    this.symbols = symbols;
    this.program = program;
    this.host = host;
    this.state = startState(program, entry);
  }

  run(instructions: number): VmState['status'] {
    return runSlice(this.program, this.state, this.host, instructions);
  }

  get result(): Value {
    return this.state.result;
  }

  get failure(): RunFailure | undefined {
    const { failure } = this.state;
    if (!failure) return undefined;
    const { bag } = this.symbols.units.find((u) => u.id === failure.file)!;
    return { message: failure.message, kind: failure.kind, file: failure.file, ...positionAt(bag.starts, failure.offset) };
  }
}
