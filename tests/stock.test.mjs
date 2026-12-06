import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const K = load('lib/stock');
const I = load('lib/inventory');
const P = load('lib/pos');

test('add / reduce / correct compute the next stock and the delta', () => {
  assert.deepEqual(K.checkAdjustment({ mode: 'add', quantity: '12', reason: 'Restock dari supplier', current: 5 }), { ok: true, mode: 'add', quantity: 12, reason: 'Restock dari supplier', previous: 5, next: 17, delta: 12 });
  const reduce = K.checkAdjustment({ mode: 'reduce', quantity: 3, reason: 'Barang rusak', current: 5 });
  assert.equal(reduce.ok, true);
  assert.equal(reduce.next, 2);
  assert.equal(reduce.delta, -3);
  const set = K.checkAdjustment({ mode: 'set', quantity: '20', reason: 'Stok opname', current: 5 });
  assert.equal(set.next, 20);
  assert.equal(set.delta, 15);
  assert.equal(K.checkAdjustment({ mode: 'set', quantity: '0', reason: 'Stok opname', current: 5 }).next, 0, 'correcting to zero is allowed');
});

test('stock can never go below zero or past the limit, and "no change" is refused', () => {
  const tooMuch = K.checkAdjustment({ mode: 'reduce', quantity: 6, reason: 'Hilang', current: 5 });
  assert.equal(tooMuch.ok, false);
  assert.equal(tooMuch.field, 'quantity');
  assert.match(tooMuch.error, /tersisa 5/);
  assert.equal(K.checkAdjustment({ mode: 'add', quantity: K.MAX_STOCK, reason: 'Stok awal', current: 1 }).ok, false);
  assert.equal(K.checkAdjustment({ mode: 'set', quantity: 5, reason: 'Stok opname', current: 5 }).ok, false);
});

test('the quantity must be a whole positive number (zero only for a correction)', () => {
  for (const q of ['', 'abc', '1.5', '-2', ' ']) assert.equal(K.checkAdjustment({ mode: 'add', quantity: q, reason: 'Restock', current: 1 }).ok, false, JSON.stringify(q));
  assert.equal(K.checkAdjustment({ mode: 'add', quantity: '0', reason: 'Restock', current: 1 }).ok, false);
  assert.equal(K.checkAdjustment({ mode: 'reduce', quantity: '0', reason: 'Restock', current: 1 }).ok, false);
});

test('a reason is mandatory, trimmed and length-limited', () => {
  const none = K.checkAdjustment({ mode: 'add', quantity: 1, reason: '  ', current: 1 });
  assert.equal(none.ok, false);
  assert.equal(none.field, 'reason');
  assert.equal(K.checkAdjustment({ mode: 'add', quantity: 1, reason: 'ab', current: 1 }).ok, false);
  assert.equal(K.checkAdjustment({ mode: 'add', quantity: 1, reason: 'x'.repeat(K.MAX_REASON + 1), current: 1 }).ok, false);
  assert.equal(K.checkAdjustment({ mode: 'add', quantity: 1, reason: '  Restock   mingguan ', current: 1 }).reason, 'Restock mingguan');
});

test('every mode has preset reasons the cashier can tap', () => {
  for (const mode of ['add', 'reduce', 'set']) {
    assert.ok(K.REASON_PRESETS[mode].length >= 2);
    for (const reason of K.REASON_PRESETS[mode]) assert.equal(K.checkAdjustment({ mode, quantity: mode === 'set' ? 9 : 1, reason, current: 5 }).ok, true, `${mode}: ${reason}`);
  }
});

test('movements are labelled from their kind; rows from before the migration are recognised by their reason', () => {
  assert.equal(K.describeMovement({ kind: 'add', quantity_delta: 5 }).label, 'Tambah stok');
  assert.equal(K.describeMovement({ kind: 'correction', quantity_delta: -2 }).direction, 'neutral');
  assert.equal(K.describeMovement({ kind: 'order_cancel', quantity_delta: 3 }).direction, 'in');
  assert.deepEqual(K.describeMovement({ kind: null, reason: 'cart reservation', quantity_delta: -1 }), K.describeMovement({ kind: 'sale_reserve', quantity_delta: -1 }));
  assert.equal(K.describeMovement({ kind: null, reason: 'manual adjustment', quantity_delta: 4 }).label, 'Penyesuaian manual');
  const unknown = K.describeMovement({ kind: null, reason: 'sesuatu', quantity_delta: -4 });
  assert.equal(unknown.label, 'sesuatu');
  assert.equal(unknown.direction, 'out');
});

test('formatDelta shows a real minus sign', () => {
  assert.equal(K.formatDelta(5), '+5');
  assert.equal(K.formatDelta(-3), '−3');
  assert.equal(K.formatDelta(0), '0');
});

test('per-product minimum stock: low only below the product\'s own minimum, default stays 5', () => {
  assert.equal(I.levelOf(4), 'low');
  assert.equal(I.levelOf(5), 'good');
  assert.equal(I.levelOf(0), 'out');
  assert.equal(P.stockLevel(9, 10), 'low');
  assert.equal(P.stockLevel(10, 10), 'good');
  assert.equal(P.stockLevel(3, 0), 'good', 'minimum 0 disables the low warning');
  assert.equal(P.stockLevel(0, 0), 'out');
  assert.deepEqual([4, 5].map(I.levelOf), ['low', 'good'], 'levelOf stays safe to pass to Array.map (the index is not a minimum)');
  assert.equal(I.minStockOf({}), 5, 'rows read before the migration');
  assert.equal(I.minStockOf({ min_stock: 12 }), 12);
  assert.equal(I.minStockOf({ min_stock: -1 }), 5);
});

test('productStats counts total, active, inactive, out and low using each product\'s minimum', () => {
  const list = [
    { id: 'a', is_active: true, stock: 20 },
    { id: 'b', is_active: true, stock: 0 },
    { id: 'c', is_active: true, stock: 7, min_stock: 10 },
    { id: 'd', is_active: true, stock: 7, min_stock: 5 },
    { id: 'e', is_active: false, stock: 0 },
  ];
  assert.deepEqual(I.productStats(list), { total: 5, active: 4, inactive: 1, out: 1, low: 1 });
  assert.deepEqual(I.productStats(list, (p) => (p.id === 'a' ? 1 : p.stock)), { total: 5, active: 4, inactive: 1, out: 1, low: 2 });
});
