import type { PrismaClient } from '../../generated/prisma/client.js';
import type {
  AgentUsageStore,
  CreateProposalInput,
  ProposalRecord,
  ProposalResult,
  ProposalStore,
} from './types.js';

interface ProposalRow {
  id: string;
  shopId: string;
  ownerId: string | null;
  tool: string;
  args: unknown;
  preview: unknown;
  status: string;
  version: number;
  expiresAt: Date;
  committedAt: Date | null;
  cancelledAt: Date | null;
  result: unknown;
  source: string;
  createdAt: Date;
}

function toRecord(row: ProposalRow): ProposalRecord {
  return {
    id: row.id,
    shopId: row.shopId,
    ownerId: row.ownerId ?? '',
    tool: row.tool,
    args: (row.args ?? {}) as ProposalRecord['args'],
    preview: row.preview as ProposalRecord['preview'],
    status: row.status.toLowerCase() as ProposalRecord['status'],
    version: row.version,
    expiresAt: row.expiresAt,
    committedAt: row.committedAt,
    cancelledAt: row.cancelledAt,
    result: (row.result ?? null) as ProposalResult | null,
    error: (row as { error?: string | null }).error ?? null,
    source: row.source as ProposalRecord['source'],
    createdAt: row.createdAt,
  };
}

export function createPrismaProposalStore(client: PrismaClient): ProposalStore & AgentUsageStore {
  return {
    async create(input: CreateProposalInput) {
      const row = await client.proposal.create({
        data: {
          shopId: input.shopId,
          ownerId: input.ownerId,
          tool: input.tool,
          args: input.args as never,
          preview: input.preview as never,
          source: input.source,
          idempotencyKey: input.idempotencyKey,
          expiresAt: input.expiresAt,
        },
      });

      return toRecord(row as unknown as ProposalRow);
    },

    async find(shopId, proposalId) {
      const row = await client.proposal.findFirst({ where: { id: proposalId, shopId } });

      return row ? toRecord(row as unknown as ProposalRow) : null;
    },

    /**
     * One statement moves PENDING to COMMITTING. A concurrent approve finds no
     * PENDING row, so exactly one caller runs the tool.
     */
    async claim(shopId, proposalId, at) {
      const claimed = await client.proposal.updateMany({
        where: {
          id: proposalId,
          shopId,
          status: 'PENDING',
          expiresAt: { gt: at },
        },
        data: { status: 'COMMITTING', committedAt: at },
      });

      if (claimed.count !== 1) {
        return null;
      }

      return this.find(shopId, proposalId);
    },

    async finish(shopId, proposalId, outcome) {
      await client.proposal.updateMany({
        where: { id: proposalId, shopId, status: 'COMMITTING' },
        data:
          outcome.status === 'COMMITTED'
            ? { status: 'COMMITTED', result: outcome.result as never, version: { increment: 1 } }
            : { status: 'FAILED', committedAt: null, error: outcome.error },
      });
    },

    async cancel(shopId, proposalId, at) {
      const cancelled = await client.proposal.updateMany({
        where: {
          id: proposalId,
          shopId,
          status: { in: ['PENDING', 'COMMITTING'] },
        },
        data: { status: 'CANCELLED', cancelledAt: at, committedAt: null },
      });

      if (cancelled.count !== 1) {
        return null;
      }

      return this.find(shopId, proposalId);
    },

    async expireStale(now) {
      await client.proposal.updateMany({
        where: { status: 'PENDING', expiresAt: { lte: now } },
        data: { status: 'EXPIRED' },
      });
    },

    async countSince(shopId, since) {
      return client.proposal.count({ where: { shopId, createdAt: { gte: since } } });
    },

    async take(shopId, limit, now) {
      const since = new Date(now.getTime() - 60 * 60 * 1000);

      const used = await client.proposal.count({
        where: { shopId, createdAt: { gte: since } },
      });

      return used < limit;
    },
  };
}
