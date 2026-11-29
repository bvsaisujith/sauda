import type { ProposalStatus, ToolPreview } from '@sauda/shared';

export type AgentSource = 'TOUCH' | 'VOICE' | 'SYSTEM';

/**
 * The actor a tool receives. It is structurally compatible with the actor
 * types of items, stock, parties, orders and bills, so one object can be
 * passed to any module without the agent importing their types.
 */
export interface ToolActor {
  shopId: string;
  ownerId: string;
  source: AgentSource;
}

/** Stored, validated tool arguments. The model never writes this directly. */
export type StoredArgs = Record<string, unknown>;

export interface ProposalResult {
  summary: string;
  [key: string]: unknown;
}

export interface ProposalRecord {
  id: string;
  shopId: string;
  ownerId: string | null;
  tool: string;
  args: StoredArgs;
  preview: ToolPreview;
  status: ProposalStatus;
  version: number;
  expiresAt: Date;
  committedAt: Date | null;
  cancelledAt: Date | null;
  result: ProposalResult | null;
  error?: string | null;
  source: AgentSource;
  createdAt: Date;
}

export interface CreateProposalInput {
  shopId: string;
  ownerId: string;
  tool: string;
  args: StoredArgs;
  preview: ToolPreview;
  source: AgentSource;
  idempotencyKey: string;
  expiresAt: Date;
}

/**
 * A store owns proposal state transitions. `claim` and `finish` are the only
 * places that move a proposal to COMMITTED or FAILED, and claim is a single
 * atomic statement, so two taps cannot both run the tool.
 */
export interface ProposalStore {
  create(input: CreateProposalInput): Promise<ProposalRecord>;
  find(shopId: string, proposalId: string): Promise<ProposalRecord | null>;
  claim(shopId: string, proposalId: string, at: Date): Promise<ProposalRecord | null>;
  finish(
    shopId: string,
    proposalId: string,
    outcome: { status: 'COMMITTED'; result: ProposalResult } | { status: 'FAILED'; error: string },
  ): Promise<void>;
  cancel(shopId: string, proposalId: string, at: Date): Promise<ProposalRecord | null>;
  expireStale(now: Date): Promise<void>;
  /** Proposals created since `since`; the rate limit reads this. */
  countSince(shopId: string, since: Date): Promise<number>;
}

export interface AgentUsageStore {
  /** Counts one model call for the shop and reports whether it is allowed. */
  take(shopId: string, limit: number, now: Date): Promise<boolean>;
}