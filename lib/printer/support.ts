/**
 * What this browser / device can actually do for printer connections (pure; the caller passes the environment in).
 * Nothing is assumed: a connection type is "supported" only when the browser exposes its API on a secure origin.
 */
import type { PrinterTransport } from '@/lib/printer/status';

export type SupportEnv = {
  /** navigator.bluetooth */
  bluetooth?: unknown;
  /** navigator.usb */
  usb?: unknown;
  isSecureContext?: boolean;
  userAgent?: string;
};

export type TransportSupport = {
  supported: boolean;
  /** Why it is not supported, in a sentence the cashier can act on; null when supported. */
  reason: string | null;
};

export type PrinterSupport = Record<PrinterTransport, TransportSupport>;

const isIos = (ua: string | undefined) => /iPhone|iPad|iPod/i.test(ua ?? '');

/** The honest limit of a browser: it cannot open a raw TCP connection, so a LAN / WiFi printer is reached through a "print bridge". */
export const NETWORK_NOTE =
  'Browser tidak dapat terhubung langsung ke printer LAN/WiFi. Status diperiksa lewat print bridge di jaringan toko (alamat /status yang membalas {"online": true}) dan harus mengizinkan CORS.';

export function detectSupport(env: SupportEnv): PrinterSupport {
  const secure = env.isSecureContext !== false;
  const ios = isIos(env.userAgent);

  const bluetooth: TransportSupport = !env.bluetooth
    ? { supported: false, reason: ios ? 'iPhone/iPad (Safari) tidak mendukung Web Bluetooth. Gunakan Chrome atau Edge di Android atau komputer.' : 'Browser ini tidak mendukung Web Bluetooth. Gunakan Chrome atau Edge terbaru.' }
    : !secure
      ? { supported: false, reason: 'Web Bluetooth hanya berjalan di halaman HTTPS.' }
      : { supported: true, reason: null };

  const usb: TransportSupport = !env.usb
    ? { supported: false, reason: ios ? 'iPhone/iPad tidak mendukung Web USB. Gunakan Chrome atau Edge di Android atau komputer.' : 'Browser ini tidak mendukung Web USB. Gunakan Chrome atau Edge terbaru.' }
    : !secure
      ? { supported: false, reason: 'Web USB hanya berjalan di halaman HTTPS.' }
      : { supported: true, reason: null };

  // fetch() exists everywhere this app runs; whether the bridge is reachable is decided by the real probe, not here.
  const network: TransportSupport = { supported: true, reason: null };

  return { bluetooth, usb, network };
}
