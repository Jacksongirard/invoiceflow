#!/usr/bin/env node
/**
 * Load/conflict helpers extracted from index.html: a stale local copy
 * must never be chosen over a file that changed elsewhere.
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

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(
  extractFunction(html, 'normalizeEtag') + '\n' +
  extractFunction(html, 'dataFingerprint') + '\n' +
  extractFunction(html, 'isEmptySyncData') + '\n' +
  extractFunction(html, 'decideLoadAction') + '\n' +
  extractFunction(html, 'decideConflictAction') + '\n',
  sandbox
);

const {
  normalizeEtag,
  dataFingerprint,
  isEmptySyncData,
  decideLoadAction,
  decideConflictAction
} = sandbox;

assert.strictEqual(normalizeEtag('"abc"'), 'abc');
assert.strictEqual(normalizeEtag('W/"abc"'), 'abc');
assert.strictEqual(normalizeEtag('abc'), 'abc');

assert.ok(isEmptySyncData(null));
assert.ok(isEmptySyncData({}));
assert.ok(isEmptySyncData({ app: 'invoiceflow', version: 5, invoices: [] }));
assert.ok(!isEmptySyncData({ invoices: [{ id: '1' }] }));
assert.ok(!isEmptySyncData({ distributions: { months: [{ month: '2026-12' }] } }));

const a = { invoices: [{ id: '1' }], updatedAt: '2026-12-29T15:00:00.000Z' };
const b = { invoices: [{ id: '1' }], updatedAt: '2026-12-29T16:00:00.000Z' };
assert.strictEqual(dataFingerprint(a), dataFingerprint(b), 'fingerprint ignores updatedAt');

const withPay = {
  invoices: [{ id: '1' }],
  distributions: { months: [{ month: '2026-12', payments: { gi: [{ note: 'bot' }], sei: [] } }] }
};
assert.notStrictEqual(dataFingerprint(a), dataFingerprint(withPay));

// Empty server file: seed from local.
assert.strictEqual(
  decideLoadAction({}, 'etag-empty', '', true, 'local', ''),
  'seed'
);

// Local timestamp newer must NOT overwrite a file that changed (different etag).
assert.strictEqual(
  decideLoadAction(withPay, 'etag-new', 'etag-old', true, dataFingerprint(a), dataFingerprint(withPay)),
  'apply',
  'stale localStorage / old tab must take the file when etag moved'
);

// Never synced this browser: take the file, do not push.
assert.strictEqual(
  decideLoadAction(withPay, 'etag-new', '', true, dataFingerprint(a), dataFingerprint(withPay)),
  'apply'
);

// Same etag with local unpushed edits: still apply the file on load.
// In-session edits are protected by If-Match on save, not by overwriting on boot.
assert.strictEqual(
  decideLoadAction(a, 'etag-same', 'etag-same', true, dataFingerprint(a) + '-dirty', dataFingerprint(a)),
  'apply'
);

assert.strictEqual(
  decideLoadAction(a, 'etag-same', 'etag-same', true, dataFingerprint(a), dataFingerprint(a)),
  'apply'
);

assert.strictEqual(decideConflictAction(false), 'reload');
assert.strictEqual(decideConflictAction(true), 'ask');

console.log('sync-load-action.test.js: ok');
