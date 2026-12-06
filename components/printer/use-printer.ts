'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getPrinterManager } from '@/lib/printer/browser';
import { initialSnapshot, type PrinterNotice, type PrinterSnapshot } from '@/lib/printer/status';

/** Stable object for the server render and for hydration: the real state only exists in the browser. */
const SERVER_SNAPSHOT: PrinterSnapshot = initialSnapshot();
const noop = () => undefined;

/** Current printer snapshot; re-renders only when the printer state really changes. */
export function usePrinterSnapshot(): PrinterSnapshot {
  const subscribe = useCallback((listener: () => void) => getPrinterManager()?.subscribe(listener) ?? noop, []);
  const getSnapshot = useCallback(() => getPrinterManager()?.getSnapshot() ?? SERVER_SNAPSHOT, []);
  return useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
}

/** Starts the printer manager once (restores the saved printer, checks it for real) and forwards its notices. */
export function usePrinterBootstrap(onNotice: (notice: PrinterNotice) => void) {
  useEffect(() => {
    const manager = getPrinterManager();
    if (!manager) return undefined;
    const off = manager.onNotice(onNotice);
    void manager.init();
    return () => {
      off();
    };
    // The manager is a singleton and onNotice is kept stable by the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
