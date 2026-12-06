import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const { digitsOnly, groupDigits, parseDraft, draftFromProduct, emptyDraft, MAX_MONEY_DIGITS } = load('lib/products');
const draft = (over = {}) => ({ ...emptyDraft(), name: 'Mie Ayam', price: '18000', ...over });

test('digitsOnly: strips formatting, leading zeros and anything past the column limit', () => {
  assert.equal(digitsOnly('Rp 12.500'), '12500');
  assert.equal(digitsOnly('007'), '7');
  assert.equal(digitsOnly('0'), '0');
  assert.equal(digitsOnly(null), '');
  assert.equal(digitsOnly('12345678901234').length, MAX_MONEY_DIGITS);
  assert.equal(digitsOnly('12345', 3), '123');
});

test('groupDigits: id-ID thousand separators, empty stays empty', () => {
  assert.equal(groupDigits('12500'), '12.500');
  assert.equal(groupDigits('1250000'), '1.250.000');
  assert.equal(groupDigits(''), '');
});

test('parseDraft: a valid draft becomes typed input with trimmed text and null for empty optional fields', () => {
  const { input, errors } = parseDraft(draft({ name: '  Mie Ayam  ', description: ' enak ', stock: '12', category_id: '' }));
  assert.deepEqual(errors, {});
  assert.deepEqual(input, { name: 'Mie Ayam', description: 'enak', price: 18000, stock: 12, image_url: null, category_id: null, is_active: true, sku: null, min_stock: 5 });
});

test('parseDraft: name and price are required, price 0 is allowed', () => {
  const empty = parseDraft(emptyDraft());
  assert.equal(empty.errors.name, 'Nama produk minimal 2 karakter.');
  assert.equal(empty.errors.price, 'Harga jual wajib diisi.');
  assert.equal(parseDraft(draft({ name: 'A' })).errors.name, 'Nama produk minimal 2 karakter.');
  const free = parseDraft(draft({ price: '0' }));
  assert.deepEqual(free.errors, {});
  assert.equal(free.input.price, 0);
});

test('draftFromProduct: null product gives an empty draft, nulls become empty strings, money is rounded', () => {
  assert.deepEqual(draftFromProduct(null), emptyDraft());
  const d = draftFromProduct({ name: 'Es Teh', description: null, price: 5000.4, stock: 7.9, image_url: null, category_id: null, is_active: false });
  assert.deepEqual(d, { name: 'Es Teh', description: '', price: '5000', stock: '7', image_url: null, category_id: '', is_active: false, sku: '', min_stock: '5' });
});

test('draft -> input round trip keeps an existing product unchanged', () => {
  const p = { name: 'Bakso Urat', description: 'Jumbo', price: 15000, stock: 9, image_url: 'https://x/y.webp', category_id: 'c3', is_active: true, sku: 'BKS-01', min_stock: 8 };
  assert.deepEqual(parseDraft(draftFromProduct(p)).input, p);
});

test('the product form has no cost field: input never carries `cost`, stray values are ignored', () => {
  const { input } = parseDraft({ ...draft(), cost: '9000' });
  assert.equal('cost' in input, false);
  assert.equal('cost' in emptyDraft(), false);
});

test('SKU: trimmed, optional (empty becomes null) and limited to safe characters', () => {
  assert.equal(parseDraft(draft({ sku: '  MIE-001  ' })).input.sku, 'MIE-001');
  assert.equal(parseDraft(draft({ sku: 'mie   ayam' })).input.sku, 'mie ayam', 'inner spaces collapse');
  assert.equal(parseDraft(draft({ sku: '' })).input.sku, null);
  assert.equal(parseDraft(draft({ sku: '   ' })).input.sku, null);
  assert.deepEqual(parseDraft(draft({ sku: 'A/B-1.2_x' })).errors, {});
  assert.match(parseDraft(draft({ sku: 'A'.repeat(41) })).errors.sku, /maksimal 40/);
  assert.match(parseDraft(draft({ sku: 'MIE<script>' })).errors.sku, /hanya boleh/);
});

test('minimum stock: defaults to 5 (the old fixed threshold), 0 is allowed, negatives are refused', () => {
  assert.equal(emptyDraft().min_stock, '5');
  assert.equal(parseDraft(draft({ min_stock: '' })).input.min_stock, 5);
  assert.equal(parseDraft(draft({ min_stock: '0' })).input.min_stock, 0);
  assert.equal(parseDraft(draft({ min_stock: '12' })).input.min_stock, 12);
  assert.match(parseDraft(draft({ min_stock: '-1' })).errors.min_stock, /tidak valid/);
});

test('draftFromProduct reads sku and min_stock, and tolerates rows from before the migration', () => {
  assert.equal(draftFromProduct({ name: 'A', price: 1, stock: 1, is_active: true, sku: 'X-1', min_stock: 3 }).min_stock, '3');
  assert.equal(draftFromProduct({ name: 'A', price: 1, stock: 1, is_active: true, sku: 'X-1', min_stock: 3 }).sku, 'X-1');
  const old = draftFromProduct({ name: 'A', price: 1, stock: 1, is_active: true });
  assert.equal(old.sku, '');
  assert.equal(old.min_stock, '5');
});
