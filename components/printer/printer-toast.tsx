'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from 'lucide-react';
import { toastVariants } from '@/lib/motion';
import type { PrinterNotice } from '@/lib/printer/status';

const ICON = { success: CheckCircle2, danger: XCircle, warning: AlertTriangle, info: Info } as const;

/** Toast for a printer connection change. The parent clears it after a few seconds and only sets it when the state really changed. */
export function PrinterToast({ notice }: { notice: { id: number; text: string; tone: PrinterNotice['tone'] } | null }) {
  const checking = notice?.text.startsWith('Memeriksa') ?? false;
  const Icon = checking ? Loader2 : notice ? ICON[notice.tone] : Info;
  return (
    <AnimatePresence>
      {notice && (
        <motion.div key={notice.id} className={`kh-toast kh-toast--${notice.tone}`} role="status" aria-live="polite" variants={toastVariants} initial="hidden" animate="visible" exit="exit">
          <Icon size={17} className={checking ? 'kh-spin' : ''} />
          {notice.text}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
