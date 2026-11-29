import { randomUUID } from 'node:crypto';
import type {
  ChatMessage,
  ChatResponse,
  ChatToolDefinition,
  ProposalDto,
  ToolPreview,
} from '@sauda/shared';
import { env } from '../../config.js';
import { AgentError } from './agent-errors.js';
import { toProposalDto } from './proposal-dto.js';
import { findTool } from './registry.js';
import type { Tool } from './tool-types.js';
import type {
  AgentUsageStore,
  ProposalRecord,
  ProposalStore,
  StoredArgs,
  ToolActor,
} from './types.js';

export interface CreateProposalCommand {
  tool: string;
  args: StoredArgs;
  preview: ToolPreview;
}

export interface AgentService {
  createProposal(actor: ToolActor, command: CreateProposalCommand): Promise<ProposalDto>;
  get(actor: ToolActor, proposalId: string): Promise<ProposalDto>;
  commit(actor: ToolActor, proposalId: string): Promise<ProposalDto>;
  cancel(actor: ToolActor, proposalId: string): Promise<ProposalDto>;
}

export interface AgentServices {
  store: ProposalStore;
  usage: AgentUsageStore;
  tools: readonly Tool[];
  /**
   * Sends the running conversation and returns the provider's answer. It is
   * injectable so the loop can be tested without a network call.
   */
  chat(
    messages: ChatMessage[],
    tools: readonly ChatToolDefinition[],
  ): Promise<ChatResponse>;
}

function assertConfigured(): void {
  if (!env.LLM_API_KEY || !env.LLM_MODEL) {
    throw new AgentError(
      'agent-unavailable',
      'The assistant is not configured yet. Set LLM_API_KEY and LLM_MODEL.',
    );
  }
}

export function createAgentService({ store, usage, tools }: AgentServices): AgentService {
  async function require(actor: ToolActor, proposalId: string): Promise<ProposalRecord> {
    const record = await store.find(actor.shopId, proposalId);

    if (!record) {
      throw new AgentError('proposal-not-found', 'That preview does not exist any more');
    }

    return record;
  }

  function expired(record: ProposalRecord): boolean {
    return record.status === 'pending' && record.expiresAt <= new Date();
  }

  return {
    async createProposal(actor, command) {
      assertConfigured();
      void findTool(tools, command.tool); // fails fast on an unknown tool name

      const allowed = await usage.take(actor.shopId, env.AGENT_RATE_LIMIT_PER_HOUR, new Date());

      if (!allowed) {
        throw new AgentError(
          'rate-limited',
          'Too many commands in a short time. Please wait a minute.',
          60,
        );
      }

      const record = await store.create({
        shopId: actor.shopId,
        ownerId: actor.ownerId,
        tool: command.tool,
        args: command.args,
        preview: command.preview,
        source: actor.source,
        idempotencyKey: randomUUID(),
        expiresAt: new Date(Date.now() + env.AGENT_PROPOSAL_TTL_MS),
      });

      return toProposalDto(record);
    },

    async get(actor, proposalId) {
      const record = await require(actor, proposalId);

      if (expired(record)) {
        throw new AgentError('proposal-expired', 'That preview expired. Please say it again.');
      }

      return toProposalDto(record);
    },

    async commit(actor, proposalId) {
      assertConfigured();
      await require(actor, proposalId);

      const claimed = await store.claim(actor.shopId, proposalId, new Date());

      if (!claimed) {
        const current = await require(actor, proposalId);

        // A retry after a crash must return the stored result instead of
        // running the tool a second time.
        if (current.status === 'committed') {
          return toProposalDto(current);
        }
        if (current.status === 'failed') {
          throw new AgentError('proposal-failed', current.error ?? 'That change could not be saved');
        }
        if (current.status === 'cancelled') {
          throw new AgentError('proposal-cancelled', 'That preview was cancelled');
        }
        if (current.status === 'expired') {
          throw new AgentError('proposal-expired', 'That preview expired. Please say it again.');
        }

        throw new AgentError('proposal-unavailable', 'That preview is already being saved');
      }

      try {
        const summary = await findTool(tools, claimed.tool).commit(actor, claimed.args);

        await store.finish(actor.shopId, claimed.id, {
          status: 'COMMITTED',
          result: { summary },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'That change could not be saved';

        await store.finish(actor.shopId, claimed.id, { status: 'FAILED', error: message });
        throw error;
      }

      return toProposalDto(await require(actor, proposalId));
    },

    async cancel(actor, proposalId) {
      const record = await require(actor, proposalId);
      const cancelled = await store.cancel(actor.shopId, proposalId, new Date());

      if (!cancelled) {
        throw new AgentError(
          'proposal-unavailable',
          `A ${record.status} preview cannot be cancelled`,
        );
      }

      return toProposalDto(cancelled);
    },
  };
}