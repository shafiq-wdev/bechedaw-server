import mongoose, { Schema, type Model, type Types } from 'mongoose';
import {
  LISTING_CONDITIONS,
  LISTING_STATUSES,
  type ListingCondition,
  type ListingStatus,
} from '../../shared/domain-enums.js';
import { isFinitePositiveNumber } from '../../shared/validation.js';

export { LISTING_CONDITIONS, LISTING_STATUSES, type ListingCondition, type ListingStatus };

export interface ListingModeration {
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
}

export interface Listing {
  _id: Types.ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: Types.ObjectId;
  condition: ListingCondition;
  location: string;
  sellerId: Types.ObjectId;
  status: ListingStatus;
  isFeatured: boolean;
  views: number;
  createdAt: Date;
  updatedAt: Date;
  moderation?: ListingModeration;
  deletedAt?: Date;
  deletedBy?: Types.ObjectId;
  soldAt?: Date;
  reservedOrderId?: Types.ObjectId;
  reservationExpiresAt?: Date;
}

const moderationSchema = new Schema<ListingModeration>(
  {
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewedAt: {
      type: Date,
    },
    rejectionReason: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

function hasAtLeastOneImage(images: string[]): boolean {
  return images.length >= 1;
}

function hasNoBlankImages(images: string[]): boolean {
  return images.every((image) => image.trim().length > 0);
}

export const listingSchema = new Schema<Listing>(
  {
    title: {
      type: String,
      required: [true, 'title is required'],
      trim: true,
      minlength: [3, 'title must be at least 3 characters'],
      maxlength: [120, 'title must be at most 120 characters'],
    },
    description: {
      type: String,
      required: [true, 'description is required'],
      trim: true,
      minlength: [10, 'description must be at least 10 characters'],
      maxlength: [5000, 'description must be at most 5000 characters'],
    },
    images: {
      type: [
        {
          type: String,
          trim: true,
        },
      ],
      required: [true, 'images are required'],
      validate: [
        { validator: hasAtLeastOneImage, message: 'images must contain at least one image' },
        { validator: hasNoBlankImages, message: 'images must not contain blank values' },
      ],
    },
    price: {
      type: Number,
      required: [true, 'price is required'],
      validate: {
        validator: isFinitePositiveNumber,
        message: 'price must be a finite number greater than 0',
      },
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'categoryId is required'],
    },
    condition: {
      type: String,
      required: [true, 'condition is required'],
      enum: {
        values: [...LISTING_CONDITIONS],
        message: 'condition must be one of: new, like-new, used, refurbished',
      },
    },
    location: {
      type: String,
      required: [true, 'location is required'],
      trim: true,
      minlength: [2, 'location must be at least 2 characters'],
      maxlength: [100, 'location must be at most 100 characters'],
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'sellerId is required'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...LISTING_STATUSES],
        message: 'status must be one of: pending, approved, rejected, sold, active',
      },
      default: 'pending',
    },
    isFeatured: {
      type: Boolean,
      required: true,
      default: false,
    },
    views: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'views must be greater than or equal to 0'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'views must be an integer',
      },
    },
    moderation: {
      type: moderationSchema,
    },
    deletedAt: {
      type: Date,
    },
    deletedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    soldAt: {
      type: Date,
    },
    reservedOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
    },
    reservationExpiresAt: {
      type: Date,
    },
  },
  {
    collection: 'listings',
    timestamps: true,
    versionKey: false,
  },
);

listingSchema.index({ status: 1, isFeatured: 1, createdAt: -1 });
listingSchema.index({ status: 1, createdAt: -1 });
listingSchema.index({ status: 1, categoryId: 1, price: 1 });
listingSchema.index({ status: 1, categoryId: 1, createdAt: -1 });
listingSchema.index({ status: 1, price: 1 });
listingSchema.index({ status: 1, views: -1 });
listingSchema.index({ sellerId: 1, status: 1, createdAt: -1 });
listingSchema.index({ status: 1, condition: 1 });
listingSchema.index({ location: 1 });
listingSchema.index({ createdAt: -1 });
listingSchema.index(
  { title: 'text', description: 'text' },
  { name: 'listing_text', weights: { title: 10, description: 5 } },
);
listingSchema.index({ reservedOrderId: 1 }, { sparse: true });

const existingListingModel = mongoose.models.Listing;

export const Listing: Model<Listing> =
  existingListingModel ?? mongoose.model<Listing>('Listing', listingSchema);
