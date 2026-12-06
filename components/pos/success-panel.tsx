'use client';

import { useId } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { PartyRows, PaymentRows, TransactionLines } from '@/components/shared/transaction-detail';
import { useDialog } from '@/components/shared/use-dialog';
import { money } from '@/lib/format';
import { backdropVariants, modalVariants, successVariants } from '@/lib/motion';
import { formatWhen, type TransactionView } from '@/lib/transaction';

/**
 * Premium transaction success panel, shown right after a payment is saved.
 * Every figure comes from the real transaction. It has exactly two actions — see the detail, or finish and get back to the till —
 * and nothing about printing: no print button, no receipt download, no auto-print.
 */
export function TransactionSuccessPanel({ view, onDetail, onDone }: { view: TransactionView; onDetail: () => void; onDone: () => void }) {
  const titleId = useId();
  useScrollLock();
  const ref = useDialog<HTMLDivElement>(onDone);
  const when = formatWhen(view.createdAt);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit">
      <motion.div ref={ref} className="kh-dialog kh-success" variants={modalVariants} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="kh-success-head">
          <motion.span className="kh-success-icon" variants={successVariants}><Check size={22} strokeWidth={2.4} /></motion.span>
          <div>
            <h2 id={titleId}>Pembayaran berhasil</h2>
            <p>Transaksi berhasil disimpan.</p>
          </div>
          <button type="button" className="kh-x kh-x--inline" onClick={onDone} aria-label="Tutup"><X size={18} /></button>
        </header>

        <div className="kh-success-body" data-lenis-prevent>
          <section className="kh-success-total" aria-label="Total pembayaran">
            <span>Total pembayaran</span>
            <strong>{money(view.total)}</strong>
            <dl>
              <div><dt>No. transaksi</dt><dd>{view.number}</dd></div>
              <div><dt>Tanggal</dt><dd>{when.date}</dd></div>
              <div><dt>Waktu</dt><dd>{when.time}</dd></div>
            </dl>
          </section>

          <PartyRows view={view} />

          <section>
            <h3 className="kh-section">Rincian pesanan <span>{view.itemCount} item</span></h3>
            <TransactionLines lines={view.lines} />
          </section>

          <section>
            <h3 className="kh-section">Rincian pembayaran</h3>
            <PaymentRows view={view} />
          </section>
        </div>

        <footer className="kh-dialog-foot kh-success-foot">
          <button type="button" className="kh-btn" onClick={onDetail}>Lihat detail transaksi</button>
          <button type="button" className="kh-btn kh-btn--primary" onClick={onDone} data-autofocus>Selesai</button>
        </footer>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
