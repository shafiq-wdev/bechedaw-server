import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiProvider } from '../../src/ai/gemini.provider.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GeminiProvider (official @google/genai SDK adapter)', () => {
  it('sends system instructions, tool declarations and contents, then parses function calls', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: 'Let me search the catalogue.' },
                {
                  functionCall: { name: 'searchListings', args: { q: 'iPhone', maxPrice: 30000 } },
                  thoughtSignature: 'opaque-thought-signature',
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new GeminiProvider({ apiKey: 'test-gemini-key', model: 'gemini-test-model' });
    const result = await provider.generate({
      systemInstruction: 'Ground every recommendation.',
      contents: [
        { role: 'user', parts: [{ text: 'iPhone under 30,000 BDT' }] },
        {
          role: 'model',
          parts: [
            {
              functionCall: { name: 'searchListings', args: { q: 'iPhone' } },
              thoughtSignature: 'opaque-thought-signature',
            },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'searchListings',
                response: { count: 0, listings: [] },
              },
            },
          ],
        },
      ],
      tools: [
        {
          name: 'searchListings',
          description: 'Search public listings',
          parameters: {
            type: 'object',
            properties: { q: { type: 'string' } },
            additionalProperties: false,
          },
        },
      ],
      maxOutputTokens: 800,
      temperature: 0.3,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toContain('/models/gemini-test-model:generateContent');
    const headers = new Headers(init?.headers as HeadersInit);
    expect(headers.get('x-goog-api-key')).toBe('test-gemini-key');

    const body = JSON.parse(String(init?.body)) as {
      systemInstruction?: unknown;
      contents?: unknown;
      tools?: Array<{ functionDeclarations?: Array<Record<string, unknown>> }>;
      generationConfig?: Record<string, unknown>;
    };
    expect(body.systemInstruction).toBeDefined();
    expect(body.tools?.[0]?.functionDeclarations?.[0]).toMatchObject({
      name: 'searchListings',
      description: 'Search public listings',
      parametersJsonSchema: {
        type: 'object',
        properties: { q: { type: 'string' } },
        additionalProperties: false,
      },
    });
    expect(body.contents).toHaveLength(3);
    expect(body.contents?.[0]).toMatchObject({
      role: 'user',
      parts: [{ text: 'iPhone under 30,000 BDT' }],
    });
    expect(body.contents?.[2]).toMatchObject({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'searchListings',
            response: { count: 0, listings: [] },
          },
        },
      ],
    });
    expect(body.generationConfig).toMatchObject({ maxOutputTokens: 800, temperature: 0.3 });

    expect(body.contents?.[1]).toMatchObject({
      role: 'model',
      parts: [
        {
          functionCall: { name: 'searchListings', args: { q: 'iPhone' } },
          thoughtSignature: 'opaque-thought-signature',
        },
      ],
    });
    expect(result).toEqual({
      text: 'Let me search the catalogue.',
      functionCalls: [
        {
          name: 'searchListings',
          args: { q: 'iPhone', maxPrice: 30000 },
          thoughtSignature: 'opaque-thought-signature',
        },
      ],
    });
  });

  it('returns empty text and function calls when the model sends only white space', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          candidates: [{ content: { role: 'model', parts: [{ text: '   ' }] }, finishReason: 'STOP' }],
        }),
      ),
    );

    const provider = new GeminiProvider({ apiKey: 'test-gemini-key', model: 'gemini-test-model' });
    const result = await provider.generate({
      systemInstruction: 'rules',
      contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
      tools: [],
      maxOutputTokens: 100,
      temperature: 0,
    });

    expect(result).toEqual({ text: null, functionCalls: [] });
  });
});
