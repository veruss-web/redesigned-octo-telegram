'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, History, Loader2, Minus, Plus, SlidersHorizontal, X } from 'lucide-react';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { LineThumb } from '@/components/shared/transaction-detail';
import { useDialog } from '@/components/shared/use-dialog';
import { digitsOnly, groupDigits } from '@/lib/format';
import { minStockOf } from '@/lib/inventory';
import { backdropVariants, modalVariants } from '@/lib/motion';
import { stockLevel } from '@/lib/pos';
import { MODE_HINT, MODE_LABEL, REASON_PRESETS, checkAdjustment, describeMovement, formatDelta, type AdjustMode } from '@/lib/stock';
import type { Product, StockMovement } from '@/lib/types';

const MODES: AdjustMode[] = ['add', 'reduce', 'set'];
const LEVEL_LABEL = { good: 'Aman', low: 'Menipis', out: 'Habis' } as const;

function History_({ productId, reloadKey, onLoad }: { productId: string; reloadKey: number; onLoad: (productId: string) => Promise<StockMovement[]> }) {
  const [rows, setRows] = useState<StockMovement[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    setRows(null);
    try {
      setRows(await onLoad(productId));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Riwayat stok tidak dapat dimuat.');
    }
  }, [onLoad, productId]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  if (error) return <div className="kh-empty kh-empty--small"><p>{error}</p><button type="button" className="kh-btn" onClick={load}>Coba lagi</button></div>;
  if (!rows) return <div className="kh-empty kh-empty--small"><Loader2 size={18} className="kh-spin" /><p>Memuat riwayat stok…</p></div>;
  if (!rows.length) return <div className="kh-empty kh-empty--small"><History size={22} strokeWidth={1.6} /><b>Belum ada riwayat stok</b><p>Setiap perubahan stok akan tercatat di sini.</p></div>;
  return (
    <ul className="sd-history">
      {rows.map((m) => {
        const info = describeMovement(m);
        const when = new Date(m.created_at);
        return (
          <li key={m.id}>
            <span className={`sd-delta sd-delta--${info.direction}`}>{formatDelta(m.quantity_delta)}</span>
            <span className="sd-history-main">
              <b>{info.label}</b>
              {m.note && <em>{m.note}</em>}
              <small>{when.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })} · {when.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</small>
            </span>
            {m.stock_after != null && <span className="sd-after">Stok {m.stock_after}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Stock management of one product: add, reduce or correct (always with a reason) and the full history of changes.
 * The write goes to public.adjust_stock_manual: row-locked, validated again on the server, movement recorded in the same transaction.
 */
export function StockDialog({ product, onAdjust, onLoadMovements, onClose }: {
  product: Product;
  onAdjust: (product: Product, mode: AdjustMode, quantity: number, reason: string) => Promise<string | null>;
  onLoadMovements: (productId: string) => Promise<StockMovement[]>;
  onClose: () => void;
}) {
  const titleId = useId();
  const [tab, setTab] = useState<'adjust' | 'history'>('adjust');
  const [mode, setMode] = useState<AdjustMode>('add');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'quantity' | 'reason' | 'server'; text: string } | null>(null);
  const [done, setDone] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useScrollLock();
  const close = () => {
    if (!busy) onClose();
  };
  const ref = useDialog<HTMLDivElement>(close);

  const min = minStockOf(product);
  const level = stockLevel(product.stock, min);
  // Preview depends on the quantity only: a placeholder reason keeps the reason rule out of it.
  const check = checkAdjustment({ mode, quantity, reason: 'pratinjau', current: product.stock });
  const preview = quantity !== '' && /^\d+$/.test(quantity) ? (mode === 'add' ? product.stock + Number(quantity) : mode === 'reduce' ? product.stock - Number(quantity) : Number(quantity)) : null;

  const submit = async () => {
    if (busy) return;
    setDone('');
    const result = checkAdjustment({ mode, quantity, reason, current: product.stock });
    if (!result.ok) {
      setError({ field: result.field, text: result.error });
      return;
    }
    setError(null);
    setBusy(true);
    const message = await onAdjust(product, result.mode, result.quantity, result.reason);
    setBusy(false);
    if (message) {
      setError({ field: 'server', text: message });
      return;
    }
    setDone(`Stok ${product.name} diperbarui: ${result.previous} → ${result.next}.`);
    setQuantity('');
    setReason('');
    setReloadKey((k) => k + 1);
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit" onMouseDown={close}>
      <motion.div ref={ref} className="kh-dialog sd-dialog" variants={modalVariants} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <header className="kh-dialog-head sd-head">
          <LineThumb src={product.image_url} />
          <div>
            <span className="kh-eyebrow">Kelola stok{product.sku ? ` · SKU ${product.sku}` : ''}</span>
            <h2 id={titleId}>{product.name}</h2>
            <p><b className={`sd-stock sd-stock--${level}`}>{product.stock}</b> unit · minimum {min} · <span className={`sd-level sd-level--${level}`}>{LEVEL_LABEL[level]}</span></p>
          </div>
          <button type="button" className="kh-x kh-x--inline" onClick={close} disabled={busy} aria-label="Tutup"><X size={18} /></button>
        </header>

        <div className="kh-chips sd-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'adjust'} className={tab === 'adjust' ? 'on' : ''} onClick={() => setTab('adjust')}><SlidersHorizontal size={14} />Sesuaikan stok</button>
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}><History size={14} />Riwayat stok</button>
        </div>

        <div className="kh-dialog-body" data-lenis-prevent>
          {tab === 'adjust' ? (
            <form className="sd-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
              <div className="kh-methods sd-modes" role="radiogroup" aria-label="Jenis perubahan">
                {MODES.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); setError(null); setDone(''); }}>{MODE_LABEL[m]}</button>
                ))}
              </div>
              <p className="kh-hint">{MODE_HINT[mode]}</p>

              <label className="sd-label" htmlFor={`${titleId}-qty`}>{mode === 'set' ? 'Jumlah stok yang benar' : 'Jumlah'}</label>
              <div className={`sd-qty ${error?.field === 'quantity' ? 'has-error' : ''}`}>
                <button type="button" onClick={() => setQuantity(String(Math.max(mode === 'set' ? 0 : 1, Number(quantity || 0) - 1)))} aria-label="Kurangi jumlah"><Minus size={16} /></button>
                <input id={`${titleId}-qty`} inputMode="numeric" autoComplete="off" data-autofocus value={groupDigits(quantity)} onChange={(e) => { setQuantity(digitsOnly(e.target.value, 9)); setError(null); setDone(''); }} placeholder="0" aria-invalid={error?.field === 'quantity'} />
                <button type="button" onClick={() => setQuantity(String(Number(quantity || 0) + 1))} aria-label="Tambah jumlah"><Plus size={16} /></button>
              </div>
              {error?.field === 'quantity' && <p className="kh-error" role="alert"><AlertTriangle size={13} />{error.text}</p>}
              {preview !== null && check.ok && <p className="sd-preview">Stok setelah perubahan: <b>{preview}</b><span className={`sd-delta sd-delta--${check.delta > 0 ? 'in' : 'out'}`}>{formatDelta(check.delta)}</span></p>}

              <label className="sd-label" htmlFor={`${titleId}-reason`}>Alasan perubahan <span>wajib</span></label>
              <div className="kh-quick sd-reasons">{REASON_PRESETS[mode].map((r) => <button key={r} type="button" className={reason === r ? 'on' : ''} onClick={() => { setReason(r); setError(null); }}>{r}</button>)}</div>
              <input id={`${titleId}-reason`} className={`sd-reason ${error?.field === 'reason' ? 'has-error' : ''}`} value={reason} maxLength={160} onChange={(e) => { setReason(e.target.value); setError(null); setDone(''); }} placeholder="Tulis alasan singkat" autoComplete="off" aria-invalid={error?.field === 'reason'} />
              {error?.field === 'reason' && <p className="kh-error" role="alert"><AlertTriangle size={13} />{error.text}</p>}

              {error?.field === 'server' && <p className="kh-error" role="alert"><AlertTriangle size={13} />{error.text}</p>}
              {done && <p className="sd-done" role="status"><CheckCircle2 size={15} />{done}</p>}
              <button type="submit" className="kh-btn kh-btn--primary sd-submit" disabled={busy} aria-busy={busy}>
                {busy ? <><Loader2 size={15} className="kh-spin" />Menyimpan…</> : `Simpan — ${MODE_LABEL[mode].toLowerCase()}`}
              </button>
            </form>
          ) : (
            <History_ productId={product.id} reloadKey={reloadKey} onLoad={onLoadMovements} />
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
