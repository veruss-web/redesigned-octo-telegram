import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from './helpers.mjs';

const N = load('lib/notifications');
const root = process.cwd();

test('the removed Inventory page is mapped to Produk; unknown pages fall back to the dashboard', () => {
  assert.equal(N.normalizePage('Inventory'), 'Products');
  for (const page of ['Overview', 'POS', 'Orders', 'Analytics', 'Products', 'Categories', 'Customers', 'Settings']) assert.equal(N.normalizePage(page), page);
  assert.equal(N.normalizePage('Nope'), 'Overview');
  assert.equal(N.normalizePage(undefined), 'Overview');
});

test('stock notifications are recognised by id, and old ones by their page', () => {
  assert.equal(N.isStockNotification({ id: 'out-p1', page: 'Products' }), true);
  assert.equal(N.isStockNotification({ id: 'low-p1', page: 'Products' }), true);
  assert.equal(N.isStockNotification({ id: 'n1', page: 'Inventory' }), true);
  assert.equal(N.isStockNotification({ id: 'order-7', page: 'Orders' }), false);
});

test('Inventory is gone from the main navigation and from the page type', () => {
  const nav = readFileSync(join(root, 'lib/navigation.ts'), 'utf8');
  assert.ok(!/'Inventory'/.test(nav), 'navigation.ts no longer lists Inventory');
  const types = readFileSync(join(root, 'lib/types.ts'), 'utf8');
  assert.ok(!/'Inventory'/.test(types), 'Page type no longer has Inventory');
  assert.match(nav, /Products:'Produk & Stok'/);
});

test('no component still points at the removed page', () => {
  const dash = readFileSync(join(root, 'components/dashboard/dashboard.tsx'), 'utf8');
  assert.ok(!/go\('Inventory'\)/.test(dash));
  assert.ok(!/page:\s*'Inventory'/.test(dash));
});
