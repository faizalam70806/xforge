// Tables outside of the practice tables that some snippets use. Each one has only the fields of the snippets, with made-up rows.

import { practiceData } from '../../src/engine/practice/rows.ts';
import type { StoredData } from '../../src/engine/data/store.ts';
import type { SourceFile } from '../../src/engine/source.ts';
import { DATAAREAID, SYSTEM_FIELDS, VALID_FROM, VALID_TO, writeTableFile, type TableDesign, type TableKind } from '../../src/engine/tables.ts';
import { dayNumber } from '../../src/engine/dates.ts';
import { typeKey } from '../../src/engine/types.ts';

const table = (name: string, fields: [string, string][], type: TableKind = 'Regular', code = ''): SourceFile => {
  const design: TableDesign = {
    label: '', type, company: true, created: true, modified: false, indexes: [],
    fields: fields.map(([field, of]) => ({ name: field, type: of, label: '', mandatory: false })),
  };
  return { id: name, name, kind: 'table', text: writeTableFile(code, design) };
};

/** A table that extends another one. */
const derived = (name: string, base: string, fields: [string, string][]): SourceFile => {
  const design: TableDesign = {
    label: '', type: 'Regular', company: false, created: false, modified: false, extends: base, indexes: [],
    fields: fields.map(([field, of]) => ({ name: field, type: of, label: '', mandatory: false })),
  };
  return { id: name, name, kind: 'table', text: writeTableFile('', design) };
};

/** A view. pN15 says that its field Party holds the RecId of a DirPartyTable. */
const PARTY_VIEW: SourceFile = {
  id: 'DirPartyView', name: 'DirPartyView', kind: 'table',
  text: writeTableFile('', {
    label: '', type: 'Regular', company: false, created: false, modified: false, indexes: [],
    fields: [{ name: 'Party', type: '', label: '', mandatory: false, from: 'DirPartyTable.RecId' }],
    view: { sources: [{ table: 'DirPartyTable', name: '', on: '' }], ranges: [] },
  }),
};

/** A table with validity periods. */
const timed = (name: string, key: [string, string], type: 'Date' | 'UtcDateTime', company: boolean): SourceFile => {
  const design: TableDesign = {
    label: '', type: 'Regular', company, created: false, modified: false, periods: { type, index: 'KeyIdx', gaps: true },
    indexes: [{ name: 'KeyIdx', fields: [key[0], VALID_FROM, VALID_TO], unique: true }],
    fields: [key, [VALID_FROM, type], [VALID_TO, type]].map(([field, of]) => ({ name: field, type: of.toLowerCase(), label: '', mandatory: true })),
  };
  return { id: name, name, kind: 'table', text: writeTableFile('', design) };
};

const TABLES: SourceFile[] = [
  timed('DirPersonName', ['Person', 'int64'], 'UtcDateTime', false),
  timed('CustInterestVersion', ['CustInterest', 'int64'], 'Date', true),
  PARTY_VIEW,
  derived('DirPerson', 'DirPartyTable', [['BirthYear', 'int'], ['Hobbies', 'str 60']]),
  table('TmpRecIdFilter', [['RefRecId', 'int64']], 'TempDB'),
  table('CustTrans', [['AccountNum', 'CustAccount'], ['TransDate', 'TransDate']]),
  table('SysLastValue', [['Value', 'container']]),
  table('CustParameters', [['Key', 'int']], 'Regular', 'public class CustParameters extends common\n{\n  public static CustParameters find()\n  {\n    CustParameters p;\n    select firstonly p;\n    return p;\n  }\n}\n'),
];

export const tablesFor = (source: string): SourceFile[] => TABLES.filter((t) => new RegExp(`\\b${t.name}\\b`, 'i').test(source));

/** The snippets ran in the company USMF. One of them changes to USRT. */
export function rowsFor(files: SourceFile[]): StoredData {
  const data = practiceData(['usmf', 'usrt']);
  // pM43 counts the rows of PaymTerm: the real company had ten of them.
  const terms = data.tables.paymterm;
  const [first] = terms.rows;
  while (terms.rows.filter((row) => row[DATAAREAID] === 'usmf').length < 10) {
    terms.rows.push([data.nextRecId++, ...first.slice(1, SYSTEM_FIELDS.length), `T${terms.rows.length}`, ...first.slice(SYSTEM_FIELDS.length + 1)]);
  }
  if (files.some((f) => f.name === 'DirPerson')) {
    data.tables.dirperson = {
      fields: [...SYSTEM_FIELDS.map((f) => f.name), 'PartyNumber', 'Name', 'NameAlias', 'InstanceRelationType', 'BirthYear', 'Hobbies'],
      types: [...SYSTEM_FIELDS.map((f) => typeKey(f.type)), 'str:20', 'str:60', 'str:20', 'int64', 'int', 'str:60'],
      rows: [[data.nextRecId++, 0, '', 1, 0, '', 0, '', 'P900', 'Mira Holm', 'Mira', 0n, 1990, 'Chess']],
    };
  }
  // One row that ended in 2010 and one that is valid since then, so that each count of the snippets has a row to leave out.
  for (const { name, key, type, area, scale } of [
    { name: 'DirPersonName', key: 'Person', type: 'utcdatetime', area: '', scale: 86_400 }, { name: 'CustInterestVersion', key: 'CustInterest', type: 'date', area: 'usmf', scale: 1 },
  ]) {
    if (!files.some((f) => f.name === name)) continue;
    const from2011 = dayNumber(2011, 1, 1)! * scale;
    data.tables[name.toLowerCase()] = {
      fields: [...SYSTEM_FIELDS.map((f) => f.name), key, VALID_FROM, VALID_TO],
      types: [...SYSTEM_FIELDS.map((f) => typeKey(f.type)), 'int64', type, type],
      rows: [[dayNumber(2001, 1, 1)! * scale, from2011 - 1], [from2011, dayNumber(2154, 12, 31)! * scale]].map(([from, to]) => [data.nextRecId++, 0, area, 1, 0, '', 0, '', 1n, from, to]),
    };
  }
  if (files.some((f) => f.name === 'CustTrans')) {
    const stamp = 3_900_000_000;
    data.tables.custtrans = {
      fields: [...SYSTEM_FIELDS.map((f) => f.name), 'AccountNum', 'TransDate'],
      types: [...SYSTEM_FIELDS.map((f) => typeKey(f.type)), 'str:20', 'date'],
      // Days before and after 1 January 2015.
      rows: [41_000, 41_999, 42_003, 45_000].map((day) => [data.nextRecId++, 0, 'usmf', 1, stamp, 'Admin', 0, '', 'C0001', day]),
    };
  }
  return data;
}
