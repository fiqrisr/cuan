import { z } from 'zod';

const optionalUrlSchema = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.url().optional(),
);

const commonEnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  FRONTEND_URL: optionalUrlSchema,
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: optionalUrlSchema,
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1),
  CLOUDFLARE_DATABASE_ID: z.string().min(1),
  CLOUDFLARE_D1_TOKEN: z.string().min(1),
});

const envSchema = z.object({
  ...commonEnvSchema.shape,
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_BASE_URL: z.url().min(1),
  OPENAI_MODEL: z.string().min(1),
});

export function getValidatedEnv(env: unknown) {
  return envSchema.safeParse(env);
}

export const env = process.env as unknown as z.infer<typeof envSchema>;

export type Env = typeof env;
