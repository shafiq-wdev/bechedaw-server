import type { Types } from 'mongoose';

/** Lean `categories` document as stored in MongoDB. */
export interface CategoryRecord {
  _id: Types.ObjectId;
  name: string;
  description?: string | null;
  image?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryDto {
  id: string;
  name: string;
  description: string | null;
  image: string | null;
  isActive: boolean;
  listingCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryUpdate {
  $set?: Record<string, unknown>;
  $unset?: Record<string, 1>;
}
