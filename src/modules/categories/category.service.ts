import { Types } from 'mongoose';
import type { UserRole } from '../../shared/domain-enums.js';
import { AppError } from '../../shared/errors.js';
import {
  countListingsByCategory,
  countListingsByCategoryIds,
  createCategoryRecord,
  deleteCategoryRecord,
  findActiveCategoryRecordById,
  findCategoryRecordById,
  findCategoryRecordByName,
  findCategoryRecords,
  updateCategoryRecord,
} from './category.repository.js';
import { serializeCategory } from './category.serializer.js';
import type { CategoryDto, CategoryRecord, CategoryUpdate } from './category.types.js';
import type {
  CreateCategoryInput,
  ListCategoriesQueryInput,
  UpdateCategoryInput,
} from './category.validation.js';

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function categoryExistsError(): AppError {
  return new AppError(409, 'CATEGORY_EXISTS', 'A category with this name already exists');
}

function categoryNotFoundError(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Resource not found');
}

export async function listCategories(
  requesterRole: UserRole | null,
  query: ListCategoriesQueryInput,
): Promise<CategoryDto[]> {
  const includeInactive = requesterRole === 'admin' && query.includeInactive === 'true';
  const records = await findCategoryRecords(includeInactive);
  const counts = await countListingsByCategoryIds(records.map((record) => record._id));
  return records.map((record) =>
    serializeCategory(record, counts.get(record._id.toHexString()) ?? 0),
  );
}

export async function getCategoryById(categoryId: string): Promise<CategoryDto> {
  const id = toObjectId(categoryId);
  const record = await findActiveCategoryRecordById(id);
  if (record === null) {
    throw categoryNotFoundError();
  }
  const listingCount = await countListingsByCategory(id);
  return serializeCategory(record, listingCount);
}

export async function createCategory(input: CreateCategoryInput): Promise<CategoryDto> {
  const existing = await findCategoryRecordByName(input.name);
  if (existing !== null) {
    throw categoryExistsError();
  }

  let record: CategoryRecord;
  try {
    record = await createCategoryRecord({
      name: input.name,
      isActive: input.isActive ?? true,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.image !== undefined ? { image: input.image } : {}),
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw categoryExistsError();
    }
    throw error;
  }

  return serializeCategory(record, 0);
}

export async function updateCategory(
  categoryId: string,
  input: UpdateCategoryInput,
): Promise<CategoryDto> {
  const id = toObjectId(categoryId);
  const existing = await findCategoryRecordById(id);
  if (existing === null) {
    throw categoryNotFoundError();
  }

  if (input.name !== undefined && input.name !== existing.name) {
    const duplicate = await findCategoryRecordByName(input.name, id);
    if (duplicate !== null) {
      throw categoryExistsError();
    }
  }

  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};

  if (input.name !== undefined) {
    set.name = input.name;
  }
  if (input.isActive !== undefined) {
    set.isActive = input.isActive;
  }
  if (input.description === null) {
    unset.description = 1;
  } else if (input.description !== undefined) {
    set.description = input.description;
  }
  if (input.image === null) {
    unset.image = 1;
  } else if (input.image !== undefined) {
    set.image = input.image;
  }

  const update: CategoryUpdate = {};
  if (Object.keys(set).length > 0) {
    update.$set = set;
  }
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }

  let updated: CategoryRecord | null;
  try {
    updated = await updateCategoryRecord(id, update);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw categoryExistsError();
    }
    throw error;
  }
  if (updated === null) {
    throw categoryNotFoundError();
  }

  const listingCount = await countListingsByCategory(id);
  return serializeCategory(updated, listingCount);
}

export async function deleteCategory(categoryId: string): Promise<void> {
  const id = toObjectId(categoryId);
  const existing = await findCategoryRecordById(id);
  if (existing === null) {
    throw categoryNotFoundError();
  }

  const listingCount = await countListingsByCategory(id);
  if (listingCount > 0) {
    throw new AppError(
      409,
      'CATEGORY_HAS_LISTINGS',
      'Category has listings attached and cannot be deleted',
    );
  }

  const deleted = await deleteCategoryRecord(id);
  if (deleted === null) {
    throw categoryNotFoundError();
  }
}
