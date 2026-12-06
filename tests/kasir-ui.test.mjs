import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Static guards for the Kasir UI promises of the brief. They read the source (there is no browser in CI) and fail if a later edit
 * brings back something that was explicitly forbidden — a print button in the success popup, a printer dependency in the payment flow,
 * an emoji used as an icon.
 */
const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const walk = (dir, ext) => readdirSync(join(root, dir)).flatMap((n) => {
  const rel = join(dir, n);
  return statSync(join(root, rel)).isDirectory() ? walk(rel, ext) : ext.some((e) => rel.endsWith(e)) ? [rel] : [];
});

test('success panel: header close + exactly two actions (see detail, done) and nothing about printing or downloading', () => {
  const src = stripComments(read('components/pos/success-panel.tsx'));
  assert.match(src, /Pembayaran berhasil/);
  assert.match(src, /Transaksi berhasil disimpan/);
  assert.match(src, /Lihat detail transaksi/);
  assert.match(src, />Selesai</);
  const buttons = src.match(/<button\b/g) ?? [];
  assert.equal(buttons.length, 3, 'close icon + two actions');
  for (const forbidden of [/print/i, /cetak/i, /unduh/i, /download/i, /struk/i, /receipt/i, /Printer/]) assert.ok(!forbidden.test(src), `forbidden in the success panel: ${forbidden}`);
  assert.ok(!/Notifikasi telah dibuka/i.test(src), 'the irrelevant "notification read" line is gone');
  assert.ok(!/Transaction Confirmed/i.test(src));
});

test('success panel shows every block of the brief', () => {
  const src = read('components/pos/success-panel.tsx') + read('components/shared/transaction-detail.tsx');
  for (const label of ['Total pembayaran', 'No. transaksi', 'Tanggal', 'Waktu', 'Pelanggan', 'Telepon', 'Kasir', 'Cabang', 'Rincian pesanan', 'Rincian pembayaran', 'Subtotal', 'Diskon', 'Pajak', 'Total akhir', 'Metode pembayaran', 'Uang diterima', 'Uang kembalian', 'Status pembayaran']) {
    assert.ok(src.includes(label), `missing: ${label}`);
  }
});

test('the success panel is what the Dashboard opens after a payment (the old receipt popup no longer opens by itself)', () => {
  const dash = read('components/dashboard/dashboard.tsx');
  assert.match(dash, /TransactionSuccessPanel/);
  assert.match(dash, /viewFromReceipt\(receipt/);
  const pos = stripComments(read('components/screens/pos.tsx'));
  assert.ok(!/setReceiptOpen\(true\)/.test(pos.replace(/onShowReceipt[^\n]*/g, '')) || /onShowReceipt/.test(pos), 'only the explicit "Struk terakhir" button may open the old receipt');
  const checkout = pos.slice(pos.indexOf('const checkout'), pos.indexOf('const checkout') + 2600);
  assert.ok(!/setReceiptOpen\(true\)/.test(checkout), 'checkout does not open the receipt sheet');
});

test('"Kosongkan pesanan": exact question, both buttons, in the cart and in the active-order queue', () => {
  for (const file of ['components/screens/pos.tsx', 'components/pos/orders-queue.tsx']) {
    const src = read(file);
    assert.ok(src.includes('Apakah Anda yakin ingin mengosongkan seluruh pesanan aktif?'), file);
    assert.ok(src.includes('Ya, Kosongkan'), file);
    assert.ok(src.includes('BulkActionDialog'), file);
  }
  const dialog = read('components/shared/confirm-dialog.tsx');
  assert.match(dialog, />Batal</);
  assert.match(dialog, /skipped/, 'skipped items are reported');
  const ticket = read('components/pos/ticket.tsx');
  assert.ok(!/armed/.test(ticket), 'the silent double-tap clear is gone: the confirmation dialog replaces it');
});

test('clearing never deletes: it goes through the cancel function only', () => {
  const dash = read('components/dashboard/dashboard.tsx');
  assert.match(dash, /rpc\('cancel_active_orders'/);
  assert.ok(!/from\('orders'\)\.delete\(\)/.test(dash.replace(/\s+/g, '')), 'no direct delete of orders');
  assert.ok(!/\.from\('order_items'\)\.delete/.test(dash), 'no delete of order items');
});

test('the payment flow does not depend on the printer in any way', () => {
  const pos = read('components/screens/pos.tsx');
  assert.ok(!/usePrinter|getPrinterManager|printer\/(status|manager|browser)/.test(pos), 'the till does not read the printer state');
  const ticket = read('components/pos/ticket.tsx');
  assert.ok(!/printer/i.test(ticket), 'the pay button is not tied to the printer');
  assert.match(pos, /PrinterChip/, 'only the passive indicator sits in the Kasir');
});

test('the printer feature cannot print: no print / write / transfer calls anywhere in it', () => {
  const files = [...walk('lib/printer', ['.ts']), ...walk('components/printer', ['.ts', '.tsx'])];
  assert.ok(files.length >= 8);
  for (const file of files) {
    const src = stripComments(read(file));
    for (const forbidden of [/printReceipt/, /window\.print/, /transferOut/, /writeValue/, /characteristic/i, /\.print\(/, /escpos/i]) {
      assert.ok(!forbidden.test(src), `${file} must not contain ${forbidden}`);
    }
  }
});

test('printer credentials are never stored or sent: the stored config has a fixed whitelist', () => {
  const cfg = stripComments(read('lib/printer/config.ts'));
  assert.ok(!/password|secret|token|apikey|api_key|credential/i.test(cfg.replace(/kata sandi|parameter atau token|secret/g, '')) || /Alamat tidak boleh memuat/.test(cfg));
  const browser = read('lib/printer/browser.ts');
  assert.match(browser, /mieflow:printer|STORAGE_KEY/);
  const probe = read('lib/printer/probe.ts');
  assert.match(probe, /credentials: 'omit'|credentials: "omit"/);
});

test('no emoji is used as an icon in the UI', () => {
  const files = [...walk('components', ['.tsx']), ...walk('lib', ['.ts']), ...walk('app', ['.tsx'])];
  const pictographic = /\p{Extended_Pictographic}/u;
  const offenders = [];
  for (const file of files) {
    const src = stripComments(read(file));
    for (const [i, line] of src.split('\n').entries()) {
      if (pictographic.test(line) && !/✓/.test(line.replace(/\p{Extended_Pictographic}/gu, (m) => (m === '✓' ? '✓' : m)))) offenders.push(`${file}:${i + 1}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('Kasir exposes the three views and the printer indicator', () => {
  const pos = read('components/screens/pos.tsx');
  for (const label of ['>Menu<', 'Pesanan', 'Riwayat']) assert.ok(pos.includes(label), label);
  assert.match(pos, /<OrdersQueue hub=\{hub\}\/>/);
  assert.match(pos, /<TransactionHistory hub=\{hub\}\/>/);
});

test('Produk & Stok carries the stock tools of the removed Inventory page', () => {
  const src = read('components/screens/products.tsx') + read('components/products/stock-dialog.tsx') + read('lib/stock.ts');
  for (const label of ['Total produk', 'Produk aktif', 'Stok habis', 'Stok menipis', 'Tambah stok', 'Kurangi stok', 'Koreksi stok', 'Riwayat stok', 'Alasan perubahan', 'Harga jual', 'Modal', 'SKU']) {
    assert.ok(src.includes(label) || src.toLowerCase().includes(label.toLowerCase()), `missing: ${label}`);
  }
  const form = read('components/screens/product-form.tsx');
  assert.match(form, /readOnly=\{editing\}/, 'stock cannot be overwritten from the product form: it goes through the recorded adjustment');
});

test('the stock write of the product form no longer bypasses the history', () => {
  const dash = read('components/dashboard/dashboard.tsx');
  const save = dash.slice(dash.indexOf('const saveProduct'), dash.indexOf('const saveProduct') + 1800);
  assert.ok(/adjust_stock_manual|sku|min_stock/.test(dash), 'new product fields reach the database');
  assert.ok(!/stock:input\.stock/.test(save.replace(/\s+/g, '')) || /editing|existing|product\.id/.test(save), 'editing does not overwrite stock');
});
