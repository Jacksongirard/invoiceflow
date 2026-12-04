#!/usr/bin/env node
/**
 * Extracts invoice-table sort/filter helpers from index.html and checks
 * date/number ordering, location, status, filter, and print markup.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function extractFunction(source, name) {
  const startToken = 'function ' + name + '(';
  const start = source.indexOf(startToken);
  if (start < 0) throw new Error('missing function ' + name);
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('unclosed function ' + name);
}

function extractConst(source, name) {
  const startToken = 'const ' + name + ' = ';
  const start = source.indexOf(startToken);
  if (start < 0) throw new Error('missing const ' + name);
  const eq = source.indexOf('=', start);
  let i = eq + 1;
  while (i < source.length && source[i] !== ';') i++;
  return source.slice(start, i + 1);
}

const sandbox = {
  state: { clients: [] },
  calcInvoiceTotal(inv) {
    if (inv && typeof inv._amount === 'number') return inv._amount;
    const items = (inv && inv.items) || [];
    return items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0);
  },
  getStatus(inv) { return (inv && inv.status) || 'draft'; }
};
vm.createContext(sandbox);
vm.runInContext(
  extractConst(html, 'INVOICE_STATUS_ORDER') + '\n' +
  extractConst(html, 'INVOICE_STATUS_LABELS') + '\n' +
  extractConst(html, 'LEDGER_BLANK_VALUE') + '\n' +
  extractFunction(html, 'dateSortValue') + '\n' +
  extractFunction(html, 'invoiceNumberSortParts') + '\n' +
  extractFunction(html, 'invoiceSite') + '\n' +
  extractFunction(html, 'compareNullableNum') + '\n' +
  extractFunction(html, 'compareInvoiceLedger') + '\n' +
  extractFunction(html, 'emptyInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'asLedgerStringArray') + '\n' +
  extractFunction(html, 'normalizeInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'customerBrandToken') + '\n' +
  extractFunction(html, 'customerBelongsToFamily') + '\n' +
  extractFunction(html, 'invoiceMatchesCategoryFilter') + '\n' +
  extractFunction(html, 'invoiceMatchesCustomerFilter') + '\n' +
  extractFunction(html, 'dateMatchesFilter') + '\n' +
  extractFunction(html, 'amountMatchesFilter') + '\n' +
  extractFunction(html, 'ledgerTextMatches') + '\n' +
  extractFunction(html, 'filterInvoiceLedger') + '\n' +
  extractFunction(html, 'invoiceStatusLabel') + '\n' +
  extractFunction(html, 'sortInvoiceLedgerList') + '\n' +
  extractFunction(html, 'buildInvoiceTablePrintHTML'),
  sandbox
);

function nums(list, key, dir) {
  return sandbox.sortInvoiceLedgerList(list, key, dir).map(i => i.number);
}

const invoices = [
  { number: 'INV-10', date: '2026-03-01', dueDate: '2026-03-31', clientName: 'Cedar Park Pharmacy', clientAddress: 'cedar@example.com\n512-555-0101\n200 E Bell Blvd, Cedar Park, TX', status: 'sent', _amount: 400 },
  { number: 'INV-2', date: '2026-01-15', dueDate: '2026-02-14', clientName: 'Lampasas Rx', clientAddress: '100 E 3rd St, Lampasas, TX', status: 'paid', _amount: 1200 },
  { number: 'INV-3', date: '26-02-01', dueDate: '', clientName: 'Austin Specialty', clientAddress: 'austin@example.com\n512-555-0199', status: 'draft', _amount: 75.5 },
  { number: 'INV-4', date: '2025-12-20', dueDate: '2026-01-19', clientName: 'Temple Medical', clientAddress: '50 S 1st St, Temple, TX', status: 'overdue', _amount: 980 },
  { number: 'INV-5', date: '', dueDate: '2026-06-01', clientName: 'Burnet Clinic', clientAddress: '12 Main, Burnet, TX', status: 'partial', _amount: 50 }
];

sandbox.state.clients = [
  { name: 'Cedar Park Pharmacy', address: '200 E Bell Blvd, Cedar Park, TX' },
  { name: 'Lampasas Rx', address: '100 E 3rd St, Lampasas, TX' },
  { name: 'Austin Specialty', address: '' },
  { name: 'Temple Medical', address: '50 S 1st St, Temple, TX' },
  { name: 'Burnet Clinic', address: '12 Main, Burnet, TX' }
];

// Dates as dates (YYYY-MM-DD and YY-MM-DD), empty last
assert.deepStrictEqual(
  nums(invoices, 'date', 'asc'),
  ['INV-4', 'INV-2', 'INV-3', 'INV-10', 'INV-5']
);
assert.deepStrictEqual(
  nums(invoices, 'date', 'desc'),
  ['INV-10', 'INV-3', 'INV-2', 'INV-4', 'INV-5']
);
assert.strictEqual(sandbox.dateSortValue('2026-02-01'), sandbox.dateSortValue('26-02-01'));

// Due dates as dates, empty last
assert.deepStrictEqual(
  nums(invoices, 'dueDate', 'asc'),
  ['INV-4', 'INV-2', 'INV-10', 'INV-5', 'INV-3']
);

// Invoice numbers as numbers (INV-2 before INV-10)
assert.deepStrictEqual(
  nums(invoices, 'number', 'asc'),
  ['INV-2', 'INV-3', 'INV-4', 'INV-5', 'INV-10']
);
assert.deepStrictEqual(
  nums(invoices, 'number', 'desc'),
  ['INV-10', 'INV-5', 'INV-4', 'INV-3', 'INV-2']
);

// Amount as numbers
assert.deepStrictEqual(
  nums(invoices, 'amount', 'asc'),
  ['INV-5', 'INV-3', 'INV-10', 'INV-4', 'INV-2']
);

// Location / customer site
assert.strictEqual(sandbox.invoiceSite(invoices[0]), '200 E Bell Blvd, Cedar Park, TX');
assert.strictEqual(sandbox.invoiceSite(invoices[2]), '');
assert.ok(!sandbox.invoiceSite(invoices[2]).includes('@'));
assert.deepStrictEqual(
  nums(invoices, 'site', 'asc'),
  ['INV-2', 'INV-5', 'INV-10', 'INV-4', 'INV-3']
);

// Customer
assert.deepStrictEqual(
  nums(invoices, 'customer', 'asc'),
  ['INV-3', 'INV-5', 'INV-10', 'INV-2', 'INV-4']
);

// Status uses pipeline order, not alphabet: draft, sent, partial, overdue, paid
assert.deepStrictEqual(
  nums(invoices, 'status', 'asc'),
  ['INV-3', 'INV-10', 'INV-5', 'INV-4', 'INV-2']
);

// Filter
const filtered = sandbox.filterInvoiceLedger(invoices, 'cedar');
assert.deepStrictEqual(filtered.map(i => i.number), ['INV-10']);
const paid = sandbox.filterInvoiceLedger(invoices, 'paid');
assert.deepStrictEqual(paid.map(i => i.number), ['INV-2']);

// Print HTML keeps sort order, title, date, and total
sandbox.esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
sandbox.money = (n) => '$' + Number(n || 0).toFixed(2);
sandbox.formatDate = (s) => s || '';
const sorted = sandbox.sortInvoiceLedgerList(invoices, 'site', 'asc');
const printHtml = sandbox.buildInvoiceTablePrintHTML(sorted, '12/4/2026, 9:00:00 AM');
assert.ok(printHtml.includes('<h1>Invoice Table</h1>'));
assert.ok(printHtml.includes('printed 12/4/2026, 9:00:00 AM'));
assert.ok(printHtml.includes('All invoices') || printHtml.includes('print-filters'));
assert.ok(printHtml.includes('<thead>'));
assert.ok(/INV-2[\s\S]*INV-5[\s\S]*INV-10/.test(printHtml));
assert.ok(printHtml.includes('$2705.50') || printHtml.includes('$2,705.50') || printHtml.includes('2705.50'));

// Page markup
assert.ok(html.includes('data-page="invoicetable"'));
assert.ok(html.includes('id="page-invoicetable"'));
assert.ok(html.includes('printInvoiceTable()'));
assert.ok(html.includes('clearInvoiceLedgerFilters()'));
assert.ok(html.includes('id="invoice-ledger-clear"'));
assert.ok(html.includes('size: 11in 8.5in'));
assert.ok(html.includes('@page { margin: 0; size: letter; }'), 'PR #6 invoice print @page letter must stay');
assert.ok(html.includes('clearInvoiceTablePrintMode()'));
assert.ok(html.includes('display: table-header-group'));
assert.ok(html.includes('sortInvoiceLedger(\'date\')') || html.includes("sortInvoiceLedger('date')") || html.includes("onclick=\"sortInvoiceLedger('date')\"") || html.includes("ledgerTh('date'"));
['number', 'date', 'dueDate', 'site', 'customer', 'amount', 'status'].forEach(key => {
  assert.ok(html.includes("ledgerTh('" + key + "'"), 'missing column ' + key);
});

console.log('invoice-table-sort tests passed');
