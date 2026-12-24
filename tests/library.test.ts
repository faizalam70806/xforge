import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUILTINS } from '../src/engine/builtins.ts';
import { run } from './helpers.ts';

/**
 * An X++ value and its text form in strFmt.
 * "reference" cases are examples of the X++ language reference, with the result that stands there.
 */
type Cases = [value: string, text: string][];

function check(cases: Cases): void {
  for (const [value, text] of cases) {
    const r = run(`info(strFmt("%1", ${value}));`);
    assert.deepEqual([r.errors, r.failure?.message, r.log], [[], undefined, [text]], value);
  }
}

/** A call whose result no source tells stops with a message. */
function open(values: string[]): void {
  for (const value of values) {
    const r = run(`info(strFmt("%1", ${value}));`);
    assert.match(r.errors[0] ?? r.failure?.message ?? 'no message', /^(\d+:\d+ )?Not supported yet: /, value);
  }
}

test('reference: text functions', () => {
  check([
    ['subStr("ABCDEFGHIJ", 7, -4)', 'DEFG'],
    ['strDel("ABCDEFGH", 2, 3)', 'AEFGH'],
    ['strFind("ABCDEFGHIJ", "KHD", 1, 10)', '4'],
    ['strFind("ABCDEFGHIJ", "KHD", 10, -10)', '8'],
    ['strNFind("ABCDEFGHIJ", "ABCDHIJ", 1, 10)', '5'],
    ['strNFind("CDEFGHIJ", "CDEFGIJ", 10, -10)', '6'],
    ['strNFind("abcdef", "abCdef", 3, 2)', '0'],
    ['strNFind("abcdef", "abcef", 3, 2)', '4'],
    ['strScan("ABCDEFGHIJ", "DEF", 1, 10)', '4'],
    ['strScan("ABCDEFGHIJ", "CDE", 10, -10)', '3'],
    ['strCmp("abc", "abc")', '0'],
    ['strCmp("aaa", "bbb")', '-1'],
    ['strCmp("ccc", "bbb")', '1'],
    ['strPoke("12345678", "AAA", 3)', '12AAA678'],
    ['strPoke("abcde", "4567", 4)', 'abc4567'],
    ['strPrompt("ab", 3) + "|"', 'ab |'],
    ['strPrompt("ab", 4) + "|"', 'ab: |'],
    ['strPrompt("ab", 6) + "|"', 'ab..: |'],
    ['strRem("abcd_abcd", "Bc")', 'abd_abd'],
    ['strRem("ABCDEFGABCDEFG", "ACEG")', 'BDFBDF'],
    ['strKeep("ABBCDDEFGHB", "BCD")', 'BBCDDB'],
    ['strKeep("abcZcba", "bc")', 'bccb'],
    ['char2Num("ABCDEFG", 3)', '67'],
    ['num2Char(42)', '*'],
  ]);
});

test('text functions at their limits', () => {
  check([
    ['subStr("abcdef", 2, 99)', 'bcdef'],
    ['subStr("abcdef", 9, 2) + "|"', '|'],
    ['strUpr("aé") + strLwr("AÉ")', 'AÉaé'],
    ['strLRTrim("  a b  ") + "|" + strLTrim("  c ") + "|" + strRTrim(" d  ") + "|"', 'a b|c | d|'],
    ['strRep("ab", 3) + strRep("x", 0)', 'ababab'],
    ['strIns("abc", "XY", 2)', 'aXYbc'],
    ['strAlpha("a-b 1!")', 'ab1'],
    ['strLine("one\\ntwo", 1)', 'two'],
    ['strFmt("%2 %1 %3 %%", 1, 2)', '2 1 %3 %%'],
  ]);
  open(['subStr("abc", 0, 2)', 'strKeep("aA", "a")', 'strLine("one", 4)', 'strScan("abc", "", 1, 3)', 'strCmp("a", "B")']);
  assert.equal(run('str s = strRep("x", 2000000000);').failure?.kind, 'limit');
});

test('patterns of match', () => {
  check([
    ['match("<ab", "abc")', '1'],
    ['match("<bc", "abc")', '0'],
    ['match("bc>", "ABC")', '1'],
    ['match("a?c", "abc")', '1'],
    ['match(":d:d", "a12")', '1'],
    ['match(":d:d", "a1b2")', '0'],
    ['match("ab*c", "ac")', '1'],
    ['match("ab+c", "ac")', '0'],
    ['match("[aeiou]", "xyz")', '0'],
    ['match("[^a-c]", "abc")', '0'],
    ['match("\\\\*", "a*b")', '1'],
  ]);
  open(['match("[a", "a")', 'match("*a", "a")', 'match(":q", "a")']);
});

test('reference: conversions', () => {
  check([
    ['any2Int("31")', '31'],
    ['any2Int(NoYes::No)', '0'],
    ['any2Int(5.34e2)', '534'],
    ['any2Real("5.12")', '5.12'],
    ['any2Real(64)', '64.00'],
    ['any2Str("Any to string")', 'Any to string'],
    ['any2Str(NoYes::Yes)', '1'],
    ['any2Date("2010 6 17")', '6/17/2010'],
    ['date2Num(13\\01\\1901)', '377'],
    ['num2Str(0.1294567890123456777, 0, 16, DecimalSeparator::Dot, ThousandSeparator::Space)', '0.1294567890123457'],
    ['num2Str(0.1294567890123456777, 0, 17, DecimalSeparator::Dot, ThousandSeparator::Space)', '0.13'],
    ['num2Str(1234567.891, 0, 2, DecimalSeparator::Comma, ThousandSeparator::Dot)', '1.234.567,89'],
    ['str2Date("22/11/2007", 123)', '11/22/2007'],
    ['str2Date("31/12/44", 123) == dateNull()', 'true'],
    ['str2Date("31/12/2044", 213) == dateNull()', 'true'],
    ['str2Datetime("1985/02/25 23:04:59", 321)', '2/25/1985 11:04:59 pm'],
    ['str2Datetime("Feb-1985-25 11:04:59 pm", 231)', '2/25/1985 11:04:59 pm'],
    ['str2Datetime("2 25 1985 11:04:59 pm", 213)', '2/25/1985 11:04:59 pm'],
    ['str2Int("1234567890")', '1234567890'],
    ['str2Int64("1234567890")', '1234567890'],
    ['str2Num("123.45")', '123.45'],
    ['str2Num("a123")', '0.00'],
    ['str2Num("123a")', '123.00'],
    ['str2Time("05:01:37")', '18097'],
    ['str2Time("7 o\'clock")', '-1'],
    ['uint2Str(3123456789)', '3123456789'],
    ['int2Str(3123456789)', '-1171510507'],
    ['guid2Str(str2Guid("{12345678-1234-1234-1234-123456789abc}"))', '{12345678-1234-1234-1234-123456789ABC}'],
    ['date2Str(31\\12\\2020, 321, DateDay::Digits2, DateSeparator::Hyphen, DateMonth::Digits2, DateSeparator::Hyphen, DateYear::Digits4)', '2020-12-31'],
  ]);
  open(['str2Int64("9223372036854775808")', 'str2Date("1/1/2020", 111)', 'num2Date(5)']);
});

test('reference: dates', () => {
  check([
    ['dayName(1) + dayName(7)', 'MondaySunday'],
    ['mthName(6)', 'June'],
    ['dayOfMth(31\\12\\2001)', '31'],
    ['dayOfYr(31\\12\\2000)', '366'],
    ['endMth(02\\2\\1988)', '2/29/1988'],
    ['endMth(02\\2\\1989)', '2/28/1989'],
    ['mkDate(1, 1, 2005)', '1/1/2005'],
    ['mkDate(31, 2, 2005) == dateNull()', 'true'],
    ['nextMth(29\\2\\1996)', '3/29/1996'],
    ['nextMth(31\\1\\1996)', '2/29/1996'],
    ['nextQtr(31\\1\\1998)', '4/30/1998'],
    ['prevMth(31\\3\\1996)', '2/29/1996'],
    ['prevMth(28\\2\\1998)', '1/28/1998'],
    ['prevQtr(30\\4\\1998)', '1/30/1998'],
    ['prevQtr(29\\5\\1996)', '2/29/1996'],
    ['prevYr(29\\2\\1996)', '2/28/1995'],
    ['prevYr(28\\2\\1998)', '2/28/1997'],
    ['wkOfYr(05\\01\\2003)', '1'],
    ['wkOfYr(20\\08\\2003)', '34'],
    ['wkOfYr(28\\12\\2003)', '52'],
    ['year(02\\02\\1998)', '1998'],
  ]);
  const start = Date.UTC(2020, 1, 15, 12);
  assert.deepEqual(run('info(strFmt("%1 %2", dayOfWk(15\\2\\2020), today()));', {}, { now: () => start }).log, ['6 2/15/2020']);
});

// strFmt puts a comma between the thousands, the reference does not (conformance pG66).
test('reference: math', () => {
  check([
    ['abs(-100.0)', '100.00'],
    ['cos(15)', '-0.76'],
    ['decRound(1234.6574, 2)', '1,234.66'],
    ['decRound(1234.6574, 0)', '1,235.00'],
    ['decRound(1234.6574, -2)', '1,200.00'],
    ['decRound(12345.6789, 1)', '12,345.70'],
    ['decRound(12345.6789, -1)', '12,350.00'],
    ['asin(0.36)', '0.37'],
    ['atan(0.36)', '0.35'],
    ['frac(12.345) == 0.345', 'true'],
    ['log10(200)', '2.30'],
    ['logN(45)', '3.81'],
    ['max(12.0, 12.1)', '12.10'],
    ['max(2, 33)', '33'],
    ['min(2, 33)', '2'],
    ['power(5.0, 2.0)', '25.00'],
    ['power(4.0, 0.5)', '2.00'],
    ['round(123.45, 5.00)', '125.00'],
    ['round(7.45, 1.05)', '7.35'],
    ['round(23.9, 5.0)', '25.00'],
    ['round(26.1, 5.0)', '25.00'],
    ['trunc(2.7147)', '2.00'],
  ]);
  assert.equal(run('real r = acos(2);').failure?.message, 'Argument for trigonometric function out of range.');
});

test('reference: business functions', () => {
  check([
    ['ddb(12000, 2000, 10, 1)', '2,400.00'],
    ['ddb(12000, 2000, 10, 3)', '1,536.00'],
    ['dg(1000, 300)', '0.70'],
    ['idg(300, 0.7)', '1,000.00'],
    ['fV(100, 0.14, 10)', '1,933.73'],
    ['pmt(4000, 0.14, 4)', '1,372.82'],
    ['pt(2000, 0.10)', '2,200.00'],
    ['pV(300, 0.14, 4)', '874.11'],
    ['rate(10000, 1000, 20)', '0.12'],
    ['sln(100, 50, 50)', '1.00'],
    ['syd(10000, 2000, 5, 1)', '2,666.67'],
    ['term(400, 0.08, 5000)', '9.01'],
    ['term(100, 0.14, 3000)', '12.58'],
  ]);
});

test('containers', () => {
  check([
    ['con2Str(conDel(["Hello world", 1, 3.14], 1, 2))', '3.14'],
    ['conFind(["a", 5, "b"], "b")', '3'],
    ['conFind(["a", 5], 7)', '0'],
    ['con2Str(conIns([1, 4], 2, 2, 3))', '1,2,3,4'],
    ['con2Str(conPoke([1, 2, 3], 2, 9))', '1,9,3'],
    ['conLen(conNull()) + conLen([1, [2, 3]])', '2'],
    ['conLen(str2Con("a;b;c", ";"))', '3'],
    ['conPeek(str2Con("4,5"), 2) + 1', '6'],
  ]);
  open(['conLen(conIns([1], 5, 2))', 'conLen(conDel([1], 3, 1))', 'conLen(str2Con("007,2"))']);
});

test('date and time', () => {
  const noon = 'DateTimeUtil::newDateTime(1\\2\\2020, 43200)';
  check([
    [`DateTimeUtil::toStr(${noon})`, '2020-02-01T12:00:00'],
    [`DateTimeUtil::addDays(${noon}, 29)`, '3/1/2020 12:00:00 pm'],
    [`DateTimeUtil::getDifference(DateTimeUtil::addHours(${noon}, 2), ${noon})`, '7200'],
    [`DateTimeUtil::month(${noon}) * 100 + DateTimeUtil::hour(${noon})`, '212'],
    ['time2Str(3661, TimeSeparator::Colon, TimeFormat::AMPM)', '01:01:01 am'],
    ['time2Str(46800, TimeSeparator::Colon, TimeFormat::Hour24)', '13:00:00'],
  ]);
});

test('every function of the system has a name of its own and a help text', () => {
  const names = BUILTINS.map((b) => `${b.cls ?? ''}.${b.name}`.toLowerCase());
  assert.equal(new Set(names).size, names.length);
  for (const b of BUILTINS) assert.match(b.help, /^[A-Z].*[.")\d]$/, b.name);
});
