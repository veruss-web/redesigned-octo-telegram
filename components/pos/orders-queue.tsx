'use client';

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Ban, Banknote, ChefHat, CheckCircle2, ClipboardCheck, CreditCard, Eye, Loader2, Phone, RefreshCw, Search, Smartphone, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { BulkActionDialog } from '@/components/shared/confirm-dialog';
import { PaymentBadge, StatusBadge, Badge } from '@/components/shared/status-badge';
import { LineThumb } from '@/components/shared/transaction-detail';
import { useDialog } from '@/components/shared/use-dialog';
import type { KasirHub } from '@/components/pos/hub-types';
import { matchesRequestQuery, requestBlocker, requestScope, type CustomerRequest } from '@/lib/customer-orders';
import { digitsOnly, groupDigits, money } from '@/lib/format';
import { backdropVariants, modalVariants } from '@/lib/motion';
import {
  branchMatches, canCancel, describeClearResult, filterOrders, groupItemsByOrder, indexCustomers, isActiveOrder, nextAction, paymentStatusOf,
  relativeAge, sortActive, statusOf,
} from '@/lib/order-status';
import type { PaymentMethod } from '@/lib/payments';
import { quickCashAmounts } from '@/lib/pos';
import type { Order, OrderItem, Customer, OrderStatus, PaymentStatus } from '@/lib/types';

type StatusFilter = 'all' | 'pending' | 'confirmed' | 'preparing';
type PaymentFilter = 'all' | PaymentStatus;

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'pending', label: 'Menunggu' },
  { key: 'confirmed', label: 'Dikonfirmasi' },
  { key: 'preparing', label: 'Disiapkan' },
];
const PAYMENT_FILTERS: { key: PaymentFilter; label: string }[] = [
  { key: 'all', label: 'Semua pembayaran' },
  { key: 'unpaid', label: 'Belum dibayar' },
  { key: 'paid', label: 'Lunas' },
];
const METHODS: { key: PaymentMethod; label: string; icon: LucideIcon }[] = [
  { key: 'cash', label: 'Tunai', icon: Banknote },
  { key: 'ewallet', label: 'E-Wallet', icon: Smartphone },
  { key: 'atm', label: 'ATM', icon: CreditCard },
];
const VISIBLE_LINES = 3;

/* ───────────── pay & complete ───────────── */

function PayOrderDialog({ order, customerName, onPay, onClose }: { order: Order; customerName: string; onPay: (method: PaymentMethod, paid: number) => Promise<string | null>; onClose: () => void }) {
  const titleId = useId();
  const total = Number(order.total) || 0;
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [paid, setPaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useScrollLock();
  const close = () => {
    if (!busy) onClose();
  };
  const ref = useDialog<HTMLDivElement>(close);
  const paidNumber = Number(paid || 0);
  const short = method === 'cash' && paidNumber < total;
  const change = method === 'cash' ? Math.max(0, paidNumber - total) : 0;

  const submit = async () => {
    if (busy || short) return;
    setBusy(true);
    setError('');
    const message = await onPay(method, method === 'cash' ? paidNumber : total);
    if (message) {
      setError(message);
      setBusy(false);
      return;
    }
    onClose();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit" onMouseDown={close}>
      <motion.div ref={ref} className="kh-dialog kh-pay" variants={modalVariants} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <header className="kh-dialog-head">
          <div>
            <span className="kh-eyebrow">Selesaikan pesanan</span>
            <h2 id={titleId}>#{order.order_number}</h2>
            <p>{customerName}</p>
          </div>
          <button type="button" className="kh-x kh-x--inline" onClick={close} disabled={busy} aria-label="Tutup"><X size={18} /></button>
        </header>
        <div className="kh-dialog-body" data-lenis-prevent>
          <div className="kh-pay-total"><span>Total pembayaran</span><strong>{money(total)}</strong></div>
          <div className="kh-methods" role="radiogroup" aria-label="Metode pembayaran">
            {METHODS.map(({ key, label, icon: Icon }) => (
              <button key={key} type="button" role="radio" aria-checked={method === key} className={method === key ? 'on' : ''} onClick={() => setMethod(key)}><Icon size={18} />{label}</button>
            ))}
          </div>
          {method === 'cash' && (
            <div className="kh-cash">
              <label htmlFor={`${titleId}-paid`}>Uang diterima</label>
              <div className="kh-money-input"><span>Rp</span><input id={`${titleId}-paid`} inputMode="numeric" autoComplete="off" data-autofocus value={groupDigits(paid)} onChange={(e) => setPaid(digitsOnly(e.target.value, 10))} placeholder="0" /></div>
              <div className="kh-quick">{quickCashAmounts(total).map((amount) => <button key={amount} type="button" onClick={() => setPaid(String(amount))}>{amount === total ? 'Uang pas' : money(amount)}</button>)}</div>
              <p className={`kh-change ${short ? 'is-short' : ''}`}>{short ? `Kurang ${money(total - paidNumber)}` : `Kembalian ${money(change)}`}</p>
            </div>
          )}
          {error && <p className="kh-error" role="alert"><AlertTriangle size={14} />{error}</p>}
        </div>
        <footer className="kh-dialog-foot">
          <button type="button" className="kh-btn" onClick={close} disabled={busy}>Batal</button>
          <button type="button" className="kh-btn kh-btn--primary" onClick={submit} disabled={busy || short} aria-busy={busy}>
            {busy ? <><Loader2 size={15} className="kh-spin" />Memproses…</> : <><CheckCircle2 size={16} />Bayar dan selesaikan</>}
          </button>
        </footer>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/* ───────────── cards ───────────── */

function LinePreview({ lines }: { lines: { id: string; name: string; qty: number; image: string | null; subtotal: number; variant?: string | null }[] }) {
  const shown = lines.slice(0, VISIBLE_LINES);
  const rest = lines.length - shown.length;
  return (
    <ul className="kh-preview">
      {shown.map((l) => (
        <li key={l.id}>
          <LineThumb src={l.image} />
          <span><b>{l.name}</b>{l.variant && <em>{l.variant}</em>}</span>
          <small>× {l.qty}</small>
          <span className="kh-preview-sub">{money(l.subtotal)}</span>
        </li>
      ))}
      {rest > 0 && <li className="kh-preview-more">+ {rest} menu lainnya</li>}
    </ul>
  );
}

function Contact({ name, phone }: { name: string; phone: string | null }) {
  return (
    <div className="kh-contact">
      <b>{name}</b>
      {phone && <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Phone size={13} />{phone}</a>}
    </div>
  );
}

function RequestCard({ request, busy, onConfirm, error }: { request: CustomerRequest; busy: boolean; onConfirm: () => void; error: string | null }) {
  const blocker = requestBlocker(request);
  return (
    <article className="kh-card kh-card--request" aria-label={`Permintaan pesanan ${request.customerName}`}>
      <header className="kh-card-head">
        <div><span className="kh-eyebrow">Permintaan pelanggan · belum diberi nomor</span><Contact name={request.customerName} phone={request.customerPhone} /></div>
        <div className="kh-card-badges"><Badge tone="warning">Menunggu konfirmasi</Badge><PaymentBadge status="unpaid" /></div>
      </header>
      {request.lines.length > 0 && (
        <LinePreview lines={request.lines.map((l) => ({ id: l.productId, name: l.name, qty: l.quantity, image: l.imageUrl, subtotal: l.subtotal }))} />
      )}
      {request.blocked.length > 0 && (
        <ul className="kh-blocked">
          {request.blocked.map((b) => <li key={b.name}><AlertTriangle size={13} />{b.name} × {b.quantity} — {b.reason === 'inactive' ? 'menu nonaktif' : 'belum ada di daftar produk'}</li>)}
        </ul>
      )}
      {request.note && <p className="kh-note">{request.note}</p>}
      {(blocker || error) && <p className="kh-warn" role={error ? 'alert' : undefined}><AlertTriangle size={14} />{error ?? blocker}</p>}
      <footer className="kh-card-foot">
        <div className="kh-total"><span>Total</span><strong>{money(request.total)}</strong></div>
        <div className="kh-actions">
          <button type="button" className="kh-btn kh-btn--primary" onClick={onConfirm} disabled={busy || !request.orderable} aria-busy={busy}>
            {busy ? <><Loader2 size={15} className="kh-spin" />Memproses…</> : <><ClipboardCheck size={16} />Konfirmasi pesanan</>}
          </button>
        </div>
      </footer>
    </article>
  );
}

function OrderCard({ order, items, customer, products, busy, arrive, error, onStep, onDetail, onCancel }: {
  order: Order; items: OrderItem[]; customer: Customer | null; products: KasirHub['products']; busy: boolean; arrive: boolean; error: string | null;
  onStep: () => void; onDetail: () => void; onCancel: () => void;
}) {
  const status = statusOf(order);
  const next = nextAction(order);
  const cancel = canCancel(order);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lines = items.map((i) => ({ id: i.id, name: i.product_name, qty: i.quantity, image: (i.product_id ? byId.get(i.product_id)?.image_url : null) ?? null, subtotal: Number(i.line_total) || 0, variant: i.variant }));
  const StepIcon = status === 'pending' ? ClipboardCheck : status === 'confirmed' ? ChefHat : CheckCircle2;
  return (
    <article className={`kh-card ${arrive ? 'kh-card--arrive' : ''}`} aria-label={`Pesanan ${order.order_number}`}>
      <header className="kh-card-head">
        <div>
          <span className="kh-eyebrow">#{order.order_number} · {relativeAge(order.created_at)}</span>
          <Contact name={customer?.name ?? 'Pelanggan umum'} phone={customer?.phone ?? null} />
        </div>
        <div className="kh-card-badges"><StatusBadge status={status} /><PaymentBadge status={paymentStatusOf(order)} /></div>
      </header>
      <LinePreview lines={lines} />
      {order.notes && <p className="kh-note">{order.notes}</p>}
      {error && <p className="kh-warn" role="alert"><AlertTriangle size={14} />{error}</p>}
      <footer className="kh-card-foot">
        <div className="kh-total"><span>Total</span><strong>{money(Number(order.total) || 0)}</strong></div>
        <div className="kh-actions">
          <button type="button" className="kh-btn kh-btn--ghost" onClick={onDetail}><Eye size={15} />Detail</button>
          <button type="button" className="kh-btn kh-btn--ghost kh-btn--danger-text" onClick={onCancel} disabled={busy || !cancel.allowed} title={cancel.reason}><Ban size={15} />Batalkan</button>
          {next && (
            <button type="button" className="kh-btn kh-btn--primary" onClick={onStep} disabled={busy} aria-busy={busy}>
              {busy ? <><Loader2 size={15} className="kh-spin" />Memproses…</> : <><StepIcon size={16} />{next.label}</>}
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}

/* ───────────── the view ───────────── */

export function OrdersQueue({ hub }: { hub: KasirHub }) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [payment, setPayment] = useState<PaymentFilter>('all');
  const [clearOpen, setClearOpen] = useState(false);
  const [payFor, setPayFor] = useState<Order | null>(null);
  const [cancelFor, setCancelFor] = useState<Order | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);

  const customers = useMemo(() => indexCustomers(hub.customers), [hub.customers]);
  const itemsByOrder = useMemo(() => groupItemsByOrder(hub.orderItems), [hub.orderItems]);
  const active = useMemo(() => sortActive(hub.orders.filter((o) => isActiveOrder(o) && branchMatches(o, hub.branchName))), [hub.orders, hub.branchName]);

  // Orders that were already there when this view opened do not animate; ones that arrive later (Realtime) fade in once.
  const initialIds = useRef<Set<string> | null>(null);
  if (initialIds.current === null) initialIds.current = new Set(active.map((o) => o.id));

  const statuses: readonly OrderStatus[] = status === 'all' ? [] : [status];
  const visibleOrders = useMemo(
    () => filterOrders(active, { query: deferredQuery, statuses, payment }, { customers, items: itemsByOrder }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, deferredQuery, status, payment, customers, itemsByOrder],
  );
  const visibleRequests = useMemo(
    () => (status === 'all' || status === 'pending') && payment !== 'paid' ? hub.requests.filter((r) => matchesRequestQuery(r, deferredQuery)) : [],
    [hub.requests, deferredQuery, status, payment],
  );

  const counts = useMemo(() => {
    const c = { all: active.length + hub.requests.length, pending: hub.requests.length, confirmed: 0, preparing: 0 };
    for (const o of active) {
      const s = statusOf(o);
      if (s === 'pending') c.pending += 1;
      else if (s === 'confirmed') c.confirmed += 1;
      else if (s === 'preparing') c.preparing += 1;
    }
    return c;
  }, [active, hub.requests]);

  const setError = (key: string, message: string | null) =>
    setErrors((prev) => {
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });

  const step = async (order: Order) => {
    const next = nextAction(order);
    if (!next) return;
    if (next.needsPayment) {
      setPayFor(order);
      return;
    }
    setError(order.id, null);
    setError(order.id, await hub.onAdvance(order, next.to));
  };
  const confirmRequest = async (request: CustomerRequest) => {
    const key = requestScope(request);
    setError(key, null);
    setError(key, await hub.onConfirmRequest(request));
  };
  const refresh = async () => {
    setRefreshing(true);
    try {
      await hub.onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const cancellable = active.filter((o) => canCancel(o).allowed).length;
  const filtering = Boolean(query.trim()) || status !== 'all' || payment !== 'all';
  const nothing = visibleOrders.length === 0 && visibleRequests.length === 0;

  return (
    <section className="kh-view" aria-label="Pesanan aktif">
      <div className="kh-toolbar">
        <label className="kh-search"><Search size={16} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari nama, telepon, no. pesanan, atau produk" aria-label="Cari pesanan" /></label>
        <select className="kh-select" value={payment} onChange={(e) => setPayment(e.target.value as PaymentFilter)} aria-label="Filter pembayaran">
          {PAYMENT_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        <button type="button" className="kh-btn kh-btn--ghost kh-icon-btn" onClick={refresh} disabled={refreshing} aria-label="Muat ulang pesanan" title="Muat ulang"><RefreshCw size={16} className={refreshing ? 'kh-spin' : ''} /></button>
        <button type="button" className="kh-btn kh-btn--danger-outline" onClick={() => setClearOpen(true)} disabled={active.length === 0}><Trash2 size={15} />Kosongkan pesanan</button>
      </div>

      <div className="kh-chips" role="tablist" aria-label="Status pesanan">
        {STATUS_FILTERS.map((f) => (
          <button key={f.key} type="button" role="tab" aria-selected={status === f.key} className={status === f.key ? 'on' : ''} onClick={() => setStatus(f.key)}>
            {f.label}<span>{counts[f.key]}</span>
          </button>
        ))}
      </div>

      {nothing ? (
        <div className="kh-empty">
          <ClipboardCheck size={26} strokeWidth={1.6} />
          <b>{filtering ? 'Tidak ada pesanan yang cocok' : 'Belum ada pesanan aktif'}</b>
          <p>{filtering ? 'Ubah kata kunci atau filter untuk melihat pesanan lain.' : 'Permintaan pelanggan dan pesanan yang sedang berjalan akan muncul di sini secara otomatis.'}</p>
          {filtering && <button type="button" className="kh-btn" onClick={() => { setQuery(''); setStatus('all'); setPayment('all'); }}>Hapus filter</button>}
        </div>
      ) : (
        <div className="kh-list">
          {visibleRequests.map((r) => {
            const key = requestScope(r);
            return <RequestCard key={key} request={r} busy={hub.busy.includes(key)} error={errors[key] ?? null} onConfirm={() => confirmRequest(r)} />;
          })}
          {visibleOrders.map((o) => (
            <OrderCard key={o.id} order={o} items={itemsByOrder.get(o.id) ?? []} customer={o.customer_id ? customers.get(o.customer_id) ?? o.customers ?? null : null} products={hub.products}
              busy={hub.busy.includes(o.id)} arrive={!initialIds.current?.has(o.id)} error={errors[o.id] ?? null}
              onStep={() => step(o)} onDetail={() => hub.onOpenDetail(o)} onCancel={() => setCancelFor(o)} />
          ))}
        </div>
      )}

      <AnimatePresence>
      {payFor && (
        <PayOrderDialog key="pay" order={payFor} customerName={(payFor.customer_id ? customers.get(payFor.customer_id)?.name : null) ?? 'Pelanggan umum'}
          onPay={(method, paid) => hub.onAdvance(payFor, 'completed', { method, paid })} onClose={() => setPayFor(null)} />
      )}
      </AnimatePresence>
      <AnimatePresence>
      {cancelFor && (
        <BulkActionDialog key="cancel" title="Batalkan pesanan ini?" question={`Pesanan #${cancelFor.order_number} akan dibatalkan.`} confirmLabel="Ya, batalkan"
          run={async () => {
            const message = await hub.onAdvance(cancelFor, 'cancelled');
            if (message) throw new Error(message);
            return { tone: 'success', title: 'Pesanan dibatalkan', detail: `Pesanan #${cancelFor.order_number} dibatalkan dan stoknya dikembalikan.` };
          }}
          onClose={() => setCancelFor(null)}>
          Stok yang sudah dipesan dikembalikan ke produk. Pesanan tetap tercatat dengan status Dibatalkan.
        </BulkActionDialog>
      )}
      </AnimatePresence>
      <AnimatePresence>
      {clearOpen && (
        <BulkActionDialog key="clear" title="Kosongkan pesanan" question="Apakah Anda yakin ingin mengosongkan seluruh pesanan aktif?" confirmLabel="Ya, Kosongkan"
          run={async () => {
            const result = await hub.onClearActive();
            const summary = describeClearResult(result);
            return { tone: summary.tone, title: summary.title, detail: summary.detail, skipped: result.skipped.map((s) => ({ label: `#${s.order_number}`, reason: s.reason })) };
          }}
          onClose={() => setClearOpen(false)}>
          <ul>
            <li>{cancellable} dari {active.length} pesanan aktif akan dibatalkan dan stoknya dikembalikan.</li>
            <li>Pesanan yang sudah dibayar dilewati dan dijelaskan setelahnya.</li>
            <li>Riwayat transaksi, data pelanggan, dan produk tidak dihapus.</li>
          </ul>
        </BulkActionDialog>
      )}
      </AnimatePresence>
    </section>
  );
}
