import mongoose, { Schema, type Model, type Types } from 'mongoose';

export interface Category {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  image?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const categorySchema = new Schema<Category>(
  {
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [2, 'name must be at least 2 characters'],
      maxlength: [80, 'name must be at most 80 characters'],
    },
    description: {
      type: String,
      trim: true,
    },
    image: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    collection: 'categories',
    timestamps: true,
    versionKey: false,
  },
);

categorySchema.index({ name: 1 }, { unique: true });
categorySchema.index({ isActive: 1, name: 1 });

const existingCategoryModel = mongoose.models.Category;

export const Category: Model<Category> =
  existingCategoryModel ?? mongoose.model<Category>('Category', categorySchema);
