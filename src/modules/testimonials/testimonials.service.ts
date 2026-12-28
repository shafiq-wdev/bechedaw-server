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

/** Mock testimonials for development and fallback. */
export const MOCK_TESTIMONIALS: TestimonialDto[] = [
  {
    id: 'testimonial-1',
    authorName: 'Sarah Johnson',
    authorRole: 'Buyer',
    content: 'Found a beautiful vintage dress that fits perfectly. The seller was responsive and honest about the condition.',
    rating: 5,
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    listingTitle: 'Vintage Summer Dress',
  },
  {
    id: 'testimonial-2',
    authorName: 'Mike Chen',
    authorRole: 'Buyer',
    content: 'Great experience buying furniture. Item as described, secure payment, and fast delivery. Will buy again!',
    rating: 5,
    createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    listingTitle: 'Wooden Dining Table',
  },
  {
    id: 'testimonial-3',
    authorName: 'Emma Williams',
    authorRole: 'Buyer',
    content: 'Excellent customer service. The seller went above and beyond to ensure I was satisfied with my purchase.',
    rating: 4,
    createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
    listingTitle: 'Camera Lens',
  },
];

/** Return a fixed set of mock testimonials (for development fallback). */
export function listTestimonials(
  page: number = 1,
  limit: number = 3,
): TestimonialDto[] {
  const start = (page - 1) * limit;
  const end = start + limit;
  return MOCK_TESTIMONIALS.slice(start, end);
}