// More practice tables: stock, invoices, open transactions and journals. A project has them only when its code names them.
// The names of the tables and fields come from Microsoft's Common Data Model (github.com/microsoft/CDM, CC BY 4.0), which has many more fields.
// The code and all rows are made up. Nothing here posts or books anything as Dynamics 365 does.

import type { SourceFile } from '../source.ts';
import { practiceFile, type Practice } from './tables.ts';

/** find by RecId, for tables whose rows have no number of their own. */
const byRecId = (name: string): string => `    public static ${name} find(RefRecId _recId, boolean _forUpdate = false)
    {
        ${name} trans;

        trans.selectForUpdate(_forUpdate);
        if (_recId)
        {
            select firstonly trans
                where trans.RecId == _recId;
        }
        return trans;
    }
`;

const transactions = (name: string, label: string, account: string, title: string): Practice => ({
  name, label, index: ['AccountDateIdx', 'AccountNum', 'TransDate'], repeats: true, keys: [],
  fields: [
    ['AccountNum', account, title], ['TransDate', 'TransDate', 'Date'], ['Voucher', 'Voucher', 'Voucher'], ['Invoice', 'InvoiceId', 'Invoice'], ['Txt', 'TransTxt', 'Description'],
    ['TransType', 'LedgerTransType', 'Transaction type'], ['CurrencyCode', 'CurrencyCode', 'Currency'], ['ExchRate', 'ExchRate', 'Exchange rate'],
    ['AmountCur', 'AmountCur', 'Amount in transaction currency'], ['AmountMST', 'AmountMST', 'Amount'], ['SettleAmountCur', 'AmountCur', 'Amount settled'],
    ['SettleAmountMST', 'AmountMST', 'Settled amount'], ['DueDate', 'DueDate', 'Due date'], ['Closed', 'TransDate', 'Closed'],
  ],
  code: byRecId(name),
});

/** The tables of parameters have many fields in Dynamics 365. Here they only lead to a number sequence. */
const parameters = (name: string, label: string, method: string, datatype: number): Practice => ({
  name, label, index: ['Key', 'Key'], keys: [], fields: [['Key', 'int', 'Key']],
  code: `    public static ${name} find(boolean _forUpdate = false)
    {
        ${name} parameters;

        parameters.selectForUpdate(_forUpdate);
        select firstonly parameters;
        return parameters;
    }

    public static NumberSequenceReference ${method}()
    {
        NumberSequenceReference reference;

        select firstonly reference
            where reference.NumberSequenceDatatype == ${datatype};
        return reference;
    }
`,
});

const DIMENSIONS = ['InventSiteId', 'InventLocationId', 'wMSLocationId', 'inventBatchId', 'inventSerialId', 'configId', 'InventSizeId', 'InventColorId', 'InventStyleId'];

const LIST: Practice[] = [
  {
    name: 'InventDim', label: 'Inventory dimensions', index: ['DimIdIdx', 'inventDimId'], keys: [['inventDimId', '_inventDimId']],
    fields: [
      ['inventDimId', 'InventDimId!', 'Dimension number'], ['InventSiteId', 'InventSiteId', 'Site'], ['InventLocationId', 'InventLocationId', 'Warehouse'],
      ['wMSLocationId', 'WMSLocationId', 'Location'], ['inventBatchId', 'InventBatchId', 'Batch number'], ['inventSerialId', 'InventSerialId', 'Serial number'],
      ['configId', 'str 50', 'Configuration'], ['InventSizeId', 'str 10', 'Size'], ['InventColorId', 'str 10', 'Color'], ['InventStyleId', 'str 10', 'Style'],
    ],
    code: `
    /** The number of the row without any dimension. */
    public static InventDimId inventDimIdBlank()
    {
        return "AllBlank";
    }

    /** Gives the row with the same dimensions, and adds it when there is none. */
    public static InventDim findOrCreate(InventDim _inventDim)
    {
        InventDim inventDim;

        select firstonly inventDim
            where ${DIMENSIONS.map((f) => `inventDim.${f} == _inventDim.${f}`).join('\n                && ')};
        if (!inventDim)
        {
            InventDim numbers;
            str number;

            select count(RecId) from numbers;
            number = int642Str(numbers.RecId);
            inventDim.data(_inventDim);
            inventDim.inventDimId = "D" + strRep("0", 6 - strLen(number)) + number;
            inventDim.insert();
        }
        return inventDim;
    }
`,
  },
  {
    name: 'InventSum', label: 'On-hand inventory', index: ['ItemDimIdx', 'ItemId', 'InventDimId'], keys: [['ItemId', '_itemId'], ['InventDimId', '_inventDimId']],
    fields: [
      ['ItemId', 'ItemId!', 'Item number'], ['InventDimId', 'InventDimId!', 'Dimension number'], ['InventSiteId', 'InventSiteId', 'Site'], ['InventLocationId', 'InventLocationId', 'Warehouse'],
      ['wMSLocationId', 'WMSLocationId', 'Location'], ['PostedQty', 'InventQty', 'Posted quantity'], ['PostedValue', 'AmountMST', 'Financial cost amount'], ['Received', 'InventQty', 'Received'],
      ['Deducted', 'InventQty', 'Deducted'], ['Registered', 'InventQty', 'Registered'], ['Picked', 'InventQty', 'Picked'], ['PhysicalInvent', 'InventQty', 'Physical inventory'],
      ['ReservPhysical', 'InventQty', 'Physical reserved'], ['AvailPhysical', 'InventQty', 'Available physical'], ['Ordered', 'InventQty', 'Ordered in total'],
      ['ReservOrdered', 'InventQty', 'Ordered reserved'], ['OnOrder', 'InventQty', 'On order'], ['AvailOrdered', 'InventQty', 'Total available'], ['Closed', 'NoYesId', 'Closed'],
    ],
  },
  transactions('CustTrans', 'Customer transactions', 'CustAccount!', 'Customer account'),
  transactions('VendTrans', 'Vendor transactions', 'VendAccount!', 'Vendor account'),
  {
    name: 'CustInvoiceJour', label: 'Customer invoice journal', index: ['InvoiceIdx', 'InvoiceId', 'InvoiceDate'], repeats: true, keys: [],
    fields: [
      ['InvoiceId', 'InvoiceId', 'Invoice'], ['InvoiceDate', 'TransDate', 'Date'], ['SalesId', 'SalesId', 'Sales order'], ['OrderAccount', 'CustAccount', 'Customer account'],
      ['InvoiceAccount', 'CustAccount', 'Invoice account'], ['InvoicingName', 'Name', 'Name'], ['CustGroup', 'CustGroupId', 'Customer group'], ['CurrencyCode', 'CurrencyCode', 'Currency'],
      ['Payment', 'PaymTermId', 'Terms of payment'], ['DueDate', 'DueDate', 'Due date'], ['Qty', 'SalesQty', 'Quantity'], ['SalesBalance', 'AmountCur', 'Net amount'],
      ['SumLineDisc', 'AmountCur', 'Line discount'], ['EndDisc', 'AmountCur', 'Total discount'], ['SumTax', 'AmountCur', 'Sales tax amount'], ['InvoiceRoundOff', 'AmountCur', 'Rounding-off'],
      ['InvoiceAmount', 'AmountCur', 'Invoice amount'], ['InvoiceAmountMST', 'AmountMST', 'Amount in accounting currency'], ['LedgerVoucher', 'Voucher', 'Voucher'],
    ],
    code: byRecId('CustInvoiceJour'),
  },
  {
    name: 'CustInvoiceTrans', label: 'Customer invoice lines', index: ['InvoiceIdx', 'InvoiceId', 'InvoiceDate', 'LineNum'], repeats: true, keys: [],
    fields: [
      ['InvoiceId', 'InvoiceId', 'Invoice'], ['InvoiceDate', 'TransDate', 'Date'], ['LineNum', 'LineNum', 'Line number'], ['SalesId', 'SalesId', 'Sales order'], ['ItemId', 'ItemId', 'Item number'],
      ['Name', 'str 60', 'Text'], ['InventDimId', 'InventDimId', 'Dimension number'], ['Qty', 'SalesQty', 'Quantity'], ['SalesPrice', 'Price', 'Unit price'], ['DiscPercent', 'DiscPct', 'Discount percent'],
      ['DiscAmount', 'DiscAmount', 'Discount'], ['LineAmount', 'AmountCur', 'Net amount'], ['TaxAmount', 'AmountCur', 'Sales tax amount'], ['CurrencyCode', 'CurrencyCode', 'Currency'],
    ],
    code: byRecId('CustInvoiceTrans'),
  },
  {
    name: 'LedgerJournalTable', label: 'Journals', index: ['JournalNumIdx', 'JournalNum'], keys: [['JournalNum', '_journalNum']],
    fields: [
      ['JournalNum', 'LedgerJournalId!', 'Journal batch number'], ['JournalName', 'LedgerJournalNameId', 'Name'], ['Name', 'Name', 'Description'], ['JournalType', 'LedgerJournalType', 'Journal type'],
      ['CurrencyCode', 'CurrencyCode', 'Currency'], ['Posted', 'NoYesId', 'Posted'], ['PostedDateTime', 'utcdatetime', 'Posted on'], ['JournalTotalDebit', 'AmountMST', 'Total debit'],
      ['JournalTotalCredit', 'AmountMST', 'Total credit'], ['NumOfLines', 'int', 'Number of lines'],
    ],
  },
  {
    name: 'LedgerJournalTrans', label: 'Journal lines', index: ['NumLineIdx', 'JournalNum', 'LineNum'], repeats: true, keys: [],
    fields: [
      ['JournalNum', 'LedgerJournalId!', 'Journal batch number'], ['LineNum', 'LineNum', 'Line number'], ['Voucher', 'Voucher', 'Voucher'], ['TransDate', 'TransDate', 'Date'],
      ['AccountType', 'LedgerJournalACType', 'Account type'], ['LedgerDimension', 'RefRecId', 'Account'], ['OffsetAccountType', 'LedgerJournalACType', 'Offset account type'],
      ['OffsetLedgerDimension', 'RefRecId', 'Offset account'], ['Txt', 'TransTxt', 'Description'], ['AmountCurDebit', 'AmountCurDebit', 'Debit'], ['AmountCurCredit', 'AmountCurCredit', 'Credit'],
      ['CurrencyCode', 'CurrencyCode', 'Currency'], ['ExchRate', 'ExchRate', 'Exchange rate'], ['Invoice', 'InvoiceId', 'Invoice'], ['DocumentNum', 'DocumentNum', 'Document'],
      ['DocumentDate', 'DocumentDate', 'Document date'], ['Due', 'DueDate', 'Due date'],
    ],
  },
  // A number sequence of Dynamics 365 has a scope, such as a company. Here each company has its own rows.
  {
    name: 'NumberSequenceTable', label: 'Number sequences', index: ['NumberSequenceIdx', 'NumberSequence'], keys: [],
    fields: [
      ['NumberSequence', 'NumberSequenceCode!', 'Number sequence code'], ['Txt', 'Name', 'Name'], ['Lowest', 'int', 'Smallest'], ['Highest', 'int', 'Largest'], ['NextRec', 'int', 'Next'],
      ['Format', 'str 20', 'Format'], ['Continuous', 'NoYesId', 'Continuous'], ['Manual', 'NoYesId', 'Manual'], ['Blocked', 'NoYesId', 'Stopped'], ['InUse', 'NoYesId', 'In use'],
    ],
    code: byRecId('NumberSequenceTable'),
  },
  {
    name: 'NumberSequenceReference', label: 'Number sequence references', index: ['DatatypeIdx', 'NumberSequenceDatatype'], keys: [],
    fields: [['NumberSequenceDatatype', 'RefRecId', 'Reference'], ['NumberSequenceId', 'RefRecId', 'Number sequence']],
    code: `${byRecId('NumberSequenceReference')}
    public NumberSequenceTable numberSequenceTable()
    {
        return NumberSequenceTable::find(this.NumberSequenceId);
    }
`,
  },
  {
    name: 'NumberSequenceList', label: 'Numbers of continuous sequences', index: ['NumberIdx', 'NumberSequenceId', 'NextRec'], keys: [],
    // Status: 0 is free, 1 is taken. This meaning is the playground's own.
    fields: [['NumberSequenceId', 'RefRecId', 'Number sequence'], ['NextRec', 'int', 'Number'], ['Status', 'int', 'Status']],
  },
  {
    name: 'Ledger', label: 'Ledgers', index: ['PrimaryForLegalEntityIdx', 'PrimaryForLegalEntity'], keys: [], company: false,
    fields: [
      ['Name', 'Name', 'Name'], ['Description', 'Description', 'Description'], ['PrimaryForLegalEntity', 'RefRecId', 'Legal entity'],
      ['AccountingCurrency', 'CurrencyCode', 'Accounting currency'], ['ReportingCurrency', 'CurrencyCode', 'Reporting currency'],
    ],
    code: `${byRecId('Ledger')}
    public static Ledger findByLegalEntity(RefRecId _legalEntity)
    {
        Ledger ledger;

        select firstonly ledger
            where ledger.PrimaryForLegalEntity == _legalEntity;
        return ledger;
    }

    /** The RecId of the ledger of a company. */
    public static RefRecId primaryLedger(RefRecId _legalEntity)
    {
        return Ledger::findByLegalEntity(_legalEntity).RecId;
    }

    public static RefRecId current()
    {
        return Ledger::primaryLedger(CompanyInfo::current());
    }

    public static CurrencyCode accountingCurrency(RefRecId _legalEntity = CompanyInfo::current())
    {
        return Ledger::findByLegalEntity(_legalEntity).AccountingCurrency;
    }

    public static CurrencyCode reportingCurrency(RefRecId _legalEntity = CompanyInfo::current())
    {
        return Ledger::findByLegalEntity(_legalEntity).ReportingCurrency;
    }
`,
  },
  parameters('CustParameters', 'Accounts receivable parameters', 'numRefCustAccount', 1),
  parameters('SalesParameters', 'Sales parameters', 'numRefSalesId', 2),
  parameters('PurchParameters', 'Procurement parameters', 'numRefPurchId', 3),
];

export const BUSINESS_TABLES: SourceFile[] = LIST.map(practiceFile);
export const BUSINESS_NAMES = LIST.map((t) => t.name);
export const isBusiness = (file: string): boolean => BUSINESS_TABLES.some((t) => t.id === file);

/** These tables work with other ones. */
const NUMBERS = ['numbersequencetable', 'numbersequencereference', 'numbersequencelist'];
const WITH: Record<string, string[]> = {
  numberseq: NUMBERS, numbersequencereference: NUMBERS, custparameters: NUMBERS, salesparameters: NUMBERS, purchparameters: NUMBERS,
};

const NAMED = new RegExp(`\\b(?:${BUSINESS_NAMES.join('|')}|NumberSeq)\\b`, 'gi');

/**
 * The tables that the files of a project name. A table or class of the project with the same name goes first,
 * so that a project from the time before these tables still works.
 */
export function businessTables(all: SourceFile[]): SourceFile[] {
  const files = all.filter((f) => f.kind !== 'text');
  const named = new Set<string>();
  const own = new Set<string>();
  for (const f of files) for (const [name] of f.text.matchAll(NAMED)) for (const key of [name.toLowerCase(), ...(WITH[name.toLowerCase()] ?? [])]) named.add(key);
  if (!named.size) return [];
  for (const f of files) {
    if (f.kind !== 'sql') own.add(f.name.toLowerCase());
    const made = f.kind === 'sql' ? /\bcreate\s+(?:table|view)\s+(?:\[?dbo\]?\s*\.\s*)?\[?(\w+)/gi : /\b(?:class|interface)\s+(\w+)/gi;
    for (const [, name] of f.text.matchAll(made)) own.add(name.toLowerCase());
  }
  return BUSINESS_TABLES.filter((t) => named.has(t.name.toLowerCase()) && !own.has(t.name.toLowerCase()) && !files.some((f) => f.id === t.id));
}
