import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const S = load('lib/order-status');
const o = (over = {}) => ({ id: 'o1', order_number: 'MF-1', status: 'completed', payment_method: 'cash', created_at: '2026-03-10T10:00:00.000Z', total: 50000, ...over });
const cust = (id, name, phone) => ({ id, name, phone });
const it = (order_id, name) => ({ id: `${order_id}-${name}`, order_id, product_name: name, quantity: 1 });

test('statuses are split into active and history and never overlap', () => {
  assert.deepEqual([...S.ACTIVE_STATUSES], ['pending', 'confirmed', 'preparing']);
  assert.deepEqual([...S.HISTORY_STATUSES], ['completed', 'cancelled']);
  for (const s of S.ACTIVE_STATUSES) assert.ok(!S.HISTORY_STATUSES.includes(s));
  assert.equal(S.isActiveOrder(o({ status: 'preparing' })), true);
  assert.equal(S.isActiveOrder(o({ status: 'completed' })), false);
  assert.equal(S.isActiveOrder(o({ status: 'cancelled' })), false);
});

test('every status has a label and a tone; the labels match the brief', () => {
  assert.equal(S.STATUS_LABEL.preparing, 'Sedang disiapkan');
  assert.equal(S.STATUS_LABEL.completed, 'Selesai');
  assert.equal(S.STATUS_LABEL.cancelled, 'Dibatalkan');
  for (const s of ['pending', 'confirmed', 'preparing', 'completed', 'cancelled']) {
    assert.ok(S.STATUS_LABEL[s]);
    assert.ok(S.STATUS_TONE[s]);
  }
});

test('payment status falls back for rows read before the migration: completed = paid, anything else = unpaid', () => {
  assert.equal(S.paymentStatusOf(o({ status: 'completed' })), 'paid');
  assert.equal(S.paymentStatusOf(o({ status: 'pending' })), 'unpaid');
  assert.equal(S.paymentStatusOf(o({ status: 'cancelled' })), 'unpaid');
  assert.equal(S.paymentStatusOf(o({ status: 'preparing', payment_status: 'paid' })), 'paid');
  assert.equal(S.paymentStatusOf(o({ status: 'completed', payment_status: 'unpaid' })), 'unpaid', 'an explicit value always wins');
});

test('unknown status values are treated as completed (the pre-workflow meaning)', () => {
  assert.equal(S.statusOf({ status: 'weird' }), 'completed');
});

test('nextAction walks pending -> confirmed -> preparing -> completed and stops at the end', () => {
  assert.deepEqual(S.nextAction(o({ status: 'pending' })), { to: 'confirmed', label: 'Konfirmasi pesanan', needsPayment: false });
  assert.deepEqual(S.nextAction(o({ status: 'confirmed' })), { to: 'preparing', label: 'Proses pesanan', needsPayment: false });
  assert.equal(S.nextAction(o({ status: 'preparing', payment_status: 'unpaid' })).needsPayment, true);
  assert.equal(S.nextAction(o({ status: 'preparing', payment_status: 'paid' })).needsPayment, false);
  assert.equal(S.nextAction(o({ status: 'completed' })), null);
  assert.equal(S.nextAction(o({ status: 'cancelled' })), null);
});

test('canCancel: only active unpaid orders; paid and finished orders say why not', () => {
  assert.deepEqual(S.canCancel(o({ status: 'pending', payment_status: 'unpaid' })), { allowed: true });
  assert.deepEqual(S.canCancel(o({ status: 'preparing', payment_status: 'unpaid' })), { allowed: true });
  const paid = S.canCancel(o({ status: 'preparing', payment_status: 'paid' }));
  assert.equal(paid.allowed, false);
  assert.match(paid.reason, /sudah dibayar/);
  assert.equal(S.canCancel(o({ status: 'completed' })).allowed, false);
  assert.equal(S.canCancel(o({ status: 'cancelled' })).allowed, false);
});

test('search: customer name, order number (with or without #), product name, ignoring case and accents', () => {
  const order = o({ order_number: 'MF-260310-AB12' });
  const c = cust('c1', 'Budi Santoso', '081234567890');
  const items = [it('o1', 'Mie Ayam Spesial'), it('o1', 'Es Teh')];
  assert.equal(S.matchesOrderQuery(order, c, items, 'budi'), true);
  assert.equal(S.matchesOrderQuery(order, c, items, 'SANTOSO'), true);
  assert.equal(S.matchesOrderQuery(order, c, items, '#mf-260310'), true);
  assert.equal(S.matchesOrderQuery(order, c, items, 'ab12'), true);
  assert.equal(S.matchesOrderQuery(order, c, items, 'spesial'), true);
  assert.equal(S.matchesOrderQuery(order, c, items, 'Ménü Ayám'), false);
  assert.equal(S.matchesOrderQuery(order, c, [it('o1', 'Ménü Ayám')], 'menu ayam'), true, 'accents are folded');
  assert.equal(S.matchesOrderQuery(order, c, items, 'bakso'), false);
  assert.equal(S.matchesOrderQuery(order, c, items, ''), true);
  assert.equal(S.matchesOrderQuery(order, null, items, 'budi'), false);
});

test('search by phone works however the number is typed or stored (0812…, +62 812…, 62812…)', () => {
  const order = o();
  const c = cust('c1', 'Siti', '0812-3456-7890');
  for (const q of ['081234567890', '+62 812 3456 7890', '6281234567890', '3456', '812345']) {
    assert.equal(S.matchesOrderQuery(order, c, [], q), true, q);
  }
  assert.equal(S.matchesOrderQuery(order, c, [], '0899'), false);
  assert.equal(S.matchesOrderQuery(order, cust('c2', 'Tanpa', null), [], '0812'), false);
});

test('filterOrders combines status, payment, method, date range and query', () => {
  const orders = [
    o({ id: 'a', order_number: 'MF-A', status: 'pending', customer_id: 'c1', created_at: '2026-03-10T08:00:00' }),
    o({ id: 'b', order_number: 'MF-B', status: 'completed', payment_method: 'ewallet', customer_id: 'c2', created_at: '2026-03-11T09:00:00' }),
    o({ id: 'c', order_number: 'MF-C', status: 'cancelled', customer_id: 'c1', created_at: '2026-03-12T09:00:00' }),
    o({ id: 'd', order_number: 'MF-D', status: 'preparing', payment_status: 'paid', created_at: '2026-03-12T10:00:00' }),
  ];
  const lookups = { customers: S.indexCustomers([cust('c1', 'Budi', null), cust('c2', 'Sari', null)]), items: S.groupItemsByOrder([it('b', 'Es Teh')]) };
  const ids = (f) => S.filterOrders(orders, f, lookups).map((x) => x.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids({ statuses: S.ACTIVE_STATUSES }), ['a', 'd']);
  assert.deepEqual(ids({ statuses: S.HISTORY_STATUSES }), ['b', 'c']);
  assert.deepEqual(ids({ payment: 'paid' }), ['b', 'd']);
  assert.deepEqual(ids({ payment: 'unpaid' }), ['a', 'c']);
  assert.deepEqual(ids({ method: 'ewallet' }), ['b']);
  assert.deepEqual(ids({ from: '2026-03-11', to: '2026-03-11' }), ['b']);
  assert.deepEqual(ids({ from: '2026-03-12' }), ['c', 'd']);
  assert.deepEqual(ids({ query: 'budi' }), ['a', 'c']);
  assert.deepEqual(ids({ query: 'es teh' }), ['b']);
  assert.deepEqual(ids({ query: 'budi', statuses: ['pending'] }), ['a']);
  assert.deepEqual(ids({ payment: 'all', method: 'all', statuses: [] }), ['a', 'b', 'c', 'd'], 'neutral values filter nothing');
});

test('the date filter uses the local day of the order, not the UTC day', () => {
  const local = new Date(2026, 2, 10, 23, 30, 0); // 10 Mar 23:30 local time
  assert.equal(S.localDayOf(local.toISOString()), '2026-03-10');
  assert.equal(S.toLocalDay(new Date(2026, 0, 5)), '2026-01-05');
});

test('active queue is oldest-first, history is newest-first', () => {
  const list = [o({ id: 'x', order_number: 'MF-2', created_at: '2026-03-10T10:00:00Z' }), o({ id: 'y', order_number: 'MF-1', created_at: '2026-03-10T09:00:00Z' }), o({ id: 'z', order_number: 'MF-3', created_at: '2026-03-10T11:00:00Z' })];
  assert.deepEqual(S.sortActive(list).map((x) => x.id), ['y', 'x', 'z']);
  assert.deepEqual(S.sortHistory(list).map((x) => x.id), ['z', 'x', 'y']);
});

test('countByStatus counts every status', () => {
  assert.deepEqual(S.countByStatus([o({ status: 'pending' }), o({ status: 'pending' }), o({ status: 'completed' })]), { pending: 2, confirmed: 0, preparing: 0, completed: 1, cancelled: 0 });
});

test('branchMatches: same branch or unknown branch shows; another branch does not', () => {
  assert.equal(S.branchMatches({ branch_name: 'Cabang A' }, 'Cabang A'), true);
  assert.equal(S.branchMatches({ branch_name: 'Cabang B' }, 'Cabang A'), false);
  assert.equal(S.branchMatches({ branch_name: null }, 'Cabang A'), true);
  assert.equal(S.branchMatches({ branch_name: 'Cabang B' }, null), true);
});

test('parseClearResult is defensive about what comes back from the database', () => {
  assert.deepEqual(S.parseClearResult(null), { total: 0, cancelled: 0, skipped: [] });
  assert.deepEqual(S.parseClearResult({ total: 3, cancelled: 2, skipped: [{ id: 'x', order_number: 'MF-9', reason: 'Sudah dibayar' }] }), { total: 3, cancelled: 2, skipped: [{ id: 'x', order_number: 'MF-9', reason: 'Sudah dibayar' }] });
  const odd = S.parseClearResult({ cancelled: '2', skipped: [null, 5, { order_number: 7 }] });
  assert.equal(odd.cancelled, 2);
  assert.equal(odd.skipped.length, 1);
  assert.equal(odd.total, 3, 'total is never lower than cancelled + skipped');
});

test('describeClearResult tells how many were processed and explains every skipped order', () => {
  assert.equal(S.describeClearResult({ total: 0, cancelled: 0, skipped: [] }).title, 'Tidak ada pesanan aktif');
  const all = S.describeClearResult({ total: 2, cancelled: 2, skipped: [] });
  assert.equal(all.tone, 'success');
  assert.match(all.detail, /2 pesanan dikosongkan/);
  const part = S.describeClearResult({ total: 3, cancelled: 2, skipped: [{ order_number: 'MF-7', reason: 'Pesanan #MF-7 sudah dibayar' }] });
  assert.equal(part.tone, 'warning');
  assert.match(part.detail, /2 pesanan dikosongkan/);
  assert.match(part.detail, /1 dilewati/);
  assert.match(part.detail, /MF-7/);
  assert.equal(S.describeClearResult({ total: 1, cancelled: 0, skipped: [{ order_number: 'MF-1', reason: 'x' }] }).tone, 'info');
});

test('matchesTerms: the shared search used by orders and by customer requests', () => {
  assert.equal(S.matchesTerms(['Budi', 'Mie Ayam'], '0812345', 'mie'), true);
  assert.equal(S.matchesTerms(['Budi'], '0812-345-678', '+62 812 345'), true);
  assert.equal(S.matchesTerms(['Budi'], null, 'sari'), false);
  assert.equal(S.matchesTerms(['Budi'], null, ''), true);
  assert.equal(S.matchesTerms([null, undefined, 'Es Teh'], null, 'teh'), true);
});

test('relativeAge says how long an order has been waiting', () => {
  const now = new Date('2026-03-10T12:00:00Z').getTime();
  assert.equal(S.relativeAge('2026-03-10T11:59:40Z', now), 'Baru saja');
  assert.equal(S.relativeAge('2026-03-10T11:55:00Z', now), '5 menit lalu');
  assert.equal(S.relativeAge('2026-03-10T09:00:00Z', now), '3 jam lalu');
  assert.equal(S.relativeAge('2026-03-08T12:00:00Z', now), '2 hari lalu');
  assert.match(S.relativeAge('2026-02-01T12:00:00Z', now), /2026/);
  assert.equal(S.relativeAge('nonsense', now), '');
  assert.equal(S.relativeAge('2026-03-10T12:05:00Z', now), 'Baru saja', 'a clock a few minutes ahead is not "in the future"');
});

test('a late Realtime event never moves an order back to an older version', () => {
  const now = { updated_at: '2026-03-10T10:00:05.000Z' };
  assert.equal(S.isStaleOrderUpdate(now, { updated_at: '2026-03-10T10:00:01.000Z' }), true);
  assert.equal(S.isStaleOrderUpdate(now, { updated_at: '2026-03-10T10:00:05.000Z' }), false, 'the same version is not stale');
  assert.equal(S.isStaleOrderUpdate(now, { updated_at: '2026-03-10T10:00:09.000Z' }), false);
  assert.equal(S.isStaleOrderUpdate(undefined, now), false);
  assert.equal(S.isStaleOrderUpdate({}, now), false, 'rows from before migration 005 have no updated_at: never blocked');
  assert.equal(S.isStaleOrderUpdate(now, {}), false);
});
