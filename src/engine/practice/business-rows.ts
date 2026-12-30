// The rows of the business tables. All names and numbers are made up, and they fit to the orders in rows.ts.
// Invoices of customers are positive and payments negative, for vendors it is the other way round.

import { dayNumber, DAY_SECONDS } from '../dates.ts';
import { FIRST_RECID, type StoredData, type StoredTable } from '../data/store.ts';
import { decFromNumber } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import type { Value } from '../runtime.ts';
import { readDesign, splitTableFile, SYSTEM_FIELDS, type TableDesign } from '../tables.ts';
import { typeKey } from '../types.ts';
import { BUSINESS_TABLES } from './business.ts';
import { keyOf } from './rows.ts';

type Cell = string | number;
type Row = Record<string, Cell>;

const company = (row: Row, dataAreaId = 'dat'): Row => ({ dataAreaId, ...row });
const round = (n: number): number => Math.round(n * 100) / 100;
/** Euros for 100 units of the currency. */
const RATES: Record<string, number> = { EUR: 100, USD: 92 };

const DIMS: Row[] = [
  { inventDimId: 'AllBlank' },
  { inventDimId: 'D000001', InventSiteId: '1', InventLocationId: '11' },
  { inventDimId: 'D000002', InventSiteId: '1', InventLocationId: '12' },
  { inventDimId: 'D000003', InventSiteId: '2', InventLocationId: '21' },
  { inventDimId: 'D000004', InventSiteId: '1', InventLocationId: '11', wMSLocationId: 'A-01-1' },
  { inventDimId: 'D000005', InventSiteId: '1', InventLocationId: '11', wMSLocationId: 'A-02-3' },
];
/** Item, dimension, posted, reserved, on order from vendors, value of one piece. */
const STOCK: [string, string, number, number, number, number][] = [
  ['A100', 'D000001', 6, 1, 0, 252], ['A100', 'D000003', 2, 0, 0, 252], ['A110', 'D000001', 4, 3, 0, 414], ['A200', 'D000001', 30, 5, 50, 27.3], ['A200', 'D000002', 12, 0, 0, 27.3],
  ['A210', 'D000001', 45, 20, 0, 11.97], ['A210', 'D000003', 15, 15, 0, 11.97], ['A220', 'D000002', 8, 0, 50, 19.2], ['A300', 'D000001', 0, 0, 15, 34.8],
];

/** Invoice, date, due, order, customer, name, group, terms, currency, lines: item, text, quantity, price. */
const INVOICES: [string, string, string, string, string, string, string, string, string, [string, string, number, number][]][] = [
  ['CI-0001', '2025-10-15', '2025-11-14', '', 'C0003', 'Greenfield Garden Supplies', '20', 'D30', 'EUR', [['', 'Set-up of the shop', 1, 1200]]],
  ['CI-0002', '2025-11-20', '2025-12-20', '', 'C0001', 'Harbour Bikes', '10', 'D30', 'EUR', [['', 'Workshop day', 1, 260], ['S100', 'Repair hour', 1, 40]]],
  ['CI-0003', '2025-12-12', '2026-01-11', '', 'C0007', 'Kestrel Outdoor', '30', 'D30', 'USD', [['', 'Rent of a stand', 3, 150]]],
  ['CI-0004', '2026-01-12', '2026-02-11', 'SO-1001', 'C0001', 'Harbour Bikes', '10', 'D30', 'EUR', [['A100', 'City bike', 2, 420], ['A200', 'Helmet', 2, 45.5]]],
  ['CI-0005', '2026-01-20', '2026-02-19', 'SO-1002', 'C0003', 'Greenfield Garden Supplies', '20', 'D30', 'EUR', [['A220', 'Rain cape', 25, 32], ['S200', 'Delivery', 1, 9.5]]],
  ['CI-0006', '2026-02-10', '2026-02-20', '', 'C0006', 'Blue Door Books', '30', 'D10', 'EUR', [['', 'Gift wrapping', 1, 75.25]]],
];
/** Code, name, next number, format, continuous. */
const SEQUENCES: [string, string, number, string, string][] = [
  ['Cust', 'Customer accounts', 10, 'C####', 'No'], ['Sales', 'Sales orders', 1009, 'SO-####', 'No'], ['Purch', 'Purchase orders', 2005, 'PO-####', 'No'],
  ['CustInv', 'Customer invoices', 7, 'CI-####', 'Yes'], ['GenJrn', 'Journals', 4, 'J-#####', 'Yes'],
];
const total = (lines: [string, string, number, number][]): number => round(lines.reduce((sum, [, , qty, price]) => sum + qty * price, 0));

/** Account, date, voucher, invoice, text, type, currency, amount, settled, due, closed. */
type Trans = [string, string, string, string, string, string, string, number, number, string, string];
const trans = ([AccountNum, TransDate, Voucher, Invoice, Txt, TransType, CurrencyCode, AmountCur, SettleAmountCur, DueDate, Closed]: Trans): Row => {
  const mst = (n: number): number => round((n * RATES[CurrencyCode]) / 100);
  return company({ AccountNum, TransDate, Voucher, Invoice, Txt, TransType, CurrencyCode, ExchRate: RATES[CurrencyCode], AmountCur, AmountMST: mst(AmountCur), SettleAmountCur, SettleAmountMST: mst(SettleAmountCur), DueDate, Closed });
};
/** What is paid of each customer invoice, and when that closed it. */
const PAID: Record<string, [number, string]> = { 'CI-0001': [1200, '2025-11-14'], 'CI-0002': [100, ''], 'CI-0003': [450, '2026-02-20'] };

const ROWS: Record<string, Row[]> = {
  InventDim: [...DIMS.map((d) => company(d)), company(DIMS[0], 'nord'), company(DIMS[1], 'nord')],
  InventSum: STOCK.map(([ItemId, InventDimId, qty, reserved, ordered, cost]) => {
    const { InventSiteId, InventLocationId } = DIMS.find((d) => d.inventDimId === InventDimId)!;
    return company({
      ItemId, InventDimId, InventSiteId, InventLocationId, PostedQty: qty, PostedValue: round(qty * cost), PhysicalInvent: qty, ReservPhysical: reserved, AvailPhysical: qty - reserved, Ordered: ordered,
      AvailOrdered: qty - reserved + ordered,
    });
  }),
  CustTrans: [
    ...INVOICES.map(([id, date, due, , account, , , , currency, lines]) => trans([account, date, `V-${id}`, id, lines[0][1], 'Sales', currency, total(lines), PAID[id]?.[0] ?? 0, due, PAID[id]?.[1] ?? ''])),
    trans(['C0003', '2025-11-14', 'V-CP-0001', '', 'Payment', 'Payment', 'EUR', -1200, -1200, '2025-11-14', '2025-11-14']),
    trans(['C0001', '2025-12-30', 'V-CP-0002', '', 'Part payment', 'Payment', 'EUR', -100, -100, '2025-12-30', '2025-12-30']),
    trans(['C0007', '2026-02-20', 'V-CP-0003', '', 'Payment', 'Payment', 'USD', -450, -450, '2026-02-20', '2026-02-20']),
    trans(['C0002', '2026-02-25', 'V-CP-0004', '', 'Payment in advance', 'Payment', 'EUR', -50, 0, '2026-02-25', '']),
  ],
  VendTrans: [
    trans(['V002', '2025-12-01', 'V-VI-0001', 'CL-881', 'Lamps', 'Purch', 'EUR', -240, -240, '2025-12-11', '2025-12-11']),
    trans(['V002', '2025-12-11', 'V-VP-0001', '', 'Payment', 'Payment', 'EUR', 240, 240, '2025-12-11', '2025-12-11']),
    trans(['V001', '2026-01-05', 'V-VI-0002', 'SF-5521', 'Order PO-2001', 'Purch', 'EUR', -2916, -1000, '2026-02-04', '']),
    trans(['V003', '2026-01-15', 'V-VI-0003', 'TT-17', 'Samples', 'Purch', 'USD', -510, 0, '2026-03-16', '']),
    trans(['V001', '2026-02-03', 'V-VP-0002', '', 'Part payment', 'Payment', 'EUR', 1000, 1000, '2026-02-03', '2026-02-03']),
    trans(['V004', '2026-02-12', 'V-VI-0004', 'QC-3009', 'Parcels', 'Purch', 'EUR', -38, 0, '2026-02-12', '']),
    trans(['V005', '2026-02-20', 'V-VI-0005', 'GT-77', 'Tools', 'Purch', 'EUR', -120.5, 0, '2026-03-22', '']),
  ],
  CustInvoiceJour: INVOICES.map(([InvoiceId, InvoiceDate, DueDate, SalesId, account, InvoicingName, CustGroup, Payment, CurrencyCode, lines]) => company({
    InvoiceId, InvoiceDate, DueDate, SalesId, OrderAccount: account, InvoiceAccount: account, InvoicingName, CustGroup, Payment, CurrencyCode, Qty: lines.reduce((n, [, , qty]) => n + qty, 0),
    SalesBalance: total(lines), InvoiceAmount: total(lines), InvoiceAmountMST: round((total(lines) * RATES[CurrencyCode]) / 100), LedgerVoucher: `V-${InvoiceId}`,
  })),
  CustInvoiceTrans: INVOICES.flatMap(([InvoiceId, InvoiceDate, , SalesId, , , , , CurrencyCode, lines]) => lines.map(([ItemId, Name, Qty, SalesPrice], i) => company({
    InvoiceId, InvoiceDate, LineNum: i + 1, SalesId, ItemId, Name, InventDimId: ItemId.startsWith('A') ? 'D000001' : '', Qty, SalesPrice, LineAmount: round(Qty * SalesPrice), CurrencyCode,
  }))),
  NumberSequenceTable: SEQUENCES.map(([NumberSequence, Txt, NextRec, Format, Continuous]) => company({ NumberSequence, Txt, Lowest: 1, Highest: 10 ** Format.replace(/[^#]/g, '').length - 1, NextRec, Format, Continuous, InUse: 'Yes' })),
  // The first three belong to the parameter tables.
  NumberSequenceReference: SEQUENCES.map(([code], i) => company({ NumberSequenceDatatype: i + 1, NumberSequenceId: `row:${code}` })),
  NumberSequenceList: [],
  CustParameters: [company({ Key: 0 })],
  SalesParameters: [company({ Key: 0 })],
  PurchParameters: [company({ Key: 0 })],
  // The company belongs to the rows of the project, so its RecId comes in withBusinessRows.
  Ledger: [
    { Name: 'dat', Description: 'Ledger of dat', AccountingCurrency: 'EUR', ReportingCurrency: 'EUR' },
    { Name: 'nord', Description: 'Ledger of nord', AccountingCurrency: 'EUR', ReportingCurrency: 'USD' },
  ],
  LedgerJournalTable: [
    company({ JournalNum: 'J-00001', JournalName: 'GenJrn', Name: 'Rent of January', JournalType: 'Daily', CurrencyCode: 'EUR', Posted: 'Yes', PostedDateTime: '2026-01-31', JournalTotalDebit: 850, JournalTotalCredit: 850, NumOfLines: 2 }),
    company({ JournalNum: 'J-00002', JournalName: 'GenJrn', Name: 'Costs of February', JournalType: 'Daily', CurrencyCode: 'EUR', Posted: 'No', JournalTotalDebit: 1010.4, JournalTotalCredit: 1010.4, NumOfLines: 4 }),
    company({ JournalNum: 'J-00003', JournalName: 'GenJrn', Name: 'Draft with a mistake', JournalType: 'Daily', CurrencyCode: 'EUR', Posted: 'No', JournalTotalDebit: 75, JournalTotalCredit: 57, NumOfLines: 2 }),
  ],
  // Journal, line, voucher, date, account, text, debit, credit. The numbers of the accounts are made up: 601 rent, 602 power, 110 bank.
  LedgerJournalTrans: ([
    ['J-00001', 1, 'GJ-0001', '2026-01-31', 601, 'Rent', 850, 0], ['J-00001', 2, 'GJ-0001', '2026-01-31', 110, 'Bank', 0, 850],
    ['J-00002', 1, 'GJ-0002', '2026-02-27', 601, 'Rent', 850, 0], ['J-00002', 2, 'GJ-0002', '2026-02-27', 110, 'Bank', 0, 850],
    ['J-00002', 3, 'GJ-0003', '2026-02-28', 602, 'Power', 160.4, 0], ['J-00002', 4, 'GJ-0003', '2026-02-28', 110, 'Bank', 0, 160.4],
    ['J-00003', 1, 'GJ-0004', '2026-02-28', 602, 'Power', 75, 0], ['J-00003', 2, 'GJ-0004', '2026-02-28', 110, 'Bank', 0, 57],
  ] as [string, number, string, string, number, string, number, number][]).map(([JournalNum, LineNum, Voucher, TransDate, LedgerDimension, Txt, AmountCurDebit, AmountCurCredit]) => company({
    JournalNum, LineNum, Voucher, TransDate, AccountType: 'Ledger', LedgerDimension, OffsetAccountType: 'Ledger', Txt, AmountCurDebit, AmountCurCredit, CurrencyCode: 'EUR', ExchRate: 100,
  })),
};

/** The RecIds that other rows name. */
const ids = new Map<string, bigint>();

/** An empty cell is the empty value of the type. */
function valueOf(cell: Cell | undefined, key: string): Value {
  const [type, detail] = key.split(':');
  const day = (): number => dayNumber(...(String(cell).split('-').map(Number) as [number, number, number]))!;
  if (type === 'enum') return cell === undefined ? 0 : SYSTEM_ENUM[detail][cell];
  if (type === 'date') return cell ? day() : 0;
  if (type === 'utcdatetime') return cell ? day() * DAY_SECONDS + 17 * 3600 : 0;
  if (type === 'int64') return ids.get(cell as string) ?? BigInt(cell ?? 0);
  if (type === 'real') return decFromNumber(Number(cell ?? 0));
  return cell ?? (type === 'str' ? '' : 0);
}

/** Their RecIds stay the same in each run, below those that a project gives. */
const FIRST = FIRST_RECID - 1000n;
let made: Record<string, StoredTable> | undefined;

function businessRows(): Record<string, StoredTable> {
  let next = FIRST;
  const seen = (row: Row, id: bigint): bigint => {
    if (row.NumberSequence) ids.set(`row:${row.NumberSequence}`, id);
    return id;
  };
  return (made ??= Object.fromEntries(BUSINESS_TABLES.map((file) => {
    const design: TableDesign = readDesign(splitTableFile(file.text).design)!;
    const types = design.fields.map((f) => keyOf(f.type));
    return [file.name.toLowerCase(), {
      fields: [...SYSTEM_FIELDS.map((f) => f.name), ...design.fields.map((f) => f.name)],
      types: [...SYSTEM_FIELDS.map((f) => typeKey(f.type)), ...types],
      rows: ROWS[file.name].map((row): Value[] => [seen(row, next++), 0, row.dataAreaId ?? '', 1, 0, '', 0, '', ...design.fields.map((f, i) => valueOf(row[f.name], types[i]))]),
    }];
  })));
}

/** Adds the rows of the business tables that a program can use, unless the project has rows for them. */
export function withBusinessRows(data: StoredData, names: string[]): StoredData {
  const missing = names.map((n) => n.toLowerCase()).filter((key) => !(key in data.tables));
  if (!missing.length) return data;
  const rows = businessRows();
  const added = Object.fromEntries(missing.map((key) => [key, { ...rows[key], rows: rows[key].rows.map((r) => r.slice()) }]));
  const companies = data.tables.companyinfo;
  if (added.ledger && companies) {
    const [name, company, dataArea] = [added.ledger.fields.indexOf('Name'), added.ledger.fields.indexOf('PrimaryForLegalEntity'), companies.fields.indexOf('DataArea')];
    for (const row of added.ledger.rows) row[company] = companies.rows.find((r) => r[dataArea] === row[name])?.[0] ?? 0n;
  }
  return { ...data, tables: { ...data.tables, ...added } };
}
