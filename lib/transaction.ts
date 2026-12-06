/**
 * One normalized view of a transaction, built from real data only (pure, tested in tests/transaction.test.mjs).
 * The success panel, the transaction detail and the history list all read this shape, so a number can never differ between them.
 *
 * Nothing is invented: a missing cashier / branch / phone stays null and the UI shows "—"; tax is shown only when the order has one.
 */
import type { Customer, Order, OrderItem, OrderStatus, PaymentStatus, Product, Receipt } from '@/lib/types';
import { paymentStatusOf, statusOf } from '@/lib/order-status';

export type TransactionLine = {
  id: string;
  productId: string | null;
  name: string;
  /** Variation label stored with the line (order_items.variant); null when the product has none. */
  variant: string | null;
  imageUrl: string | null;
  quantity: number;
  unitPrice: number;
  subtotal: number;
};

export type TransactionView = {
  id: string | null;
  number: string;
  createdAt: string;
  completedAt: string | null;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  customerName: string;
  customerPhone: string | null;
  isWalkIn: boolean;
  cashierName: string | null;
  branchName: string | null;
  lines: TransactionLine[];
  /** Total number of units (sum of quantities), not the number of lines. */
  itemCount: number;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  amountPaid: number;
  changeDue: number;
  note: string | null;
  cancelReason: string | null;
};

export type TransactionContext = {
  customers: Customer[];
  products: Product[];
  /** Used when the order itself has no branch / cashier snapshot (rows from before migration 005). */
  fallbackBranch?: string | null;
  fallbackCashier?: string | null;
};

export const WALK_IN_LABEL = 'Pelanggan umum';

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clean = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s ? s : null;
};

function customerOf(customerId: string | null | undefined, embedded: Customer | null | undefined, customers: Customer[]) {
  const found = customerId ? customers.find((c) => c.id === customerId) ?? embedded ?? null : embedded ?? null;
  return {
    name: clean(found?.name) ?? WALK_IN_LABEL,
    phone: clean(found?.phone),
    isWalkIn: !found,
  };
}

/** Builds the view of a stored order. `items` must already be the items of this order. */
export function buildTransactionView(order: Order, items: OrderItem[], ctx: TransactionContext): TransactionView {
  const byId = new Map(ctx.products.map((p) => [p.id, p]));
  const lines: TransactionLine[] = items.map((i) => {
    const quantity = Math.max(0, Math.floor(num(i.quantity)));
    const unitPrice = num(i.unit_price);
    return {
      id: i.id,
      productId: i.product_id ?? null,
      name: clean(i.product_name) ?? 'Produk',
      variant: clean(i.variant),
      imageUrl: (i.product_id ? byId.get(i.product_id)?.image_url : null) ?? null,
      quantity,
      unitPrice,
      subtotal: i.line_total != null && Number.isFinite(Number(i.line_total)) ? num(i.line_total) : unitPrice * quantity,
    };
  });
  const linesTotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const customer = customerOf(order.customer_id, order.customers, ctx.customers);
  const subtotal = order.subtotal != null && Number.isFinite(Number(order.subtotal)) ? num(order.subtotal) : linesTotal;
  const discount = num(order.discount);
  const tax = num(order.tax);
  const total = order.total != null && Number.isFinite(Number(order.total)) ? num(order.total) : Math.max(0, subtotal - discount + tax);
  return {
    id: order.id,
    number: order.order_number,
    createdAt: order.created_at,
    completedAt: order.completed_at ?? null,
    status: statusOf(order),
    paymentStatus: paymentStatusOf(order),
    paymentMethod: order.payment_method,
    customerName: customer.name,
    customerPhone: customer.phone,
    isWalkIn: customer.isWalkIn,
    cashierName: clean(order.cashier_name) ?? clean(ctx.fallbackCashier),
    branchName: clean(order.branch_name) ?? clean(ctx.fallbackBranch),
    lines,
    itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotal,
    discount,
    tax,
    total,
    amountPaid: num(order.amount_paid),
    changeDue: num(order.change_due),
    note: clean(order.notes),
    cancelReason: clean(order.cancel_reason),
  };
}

/** Builds the view right after checkout from the create_sale result and the cart that was paid (no extra round trip). */
export function viewFromReceipt(receipt: Receipt, ctx: TransactionContext): TransactionView {
  const customer = customerOf(receipt.customer_id, null, ctx.customers);
  const lines: TransactionLine[] = receipt.items.map((i) => {
    const quantity = Math.max(0, Math.floor(num(i.qty)));
    const unitPrice = num(i.price);
    return {
      id: `cart-${i.id}`,
      productId: i.id,
      name: clean(i.name) ?? 'Produk',
      variant: null,
      imageUrl: i.image_url ?? null,
      quantity,
      unitPrice,
      subtotal: unitPrice * quantity,
    };
  });
  const linesTotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const subtotal = receipt.subtotal != null ? num(receipt.subtotal) : linesTotal;
  const total = receipt.total != null ? num(receipt.total) : subtotal;
  return {
    id: receipt.id ?? null,
    number: receipt.order_number ?? '—',
    createdAt: receipt.created_at,
    completedAt: receipt.created_at,
    status: 'completed',
    paymentStatus: receipt.payment_status ?? 'paid',
    paymentMethod: receipt.payment_method,
    customerName: customer.name,
    customerPhone: customer.phone,
    isWalkIn: customer.isWalkIn,
    cashierName: clean(receipt.cashier_name) ?? clean(ctx.fallbackCashier),
    branchName: clean(receipt.branch_name) ?? clean(ctx.fallbackBranch),
    lines,
    itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotal,
    discount: Math.max(0, subtotal - total),
    tax: 0,
    total,
    amountPaid: num(receipt.amount_paid),
    changeDue: num(receipt.change_due),
    note: clean(receipt.notes),
    cancelReason: null,
  };
}

/** Local date and time parts for display; both are "—" for an invalid timestamp instead of "Invalid Date". */
export function formatWhen(iso: string, locale = 'id-ID'): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '—' };
  return {
    date: d.toLocaleDateString(locale, { day: '2-digit', month: 'long', year: 'numeric' }),
    time: d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };
}
