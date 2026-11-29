import { config as loadDotenv } from 'dotenv';

loadDotenv({ quiet: true });
loadDotenv({ path: new URL('../.env', import.meta.url), quiet: true });
// A workspace script runs with apps/api as its cwd, so the repo-root .env is
// loaded last as a fallback for values only kept there (LLM keys in local dev).
loadDotenv({ path: new URL('../../../.env', import.meta.url), quiet: true });

import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1).optional(),
    DEVICE_TOKEN_DAYS: z.coerce.number().int().min(1).max(3650).default(180),

    // The base URL is accepted under either name so a provider can be pointed
    // at without renaming a deployment variable. LLM_PROVIDER_API wins when
    // both are present.
    LLM_BASE_URL: z.url().optional(),
    LLM_PROVIDER_API: z.url().optional(),
    LLM_API_KEY: z.string().min(1).optional(),
    LLM_MODEL: z.string().min(1).optional(),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
    /** Some providers reject tool_choice; set "false" to omit it. */
    LLM_SEND_TOOL_CHOICE: z
      .string()
      .default('true')
      .transform((value) => value.trim().toLowerCase() !== 'false'),

    AGENT_PROPOSAL_TTL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(3_600_000)
      .default(300_000),
    /** 2 is enough for one read (search_items) plus one write in the demo. */
    AGENT_MAX_MODEL_CALLS: z.coerce.number().int().min(1).max(6).default(2),
    AGENT_MAX_TEXT_CHARS: z.coerce.number().int().min(80).max(4_000).default(500),
    AGENT_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(60),

    STT_BASE_URL: z.url().default('https://api.sarvam.ai'),
    STT_API_KEY: z.string().min(1).optional(),
    SARVAM_API_KEY: z.string().min(1).optional(),
    STT_MODEL: z.string().min(1).default('saaras:v4'),
    STT_MODE: z.enum(['transcribe', 'translate', 'verbatim', 'translit', 'codemix']).default('translate'),
  })
  .superRefine((value, context) => {
    if (!value.DATABASE_URL) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required',
      });
    }

    if (value.NODE_ENV === 'production') {
      if (!value.STT_API_KEY && !value.SARVAM_API_KEY) {
        context.addIssue({
          code: 'custom',
          path: ['STT_API_KEY'],
          message: 'STT_API_KEY or SARVAM_API_KEY is required in production',
        });
      }
    }
  })
  .transform((value) => ({
    ...value,
    LLM_BASE_URL:
      value.LLM_PROVIDER_API ?? value.LLM_BASE_URL ?? 'https://openrouter.ai/api/v1',
  }));

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${details}`);
  }

  return parsed.data;
}

export const env: Env = loadEnv();
