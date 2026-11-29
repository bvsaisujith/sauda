/**
 * Conformance check for one OpenAI-compatible provider and model pair.
 *
 * "OpenAI-compatible" is not identical behaviour: providers differ in tool
 * calling, limits and error shapes. Run this after changing LLM_* values.
 *
 *   npm run llm:check -w @sauda/api
 */
import { env } from '../src/config.js';
import { createOpenAiCompatibleLlm, ProviderHttpError } from '../src/providers/llm.js';
import type { ChatToolDefinition } from '@sauda/shared';

const TOOLS: ChatToolDefinition[] = [
  {
    name: 'search_items',
    description: 'Find items in this shop by name.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_stock',
    description: 'Report the stock on hand for one item.',
    parameters: {
      type: 'object',
      properties: { itemId: { type: 'string' } },
      required: ['itemId'],
      additionalProperties: false,
    },
  },
];

interface Check {
  name: string;
  run: () => Promise<string | null>;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function main(): Promise<void> {
  if (!env.LLM_API_KEY || !env.LLM_MODEL) {
    console.error('Set LLM_API_KEY and LLM_MODEL first.');
    process.exitCode = 1;
    return;
  }

  const llm = createOpenAiCompatibleLlm({
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    timeoutMs: env.LLM_TIMEOUT_MS,
    sendToolChoice: env.LLM_SEND_TOOL_CHOICE,
  });

  const checks: Check[] = [
    {
      name: 'plain text reply',
      async run() {
        const reply = await llm.chat({
          messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
          temperature: 0,
        });
        assert(reply.toolCalls.length === 0, 'expected no tool call');
        assert((reply.content ?? '').toLowerCase().includes('ready'), 'reply did not contain "ready"');
        return null;
      },
    },
    {
      name: 'tool call with valid JSON arguments',
      async run() {
        const reply = await llm.chat({
          messages: [{ role: 'user', content: 'What is the stock of item i1?' }],
          tools: TOOLS,
          temperature: 0,
        });
        assert(reply.toolCalls.length === 1, 'expected exactly one tool call');
        const [call] = reply.toolCalls;
        assert(call?.name === 'get_stock', `expected get_stock, got ${call?.name}`);
        assert(call?.argumentsInvalid !== true, 'arguments were not a JSON object');
        assert(typeof call?.arguments.itemId === 'string', 'itemId was missing');
        return null;
      },
    },
    {
      name: 'tool result replay',
      async run() {
        const first = await llm.chat({
          messages: [{ role: 'user', content: 'What is the stock of item i1?' }],
          tools: TOOLS,
          temperature: 0,
        });
        const [call] = first.toolCalls;
        assert(call !== undefined, 'no tool call to replay');

        const second = await llm.chat({
          messages: [
            { role: 'user', content: 'What is the stock of item i1?' },
            {
              role: 'assistant',
              content: '',
              toolCalls: [call],
            },
            {
              role: 'tool',
              content: JSON.stringify({ itemId: 'i1', name: 'Rice', onHand: 12, unit: 'kg' }),
              toolCallId: call.id,
              toolName: call.name,
            },
          ],
          tools: TOOLS,
          temperature: 0,
        });

        assert(second.toolCalls.length === 0, 'expected a final text answer');
        assert((second.content ?? '').includes('12'), 'answer did not use the tool result');
        return null;
      },
    },
    {
      name: 'refuses to invent an item id',
      async run() {
        const reply = await llm.chat({
          messages: [{ role: 'user', content: 'Change the price of the thing to 60.' }],
          tools: TOOLS,
          temperature: 0,
        });
        assert(reply.toolCalls.length === 0, 'called a tool without an item');
        assert((reply.content ?? '').trim().length > 0, 'gave no question back');
        return null;
      },
    },
    {
      name: 'unicode survives the round trip',
      async run() {
        const reply = await llm.chat({
          messages: [
            { role: 'user', content: 'Say exactly: ₹60 per kg → done' },
          ],
          temperature: 0,
        });
        assert((reply.content ?? '').includes('₹'), 'rupee sign was lost');
        assert((reply.content ?? '').includes('→'), 'arrow was lost');
        return null;
      },
    },
  ];

  let failed = 0;

  console.log(`Provider ${env.LLM_BASE_URL}`);
  console.log(`Model    ${env.LLM_MODEL}`);
  console.log('');

  for (const check of checks) {
    const startedAt = Date.now();

    try {
      await check.run();
      console.log(`PASS  ${check.name}  (${Date.now() - startedAt} ms)`);
    } catch (error) {
      failed += 1;
      const detail =
        error instanceof ProviderHttpError
          ? `HTTP ${error.status}`
          : error instanceof Error
            ? error.message
            : 'unknown error';
      console.log(`FAIL  ${check.name}  ${detail}`);
    }
  }

  console.log('');

  if (failed > 0) {
    console.error(`${failed} of ${checks.length} checks failed. Do not ship this provider pair.`);
    process.exitCode = 1;
    return;
  }

  console.log(`All ${checks.length} checks passed.`);
}

void main();