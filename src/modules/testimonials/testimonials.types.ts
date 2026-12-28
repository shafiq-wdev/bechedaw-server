export interface TestimonialDto {
  readonly id: string;
  readonly authorName: string;
  readonly authorRole?: string;
  readonly content: string;
  readonly rating?: number;
  readonly createdAt: string;
  readonly listingTitle?: string;
  readonly listingImage?: string;
}

export interface TestimonialListResult {
  readonly testimonials: TestimonialDto[];
  readonly meta: {
    readonly total: number;
    readonly page: number;
    readonly limit: number;
    readonly totalPages: number;
  };
}