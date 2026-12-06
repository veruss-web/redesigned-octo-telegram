/** Pure inventory helpers (unit-tested in tests/inventory.test.mjs). */
import { stockLevel } from '@/lib/pos';
import type { Product } from '@/lib/types';

export type Level = 'good' | 'low' | 'out';
export type Sort = 'low' | 'high' | 'name';

/** Below this many units a product counts as "menipis". */
export const LOW_STOCK = 5;
/**
 * Level against the fixed default threshold. Deliberately a ONE-parameter function: it is passed straight to Array.map in places,
 * and map's second argument (the index) must never be read as a minimum. For a product's own minimum use stockLevel(stock, min) from lib/pos.
 */
export const levelOf = (stock: number): Level => stockLevel(stock, LOW_STOCK);

/** Minimum stock of a product, tolerating rows read before migration 005 (no min_stock column yet). */
export const minStockOf = (p: Pick<Product, 'min_stock'>): number => {
  const n = Number(p.min_stock);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : LOW_STOCK;
};

/** Counters for the header of the Produk page. `stockOf` lets the caller pass live / pending-aware stock. */
export function productStats(products: Product[], stockOf: (p: Product) => number = (p) => p.stock) {
  let active = 0, inactive = 0, out = 0, low = 0;
  for (const p of products) {
    if (!p.is_active) { inactive += 1; continue; }
    active += 1;
    const level = stockLevel(stockOf(p), minStockOf(p));
    if (level === 'out') out += 1;
    else if (level === 'low') low += 1;
  }
  return { total: products.length, active, inactive, out, low };
}

/** Comparator for the three sort modes; `stockOf` lets the caller sort on a frozen snapshot instead of live stock. */
export const compareBy = (sort: Sort, stockOf: (p: Product) => number) => (a: Product, b: Product) =>
  sort === 'name' ? a.name.localeCompare(b.name, 'id')
  : sort === 'high' ? stockOf(b) - stockOf(a)
  : stockOf(a) - stockOf(b) || a.name.localeCompare(b.name, 'id');
