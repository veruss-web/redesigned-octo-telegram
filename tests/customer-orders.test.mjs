import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const C = load('lib/customer-orders');

const products = [
  { id: 'p1', name: 'Mie Level 3', price: 15000, stock: 50, image_url: 'https://img/m.webp', is_active: true },
  { id: 'p2', name: 'Es Teh', price: 5000, stock: 3, image_url: null, is_active: true },
  { id: 'p3', name: 'Bakso', price: 12000, stock: 40, image_url: null, is_active: false },
];
const budi = { id: 'c1', name: 'Budi', phone: '0812', notes: 'Mie Level 3 10\nEs Teh 2' };
const order = (id, customer_id, status) => ({ id, customer_id, status });
const line = (order_id, product_id, quantity, name = 'x') => ({ id: `${order_id}-${product_id}`, order_id, product_id, product_name: name, quantity });

test('a target with no history becomes a request with prices, subtotals and a total taken from the products', () => {
  const [r] = C.deriveCustomerRequests([budi], [], [], products);
  assert.equal(r.customerName, 'Budi');
  assert.equal(r.lines.length, 2);
  assert.deepEqual(r.lines[0], { productId: 'p1', name: 'Mie Level 3', quantity: 10, unitPrice: 15000, subtotal: 150000, imageUrl: 'https://img/m.webp', stock: 50, shortage: 0 });
  assert.equal(r.total, 160000);
  assert.equal(r.itemCount, 12);
  assert.equal(r.orderable, true);
});

test('what was already completed is not requested again; a finished customer has no request', () => {
  const orders = [order('o1', 'c1', 'completed')];
  const items = [line('o1', 'p1', 4)];
  const [r] = C.deriveCustomerRequests([budi], orders, items, products);
  assert.equal(r.lines.find((l) => l.productId === 'p1').quantity, 6);
  const done = C.deriveCustomerRequests([budi], [order('o1', 'c1', 'completed')], [line('o1', 'p1', 10), line('o1', 'p2', 2)], products);
  assert.deepEqual(done, []);
});

test('units held by an ACTIVE order are not offered a second time (no double order)', () => {
  for (const status of ['pending', 'confirmed', 'preparing']) {
    const [r] = C.deriveCustomerRequests([budi], [order('o1', 'c1', status)], [line('o1', 'p1', 10)], products);
    assert.equal(r.lines.some((l) => l.productId === 'p1'), false, status);
    assert.equal(r.lines.find((l) => l.productId === 'p2').quantity, 2);
  }
  assert.deepEqual(C.deriveCustomerRequests([budi], [order('o1', 'c1', 'confirmed')], [line('o1', 'p1', 10), line('o1', 'p2', 2)], products), []);
});

test('a cancelled order gives the quantity back to the request', () => {
  const [r] = C.deriveCustomerRequests([budi], [order('o1', 'c1', 'cancelled')], [line('o1', 'p1', 10)], products);
  assert.equal(r.lines.find((l) => l.productId === 'p1').quantity, 10);
});

test('active orders of OTHER customers are ignored', () => {
  const [r] = C.deriveCustomerRequests([budi], [order('o1', 'c2', 'confirmed')], [line('o1', 'p1', 10)], products);
  assert.equal(r.lines.find((l) => l.productId === 'p1').quantity, 10);
});

test('stock shortage blocks confirming and says which product is short', () => {
  const [r] = C.deriveCustomerRequests([budi], [], [], products, (p) => (p.id === 'p2' ? 1 : p.stock));
  assert.equal(r.lines.find((l) => l.productId === 'p2').shortage, 1);
  assert.equal(r.orderable, false);
  assert.match(C.requestBlocker(r), /Es Teh kurang 1 \(tersisa 1\)/);
});

test('menu that does not exist or is switched off is reported, never ordered', () => {
  const ghost = { id: 'c2', name: 'Sari', phone: null, notes: 'Menu Hantu 2\nBakso 3' };
  const [r] = C.deriveCustomerRequests([ghost], [], [], products);
  assert.deepEqual(r.lines, []);
  assert.deepEqual(r.blocked.map((b) => [b.name, b.reason]), [['Menu Hantu', 'no-product'], ['Bakso', 'inactive']]);
  assert.equal(r.orderable, false);
  assert.match(C.requestBlocker(r), /belum ada di daftar produk/);
});

test('customers without a target, and requests sort by customer name', () => {
  const none = { id: 'c3', name: 'Tanpa', phone: null, notes: 'cuma catatan' };
  const adi = { id: 'c4', name: 'Adi', phone: null, notes: 'Es Teh 1' };
  const out = C.deriveCustomerRequests([budi, none, adi], [], [], products);
  assert.deepEqual(out.map((r) => r.customerName), ['Adi', 'Budi']);
});

test('only product ids and quantities go to the database (prices are decided server-side)', () => {
  const [r] = C.deriveCustomerRequests([budi], [], [], products);
  assert.deepEqual(C.requestPayload(r), [{ product_id: 'p1', quantity: 10 }, { product_id: 'p2', quantity: 2 }]);
  assert.deepEqual(Object.keys(C.requestPayload(r)[0]).sort(), ['product_id', 'quantity']);
});

test('the idempotency scope is stable for the same request and changes when the request changes', () => {
  const [a] = C.deriveCustomerRequests([budi], [], [], products);
  const [b] = C.deriveCustomerRequests([budi], [], [], products);
  assert.equal(C.requestScope(a), C.requestScope(b));
  const [c] = C.deriveCustomerRequests([budi], [order('o1', 'c1', 'completed')], [line('o1', 'p1', 4)], products);
  assert.notEqual(C.requestScope(a), C.requestScope(c));
});

test('requests are searchable by customer name, phone and menu name', () => {
  const [r] = C.deriveCustomerRequests([{ ...budi, phone: '0812-345-678' }], [], [], products);
  assert.equal(C.matchesRequestQuery(r, 'budi'), true);
  assert.equal(C.matchesRequestQuery(r, '+62 812 345'), true);
  assert.equal(C.matchesRequestQuery(r, 'es teh'), true);
  assert.equal(C.matchesRequestQuery(r, 'bakso'), false);
  assert.equal(C.matchesRequestQuery(r, ''), true);
});
