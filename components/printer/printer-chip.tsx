'use client';

import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Printer, X } from 'lucide-react';
import { AnimatePresence } from 'framer-motion';
import { PrinterSettings } from '@/components/printer/printer-settings';
import { usePrinterSnapshot } from '@/components/printer/use-printer';
import { useScrollLock } from '@/components/motion/smooth-scroll';
import { useDialog } from '@/components/shared/use-dialog';
import { backdropVariants, modalVariants } from '@/lib/motion';
import { STATE_LABEL, STATE_TONE } from '@/lib/printer/status';

function PrinterDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  useScrollLock();
  const ref = useDialog<HTMLDivElement>(onClose);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <motion.div className="kh-overlay" variants={backdropVariants} initial="hidden" animate="visible" exit="exit" onMouseDown={onClose}>
      <motion.div ref={ref} className="kh-dialog kh-printer-dialog" variants={modalVariants} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <header className="kh-dialog-head">
          <div><span className="kh-eyebrow">Perangkat</span><h2 id={titleId}>Koneksi printer</h2></div>
          <button type="button" className="kh-x kh-x--inline" onClick={onClose} aria-label="Tutup" data-autofocus><X size={18} /></button>
        </header>
        <div className="kh-dialog-body" data-lenis-prevent><PrinterSettings /></div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/** Small status indicator for the Kasir header. Click to manage the connection. It never blocks anything. */
export function PrinterChip() {
  const snapshot = usePrinterSnapshot();
  const [open, setOpen] = useState(false);
  const tone = STATE_TONE[snapshot.state];
  return (
    <>
      <button type="button" className={`kh-printer-chip kh-printer-chip--${tone}`} onClick={() => setOpen(true)} aria-haspopup="dialog" title={snapshot.detail ?? STATE_LABEL[snapshot.state]}>
        <Printer size={15} aria-hidden="true" />
        <span className="kh-dot" aria-hidden="true" />
        <span>{STATE_LABEL[snapshot.state]}</span>
      </button>
      <AnimatePresence>{open && <PrinterDialog key="printer" onClose={() => setOpen(false)} />}</AnimatePresence>
    </>
  );
}
