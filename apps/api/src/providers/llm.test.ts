import { describe, expect, it, vi } from 'vitest';
import {
  createOpenAiCompatibleLlm,
  ProviderProtocolError,
  ProviderTimeoutError,
} from './llm.js';
import type { ProviderHttpError as ProviderHttpErrorType } from './llm.js';

const base = 'https://openrouter.ai/api/v1';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('OpenAI-compatible LLM adapter', () => {
  it('sends chat messages and parses tool calls', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      expect(String(input)).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(init?.method).toBe('POST');
      expect(init?.headers).toMatchObject({
        authorization: 'Bearer secret',
        'content-type': 'application/json',
      });

      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.model).toBe('test-model');
      expect(body.tools).toHaveLength(1);
      expect(body.tool_choice).toBe('auto');

      return jsonResponse({
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: null,
            tool_calls: [{
              id: 'call_1',
              function: { name: 'items.setPrice', arguments: '{"itemId":"r1","price":50}' },
            }],
          },
        }],
      });
    });

    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl,
    });

    const result = await llm.chat({
      messages: [{ role: 'user', content: 'Set rice price to 50' }],
      tools: [{
        name: 'items.setPrice',
        description: 'Set an item price',
        parameters: { type: 'object', properties: {} },
      }],
    });

    expect(result).toEqual({
      content: null,
      toolCalls: [{
        id: 'call_1',
        name: 'items.setPrice',
        arguments: { itemId: 'r1', price: 50 },
      }],
      finishReason: 'tool_calls',
    });
  });

  it('replays assistant tool calls and tool results as the provider expects', async () => {
    let sent: Record<string, unknown> | undefined;

    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async (_input, init) => {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;

        return jsonResponse({
          choices: [{ finish_reason: 'stop', message: { content: 'Done' } }],
        });
      },
    });

    await llm.chat({
      messages: [
        { role: 'system', content: 'You are a shop assistant' },
        { role: 'user', content: 'Set rice price to 60' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call_1', name: 'search_items', arguments: { name: 'rice' } }],
        },
        {
          role: 'tool',
          content: '{"summary":"Found one item: Rice"}',
          toolCallId: 'call_1',
          toolName: 'search_items',
        },
      ],
    });

    const messages = sent?.messages as Array<Record<string, unknown>>;

    expect(messages[2]).toMatchObject({
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'call_1',
        type: 'function',
        function: { name: 'search_items', arguments: '{"name":"rice"}' },
      }],
    });
    expect(messages[3]).toMatchObject({
      role: 'tool',
      tool_call_id: 'call_1',
      name: 'search_items',
    });
  });

  it('marks an arguments string that is not a JSON object as invalid', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async () =>
        jsonResponse({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              tool_calls: [{ id: 'call_1', function: { name: 'set_item_price', arguments: 'rice' } }],
            },
          }],
        }),
    });

    const result = await llm.chat({ messages: [{ role: 'user', content: 'rice 60' }] });

    expect(result.toolCalls[0]?.argumentsInvalid).toBe(true);
  });

  it('rejects an empty choice list', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async () => jsonResponse({ choices: [] }),
    });

    await expect(llm.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toBeInstanceOf(
      ProviderProtocolError,
    );
  });

  it('rejects an answer the provider cut short', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async () =>
        jsonResponse({ choices: [{ finish_reason: 'length', message: { content: '...' } }] }),
    });

    await expect(llm.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'truncated',
    } satisfies Partial<ProviderProtocolError>);
  });

  it('keeps the provider retry hint on a rate limit', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async () =>
        new Response('slow down', { status: 429, headers: { 'retry-after': '12' } }),
    });

    await expect(llm.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      name: 'ProviderHttpError',
      provider: 'llm',
      status: 429,
      retryAfterSeconds: 12,
    } satisfies Partial<ProviderHttpErrorType>);
  });

  it('turns an aborted request into a timeout error', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      timeoutMs: 5,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    });

    await expect(llm.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toBeInstanceOf(
      ProviderTimeoutError,
    );
  });

  it('can omit tool_choice for providers that reject it', async () => {
    let sent: Record<string, unknown> | undefined;

    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      sendToolChoice: false,
      fetchImpl: async (_input, init) => {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;

        return jsonResponse({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] });
      },
    });

    await llm.chat({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ name: 'search_items', description: 'find', parameters: {} }],
    });

    expect(sent).not.toHaveProperty('tool_choice');
  });

  it('turns an unsuccessful provider response into a typed HTTP error', async () => {
    const llm = createOpenAiCompatibleLlm({
      baseUrl: base,
      apiKey: 'secret',
      model: 'test-model',
      fetchImpl: async () => new Response('no credits', { status: 402 }),
    });

    await expect(llm.chat({ messages: [{ role: 'user', content: 'hello' }] })).rejects.toMatchObject({
      name: 'ProviderHttpError',
      provider: 'llm',
      status: 402,
    } satisfies Partial<ProviderHttpErrorType>);
  });
});
