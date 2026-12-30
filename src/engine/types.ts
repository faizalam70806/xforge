// The static types of X++. The checker works with these, the VM mostly does not need them.

import { showType } from './clr/types.ts';

export type Type =
  | { k: 'int' }
  | { k: 'int64' }
  | { k: 'real' }
  | { k: 'str'; length?: number }
  | { k: 'boolean' }
  | { k: 'date' }
  | { k: 'utcdatetime' }
  | { k: 'guid' }
  | { k: 'container' }
  | { k: 'anytype' }
  /** An empty name stands for a value that fits every enum: the result of any2Enum. */
  | { k: 'enum'; name: string }
  /** Without a size the array grows. The size is missing too when it is not a plain number. */
  | { k: 'array'; of: Type; size?: number }
  /** A class of the system or of the project. */
  | { k: 'class'; name: string }
  /** A record of a table. Common fits every table. cls is the position in the class table. */
  | { k: 'record'; name: string; cls: number }
  /** A type of .NET with its full name, such as System.Text.StringBuilder (clr/types.ts). */
  | { k: 'clr'; name: string }
  /** The word null. It fits every class. */
  | { k: 'null' }
  | { k: 'void' }
  /** The type of something that already has an error. It stays quiet. */
  | { k: 'error' };

export const INT: Type = { k: 'int' };
export const INT64: Type = { k: 'int64' };
export const REAL: Type = { k: 'real' };
export const STR: Type = { k: 'str' };
export const BOOLEAN: Type = { k: 'boolean' };
export const DATE: Type = { k: 'date' };
export const UTCDATETIME: Type = { k: 'utcdatetime' };
export const GUID: Type = { k: 'guid' };
export const CONTAINER: Type = { k: 'container' };
export const ANYTYPE: Type = { k: 'anytype' };
export const NULL: Type = { k: 'null' };
export const VOID: Type = { k: 'void' };
export const ERROR: Type = { k: 'error' };

export function typeName(t: Type): string {
  switch (t.k) {
    case 'str':
      return t.length ? `str ${t.length}` : 'str';
    case 'class':
    case 'record':
      return t.name;
    case 'enum':
      return t.name || 'enum';
    case 'clr':
      return showType(t.name);
    case 'array':
      return `${typeName(t.of)} array`;
    case 'error':
      return 'unknown';
    default:
      return t.k;
  }
}

/** "an int", "a str" */
export function aType(t: Type): string {
  if (t.k === 'null') return 'null';
  if (t.k === 'record') return `a record of ${t.name}`;
  const name = typeName(t);
  return `${/^([aeio]|un)/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** The form a type has in the bytecode. */
export function typeKey(t: Type): string {
  if (t.k === 'str') return t.length ? `str:${t.length}` : 'str';
  if (t.k === 'enum' || t.k === 'class' || t.k === 'record' || t.k === 'clr') return `${t.k}:${t.name}`;
  return t.k;
}

export function sameType(a: Type, b: Type): boolean {
  if (a.k !== b.k) return false;
  if (a.k === 'enum' || a.k === 'class' || a.k === 'record') return a.name.toLowerCase() === (b as { name: string }).name.toLowerCase();
  if (a.k === 'clr') return a.name === (b as { name: string }).name;
  if (a.k === 'array') return sameType(a.of, (b as { of: Type }).of);
  return true;
}

/** An object or a record: it has members, and one type can come from another one. */
export const isMembered = (t: Type): t is Extract<Type, { k: 'class' | 'record' }> => t.k === 'class' || t.k === 'record';
export const isWhole = (t: Type): boolean => t.k === 'int' || t.k === 'int64';
export const isNumber = (t: Type): boolean => isWhole(t) || t.k === 'real';

const text = (length: number): Type => ({ k: 'str', length });

export interface ExtendedType {
  name: string;
  type: Type;
  /** Belongs to the practice tables. No source here confirms its length or base type. */
  practice?: boolean;
}

/** Extended data types. Conformance pG31, pG32, pG33, pI84 and pM46 confirm the ones without "practice". */
export const EXTENDED: ExtendedType[] = [
  { name: 'CustAccount', type: text(20) },
  { name: 'CustGroupId', type: text(10) },
  { name: 'AmountMST', type: REAL },
  { name: 'TransDate', type: DATE },
  { name: 'PurchQty', type: REAL },
  { name: 'RecId', type: INT64 },
  { name: 'FieldId', type: INT },
  { name: 'Name', type: text(60), practice: true },
  { name: 'Description', type: text(60), practice: true },
  { name: 'VendAccount', type: text(20), practice: true },
  { name: 'VendGroupId', type: text(10), practice: true },
  { name: 'PaymTermId', type: text(10), practice: true },
  { name: 'ItemId', type: text(20), practice: true },
  { name: 'SalesId', type: text(20), practice: true },
  { name: 'PurchId', type: text(20), practice: true },
  { name: 'CurrencyCode', type: text(3), practice: true },
  { name: 'RefRecId', type: INT64, practice: true },
  { name: 'TableId', type: INT, practice: true },
  { name: 'LineNum', type: REAL, practice: true },
  { name: 'Price', type: REAL, practice: true },
  { name: 'Qty', type: REAL, practice: true },
  { name: 'SalesQty', type: REAL, practice: true },
  { name: 'AmountCur', type: REAL, practice: true },
  { name: 'NoYesId', type: { k: 'enum', name: 'NoYes' }, practice: true },
  ...['FromDate', 'ToDate', 'StartDate', 'EndDate', 'DocumentDate', 'DueDate', 'TransDateTime', 'FromDateTime', 'ToDateTime'].map((name): ExtendedType =>
    ({ name, type: name.endsWith('Time') ? UTCDATETIME : DATE, practice: true })),
  ...['Amount', 'Percent', 'InventQty', 'Weight', 'ItemNetWeight', 'ExchRate', 'AmountMSTDebit', 'AmountMSTCredit', 'SalesPrice', 'PurchPrice', 'CostPrice', 'LineAmount', 'DiscPct', 'DiscAmount', 'AmountCurDebit', 'AmountCurCredit'].map((name): ExtendedType =>
    ({ name, type: REAL, practice: true })),
  ...['Counter', 'NumberOf', 'Integer', 'ClassId', 'EnumId', 'Version', 'TransTime', 'TimeHour24', 'Days', 'ExtendedTypeId'].map((name): ExtendedType =>
    ({ name, type: INT, practice: true })),
  ...([
    ['AccountNum', 20], ['AccountName', 60], ['Num', 20], ['Voucher', 20], ['InvoiceId', 20], ['DocumentNum', 20], ['LedgerJournalId', 20], ['JournalId', 20], ['ItemName', 60], ['NameAlias', 20],
    ['DataAreaId', 4], ['SelectableDataArea', 4], ['UserId', 20], ['LanguageId', 7], ['Email', 80], ['Phone', 20], ['URL', 255], ['City', 60], ['Street', 250], ['ZipCode', 10],
    ['LogisticsAddressCity', 60], ['LogisticsAddressZipCodeId', 10], ['LogisticsAddressCountryRegionId', 10], ['ClassDescription', 60], ['ClassName', 80], ['MethodName', 80], ['TableName', 80],
    ['FieldName', 80], ['IdentifierName', 80], ['Caption', 255], ['Filename', 259], ['FileName', 259], ['FilePath', 259], ['TransactionTextId', 10],
    ['InventDimId', 20], ['InventSiteId', 10], ['InventLocationId', 10], ['WMSLocationId', 25], ['InventBatchId', 20], ['InventSerialId', 20], ['LedgerJournalNameId', 10], ['TransTxt', 60], ['NumberSequenceCode', 10],
    ['String30', 30], ['String50', 50], ['String255', 255], ['Str1260', 1260],
  ] as [string, number][]).filter(([name], i, all) => all.findIndex(([other]) => other.toLowerCase() === name.toLowerCase()) === i)
    .map(([name, length]): ExtendedType => ({ name, type: text(length), practice: true })),
  ...['Notes', 'FreeTxt', 'SysInfoLogStr', 'LogText', 'Txt'].map((name): ExtendedType => ({ name, type: STR, practice: true })),
];
export const EXTENDED_TYPES: Record<string, Type> = Object.fromEntries(EXTENDED.map((t) => [t.name.toLowerCase(), t.type]));

export const isExtended = (name: string): boolean => Object.hasOwn(EXTENDED_TYPES, name.trim().toLowerCase());
