// Runs the snippets of conformance.txt: what the real X++ compiler did with 817 pieces of code.
// The file is from https://github.com/milnet92/MXTXppInterpreter, see LICENSE-MXTXppInterpreter.

import { readFileSync } from 'node:fs';
import { compile, start } from '../../src/engine/engine.ts';
import { rowsFor, tablesFor } from './tables.ts';

export interface Case {
  name: string;
  /** Marked [D365]: the snippet needs types of a real environment. */
  d365: boolean;
  source: string;
  /** The value the real compiler gave, or nothing when it refused the snippet or crashed. */
  expected?: string;
  note?: string;
}

export interface Outcome {
  /** "open" means: the playground says that it does not support the snippet yet. */
  status: 'pass' | 'open' | 'skip' | 'wrong';
  detail: string;
}

export function loadCases(): Case[] {
  const text = readFileSync(new URL('./conformance.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const cases: Case[] = [];
  let current: (Case & { lines: string[]; after: string[] }) | undefined;
  const finish = (): void => {
    if (!current) return;
    const { lines, after, ...rest } = current;
    cases.push({ ...rest, source: lines.join('\n') });
  };
  for (const line of text.split('\n')) {
    const head = /^### (\S+)( \[D365\])?/.exec(line);
    if (head) {
      finish();
      current = { name: head[1], d365: Boolean(head[2]), source: '', lines: [], after: [] };
    } else if (!current) {
      continue;
    } else if (line.startsWith('=>')) {
      current.expected = line.slice(3);
    } else if (line.startsWith('!!')) {
      current.note = line.slice(3);
    } else if (current.expected === undefined && current.note === undefined) {
      current.lines.push(line);
    }
  }
  finish();
  return cases;
}

const LIMIT = 5_000_000;

const LABELS = 'The texts behind @SYS1 are in label files of Microsoft, which do not belong into this project. The engine says so.';

const MAPS = 'CustVendTable is a table map of Microsoft. Table maps are not part of the playground, and the engine says so.';
const INHERITED = 'DirPerson and its relatives are tables that extend another table. The playground has no table inheritance, and the engine says so.';
const VALID_TIME = 'The table keeps records with a validity period (validTimeState). The playground has none of these, and the engine says so.';
const ENTITY = 'CustCustomerGroupEntity is a data entity. The playground has no data entities, and the engine says so.';

/** Cases that cannot pass here, and why. */
export const SKIPPED: Record<string, string> = {
  pB03_usingDirective: 'Path is the .NET class System.IO.Path. The test only looks like X++ because its using line is not part of the snippet.',
  pF87_changeCompany: 'The first value is USMF only because the test session was opened with capital letters. All later ones are usmf.',
  pG34_classConst: 'IfxAuditHelper is a class of Microsoft whose code does not belong into this project.',
  pG35_globalPrefix: 'The case only shows that Global::strMax is not empty. Which text it gives is not known.',
  pG37_labels: LABELS,
  pH53_labelSingleQuote: LABELS,
  pH55_labelVerbatim: LABELS,
  pH56_labelNewFormat: LABELS,
  pH57_labelUnknown: LABELS,
  pH58_labelConcat: LABELS,
  pH59_labelInSelect: LABELS,
  pH60_labelInSwitch: LABELS,
  pI19_applCompany: 'The case only shows that appl.company() is an object. Which one is not known.',
  pG23_mapMethod: MAPS,
  pG24_mapAssignment: MAPS,
  pI76_mapToMethod: MAPS,
  pI78_mapBackToTable: MAPS,
  pI79_mapInLocalFunction: MAPS,
  pI80_mapWithArgument: MAPS,
  pH07_queryRange: 'The query Cust is a query file of Microsoft. The playground has no query files, and the engine says so.',
  pH08_sysDa: 'The SysDa classes are not part of the playground, and the engine says so.',
  pH71_selectGenerateOnly: 'The case shows the SQL text that goes to the database server. The playground has no SQL, and the engine says so.',
  pM32_polymorphicBuffer: INHERITED,
  pM33_validTimeStateEqualsRangeWhere: VALID_TIME,
  pM87_validTimeStateDateCounts: VALID_TIME,
  pM53_modInWhere: 'The real kernel ends with an internal error, so there is no value to compare. The engine says that it does not support this.',
  pN01_derivedTableNullAssign: INHERITED,
  pN03_derivedTableFieldsOfBase: INHERITED,
  pN04_derivedTableFieldWrite: INHERITED,
  pN05_derivedTablePassedAsBase: INHERITED,
  pN06_derivedTableAsCommon: INHERITED,
  pN07_derivedTableNullArgument: INHERITED,
  pN08_derivedTableMethods: INHERITED,
  pN15_selectFromView: 'DirPartyView is a view. The playground has no views, and the engine says so.',
  pN17_selectFromEntity: ENTITY,
  pN18_countFromEntity: ENTITY,
  pK31_retryThroughFinallyInCatch: 'The real compiler crashes, so there is no value to compare. The engine says that it does not support this.',
};

/**
 * The snippets were compiled inside of this class, so they use its members without a prefix.
 * It is the part of DEVXppProbe in tools/conformance-tool.js that needs neither .NET nor a table.
 */
const PROBE = `
  public static int counter;
  public static int staticValue;
  int instanceValue;
  public static int nx() { counter++; return counter; }
  public static DEVXppProbe make() { DEVXppProbe::nx(); return new DEVXppProbe(); }
  public str show(int _value) { return strFmt("arg=%1 counter=%2", _value, counter); }
  public static int fortyOne() { return 41; }
  public int num() { return 41; }
  public static str opt(int _number = 5, str _text = 'b')
  {
    return strFmt('%1 %2 %3 %4', prmIsDefault(_number), _number, prmIsDefault(_text), _text);
  }
  public int parmValue(int _value = instanceValue)
  {
    if (!prmIsDefault(_value)) { instanceValue = _value; }
    return instanceValue;
  }
}`;

/** Methods of DEVXppProbe that work with .NET objects. */
const DOT_NET_PROBE = /\.?\b(makeBuilder|builderOf)\(/;

/** Snippets that need .NET. Microsoft documents them as part of X++, but this project leaves them out. */
export function usesDotNet({ source }: Case): boolean {
  return (
    DOT_NET_PROBE.test(source) ||
    /\bSystem\.|\busing\b|CLRInterop|Microsoft\.|Azure\.|\bIO\.|<\s*\w+\s*>|Newtonsoft|Dictionary|\bConvert::|StringBuilder|HttpRange|Regex/.test(source)
  );
}

export function runCase(c: Case): Outcome {
  if (c.name in SKIPPED) return { status: 'skip', detail: SKIPPED[c.name] };
  if (DOT_NET_PROBE.test(c.source)) return { status: 'open', detail: 'needs a .NET object' };

  const text = `public class DEVXppProbe { public static str run() {\n${c.source}\n}\n${PROBE}`;
  const tables = tablesFor(c.source);
  const compilation = compile([{ id: 'case', name: c.name, text }, ...tables]);
  const errors = compilation.diagnostics;
  const open = errors.find((d) => d.code === 'unsupported' || d.code === 'unknown');
  if (open) return { status: 'open', detail: open.message };

  const refused = c.note?.startsWith('REJECTED') ?? false;
  if (errors.length) {
    const detail = `line ${errors[0].line - 1}: ${errors[0].message}`;
    return { status: refused ? 'pass' : 'wrong', detail };
  }
  if (refused) return { status: 'wrong', detail: 'compiles here, but the real compiler refuses it' };

  const started = start(compilation, 'case', { log: () => {} }, { cls: 'DEVXppProbe', method: 'run' }, { company: 'usmf', data: rowsFor(tables) });
  if (!started.ok) return { status: 'wrong', detail: 'did not start' };
  const { execution } = started;
  if (execution.run(LIMIT) === 'running') return { status: 'wrong', detail: 'does not end' };
  if (execution.failure) {
    const { kind, message } = execution.failure;
    return { status: kind === 'unsupported' ? 'open' : 'wrong', detail: message };
  }
  if (c.expected === undefined) return { status: 'open', detail: `no value to compare: ${c.note}` };
  const got = execution.resultText;
  return got === c.expected ? { status: 'pass', detail: got } : { status: 'wrong', detail: `expected ${c.expected} but got ${got}` };
}
