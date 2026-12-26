/**
 * Provider-agnostic AI adapter contract (TD-11).
 *
 * The assistant service only depends on this interface; the Gemini SDK lives
 * exclusively in the server-side provider implementation and never ships to
 * the browser.
 */

export interface AiTextPart {
  readonly text: string;
}

export interface AiFunctionCallPart {
  readonly functionCall: {
    readonly name: string;
    readonly args: Record<string, unknown>;
  };
}

export interface AiFunctionResponsePart {
  readonly functionResponse: {
    readonly name: string;
    readonly response: Record<string, unknown>;
  };
}

export type AiPart = AiTextPart | AiFunctionCallPart | AiFunctionResponsePart;

export interface AiContent {
  readonly role: 'user' | 'model';
  readonly parts: readonly AiPart[];
}

/** JSON-Schema description of a tool the model may call. */
export interface AiFunctionDeclaration {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface AiGenerateRequest {
  readonly systemInstruction: string;
  readonly contents: readonly AiContent[];
  readonly tools: readonly AiFunctionDeclaration[];
  readonly maxOutputTokens: number;
  readonly temperature: number;
  readonly signal?: AbortSignal;
}

export interface AiFunctionCall {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface AiGenerateResult {
  readonly text: string | null;
  readonly functionCalls: readonly AiFunctionCall[];
}

export interface AIProvider {
  generate(request: AiGenerateRequest): Promise<AiGenerateResult>;
}
