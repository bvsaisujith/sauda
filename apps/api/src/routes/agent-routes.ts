import { Router } from 'express';
import { agentProposeRequestSchema, agentReplySchema } from '@sauda/shared';
import { actorOf } from '../middleware/actor.js';
import type { AgentServiceFull } from '../modules/agent/public.js';

/**
 * The voice and typed paths both land here: the request carries the transcript
 * and where it came from, and the reply is either a question or a preview.
 */
export function createAgentRouter(service: AgentServiceFull): Router {
  const router = Router();

  router.post('/propose', async (request, response) => {
    const body = agentProposeRequestSchema.parse(request.body);
    const actor = actorOf(request, body.source);

    const reply = await service.propose(actor, { text: body.text, source: body.source });

    response.json(agentReplySchema.parse(reply));
  });

  return router;
}