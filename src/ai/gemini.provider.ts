import { GoogleGenAI } from '@google/genai';
import type {
  AIProvider,
  AiContent,
  AiGenerateRequest,
  AiGenerateResult,
} from './ai-provider.types.js';

export interface GeminiProviderOptions {
  readonly apiKey: string;
  readonly model: string;
}

type GeminiPart =
  | { text: string }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

function toGeminiContents(contents: readonly AiContent[]): Array<{
  role: 'user' | 'model';
  parts: GeminiPart[];
}> {
  return contents.map((content) => ({
    role: content.role,
    parts: content.parts.map((part): GeminiPart => {
      if ('text' in part) {
        return { text: part.text };
      }
      if ('functionCall' in part) {
        return { functionCall: part.functionCall };
      }
      return { functionResponse: part.functionResponse };
    }),
  }));
}

/**
 * Gemini implementation of `AIProvider` using the official `@google/genai` SDK.
 * The API key is read from server environment configuration and is never
 * logged or returned to callers.
 */
export class GeminiProvider implements AIProvider {
  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(options: GeminiProviderOptions) {
    this.client = new GoogleGenAI({ apiKey: options.apiKey });
    this.model = options.model;
  }

  async generate(request: AiGenerateRequest): Promise<AiGenerateResult> {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: toGeminiContents(request.contents),
      config: {
        systemInstruction: request.systemInstruction,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        tools: [
          {
            functionDeclarations: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parametersJsonSchema: tool.parameters,
            })),
          },
        ],
        ...(request.signal !== undefined ? { abortSignal: request.signal } : {}),
      },
    });

    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    for (const call of response.functionCalls ?? []) {
      if (typeof call.name === 'string' && call.name.length > 0) {
        calls.push({
          name: call.name,
          args:
            typeof call.args === 'object' && call.args !== null
              ? (call.args as Record<string, unknown>)
              : {},
        });
      }
    }

    const text = response.text;
    return {
      text: typeof text === 'string' && text.trim().length > 0 ? text.trim() : null,
      functionCalls: calls,
    };
  }
}
