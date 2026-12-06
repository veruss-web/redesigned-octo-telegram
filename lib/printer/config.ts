/**
 * The only printer data that is ever stored (pure, unit-tested). It is deliberately small and non-sensitive:
 * connection type, a display name, the browser's own device identifier and, for a print bridge, its address.
 * No credentials, tokens, keys or Wi-Fi secrets are accepted or kept: an address that carries any is rejected.
 */
import type { PrinterTransport } from '@/lib/printer/status';

export const STORAGE_KEY = 'mieflow:printer';

export type PrinterConfig = {
  transport: PrinterTransport;
  deviceName: string | null;
  /** Bluetooth: the browser's device id (opaque, per-origin). */
  deviceId: string | null;
  /** USB: identifiers used to recognise the same device again. */
  usb: { vendorId: number; productId: number; serial: string | null } | null;
  /** Network: address of the print bridge, origin + path only. */
  bridgeUrl: string | null;
};

const TRANSPORTS: readonly PrinterTransport[] = ['bluetooth', 'usb', 'network'];
const text = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s ? s : null;
};
const u16 = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff ? v : null);

export type BridgeUrlResult = { ok: true; url: string } | { ok: false; error: string };

/** Validates and normalizes the print bridge address. Rejects anything that could carry a secret. */
export function normalizeBridgeUrl(input: unknown): BridgeUrlResult {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return { ok: false, error: 'Alamat print bridge wajib diisi.' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Alamat tidak valid. Contoh: http://192.168.1.50:9100' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Alamat harus diawali http:// atau https://.' };
  if (u.username || u.password) return { ok: false, error: 'Alamat tidak boleh memuat nama pengguna atau kata sandi.' };
  if (u.search || u.hash) return { ok: false, error: 'Alamat tidak boleh memuat parameter atau token (tanda ? atau #).' };
  if (!u.hostname) return { ok: false, error: 'Alamat tidak valid.' };
  const path = u.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${u.origin}${path}` };
}

/**
 * A page served over HTTPS cannot call a plain-HTTP address (mixed content), except localhost.
 * Returns the sentence to show, or null when the combination can work.
 */
export function bridgeProblem(url: string, pageProtocol: string | undefined): string | null {
  if (pageProtocol !== 'https:') return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol === 'http:' && !local) {
    return 'Aplikasi dibuka lewat HTTPS, sehingga browser memblokir alamat HTTP di jaringan toko. Pasang sertifikat HTTPS pada print bridge, atau gunakan koneksi Bluetooth/USB.';
  }
  return null;
}

/** Turns anything read from storage into a valid config or null. Unknown fields are dropped, bad ones reject the whole record. */
export function sanitizeConfig(raw: unknown): PrinterConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const transport = r.transport as PrinterTransport;
  if (!TRANSPORTS.includes(transport)) return null;

  const base: PrinterConfig = { transport, deviceName: text(r.deviceName, 80), deviceId: null, usb: null, bridgeUrl: null };
  if (transport === 'bluetooth') {
    base.deviceId = text(r.deviceId, 160);
    return base.deviceId ? base : null;
  }
  if (transport === 'usb') {
    const u = (r.usb && typeof r.usb === 'object' ? r.usb : null) as Record<string, unknown> | null;
    const vendorId = u ? u16(u.vendorId) : null;
    const productId = u ? u16(u.productId) : null;
    if (vendorId === null || productId === null) return null;
    base.usb = { vendorId, productId, serial: text(u?.serial, 80) };
    return base;
  }
  const url = normalizeBridgeUrl(r.bridgeUrl);
  if (!url.ok) return null;
  base.bridgeUrl = url.url;
  return base;
}

export const parseStoredConfig = (stored: string | null): PrinterConfig | null => {
  if (!stored) return null;
  try {
    return sanitizeConfig(JSON.parse(stored));
  } catch {
    return null;
  }
};

export const serializeConfig = (config: PrinterConfig): string => JSON.stringify(sanitizeConfig(config) ?? {});
