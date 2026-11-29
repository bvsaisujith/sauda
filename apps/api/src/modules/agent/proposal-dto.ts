import type { ProposalStatus, ToolPreview } from '@sauda/shared';
import type { ProposalRecord, StoredArgs } from './types.js';

/** The state a proposal is rendered from. Dates are ISO strings at the edge. */
export interface ProposalDtoShape {
  id: string;
  tool: string;
  preview: ToolPreview;
  status: ProposalStatus;
  expiresAt: string;
  createdAt: string;
  result: { summary: string } | null;
}

export function toProposalDto(record: ProposalRecord): ProposalDtoShape {
  return {
    id: record.id,
    tool: record.tool,
    preview: record.preview,
    status: record.status.toLowerCase() as ProposalStatus,
    expiresAt: record.expiresAt.toISOString(),
    createdAt: record.createdAt.toISOString(),
    result:
      record.result === null
        ? null
        : {
            summary:
              typeof record.result.summary === 'string'
                ? record.result.summary
                : 'Done',
          },
  };
}

export type StoredArgsOf = StoredArgs;