import type { Types } from 'mongoose';
import { Listing } from '../listings/listing.model.js';
import { Category } from './category.model.js';
import type { CategoryRecord, CategoryUpdate } from './category.types.js';

export async function findCategoryRecords(includeInactive: boolean): Promise<CategoryRecord[]> {
  const filter = includeInactive ? {} : { isActive: true };
  return Category.find(filter).sort({ name: 1, _id: 1 }).lean<CategoryRecord[]>().exec();
}

export async function findCategoryRecordById(
  categoryId: Types.ObjectId,
): Promise<CategoryRecord | null> {
  return Category.findById(categoryId).lean<CategoryRecord | null>().exec();
}

export async function findActiveCategoryRecordById(
  categoryId: Types.ObjectId,
): Promise<CategoryRecord | null> {
  return Category.findOne({ _id: categoryId, isActive: true }).lean<CategoryRecord | null>().exec();
}

export async function findCategoryRecordByName(
  name: string,
  excludeId?: Types.ObjectId,
): Promise<CategoryRecord | null> {
  const filter: { name: string; _id?: { $ne: Types.ObjectId } } = { name };
  if (excludeId !== undefined) {
    filter._id = { $ne: excludeId };
  }
  return Category.findOne(filter).lean<CategoryRecord | null>().exec();
}

export async function createCategoryRecord(data: {
  name: string;
  description?: string;
  image?: string;
  isActive: boolean;
}): Promise<CategoryRecord> {
  const created = await Category.create({
    name: data.name,
    isActive: data.isActive,
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.image !== undefined ? { image: data.image } : {}),
  });
  const record = await findCategoryRecordById(created._id);
  if (record === null) {
    throw new Error('Created category could not be reloaded');
  }
  return record;
}

export async function updateCategoryRecord(
  categoryId: Types.ObjectId,
  update: CategoryUpdate,
): Promise<CategoryRecord | null> {
  return Category.findOneAndUpdate({ _id: categoryId }, update, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean<CategoryRecord | null>()
    .exec();
}

export async function deleteCategoryRecord(
  categoryId: Types.ObjectId,
): Promise<CategoryRecord | null> {
  return Category.findOneAndDelete({ _id: categoryId }).lean<CategoryRecord | null>().exec();
}

export async function countListingsByCategory(categoryId: Types.ObjectId): Promise<number> {
  return Listing.countDocuments({
    $or: [{ categoryId }, { category: categoryId }],
  }).exec();
}

export async function countListingsByCategoryIds(
  categoryIds: readonly Types.ObjectId[],
): Promise<Map<string, number>> {
  if (categoryIds.length === 0) {
    return new Map();
  }
  const rows = await Listing.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        $or: [{ categoryId: { $in: categoryIds } }, { category: { $in: categoryIds } }],
      },
    },
    { $group: { _id: { $ifNull: ['$categoryId', '$category'] }, count: { $sum: 1 } } },
  ]).exec();
  return new Map(rows.map((row) => [row._id.toHexString(), row.count]));
}
