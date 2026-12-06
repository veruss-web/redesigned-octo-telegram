# Database & Supabase Guide

## Purpose

Mie-kelar uses Supabase PostgreSQL as its persistent data layer. The application does not use browser `localStorage` for business data.

## Setup

1. Create or select the Supabase project that will own the data.
2. Open **SQL Editor** and run [`supabase/schema.sql`](../supabase/schema.sql). It is the only script a new project needs.
3. Authentication: the app uses email + password (`signUp`, `signInWithPassword`). If **Confirm email** is enabled in Supabase,
   new users must confirm their address before they can sign in.
4. Storage: `schema.sql` creates the `product-images` bucket and its policies (uploads are limited to the signed-in user's folder).
5. Put the **Project URL** and **publishable key** of this same project in the environment variables (see `.env.local.example`).
6. Sign in with a test account and run the verification checklist below.

`schema.sql` is idempotent (`create … if not exists`, `drop … if exists`). Re-running it on an existing project only adds what is missing.
One side effect to know about: rows that have no `owner_id` (data from before multi-user support) are assigned to the **oldest** account.
The end of the file contains a commented-out helper to hand such rows to a different account.

### SQL files

| File | Role |
|---|---|
| `supabase/schema.sql` | Canonical, idempotent setup: tables, owner backfill, indexes, RLS, Storage policies, notifications, payment constraint, `create_sale` |
| `supabase/migrations/001_drop_legacy_create_sale.sql` | Existing databases: drop the old 4-argument `create_sale` overload |
| `supabase/migrations/002_notifications.sql` | Existing databases created with an older `schema.sql`: add the `notifications` table |
| `supabase/legacy/` | Archived historical scripts, kept for reference only. Do not run them |

Details: [`supabase/README.md`](../supabase/README.md).

## Multi-user security model

Tenant isolation is by authenticated Supabase user:

```text
Authenticated user
        │
        └── auth.uid()
              │
              └── owner_id on every tenant-owned record
```

Row Level Security on every tenant-owned table restricts reads and writes to rows where `owner_id = auth.uid()`.
The `create_sale` function is `security definer`, so it re-checks ownership itself (products, customer) instead of relying on RLS.
Do not disable RLS to make the frontend work.

## Core data

| Table | Purpose |
|---|---|
| `categories` | Product categories. Name is unique per owner (`categories_owner_name_unique`) |
| `products` | Catalog and stock (`stock >= 0` is enforced by a check constraint). `sku` (unique per shop, optional) and `min_stock` (per-product low-stock threshold, default 5) come from migration 005. The `cost` column is kept (default 0); it is read-only in the app: the Produk page shows "Modal" only when it holds a value, and the product form has no cost field |
| `customers` | Customers; `notes` also holds order targets (“Mie Level 3 10”) |
| `orders`, `order_items` | Transactions and customer orders. `status` is `pending` → `confirmed` → `preparing` → `completed`, or `cancelled`; `payment_status` is `unpaid` / `paid`; each order keeps a snapshot of `cashier_name` and `branch_name`, an idempotency `request_id`, and `stock_reserved`. Payment method is one of `cash`, `ewallet`, `atm` (old `qris` / `card` rows remain valid). `order_items.variant` is shown when it has a value (the app has no variant management yet) |
| `stock_movements` | Audit trail of EVERY stock change: `kind` (add, reduce, correction, initial, edit, sale_reserve, sale_release, order_reserve, order_cancel), `note` (the reason), `stock_after`. A trigger on `products.stock` records any change a client makes directly, so nothing can go unrecorded |
| `notifications` | Notification center entries |
| `promotions` | Reserved for promotions |

Foreign keys use `ON DELETE SET NULL` for category → product, customer → order and product → order item, so history survives deletions.

## Functions (all `security definer`, tenant-scoped through `auth.uid()`, callable only by signed-in users)

| Function | What it guarantees |
|---|---|
| `create_sale(customer, method, paid, items, note, request_id, branch)` | One atomic checkout. The same `request_id` can never create a second order (double tap, retry after a network error): the first order is returned with `replayed: true`. Stock was already reserved by the cart (`adjust_product_stock`), so it is not decremented again. Only the 7-argument version exists. |
| `adjust_product_stock(product, delta)` | Cart reservation / release; row-locked, never below zero, writes its own movement. |
| `place_customer_order(customer, items, note, request_id, branch, confirm)` | Creates a customer order from product ids + quantities (prices are read server-side); with `confirm` it reserves the stock in the same transaction. Idempotent per `request_id`. |
| `advance_order(order, to, method, paid, reason)` | `pending → confirmed → preparing → completed` or `cancelled`. Row-locked; repeating the same step is a no-op; a finished order cannot change; completing needs a valid payment (cash must cover the total); a **paid order can never be cancelled**. |
| `cancel_active_orders(reason, branch)` | "Kosongkan pesanan": cancels every active **unpaid** order of this shop (and branch), gives the stock back, **skips and reports** every order that cannot be cancelled. Never deletes. |
| `adjust_stock_manual(product, mode, quantity, reason)` | Add / reduce / correct stock from the Produk page. A reason of 3–160 characters is mandatory; the movement is written in the same transaction. |

Internal helpers (`_reserve_order_stock`, `_release_order_stock`, `_cancel_order`, `_order_json`) are not callable through the API.

Stock is only ever decremented once per unit: at the moment it enters the cart (cash sale) or when a customer order is confirmed.
Cancelling a confirmed order gives it back exactly once (`orders.stock_reserved`).

## Verification checklist

- [ ] Sign-in and "Lupa password" (6-digit code mailed to the client, typed on the site, then the new-password form) work; accounts are created by the admin and public sign-up is disabled.
- [ ] Product, category and customer create / edit / delete work.
- [ ] Deleting a category or customer does not break existing products / orders.
- [ ] Stock adjustments on the Produk page persist and appear in the product's stock history with their reason.
- [ ] Changing `products.stock` directly in the SQL editor still creates a `stock_movements` row (kind `edit`).
- [ ] Checkout creates the order and its items; pressing Bayar twice quickly creates ONE order.
- [ ] A customer order can be confirmed, prepared, completed (paid) and cancelled; cancelling returns the stock once.
- [ ] "Kosongkan pesanan" skips an already paid order and says why.
- [ ] Run the checklist at the bottom of `supabase/migrations/005_orders_workflow_stock.sql`.
- [ ] Transaction history and analytics show only the signed-in user's data.
- [ ] A second account sees none of the first account's data (RLS).
- [ ] Product image upload works.
- [ ] Notifications persist after a reload.

## Production safety

Test migrations on a backup or staging project first. Take a backup before running anything on production.
