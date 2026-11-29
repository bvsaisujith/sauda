import { z } from 'zod';

/**
 * Where the command came from. Typed text is TOUCH, microphone text is VOICE.
 * The server records this on the audit entry and the proposal; the model never
 * sees or chooses it.
 */
export const agentSourceSchema = z.enum(['TOUCH', 'VOICE']);

export const agentProposeRequestSchema = z.object({
  text: z.string().trim().min(1, 'Say or type a command').max(500),
  source: agentSourceSchema.default('TOUCH'),
});

export const toolChangeSchema = z.object({
  label: z.string().min(1),
  before: z.string(),
  after: z.string(),
});

export const toolPreviewSchema = z.object({
  /** One plain-English line the owner reads before approving. */
  summary: z.string().min(1),
  changes: z.array(toolChangeSchema).optional(),
});

export const proposalStatusSchema = z.enum([
  'pending',
  'committing',
  'committed',
  'failed',
  'expired',
  'cancelled',
]);

export const proposalSchema = z.object({
  id: z.string().min(1),
  tool: z.string().min(1),
  preview: toolPreviewSchema,
  status: proposalStatusSchema,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  result: z.object({ summary: z.string() }).nullable(),
});

export const agentReplySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    message: z.string(),
  }),
  z.object({
    type: z.literal('proposal'),
    proposalId: z.string().min(1),
    tool: z.string().min(1),
    preview: toolPreviewSchema,
    expiresAt: z.iso.datetime(),
  }),
]);

export const proposalEnvelopeSchema = z.object({ proposal: proposalSchema });

export type AgentSource = z.infer<typeof agentSourceSchema>;
export type AgentProposeRequest = z.infer<typeof agentProposeRequestSchema>;
export type ToolChange = z.infer<typeof toolChangeSchema>;
export type ToolPreview = z.infer<typeof toolPreviewSchema>;
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;
export type ProposalDto = z.infer<typeof proposalSchema>;
export type AgentReply = z.infer<typeof agentReplySchema>;
