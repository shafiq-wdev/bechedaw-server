import type { ListingCardDto } from '../listings/listing.types.js';

export interface AssistantCategorySuggestion {
  readonly id: string;
  readonly name: string;
}

/** Response DTO for `POST /api/v1/assistant/chat` (api-contract §4.11). */
export interface AssistantChatResponse {
  readonly reply: string;
  readonly listings: readonly ListingCardDto[];
  readonly suggestedCategories?: readonly AssistantCategorySuggestion[];
}
