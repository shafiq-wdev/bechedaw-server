import mongoose, { Schema, type Model, type Types } from 'mongoose';

export interface Review {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  reviewerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  rating: number;
  comment?: string;
  createdAt: Date;
  isRemoved?: boolean;
  removedBy?: Types.ObjectId;
  removedAt?: Date;
}

export const reviewSchema = new Schema<Review>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: [true, 'orderId is required'],
    },
    reviewerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'reviewerId is required'],
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'sellerId is required'],
    },
    listingId: {
      type: Schema.Types.ObjectId,
      ref: 'Listing',
      required: [true, 'listingId is required'],
    },
    rating: {
      type: Number,
      required: [true, 'rating is required'],
      min: [1, 'rating must be at least 1'],
      max: [5, 'rating must be at most 5'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'rating must be an integer',
      },
    },
    comment: {
      type: String,
      trim: true,
      minlength: [3, 'comment must be at least 3 characters'],
      maxlength: [1000, 'comment must be at most 1000 characters'],
    },
    isRemoved: {
      type: Boolean,
    },
    removedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    removedAt: {
      type: Date,
    },
  },
  {
    collection: 'reviews',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

reviewSchema.index({ orderId: 1 }, { unique: true });
reviewSchema.index({ sellerId: 1, createdAt: -1 });
reviewSchema.index({ listingId: 1, createdAt: -1 });
reviewSchema.index({ reviewerId: 1, createdAt: -1 });
reviewSchema.index({ createdAt: -1 });

const existingReviewModel = mongoose.models.Review;

export const Review: Model<Review> =
  existingReviewModel ?? mongoose.model<Review>('Review', reviewSchema);
