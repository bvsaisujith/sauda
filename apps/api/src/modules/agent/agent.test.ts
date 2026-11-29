import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatResponse, ChatToolCall, ItemInput, ItemUpdate } from '@sauda/shared';
import { AgentError } from './agent-errors.js';
import { createAgentServiceWithLoop, type AgentServiceFull } from './agent-service.js';
import { createMemoryProposalStore } from './memory-proposal-store.js';
import { createTools } from './registry.js';
import { createItemsService, type ItemStore } from '../items/public.js';
import { createStockService, type StockStore } from '../stock/public.js';
import type { ItemRecord } from '../items/types.js';

const ACTOR = { shopId: 'shop1', ownerId: 'owner1', source: 'VOICE' as const };

/**
 * The agent reads LLM_* through the config module. Tests swap the module for a
 * stub so a missing key or a small call budget can be simulated.
 */
const config = vi.hoisted(() => ({
  env: {
    LLM_API_KEY: 'key',
    LLM_MODEL: 'test-model',
    AGENT_RATE_LIMIT_PER_HOUR: 60,
    AGENT_PROPOSAL_TTL_MS: 300_000,
    AGENT_MAX_MODEL_CALLS: 2,
    AGENT_MAX_TEXT_CHARS: 500,
  },
}));

vi.mock('../../config.js', () => config);

function item(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: 'i1',
    name: 'Rice',
    baseUnit: 'kg',
    sellPricePaise: 5000,
    buyPricePaise: 4000,
    reorderLevel: 0,
    gstRate: 0,
    hsnCode: null,
    archivedAt: null,
    ...overrides,
  };
}

function itemStore(seed: ItemRecord[] = [item()]): ItemStore & { records: ItemRecord[] } {
  const records = seed.map((record) => ({ ...record }));

  return {
    records,
    async list(shopId, options) {
      void shopId;
      void options;
      return records.map((record) => ({ ...record }));
    },
    async find(_shopId, itemId) {
      const found = records.find((record) => record.id === itemId);
      return found ? { ...found } : null;
    },
    async create(_shopId, input: ItemInput) {
      const record = item({ id: `i${records.length + 1}`, name: input.name });
      records.push(record);
      return { ...record };
    },
    async update(_shopId, itemId, patch: ItemUpdate) {
      const record = records.find((entry) => entry.id === itemId);
      if (!record) {
        throw new AgentError('item-not-found', 'missing');
      }
      Object.assign(record, patch);
      return { ...record };
    },
    async archive(_shopId, itemId, at) {
      const record = records.find((entry) => entry.id === itemId);
      if (record) {
        record.archivedAt = at;
      }
    },
    async recordAudit(entry) {
      void entry;
    },
  };
}

function stockStore(onHand: number): StockStore & { movements: number } {
  const store = {
    movements: 0,
    async receive() {
      store.movements += 1;
      return {
        id: `m${store.movements}`,
        itemId: 'i1',
        type: 'RECEIPT' as const,
        quantity: 5,
        unitCostPaise: 4200,
        note: null,
        createdAt: new Date(),
      };
    },
    async adjust() {
      throw new Error('not used');
    },
    async onHand() {
      return onHand;
    },
    async onHandByShop() {
      return new Map<string, number>([['i1', onHand]]);
    },
    async listMovements() {
      return [];
    },
    async recordAudit(entry) {
      void entry;
    },
  };

  return store;
}

interface HarnessOptions {
  replies: Array<Partial<ChatResponse> | Error>;
  store?: ReturnType<typeof itemStore>;
  onHand?: number;
}

/** Builds the agent with the real tools and fake stores. */
function harness(options: HarnessOptions): {
  service: AgentServiceFull;
  store: ReturnType<typeof itemStore>;
  stock: ReturnType<typeof stockStore>;
  chat: ReturnType<typeof vi.fn>;
} {
  const store = options.store ?? itemStore();
  const stock = stockStore(options.onHand ?? 10);
  const items = createItemsService(store);
  const stockService = createStockService(stock, items);
  const replies = [...options.replies];

  const chat = vi.fn(async (_messages: ChatMessage[]) => {
    const next = replies.shift();

    if (!next) {
      throw new Error('the loop asked for more model calls than the test provided');
    }
    if (next instanceof Error) {
      throw next;
    }

    return { content: null, toolCalls: [], finishReason: 'stop', ...next } as ChatResponse;
  });

  const service = createAgentServiceWithLoop({
    store: createMemoryProposalStore(),
    tools: createTools({ items, stock: stockService }),
    usage: { async take() { return true; } },
    chat,
  });

  return { service, store, stock, chat };
}

function call(name: string, args: Record<string, unknown>, id = 'call_1'): ChatToolCall {
  return { id, name, arguments: args };
}

describe('agent tool registry', () => {
  it('exposes draft-7 schemas without the $schema key', () => {
    const { store } = harness({ replies: [] });
    const tools = createTools({
      items: createItemsService(store),
      stock: createStockService(stockStore(1), createItemsService(store)),
    });
    const price = tools.find((tool) => tool.definition.name === 'set_item_price');

    expect(price?.definition.parameters).toMatchObject({ type: 'object' });
    expect(price?.definition.parameters).not.toHaveProperty('$schema');
  });

  it('refuses an unknown tool name', async () => {
    const { findTool } = await import('./registry.js');
    const tools = createTools({
      items: createItemsService(itemStore()),
      stock: createStockService(stockStore(1), createItemsService(itemStore())),
    });

    expect(() => findTool(tools, 'delete_everything')).toThrow(AgentError);
  });
});

describe('agent loop', () => {
  beforeEach(() => {
    config.env.LLM_API_KEY = 'key';
    config.env.AGENT_MAX_MODEL_CALLS = 2;
  });

  it('turns a price command into a preview and never writes during propose', async () => {
    const { service, store } = harness({
      replies: [
        {
          finishReason: 'tool_calls',
          toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 60 })],
        },
      ],
    });

    const reply = await service.propose(ACTOR, { text: 'set rice price to 60', source: 'VOICE' });

    expect(reply.type).toBe('proposal');
    if (reply.type !== 'proposal') {
      return;
    }
    expect(reply.preview.summary).toContain('₹50.00 → ₹60.00');
    expect(store.records[0]?.sellPricePaise).toBe(5000);
  });

  it('commits once, then returns the stored result on a second approve', async () => {
    const { service, store } = harness({
      replies: [
        {
          finishReason: 'tool_calls',
          toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 60 })],
        },
      ],
    });

    const reply = await service.propose(ACTOR, { text: 'rice 60', source: 'TOUCH' });

    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    const first = await service.commit(ACTOR, reply.proposalId);
    const second = await service.commit(ACTOR, reply.proposalId);

    expect(first.status).toBe('committed');
    expect(second.status).toBe('committed');
    expect(second.result?.summary).toContain('₹60.00');
    expect(store.records[0]?.sellPricePaise).toBe(6000);
  });

  it('refuses to overwrite a price that changed after the preview', async () => {
    const { service, store } = harness({
      replies: [
        {
          finishReason: 'tool_calls',
          toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 60 })],
        },
      ],
    });

    const reply = await service.propose(ACTOR, { text: 'rice 60', source: 'TOUCH' });

    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    store.records[0]!.sellPricePaise = 5500;

    await expect(service.commit(ACTOR, reply.proposalId)).rejects.toMatchObject({
      code: 'preview-stale',
    });

    const stored = await service.get(ACTOR, reply.proposalId);
    expect(stored.status).toBe('failed');
    expect(store.records[0]?.sellPricePaise).toBe(5500);
  });

  it('runs a read tool first and then the write in the same turn budget', async () => {
    const { service, chat } = harness({
      store: itemStore([item({ id: 'i1', name: 'Rice' }), item({ id: 'i2', name: 'Rice bran' })]),
      replies: [
        { finishReason: 'tool_calls', toolCalls: [call('search_items', { name: 'rice' })] },
        {
          finishReason: 'tool_calls',
          toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 62 })],
        },
      ],
    });

    const reply = await service.propose(ACTOR, { text: 'rice price 62', source: 'VOICE' });

    expect(reply.type).toBe('proposal');

    // The model can only pick the right id if the read result carries it.
    const secondTurn = chat.mock.calls[1]?.[0] ?? [];
    const toolResult = secondTurn.find((message) => message.role === 'tool');

    expect(toolResult?.content).toContain('i1');
  });

  it('asks instead of guessing when the model wants no tool', async () => {
    const { service } = harness({
      replies: [{ finishReason: 'stop', content: 'Which item did you mean?' }],
    });

    const reply = await service.propose(ACTOR, { text: 'the other one', source: 'VOICE' });

    expect(reply).toEqual({ type: 'message', message: 'Which item did you mean?' });
  });

  it('refuses two writes at once', async () => {
    const { service } = harness({
      replies: [
        {
          finishReason: 'tool_calls',
          toolCalls: [
            call('set_item_price', { itemId: 'i1', priceRupees: 60 }, 'a'),
            call('receive_stock', { itemId: 'i1', quantity: 5 }, 'b'),
          ],
        },
      ],
    });

    await expect(
      service.propose(ACTOR, { text: 'price 60 and add 5 kg', source: 'VOICE' }),
    ).resolves.toEqual({ type: 'message', message: 'Please give me one change at a time.' });
  });

  it('reports an unconfigured assistant as unavailable instead of crashing', async () => {
    config.env.LLM_API_KEY = undefined;
    const { service } = harness({ replies: [] });

    await expect(
      service.createProposal(ACTOR, {
        tool: 'set_item_price',
        args: {},
        preview: { summary: 'x' },
      }),
    ).rejects.toMatchObject({ code: 'agent-unavailable', status: 503 });
  });

  it('stops a read-only answer from looping forever', async () => {
    const { service } = harness({
      replies: [
        { finishReason: 'tool_calls', toolCalls: [call('search_items', { name: 'ri' })] },
        { finishReason: 'tool_calls', toolCalls: [call('search_items', { name: 'rice' })] },
      ],
    });

    await expect(
      service.propose(ACTOR, { text: 'what rice do I have', source: 'VOICE' }),
    ).resolves.toEqual({
      type: 'message',
      message: 'I could not finish that. Please say it again with one detail at a time.',
    });
  });
});

describe('proposal lifecycle', () => {
  function serviceWith(replies: Array<Partial<ChatResponse>>): AgentServiceFull {
    return harness({ replies, onHand: 10 }).service;
  }

  it('cancels a pending preview and refuses to commit it afterwards', async () => {
    const service = serviceWith([
      {
        finishReason: 'tool_calls',
        toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 60 })],
      },
    ]);

    const reply = await service.propose(ACTOR, { text: 'rice 60', source: 'TOUCH' });

    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    const cancelled = await service.cancel(ACTOR, reply.proposalId);
    expect(cancelled.status).toBe('cancelled');

    await expect(service.commit(ACTOR, reply.proposalId)).rejects.toMatchObject({
      code: 'proposal-cancelled',
    });
  });

  it('will not let one shop read another shop preview', async () => {
    const service = serviceWith([
      {
        finishReason: 'tool_calls',
        toolCalls: [call('set_item_price', { itemId: 'i1', priceRupees: 60 })],
      },
    ]);

    const reply = await service.propose(ACTOR, { text: 'rice 60', source: 'TOUCH' });

    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    await expect(
      service.get({ ...ACTOR, shopId: 'shop2' }, reply.proposalId),
    ).rejects.toMatchObject({ code: 'proposal-not-found' });
  });

  it('sends a stock receipt and commits the movement once', async () => {
    const { service } = harness({
      onHand: 10,
      replies: [
        {
          finishReason: 'tool_calls',
          toolCalls: [call('receive_stock', { itemId: 'i1', quantity: 5, unitCostRupees: 42 })],
        },
      ],
    });

    const reply = await service.propose(ACTOR, { text: '5 kg rice arrived at 42', source: 'VOICE' });

    if (reply.type !== 'proposal') {
      throw new Error('expected a proposal');
    }

    expect(reply.preview.summary).toContain('10 → 15 kg');

    const committed = await service.commit(ACTOR, reply.proposalId);
    expect(committed.status).toBe('committed');
  });
});