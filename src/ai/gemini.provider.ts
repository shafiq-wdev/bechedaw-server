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
  | {
      functionCall: { name: string; args: Record<string, unknown>; id?: string };
      thoughtSignature?: string;
    }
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
        return {
          functionCall: part.functionCall,
          ...(part.thoughtSignature !== undefined
            ? { thoughtSignature: part.thoughtSignature }
            : {}),
        };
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

    // Read candidate parts directly instead of `response.functionCalls` /
    // `response.text`: the convenience getters discard the part-level
    // `thoughtSignature` that Gemini 3+ requires when a function call is
    // replayed in the next tool round.
    const candidateParts = response.candidates?.[0]?.content?.parts;
    if (candidateParts === undefined) {
      const fallbackText = response.text;
      return {
        text: typeof fallbackText === 'string' && fallbackText.trim().length > 0 ? fallbackText.trim() : null,
        functionCalls: [],
      };
    }

    const calls: Array<{
      name: string;
      args: Record<string, unknown>;
      id?: string;
      thoughtSignature?: string;
    }> = [];
    const textParts: string[] = [];

    for (const part of candidateParts) {
      const functionCall = part.functionCall;
      if (functionCall !== undefined && typeof functionCall.name === 'string' && functionCall.name.length > 0) {
        calls.push({
          name: functionCall.name,
          args:
            typeof functionCall.args === 'object' && functionCall.args !== null
              ? (functionCall.args as Record<string, unknown>)
              : {},
          ...(typeof functionCall.id === 'string' && functionCall.id.length > 0
            ? { id: functionCall.id }
            : {}),
          ...(typeof part.thoughtSignature === 'string' && part.thoughtSignature.length > 0
            ? { thoughtSignature: part.thoughtSignature }
            : {}),
        });
        continue;
      }
      if (part.thought !== true && typeof part.text === 'string') {
        textParts.push(part.text);
      }
    }

    const text = textParts.join('');
    return {
      text: text.trim().length > 0 ? text.trim() : null,
      functionCalls: calls,
    };
  }
}
