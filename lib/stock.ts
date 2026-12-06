/**
 * Stock management helpers for the Produk page (pure, unit-tested in tests/stock.test.mjs).
 * The authoritative rules live in public.adjust_stock_manual (row-locked, reason required, movement written in the same transaction);
 * this module validates the form the same way so mistakes are caught before a round trip.
 */
import type { StockMovement } from '@/lib/types';

export type AdjustMode = 'add' | 'reduce' | 'set';

export const MODE_LABEL: Record<AdjustMode, string> = { add: 'Tambah stok', reduce: 'Kurangi stok', set: 'Koreksi stok' };
export const MODE_HINT: Record<AdjustMode, string> = {
  add: 'Jumlah yang ditambahkan ke stok saat ini.',
  reduce: 'Jumlah yang dikurangi dari stok saat ini.',
  set: 'Isi jumlah stok yang benar (hasil hitung fisik). Selisihnya dicatat otomatis.',
};

export const MAX_STOCK = 999_999_999;
export const MIN_REASON = 3;
export const MAX_REASON = 160;

/** Quick reasons so the cashier does not have to type for the common cases. */
export const REASON_PRESETS: Record<AdjustMode, string[]> = {
  add: ['Restock dari supplier', 'Pengembalian barang', 'Stok awal'],
  reduce: ['Barang rusak', 'Barang kedaluwarsa', 'Dipakai sendiri', 'Hilang'],
  set: ['Stok opname', 'Koreksi kesalahan input'],
};

export type AdjustCheck =
  | { ok: true; mode: AdjustMode; quantity: number; reason: string; previous: number; next: number; delta: number }
  | { ok: false; field: 'quantity' | 'reason'; error: string };

export function checkAdjustment(input: { mode: AdjustMode; quantity: string | number; reason: string; current: number }): AdjustCheck {
  const { mode } = input;
  const current = Math.max(0, Math.floor(Number(input.current) || 0));
  const raw = String(input.quantity ?? '').trim();
  if (raw === '' || !/^\d+$/.test(raw)) return { ok: false, field: 'quantity', error: 'Jumlah harus berupa angka bulat.' };
  const quantity = Number(raw);
  if (mode !== 'set' && quantity <= 0) return { ok: false, field: 'quantity', error: 'Jumlah harus lebih dari 0.' };
  if (quantity > MAX_STOCK) return { ok: false, field: 'quantity', error: 'Jumlah terlalu besar.' };
  const next = mode === 'add' ? current + quantity : mode === 'reduce' ? current - quantity : quantity;
  if (next < 0) return { ok: false, field: 'quantity', error: `Stok tidak cukup untuk dikurangi ${quantity} (tersisa ${current}).` };
  if (next > MAX_STOCK) return { ok: false, field: 'quantity', error: 'Stok melebihi batas maksimum.' };
  if (next === current) return { ok: false, field: 'quantity', error: 'Stok tidak berubah.' };
  const reason = String(input.reason ?? '').trim().replace(/\s+/g, ' ');
  if (reason.length < MIN_REASON) return { ok: false, field: 'reason', error: `Alasan perubahan wajib diisi (minimal ${MIN_REASON} karakter).` };
  if (reason.length > MAX_REASON) return { ok: false, field: 'reason', error: `Alasan maksimal ${MAX_REASON} karakter.` };
  return { ok: true, mode, quantity, reason, previous: current, next, delta: next - current };
}

export type MovementInfo = { label: string; direction: 'in' | 'out' | 'neutral'; origin: 'manual' | 'sale' | 'order' | 'system' };

const BY_KIND: Record<string, MovementInfo> = {
  add: { label: 'Tambah stok', direction: 'in', origin: 'manual' },
  reduce: { label: 'Kurangi stok', direction: 'out', origin: 'manual' },
  correction: { label: 'Koreksi stok', direction: 'neutral', origin: 'manual' },
  initial: { label: 'Stok awal', direction: 'in', origin: 'system' },
  edit: { label: 'Diubah langsung pada produk', direction: 'neutral', origin: 'system' },
  manual: { label: 'Penyesuaian manual', direction: 'neutral', origin: 'manual' },
  sale_reserve: { label: 'Masuk pesanan kasir', direction: 'out', origin: 'sale' },
  sale_release: { label: 'Dikembalikan dari pesanan kasir', direction: 'in', origin: 'sale' },
  order_reserve: { label: 'Pesanan pelanggan dikonfirmasi', direction: 'out', origin: 'order' },
  order_cancel: { label: 'Pesanan pelanggan dibatalkan', direction: 'in', origin: 'order' },
};

/** Rows written before migration 005 have no `kind`; their `reason` text identifies them. */
const LEGACY_REASON: Record<string, string> = {
  'cart reservation': 'sale_reserve',
  'cart release': 'sale_release',
  'manual adjustment': 'manual',
};

export function describeMovement(m: Pick<StockMovement, 'kind' | 'reason' | 'quantity_delta'>): MovementInfo {
  const kind = m.kind || LEGACY_REASON[String(m.reason ?? '')] || '';
  const known = BY_KIND[kind];
  if (known) return known;
  return { label: m.reason ? String(m.reason) : 'Perubahan stok', direction: m.quantity_delta > 0 ? 'in' : m.quantity_delta < 0 ? 'out' : 'neutral', origin: 'system' };
}

/** "+12" / "−3" with a real minus sign for the history column. */
export const formatDelta = (delta: number): string => (delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : '0');
