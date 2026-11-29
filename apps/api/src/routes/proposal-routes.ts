import { Router } from 'express';
import { proposalEnvelopeSchema } from '@sauda/shared';
import { actorOf } from '../middleware/actor.js';
import type { AgentServiceFull } from '../modules/agent/public.js';

/**
 * Approve, inspect and cancel a preview. These routes are the only way a
 * proposed change reaches the database, and they never call the model.
 */
export function createProposalRouter(service: AgentServiceFull): Router {
  const router = Router();

  router.get('/:proposalId', async (request, response) => {
    const actor = actorOf(request);
    const proposal = await service.get(actor, request.params.proposalId);
    response.json(proposalEnvelopeSchema.parse({ proposal }));
  });

  router.post('/:proposalId/commit', async (request, response) => {
    const actor = actorOf(request);
    const proposal = await service.commit(actor, request.params.proposalId);
    response.json(proposalEnvelopeSchema.parse({ proposal }));
  });

  router.post('/:proposalId/cancel', async (request, response) => {
    const actor = actorOf(request);
    const proposal = await service.cancel(actor, request.params.proposalId);
    response.json(proposalEnvelopeSchema.parse({ proposal }));
  });

  return router;
}