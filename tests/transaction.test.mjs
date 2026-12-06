import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const T = load('lib/transaction');

const products = [
  { id: 'p1', name: 'Mie Ayam', price: 18000, image_url: 'https://img/mie.webp' },
  { id: 'p2', name: 'Es Teh', price: 5000, image_url: null },
];
const customers = [{ id: 'c1', name: 'Budi Santoso', phone: '081234567890' }];
const order = (over = {}) => ({
  id: 'o1', order_number: 'MF-260310-AB12', customer_id: 'c1', status: 'completed', payment_method: 'cash',
  subtotal: 41000, discount: 0, total: 41000, amount_paid: 50000, change_due: 9000, notes: ' Pedas ', created_at: '2026-03-10T10:15:30.000Z', ...over,
});
const items = [
  { id: 'i1', order_id: 'o1', product_id: 'p1', product_name: 'Mie Ayam', quantity: 2, unit_price: 18000, line_total: 36000, variant: 'Level 3' },
  { id: 'i2', order_id: 'o1', product_id: 'p2', product_name: 'Es Teh', quantity: 1, unit_price: 5000, line_total: 5000 },
];
const ctx = { customers, products, fallbackBranch: 'Cabang Utama', fallbackCashier: 'Admin' };

test('every field of the transaction comes from the stored order, its lines and the customer', () => {
  const v = T.buildTransactionView(order({ cashier_name: 'Rina', branch_name: 'Cabang A' }), items, ctx);
  assert.equal(v.number, 'MF-260310-AB12');
  assert.equal(v.customerName, 'Budi Santoso');
  assert.equal(v.customerPhone, '081234567890');
  assert.equal(v.isWalkIn, false);
  assert.equal(v.cashierName, 'Rina');
  assert.equal(v.branchName, 'Cabang A');
  assert.equal(v.status, 'completed');
  assert.equal(v.paymentStatus, 'paid');
  assert.equal(v.subtotal, 41000);
  assert.equal(v.total, 41000);
  assert.equal(v.amountPaid, 50000);
  assert.equal(v.changeDue, 9000);
  assert.equal(v.note, 'Pedas', 'notes are trimmed');
  assert.equal(v.itemCount, 3, 'units, not lines');
  assert.equal(v.lines.length, 2);
  assert.deepEqual(v.lines[0], { id: 'i1', productId: 'p1', name: 'Mie Ayam', variant: 'Level 3', imageUrl: 'https://img/mie.webp', quantity: 2, unitPrice: 18000, subtotal: 36000 });
  assert.equal(v.lines[1].variant, null, 'no variation stays null, nothing is invented');
  assert.equal(v.lines[1].imageUrl, null);
});

test('a missing cashier / branch uses the fallback; with no fallback it stays null (shown as a dash)', () => {
  assert.equal(T.buildTransactionView(order(), items, ctx).cashierName, 'Admin');
  assert.equal(T.buildTransactionView(order(), items, ctx).branchName, 'Cabang Utama');
  const bare = T.buildTransactionView(order(), items, { customers, products });
  assert.equal(bare.cashierName, null);
  assert.equal(bare.branchName, null);
});

test('walk-in customers get the generic label and no phone', () => {
  const v = T.buildTransactionView(order({ customer_id: null }), items, ctx);
  assert.equal(v.customerName, T.WALK_IN_LABEL);
  assert.equal(v.customerPhone, null);
  assert.equal(v.isWalkIn, true);
  assert.equal(T.buildTransactionView(order({ customer_id: 'gone' }), items, ctx).isWalkIn, true, 'a deleted customer is a walk-in, not a crash');
});

test('a line image comes from the product when it still exists; a deleted product has none', () => {
  const gone = T.buildTransactionView(order(), [{ ...items[0], product_id: null }], ctx);
  assert.equal(gone.lines[0].imageUrl, null);
  assert.equal(gone.lines[0].productId, null);
});

test('tax and discount are exposed as stored; tax defaults to 0 (the UI shows it only when it is above 0)', () => {
  const v = T.buildTransactionView(order({ discount: 1000, tax: 2000, total: 42000 }), items, ctx);
  assert.equal(v.discount, 1000);
  assert.equal(v.tax, 2000);
  assert.equal(T.buildTransactionView(order(), items, ctx).tax, 0);
});

test('totals fall back to the lines when the stored columns are missing', () => {
  const v = T.buildTransactionView(order({ subtotal: undefined, total: undefined }), items, ctx);
  assert.equal(v.subtotal, 41000);
  assert.equal(v.total, 41000);
});

test('status and payment status of an active order are reported truthfully', () => {
  const v = T.buildTransactionView(order({ status: 'preparing', payment_status: 'unpaid', amount_paid: 0, change_due: 0 }), items, ctx);
  assert.equal(v.status, 'preparing');
  assert.equal(v.paymentStatus, 'unpaid');
  const c = T.buildTransactionView(order({ status: 'cancelled', cancel_reason: 'Dikosongkan oleh kasir' }), items, ctx);
  assert.equal(c.cancelReason, 'Dikosongkan oleh kasir');
});

test('viewFromReceipt builds the success view from the checkout result and the paid cart', () => {
  const receipt = {
    id: 'o9', order_number: 'MF-9', customer_id: 'c1', payment_method: 'cash', notes: null, created_at: '2026-03-10T10:15:30.000Z',
    subtotal: 41000, total: 41000, amount_paid: 50000, change_due: 9000, cashier_name: 'Rina', branch_name: 'Cabang A',
    items: [{ id: 'p1', name: 'Mie Ayam', price: 18000, qty: 2, image_url: 'https://img/mie.webp' }, { id: 'p2', name: 'Es Teh', price: 5000, qty: 1, image_url: null }],
  };
  const v = T.viewFromReceipt(receipt, ctx);
  assert.equal(v.id, 'o9');
  assert.equal(v.number, 'MF-9');
  assert.equal(v.status, 'completed');
  assert.equal(v.paymentStatus, 'paid');
  assert.equal(v.customerName, 'Budi Santoso');
  assert.equal(v.cashierName, 'Rina');
  assert.equal(v.branchName, 'Cabang A');
  assert.equal(v.itemCount, 3);
  assert.equal(v.lines[0].subtotal, 36000);
  assert.equal(v.total, 41000);
  assert.equal(v.changeDue, 9000);
  assert.equal(v.discount, 0);
});

test('formatWhen never shows "Invalid Date"', () => {
  assert.deepEqual(T.formatWhen('not a date'), { date: '—', time: '—' });
  const ok = T.formatWhen('2026-03-10T10:15:30.000Z');
  assert.match(ok.date, /2026/);
  assert.notEqual(ok.time, '—');
});
