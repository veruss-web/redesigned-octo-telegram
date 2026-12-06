import type { ReactNode } from 'react';
import { PAYMENT_LABEL, PAYMENT_TONE, STATUS_LABEL, STATUS_TONE, type Tone } from '@/lib/order-status';
import type { OrderStatus, PaymentStatus } from '@/lib/types';

/** A small status pill. Colour is never the only signal: the label is always there. */
export function Badge({ tone, children, dot = true }: { tone: Tone; children: ReactNode; dot?: boolean }) {
  return <span className={`kh-badge kh-badge--${tone}`}>{dot && <i aria-hidden="true" />}{children}</span>;
}

export const StatusBadge = ({ status }: { status: OrderStatus }) => <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
export const PaymentBadge = ({ status }: { status: PaymentStatus }) => <Badge tone={PAYMENT_TONE[status]}>{PAYMENT_LABEL[status]}</Badge>;
