import type { Request, Response } from 'express';
import type { AIProvider } from '../../ai/ai-provider.types.js';
import { successEnvelope } from '../../shared/envelope.js';
import { chatWithAssistant } from './assistant.service.js';
import type { AssistantChatInput } from './assistant.validation.js';

export function createAssistantChatHandler(provider: AIProvider | null) {
  return async function assistantChatHandler(req: Request, res: Response): Promise<void> {
    const input = req.validated?.body as AssistantChatInput;
    const response = await chatWithAssistant(input, { provider });
    res.status(200).json(successEnvelope(response));
  };
}
