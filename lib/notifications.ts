/**
 * Pure helpers around notifications and page names (unit-tested in tests/notifications.test.mjs).
 */
import type { Page } from '@/lib/types';

const PAGES: readonly Page[] = ['Overview', 'POS', 'Orders', 'Analytics', 'Products', 'Categories', 'Customers', 'Settings'];

/**
 * Pages that no longer exist are mapped to where their function moved. Notifications saved before the Inventory page was merged
 * into Produk still say "Inventory"; opening one must land on Produk, not on a blank screen. Anything unknown falls back to the dashboard.
 */
export function normalizePage(page: unknown): Page {
  if (page === 'Inventory') return 'Products';
  return PAGES.includes(page as Page) ? (page as Page) : 'Overview';
}

/** Stock alerts (out of stock / running low), including those created before the merge, when they pointed at "Inventory". */
export const isStockNotification = (n: { id: string; page?: unknown }): boolean =>
  n.page === 'Inventory' || n.id.startsWith('out-') || n.id.startsWith('low-');
