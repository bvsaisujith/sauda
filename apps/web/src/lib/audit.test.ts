import { describe, expect, it } from 'vitest';
import type { AuditEntryDto } from '@sauda/shared';
import { auditDetail, auditLabel, auditSourceLabel } from './audit';

function entry(patch: Partial<AuditEntryDto>): AuditEntryDto {
  return {
    id: 'audit-1',
    ownerId: null,
    source: 'TOUCH',
    operation: 'items.update',
    entityType: 'Item',
    entityId: 'item-1',
    before: null,
    after: null,
    createdAt: '2026-12-02T00:00:00.000Z',
    ...patch,
  };
}

describe('audit labels', () => {
  it('turns known operation codes into plain words', () => {
    expect(auditLabel('bills.payment.add')).toBe('Payment added');
    expect(auditLabel('orders.fulfil')).toBe('Order fulfilled');
  });

  it('has a readable fallback for a new operation', () => {
    expect(auditLabel('items.repack_now')).toBe('Items repack now');
  });

  it('names the source for an owner', () => {
    expect(auditSourceLabel('VOICE')).toBe('Voice');
    expect(auditSourceLabel('TOUCH')).toBe('Manual');
    expect(auditSourceLabel('SYSTEM')).toBe('Sauda');
  });
});

describe('audit details', () => {
  it('shows the payment amount and the paid before and after', () => {
    const detail = auditDetail(
      entry({
        operation: 'bills.payment.add',
        before: { paidPaise: 0 },
        after: { paidPaise: 50000, amountPaise: 50000 },
      }),
    );

    expect(detail).toContain('500.00');
    expect(detail).toContain('Paid');
    expect(detail).toContain('→');
  });

  it('shows a stock receipt and the new on-hand count', () => {
    const detail = auditDetail(
      entry({
        operation: 'stock.receive',
        after: { quantity: 5, onHand: 12 },
      }),
    );

    expect(detail).toBe('Added 5 · now 12 on hand');
  });

  it('shows a price change from the item snapshot', () => {
    const detail = auditDetail(
      entry({
        before: { sellPricePaise: 5000 },
        after: { sellPricePaise: 6000 },
      }),
    );

    expect(detail).toContain('Selling price');
    expect(detail).toContain('50.00');
    expect(detail).toContain('60.00');
  });

  it('stays quiet when it has nothing safe to say', () => {
    expect(auditDetail(entry({ operation: 'bills.reopen' }))).toBeNull();
  });
});
