// The way into the engine: compile a project, start a program, run it in slices.

import { parseLabels } from './labels.ts';
import type { ClassDecl, MethodDecl } from './ast.ts';
import { sourceOffset, type ClassInfo, type FunctionCode, type Program } from './bytecode.ts';
import { checkProject, type FieldSymbol, type FileUnit, type ProjectSymbols } from './checker.ts';
import { ancestors, derivesFrom, dispatchTable, findAttribute, findField, findMethod, isTestClass, nameArgument, objectFields, testMethods, type ClassSymbol } from './classes.ts';
import { arrayStart, calculation, constantValue, defaultValue, formStarter, generate, maker, pastedStarter, starter, staticsOf, testStarter } from './codegen.ts';
import { showTable, type TableView } from './data/show.ts';
import { Inspector, placeBreaks, stopLines, type Breakpoint, type Debugging, type Go, type OpenCall, type Shown, type Stop } from './debug.ts';
import { loadData, storeTable, type Data, type StoredData } from './data/store.ts';
import { parseEnum } from './enums.ts';
import { tableId } from './ids.ts';
import type { Answer, Question } from './library/dialogs.ts';
import { parseFile } from './parser.ts';
import { namePasted, noteFor, nothingFor, pastedIn, startOf, type Note } from './pasted.ts';
import { businessTables, isBusiness } from './practice/business.ts';
import { withBusinessRows } from './practice/business-rows.ts';
import { CACHED, PRACTICE_TABLES } from './practice/tables.ts';
import { formatValue, type Host, type Value } from './runtime.ts';
import type { Suggestion } from './complete.ts';
import { suggestSql } from './sql/complete.ts';
import { openSession, sessions } from './sql/run.ts';
import { checkSql, type SqlHost } from './sql/session.ts';
import { formCode, parseForm } from './forms.ts';
import { DiagnosticBag, positionAt, type Diagnostic, type Fix, type SourceFile } from './source.ts';
import { EXTENSION_FILE, writeExtensions } from './system/extensions.ts';
import { isSystemFile, systemFiles } from './system/files.ts';
import { eventsOf, HANDLER_FILE, writeHandlers } from './system/handlers.ts';
import { fieldId, parseTable, relationOf, SYSTEM_FIELDS, TABLEID, type TableCode, type TableInfo } from './tables.ts';
import { isExtended, typeKey, type Type } from './types.ts';
import { periodCode } from './periods.ts';
import { viewCode } from './views.ts';
import { answer, goOn, runSlice, startState, type Frame, type StartOptions, type VmState } from './vm.ts';

export type { Breakpoint, Go, Note, OpenCall, Shown, StartOptions, Stop, StoredData, TableView };

export interface Compilation {
  symbols: ProjectSymbols;
  diagnostics: Diagnostic[];
}

/** Is this a file of the project, and not one of the playground? */
const isOwnFile = (id: string): boolean => !isSystemFile(id) && !isBusiness(id) && !PRACTICE_TABLES.some((p) => p.id === id);

/** Reads and checks all files of a project together. */
export function compile(all: SourceFile[]): Compilation {
  // Scripts are for checkScript and startScript. The classes and tables of a project do not know them.
  const files = all.filter((f) => f.kind !== 'sql' && f.kind !== 'text');
  const read = (file: SourceFile): FileUnit => {
    const bag = new DiagnosticBag(file);
    const isCode = file.kind === undefined || file.kind === 'class';
    const isEnum = file.kind === 'enum';
    const isLabel = file.kind === 'label';
    const table = file.kind === 'table' ? parseTable(file, bag) : undefined;
    const practice = PRACTICE_TABLES.includes(file) || isBusiness(file.id);
    return {
      id: file.id,
      name: file.name,
      ast: isEnum || isLabel ? { classes: [], usings: [], macros: [] } : parseFile(file.text, bag, isSystemFile(file.id), file.kind === 'form', isCode && !isSystemFile(file.id)),
      enum: isEnum ? parseEnum(file, bag) : undefined,
      labels: isLabel ? parseLabels(file, bag) : undefined,
      form: file.kind === 'form' ? parseForm(file, bag) : undefined,
      table: table && (practice ? { ...table, practice, cached: CACHED.has(file.name) } : table),
      bag,
      locals: [],
      uses: new Set(),
    };
  };
  const units: FileUnit[] = [...files, ...PRACTICE_TABLES, ...businessTables(all)].map(read);
  namePasted(units);
  const handlers = writeHandlers(units);
  const extensions = writeExtensions(units);
  units.push(...systemFiles([...files.flatMap((f) => (f.kind === 'enum' || f.kind === 'label' ? [] : f.kind === 'form' ? [f.text, 'FormRun'] : [f.text])), handlers?.file.text ?? '', extensions?.file.text ?? '']).map(read));
  if (extensions) units.push(read(extensions.file));
  if (handlers) units.push(read(handlers.file));
  const symbols = checkProject(units);
  handlers?.report(units.at(-1)!.bag);
  extensions?.report(units.find((u) => u.id === EXTENSION_FILE)!.bag);
  // Whoever uses a class or table with handlers also runs the handlers.
  if (handlers) for (const cls of symbols.classes.values()) {
    if (cls.file === HANDLER_FILE || !symbols.classes.has(eventsOf(cls.name).toLowerCase())) continue;
    const unit = units.find((u) => u.id === cls.file)!;
    unit.uses.add(HANDLER_FILE);
    if (cls.isInherited && cls.table) unit.bag.unsupported(`handlers for the events of ${cls.name}, because it belongs to an inheritance of tables`, cls.table.settingsAt, unit.bag.file.text.length);
  }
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

/** The rows of a table for the Data panel, or nothing while the table has mistakes. */
export function viewTable({ symbols }: Compilation, name: string, stored: StoredData, limit: number): TableView | undefined {
  const cls = symbols.classes.get(name.toLowerCase());
  const unit = cls?.table && symbols.units.find((u) => u.id === cls.file);
  if (!cls && stored.sql?.tables[name.toLowerCase()]) return viewSqlTable(symbols, name, stored, limit);
  return unit && !unit.bag.items.length ? showTable(link(symbols, new Set()), name, withRows(symbols, stored), limit) : undefined;
}

/** SELECT * also works out the computed columns. */
function viewSqlTable(symbols: ProjectSymbols, name: string, stored: StoredData, limit: number): TableView | undefined {
  const program = link(symbols, new Set());
  let view: TableView | undefined;
  const show: SqlHost['show'] = (item) => {
    if (item.k === 'grid') view = { label: '', columns: item.grid.columns.map((c) => ({ ...c, label: c.type })), rows: item.grid.rows.slice(0, limit), total: item.grid.total };
  };
  for (const _ of openSession(program, loadData(program, stored), { ...SILENT, show }).script(`SELECT * FROM [${name.replaceAll(']', ']]')}]`));
  return view;
}

// ---- SQL scripts

/** The mistakes that a script shows before it runs. */
export function checkScript({ symbols }: Compilation, file: SourceFile, stored: StoredData): Diagnostic[] {
  const program = link(symbols, new Set());
  const session = openSession(program, loadData(program, stored), SILENT);
  const bag = new DiagnosticBag(file);
  for (const e of checkSql(file.text, session.catalog, SILENT)) {
    const start = Math.min(e.at ?? 0, file.text.length);
    const word = /^(?:[\p{L}\p{N}_@#$]+|"[^"]*"|\[[^\]]*\]|'[^']*'|\S)/u.exec(file.text.slice(start))?.[0].length ?? 0;
    bag.add(e.isOurs ? 'unsupported' : e.severity === 15 ? 'syntax' : 'name', e.message, start, start + word);
  }
  return bag.items;
}

export function suggestInScript({ symbols }: Compilation, text: string, offset: number, stored: StoredData): Suggestion[] {
  const program = link(symbols, new Set());
  return suggestSql(openSession(program, loadData(program, stored), SILENT).catalog, text, offset);
}

export interface ScriptRun {
  /** Each step is a small part of the work. */
  steps: Generator<void, void>;
  readonly changes: StoredData | undefined;
}

export function startScript({ symbols }: Compilation, text: string, stored: StoredData, host: SqlHost): ScriptRun {
  const program = link(symbols, new Set());
  const data = loadData(program, withRows(symbols, stored));
  const session = openSession(program, data, host);
  return {
    steps: session.script(text),
    get changes() {
      return changesOf(program, data);
    },
  };
}

const SILENT: SqlHost = { show: () => undefined, now: () => 0, random: () => 0, company: 'dat', user: 'Admin' };

function changesOf(program: Program, data: Data): StoredData | undefined {
  // The rows of an inheritance are together, but each table is stored for itself.
  const keys = program.classes.flatMap(({ table }) => (table && data.changed[table.name.toLowerCase()] ? [table.name.toLowerCase()] : []));
  const catalog = sessions.get(data)?.catalog;
  const sql = catalog?.isChanged ? catalog.store : undefined;
  const files = Object.values(data.disk).filter((f) => f.isChanged);
  if (!data.isUsed && !sql && !files.length) return undefined;
  return { nextRecId: data.nextRecId, tables: Object.fromEntries(keys.map((key) => [key, storeTable(program, data, key)])), ...(sql ? { sql } : {}), ...(files.length ? { files: Object.fromEntries(files.map((f) => [f.name, f.isGone ? null : f.text])) } : {}) };
}

export type StartResult =
  /** The note is about code that stands without a class. */
  | { ok: true; execution: Execution; note?: Note }
  /** The code has errors, in this file or in one that it uses. */
  | { ok: false; diagnostics: Diagnostic[] }
  /** There is nothing in the file that can be started. */
  | { ok: false; reason: string; fixes?: Fix[] };

export type StartPoint = { cls: string; method: string } | undefined;

/** The file and all others that it needs, as somebody wrote them. */
export const neededFiles = ({ symbols }: Compilation, file: string): string[] => withDependencies(symbols, file).filter((u) => isOwnFile(u.id)).map((u) => u.id);

/** The rows of a project together with its text files, which a program can read and write. */
/** The rows of a project know nothing of the business tables until a program changes one of them. */
const withRows = ({ units }: ProjectSymbols, data: StoredData): StoredData => withBusinessRows(data, units.filter((u) => isBusiness(u.id)).map((u) => u.name));

export const withFiles = (data: StoredData, files: SourceFile[]): StoredData => ({ ...data, files: Object.fromEntries(files.filter((f) => f.kind === 'text').map((f) => [f.name, f.text])) });

/** Prepares a file to run: main(Args _args) of a class, or loose statements. */
export function start(compilation: Compilation, file: string, host: Host, entry?: StartPoint, options?: StartOptions): StartResult {
  const started = prepare(compilation, file, host, entry, options);
  if (started.ok) started.execution.files = neededFiles(compilation, file);
  return started;
}

function prepare(compilation: Compilation, file: string, host: Host, entry?: StartPoint, options?: StartOptions): StartResult {
  const { symbols } = compilation;
  if (options?.data) options = { ...options, data: withRows(symbols, options.data) };
  const used = withDependencies(symbols, file);
  const diagnostics = used.flatMap((unit) => unit.bag.items);
  if (diagnostics.length) return { ok: false, diagnostics };

  const unit = used[0];
  if (!unit) return { ok: false, reason: 'Only a file with code can run. Open a class to start it.' };
  if (unit.enum) return { ok: false, reason: 'An enum cannot run. Open a class to start it.' };
  if (unit.labels) return { ok: false, reason: 'A label file cannot run. Open a class to start it.' };
  if (unit.table && !entry) return { ok: false, reason: 'A table cannot run. Open a class to start it.' };
  if (unit.form && !entry) return startForm(symbols, used, unit, host, options);
  const pasted = pastedIn(unit.ast);
  const candidates = unit.ast.classes.filter((c) => c !== pasted || entry).map((c) => symbols.classes.get(c.name.toLowerCase())!);
  const tested = candidates.find((c) => isTestClass(c) && !c.methods.has('main'));
  let index = unit.ast.loose?.info!.index;
  if (tested && index === undefined && !entry) return startTests(symbols, used, tested, host, options);
  if (index === undefined || entry) {
    const wanted = entry?.method.toLowerCase() ?? 'main';
    const method = candidates
      .filter((c) => !entry || c.name.toLowerCase() === entry.cls.toLowerCase())
      .map((c) => c.methods.get(wanted))
      .find((m) => m !== undefined);
    if (!method && pasted && !entry) return startPasted(symbols, used, unit, pasted, host, options);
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

  const program = link(symbols, new Set(used), Boolean(options?.debug));
  const wrong = fillStartValues(program, symbols, new Set(used));
  if (wrong) return { ok: false, diagnostics: [wrong] };
  const entryPoint = symbols.methods[index];
  program.functions.push(starter(entryPoint.method, entryPoint.unit.id, symbols.staticInits.filter((m) => used.includes(symbols.methods[m.info!.index].unit))));
  return { ok: true, execution: new Execution(symbols, program, host, options), note: entry ? undefined : noteFor(unit, symbols, []) };
}

/** Run on methods without a class starts those that need no values. */
function startPasted(symbols: ProjectSymbols, used: FileUnit[], unit: FileUnit, decl: ClassDecl, host: Host, options?: StartOptions): StartResult {
  const { started } = startOf(decl);
  if (!started.length) return { ok: false, ...nothingFor(unit, symbols, decl) };
  const program = link(symbols, new Set(used), Boolean(options?.debug));
  const wrong = fillStartValues(program, symbols, new Set(used));
  if (wrong) return { ok: false, diagnostics: [wrong] };
  const inits = symbols.staticInits.filter((m) => used.includes(symbols.methods[m.info!.index].unit));
  program.functions.push(pastedStarter(symbols.classes.get(decl.name.toLowerCase())!, started, inits));
  return { ok: true, execution: new Execution(symbols, program, host, options), note: noteFor(unit, symbols, started) };
}

/** Run on a form opens it. */
function startForm(symbols: ProjectSymbols, used: FileUnit[], unit: FileUnit, host: Host, options?: StartOptions): StartResult {
  const program = link(symbols, new Set(used), Boolean(options?.debug));
  const wrong = fillStartValues(program, symbols, new Set(used));
  if (wrong) return { ok: false, diagnostics: [wrong] };
  const start = symbols.classes.get('formrun')!.methods.get('playgroundstart')!;
  program.functions.push(formStarter(start, unit.name, unit.id, symbols.staticInits.filter((m) => used.includes(symbols.methods[m.info!.index].unit))));
  return { ok: true, execution: new Execution(symbols, program, host, options) };
}

/** Run on a class that extends SysTestCase runs its test methods, one after the other. */
function startTests(symbols: ProjectSymbols, used: FileUnit[], cls: ClassSymbol, host: Host, options?: StartOptions): StartResult {
  const tests = testMethods(cls);
  if (!tests.length) return { ok: false, reason: `The class ${cls.name} has no test methods. Add a public method whose name starts with test.` };
  if (findMethod(cls, 'new')?.method.params.some((p) => !p.init)) return { ok: false, reason: `The constructor of ${cls.name} needs values, so the tests cannot start.` };
  const program = link(symbols, new Set(used), Boolean(options?.debug));
  const wrong = fillStartValues(program, symbols, new Set(used));
  if (wrong) return { ok: false, diagnostics: [wrong] };
  const inits = symbols.staticInits.filter((m) => used.includes(symbols.methods[m.info!.index].unit));
  const first = program.functions.length;
  for (const test of tests) program.functions.push(testStarter(cls, test, cls.file, inits));
  return { ok: true, execution: new Execution(symbols, program, host, options, { first, names: tests.map((t) => t.name) }) };
}

/** The start values of a class are no lines that somebody steps through. */
const isStepped = (method: MethodDecl, file: string): boolean => isOwnFile(file) && method.name !== 'start values';

/** The lines of a file at which a program can pause, or nothing while the file has mistakes. */
export function linesToStop({ symbols }: Compilation, file: string): number[] | undefined {
  const unit = symbols.units.find((u) => u.id === file);
  if (!unit || unit.enum || unit.bag.items.length) return undefined;
  const functions = symbols.methods.flatMap((m) => (m.unit === unit && isStepped(m.method, file) ? [generate(m.method, m.method.name, file, true)] : []));
  return stopLines(functions, file, (offset) => positionAt(unit.bag.starts, offset).line);
}

/** Puts the bytecode of the files together. Files with errors that nobody uses stay empty. */
function link(symbols: ProjectSymbols, used: Set<FileUnit>, canPause = false): Program {
  const functions = symbols.methods.map(({ method, unit, owner }) =>
    used.has(unit) ? generate(method, owner ? `${owner.name}::${method.name}` : method.info!.isLocal ? method.name : '', unit.id, canPause && isStepped(method, unit.id)) : EMPTY,
  );
  const files = new Set([...used].map((u) => u.id));
  const tables = [...symbols.classes.values()].filter((c) => c.table && c.name !== 'Common');
  const classes = [...symbols.classes.values()].map((cls) => {
    const usable = files.has(cls.file);
    const fields = usable || cls.table ? objectFields(cls) : [];
    return {
      name: cls.name,
      // Each record knows its table.
      fields: fields.map((f, i) => (cls.table && i === TABLEID ? tableId(cls.name, cls.index) : startValue(f))),
      variables: fields.map(({ name, type }) => ({ name, type })),
      shared: usable ? [...cls.fields.values()].filter((f) => f.isStatic && !f.isConst && !cls.methods.get(f.name.toLowerCase())?.isDelegate).map(({ name, type, index }) => ({ name, type, index })) : [],
      arrays: fields.flatMap((f) => arrayStart(f.decl.variable, f.index) ?? []),
      methods: usable ? dispatchTable(cls) : {},
      statics: Object.fromEntries([...cls.methods].flatMap(([name, m]) => (m.info!.self || m.modifiers.some((w) => w === 'private' || w === 'protected') ? [] : [[name, m.info!.index]]))),
      kinds: ancestors(cls).map((c) => c.name.toLowerCase()),
      system: cls.system,
      table: cls.table && tableCode(cls, cls.table, tables),
      form: usable ? formCode(symbols, cls) : undefined,
      about: aboutClass(cls),
      events: files.has(HANDLER_FILE) && cls.table ? eventFunctions(symbols, cls) : undefined,
    };
  });
  for (const cls of symbols.classes.values()) {
    if (!files.has(cls.file)) continue;
    const { about } = classes[cls.index];
    const isOpen = !about.isAbstract && !cls.decl.isInterface && !cls.table && !cls.target && !cls.systemTarget;
    if (isOpen && !findMethod(cls, 'new')?.method.params.some((p) => !p.init)) about.make = functions.push(maker(cls)) - 1;
  }
  return {
    functions,
    classes,
    enums: Object.fromEntries(symbols.enums),
    statics: symbols.statics.map((f) => startValue(f)),
    staticArrays: symbols.statics.flatMap((f) => arrayStart(f.decl.variable, f.index) ?? []),
    broken: [...symbols.classes.values()].filter((c) => c.table && symbols.units.find((u) => u.id === c.file)!.bag.items.length).map((c) => c.name.toLowerCase()),
  };
}

/** The functions that raise the events of a table, by the name of the method in lower case. */
function eventFunctions(symbols: ProjectSymbols, table: ClassSymbol): Record<string, number> | undefined {
  const raises = symbols.classes.get(eventsOf(table.name).toLowerCase());
  return raises && Object.fromEntries([...raises.methods].map(([name, m]) => [name, m.info!.index]));
}

const JSON_TYPES: Partial<Record<Type['k'], string>> = { str: 'String', int: 'Integer', int64: 'Int64', real: 'Real', utcdatetime: 'UtcDateTime' };

/** What a program can ask about a class while it runs. */
function aboutClass(cls: ClassSymbol): ClassInfo {
  const text = (method: MethodDecl, name: string): string => {
    const value = findAttribute(method.attributes, name)?.args[0];
    const inner = value?.k === 'call' ? value.args[0] : value;
    return inner?.k === 'str' ? inner.value : inner?.k === 'int' ? String(inner.value) : '';
  };
  const parameters: ClassInfo['parameters'] = {};
  const members: (ClassInfo['members'][number] & { order: number })[] = [];
  const json: ClassInfo['json'] = [];
  for (let c: ClassSymbol | undefined = cls; c; c = c.base) {
    for (const [key, method] of c.methods) {
      if (key in parameters || !method.info!.self) continue;
      parameters[key] = method.info!.params.map((type, i) => ({ name: method.params[i].name, cls: type.k === 'class' ? type.name : undefined }));
      if (!findAttribute(method.attributes, 'DataMember') || !method.params.length) continue;
      const { type } = method.params[0];
      members.push({
        method: method.name, type: type.name, label: text(method, 'SysOperationLabel') || text(method, 'DataMember') || method.name, help: text(method, 'SysOperationHelpText'),
        order: Number(text(method, 'SysOperationDisplayOrder') || 0),
      });
      const elements = findAttribute(method.attributes, 'DataCollection')?.args;
      const value = method.info!.params[0];
      const member = { method: method.name, name: text(method, 'DataMember') || undefined };
      if (value.k !== 'class') json.push({ ...member, type: JSON_TYPES[value.k] ?? value.k });
      else if (value.name !== 'List') json.push({ ...member, type: 'Class', cls: value.name });
      else json.push({ ...member, type: 'List', of: elements?.[0]?.k === 'staticMember' ? elements[0].name : undefined, cls: nameArgument(elements?.[1])?.name });
    }
  }
  return {
    isAbstract: cls.decl.modifiers.includes('abstract'), base: cls.base?.index, parameters, json, isContract: findAttribute(cls.decl.attributes, 'DataContract') !== undefined,
    members: members.map((m, i) => ({ m, i })).sort((a, b) => a.m.order - b.m.order || a.i - b.i).map(({ m: { order: _, ...rest } }) => rest),
  };
}

function tableCode(cls: ClassSymbol, table: TableInfo, tables: ClassSymbol[]): TableCode {
  const { type, company, created, modified, label } = table;
  const own = objectFields(cls).slice(SYSTEM_FIELDS.length);
  const above = [cls];
  while (above[0].base?.base) above.unshift(above[0].base);
  const [root] = above;
  const designs = above.flatMap((c) => c.table!.fields);
  const kindsOf = (c: ClassSymbol): number[] | undefined => (cls.isInherited ? tables.filter((t) => derivesFrom(t, c)).map((t) => tableId(t.name, t.index)) : undefined);
  const placed = (c: ClassSymbol): TableCode['indexes'] => c.table!.indexes.map((x) => ({ name: x.name, fields: x.fields.map((name) => findField(c, name)!.index), unique: x.unique }));
  const relation = relationOf(root.table!);
  return {
    id: tableId(cls.name, cls.index), name: cls.name, label: label || cls.name, type, company, created, modified,
    fields: own.map((f, i) => {
      const design = designs[i];
      return { name: f.name, label: design.label || f.name, type: typeKey(f.type), mandatory: design.mandatory, id: fieldId(f.index), isExtended: isExtended(design.type) };
    }),
    indexes: above.flatMap(placed),
    root: root.name.toLowerCase(),
    kinds: kindsOf(cls),
    unique: (cls.isInherited ? tables.filter((t) => derivesFrom(t, root)) : [cls]).flatMap((t) => placed(t).flatMap(({ name, fields, unique }) => (unique ? [{ name, fields, kinds: kindsOf(t) }] : []))),
    relation: relation?.type.toLowerCase() === 'int64' ? findField(root, relation.name)!.index : undefined,
    isAbstract: table.abstract === true,
    view: viewCode(cls),
    periods: periodCode(cls),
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
    const cls = field.owner;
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
    if (field.isStatic) program.statics[field.index] = execution.result;
    // The objects of classes that extend this one have the variable at the same place.
    for (const c of field.isStatic ? [] : symbols.classes.values()) {
      if (objectFields(c).includes(field)) program.classes[c.index].fields[field.index] = execution.result;
    }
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
  name: '', file: '', code: new Int32Array(), constants: [], initial: [], variables: [], params: 0, required: 0, types: [], returns: 'void', tries: [], searches: [], positions: new Int32Array(),
};

export interface RunFailure {
  message: string;
  kind: 'error' | 'limit' | 'unsupported';
  file: string;
  line: number;
  col: number;
}

export class Execution {
  state: VmState;
  /** The files that the program consists of, without the practice tables. */
  files: string[] = [];
  private readonly symbols: ProjectSymbols;
  private readonly program: Program;
  private readonly host: Host;
  private readonly options?: StartOptions;
  private readonly debug?: Debugging;
  private inspector?: Inspector;
  private readonly tests?: { first: number; names: string[]; at: number; passed: number; steps: number };
  /** Messages of all tests so far, and those of the tests that are done. */
  private shown = 0;
  private before = 0;
  /** The errors that the test method has shown. */
  private errors: string[] = [];

  constructor(symbols: ProjectSymbols, program: Program, host: Host, options?: StartOptions, tests?: { first: number; names: string[] }) {
    this.symbols = symbols;
    this.program = program;
    this.options = options;
    host = { ...host, placeOf: (file, offset) => ({ file, ...this.place(file, offset) }) };
    this.host = host;
    if (tests) {
      this.tests = { ...tests, at: 0, passed: 0, steps: 0 };
      this.host = {
        ...host,
        log: (...message) => {
          this.shown++;
          if (message[0] === 'error') this.errors.push(message[1]);
          host.log(...message);
        },
        cutLog: (count) => host.cutLog?.((this.shown = this.before + count)),
      };
    }
    this.state = startState(program, tests?.first ?? program.functions.length - 1, options);
    if (options?.debug) {
      this.debug = { go: options.debug.step ? 'into' : 'run', depth: 0, breaks: {} };
      this.state.debug = this.debug;
      this.setBreaks(options.debug.breaks);
    }
  }

  // ---- the debugger

  private place(file: string, offset: number): { line: number; col: number } {
    return positionAt(this.symbols.units.find((u) => u.id === file)!.bag.starts, offset);
  }

  setBreaks(points: Breakpoint[]): void {
    if (this.debug) this.debug.breaks = placeBreaks(this.program.functions, points.filter((p) => this.symbols.units.some((u) => u.id === p.file)), (file, offset) => this.place(file, offset).line);
  }

  /** Lets a paused program go on. */
  goOn(go: Go): void {
    this.inspector = undefined;
    goOn(this.state, go);
  }

  /** Where a paused program stands and what its variables hold. After an error, this is what was left. */
  get stop(): Stop | undefined {
    const { state, program, debug } = this;
    if (state.status !== 'paused' && state.status !== 'failed') return undefined;
    this.inspector = new Inspector(program, state);
    const reason = state.status === 'failed' ? 'end' : debug!.go === 'run' ? 'breakpoint' : 'step';
    return this.inspector.stop(reason, (frame: Frame) => {
      const fn = program.functions[frame.fn];
      if (!isOwnFile(fn.file) || this.isStarter(frame.fn)) return undefined;
      const offset = sourceOffset(fn, frame.ip - 1);
      return { file: fn.file, offset, ...this.place(fn.file, offset) };
    });
  }

  /** The functions that start a program or a test are not in the code of the project. */
  private isStarter(fn: number): boolean {
    return fn >= this.symbols.methods.length;
  }

  inside(ref: number): Shown[] {
    return this.inspector?.inside(ref) ?? [];
  }

  /** Runs up to so many instructions, or up to a time of performance.now(). */
  run(instructions: number, until?: number): VmState['status'] {
    const status = runSlice(this.program, this.state, this.host, instructions, until);
    return this.tests && (status === 'done' || status === 'failed') ? this.nextTest(this.tests) : status;
  }

  /** Says how a test ended and starts the next one in a fresh state. */
  private nextTest(tests: NonNullable<Execution['tests']>): VmState['status'] {
    const name = tests.names[tests.at];
    const { failure } = this;
    const said = this.errors.at(-1);
    const { expects } = this.state;
    const isExpected = expects && failure?.kind === 'error' && [said, failure.message, undefined].includes(expects.message || undefined);
    if (expects && !failure) this.host.log('error', `${name} failed: it expected an exception, but there was none`);
    else if (failure && !isExpected) this.host.log('error', `${name} failed: ${failure.message}${expects?.message && failure.kind === 'error' ? `, but it expected "${expects.message}"` : ''}`, failure);
    else {
      tests.passed++;
      this.host.log('info', `${name} passed`);
    }
    this.errors = [];
    tests.at++;
    const { steps } = this.state;
    tests.steps += steps;
    const count = tests.names.length;
    if (tests.at < count) {
      this.before = this.shown;
      this.state = startState(this.program, tests.first + tests.at, this.options);
      this.state.debug = this.debug;
      return 'running';
    }
    const all = `${tests.passed} of ${count} ${count === 1 ? 'test' : 'tests'} passed`;
    this.host.log(tests.passed === count ? 'info' : 'error', all);
    this.state.failure = undefined;
    this.state.steps = tests.steps;
    return (this.state.status = 'done');
  }

  /** For a program that nobody runs any further. A change of many rows that is not ready yet takes back what it did. */
  end(): void {
    this.state.work?.return(null);
    this.state.work = this.state.count = undefined;
  }

  /** What the program wants to know while its status is "waiting". */
  get question(): Question | undefined {
    return this.state.question?.question;
  }

  answer(given: Answer): void {
    answer(this.state, given);
  }

  /** So many milliseconds the program still sleeps. */
  get rest(): number {
    return this.state.sleeps === undefined ? 0 : Math.max(0, this.state.sleeps - performance.now());
  }

  /**
   * The tables that the program changed so far, for the database of the project. What an open transaction did is not in them.
   * Test methods work on a copy of the data, so nothing of them stays.
   */
  get changes(): StoredData | undefined {
    const { data } = this.state;
    return this.tests ? undefined : changesOf(this.program, data);
  }

  /** Did the program end without an error, or did all of its tests pass? */
  get isClean(): boolean {
    return this.tests ? this.tests.passed === this.tests.names.length : this.state.status === 'done';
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
