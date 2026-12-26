import type { Env } from '../config/env.js';
import type { AIProvider } from './ai-provider.types.js';
import { GeminiProvider } from './gemini.provider.js';

export type { AIProvider, AiGenerateRequest, AiGenerateResult } from './ai-provider.types.js';

/**
 * Resolve the configured AI provider. Returns `null` when the assistant is not
 * configured so the route can answer `503 ASSISTANT_UNAVAILABLE` without
 * touching provider SDKs.
 */
export function createAiProvider(
  config: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY' | 'GEMINI_MODEL'>,
): AIProvider | null {
  if (config.AI_PROVIDER !== 'gemini') {
    return null;
  }
  const apiKey = config.GEMINI_API_KEY;
  const model = config.GEMINI_MODEL;
  if (apiKey === undefined || model === undefined) {
    return null;
  }
  return new GeminiProvider({ apiKey, model });
}
