#!/usr/bin/env node
/**
 * Invoice table column filters: AND across columns, family customer
 * match, date exact/range, amount min/max, print labels, localStorage.
 * Uses tests/sample-invoices.json. Today is pinned to 2026-12-04 so
 * derived overdue status is stable.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-invoices.json'), 'utf8'));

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

const store = {};
const sandbox = {
  state: { clients: sample.clients || [], invoices: sample.invoices || [], business: { currency: '$' } },
  invoiceLedgerState: { sortKey: 'date', sortDir: 'desc', query: '', filters: null },
  calcInvoiceTotal(inv) {
    if (inv && typeof inv._amount === 'number') return inv._amount;
    const items = (inv && inv.items) || [];
    return items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0);
  },
  today() { return '26-12-04'; },
  localStorage: {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; }
  },
  money(n) { return '$' + Number(n || 0).toFixed(2); },
  esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },
  formatDate(s) { return s || ''; }
};
vm.createContext(sandbox);
vm.runInContext(
  extractConst(html, 'INVOICE_STATUS_ORDER') + '\n' +
  extractConst(html, 'INVOICE_STATUS_LABELS') + '\n' +
  extractConst(html, 'INVOICE_LEDGER_FILTERS_KEY') + '\n' +
  extractConst(html, 'LEDGER_BLANK_VALUE') + '\n' +
  extractFunction(html, 'pad2') + '\n' +
  extractFunction(html, 'toYYMMDD') + '\n' +
  extractFunction(html, 'parseYYMMDD') + '\n' +
  extractFunction(html, 'getStatus') + '\n' +
  extractFunction(html, 'dateSortValue') + '\n' +
  extractFunction(html, 'invoiceNumberSortParts') + '\n' +
  extractFunction(html, 'invoiceSite') + '\n' +
  extractFunction(html, 'compareNullableNum') + '\n' +
  extractFunction(html, 'compareInvoiceLedger') + '\n' +
  extractFunction(html, 'emptyInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'asLedgerStringArray') + '\n' +
  extractFunction(html, 'normalizeInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'loadInvoiceLedgerFiltersFromStorage') + '\n' +
  extractFunction(html, 'persistInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'ensureInvoiceLedgerFilters') + '\n' +
  extractFunction(html, 'getLedgerFilters') + '\n' +
  extractFunction(html, 'invoiceStatusLabel') + '\n' +
  extractFunction(html, 'dateInputValue') + '\n' +
  extractFunction(html, 'dateFilterISO') + '\n' +
  extractFunction(html, 'customerBrandToken') + '\n' +
  extractFunction(html, 'customerBelongsToFamily') + '\n' +
  extractFunction(html, 'invoiceCustomerNames') + '\n' +
  extractFunction(html, 'ledgerCustomerOptions') + '\n' +
  extractFunction(html, 'ledgerNumberOptions') + '\n' +
  extractFunction(html, 'ledgerSiteOptions') + '\n' +
  extractFunction(html, 'ledgerStatusOptions') + '\n' +
  extractFunction(html, 'invoiceMatchesCategoryFilter') + '\n' +
  extractFunction(html, 'invoiceMatchesCustomerFilter') + '\n' +
  extractFunction(html, 'dateMatchesFilter') + '\n' +
  extractFunction(html, 'amountMatchesFilter') + '\n' +
  extractFunction(html, 'ledgerTextMatches') + '\n' +
  extractFunction(html, 'filterInvoiceLedger') + '\n' +
  extractFunction(html, 'invoiceTableActiveFilterLabels') + '\n' +
  extractFunction(html, 'sortInvoiceLedgerList') + '\n' +
  extractFunction(html, 'buildInvoiceTablePrintHTML'),
  sandbox
);

const invoices = sample.invoices;
function nums(list) { return list.map(i => i.number); }
function filter(query, filters) {
  return sandbox.filterInvoiceLedger(invoices, query || '', filters);
}

assert.strictEqual(sandbox.today(), '26-12-04');
assert.strictEqual(sandbox.getStatus(invoices.find(i => i.number === 'INV-016')), 'overdue', 'sent + past due becomes overdue');
assert.strictEqual(sandbox.getStatus(invoices.find(i => i.number === 'INV-011')), 'sent', 'due today stays sent');
assert.strictEqual(sandbox.getStatus(invoices.find(i => i.number === 'INV-017')), 'overdue');

assert.strictEqual(sandbox.dateMatchesFilter('2026-12-04', '2026-12-04', ''), true);
assert.strictEqual(sandbox.dateMatchesFilter('26-12-04', '2026-12-04', ''), true);
assert.strictEqual(sandbox.dateMatchesFilter('2026-12-04', '', '2026-12-04'), true);
assert.strictEqual(sandbox.dateMatchesFilter('2026-12-04', '2026-12-04', '2026-12-04'), true);
assert.strictEqual(sandbox.dateMatchesFilter('2026-12-20', '2026-12-04', ''), false);
assert.strictEqual(sandbox.dateMatchesFilter('2026-12-10', '2026-12-01', '2026-12-15'), true);
assert.strictEqual(sandbox.dateMatchesFilter('2026-12-20', '2026-12-01', '2026-12-15'), false);
assert.strictEqual(sandbox.dateMatchesFilter('', '2026-12-04', ''), false);

assert.ok(sandbox.customerBelongsToFamily('PharMerica - Lampasas', 'PharMerica'));
assert.ok(sandbox.customerBelongsToFamily('PharMerica', 'PharMerica'));
assert.ok(sandbox.customerBelongsToFamily('PharMerica - Round Rock', 'PharMerica'));
assert.ok(!sandbox.customerBelongsToFamily('Temple Medical', 'PharMerica'));
assert.ok(!sandbox.customerBelongsToFamily('Cedar Park Pharmacy', 'Cedar'));

const custOpts = sandbox.ledgerCustomerOptions(invoices);
assert.ok(custOpts.some(o => o.value === 'family:PharMerica' && /all sites/i.test(o.label)));
assert.ok(custOpts.some(o => o.value === 'PharMerica - Lampasas'));
assert.ok(custOpts.some(o => o.value === 'Lampasas Rx'));
const statusOpts = sandbox.ledgerStatusOptions(invoices);
['draft', 'sent', 'partial', 'overdue', 'paid'].forEach(st => {
  assert.ok(statusOpts.some(o => o.value === st), 'status option ' + st);
});

const pharm = filter('', { customers: ['family:PharMerica'] });
assert.deepStrictEqual(
  nums(pharm).sort(),
  ['INV-011', 'INV-012', 'INV-013', 'INV-014', 'INV-016', 'INV-017'].sort()
);
const lampasasOnly = filter('', { customers: ['PharMerica - Lampasas'] });
assert.deepStrictEqual(nums(lampasasOnly).sort(), ['INV-011', 'INV-014'].sort());

const dueOn = filter('', { dueFrom: '2026-12-04' });
assert.deepStrictEqual(nums(dueOn).sort(), ['INV-011', 'INV-013', 'INV-014', 'INV-015'].sort());

const sent = filter('', { statuses: ['sent'] });
assert.ok(sent.every(i => sandbox.getStatus(i) === 'sent'));
assert.ok(!nums(sent).includes('INV-016'));
assert.ok(!nums(sent).includes('INV-017'));

// 3-column AND: PharMerica (all sites) + Sent + due 2026-12-04
const three = filter('', {
  customers: ['family:PharMerica'],
  statuses: ['sent'],
  dueFrom: '2026-12-04'
});
assert.deepStrictEqual(nums(three).sort(), ['INV-011', 'INV-013'].sort(), 'PharMerica + Sent + due 2026-12-04');
assert.ok(three.every(i => sandbox.customerBelongsToFamily(i.clientName, 'PharMerica')));
assert.ok(three.every(i => sandbox.getStatus(i) === 'sent'));
assert.ok(three.every(i => sandbox.dateMatchesFilter(i.dueDate, '2026-12-04', '')));

// Same combo with ISO range both ends
const threeRange = filter('', {
  customers: ['family:PharMerica'],
  statuses: ['sent'],
  dueFrom: '2026-12-04',
  dueTo: '2026-12-04'
});
assert.deepStrictEqual(nums(threeRange).sort(), nums(three).sort());

// 4-column AND: also amount <= 300 (INV-013 is $200, INV-011 is $400)
const four = filter('', {
  customers: ['family:PharMerica'],
  statuses: ['sent'],
  dueFrom: '2026-12-04',
  amountMax: '300'
});
assert.deepStrictEqual(nums(four), ['INV-013']);

// Amount range + status + sort
const amtStatus = filter('', { amountMin: '300', amountMax: '800', statuses: ['sent'] });
const amtSorted = sandbox.sortInvoiceLedgerList(amtStatus, 'amount', 'asc');
assert.ok(amtSorted.length >= 2, 'amount+sent yields multiple rows');
assert.ok(amtSorted.every(i => sandbox.getStatus(i) === 'sent'));
amtSorted.forEach(i => {
  const n = sandbox.calcInvoiceTotal(i);
  assert.ok(n >= 300 && n <= 800, i.number + ' amount in range');
});
for (let i = 1; i < amtSorted.length; i++) {
  assert.ok(
    sandbox.calcInvoiceTotal(amtSorted[i - 1]) <= sandbox.calcInvoiceTotal(amtSorted[i]),
    'amount sort ascending'
  );
}

// Text box AND column filters
const textAnd = filter('lampasas', { statuses: ['sent'], customers: ['family:PharMerica'] });
assert.deepStrictEqual(nums(textAnd), ['INV-011']);

const noMatch = filter('', {
  customers: ['family:PharMerica'],
  statuses: ['draft'],
  dueFrom: '2026-12-04'
});
assert.deepStrictEqual(nums(noMatch), []);

const labels = sandbox.invoiceTableActiveFilterLabels({
  customers: ['family:PharMerica'],
  statuses: ['sent'],
  dueFrom: '2026-12-04'
}, '');
assert.ok(labels.some(l => /Customer:\s*PharMerica/.test(l)));
assert.ok(labels.some(l => /Status:\s*Sent/.test(l)));
assert.ok(labels.some(l => /Due:\s*2026-12-04/.test(l)));
assert.strictEqual(labels.length, 3);

const printHtml = sandbox.buildInvoiceTablePrintHTML(three, '26-12-04 09:00', labels);
assert.ok(printHtml.includes('Customer: PharMerica'));
assert.ok(printHtml.includes('Status: Sent'));
assert.ok(printHtml.includes('Due: 2026-12-04'));
assert.ok(printHtml.includes('INV-011'));
assert.ok(printHtml.includes('INV-013'));
assert.ok(!printHtml.includes('INV-015'), 'Temple Medical due same day is not printed');
assert.ok(/2 invoices/.test(printHtml) || printHtml.includes('2 invoice'));

sandbox.invoiceLedgerState.filters = sandbox.normalizeInvoiceLedgerFilters({
  customers: ['family:PharMerica'],
  statuses: ['sent'],
  dueFrom: '2026-12-04'
});
sandbox.invoiceLedgerState.query = 'robot';
sandbox.persistInvoiceLedgerFilters();
const roundTrip = JSON.parse(store.invoiceflow_invoice_table_filters);
assert.deepStrictEqual(roundTrip.customers, ['family:PharMerica']);
assert.deepStrictEqual(roundTrip.statuses, ['sent']);
assert.strictEqual(roundTrip.dueFrom, '2026-12-04');
assert.strictEqual(roundTrip.query, 'robot');
sandbox.invoiceLedgerState.filters = null;
sandbox.invoiceLedgerState.query = '';
const loaded = sandbox.loadInvoiceLedgerFiltersFromStorage();
assert.strictEqual(JSON.stringify([...loaded.filters.customers]), JSON.stringify(['family:PharMerica']));
assert.strictEqual(loaded.query, 'robot');

assert.ok(html.includes('clearInvoiceLedgerFilters()'));
assert.ok(html.includes('All customers'));
assert.ok(html.includes('All statuses'));
assert.ok(html.includes('ledger-filter-due-from'));
assert.ok(html.includes('ledger-filter-amount-min'));
assert.ok(html.includes("font-size: 17px") || html.includes('font-size: 16px'));
assert.ok(html.includes('invoiceflow_invoice_table_filters'));
assert.ok(html.includes('family:'));
assert.ok(html.includes('size: 11in 8.5in'));
assert.ok(html.includes('@page { margin: 0; size: letter; }'));
assert.ok(html.includes('print-filters'));

console.log('invoice-table-filter tests passed');
