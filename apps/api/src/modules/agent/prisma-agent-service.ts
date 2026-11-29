import { db } from '../../db.js';
import { itemsService } from '../items/public.js';
import { stockService } from '../stock/public.js';
import { createDefaultAgentService, type AgentServiceFull } from './agent-service.js';
import { createPrismaProposalStore } from './prisma-proposal-store.js';

let singleton: AgentServiceFull | undefined;

/** One agent service per process, backed by the shared Prisma client. */
export function agentService(): AgentServiceFull {
  if (!singleton) {
    singleton = createDefaultAgentService(createPrismaProposalStore(db()), {
      items: itemsService,
      stock: stockService,
    });
  }

  return singleton;
}