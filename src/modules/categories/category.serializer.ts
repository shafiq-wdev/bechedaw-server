import type { CategoryDto, CategoryRecord } from './category.types.js';

export function serializeCategory(record: CategoryRecord, listingCount: number): CategoryDto {
  return {
    id: record._id.toHexString(),
    name: record.name,
    description: record.description ?? null,
    image: record.image ?? null,
    isActive: record.isActive,
    listingCount,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
