-- Migration 005 — customer-order workflow, idempotent checkout, stock audit, SKU and minimum stock.
-- Run once in the SQL Editor of the same Supabase project (Safe to run more than once; it never deletes data).
--
-- What it adds
--   * products.sku (unique per shop) and products.min_stock (per-product "low stock" threshold, default 5 = the old fixed value)
--   * orders: workflow status (pending -> confirmed -> preparing -> completed / cancelled), payment_status, cashier_name,
--     branch_name, request_id (idempotency key), stock_reserved, timestamps per step
--   * order_items.variant, stock_movements.kind / note / stock_after
--   * a trigger that records EVERY change of products.stock, whichever client made it
--   * create_sale  : same call as before + optional p_request_id / p_branch; the same request can never create two orders
--   * place_customer_order, advance_order, cancel_active_orders : the customer-order workflow (row-locked, stock-safe)
--   * adjust_stock_manual : add / reduce / correct stock with a mandatory reason (Produk page)
--   * orders and order_items in the supabase_realtime publication
--
-- Existing orders keep their meaning: every completed order becomes payment_status = 'paid'.
-- After running this file the app NEEDS it: the Kasir calls the new function signatures.

-- ---------- Products: SKU and minimum stock ----------
alter table public.products add column if not exists sku text;
alter table public.products add column if not exists min_stock integer not null default 5;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.products'::regclass and conname='products_min_stock_check') then
    alter table public.products add constraint products_min_stock_check check (min_stock >= 0);
  end if;
end $$;
-- A SKU is unique inside one shop (case-insensitive); products without a SKU are not constrained.
create unique index if not exists products_owner_sku_unique on public.products(owner_id, lower(sku)) where sku is not null and btrim(sku) <> '';

-- ---------- Orders: workflow status, payment status, cashier / branch snapshot, idempotency key ----------
alter table public.orders add column if not exists payment_status text not null default 'unpaid';
alter table public.orders add column if not exists cashier_name text;
alter table public.orders add column if not exists branch_name text;
alter table public.orders add column if not exists request_id uuid;
alter table public.orders add column if not exists stock_reserved boolean not null default false;
alter table public.orders add column if not exists source text not null default 'cashier';
alter table public.orders add column if not exists updated_at timestamptz not null default now();
alter table public.orders add column if not exists confirmed_at timestamptz;
alter table public.orders add column if not exists preparing_at timestamptz;
alter table public.orders add column if not exists completed_at timestamptz;
alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.orders add column if not exists cancel_reason text;

-- Every order that existed before this migration was paid at the till: keep their history truthful.
update public.orders set payment_status='paid' where status='completed' and payment_status<>'paid';
update public.orders set stock_reserved=true where status='completed' and stock_reserved=false;
update public.orders set completed_at=created_at where status='completed' and completed_at is null;

-- Status values: pending (waiting for confirmation) -> confirmed -> preparing -> completed, or cancelled.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid='public.orders'::regclass and contype='c' and pg_get_constraintdef(oid) ilike 'CHECK ((status = ANY%'
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
  end loop;
  alter table public.orders add constraint orders_status_check check (status in ('pending','confirmed','preparing','completed','cancelled'));

  for c in
    select conname from pg_constraint
    where conrelid='public.orders'::regclass and contype='c' and pg_get_constraintdef(oid) ilike 'CHECK ((payment_status = ANY%'
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
  end loop;
  alter table public.orders add constraint orders_payment_status_check check (payment_status in ('unpaid','paid'));
end $$;

-- The same request_id can never create two orders for the same shop (double tap, retry after a network error).
create unique index if not exists orders_owner_request_unique on public.orders(owner_id, request_id) where request_id is not null;
create index if not exists orders_owner_status_idx on public.orders(owner_id, status, created_at desc);
create or replace function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at before update on public.orders for each row execute function public.set_updated_at();

alter table public.order_items add column if not exists variant text;

-- ---------- Stock movements: kind, note and the stock after the change ----------
alter table public.stock_movements add column if not exists kind text;
alter table public.stock_movements add column if not exists note text;
alter table public.stock_movements add column if not exists stock_after integer;
update public.stock_movements set kind = case reason
  when 'cart reservation' then 'sale_reserve'
  when 'cart release' then 'sale_release'
  when 'manual adjustment' then 'manual'
  else 'other' end
where kind is null;

-- ---------- Helpers (internal: not callable from the API) ----------
create or replace function public.current_cashier_name()
returns text
language sql
stable
security definer
set search_path=public
as $$
  select coalesce(
    (select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''), nullif(btrim(u.raw_user_meta_data->>'name'),''), nullif(btrim(u.email),''))
     from auth.users u where u.id = auth.uid()),
    'Kasir')
$$;

create or replace function public._order_json(o public.orders, p_flag text default null)
returns jsonb
language sql
stable
set search_path=public
as $$
  select (to_jsonb(o) - 'request_id') || case when p_flag is null then '{}'::jsonb else jsonb_build_object(p_flag, true) end
$$;

-- Takes the stock of a confirmed order out of the shelf (idempotent per order through orders.stock_reserved).
create or replace function public._reserve_order_stock(p_order_id uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path=public
as $$
declare
  r record;
  v_product public.products%rowtype;
  v_next integer;
begin
  perform set_config('mieflow.stock_logged','on',true);
  for r in
    select product_id, sum(quantity)::integer as qty
    from public.order_items
    where order_id=p_order_id and owner_id=p_user and product_id is not null
    group by product_id
    order by product_id
  loop
    select * into v_product from public.products where id=r.product_id and owner_id=p_user for update;
    if not found then raise exception 'Produk pada pesanan ini sudah tidak ada'; end if;
    if not v_product.is_active then raise exception 'Produk % sudah nonaktif', v_product.name; end if;
    v_next := v_product.stock - r.qty;
    if v_next < 0 then raise exception 'Stok % tidak mencukupi (tersisa %)', v_product.name, v_product.stock; end if;
    update public.products set stock=v_next, updated_at=now() where id=v_product.id and owner_id=p_user;
    insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,note,order_id,stock_after,actor_id)
    values(p_user,v_product.id,-r.qty,'order reservation','order_reserve','Pesanan pelanggan dikonfirmasi',p_order_id,v_next,p_user);
  end loop;
  update public.orders set stock_reserved=true where id=p_order_id and owner_id=p_user;
end $$;

-- Gives the stock of a cancelled order back to the shelf.
create or replace function public._release_order_stock(p_order_id uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path=public
as $$
declare
  r record;
  v_product public.products%rowtype;
  v_next integer;
begin
  perform set_config('mieflow.stock_logged','on',true);
  for r in
    select product_id, sum(quantity)::integer as qty
    from public.order_items
    where order_id=p_order_id and owner_id=p_user and product_id is not null
    group by product_id
    order by product_id
  loop
    select * into v_product from public.products where id=r.product_id and owner_id=p_user for update;
    if found then
      v_next := v_product.stock + r.qty;
      update public.products set stock=v_next, updated_at=now() where id=v_product.id and owner_id=p_user;
      insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,note,order_id,stock_after,actor_id)
      values(p_user,v_product.id,r.qty,'order cancelled','order_cancel','Pesanan dibatalkan, stok dikembalikan',p_order_id,v_next,p_user);
    end if;
  end loop;
  update public.orders set stock_reserved=false where id=p_order_id and owner_id=p_user;
end $$;

-- Cancels one order. The caller must already hold the row lock. Paid orders are never cancelled here.
create or replace function public._cancel_order(p_order public.orders, p_reason text, p_user uuid)
returns public.orders
language plpgsql
security definer
set search_path=public
as $$
declare
  v_row public.orders;
begin
  if p_order.payment_status = 'paid' then
    raise exception 'Pesanan #% sudah dibayar dan tidak dapat dibatalkan dari Kasir', p_order.order_number;
  end if;
  if p_order.status not in ('pending','confirmed','preparing') then
    raise exception 'Pesanan #% sudah %', p_order.order_number, case p_order.status when 'completed' then 'selesai' else 'dibatalkan' end;
  end if;
  if p_order.stock_reserved then
    perform public._release_order_stock(p_order.id, p_user);
  end if;
  update public.orders
  set status='cancelled', cancelled_at=now(), cancel_reason=nullif(btrim(coalesce(p_reason,'')),''), stock_reserved=false
  where id=p_order.id and owner_id=p_user
  returning * into v_row;
  return v_row;
end $$;

-- ---------- Stock audit: every change of products.stock leaves a movement, whichever client made it ----------
-- The functions below write their own, more detailed movement and switch the audit off for their transaction
-- (set_config 'mieflow.stock_logged'). Any other write to products.stock (for example an old client updating the row directly)
-- is recorded here, so no stock change can go unrecorded.
create or replace function public.audit_product_stock()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
  v_logged text := coalesce(current_setting('mieflow.stock_logged', true), '');
begin
  if new.owner_id is null or v_logged = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.stock > 0 then
      insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,note,stock_after,actor_id)
      values(new.owner_id,new.id,new.stock,'initial stock','initial','Stok awal produk',new.stock,auth.uid());
    end if;
  elsif new.stock is distinct from old.stock then
    insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,note,stock_after,actor_id)
    values(new.owner_id,new.id,new.stock-old.stock,'manual edit','edit','Stok diubah langsung pada data produk',new.stock,auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists products_stock_audit on public.products;
create trigger products_stock_audit after insert or update of stock on public.products for each row execute function public.audit_product_stock();

-- ---------- POS cart stock reservation ----------
create or replace function public.adjust_product_stock(
  p_product_id uuid,
  p_quantity_delta integer
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  v_product public.products%rowtype;
  v_next integer;
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;
  if p_quantity_delta is null or p_quantity_delta = 0 then raise exception 'Perubahan stok tidak valid'; end if;
  select * into v_product from public.products
  where id=p_product_id and owner_id=v_user and is_active=true for update;
  if not found then raise exception 'Produk tidak ditemukan pada akun ini atau nonaktif'; end if;
  v_next := v_product.stock + p_quantity_delta;
  if v_next < 0 then raise exception 'Stok % tidak mencukupi (tersisa %)',v_product.name,v_product.stock; end if;
  perform set_config('mieflow.stock_logged','on',true);
  update public.products set stock=v_next,updated_at=now() where id=v_product.id and owner_id=v_user;
  insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,stock_after,actor_id)
  values(v_user,v_product.id,p_quantity_delta,
    case when p_quantity_delta < 0 then 'cart reservation' else 'cart release' end,
    case when p_quantity_delta < 0 then 'sale_reserve' else 'sale_release' end,
    v_next,v_user);
  return jsonb_build_object('id',v_product.id,'stock',v_next);
end $$;

-- ---------- Manual stock management (Produk page): add, reduce or correct, always with a reason ----------
create or replace function public.adjust_stock_manual(
  p_product_id uuid,
  p_mode text,
  p_quantity integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  v_product public.products%rowtype;
  v_reason text := btrim(coalesce(p_reason,''));
  v_next bigint;
  v_delta bigint;
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;
  if p_mode is null or p_mode not in ('add','reduce','set') then raise exception 'Jenis penyesuaian stok tidak valid'; end if;
  if p_quantity is null or p_quantity < 0 or (p_mode <> 'set' and p_quantity = 0) then raise exception 'Jumlah stok tidak valid'; end if;
  if char_length(v_reason) < 3 then raise exception 'Alasan perubahan stok wajib diisi (minimal 3 karakter)'; end if;
  if char_length(v_reason) > 160 then raise exception 'Alasan perubahan stok maksimal 160 karakter'; end if;

  select * into v_product from public.products where id=p_product_id and owner_id=v_user for update;
  if not found then raise exception 'Produk tidak ditemukan pada akun ini'; end if;

  v_next := case p_mode
    when 'add' then v_product.stock::bigint + p_quantity
    when 'reduce' then v_product.stock::bigint - p_quantity
    else p_quantity::bigint end;
  if v_next < 0 then raise exception 'Stok % tidak cukup untuk dikurangi % (tersisa %)', v_product.name, p_quantity, v_product.stock; end if;
  if v_next > 999999999 then raise exception 'Stok melebihi batas maksimum'; end if;
  v_delta := v_next - v_product.stock;
  if v_delta = 0 then raise exception 'Stok tidak berubah'; end if;

  perform set_config('mieflow.stock_logged','on',true);
  update public.products set stock=v_next::integer, updated_at=now() where id=v_product.id and owner_id=v_user;
  insert into public.stock_movements(owner_id,product_id,quantity_delta,reason,kind,note,stock_after,actor_id)
  values(v_user,v_product.id,v_delta::integer,'manual adjustment',
    case p_mode when 'add' then 'add' when 'reduce' then 'reduce' else 'correction' end,
    v_reason,v_next::integer,v_user);
  return jsonb_build_object('id',v_product.id,'stock',v_next::integer,'delta',v_delta::integer,'previous',v_product.stock);
end $$;

-- ---------- Checkout: one atomic, idempotent call ----------
-- Older overloads are dropped on purpose: two overloads where one is a prefix of the other make PostgREST fail (PGRST203).
drop function if exists public.create_sale(uuid, text, numeric, jsonb);
drop function if exists public.create_sale(uuid, text, numeric, jsonb, text);

create or replace function public.create_sale(
  p_customer_id uuid,
  p_payment_method text,
  p_amount_paid numeric,
  p_items jsonb,
  p_note text default null,
  p_request_id uuid default null,
  p_branch text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  v_number text;
  v_subtotal numeric := 0;
  v_total numeric := 0;
  v_paid numeric := coalesce(p_amount_paid,0);
  v_change numeric := 0;
  item jsonb;
  v_product public.products%rowtype;
  v_qty int;
  v_customer_owner uuid;
  v_existing public.orders%rowtype;
  v_row public.orders%rowtype;
  v_branch text := nullif(btrim(coalesce(p_branch,'')),'');
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;

  -- Replay of a request that already succeeded (double tap / retry): return the same order, change nothing.
  if p_request_id is not null then
    select * into v_existing from public.orders where owner_id=v_user and request_id=p_request_id;
    if found then return public._order_json(v_existing,'replayed'); end if;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'Keranjang kosong'; end if;
  if p_payment_method is null or p_payment_method not in ('cash','ewallet','atm') then raise exception 'Metode pembayaran tidak valid'; end if;

  if p_customer_id is not null then
    select owner_id into v_customer_owner from public.customers where id=p_customer_id;
    if v_customer_owner is distinct from v_user then raise exception 'Pelanggan bukan milik akun ini'; end if;
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    v_qty := (item->>'quantity')::int;
    if v_qty is null or v_qty <= 0 then raise exception 'Jumlah produk tidak valid'; end if;
    select * into v_product from public.products
      where id=(item->>'product_id')::uuid and owner_id=v_user and is_active=true for update;
    if not found then raise exception 'Produk tidak ditemukan pada akun ini atau nonaktif'; end if;
    -- No stock check here on purpose: the quantity was already taken from products.stock by adjust_product_stock when it was added to the cart.
    v_subtotal := v_subtotal + v_product.price*v_qty;
  end loop;

  v_total := v_subtotal;
  if p_payment_method='cash' and v_paid<v_total then raise exception 'Uang tunai kurang'; end if;
  if p_payment_method<>'cash' then v_paid:=v_total; end if;
  v_change:=greatest(v_paid-v_total,0);
  v_number:='MF-'||to_char(now(),'YYMMDDHH24MISS')||'-'||substr(replace(gen_random_uuid()::text,'-',''),1,4);

  begin
    insert into public.orders(owner_id,order_number,customer_id,status,payment_status,payment_method,subtotal,total,amount_paid,change_due,
      cashier_id,cashier_name,branch_name,notes,request_id,stock_reserved,source,completed_at)
    values(v_user,v_number,p_customer_id,'completed','paid',p_payment_method,v_subtotal,v_total,v_paid,v_change,
      v_user,public.current_cashier_name(),v_branch,nullif(btrim(coalesce(p_note,'')),''),p_request_id,true,'cashier',now())
    returning * into v_row;
  exception when unique_violation then
    -- Two identical requests raced each other: the loser returns the winner's order.
    if p_request_id is not null then
      select * into v_existing from public.orders where owner_id=v_user and request_id=p_request_id;
      if found then return public._order_json(v_existing,'replayed'); end if;
    end if;
    raise;
  end;

  for item in select * from jsonb_array_elements(p_items) loop
    select * into v_product from public.products where id=(item->>'product_id')::uuid and owner_id=v_user;
    v_qty:=(item->>'quantity')::int;
    insert into public.order_items(owner_id,order_id,product_id,product_name,quantity,unit_price,line_total,variant)
    values(v_user,v_row.id,v_product.id,v_product.name,v_qty,v_product.price,v_product.price*v_qty,nullif(btrim(coalesce(item->>'variant','')),''));
    -- Stock was already reduced when the item was added to the POS cart; do not decrement again.
  end loop;

  return public._order_json(v_row);
end $$;

-- ---------- Customer orders: pending -> confirmed -> preparing -> completed (or cancelled) ----------
create or replace function public.place_customer_order(
  p_customer_id uuid,
  p_items jsonb,
  p_note text default null,
  p_request_id uuid default null,
  p_branch text default null,
  p_confirm boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  v_customer_owner uuid;
  v_existing public.orders%rowtype;
  v_row public.orders%rowtype;
  v_number text;
  v_subtotal numeric := 0;
  item jsonb;
  v_product public.products%rowtype;
  v_qty int;
  v_branch text := nullif(btrim(coalesce(p_branch,'')),'');
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;

  if p_request_id is not null then
    select * into v_existing from public.orders where owner_id=v_user and request_id=p_request_id;
    if found then return public._order_json(v_existing,'replayed'); end if;
  end if;

  if p_customer_id is null then raise exception 'Pelanggan wajib dipilih'; end if;
  select owner_id into v_customer_owner from public.customers where id=p_customer_id;
  if v_customer_owner is distinct from v_user then raise exception 'Pelanggan bukan milik akun ini'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'Pesanan kosong'; end if;

  for item in select * from jsonb_array_elements(p_items) loop
    v_qty := (item->>'quantity')::int;
    if v_qty is null or v_qty <= 0 then raise exception 'Jumlah produk tidak valid'; end if;
    select * into v_product from public.products
      where id=(item->>'product_id')::uuid and owner_id=v_user and is_active=true;
    if not found then raise exception 'Produk tidak ditemukan pada akun ini atau nonaktif'; end if;
    v_subtotal := v_subtotal + v_product.price*v_qty;
  end loop;

  v_number:='MF-'||to_char(now(),'YYMMDDHH24MISS')||'-'||substr(replace(gen_random_uuid()::text,'-',''),1,4);

  begin
    insert into public.orders(owner_id,order_number,customer_id,status,payment_status,payment_method,subtotal,total,amount_paid,change_due,
      cashier_id,cashier_name,branch_name,notes,request_id,stock_reserved,source)
    values(v_user,v_number,p_customer_id,'pending','unpaid','cash',v_subtotal,v_subtotal,0,0,
      v_user,public.current_cashier_name(),v_branch,nullif(btrim(coalesce(p_note,'')),''),p_request_id,false,'customer')
    returning * into v_row;
  exception when unique_violation then
    if p_request_id is not null then
      select * into v_existing from public.orders where owner_id=v_user and request_id=p_request_id;
      if found then return public._order_json(v_existing,'replayed'); end if;
    end if;
    raise;
  end;

  for item in select * from jsonb_array_elements(p_items) loop
    select * into v_product from public.products where id=(item->>'product_id')::uuid and owner_id=v_user;
    v_qty:=(item->>'quantity')::int;
    insert into public.order_items(owner_id,order_id,product_id,product_name,quantity,unit_price,line_total,variant)
    values(v_user,v_row.id,v_product.id,v_product.name,v_qty,v_product.price,v_product.price*v_qty,nullif(btrim(coalesce(item->>'variant','')),''));
  end loop;

  if coalesce(p_confirm,true) then
    perform public._reserve_order_stock(v_row.id, v_user);
    update public.orders set status='confirmed', confirmed_at=now() where id=v_row.id and owner_id=v_user returning * into v_row;
  else
    select * into v_row from public.orders where id=v_row.id;
  end if;

  return public._order_json(v_row);
end $$;

create or replace function public.advance_order(
  p_order_id uuid,
  p_to text,
  p_payment_method text default null,
  p_amount_paid numeric default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  o public.orders%rowtype;
  v_paid numeric;
  v_change numeric;
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;
  if p_to is null or p_to not in ('confirmed','preparing','completed','cancelled') then raise exception 'Status tujuan tidak valid'; end if;

  select * into o from public.orders where id=p_order_id and owner_id=v_user for update;
  if not found then raise exception 'Pesanan tidak ditemukan pada akun ini'; end if;

  -- Pressing the same button twice is harmless: the second call finds the order already there and changes nothing.
  if o.status = p_to then return public._order_json(o,'unchanged'); end if;
  if o.status in ('completed','cancelled') then
    raise exception 'Pesanan #% sudah %', o.order_number, case o.status when 'completed' then 'selesai' else 'dibatalkan' end;
  end if;

  if p_to = 'confirmed' then
    if o.status <> 'pending' then raise exception 'Pesanan tidak dalam status menunggu konfirmasi'; end if;
    if not o.stock_reserved then perform public._reserve_order_stock(o.id, v_user); end if;
    update public.orders set status='confirmed', confirmed_at=now() where id=o.id and owner_id=v_user returning * into o;

  elsif p_to = 'preparing' then
    if o.status <> 'confirmed' then raise exception 'Pesanan harus dikonfirmasi terlebih dahulu'; end if;
    update public.orders set status='preparing', preparing_at=now() where id=o.id and owner_id=v_user returning * into o;

  elsif p_to = 'completed' then
    if o.status not in ('confirmed','preparing') then raise exception 'Pesanan harus dikonfirmasi terlebih dahulu'; end if;
    if o.payment_status = 'paid' then
      v_paid := o.amount_paid;
      v_change := o.change_due;
    else
      if p_payment_method is null or p_payment_method not in ('cash','ewallet','atm') then raise exception 'Metode pembayaran tidak valid'; end if;
      v_paid := coalesce(p_amount_paid,0);
      if p_payment_method = 'cash' then
        if v_paid < o.total then raise exception 'Uang tunai kurang'; end if;
      else
        v_paid := o.total;
      end if;
      v_change := greatest(v_paid - o.total, 0);
    end if;
    update public.orders
    set status='completed', payment_status='paid',
        payment_method=case when o.payment_status='paid' then o.payment_method else p_payment_method end,
        amount_paid=v_paid, change_due=v_change, completed_at=now(),
        cashier_id=v_user, cashier_name=public.current_cashier_name()
    where id=o.id and owner_id=v_user
    returning * into o;

  else
    o := public._cancel_order(o, p_reason, v_user);
  end if;

  return public._order_json(o);
end $$;

-- "Kosongkan pesanan": cancels every active, UNPAID order of this shop (and branch). Paid or otherwise ineligible orders are skipped
-- and reported, never deleted. Stock reserved by the cancelled orders goes back to the shelf. Nothing is deleted.
create or replace function public.cancel_active_orders(
  p_reason text default null,
  p_branch text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user uuid := auth.uid();
  v_branch text := nullif(btrim(coalesce(p_branch,'')),'');
  o public.orders%rowtype;
  v_total int := 0;
  v_cancelled int := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if v_user is null then raise exception 'Login diperlukan'; end if;
  for o in
    select * from public.orders
    where owner_id=v_user and status in ('pending','confirmed','preparing')
      and (v_branch is null or branch_name is null or branch_name = v_branch)
    order by created_at
    for update
  loop
    v_total := v_total + 1;
    begin
      perform public._cancel_order(o, coalesce(nullif(btrim(coalesce(p_reason,'')),''),'Dikosongkan oleh kasir'), v_user);
      v_cancelled := v_cancelled + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('id',o.id,'order_number',o.order_number,'reason',sqlerrm));
    end;
  end loop;
  return jsonb_build_object('total',v_total,'cancelled',v_cancelled,'skipped',v_skipped);
end $$;

-- ---------- Privileges: the API may only call the public functions, and only as a signed-in user ----------
revoke all on function public._order_json(public.orders, text) from public, anon, authenticated;
revoke all on function public._reserve_order_stock(uuid, uuid) from public, anon, authenticated;
revoke all on function public._release_order_stock(uuid, uuid) from public, anon, authenticated;
revoke all on function public._cancel_order(public.orders, text, uuid) from public, anon, authenticated;
revoke all on function public.current_cashier_name() from public, anon;
grant execute on function public.current_cashier_name() to authenticated;

revoke all on function public.adjust_product_stock(uuid, integer) from public, anon;
grant execute on function public.adjust_product_stock(uuid, integer) to authenticated;
revoke all on function public.adjust_stock_manual(uuid, text, integer, text) from public, anon;
grant execute on function public.adjust_stock_manual(uuid, text, integer, text) to authenticated;
revoke all on function public.create_sale(uuid, text, numeric, jsonb, text, uuid, text) from public, anon;
grant execute on function public.create_sale(uuid, text, numeric, jsonb, text, uuid, text) to authenticated;
revoke all on function public.place_customer_order(uuid, jsonb, text, uuid, text, boolean) from public, anon;
grant execute on function public.place_customer_order(uuid, jsonb, text, uuid, text, boolean) to authenticated;
revoke all on function public.advance_order(uuid, text, text, numeric, text) from public, anon;
grant execute on function public.advance_order(uuid, text, text, numeric, text) to authenticated;
revoke all on function public.cancel_active_orders(text, text) from public, anon;
grant execute on function public.cancel_active_orders(text, text) to authenticated;

-- ---------- Realtime: new and changed orders reach every open cashier without a reload ----------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['orders','order_items'] loop
      if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';

-- ============================================================
-- VERIFY AFTER RUNNING (all of these should return what the comment says)
-- ============================================================
-- select count(*) from public.orders where status='completed' and payment_status<>'paid';          -- 0
-- select proname, pronargs from pg_proc where proname='create_sale' and pronamespace='public'::regnamespace;  -- exactly one row, pronargs = 7
-- select proname from pg_proc where pronamespace='public'::regnamespace and proname in
--   ('adjust_stock_manual','place_customer_order','advance_order','cancel_active_orders');          -- 4 rows
-- select tgname from pg_trigger where tgname in ('products_stock_audit','orders_updated_at');      -- 2 rows
-- select tablename from pg_publication_tables where pubname='supabase_realtime' and tablename in ('orders','order_items'); -- 2 rows
-- select has_function_privilege('anon','public.advance_order(uuid,text,text,numeric,text)','execute');   -- false
