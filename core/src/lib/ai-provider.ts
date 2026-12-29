import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { env } from '@/env';

export function getLanguageModel(): LanguageModel {
  const openai = createOpenAI({
    baseURL: env.OPENAI_BASE_URL,
    apiKey: env.OPENAI_API_KEY,
  });

  return openai.chat(env.OPENAI_MODEL);
}
