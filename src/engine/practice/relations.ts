/** Which fields of the practice tables belong together. */
export const RELATIONS: [string, string, string, string][] = [
  ['CustGroup', 'CustGroup', 'CustTable', 'CustGroup'], ['PaymTerm', 'PaymTermId', 'CustTable', 'PaymTermId'], ['PaymTerm', 'PaymTermId', 'VendTable', 'PaymTermId'],
  ['PaymTerm', 'PaymTermId', 'CustGroup', 'PaymTermId'], ['PaymSched', 'Name', 'PaymTerm', 'PaymSched'], ['CustTable', 'AccountNum', 'SalesTable', 'CustAccount'],
  ['VendTable', 'AccountNum', 'PurchTable', 'OrderAccount'], ['SalesTable', 'SalesId', 'SalesLine', 'SalesId'], ['PurchTable', 'PurchId', 'PurchLine', 'PurchId'],
  ['InventTable', 'ItemId', 'SalesLine', 'ItemId'], ['InventTable', 'ItemId', 'PurchLine', 'ItemId'], ['CustTable', 'AccountNum', 'SalesLine', 'CustAccount'],
  ['VendTable', 'AccountNum', 'PurchLine', 'VendAccount'], ['DirPartyTable', 'RecId', 'CustTable', 'Party'], ['DirPartyTable', 'RecId', 'VendTable', 'Party'],
  ['CustTable', 'AccountNum', 'CustTrans', 'AccountNum'], ['VendTable', 'AccountNum', 'VendTrans', 'AccountNum'], ['InventTable', 'ItemId', 'InventSum', 'ItemId'],
  ['InventDim', 'inventDimId', 'InventSum', 'InventDimId'], ['LedgerJournalTable', 'JournalNum', 'LedgerJournalTrans', 'JournalNum'], ['InventTable', 'ItemId', 'CustInvoiceTrans', 'ItemId'],
];
