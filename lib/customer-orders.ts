/**
 * Customer order requests, derived from what already exists (pure, unit-tested in tests/customer-orders.test.mjs).
 *
 * A customer's menu target is stored as plain text in `customers.notes` ("Mie Level 3 10"). That text is a *request*: it has no order
 * number, status or payment yet. This module turns the part of it that is still open into something the Kasir can act on:
 *
 *     remaining = target quantity − already completed − already held by an active order of the same customer
 *
 * so a request disappears from the list as soon as it is confirmed (an active order exists) and never comes back once completed.
 * Confirming one creates a real order through public.place_customer_order (price and stock are decided by the database, not here).
 */
import { getCustomerFulfillment, parseCustomerTargets, splitNotesIntoMenu } from '@/lib/customers';
import { isActiveOrder, matchesTerms } from '@/lib/order-status';
import type { Customer, Order, OrderItem, Product } from '@/lib/types';

export type RequestLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  imageUrl: string | null;
  stock: number;
  /** Units missing from stock to serve this line (0 = enough). */
  shortage: number;
};

export type BlockedLine = { name: string; quantity: number; reason: 'no-product' | 'inactive' };

export type CustomerRequest = {
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  lines: RequestLine[];
  /** Target lines that cannot be ordered yet: the menu does not exist or is switched off. */
  blocked: BlockedLine[];
  total: number;
  itemCount: number;
  /** Free text of the customer notes that is not a menu line ("Catatan pelanggan"). */
  note: string | null;
  /** True when there is something to order and every line is in stock. */
  orderable: boolean;
};

export function deriveCustomerRequests(
  customers: Customer[],
  orders: Order[],
  items: OrderItem[],
  products: Product[],
  stockOf: (p: Product) => number = (p) => p.stock,
): CustomerRequest[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }

  const result: CustomerRequest[] = [];
  for (const customer of customers) {
    const targets = parseCustomerTargets(customer);
    if (!targets.length) continue;

    // Units already held by an active (not yet completed / cancelled) order of this customer, per product.
    const held = new Map<string, number>();
    for (const order of orders) {
      if (order.customer_id !== customer.id || !isActiveOrder(order)) continue;
      for (const item of itemsByOrder.get(order.id) ?? []) {
        if (!item.product_id) continue;
        held.set(item.product_id, (held.get(item.product_id) ?? 0) + Number(item.quantity || 0));
      }
    }

    const lines: RequestLine[] = [];
    const blocked: BlockedLine[] = [];
    for (const row of getCustomerFulfillment(customer.id, targets, orders, items, products)) {
      const remainingAfterDone = row.qty - row.fulfilled;
      const remaining = row.productId ? remainingAfterDone - (held.get(row.productId) ?? 0) : remainingAfterDone;
      if (remaining <= 0) continue;
      if (!row.productId) {
        blocked.push({ name: row.name, quantity: remaining, reason: 'no-product' });
        continue;
      }
      const product = byId.get(row.productId);
      if (!product || !product.is_active) {
        blocked.push({ name: row.name, quantity: remaining, reason: 'inactive' });
        continue;
      }
      const stock = Math.max(0, Math.floor(Number(stockOf(product)) || 0));
      const unitPrice = Number(product.price) || 0;
      lines.push({
        productId: product.id,
        name: product.name,
        quantity: remaining,
        unitPrice,
        subtotal: unitPrice * remaining,
        imageUrl: product.image_url ?? null,
        stock,
        shortage: Math.max(0, remaining - stock),
      });
    }
    if (!lines.length && !blocked.length) continue;

    const extra = splitNotesIntoMenu(customer.notes, products).extra.trim();
    result.push({
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone ?? null,
      lines,
      blocked,
      total: lines.reduce((sum, l) => sum + l.subtotal, 0),
      itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
      note: extra || null,
      orderable: lines.length > 0 && lines.every((l) => l.shortage === 0),
    });
  }
  return result.sort((a, b) => a.customerName.localeCompare(b.customerName, 'id'));
}

/** The only thing sent to the database: product ids and quantities. Prices are read server-side. */
export const requestPayload = (request: CustomerRequest): { product_id: string; quantity: number }[] =>
  request.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity }));

/** Scope of the idempotency key: the same customer asking for the same lines is the same action. */
export const requestScope = (request: CustomerRequest): string =>
  `request:${request.customerId}:${request.lines.map((l) => `${l.productId}x${l.quantity}`).join('+')}`;

/** Why a request cannot be confirmed yet, in one sentence for the card; null when it can. */
export function requestBlocker(request: CustomerRequest): string | null {
  if (request.orderable) return null;
  if (!request.lines.length) {
    const first = request.blocked[0];
    return first?.reason === 'inactive'
      ? `Menu ${first.name} sedang nonaktif.`
      : `Menu ${first?.name ?? 'pesanan'} belum ada di daftar produk.`;
  }
  const short = request.lines.find((l) => l.shortage > 0);
  return short ? `Stok ${short.name} kurang ${short.shortage} (tersisa ${short.stock}).` : null;
}

/** Search a request by customer name, phone number and menu name, exactly like the order list. */
export const matchesRequestQuery = (request: CustomerRequest, query: string): boolean =>
  matchesTerms([request.customerName, request.customerPhone, ...request.lines.map((l) => l.name), ...request.blocked.map((b) => b.name)], request.customerPhone, query);
