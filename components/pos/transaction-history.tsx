'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { PaymentBadge, StatusBadge } from '@/components/shared/status-badge';
import type { KasirHub } from '@/components/pos/hub-types';
import { money } from '@/lib/format';
import { branchMatches, filterOrders, groupItemsByOrder, indexCustomers, isActiveOrder, paymentStatusOf, sortHistory, statusOf, toLocalDay } from '@/lib/order-status';
import { paymentLabel, paymentTone } from '@/lib/payments';
import type { Order, OrderStatus } from '@/lib/types';

type Range = 'today' | '7d' | '30d' | 'all' | 'custom';
const RANGES: { key: Range; label: string }[] = [
  { key: 'today', label: 'Hari ini' },
  { key: '7d', label: '7 hari' },
  { key: '30d', label: '30 hari' },
  { key: 'all', label: 'Semua' },
  { key: 'custom', label: 'Pilih tanggal' },
];
const PAGE = 15;
const HISTORY: readonly OrderStatus[] = ['completed', 'cancelled'];

const dayStart = (daysBack: number) => {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  return toLocalDay(d);
};

function itemCountOf(order: Order, counts: Map<string, number>) {
  return counts.get(order.id) ?? 0;
}

/** Finished transactions (completed and cancelled) of this branch. Active orders never appear here: they live in "Pesanan". */
export function TransactionHistory({ hub }: { hub: KasirHub }) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [range, setRange] = useState<Range>('today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('all');
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [limit, setLimit] = useState(PAGE);

  const customers = useMemo(() => indexCustomers(hub.customers), [hub.customers]);
  const itemsByOrder = useMemo(() => groupItemsByOrder(hub.orderItems), [hub.orderItems]);
  const unitCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const [orderId, list] of itemsByOrder) map.set(orderId, list.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0));
    return map;
  }, [itemsByOrder]);
  const finished = useMemo(() => hub.orders.filter((o) => !isActiveOrder(o) && branchMatches(o, hub.branchName)), [hub.orders, hub.branchName]);

  const dates = useMemo(() => {
    if (range === 'today') return { from: dayStart(0), to: dayStart(0) };
    if (range === '7d') return { from: dayStart(6), to: null };
    if (range === '30d') return { from: dayStart(29), to: null };
    if (range === 'custom') return { from: from || null, to: to || null };
    return { from: null, to: null };
  }, [range, from, to]);

  const rows = useMemo(
    () => sortHistory(filterOrders(finished, { query: deferredQuery, statuses: status === 'all' ? HISTORY : [status], method, from: dates.from, to: dates.to }, { customers, items: itemsByOrder })),
    [finished, deferredQuery, status, method, dates, customers, itemsByOrder],
  );
  const shown = rows.slice(0, limit);
  const sales = rows.filter((o) => statusOf(o) === 'completed');
  const total = sales.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const filtering = Boolean(query.trim()) || range !== 'today' || method !== 'all' || status !== 'all';

  const reset = () => {
    setQuery('');
    setRange('today');
    setFrom('');
    setTo('');
    setMethod('all');
    setStatus('all');
    setLimit(PAGE);
  };

  return (
    <section className="kh-view" aria-label="Riwayat transaksi">
      <div className="kh-toolbar">
        <label className="kh-search"><Search size={16} /><input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} placeholder="Cari nomor, pelanggan, telepon, atau produk" aria-label="Cari transaksi" /></label>
        <select className="kh-select" value={method} onChange={(e) => { setMethod(e.target.value); setLimit(PAGE); }} aria-label="Filter metode pembayaran">
          <option value="all">Semua metode</option>
          <option value="cash">Tunai</option>
          <option value="ewallet">E-Wallet</option>
          <option value="atm">ATM</option>
        </select>
        <select className="kh-select" value={status} onChange={(e) => { setStatus(e.target.value as 'all' | OrderStatus); setLimit(PAGE); }} aria-label="Filter status">
          <option value="all">Semua status</option>
          <option value="completed">Selesai</option>
          <option value="cancelled">Dibatalkan</option>
        </select>
      </div>

      <div className="kh-chips" role="tablist" aria-label="Rentang tanggal">
        {RANGES.map((r) => (
          <button key={r.key} type="button" role="tab" aria-selected={range === r.key} className={range === r.key ? 'on' : ''} onClick={() => { setRange(r.key); setLimit(PAGE); }}>{r.label}</button>
        ))}
        {range === 'custom' && (
          <span className="kh-dates">
            <input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setLimit(PAGE); }} aria-label="Dari tanggal" />
            <span>–</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setLimit(PAGE); }} aria-label="Sampai tanggal" />
          </span>
        )}
      </div>

      <p className="kh-summary" aria-live="polite">
        <b>{sales.length}</b> transaksi selesai · total <b>{money(total)}</b>
        {rows.length !== sales.length && <> · {rows.length - sales.length} dibatalkan</>}
      </p>

      {rows.length === 0 ? (
        <div className="kh-empty">
          <History size={26} strokeWidth={1.6} />
          <b>{filtering ? 'Tidak ada transaksi yang cocok' : 'Belum ada transaksi hari ini'}</b>
          <p>{filtering ? 'Ubah kata kunci, tanggal, atau filter.' : 'Transaksi yang sudah dibayar akan tercatat di sini.'}</p>
          {filtering && <button type="button" className="kh-btn" onClick={reset}>Hapus filter</button>}
        </div>
      ) : (
        <>
          <div className="kh-table">
            <div className="kh-tr kh-th" aria-hidden="true">
              <span>Transaksi</span><span>Pelanggan</span><span>Kasir</span>
              <span className="num">Item</span><span>Metode</span><span>Status</span><span className="num">Total</span>
            </div>
            {shown.map((o) => {
              const customer = o.customer_id ? customers.get(o.customer_id) ?? o.customers ?? null : null;
              const d = new Date(o.created_at);
              return (
                <button key={o.id} type="button" className="kh-tr kh-row" onClick={() => hub.onOpenDetail(o)} aria-label={`Buka detail transaksi ${o.order_number}`}>
                  <span className="kh-cell-main"><b>#{o.order_number}</b><small>{d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })} · {d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</small></span>
                  <span data-label="Pelanggan">{customer?.name ?? 'Pelanggan umum'}</span>
                  <span data-label="Kasir">{o.cashier_name ?? '—'}</span>
                  <span className="num" data-label="Item">{itemCountOf(o, unitCounts)}</span>
                  <span data-label="Metode"><i className={`kh-method kh-method--${paymentTone(o.payment_method)}`}>{paymentLabel(o.payment_method)}</i></span>
                  <span className="kh-cell-badges"><StatusBadge status={statusOf(o)} /><PaymentBadge status={paymentStatusOf(o)} /></span>
                  <span className="num kh-cell-total">{money(Number(o.total) || 0)}</span>
                </button>
              );
            })}
          </div>
          {rows.length > shown.length && (
            <div className="kh-more"><button type="button" className="kh-btn" onClick={() => setLimit((n) => n + PAGE)}>Tampilkan lebih banyak ({rows.length - shown.length})</button></div>
          )}
        </>
      )}
    </section>
  );
}
