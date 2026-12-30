// Lists of X++ words. They drive suggestions, colours and the "Not supported yet" messages.

export const PRIMITIVE_TYPES = [
  'anytype', 'boolean', 'container', 'date', 'guid', 'int', 'int64', 'real', 'str', 'timeofday', 'utcdatetime', 'void', 'var',
];

/** Words that can never be the name of a variable, method or class. */
export const RESERVED = new Set([
  ...PRIMITIVE_TYPES.filter((t) => t !== 'timeofday' && t !== 'guid' && t !== 'date'),
  'abstract', 'as', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'delegate', 'div', 'do', 'else',
  'extends', 'false', 'final', 'finally', 'for', 'if', 'implements', 'interface', 'is', 'like', 'mod', 'new', 'null',
  'private', 'protected', 'public', 'retry', 'return', 'select', 'static', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'ttsabort', 'ttsbegin', 'ttscommit', 'while',
]);

/** Keywords the engine can run today. The editor suggests only these. */
export const SUPPORTED_KEYWORDS = [
  'abstract', 'anytype', 'as', 'boolean', 'break', 'case', 'catch', 'changecompany', 'class', 'const', 'container', 'continue', 'date', 'default',
  'delegate', 'div', 'do', 'else', 'eventhandler', 'extends', 'false', 'final', 'finally', 'for', 'guid', 'if', 'implements', 'int', 'int64', 'interface', 'internal', 'is', 'like', 'mod', 'new', 'next', 'null', 'public', 'private',
  'protected', 'readonly', 'real', 'retry', 'return', 'static', 'str', 'super', 'switch', 'this', 'throw', 'timeofday', 'true', 'try',
  'ttsabort', 'ttsbegin', 'ttscommit', 'utcdatetime', 'using', 'var', 'void', 'while', 'byref',
  'asc', 'avg', 'by', 'count', 'crosscompany', 'delete_from', 'desc', 'exists', 'firstonly', 'forupdate', 'from', 'group', 'in', 'index',
  'insert_recordset', 'join', 'maxof', 'minof', 'nofetch', 'notexists', 'order', 'outer', 'reverse', 'select', 'setting', 'sum', 'update_recordset', 'validtimestate', 'where',
];

/** Everything the editor colours as a keyword. */
export const ALL_KEYWORDS = [
  ...RESERVED, 'date', 'guid', 'timeofday', 'asc', 'avg', 'by', 'changecompany', 'count', 'crosscompany', 'delete_from', 'desc',
  'exists', 'firstonly', 'forupdate', 'from', 'group', 'in', 'index', 'insert_recordset', 'internal', 'join', 'maxof', 'minof',
  'next', 'notexists', 'order', 'outer', 'print', 'readonly', 'reverse', 'setting', 'sum', 'update_recordset', 'using', 'byref',
  'validtimestate', 'where', 'eventhandler',
];

/** Statements that start with one of these words come in a later step. */
export const UNSUPPORTED_STATEMENTS: Record<string, string> = { flush: 'flush' };

/** The runtime functions of the X++ reference, so that a missing one is named as such. */
export const RUNTIME_FUNCTIONS = `
match strAlpha strCmp strColSeq strDel strFind strFmt strIns strKeep strLen strLine strLTrim strLwr strNFind strPoke
strPrompt strRem strRep strRTrim strScan strUpr subStr strContains strStartsWith strEndsWith strLRTrim any2Date any2Enum
any2Guid any2Int any2Int64 any2Real any2Str anytodate anytoenum anytoguid anytoint anytoint64 anytoreal anytostr char2Num
date2Num date2Str datetime2Str enum2Str guid2Str int2Str int642Str num2Char num2Date num2Str str2Date str2Datetime str2Enum
str2Guid str2Int str2Int64 str2Num str2Time time2Str uint2Str conDel conFind conIns conLen conNull conPeek conPoke dayName
dayOfMth dayOfWk dayOfYr endMth mkDate mthName mthOfYr nextMth nextQtr nextYr prevMth prevQtr prevYr systemDateGet
systemDateSet timeNow today wkOfYr year abs acos asin atan corrFlagGet corrFlagSet cos cosh decRound exp exp10 frac log10
logN max min power round sin sinh tan tanh trunc cTerm ddb dg fV idg intvMax intvName intvNo intvNorm pmt pt pv rate sln syd
term classIdGet dimOf fieldId2Name fieldId2PName fieldName2Id indexId2Name indexName2Id tableId2Name tableId2PName
tableName2Id typeOf curExt curUserId funcName getCurrentPartition getCurrentPartitionRecId getPrefix sessionId prmIsDefault
runAs setPrefix classStr methodStr staticMethodStr fieldNum fieldStr tableNum tableStr
enumNum enumStr classNum extendedTypeNum extendedTypeStr literalStr identifierStr formStr formDataSourceStr formControlStr menuItemDisplayStr varStr
evalBuf runBuf beep sleep halt
`.trim().split(/\s+/);

const RUNTIME_FUNCTION_NAMES = new Map(RUNTIME_FUNCTIONS.map((name) => [name.toLowerCase(), name]));

export function runtimeFunctionName(word: string): string | undefined {
  return RUNTIME_FUNCTION_NAMES.get(word.toLowerCase());
}
