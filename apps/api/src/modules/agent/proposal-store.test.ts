import { describe, expect, it } from 'vitest';
import { createMemoryProposalStore } from './memory-proposal-store.js';
import type { CreateProposalInput } from './types.js';

const input = (over: Partial<CreateProposalInput> = {}): CreateProposalInput => ({
  shopId: 'shop1',
  ownerId: 'owner1',
  tool: 'set_item_price',
  args: { itemId: 'i1', newPaise: 6000 },
  preview: { summary: 'Rice: ₹50.00 → ₹60.00 per kg' },
  source: 'VOICE',
  idempotencyKey: 'key-1',
  expiresAt: new Date(Date.now() + 60_000),
  ...over,
});

describe('memory proposal store', () => {
  it('lets exactly one of two concurrent approvals claim the proposal', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input());
    const now = new Date();

    const [first, second] = await Promise.all([
      store.claim('shop1', created.id, now),
      store.claim('shop1', created.id, now),
    ]);

    expect([first, second].filter((claim) => claim !== null)).toHaveLength(1);
  });

  it('stores the result so a retry never runs the tool twice', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input());
    const now = new Date();

    await store.claim('shop1', created.id, now);
    await store.finish('shop1', created.id, { status: 'COMMITTED', result: { summary: 'done' } });

    const record = await store.find('shop1', created.id);

    expect(record?.status).toBe('committed');
    expect(record?.result).toEqual({ summary: 'done' });
    expect(record?.version).toBe(2);
  });

  it('keeps a failed attempt failed so it cannot be replayed', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input());

    await store.claim('shop1', created.id, new Date());
    await store.finish('shop1', created.id, { status: 'FAILED', error: 'preview-stale' });

    expect(await store.claim('shop1', created.id, new Date())).toBeNull();
    expect((await store.find('shop1', created.id))?.error).toBe('preview-stale');
  });

  it('expires a preview past its deadline and will not claim it', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input({ expiresAt: new Date(Date.now() - 1_000) }));

    expect(await store.claim('shop1', created.id, new Date())).toBeNull();

    await store.expireStale(new Date());

    expect((await store.find('shop1', created.id))?.status).toBe('expired');
  });

  it('cancels only a preview that is still waiting or being saved', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input());

    const cancelled = await store.cancel('shop1', created.id, new Date());
    expect(cancelled?.status).toBe('cancelled');
    expect(await store.cancel('shop1', created.id, new Date())).toBeNull();
  });

  it('counts proposals per shop for the rate limit', async () => {
    const store = createMemoryProposalStore();

    await store.create(input({ idempotencyKey: 'a' }));
    await store.create(input({ idempotencyKey: 'b' }));
    await store.create(input({ shopId: 'shop2', idempotencyKey: 'c' }));

    const since = new Date(Date.now() - 60 * 60 * 1000);

    expect(await store.countSince('shop1', since)).toBe(2);
    expect(await store.countSince('shop3', since)).toBe(0);
  });

  it('never lets one shop touch another shop preview', async () => {
    const store = createMemoryProposalStore();
    const created = await store.create(input());

    expect(await store.find('shop2', created.id)).toBeNull();
    expect(await store.claim('shop2', created.id, new Date())).toBeNull();
    expect(await store.cancel('shop2', created.id, new Date())).toBeNull();
  });
});