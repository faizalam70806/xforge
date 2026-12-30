// The practice tables that are always there: small versions of ten well-known tables, and DirPartyTable for the names of customers and vendors.
// Only the names of the tables and fields come from Dynamics 365. The code here is written for the playground.

import type { SourceFile } from '../source.ts';
import { writeTableFile, type FieldDesign, type TableDesign } from '../tables.ts';

/** Name, type, label. A ! behind the type marks a field that needs a value. */
type FieldText = [name: string, type: string, label: string];

export interface Practice {
  name: string;
  label: string;
  fields: FieldText[];
  /** Name of the index, then its fields. */
  index: string[];
  /** Two rows can have the same key. */
  repeats?: boolean;
  /** Parameters of find and exist: the fields of the index with their names. */
  keys: [field: string, parameter: string][];
  code?: string;
  company?: boolean;
  stamps?: boolean;
}

const LIST: Practice[] = [
  {
    name: 'CustGroup', label: 'Customer groups', index: ['GroupIdx', 'CustGroup'], keys: [['CustGroup', '_custGroup']],
    fields: [
      ['CustGroup', 'CustGroupId!', 'Customer group'], ['Name', 'Description', 'Description'], ['PaymTermId', 'PaymTermId', 'Terms of payment'],
      ['ClearingPeriod', 'PaymTermId', 'Settle period'], ['CustWriteOffRefRecId', 'RefRecId', 'Write-off reason'],
    ],
  },
  {
    name: 'PaymTerm', label: 'Terms of payment', index: ['TermIdx', 'PaymTermId'], keys: [['PaymTermId', '_paymTermId']],
    fields: [
      ['PaymTermId', 'PaymTermId!', 'Terms of payment'], ['Description', 'Description', 'Description'], ['NumOfDays', 'int', 'Days'], ['NumOfMonths', 'int', 'Months'],
      ['PaymMethod', 'NetCurrent', 'Payment method'], ['PaymSched', 'str 10', 'Payment schedule'],
    ],
  },
  {
    name: 'PaymSched', label: 'Payment schedules', index: ['NameIdx', 'Name'], keys: [['Name', '_name']],
    fields: [['Name', 'str 10!', 'Payment schedule'], ['Description', 'Description', 'Description'], ['LowestAmount', 'AmountCur', 'Minimum'], ['NumOfPayment', 'int', 'Payments']],
  },
  {
    name: 'CustTable', label: 'Customers', index: ['AccountIdx', 'AccountNum'], keys: [['AccountNum', '_accountNum']], stamps: true,
    fields: [
      ['AccountNum', 'CustAccount!', 'Customer account'], ['Party', 'RefRecId', 'Party'], ['CustGroup', 'CustGroupId!', 'Customer group'], ['Currency', 'CurrencyCode!', 'Currency'],
      ['PaymTermId', 'PaymTermId', 'Terms of payment'], ['CreditMax', 'AmountMST', 'Credit limit'], ['Blocked', 'CustVendorBlocked', 'On hold'],
    ],
    code: `
    public Name name()
    {
        return DirPartyTable::findRec(this.Party).Name;
    }
`,
  },
  {
    name: 'VendTable', label: 'Vendors', index: ['AccountIdx', 'AccountNum'], keys: [['AccountNum', '_accountNum']], stamps: true,
    fields: [
      ['AccountNum', 'VendAccount!', 'Vendor account'], ['Party', 'RefRecId', 'Party'], ['VendGroup', 'VendGroupId!', 'Vendor group'], ['Currency', 'CurrencyCode!', 'Currency'],
      ['PaymTermId', 'PaymTermId', 'Terms of payment'], ['CreditMax', 'AmountMST', 'Credit limit'], ['Blocked', 'CustVendorBlocked', 'On hold'],
    ],
    code: `
    public Name name()
    {
        return DirPartyTable::findRec(this.Party).Name;
    }
`,
  },
  {
    name: 'InventTable', label: 'Items', index: ['ItemIdx', 'ItemId'], keys: [['ItemId', '_itemId']],
    fields: [['ItemId', 'ItemId!', 'Item number'], ['NameAlias', 'str 20', 'Search name'], ['ItemType', 'ItemType', 'Item type'], ['NetWeight', 'real', 'Net weight']],
  },
  {
    name: 'SalesTable', label: 'Sales orders', index: ['SalesIdx', 'SalesId'], keys: [['SalesId', '_salesId']], stamps: true,
    fields: [
      ['SalesId', 'SalesId!', 'Sales order'], ['SalesName', 'Name', 'Name'], ['CustAccount', 'CustAccount!', 'Customer account'], ['InvoiceAccount', 'CustAccount!', 'Invoice account'],
      ['CustGroup', 'CustGroupId', 'Customer group'], ['CurrencyCode', 'CurrencyCode!', 'Currency'], ['Payment', 'PaymTermId', 'Terms of payment'],
      ['SalesStatus', 'SalesStatus', 'Status'], ['DeliveryDate', 'date', 'Requested receipt date'],
    ],
    code: `
    public void initFromCustTable(CustTable _account = CustTable::find(this.CustAccount))
    {
        this.SalesName = _account.name();
        this.InvoiceAccount = _account.AccountNum;
        this.CustGroup = _account.CustGroup;
        this.CurrencyCode = _account.Currency;
        this.Payment = _account.PaymTermId;
    }
`,
  },
  {
    name: 'SalesLine', label: 'Sales order lines', index: ['SalesLineIdx', 'SalesId', 'LineNum'], keys: [['SalesId', '_salesId'], ['LineNum', '_lineNum']],
    fields: [
      ['SalesId', 'SalesId!', 'Sales order'], ['LineNum', 'LineNum', 'Line number'], ['ItemId', 'ItemId', 'Item number'], ['Name', 'str 60', 'Text'], ['SalesQty', 'SalesQty', 'Quantity'],
      ['SalesPrice', 'Price', 'Unit price'], ['LineAmount', 'AmountCur', 'Net amount'], ['CurrencyCode', 'CurrencyCode', 'Currency'], ['CustAccount', 'CustAccount', 'Customer account'],
      ['SalesStatus', 'SalesStatus', 'Status'],
    ],
    code: `
    public SalesTable salesTable()
    {
        return SalesTable::find(this.SalesId);
    }

    public void initFromSalesTable(SalesTable _order)
    {
        this.SalesId = _order.SalesId;
        this.CurrencyCode = _order.CurrencyCode;
        this.CustAccount = _order.CustAccount;
        this.SalesStatus = _order.SalesStatus;
    }

    /** Quantity times unit price, without discounts and charges. */
    public AmountCur calcLineAmount(SalesQty _qty = this.SalesQty)
    {
        return _qty * this.SalesPrice;
    }
`,
  },
  {
    name: 'PurchTable', label: 'Purchase orders', index: ['PurchIdx', 'PurchId'], keys: [['PurchId', '_purchId']], stamps: true,
    fields: [
      ['PurchId', 'PurchId!', 'Purchase order'], ['PurchName', 'Name', 'Name'], ['OrderAccount', 'VendAccount!', 'Vendor account'], ['InvoiceAccount', 'VendAccount!', 'Invoice account'],
      ['VendGroup', 'VendGroupId', 'Vendor group'], ['CurrencyCode', 'CurrencyCode!', 'Currency'], ['Payment', 'PaymTermId', 'Terms of payment'],
      ['PurchStatus', 'PurchStatus', 'Status'], ['DeliveryDate', 'date', 'Requested receipt date'],
    ],
    code: `
    public void initFromVendTable(VendTable _account = VendTable::find(this.OrderAccount))
    {
        this.PurchName = _account.name();
        this.InvoiceAccount = _account.AccountNum;
        this.VendGroup = _account.VendGroup;
        this.CurrencyCode = _account.Currency;
        this.Payment = _account.PaymTermId;
    }
`,
  },
  {
    name: 'PurchLine', label: 'Purchase order lines', index: ['PurchLineIdx', 'PurchId', 'LineNumber'], keys: [['PurchId', '_purchId'], ['LineNumber', '_lineNumber']],
    fields: [
      ['PurchId', 'PurchId!', 'Purchase order'], ['LineNumber', 'int64', 'Line number'], ['ItemId', 'ItemId', 'Item number'], ['Name', 'str 60', 'Text'], ['PurchQty', 'PurchQty', 'Quantity'],
      ['PurchPrice', 'Price', 'Unit price'], ['LineAmount', 'AmountCur', 'Net amount'], ['CurrencyCode', 'CurrencyCode', 'Currency'], ['VendAccount', 'VendAccount', 'Vendor account'],
      ['PurchStatus', 'PurchStatus', 'Status'],
    ],
    code: `
    public PurchTable purchTable()
    {
        return PurchTable::find(this.PurchId);
    }

    public void initFromPurchTable(PurchTable _order)
    {
        this.PurchId = _order.PurchId;
        this.CurrencyCode = _order.CurrencyCode;
        this.VendAccount = _order.OrderAccount;
        this.PurchStatus = _order.PurchStatus;
    }

    /** Quantity times unit price, without discounts and charges. */
    public AmountCur calcLineAmount(PurchQty _qty = this.PurchQty)
    {
        return _qty * this.PurchPrice;
    }
`,
  },
  {
    name: 'DirPartyTable', label: 'Parties', index: ['PartyNumberIdx', 'PartyNumber'], keys: [], company: false,
    fields: [['PartyNumber', 'str 20!', 'Party ID'], ['Name', 'Name', 'Name'], ['NameAlias', 'str 20', 'Search name'], ['InstanceRelationType', 'int64', 'Type of the party']],
    code: `    public static DirPartyTable findRec(RefRecId _recId, boolean _forUpdate = false)
    {
        DirPartyTable party;

        party.selectForUpdate(_forUpdate);
        if (_recId)
        {
            select firstonly party
                where party.RecId == _recId;
        }
        return party;
    }
`,
  },
];

LIST.push(
  {
    name: 'DataArea', label: 'Companies', index: ['IdIdx', 'Id'], keys: [], company: false,
    fields: [['Id', 'str 4!', 'Company'], ['Name', 'Name', 'Name']],
  },
  {
    name: 'CompanyInfo', label: 'Legal entities', index: ['DataAreaIdx', 'DataArea'], keys: [], company: false,
    fields: [['DataArea', 'str 4!', 'Company'], ['Name', 'Name', 'Name']],
    code: `    public static CompanyInfo find(boolean _forUpdate = false)
    {
        return CompanyInfo::findDataArea(curExt(), _forUpdate);
    }

    /** The RecId of the company that the program works in. */
    public static RefRecId current()
    {
        return CompanyInfo::find().RecId;
    }

    public static CompanyInfo findRecId(RefRecId _recId, boolean _forUpdate = false)
    {
        CompanyInfo companyInfo;

        companyInfo.selectForUpdate(_forUpdate);
        select firstonly companyInfo
            where companyInfo.RecId == _recId;
        return companyInfo;
    }

    public static CompanyInfo findDataArea(str 4 _dataArea, boolean _forUpdate = false)
    {
        CompanyInfo companyInfo;

        companyInfo.selectForUpdate(_forUpdate);
        select firstonly companyInfo
            where companyInfo.DataArea == _dataArea;
        return companyInfo;
    }
`,
  },
);

const small = (name: string): string => name[0].toLowerCase() + name.slice(1);

/** find and exist, with the fields of the unique index as parameters. */
function finders({ name, fields, keys }: Practice): string {
  if (!keys.length) return '';
  const typeOf = (field: string): string => fields.find(([f]) => f === field)![1].replace('!', '');
  const params = keys.map(([field, parameter]) => `${typeOf(field)} ${parameter}`).join(', ');
  const given = keys.map(([, parameter]) => parameter);
  const where = keys.map(([field, parameter]) => `${small(name)}.${field} == ${parameter}`).join('\n                    && ');
  return `    public static ${name} find(${params}, boolean _forUpdate = false)
    {
        ${name} ${small(name)};

        ${small(name)}.selectForUpdate(_forUpdate);
        if (${given.join(' && ')})
        {
            select firstonly ${small(name)}
                where ${where};
        }
        return ${small(name)};
    }

    public static boolean exist(${params})
    {
        return ${name}::find(${given.join(', ')}).RecId != 0;
    }
`;
}

const NOTHING: TableDesign = { label: '', type: 'Regular', company: false, created: false, modified: false, fields: [], indexes: [] };

function file(name: string, code: string, design: TableDesign): SourceFile {
  return { id: `practice:${name}`, name, kind: 'table', text: writeTableFile(code, design) };
}

/** The file of a practice table, as if somebody had written it. */
export function practiceFile(t: Practice): SourceFile {
  const fields = t.fields.map(([name, type, label]): FieldDesign => ({ name, type: type.replace('!', ''), label, mandatory: type.endsWith('!') }));
  const [index, ...on] = t.index;
  const code = `public class ${t.name} extends common\n{\n${finders(t)}${t.code ?? ''}}\n`;
  return file(t.name, code, {
    label: t.label, type: 'Regular', company: t.company !== false, created: t.stamps === true, modified: t.stamps === true, fields, indexes: [{ name: index, fields: on, unique: !t.repeats }],
  });
}

/** Common is the type of a record of any table. It stands here too, so that the engine knows one kind of table only. */
export const PRACTICE_TABLES: SourceFile[] = [
  file('Common', '', { ...NOTHING, label: 'Common' }),
  ...LIST.map(practiceFile),
];

export const PRACTICE_NAMES = LIST.map((t) => t.name);

/** Conformance pM24 shows this for CustGroup. For the other tables it is not confirmed. */
export const CACHED = new Set(['CustGroup']);
