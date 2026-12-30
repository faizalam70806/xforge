// Enums: the few of the system that the language needs, and those of the project.

import type { DiagnosticBag, SourceFile } from './source.ts';

export interface EnumElement {
  name: string;
  label: string;
  value: number;
  /** True when no source confirms the number. Then a program cannot turn it into an int. */
  numberUnknown?: boolean;
  /** True when the text that a user sees is not known. Then a program cannot show it. */
  labelUnknown?: boolean;
}

export interface EnumInfo {
  name: string;
  elements: EnumElement[];
  /** Values of an extensible enum can only be compared with == and != (conformance pN24). */
  extensible: boolean;
  /** The file of an enum of the project. */
  file?: string;
}

function known(name: string, elements: Record<string, number>, options: { labels?: Record<string, string>; extensible?: boolean } = {}): EnumInfo {
  return {
    name,
    extensible: options.extensible ?? false,
    elements: Object.entries(elements).map(([element, value]) => ({ name: element, label: options.labels?.[element] ?? element, value })),
  };
}

/**
 * Names and numbers come from the metadata of a real environment: the OData client in github.com/NathanClouseAX/VS2022FO_OData (November 2022),
 * without the elements for single countries. It has no labels, so a program can compare these values and read their names, but not show their labels.
 */
function real(name: string, elements: Record<string, number>): EnumInfo {
  const info = known(name, elements);
  return { ...info, elements: info.elements.map((e) => ({ ...e, labelUnknown: true })) };
}

/** Only the names are known. The numbers inside the engine count from 0 and never reach a program. */
function names(name: string, elements: string[], confirmed: Record<string, number> = {}): EnumInfo {
  const numbers = new Set(Object.values(confirmed));
  let next = 0;
  return {
    name,
    extensible: false,
    elements: elements.map((element) => {
      if (element in confirmed) return { name: element, label: element, value: confirmed[element] };
      while (numbers.has(next)) next++;
      return { name: element, label: element, value: next++, numberUnknown: true };
    }),
  };
}

export const SYSTEM_ENUMS: EnumInfo[] = [
  known('NoYes', { No: 0, Yes: 1 }),
  // The list is in the reference. Only the number of Error is confirmed (conformance pH09).
  names(
    'Exception',
    ['Info', 'Warning', 'Deadlock', 'Error', 'Internal', 'Break', 'DDEerror', 'Sequence', 'Numeric', 'CLRError', 'CodeAccessSecurity',
      'UpdateConflict', 'UpdateConflictNotRecovered', 'DuplicateKeyException', 'DuplicateKeyExceptionNotRecovered', 'Timeout'],
    { Error: 3 },
  ),
  names('Types', ['String', 'Integer', 'Int64', 'Real', 'Date', 'UtcDateTime', 'Enum', 'Guid', 'Container', 'Class', 'Record', 'AnyType', 'UserType']),
  names('DialogButton', ['Ok', 'Cancel', 'Yes', 'No']),
  names('ABC', ['A', 'B', 'C']),
  // Conformance pC24 confirms one number of each of the next four.
  names('DateDay', ['None', 'Digits1or2', 'Digits2'], { Digits2: 2 }),
  names('DateMonth', ['None', 'Digits1or2', 'Digits2', 'Short', 'Long'], { Digits2: 2 }),
  names('DateYear', ['None', 'Digits2', 'Digits4'], { Digits4: 4 }),
  // Dot: the handbook of AX 2012 shows date2str(xppDate, 321, 2, 2, 2, 2, 4) as 1988.07.20.
  names('DateSeparator', ['None', 'Space', 'Dot', 'Hyphen', 'Slash'], { Dot: 2, Hyphen: 3 }),
  names('DateFlags', ['None', 'FormatAll']),
  names('TimeSeparator', ['Auto', 'Colon', 'Dot', 'Space']),
  names('TimeFormat', ['Auto', 'AMPM', 'Hour24']),
  // These numbers are in the reference, on the page of num2Str.
  known('DecimalSeparator', { Dot: 1, Comma: 2, Auto: 99 }),
  known('ThousandSeparator', { None: 0, Dot: 1, Comma: 2, Apostrophe: 3, Space: 4, Auto: 99 }),
  // Conformance pN20 to pN24.
  known('SalesStatus', { Backorder: 1, Delivered: 2, Invoiced: 3, Canceled: 4 }, { labels: { Backorder: 'Open order' }, extensible: true }),
  // The playground knows only this zone. All dates with time are in it.
  names('Timezone', ['GMTCOORDINATEDUNIVERSALTIME']),
  names('PurchStatus', ['Backorder', 'Received', 'Invoiced', 'Canceled']),
  // Conformance pM17: CurrentMth is 1 and the empty value is another one.
  known('NetCurrent', { Net: 0, CurrentMth: 1 }),
  // The first element is the empty value of a field. The other numbers are not confirmed.
  names('CustVendorBlocked', ['No', 'Invoice', 'All']),
  real('LedgerTransType', {
    None: 0, Transfer: 1, Sales: 2, Purch: 3, Invent: 4, Production: 5, Project: 6, Interest: 7, Cust: 8, ExchAdjustment: 9, SummedUp: 10, Payroll: 11, FixedAssets: 12, CollectionLetter: 13,
    Vend: 14, Payment: 15, Tax: 16, Bank: 17, Conversion: 18, BillOfExchange: 19, PromissoryNote: 20, Cost: 21, Work: 22, Fee: 23, Settlement: 24, Allocation: 25, Elimination: 26, CashDiscount: 27,
    OverUnder: 28, PennyDifference: 29, CrossCompanySettlement: 30, PurchReq: 31, PurchAdvanceApplication: 33, ConversionReporting: 34, WriteOff: 35, GeneralJournal: 36,
  }),
  real('LedgerJournalACType', { Ledger: 0, Cust: 1, Vend: 2, Project: 3, FixedAssets: 5, Bank: 6 }),
  real('LedgerJournalType', {
    Daily: 0, Periodic: 1, PurchaseLedger: 2, Approval: 3, Payment: 4, Allocation: 6, CustPayment: 7, Cost: 8, VendInvoiceRegister: 10, VendInvoicePool: 11, Assets: 13, AssetBudgets: 14, Elimination: 25, Budget: 26,
  }),
  names('ItemType', ['Item', 'BOM', 'Service']),
  names('SortOrder', ['Ascending', 'Descending']),
  names('JoinMode', ['InnerJoin', 'OuterJoin', 'ExistsJoin', 'NoExistsJoin']),
  // Microsoft's page about SysDa, and the code of github.com/milnet92/MXTXppInterpreter.
  names('SysDaJoinKind', ['InnerJoin', 'OuterJoin', 'ExistsJoin', 'NotExistsJoin']),
  names('SysDaFirstOnlyHint', ['None', 'FirstOnly1', 'FirstOnly10', 'FirstOnly100', 'FirstOnly1000']),
  names('QueryFetchMode', ['One2One', 'One2Many']),
  names('Uncheck', ['XDS', 'TableSecurityPermission']),
  // The numbers are in the reference.
  known('IO_Status', { Ok: 0, IllegalFileFormat: 1, FileTooShort: 2, NoMemory: 3, FileProtected: 4, InternalError: 5, WriteError: 6, SqlSyntax: 7, ErrorOpen: 8 }),
  names('OrderMode', ['OrderBy', 'GroupBy']),
  names('SelectionField', ['Database', 'Sum', 'Avg', 'Max', 'Min', 'Count']),
  names('MenuItemType', ['Display', 'Output', 'Action']),
  names('DataEventType', [
    'InitializingRecord', 'InitializedRecord', 'Inserting', 'Inserted', 'Updating', 'Updated', 'Deleting', 'Deleted', 'ValidatingWrite', 'ValidatedWrite',
    'ValidatingField', 'ValidatedField', 'ValidatingDelete', 'ValidatedDelete', 'ModifyingField', 'ModifiedField',
  ]),
  names('SysOperationExecutionMode', ['Synchronous', 'Asynchronous', 'ReliableAsynchronous', 'ScheduledBatch']),
  names('SysOperationStartResult', ['Started', 'Canceled', 'ValidationFailed', 'AlreadyScheduled', 'NothingToDo']),
  names('ValidTimeStateUpdate', ['Correction', 'CreateNewTimePeriod', 'EffectiveBased']),
  names('ConcurrencyModel', ['Auto', 'Optimistic', 'Pessimistic', 'RepeatableRead']),
  // The list is in the reference, on the page of intvMax.
  names('IntvScale', ['None', 'YearMonthDay', 'YearMonth', 'Year', 'MonthDay', 'Month', 'Day', 'YearQuarter', 'Quarter', 'YearWeek', 'Week', 'WeekDay']),
];

export const SYSTEM_ENUM = Object.fromEntries(
  SYSTEM_ENUMS.map((e) => [e.name, Object.fromEntries(e.elements.map((x) => [x.name, x.value]))]),
) as Record<string, Record<string, number>>;

export function findElement(info: EnumInfo, name: string): EnumElement | undefined {
  const key = name.toLowerCase();
  return info.elements.find((e) => e.name.toLowerCase() === key);
}

// ---- enum files

/** What an enum file holds. The name of the enum is the name of the file. */
export interface EnumFile {
  extensible: boolean;
  elements: { name: string; label: string; value: number }[];
}

/** One element per line, so that line 2 of the text is the first element. */
export function writeEnumFile(file: EnumFile): string {
  const rows = file.elements.map((e) => JSON.stringify({ name: e.name, label: e.label, value: e.value }));
  return `{"extensible":${file.extensible},"elements":[\n${rows.join(',\n')}\n]}\n`;
}

export function readEnumFile(text: string): EnumFile | undefined {
  try {
    const data = JSON.parse(text) as Partial<EnumFile>;
    if (!Array.isArray(data.elements)) return undefined;
    return {
      extensible: data.extensible === true,
      elements: data.elements.map((e) => ({ name: String(e.name ?? ''), label: String(e.label ?? ''), value: Number(e.value) })),
    };
  } catch {
    return undefined;
  }
}

/** Reads an enum file and reports what is wrong with its elements. */
export function parseEnum(file: SourceFile, bag: DiagnosticBag): EnumInfo {
  const data = readEnumFile(file.text);
  const info: EnumInfo = { name: file.name, elements: [], extensible: data?.extensible ?? false, file: file.id };
  if (!data) {
    bag.add('syntax', 'This enum file is damaged. Its text is not the list of elements that belongs here.', 0, 1);
    return info;
  }
  const taken = new Set<string>();
  const numbers = new Set<number>();
  data.elements.forEach((e, i) => {
    const start = bag.starts[i + 1] ?? 0;
    const end = (bag.starts[i + 2] ?? file.text.length) - 1;
    const report = (message: string): void => bag.add('name', message, start, end);
    if (!/^[A-Za-z_]\w*$/.test(e.name)) return report(e.name ? `${e.name} cannot be the name of an element. Use letters, digits and _.` : 'This element has no name.');
    if (taken.has(e.name.toLowerCase())) return report(`There are two elements with the name ${e.name}.`);
    // The reference reserves 255.
    if (!Number.isInteger(e.value) || e.value < 0 || e.value > 254) return report(`The value of ${e.name} must be a whole number from 0 to 254.`);
    if (numbers.has(e.value)) return report(`Two elements have the value ${e.value}.`);
    taken.add(e.name.toLowerCase());
    numbers.add(e.value);
    info.elements.push({ name: e.name, label: e.label || e.name, value: e.value });
  });
  return info;
}
