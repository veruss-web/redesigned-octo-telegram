/**
 * Order lifecycle, search and filters for the Kasir (pure functions, unit-tested in tests/order-status.test.mjs).
 *
 *   pending ──▶ confirmed ──▶ preparing ──▶ completed
 *      └────────────┴─────────────┴──────▶ cancelled   (only while unpaid)
 *
 * "Active" orders are the first three; "history" is completed + cancelled. The two are never mixed: the active queue and the
 * transaction history are separate lists. Revenue everywhere in the app counts `completed` orders only.
 * The database enforces the same rules (supabase/migrations/005_orders_workflow_stock.sql); this module only drives the UI.
 */
import type { Customer, Order, OrderItem, OrderStatus, PaymentStatus } from '@/lib/types';

export const ACTIVE_STATUSES: readonly OrderStatus[] = ['pending', 'confirmed', 'preparing'];
export const HISTORY_STATUSES: readonly OrderStatus[] = ['completed', 'cancelled'];
const ALL_STATUSES: readonly OrderStatus[] = ['pending', 'confirmed', 'preparing', 'completed', 'cancelled'];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'Menunggu konfirmasi',
  confirmed: 'Dikonfirmasi',
  preparing: 'Sedang disiapkan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
};

export const PAYMENT_LABEL: Record<PaymentStatus, string> = { unpaid: 'Belum dibayar', paid: 'Lunas' };

export type Tone = 'warning' | 'info' | 'progress' | 'success' | 'danger' | 'neutral';
export const STATUS_TONE: Record<OrderStatus, Tone> = {
  pending: 'warning',
  confirmed: 'info',
  preparing: 'progress',
  completed: 'success',
  cancelled: 'danger',
};
export const PAYMENT_TONE: Record<PaymentStatus, Tone> = { unpaid: 'warning', paid: 'success' };

/** Unknown values (never produced by the database constraint) are treated as completed, the pre-workflow meaning of every row. */
export const statusOf = (o: Pick<Order, 'status'>): OrderStatus =>
  ALL_STATUSES.includes(o.status as OrderStatus) ? (o.status as OrderStatus) : 'completed';

/** Rows read before migration 005 have no payment_status: a completed one was paid at the till, everything else was not. */
export const paymentStatusOf = (o: Pick<Order, 'status' | 'payment_status'>): PaymentStatus =>
  o.payment_status === 'paid' || o.payment_status === 'unpaid' ? o.payment_status : statusOf(o) === 'completed' ? 'paid' : 'unpaid';

export const isActiveOrder = (o: Pick<Order, 'status'>): boolean => ACTIVE_STATUSES.includes(statusOf(o));

/* ───────────── actions ───────────── */

export type OrderAction = {
  to: 'confirmed' | 'preparing' | 'completed' | 'cancelled';
  label: string;
  /** Completing an unpaid order needs a payment method (and the amount received for cash). */
  needsPayment: boolean;
};

/** The one forward step the cashier can take now, or null when the order is finished. */
export function nextAction(o: Pick<Order, 'status' | 'payment_status'>): OrderAction | null {
  switch (statusOf(o)) {
    case 'pending': return { to: 'confirmed', label: 'Konfirmasi pesanan', needsPayment: false };
    case 'confirmed': return { to: 'preparing', label: 'Proses pesanan', needsPayment: false };
    case 'preparing': return { to: 'completed', label: 'Selesaikan', needsPayment: paymentStatusOf(o) !== 'paid' };
    default: return null;
  }
}

/** Only active, unpaid orders can be cancelled from the Kasir. A paid order needs an official refund procedure the app does not have. */
export function canCancel(o: Pick<Order, 'status' | 'payment_status'>): { allowed: boolean; reason?: string } {
  const status = statusOf(o);
  if (status === 'cancelled') return { allowed: false, reason: 'Pesanan sudah dibatalkan.' };
  if (status === 'completed') return { allowed: false, reason: 'Pesanan sudah selesai dan tidak dapat dibatalkan.' };
  if (paymentStatusOf(o) === 'paid') return { allowed: false, reason: 'Pesanan sudah dibayar dan tidak dapat dibatalkan dari Kasir.' };
  return { allowed: true };
}

/**
 * True when `incoming` is an OLDER version of the row than `current` (by updated_at). Realtime events can arrive after the answer of
 * the RPC that caused them; such a late event must never move an order back to an earlier status.
 */
export function isStaleOrderUpdate(current: Pick<Order, 'updated_at'> | undefined, incoming: Pick<Order, 'updated_at'>): boolean {
  if (!current?.updated_at || !incoming.updated_at) return false;
  const a = new Date(current.updated_at).getTime();
  const b = new Date(incoming.updated_at).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && b < a;
}

/* ───────────── lookups ───────────── */

export const groupItemsByOrder = (items: OrderItem[]): Map<string, OrderItem[]> => {
  const map = new Map<string, OrderItem[]>();
  for (const item of items) {
    const list = map.get(item.order_id);
    if (list) list.push(item);
    else map.set(item.order_id, [item]);
  }
  return map;
};

export const indexCustomers = (customers: Customer[]): Map<string, Customer> => new Map(customers.map((c) => [c.id, c]));

/** An order belongs to a branch when it carries that name; orders without a branch (older rows, unknown host) show everywhere. */
export const branchMatches = (o: Pick<Order, 'branch_name'>, branchName: string | null | undefined): boolean =>
  !branchName || !o.branch_name || o.branch_name === branchName;

/* ───────────── search ───────────── */

const fold = (value: unknown): string =>
  String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const digits = (value: unknown): string => String(value ?? '').replace(/\D/g, '');
/** 0812…, +62 812… and 62812… all reduce to 812… so a phone number matches however it was typed or stored. */
const localPhone = (d: string): string => (d.startsWith('62') ? d.slice(2) : d.replace(/^0+/, ''));

/**
 * Accent / case / spacing insensitive search over a list of terms, with phone numbers matched however they were typed or stored.
 * Shared by the order list and by customer-order requests so both behave identically.
 */
export function matchesTerms(terms: unknown[], phone: string | null | undefined, query: string): boolean {
  const q = fold(String(query ?? '').replace(/^#/, ''));
  if (!q) return true;
  if (terms.map(fold).some((h) => h.includes(q))) return true;
  const qd = digits(query);
  if (qd.length >= 3 && phone) {
    const pd = digits(phone);
    if (pd.includes(qd) || localPhone(pd).includes(localPhone(qd))) return true;
  }
  return false;
}

/** Search by customer name, order number, phone number and product name. */
export function matchesOrderQuery(order: Order, customer: Customer | null | undefined, items: OrderItem[], query: string): boolean {
  return matchesTerms([order.order_number, customer?.name, customer?.phone, ...items.map((i) => i.product_name)], customer?.phone, query);
}

/** "Baru saja", "5 menit lalu", "3 jam lalu", else the date: how long an active order has been waiting. */
export function relativeAge(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const minutes = Math.floor(Math.max(0, now - t) / 60000);
  if (minutes < 1) return 'Baru saja';
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days} hari lalu` : new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

/* ───────────── filters ───────────── */

export type OrderFilters = {
  query?: string;
  /** Empty or missing = every status. */
  statuses?: readonly OrderStatus[];
  payment?: 'all' | PaymentStatus;
  /** payment_method value ('cash' | 'ewallet' | 'atm') or 'all'. */
  method?: string;
  /** Inclusive local days, yyyy-mm-dd. */
  from?: string | null;
  to?: string | null;
};

const pad = (n: number) => String(n).padStart(2, '0');
export const toLocalDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The local calendar day an ISO timestamp falls on (so an order at 23:30 WIB stays on its own day). */
export const localDayOf = (iso: string): string => toLocalDay(new Date(iso));

export type OrderLookups = { customers: Map<string, Customer>; items: Map<string, OrderItem[]> };

export function filterOrders(orders: Order[], filters: OrderFilters, lookups: OrderLookups): Order[] {
  const statuses = filters.statuses && filters.statuses.length ? filters.statuses : null;
  const payment = filters.payment && filters.payment !== 'all' ? filters.payment : null;
  const method = filters.method && filters.method !== 'all' ? filters.method : null;
  const from = filters.from || null;
  const to = filters.to || null;
  return orders.filter((o) => {
    if (statuses && !statuses.includes(statusOf(o))) return false;
    if (payment && paymentStatusOf(o) !== payment) return false;
    if (method && o.payment_method !== method) return false;
    if (from || to) {
      const day = localDayOf(o.created_at);
      if (from && day < from) return false;
      if (to && day > to) return false;
    }
    const customer = o.customer_id ? lookups.customers.get(o.customer_id) ?? o.customers ?? null : o.customers ?? null;
    return matchesOrderQuery(o, customer, lookups.items.get(o.id) ?? [], filters.query ?? '');
  });
}

/** Queue order for the active list: oldest first, so the order that has waited longest is on top. */
export const sortActive = (orders: Order[]): Order[] =>
  [...orders].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.order_number.localeCompare(b.order_number));

/** History order: newest first. */
export const sortHistory = (orders: Order[]): Order[] =>
  [...orders].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.order_number.localeCompare(a.order_number));

export function countByStatus(orders: Order[]): Record<OrderStatus, number> {
  const counts: Record<OrderStatus, number> = { pending: 0, confirmed: 0, preparing: 0, completed: 0, cancelled: 0 };
  for (const o of orders) counts[statusOf(o)] += 1;
  return counts;
}

/* ───────────── "Kosongkan pesanan" ───────────── */

export type ClearResult = { total: number; cancelled: number; skipped: { id?: string; order_number: string; reason: string }[] };

/** Parses the jsonb returned by public.cancel_active_orders defensively (it crosses a network boundary). */
export function parseClearResult(raw: unknown): ClearResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const skippedRaw = Array.isArray(r.skipped) ? r.skipped : [];
  const skipped = skippedRaw
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
    .map((s) => ({ id: typeof s.id === 'string' ? s.id : undefined, order_number: String(s.order_number ?? '—'), reason: String(s.reason ?? 'Tidak dapat diproses') }));
  const cancelled = Math.max(0, Math.floor(Number(r.cancelled) || 0));
  const total = Math.max(cancelled + skipped.length, Math.floor(Number(r.total) || 0));
  return { total, cancelled, skipped };
}

/** Human summary of a clear run: how many were processed and why any were left alone. */
export function describeClearResult(result: ClearResult): { tone: 'success' | 'warning' | 'info'; title: string; detail: string } {
  if (result.total === 0) return { tone: 'info', title: 'Tidak ada pesanan aktif', detail: 'Tidak ada pesanan yang perlu dikosongkan.' };
  const done = `${result.cancelled} pesanan dikosongkan dan stok dikembalikan.`;
  if (!result.skipped.length) return { tone: 'success', title: 'Pesanan dikosongkan', detail: done };
  const why = result.skipped.map((s) => `#${s.order_number}: ${s.reason}`).join(' · ');
  return {
    tone: result.cancelled ? 'warning' : 'info',
    title: result.cancelled ? 'Sebagian pesanan dikosongkan' : 'Tidak ada pesanan yang dapat dikosongkan',
    detail: `${result.cancelled ? done + ' ' : ''}${result.skipped.length} dilewati — ${why}`,
  };
}
