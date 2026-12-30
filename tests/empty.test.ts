// Objects, records and values that are still empty, in every place where a program can use them. The program either goes on to
// its last line, ends with an error that says what is wrong, or does not compile. A crash of the engine is none of these.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practiceData } from '../src/engine/practice/rows.ts';
import { run } from './helpers.ts';

const BEFORE = `interface IRun { int go(); }
class Base { public int n; public int go() { return 1; } public static int s() { return 2; } delegate void rang(int _n) {} }
class Child extends Base implements IRun { public Base next; public int go() { return 3; } }
Base b; Child c; Object o; IRun ir; List l; Map m; Set s; ListEnumerator le; MapEnumerator me; System.String ns; System.Collections.ArrayList al; anytype a; CustTable ct; Query q; QueryRun qr; Struct st; Args ar; System.Exception ex; container con; str t; guid g; int i; utcdatetime u; date d; real r; boolean f;
`;

const VALUES = [
  'b is Base', 'b is Child', 'c is IRun', 'o is Child', 'o is List', 'ir is Child', 'b as Child', 'o as Child', 'o as List', 'ir as Child',
  'b == null', 'b != null', 'b == c', 'c == b', 'o == b', '!b', 'b ? 1 : 2', 'b && c', 'b || c', 'b.go()', 'c.next', 'c.next.go()', 'b.n', 'ir.go()',
  'l.elements()', 'm.exists(1)', 's.in(1)', 'l.getEnumerator()', 'le.moveNext()', 'le.current()', 'me.currentKey()', 'ns', 'ns.Length', 'ns == "a"',
  'ns + "a"', 'al.Count', 'al == null', 'ex.Message', 'ex.get_Message()', 'ex == null', 'a', 'a == null', 'typeOf(a)', 'typeOf(b)', 'ct',
  'ct.AccountNum', '!ct', 'ct == null', 'ct.RecId', 'classIdGet(b)', 'classIdGet(ct)', 'tableId2Name(ct.TableId)', 'q.dataSourceCount()', 'qr.next()',
  'qr.get(tableNum(CustTable))', 'st.fields()', 'ar.parm()', 'ar.caller()', 'conPeek(con, 1)', 'conLen(con)', 'conFind(con, 1)', 'conDel(con, 1, 1)',
  'con == conNull()', 'con + [b]', 'con2Str(con)', 'strLen(t)', 'subStr(t, 1, 1)', 'g', 'u', 'd', 'd == dateNull()', 'dayOfMth(d)',
  'DateTimeUtil::addDays(u, 1)', 'DateTimeUtil::date(u)', 'r / r', 'i mod i', 'i div i', 'b.toString()', 'o.toString()', 'l.toString()', 'l is List',
  'al is System.Collections.ArrayList', 'ns is System.String', 'ex is System.Exception', 'ct is Common', 'ct is CustTable', 'Base::s()',
  'enum2Str(any2Enum(a))', 'any2Int(a)', 'any2Str(a)', 'any2Real(a)', 'any2Date(a)', 'any2Str(b)',
];

const STATEMENTS = [
  'b.n = 1;', 'c.next = b;', 'b.go();', 'throw ex;', 'l.addEnd(1);', 'm.insert(1, 2);', 'for (le = l.getEnumerator(); le.moveNext(); ) {}',
  'while (le.moveNext()) {}', '[i, t] = con;', '[i, t] = [1];', 'switch (b) { case null: info("null"); break; default: info("other"); }',
  'switch (a) { case 0: info("0"); break; default: info("other"); }', 'using (var w = b as Child) { info("in"); }', 'b.rang(1);',
  'b.rang += eventhandler(Base::s);', 'ct.insert();', 'ct.update();', 'ct.delete();', 'buf2Buf(ct, ct);', 'new Base().rang(3);',
  'changecompany("x") { info("y"); }', 'if (b) info("a"); else info("b");', 'while (b) {}', 'do { i++; } while (b && i < 3);', 'return b;',
  'b = null; c = b as Child;', 'c = null; b = c; ir = c;', 'o = l; l = o;', 'o = null; b = o; c = o;', 'a = b;', 'a = null;', 'con = [a];',
  'con += a;', 'con = conIns(con, 1, a);', 'str x = a;', 'int x = a;', 'real x = a;', 'date x = a;', 'boolean x = a;', 'guid x = a;', 'List x = a;',
];

function ends(code: string): void {
  const { errors, failure, log } = run(`${BEFORE}${code} info("end");`, {}, {}, [], { data: practiceData() });
  if (!errors.length && !failure) assert.equal(log.at(-1), 'end', code);
}

test('an empty value in every expression', () => {
  for (const value of VALUES) {
    ends(`var v = ${value};`);
    ends(`info(strFmt("[%1]", ${value}));`);
    ends(`if (${value}) i = 1;`);
  }
});

test('an empty value in every statement', () => STATEMENTS.forEach(ends));

test('is and as with null', () => {
  const { errors, failure, log } = run(`${BEFORE}
info(strFmt("%1 %2 %3 %4", b is Base, o is List, c is IRun, ct is CustTable));
b = o as Child;
info(b ? "an object" : "null");`);
  assert.deepEqual([errors, failure, log], [[], undefined, ['false false false true', 'null']]);
});
