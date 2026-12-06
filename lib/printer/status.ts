/**
 * Printer connection status model (pure, unit-tested in tests/printer.test.mjs).
 *
 * IMPORTANT: this whole feature is about the *connection*, never about printing. Nothing here can print, and a payment never waits for it.
 * A state is only "connected" after a real check succeeded (a GATT link is up, a USB device is open, a print bridge answered).
 * A saved device name alone never means connected.
 */

export type PrinterTransport = 'bluetooth' | 'usb' | 'network';

export type PrinterState =
  | 'unconfigured' // nothing chosen yet
  | 'unsupported' // the chosen connection type does not exist on this browser / device
  | 'checking' // a real check is running right now
  | 'connected' // the last real check succeeded
  | 'disconnected' // a configured printer is known but the link is down
  | 'unavailable'; // the connection type is supported but cannot be reached now (permission, bridge unreachable, adapter off)

export type PrinterSnapshot = {
  state: PrinterState;
  transport: PrinterTransport | null;
  deviceName: string | null;
  /** One short sentence about the state (why unavailable, what was tried). Never a raw error. */
  detail: string | null;
  /** True while an automatic reconnection after a lost link is in progress. */
  reconnecting: boolean;
  /** Epoch ms of the last real check; null before the first one. */
  checkedAt: number | null;
};

export const initialSnapshot = (): PrinterSnapshot => ({
  state: 'unconfigured',
  transport: null,
  deviceName: null,
  detail: null,
  reconnecting: false,
  checkedAt: null,
});

export const TRANSPORT_LABEL: Record<PrinterTransport, string> = {
  bluetooth: 'Bluetooth',
  usb: 'USB',
  network: 'Jaringan (LAN / WiFi)',
};

export const STATE_LABEL: Record<PrinterState, string> = {
  connected: 'Printer terhubung',
  disconnected: 'Printer terputus',
  unconfigured: 'Printer belum dikonfigurasi',
  checking: 'Memeriksa koneksi',
  unavailable: 'Koneksi tidak tersedia',
  unsupported: 'Perangkat tidak didukung',
};

export type StateTone = 'ok' | 'bad' | 'neutral' | 'busy' | 'warn';
export const STATE_TONE: Record<PrinterState, StateTone> = {
  connected: 'ok',
  disconnected: 'bad',
  unconfigured: 'neutral',
  checking: 'busy',
  unavailable: 'warn',
  unsupported: 'warn',
};

/* ───────────── notifications ───────────── */

export type NoticeTone = 'success' | 'danger' | 'info' | 'warning';
export type PrinterNotice = { text: string; tone: NoticeTone };

export const NOTICE_TEXT = {
  connected: 'Printer berhasil terhubung.',
  disconnected: 'Koneksi printer terputus.',
  checking: 'Memeriksa koneksi printer...',
  unconfigured: 'Printer belum dikonfigurasi.',
  unavailable: 'Koneksi printer tidak tersedia.',
  unsupported: 'Perangkat ini tidak mendukung koneksi printer yang dipilih.',
} as const;

/**
 * Which notification (if any) a change of state deserves.
 *  - Only an actual change notifies: the same state again is silent, so a periodic check never repeats a message.
 *  - "Memeriksa koneksi" is announced only when the person asked for the check; background checks stay silent.
 *  - On the very first state after launch (prev = null) only connected / disconnected are announced; "not configured" and the
 *    others stay quiet unless the person asked, so the app does not nag every time it opens with no printer.
 */
export function noticeFor(prev: PrinterState | null, next: PrinterState, ctx: { userInitiated: boolean }): PrinterNotice | null {
  if (prev === next) return null;
  switch (next) {
    case 'checking':
      return ctx.userInitiated ? { text: NOTICE_TEXT.checking, tone: 'info' } : null;
    case 'connected':
      return { text: NOTICE_TEXT.connected, tone: 'success' };
    case 'disconnected':
      return { text: NOTICE_TEXT.disconnected, tone: 'danger' };
    case 'unconfigured':
      return prev === null && !ctx.userInitiated ? null : { text: NOTICE_TEXT.unconfigured, tone: 'info' };
    case 'unavailable':
      return prev === null && !ctx.userInitiated ? null : { text: NOTICE_TEXT.unavailable, tone: 'warning' };
    case 'unsupported':
      return prev === null && !ctx.userInitiated ? null : { text: NOTICE_TEXT.unsupported, tone: 'warning' };
    default:
      return null;
  }
}

/**
 * Wraps noticeFor with a short anti-flap window: when a link bounces (lost, back, lost…) the same message is not shown twice
 * within `minGapMs`. The state itself is never suppressed, only the toast.
 */
export function createNotifier(options: { minGapMs?: number; now?: () => number } = {}) {
  const minGap = options.minGapMs ?? 4000;
  const now = options.now ?? (() => Date.now());
  const lastShown = new Map<string, number>();
  return {
    consider(prev: PrinterState | null, next: PrinterState, ctx: { userInitiated: boolean }): PrinterNotice | null {
      const notice = noticeFor(prev, next, ctx);
      if (!notice) return null;
      const at = now();
      const last = lastShown.get(notice.text);
      if (last !== undefined && at - last < minGap) return null;
      lastShown.set(notice.text, at);
      return notice;
    },
  };
}
