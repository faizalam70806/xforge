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

const SQL_TEXT = 'The case compares the SQL text that goes to the database server of a real environment. The playground has its own data store and no such text, and the engine says so.';

const LABELS = 'The texts behind @SYS1 are in label files of Microsoft, which do not belong in this project. The engine says so. tests/labels.test.ts runs the case with a label file of its own.';

const MAPS = 'CustVendTable is a table map of Microsoft. Table maps are not part of the playground, and the engine says so.';
const INHERITED = 'DirPerson and its relatives are tables that extend another table. The playground has no table inheritance, and the engine says so.';
const VALID_TIME = 'The table keeps records with a validity period (validTimeState). The playground has none of these, and the engine says so.';
const ENVIRONMENT = 'EnvironmentFactory tells about the installation of a real environment, which the playground does not have. The engine says so.';
const ENTITY = 'CustCustomerGroupEntity is a data entity. The playground has no data entities, and the engine says so.';

/** Cases that cannot pass here, and why. */
export const SKIPPED: Record<string, string> = {
  pF87_changeCompany: 'The first value is USMF only because the test session was opened with capital letters. All later ones are usmf.',
  pG34_classConst: 'IfxAuditHelper is a class of Microsoft whose code does not belong in this project.',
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
  pH71_selectGenerateOnly: SQL_TEXT,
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
  pM54_sqlDivInWhere: SQL_TEXT,
  pM55_sqlModInWhere: SQL_TEXT,
  pM56_sqlOuterJoinConditionOnJoined: SQL_TEXT,
  pM57_sqlWherePrecedence: SQL_TEXT,
  pM58_sqlJoinWithoutWhere: SQL_TEXT,
  pM59_sqlWhereReferencesLaterJoinedTable: SQL_TEXT,
  pM60_sqlGroupByAcrossJoin: SQL_TEXT,
  pM61_sqlAggregateWithJoin: SQL_TEXT,
  pM62_sqlFieldListOnJoin: SQL_TEXT,
  pM63_sqlOrderByJoinedField: SQL_TEXT,
  pM64_sqlExistsJoin: SQL_TEXT,
  pM65_sqlNotExistsJoin: SQL_TEXT,
  pM66_sqlLikeLiteralCharacters: SQL_TEXT,
  pM67_sqlTruthiness: SQL_TEXT,
  pM68_sqlEnumAndFieldArithmetic: SQL_TEXT,
  pM69_sqlValidTimeState: SQL_TEXT,
  pM70_sqlCrossCompanyFirstOnly10: SQL_TEXT,
  pM71_sqlForUpdateAndIndexHint: SQL_TEXT,
  pM72_sqlProjectionSingleField: SQL_TEXT,
  pM73_sqlOrInJoinCondition: SQL_TEXT,
  pM74_sqlReverseAndFunctionValue: SQL_TEXT,
  pM75_sqlThreeTableJoin: SQL_TEXT,
  pM76_sqlNestedParenthesesAndNot: SQL_TEXT,
  pM77_sqlDateAndUtcCompare: SQL_TEXT,
  pM79_sqlIndexPlain: SQL_TEXT,
  pM80_sqlIndexWithReverseAndJoin: SQL_TEXT,
  pM81_sqlIndexWithJoin: SQL_TEXT,
  pM82_sqlIndexWithReverse: SQL_TEXT,
  pM83_sqlIndexOnJoinedTable: SQL_TEXT,
  pM84_sqlValidTimeStateDateRange: SQL_TEXT,
  pM85_sqlValidTimeStateAsOfDate: SQL_TEXT,
  pM86_sqlValidTimeStateDateTimeRange: SQL_TEXT,
  pN16_sqlSelectFromView: SQL_TEXT,
  pN23_extensibleEnumInWhere: SQL_TEXT,
  pN09_sqlDerivedTable: SQL_TEXT,
  pB22_nestedType: 'The real compiler crashes here, so there is no value to compare. The playground runs it, because other cases use the same type.',
  pB24_utcFromDateTime: 'The real compiler loses the value and gives an empty text. The engine says so and shows how to write it.',
  pB82_genericDictionary: 'The real compiler loses the value that TryGetValue puts into the variable. The engine says so and shows how to write it.',
  pB93_staticMemberAssign: 'The case reads the folder that the server runs in. The playground has none, and the engine says so.',
  pC03_nullableParam: 'The real compiler stops here, so there is no value to compare. The engine says that it does not support System.Nullable.',
  pC07_implicitOperatorOnAssign: 'The real compiler makes the year 1 out of the date. The engine says so and shows how to write it.',
  pC33_clrPropertyChainThroughInterface: ENVIRONMENT,
  pC34_clrPropertyChainNoGet: ENVIRONMENT,
  pC39_xmlDoc: 'The XML classes of .NET are not part of the playground, and the engine says so.',
  pE11_httpRangeNullableArgs: 'Azure.HttpRange belongs to a library of Azure, not to .NET. The engine says that it does not support it.',
  pK13_doubleNegate: 'The real compiler ends the whole server here. The engine says so and shows how to write it.',
  pL20_eventSubscribe: 'Events of .NET objects are not part of the playground, so it says "Not supported yet" where the real compiler refuses the handler.',
  pL26_jObjectIndexer: 'Newtonsoft.Json is a library of its own. The engine says "Not supported yet" where the real compiler refuses the [ ].',
  pL33_dateToDateTimeKind: 'The Kind of a System.DateTime depends on how the utcdatetime was made, which a value does not show. The engine stops when a program asks for it.',
};

/** The snippets were compiled inside of this class, so they use its members without a prefix. It is DEVXppProbe from tools/conformance-tool.js without its tables. */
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
  public static System.Text.StringBuilder builder;
  public static System.Text.StringBuilder makeBuilder() { return new System.Text.StringBuilder('abc'); }
  public System.Text.StringBuilder builderOf() { return new System.Text.StringBuilder('inst'); }
  public static str readBuilder(System.Text.StringBuilder _builder) { return _builder.ToString(); }
  public static System.String[] makeArray() { System.String[] ret = new System.String[2](); ret.SetValue('y', 1); return ret; }
  public static System.Text.StringBuilder nullBuilder() { return null; }
}`;
/** The file of the real class starts with these lines. */
const USINGS = 'using System.IO; using IO = System.IO;';

/** Snippets that need .NET. */
export function usesDotNet({ source }: Case): boolean {
  return /\bSystem\.|\busing\b|CLRInterop|Microsoft\.|Azure\.|\bIO\.|\bPath::|Newtonsoft|\b(?:makeBuilder|builderOf|readBuilder|makeArray|nullBuilder|builder)\b/.test(source);
}

export function runCase(c: Case): Outcome {
  if (c.name in SKIPPED) return { status: 'skip', detail: SKIPPED[c.name] };

  const text = `${USINGS} public class DEVXppProbe { public static str run() {\n${c.source}\n}\n${PROBE}`;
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
