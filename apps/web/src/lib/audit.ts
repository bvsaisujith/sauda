import type { AuditEntryDto } from '@sauda/shared';
import { formatQuantity, formatRupees } from './money';

const OPERATION_LABELS: Record<string, string> = {
  'auth.signup': 'Shop account created',
  'auth.signin.failed': 'Sign-in failed',
  'items.create': 'Item added',
  'items.update': 'Item changed',
  'items.archive': 'Item removed',
  'stock.receive': 'Stock in',
  'stock.adjust': 'Stock adjusted',
  'parties.create': 'Party added',
  'parties.update': 'Party changed',
  'parties.archive': 'Party removed',
  'orders.create': 'Order created',
  'orders.update': 'Order changed',
  'orders.fulfil': 'Order fulfilled',
  'orders.delete': 'Order deleted',
  'bills.create': 'Bill created',
  'bills.payment.add': 'Payment added',
  'bills.payment.update': 'Payment changed',
  'bills.payment.delete': 'Payment deleted',
  'bills.reopen': 'Bill reopened',
  'bills.update-total': 'Bill total changed',
  'bills.update-party': 'Bill party changed',
  'bills.delete': 'Bill deleted',
};

export function auditLabel(operation: string): string {
  const known = OPERATION_LABELS[operation];

  if (known !== undefined) {
    return known;
  }

  const words = operation.split(/[._-]+/).filter(Boolean).join(' ');
  return words === '' ? operation : words.charAt(0).toUpperCase() + words.slice(1);
}

export function auditSourceLabel(source: AuditEntryDto['source']): string {
  if (source === 'VOICE') {
    return 'Voice';
  }

  if (source === 'TOUCH') {
    return 'Manual';
  }

  return 'Sauda';
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberAt(source: Record<string, unknown> | null, key: string): number | null {
  const value = source?.[key];
  return typeof value === 'number' ? value : null;
}

function textAt(source: Record<string, unknown> | null, key: string): string | null {
  const value = source?.[key];
  return typeof value === 'string' ? value : null;
}

function paidChange(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string | null {
  const beforePaid = numberAt(before, 'paidPaise');
  const afterPaid = numberAt(after, 'paidPaise');

  if (beforePaid === null || afterPaid === null) {
    return null;
  }

  return `Paid ${formatRupees(beforePaid)} → ${formatRupees(afterPaid)}`;
}

/**
 * A short, owner-readable line for the common audit entries. Unknown entries
 * fall back to just the label, so a new operation never breaks History.
 */
export function auditDetail(entry: AuditEntryDto): string | null {
  const before = recordOf(entry.before);
  const after = recordOf(entry.after);

  if (entry.operation === 'bills.payment.add' || entry.operation === 'bills.payment.update') {
    const amount = numberAt(after, 'amountPaise');
    const paid = paidChange(before, after);
    const head = amount === null ? null : `${formatRupees(amount)} payment`;
    return [head, paid].filter((part) => part !== null).join(' · ') || null;
  }

  if (entry.operation === 'bills.payment.delete') {
    const amount = numberAt(before, 'amountPaise');
    const paid = paidChange(before, after);
    const head = amount === null ? null : `${formatRupees(amount)} payment removed`;
    return [head, paid].filter((part) => part !== null).join(' · ') || null;
  }

  if (entry.operation === 'bills.update-total') {
    const oldTotal = numberAt(before, 'totalPaise');
    const newTotal = numberAt(after, 'totalPaise');
    return oldTotal === null || newTotal === null
      ? null
      : `Total ${formatRupees(oldTotal)} → ${formatRupees(newTotal)}`;
  }

  if (entry.operation === 'orders.fulfil') {
    const billNumber = textAt(after, 'billNumber');
    return billNumber === null ? 'Stock and bill updated.' : `Bill ${billNumber} created and stock updated.`;
  }

  if (entry.operation === 'stock.receive') {
    const quantity = numberAt(after, 'quantity');
    const onHand = numberAt(after, 'onHand');
    return quantity === null || onHand === null
      ? null
      : `Added ${formatQuantity(quantity)} · now ${formatQuantity(onHand)} on hand`;
  }

  if (entry.operation === 'stock.adjust') {
    const delta = numberAt(after, 'delta');
    const onHand = numberAt(after, 'onHand');
    const reason = textAt(after, 'reason');
    const head =
      delta === null || onHand === null
        ? null
        : `${delta > 0 ? '+' : ''}${formatQuantity(delta)} · now ${formatQuantity(onHand)} on hand`;
    return [head, reason].filter((part) => part !== null).join(' · ') || null;
  }

  if (entry.operation === 'items.update') {
    const oldSell = numberAt(before, 'sellPricePaise');
    const newSell = numberAt(after, 'sellPricePaise');

    if (oldSell !== null && newSell !== null && oldSell !== newSell) {
      return `Selling price ${formatRupees(oldSell)} → ${formatRupees(newSell)}`;
    }

    const oldBuy = numberAt(before, 'buyPricePaise');
    const newBuy = numberAt(after, 'buyPricePaise');

    if (oldBuy !== null && newBuy !== null && oldBuy !== newBuy) {
      return `Buying price ${formatRupees(oldBuy)} → ${formatRupees(newBuy)}`;
    }

    const oldName = textAt(before, 'name');
    const newName = textAt(after, 'name');

    if (oldName !== null && newName !== null && oldName !== newName) {
      return `Name ${oldName} → ${newName}`;
    }
  }

  return null;
}
