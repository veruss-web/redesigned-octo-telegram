# Operations & Release Checklist

Use this checklist before presenting Mie-kelar to a client or promoting a release to production.

## Code quality

- [ ] `npm install` completes without fatal errors.
- [ ] `npm run verify` passes (typecheck, lint, tests, build) and CI is green.
- [ ] No real `.env` secrets are committed.
- [ ] Historical fix notes are not used as the primary deployment instructions.

## POS workflow

- [ ] Products load correctly.
- [ ] POS search returns the expected products.
- [ ] Cart quantity changes correctly.
- [ ] Totals/subtotals are correct.
- [ ] Payment methods match the current product requirement: Cash, E-Wallet, ATM.
- [ ] Checkout creates the expected transaction.
- [ ] Transaction number opens the correct transaction/history record.
- [ ] Successful payment produces the expected notification/toast behavior.
- [ ] Receipt contains the required transaction and item information.

## Kasir: orders, history, printer

- [ ] After a payment the success panel shows the real total, number, date, time, customer, cashier, branch, every line, subtotal, discount, final total, method, amount received, change and payment status, with only "Lihat detail transaksi" and "Selesai" (no print or download).
- [ ] Pesanan: a customer's open menu targets appear as "Menunggu konfirmasi"; Konfirmasi → Proses → Selesaikan (payment) works; Batalkan returns stock; a paid order cannot be cancelled.
- [ ] A new order created on another device appears without reloading the page.
- [ ] Search by customer name, phone number, order number and product name works in Pesanan and Riwayat; the status / payment / date / method filters combine.
- [ ] "Kosongkan pesanan" (ticket and Pesanan) asks "Apakah Anda yakin ingin mengosongkan seluruh pesanan aktif?", reports how many were processed and why any were skipped, and deletes nothing.
- [ ] Riwayat never lists active orders, and Pesanan never lists finished ones.

### Printer connection (status only, no printing)

The indicator in the Kasir header and the panel under Pengaturan report the real state of the connection: *terhubung, terputus, belum dikonfigurasi, memeriksa koneksi, koneksi tidak tersedia, perangkat tidak didukung*. A toast appears only when the state really changes.

| Connection | Works on | Notes |
|---|---|---|
| Bluetooth | Chrome / Edge on Android, Windows, macOS, Linux, ChromeOS, over HTTPS | Not on iPhone / iPad (no Web Bluetooth in Safari). After a page reload the browser may not return the device without a new pick, then the state is "terputus" with an instruction. |
| USB | Chrome / Edge on desktop and Android, over HTTPS | Not on iPhone / iPad. The device must not be claimed by another app. |
| LAN / WiFi | Any browser | A browser cannot open a raw TCP connection, so a **print bridge** on the shop network must answer `GET {address}/status` with `{"online": true}` and allow CORS from the app's origin. An HTTPS app cannot call a plain-HTTP bridge except `localhost`; use HTTPS on the bridge. Only the bridge address is stored (no credentials: addresses carrying a password or token are refused). |

The printer never blocks a payment and nothing prints automatically. Verify with real hardware before relying on it; the author tested the logic with simulated devices only.

## Master data

- [ ] Products CRUD
- [ ] Categories CRUD
- [ ] Customers CRUD
- [ ] Inventory adjustment
- [ ] Inventory adjustment on two devices at once: the second one shows “stok sudah berubah di perangkat lain” and refreshes the number instead of overwriting
- [ ] Deleting a category / customer / product updates every screen immediately (no stale label until reload)
- [ ] Product image upload

## Reporting

- [ ] Dashboard totals are calculated from database records.
- [ ] Analytics filters operate correctly.
- [ ] Transaction history search/filter/pagination work as intended.

## Responsive QA

Test at least one small phone, one tablet, and one desktop viewport.

Check:

- [ ] Sidebar/navigation
- [ ] Global search
- [ ] POS catalog and checkout
- [ ] Product forms
- [ ] Inventory forms
- [ ] Transaction history
- [ ] Tables/cards
- [ ] Dialogs and dropdowns
- [ ] Receipt/print layout

## Security QA

- [ ] RLS is enabled for tenant-owned tables.
- [ ] User A cannot read User B's business records.
- [ ] User A cannot modify User B's records.
- [ ] Storage access follows the intended ownership model.
- [ ] Production credentials are stored only in environment configuration.

## Client handover

Provide the client with:

- production URL
- admin/test account procedure
- Supabase project ownership/access arrangement
- backup/migration procedure
- short user guide
- known limitations, if any
