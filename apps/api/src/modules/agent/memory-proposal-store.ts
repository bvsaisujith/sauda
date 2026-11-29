import type {
  AgentUsageStore,
  CreateProposalInput,
  ProposalRecord,
  ProposalStore,
} from './types.js';

/**
 * A store for tests and local runs without Postgres. It implements the same
 * single-winner claim as the Prisma store, so tests exercise the real
 * lifecycle rather than a simplified version.
 */
export function createMemoryProposalStore(): ProposalStore & AgentUsageStore {
  const proposals = new Map<string, ProposalRecord>();
  const counts = new Map<string, number>();
  let sequence = 0;

  const key = (shopId: string, proposalId: string): string => `${shopId}:${proposalId}`;

  const store: ProposalStore & AgentUsageStore = {
    async create(input: CreateProposalInput) {
      sequence += 1;
      const now = new Date();
      const record: ProposalRecord = {
        id: `p${sequence}`,
        shopId: input.shopId,
        ownerId: input.ownerId,
        tool: input.tool,
        args: input.args,
        preview: input.preview,
        status: 'pending',
        version: 1,
        expiresAt: input.expiresAt,
        committedAt: null,
        cancelledAt: null,
        result: null,
        source: input.source,
        createdAt: now,
      };

      proposals.set(key(record.shopId, record.id), record);
      return { ...record };
    },

    async find(shopId, proposalId) {
      const record = proposals.get(key(shopId, proposalId));
      return record ? { ...record } : null;
    },

    async claim(shopId, proposalId, at) {
      const record = proposals.get(key(shopId, proposalId));

      if (!record || record.status !== 'pending' || record.expiresAt <= at) {
        return null;
      }

      record.status = 'committing';
      record.committedAt = at;
      return { ...record };
    },

    async finish(shopId, proposalId, outcome) {
      const record = proposals.get(key(shopId, proposalId));

      if (!record || record.status !== 'committing') {
        return;
      }

      if (outcome.status === 'COMMITTED') {
        record.status = 'committed';
        record.result = outcome.result;
        record.version += 1;
      } else {
        record.status = 'failed';
        record.committedAt = null;
        record.error = outcome.error;
      }
    },

    async cancel(shopId, proposalId, at) {
      const record = proposals.get(key(shopId, proposalId));

      if (!record || (record.status !== 'pending' && record.status !== 'committing')) {
        return null;
      }

      record.status = 'cancelled';
      record.cancelledAt = at;
      record.committedAt = null;
      return { ...record };
    },

    async expireStale(now) {
      for (const record of proposals.values()) {
        if (record.status === 'pending' && record.expiresAt <= now) {
          record.status = 'expired';
        }
      }
    },

    async countSince(shopId, since) {
      let used = 0;
      for (const record of proposals.values()) {
        if (record.shopId === shopId && record.createdAt >= since) {
          used += 1;
        }
      }
      return used;
    },

    async take(shopId, limit) {
      const used = counts.get(shopId) ?? 0;
      counts.set(shopId, used + 1);
      return used < limit;
    },
  };

  return store;
}