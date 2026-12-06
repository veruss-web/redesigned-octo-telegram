'use client';

import { useId } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { UtensilsCrossed, X } from 'lucide-react';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { FadeImage } from '@/components/shared/fade-image';
import { PaymentBadge, StatusBadge } from '@/components/shared/status-badge';
import { useDialog } from '@/components/shared/use-dialog';
import { money } from '@/lib/format';
import { backdropVariants, modalVariants } from '@/lib/motion';
import { paymentLabel } from '@/lib/payments';
import { formatWhen, type TransactionLine, type TransactionView } from '@/lib/transaction';

const DASH = '—';

/** Thumbnail of a line; a quiet line icon when the product has no photo (never an emoji). */
export function LineThumb({ src }: { src: string | null }) {
  return src ? (
    <span className="kh-thumb"><FadeImage src={src} loading="lazy" decoding="async" /></span>
  ) : (
    <span className="kh-thumb kh-thumb--empty" aria-hidden="true"><UtensilsCrossed size={18} strokeWidth={1.6} /></span>
  );
}

/** The ordered products: picture, name, variation, quantity x unit price and the line subtotal. */
export function TransactionLines({ lines }: { lines: TransactionLine[] }) {
  return (
    <ul className="kh-lines">
      {lines.map((line) => (
        <li key={line.id}>
          <LineThumb src={line.imageUrl} />
          <span className="kh-line-main">
            <b>{line.name}</b>
            {line.variant && <em>{line.variant}</em>}
            <small>{line.quantity} × {money(line.unitPrice)}</small>
          </span>
          <span className="kh-line-total">{money(line.subtotal)}</span>
        </li>
      ))}
    </ul>
  );
}

export function PaymentRows({ view }: { view: TransactionView }) {
  const paid = view.paymentStatus === 'paid';
  return (
    <dl className="kh-rows">
      <div><dt>Subtotal</dt><dd>{money(view.subtotal)}</dd></div>
      <div><dt>Diskon</dt><dd>{view.discount > 0 ? `−${money(view.discount)}` : money(0)}</dd></div>
      {view.tax > 0 && <div><dt>Pajak</dt><dd>{money(view.tax)}</dd></div>}
      <div className="kh-rows-total"><dt>Total akhir</dt><dd>{money(view.total)}</dd></div>
      <div><dt>Metode pembayaran</dt><dd>{paymentLabel(view.paymentMethod)}</dd></div>
      {paid && <div><dt>Uang diterima</dt><dd>{money(view.amountPaid)}</dd></div>}
      {paid && <div><dt>Uang kembalian</dt><dd>{money(view.changeDue)}</dd></div>}
      <div><dt>Status pembayaran</dt><dd><PaymentBadge status={view.paymentStatus} /></dd></div>
    </dl>
  );
}

/** Who / where: customer, phone, cashier, branch. A value that does not exist is shown as a dash, never guessed. */
export function PartyRows({ view }: { view: TransactionView }) {
  return (
    <dl className="kh-parties">
      <div><dt>Pelanggan</dt><dd>{view.customerName}</dd></div>
      <div><dt>Telepon</dt><dd>{view.customerPhone ?? DASH}</dd></div>
      <div><dt>Kasir</dt><dd>{view.cashierName ?? DASH}</dd></div>
      <div><dt>Cabang</dt><dd>{view.branchName ?? DASH}</dd></div>
    </dl>
  );
}

/** Full detail of one transaction (history, active orders, success panel "Lihat detail"). Read-only. */
export function TransactionDetailModal({ view, onClose }: { view: TransactionView; onClose: () => void }) {
  const titleId = useId();
  useScrollLock();
  const ref = useDialog<HTMLDivElement>(onClose);
  const when = formatWhen(view.createdAt);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit" onMouseDown={onClose}>
      <motion.div ref={ref} className="kh-dialog kh-detail" variants={modalVariants} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <header className="kh-dialog-head">
          <div>
            <span className="kh-eyebrow">Detail transaksi</span>
            <h2 id={titleId}>{view.number}</h2>
            <p>{when.date} · {when.time}</p>
          </div>
          <div className="kh-head-right">
            <StatusBadge status={view.status} />
            <button type="button" className="kh-x kh-x--inline" onClick={onClose} aria-label="Tutup" data-autofocus><X size={18} /></button>
          </div>
        </header>
        <div className="kh-dialog-body" data-lenis-prevent>
          <PartyRows view={view} />
          <section>
            <h3 className="kh-section">Rincian pesanan <span>{view.itemCount} item</span></h3>
            <TransactionLines lines={view.lines} />
          </section>
          {view.note && <section><h3 className="kh-section">Catatan pelanggan</h3><p className="kh-note">{view.note}</p></section>}
          {view.cancelReason && <section><h3 className="kh-section">Alasan pembatalan</h3><p className="kh-note">{view.cancelReason}</p></section>}
          <section>
            <h3 className="kh-section">Rincian pembayaran</h3>
            <PaymentRows view={view} />
          </section>
        </div>
        <footer className="kh-dialog-foot">
          <button type="button" className="kh-btn" onClick={onClose}>Tutup</button>
        </footer>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
