'use client';

import { useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { useDialog } from '@/components/shared/use-dialog';
import { backdropVariants, modalVariants } from '@/lib/motion';

export type BulkResult = {
  tone: 'success' | 'warning' | 'info';
  title: string;
  detail: string;
  /** Items that were left alone, each with the reason. */
  skipped?: { label: string; reason: string }[];
};

/**
 * Three-step dialog for an action that changes many things at once ("Kosongkan pesanan"):
 *   1. ask, with the exact question and what will (not) happen
 *   2. run, with the buttons locked so it cannot be started twice
 *   3. report: how many were processed and, for each one that was skipped, why
 * Closing is blocked while it runs. A failure is shown in the dialog instead of being lost.
 */
export function BulkActionDialog({
  title,
  question,
  children,
  confirmLabel,
  run,
  onClose,
}: {
  title: string;
  question: string;
  children?: ReactNode;
  confirmLabel: string;
  run: () => Promise<BulkResult>;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<'ask' | 'running' | 'done'>('ask');
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState('');
  const titleId = useId();
  useScrollLock();
  const close = () => {
    if (stage !== 'running') onClose();
  };
  const ref = useDialog<HTMLDivElement>(close);

  const start = async () => {
    if (stage !== 'ask') return;
    setError('');
    setStage('running');
    try {
      setResult(await run());
      setStage('done');
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Tidak dapat memproses. Coba lagi.');
      setStage('ask');
    }
  };

  const Icon = stage === 'done' ? (result?.tone === 'success' ? CheckCircle2 : Info) : AlertTriangle;
  const tone = stage === 'done' ? result?.tone ?? 'info' : 'danger';
  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit" onMouseDown={close}>
      <motion.div ref={ref} className="kh-dialog kh-confirm" variants={modalVariants} role="alertdialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <button type="button" className="kh-x" onClick={close} disabled={stage === 'running'} aria-label="Tutup"><X size={18} /></button>
        <span className={`kh-confirm-icon kh-confirm-icon--${tone}`}><Icon size={22} /></span>
        <h2 id={titleId}>{stage === 'done' && result ? result.title : title}</h2>
        {stage !== 'done' && <p className="kh-confirm-q">{question}</p>}
        {stage === 'done' && result && <p className="kh-confirm-q">{result.detail}</p>}
        {stage !== 'done' && children && <div className="kh-confirm-note">{children}</div>}
        {stage === 'done' && result?.skipped && result.skipped.length > 0 && (
          <ul className="kh-skipped" data-lenis-prevent>
            {result.skipped.map((s, i) => <li key={`${s.label}-${i}`}><b>{s.label}</b><span>{s.reason}</span></li>)}
          </ul>
        )}
        {error && <p className="kh-error" role="alert"><AlertTriangle size={14} />{error}</p>}
        <div className="kh-confirm-actions">
          {stage === 'done' ? (
            <button type="button" className="kh-btn kh-btn--primary" data-autofocus onClick={onClose}>Tutup</button>
          ) : (
            <>
              <button type="button" className="kh-btn" data-autofocus onClick={close} disabled={stage === 'running'}>Batal</button>
              <button type="button" className="kh-btn kh-btn--danger" onClick={start} disabled={stage === 'running'} aria-busy={stage === 'running'}>
                {stage === 'running' ? <><Loader2 size={15} className="kh-spin" />Memproses…</> : confirmLabel}
              </button>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
