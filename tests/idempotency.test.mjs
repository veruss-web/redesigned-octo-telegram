import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const I = load('lib/idempotency');

test('newRequestId returns valid, unique v4 UUIDs', () => {
  const ids = new Set(Array.from({ length: 50 }, () => I.newRequestId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, I.UUID_RE);
});

test('the key store hands out ONE key per scope until it is released (double tap / retry share it)', () => {
  let n = 0;
  const store = I.createKeyStore(() => `key-${++n}`);
  const first = store.get('sale');
  assert.equal(store.get('sale'), first, 'second tap reuses the same key');
  assert.equal(store.peek('sale'), first);
  assert.notEqual(store.get('other'), first, 'another action has its own key');
  store.release('sale');
  assert.equal(store.peek('sale'), null);
  assert.notEqual(store.get('sale'), first, 'after release the next action is a new one');
});

test('isNetworkError recognises "no answer" failures but not definitive server errors', () => {
  for (const m of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed', 'request timed out', 'fetch failed']) {
    assert.equal(I.isNetworkError(new Error(m)), true, m);
  }
  assert.equal(I.isNetworkError({ name: 'AbortError', message: 'aborted' }), true);
  for (const m of ['Stok Mie tidak mencukupi (tersisa 2)', 'Uang tunai kurang', 'Keranjang kosong']) {
    assert.equal(I.isNetworkError(new Error(m)), false, m);
  }
  assert.equal(I.isNetworkError(null), false);
});
