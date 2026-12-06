import type { CustomerRequest } from '@/lib/customer-orders';
import type { ClearResult } from '@/lib/order-status';
import type { PaymentMethod } from '@/lib/payments';
import type { Customer, Order, OrderItem, Product } from '@/lib/types';

export type PaymentInput = { method: PaymentMethod; paid: number };
export type OrderStep = 'confirmed' | 'preparing' | 'completed' | 'cancelled';

/**
 * Everything the Kasir's "Pesanan" and "Riwayat" views need, handed over by the Dashboard.
 * Data is read from the Dashboard's own state (kept live by Supabase Realtime); actions return a message when they fail
 * (null = success) so a card can show it in place instead of losing it.
 */
export type KasirHub = {
  orders: Order[];
  orderItems: OrderItem[];
  customers: Customer[];
  products: Product[];
  /** Customer menu targets that are still open (see lib/customer-orders.ts). */
  requests: CustomerRequest[];
  branchName: string | null;
  /** Keys (order id / request scope) being sent to the server right now: their buttons stay locked. */
  busy: string[];
  onAdvance: (order: Order, to: OrderStep, payment?: PaymentInput) => Promise<string | null>;
  onConfirmRequest: (request: CustomerRequest) => Promise<string | null>;
  onClearActive: () => Promise<ClearResult>;
  onOpenDetail: (order: Order) => void;
  onRefresh: () => Promise<void>;
};
