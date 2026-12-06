import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Static guards for supabase/migrations/005_orders_workflow_stock.sql and supabase/schema.sql.
 * They cannot run the SQL (no PostgreSQL in CI): they pin the safety properties so a later edit cannot silently remove one.
 * The real verification is the checklist at the bottom of the migration, to be run on Supabase.
 */
const root = process.cwd();
const migration = readFileSync(join(root, 'supabase/migrations/005_orders_workflow_stock.sql'), 'utf8');
const schema = readFileSync(join(root, 'supabase/schema.sql'), 'utf8');

const PUBLIC_RPC = ['adjust_product_stock', 'adjust_stock_manual', 'create_sale', 'place_customer_order', 'advance_order', 'cancel_active_orders'];
const INTERNAL = ['_order_json', '_reserve_order_stock', '_release_order_stock', '_cancel_order'];

function fnBody(sql, name) {
  const start = sql.search(new RegExp(`create or replace function public\\.${name}\\(`));
  assert.ok(start >= 0, `function ${name} is defined`);
  const end = sql.indexOf('$$;', sql.indexOf('as $$', start));
  assert.ok(end > start, `function ${name} has a body`);
  return sql.slice(start, end + 3);
}

test('the migration and schema.sql define every function', () => {
  for (const name of [...PUBLIC_RPC, ...INTERNAL, 'current_cashier_name', 'audit_product_stock']) {
    assert.ok(fnBody(migration, name), `migration: ${name}`);
    assert.ok(fnBody(schema, name), `schema.sql: ${name}`);
  }
});

test('schema.sql carries exactly the same function bodies as the migration (they cannot drift apart)', () => {
  for (const name of [...PUBLIC_RPC, ...INTERNAL, 'current_cashier_name', 'audit_product_stock']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), name);
  }
});

test('the migration never deletes data', () => {
  const code = migration.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').toLowerCase();
  for (const forbidden of ['delete from', 'truncate', 'drop table', 'drop column']) assert.ok(!code.includes(forbidden), forbidden);
  // owner_id may appear in a WHERE clause (tenant scoping) but must never be assigned in a SET clause.
  assert.ok(!/update public\.\w+\s+set\s+(?:(?!\bwhere\b)[^;])*\bowner_id\s*=/i.test(code), 'owner ids are never rewritten');
});

test('the migration is re-runnable: columns and indexes are conditional, constraints are replaced not duplicated', () => {
  const adds = migration.match(/alter table public\.\w+ add column [^;]+;/g) ?? [];
  assert.ok(adds.length >= 15);
  for (const stmt of adds) assert.match(stmt, /add column if not exists/, stmt);
  for (const idx of migration.match(/create (unique )?index [^;]+;/g) ?? []) assert.match(idx, /if not exists/, idx);
  assert.match(migration, /drop trigger if exists orders_updated_at/);
  assert.match(migration, /drop trigger if exists products_stock_audit/);
  assert.match(migration, /execute format\('alter table public\.orders drop constraint %I'/);
});

test('every public RPC runs as security definer with a fixed search_path and refuses anonymous callers', () => {
  for (const name of PUBLIC_RPC) {
    const body = fnBody(migration, name);
    assert.match(body, /security definer/, name);
    assert.match(body, /set search_path=public/, name);
    assert.match(body, /v_user uuid := auth\.uid\(\)/, name);
    assert.match(body, /if v_user is null then raise exception 'Login diperlukan'/, name);
  }
});

test('internal helpers are not callable through the API', () => {
  for (const name of ['_order_json', '_reserve_order_stock', '_release_order_stock', '_cancel_order']) {
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`), name);
    assert.ok(!new RegExp(`grant execute on function public\\.${name}`).test(migration), `${name} is not granted`);
  }
  for (const name of PUBLIC_RPC) {
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`), `${name} revoked from anon`);
    assert.match(migration, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`), `${name} granted to authenticated`);
  }
});

test('the old create_sale overloads are dropped so PostgREST never sees an ambiguous function (PGRST203)', () => {
  assert.match(migration, /drop function if exists public\.create_sale\(uuid, text, numeric, jsonb\);/);
  assert.match(migration, /drop function if exists public\.create_sale\(uuid, text, numeric, jsonb, text\);/);
  assert.equal((schema.match(/create or replace function public\.create_sale\(/g) ?? []).length, 1);
});

test('double payment / double order: the same request id can only ever create one order', () => {
  assert.match(migration, /create unique index if not exists orders_owner_request_unique on public\.orders\(owner_id, request_id\) where request_id is not null/);
  for (const name of ['create_sale', 'place_customer_order']) {
    const body = fnBody(migration, name);
    assert.match(body, /p_request_id uuid default null/, name);
    assert.match(body, /where owner_id=v_user and request_id=p_request_id/, `${name}: replay lookup`);
    assert.match(body, /exception when unique_violation/, `${name}: race between two identical requests`);
    assert.match(body, /_order_json\(v_existing,'replayed'\)/, `${name}: returns the first order`);
  }
});

test('create_sale still never decrements stock (the cart already reserved it) and stores payment + cashier + branch', () => {
  const body = fnBody(migration, 'create_sale');
  assert.ok(!/update public\.products/i.test(body), 'no stock update in create_sale');
  assert.match(body, /'completed','paid'/);
  assert.match(body, /public\.current_cashier_name\(\)/);
  assert.match(body, /branch_name/);
  assert.match(body, /Uang tunai kurang/);
});

test('stock can never go negative: every decrement is row-locked and checked', () => {
  for (const name of ['_reserve_order_stock', 'adjust_product_stock', 'adjust_stock_manual']) {
    const body = fnBody(migration, name);
    assert.match(body, /for update/, `${name}: row lock`);
    assert.match(body, /< 0 then raise exception/, `${name}: negative guard`);
  }
  assert.match(migration, /check \(min_stock >= 0\)/);
});

test('order transitions are row-locked, idempotent and cannot be repeated after the end', () => {
  const body = fnBody(migration, 'advance_order');
  assert.match(body, /where id=p_order_id and owner_id=v_user for update/);
  assert.match(body, /if o\.status = p_to then return public\._order_json\(o,'unchanged'\)/);
  assert.match(body, /o\.status in \('completed','cancelled'\)/);
  assert.match(body, /Uang tunai kurang/);
  assert.match(body, /Metode pembayaran tidak valid/);
});

test('a paid order can never be cancelled, one by one or in bulk, and cancelling returns the reserved stock', () => {
  const cancel = fnBody(migration, '_cancel_order');
  assert.match(cancel, /payment_status = 'paid' then[\s\S]*raise exception/);
  assert.match(cancel, /_release_order_stock/);
  const bulk = fnBody(migration, 'cancel_active_orders');
  assert.match(bulk, /status in \('pending','confirmed','preparing'\)/);
  assert.match(bulk, /exception when others then/, 'one failing order does not abort the others');
  assert.match(bulk, /'skipped',v_skipped/);
  assert.ok(!/delete from/i.test(bulk), 'nothing is deleted');
});

test('"Kosongkan pesanan" only touches this branch (or orders without a branch), never another branch', () => {
  const bulk = fnBody(migration, 'cancel_active_orders');
  assert.match(bulk, /\(v_branch is null or branch_name is null or branch_name = v_branch\)/);
});

test('every change of products.stock is recorded, whichever client made it', () => {
  assert.match(migration, /create trigger products_stock_audit after insert or update of stock on public\.products/);
  const audit = fnBody(migration, 'audit_product_stock');
  assert.match(audit, /mieflow\.stock_logged/);
  assert.match(audit, /'initial stock'/);
  assert.match(audit, /'manual edit'/);
  for (const name of ['_reserve_order_stock', '_release_order_stock', 'adjust_product_stock', 'adjust_stock_manual']) {
    assert.match(fnBody(migration, name), /set_config\('mieflow\.stock_logged','on',true\)/, `${name} logs itself and switches the audit off for its transaction`);
    assert.match(fnBody(migration, name), /insert into public\.stock_movements/, `${name} writes its own movement`);
  }
});

test('manual stock changes require a reason and refuse a no-op', () => {
  const body = fnBody(migration, 'adjust_stock_manual');
  assert.match(body, /char_length\(v_reason\) < 3/);
  assert.match(body, /char_length\(v_reason\) > 160/);
  assert.match(body, /Stok tidak berubah/);
  assert.match(body, /p_mode not in \('add','reduce','set'\)/);
});

test('existing orders keep their truth: completed orders become paid', () => {
  assert.match(migration, /update public\.orders set payment_status='paid' where status='completed'/);
  assert.match(migration, /add column if not exists payment_status text not null default 'unpaid'/);
});

test('orders and order_items are published to Realtime so new orders appear without a reload', () => {
  assert.match(migration, /array\['orders','order_items'\]/);
  assert.match(migration, /alter publication supabase_realtime add table/);
});

test('SKU is unique per shop, case-insensitive, and optional', () => {
  assert.match(migration, /create unique index if not exists products_owner_sku_unique on public\.products\(owner_id, lower\(sku\)\) where sku is not null and btrim\(sku\) <> ''/);
});

test('the migration ends with a verification checklist for the person who runs it', () => {
  assert.match(migration, /VERIFY AFTER RUNNING/);
  assert.match(migration, /has_function_privilege\('anon'/);
});
