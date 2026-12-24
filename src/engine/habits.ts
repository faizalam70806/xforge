// Words that people bring along from Java, C#, Python, JavaScript or Basic, and what X++ writes instead.

export const TYPE_HABITS: Record<string, string> = {
  string: 'str', text: 'str', varchar: 'str', nvarchar: 'str', char: 'str 1', bool: 'boolean', double: 'real', float: 'real', decimal: 'real', number: 'real', numeric: 'real',
  long: 'int64', bigint: 'int64', short: 'int', byte: 'int', uint: 'int', datetime: 'utcdatetime', let: 'var', auto: 'var', dim: 'var', array: 'container', tuple: 'container', dictionary: 'Map', hashmap: 'Map', dict: 'Map', arraylist: 'List', hashset: 'Set',
};

export const FUNCTION_HABITS: Record<string, string> = {
  println: 'info', printf: 'info', writeline: 'info', echo: 'info', puts: 'info', log: 'info', alert: 'info', infolog: 'info', msgbox: 'info', len: 'strLen', length: 'strLen',
  substring: 'subStr', substr: 'subStr', toupper: 'strUpr', upper: 'strUpr', ucase: 'strUpr', tolower: 'strLwr', lower: 'strLwr', lcase: 'strLwr', trim: 'strLRTrim',
  parseint: 'str2Int', int_parse: 'str2Int', parsefloat: 'str2Num', parsedouble: 'str2Num', pow: 'power', format: 'strFmt', sprintf: 'strFmt', tostring: 'int2Str', getdate: 'today', date: 'today',
};

/** What lists and maps are called with elsewhere. */
export const METHOD_HABITS: Record<string, Record<string, string>> = {
  List: { add: 'addEnd', push: 'addEnd', append: 'addEnd', addlast: 'addEnd', pushback: 'addEnd', addfirst: 'addStart', count: 'elements', size: 'elements', length: 'elements', iterator: 'getEnumerator' },
  Map: { put: 'insert', set: 'insert', get: 'lookup', containskey: 'exists', contains: 'exists', haskey: 'exists', count: 'elements', size: 'elements', length: 'elements', delete: 'remove', iterator: 'getEnumerator' },
  Set: { insert: 'add', contains: 'in', has: 'in', count: 'elements', size: 'elements', length: 'elements', delete: 'remove', iterator: 'getEnumerator' },
};

/** Methods that other languages have on a text, and the function that does the same. The others differ in where they start to count. */
export const TEXT_HABITS: Record<string, string> = { length: 'strLen', toupper: 'strUpr', touppercase: 'strUpr', tolower: 'strLwr', tolowercase: 'strLwr' };
export const TEXT_HINTS: Record<string, string> = {
  substring: 'subStr(text, 1, 3) gives the first three characters', indexof: 'strScan(text, "a", 1, strLen(text)) finds a text and counts from 1', contains: 'strScan(text, "a", 1, strLen(text)) > 0 looks for a text',
  startswith: 'Use like, as in text like "Ab*"', endswith: 'Use like, as in text like "*ab"', split: 'strSplit(text, ",") cuts a text into a List', replace: 'strReplace(text, "a", "b") replaces a text', trim: 'strLRTrim(text) removes the spaces around a text',
};

export const OPERATOR_HABITS: Record<string, string> = { and: '&&', or: '||', not: '!' };
export const STATEMENT_HABITS: Record<string, string> = { elif: 'else if', elseif: 'else if', elsif: 'else if' };
