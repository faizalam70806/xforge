// The rows of the practice tables. All names and numbers are made up.

import { dayNumber, DAY_SECONDS } from '../dates.ts';
import { FIRST_RECID, type StoredData, type StoredTable } from '../data/store.ts';
import { decFromNumber } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import type { Value } from '../runtime.ts';
import { readDesign, splitTableFile, SYSTEM_FIELDS } from '../tables.ts';
import { EXTENDED_TYPES, typeKey } from '../types.ts';
import { PRACTICE_TABLES } from './tables.ts';

type Cell = string | number;
type Lists = Record<string, Cell[][]>;

/** Customers and vendors: account, name, group, currency, terms, credit limit, on hold. */
const CUSTOMERS: Cell[][] = [
  ['C0001', 'Harbour Bikes', '10', 'EUR', 'D30', 5000, 'No'],
  ['C0002', 'Lumen Cafe', '10', 'EUR', 'D10', 1500, 'No'],
  ['C0003', 'Greenfield Garden Supplies', '20', 'EUR', 'D30', 20000, 'No'],
  ['C0004', 'Paper & Pine', '10', 'EUR', 'CASH', 0, 'No'],
  ['C0005', 'Old Mill Hotel', '20', 'EUR', 'D60', 12000, 'Invoice'],
  ['C0006', 'Blue Door Books', '30', 'EUR', 'D10', 800, 'No'],
  ['C0007', 'Kestrel Outdoor', '30', 'USD', 'D30', 9500, 'No'],
  ['C0008', 'Riverside School', '20', 'EUR', 'M1', 7500.5, 'No'],
  ['C0009', 'Copper Kettle', '10', 'USD', 'D30', 2500, 'All'],
  ['C0010', 'Maple Street Market', '', 'EUR', 'D10', 3000, 'No'],
];
const VENDORS: Cell[][] = [
  ['V001', 'Summit Frames', 'PARTS', 'EUR', 'D30', 0, 'No'],
  ['V002', 'Clearlight Lamps', 'GOODS', 'EUR', 'D10', 0, 'No'],
  ['V003', 'Tidewater Textiles', 'GOODS', 'USD', 'D60', 0, 'No'],
  ['V004', 'Quick Courier', 'SERV', 'EUR', 'CASH', 0, 'No'],
  ['V005', 'Granite Tools', 'PARTS', 'EUR', 'D30', 0, 'All'],
];
const ITEMS: Cell[][] = [
  ['A100', 'City bike', 'Item', 14.5], ['A110', 'Trail bike', 'Item', 13.2], ['A200', 'Helmet', 'Item', 0.35], ['A210', 'Lamp', 'Item', 0.12],
  ['A220', 'Rain cape', 'Item', 0.4], ['A300', 'Tool set', 'BOM', 1.8], ['S100', 'Repair hour', 'Service', 0], ['S200', 'Delivery', 'Service', 0],
];
const PRICES: Record<string, number> = { A100: 420, A110: 690, A200: 45.5, A210: 19.95, A220: 32, A300: 58, S100: 40, S200: 9.5 };

/** Order, customer, status, delivery date, then pairs of an item and a quantity. */
const SALES: Cell[][] = [
  ['SO-1001', 'C0001', 'Invoiced', '2026-01-12', 'A100', 2, 'A200', 2],
  ['SO-1002', 'C0003', 'Invoiced', '2026-01-20', 'A220', 25, 'S200', 1],
  ['SO-1003', 'C0002', 'Delivered', '2026-02-03', 'A210', 10],
  ['SO-1004', 'C0007', 'Backorder', '2026-02-16', 'A110', 3, 'A200', 3, 'A300', 1],
  ['SO-1005', 'C0001', 'Backorder', '2026-02-18', 'A100', 1, 'S100', 2],
  ['SO-1006', 'C0008', 'Backorder', '2026-03-02', 'A200', 40],
  ['SO-1007', 'C0006', 'Canceled', '2026-03-04', 'A210', 4, 'A220', 1],
  ['SO-1008', 'C0003', 'Backorder', '2026-03-09', 'A300', 12, 'A210', 30, 'S200', 1],
];
const PURCHASES: Cell[][] = [
  ['PO-2001', 'V001', 'Invoiced', '2026-01-05', 'A100', 5, 'A110', 4],
  ['PO-2002', 'V002', 'Received', '2026-01-28', 'A210', 60],
  ['PO-2003', 'V003', 'Backorder', '2026-02-25', 'A220', 50, 'A200', 50],
  ['PO-2004', 'V005', 'Backorder', '2026-03-11', 'A300', 15],
];

const FIRST: Lists = {
  CustGroup: [['10', 'Shops', 'D30', 'D10', 0], ['20', 'Large customers', 'D30', 'D30', 0], ['30', 'Online', 'D10', 'D10', 0], ['40', 'Public sector', 'D60', '', 0]],
  PaymTerm: [
    ['CASH', 'Pay at once', 0, 0, 'Net', ''], ['D10', '10 days', 10, 0, 'Net', ''], ['D30', '30 days', 30, 0, 'Net', ''], ['D60', '60 days in two parts', 60, 0, 'Net', 'TWO'],
    ['M1', 'End of next month', 0, 1, 'CurrentMth', ''],
  ],
  PaymSched: [['TWO', 'Two payments', 100, 2], ['FOUR', 'Four payments', 250.5, 4]],
  CustTable: CUSTOMERS, VendTable: VENDORS, InventTable: ITEMS, SalesTable: SALES, PurchTable: PURCHASES,
};
const SECOND: Lists = {
  CustGroup: [['10', 'Shops', 'D10', '', 0], ['90', 'Test group', 'D10', '', 0]],
  PaymTerm: [['D10', '10 days', 10, 0, 'Net', '']],
  PaymSched: [['TWO', 'Two payments', 50, 2]],
  CustTable: [['N0001', 'Fjord Kayaks', '10', 'NOK', 'D10', 4000, 'No'], ['N0002', 'Birch Bakery', '10', 'NOK', 'D10', 600, 'No']],
  VendTable: [['V001', 'Summit Frames North', 'PARTS', 'NOK', 'D10', 0, 'No']],
  InventTable: [ITEMS[0], ITEMS[2]],
  SalesTable: [['SO-1001', 'N0001', 'Backorder', '2026-02-10', 'A200', 6]],
  PurchTable: [['PO-2001', 'V001', 'Backorder', '2026-02-20', 'A100', 1]],
};

/** The companies of the practice rows. A program starts in the first one. */
export const COMPANIES = ['dat', 'nord'];
const COMPANY_NAMES = ['Summit Trading', 'Summit Trading North'];

export function keyOf(type: string): string {
  const [name, length] = type.split(' ');
  const extended = EXTENDED_TYPES[name.toLowerCase()];
  if (extended) return typeKey(extended);
  return length ? `${name}:${length}` : ['int', 'int64', 'real', 'date', 'utcdatetime', 'str'].includes(name) ? name : `enum:${name}`;
}

function valueOf(cell: Cell, key: string): Value {
  const [type, detail] = key.split(':');
  if (type === 'enum') return SYSTEM_ENUM[detail][cell];
  if (type === 'date') return dayOf(cell as string);
  if (type === 'int64') return BigInt(cell);
  return type === 'real' ? decFromNumber(cell as number) : cell;
}

function dayOf(text: string): number {
  const [year, month, day] = text.split('-').map(Number);
  return dayNumber(year, month, day)!;
}

/** The rows that a new project starts with, and that Reset brings back. */
export function practiceData(companies = COMPANIES): StoredData {
  let next = FIRST_RECID;
  const tables: Record<string, StoredTable> = {};
  const designs = new Map(PRACTICE_TABLES.map((f) => [f.name, readDesign(splitTableFile(f.text).design)!]));
  const types = new Map([...designs].map(([name, d]) => [name, d.fields.map((f) => keyOf(f.type))]));
  const add = (name: string, company: string, cells: Cell[], at = '2026-01-02'): bigint => {
    const design = designs.get(name)!;
    const own = types.get(name)!;
    const table = (tables[name.toLowerCase()] ??= {
      fields: [...SYSTEM_FIELDS.map((f) => f.name), ...design.fields.map((f) => f.name)],
      types: [...SYSTEM_FIELDS.map((f) => typeKey(f.type)), ...own],
      rows: [],
    });
    const id = next++;
    const time = design.created ? dayOf(at) * DAY_SECONDS + 9 * 3600 : 0;
    const by = design.created ? 'Admin' : '';
    table.rows.push([id, 0, design.company ? company : '', 1, time, by, time, by, ...cells.map((c, i) => valueOf(c, own[i]))]);
    return id;
  };

  [FIRST, SECOND].forEach((lists, c) => {
    const company = companies[c];
    for (const name of ['CustGroup', 'PaymTerm', 'PaymSched', 'InventTable']) for (const row of lists[name]) add(name, company, row);
    const groups = new Map<Cell, Cell[]>();
    for (const [table, letter] of [['CustTable', 'C'], ['VendTable', 'V']]) {
      for (const [account, name, ...rest] of lists[table]) {
        const party = add('DirPartyTable', '', [`P${c + 1}${letter}${String(account).slice(1)}`, name, String(name).slice(0, 20), 0]);
        add(table, company, [account, String(party), ...rest]);
        groups.set(account, [name, ...rest]);
      }
    }
    for (const [head, line] of [['SalesTable', 'SalesLine'], ['PurchTable', 'PurchLine']]) {
      for (const [id, account, status, day, ...parts] of lists[head]) {
        const [name, group, currency, terms] = groups.get(account)!;
        add(head, company, [id, name, account, account, group, currency, terms, status, day]);
        for (let i = 0; i < parts.length; i += 2) {
          const [item, count] = [String(parts[i]), Number(parts[i + 1])];
          // The vendor asks for less than the customer pays.
          const price = head === 'SalesTable' ? PRICES[item] : Math.round(PRICES[item] * 60) / 100;
          const text = String(ITEMS.find(([x]) => x === item)![1]);
          add(line, company, [id, i / 2 + 1, item, text, count, price, Math.round(price * count * 100) / 100, currency, account, status]);
        }
      }
    }
  });
  companies.forEach((id, i) => {
    add('DataArea', '', [id, COMPANY_NAMES[i]]);
    add('CompanyInfo', '', [id, COMPANY_NAMES[i]]);
  });
  return { nextRecId: next, tables };
}

/** Adds the practice tables that did not exist yet when a project got its rows. */
export function completeData(data: StoredData): StoredData {
  const all = practiceData();
  let { nextRecId } = data;
  const added = Object.entries(all.tables).filter(([key]) => !(key in data.tables)).map(([key, table]): [string, StoredTable] =>
    [key, { ...table, rows: table.rows.map((row) => [nextRecId++, ...row.slice(1)]) }]);
  return added.length ? { ...data, nextRecId, tables: { ...data.tables, ...Object.fromEntries(added) } } : data;
}
