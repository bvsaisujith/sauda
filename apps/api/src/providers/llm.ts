import { chatResponseSchema, type ChatResponse } from '@sauda/shared';
import type { ChatRequest, LlmProvider } from './types.js';

export interface OpenAiCompatibleLlmOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Defaults to true. Set false for providers that reject tool_choice. */
  sendToolChoice?: boolean;
  logger?: Pick<Console, 'info' | 'warn'>;
}

function chatCompletionsUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  return `${normalized}/chat/completions`;
}

function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null) {
    return undefined;
  }

  const seconds = Number(header.trim());
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly provider: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    provider: string,
    status: number,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
    this.provider = provider;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The provider accepted the call but did not answer before our deadline. */
export class ProviderTimeoutError extends Error {
  readonly provider: string;
  readonly timeoutMs: number;

  constructor(provider: string, timeoutMs: number) {
    super(`The ${provider.toUpperCase()} provider timed out after ${timeoutMs} ms`);
    this.name = 'ProviderTimeoutError';
    this.provider = provider;
    this.timeoutMs = timeoutMs;
  }
}

export type ProviderProtocolCode = 'empty-response' | 'truncated' | 'invalid-response';

/** The provider answered, but not with a shape the loop can use. */
export class ProviderProtocolError extends Error {
  readonly provider: string;
  readonly code: ProviderProtocolCode;

  constructor(provider: string, code: ProviderProtocolCode, message: string) {
    super(message);
    this.name = 'ProviderProtocolError';
    this.provider = provider;
    this.code = code;
  }
}

interface ProviderToolCall {
  id: string;
  function: { name: string; arguments: string };
}

interface ProviderPayload {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      tool_calls?: ProviderToolCall[];
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function messageBody(message: ChatRequest['messages'][number]): Record<string, unknown> {
  const toolCalls = message.toolCalls ?? [];
  const base: Record<string, unknown> = {
    role: message.role,
    content: message.role === 'assistant' && toolCalls.length > 0 && message.content === ''
      ? null
      : message.content,
  };

  if (message.toolCallId !== undefined) {
    base.tool_call_id = message.toolCallId;
  }
  if (message.toolName !== undefined) {
    base.name = message.toolName;
  }
  if (toolCalls.length > 0) {
    base.tool_calls = toolCalls.map((call) => ({
      id: call.id,
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }));
  }

  return base;
}

export function createOpenAiCompatibleLlm(options: OpenAiCompatibleLlmOptions): LlmProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const sendToolChoice = options.sendToolChoice ?? true;

  return {
    name: 'openai-compatible',

    async chat(request: ChatRequest): Promise<ChatResponse> {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const startedAt = Date.now();

      try {
        const response = await fetchImpl(chatCompletionsUrl(options.baseUrl), {
          method: 'POST',
          signal: controller.signal,
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            messages: request.messages.map(messageBody),
            ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
            ...(request.tools === undefined
              ? {}
              : {
                  tools: request.tools.map((tool) => ({
                    type: 'function',
                    function: {
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.parameters,
                    },
                  })),
                  ...(sendToolChoice ? { tool_choice: 'auto' } : {}),
                }),
          }),
        });

        if (!response.ok) {
          throw new ProviderHttpError(
            'llm',
            response.status,
            `LLM provider returned HTTP ${response.status}`,
            retryAfterSeconds(response.headers.get('retry-after')),
          );
        }

        const payload = (await response.json()) as ProviderPayload;
        const choice = payload.choices?.[0];

        if (!choice) {
          throw new ProviderProtocolError(
            'llm',
            'empty-response',
            'The LLM provider returned no choices',
          );
        }

        if (choice.finish_reason === 'length') {
          throw new ProviderProtocolError(
            'llm',
            'truncated',
            'The LLM provider stopped because the answer was too long',
          );
        }

        const rawCalls = choice.message?.tool_calls ?? [];
        const toolCalls = rawCalls.map((call) => {
          let argumentsValue: Record<string, unknown> = {};
          let argumentsInvalid = false;

          try {
            const parsed = JSON.parse(call.function.arguments) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              argumentsValue = parsed as Record<string, unknown>;
            } else {
              argumentsInvalid = true;
            }
          } catch {
            argumentsInvalid = true;
          }

          return {
            id: call.id,
            name: call.function.name,
            arguments: argumentsValue,
            ...(argumentsInvalid ? { argumentsInvalid: true } : {}),
          };
        });

        const finishReason =
          choice.finish_reason === 'stop' ||
          choice.finish_reason === 'tool_calls' ||
          choice.finish_reason === 'length' ||
          choice.finish_reason === 'content_filter'
            ? choice.finish_reason
            : 'unknown';

        const parsed = chatResponseSchema.parse({
          content: choice.message?.content ?? null,
          toolCalls,
          finishReason,
        });

        options.logger?.info?.('llm.chat', {
          provider: 'llm',
          model: options.model,
          status: response.status,
          ms: Date.now() - startedAt,
          toolCalls: toolCalls.length,
          finishReason,
          promptTokens: payload.usage?.prompt_tokens,
          completionTokens: payload.usage?.completion_tokens,
        });

        return parsed satisfies ChatResponse;
      } catch (error) {
        if (controller.signal.aborted) {
          throw new ProviderTimeoutError('llm', timeoutMs);
        }

        options.logger?.warn?.('llm.chat.failed', {
          provider: 'llm',
          model: options.model,
          ms: Date.now() - startedAt,
          error: error instanceof Error ? error.name : 'unknown',
        });

        throw error;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
