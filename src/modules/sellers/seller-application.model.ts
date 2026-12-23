import mongoose, { Schema, type Model, type Types } from 'mongoose';
import {
  SELLER_APPLICATION_STATUSES,
  type SellerApplicationStatus,
} from '../../shared/domain-enums.js';
import { readValidationContextField } from '../../shared/validation.js';

export { SELLER_APPLICATION_STATUSES, type SellerApplicationStatus };

export interface SellerApplication {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  businessName: string;
  businessDescription: string;
  /** Opaque private Cloudinary public_id — never a URL and never serialized in DTOs. */
  nidOrDocument: string;
  status: SellerApplicationStatus;
  reviewedBy?: Types.ObjectId | null;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  rejectionReason?: string;
}

function isOpaqueDocumentReference(value: string): boolean {
  return (
    value.length > 0 && !/\s/.test(value) && !value.includes('://') && !/^https?:\/\//i.test(value)
  );
}

function reviewFieldsMatchStatus(this: unknown, status: SellerApplicationStatus): boolean {
  const reviewedBy = readValidationContextField(this, 'reviewedBy');
  const reviewedAt = readValidationContextField(this, 'reviewedAt');
  const hasReviewer = reviewedBy !== undefined && reviewedBy !== null;
  const hasReviewedAt = reviewedAt !== undefined && reviewedAt !== null;

  if (status === 'pending') {
    return !hasReviewer && !hasReviewedAt;
  }
  return hasReviewer && hasReviewedAt;
}

export const sellerApplicationSchema = new Schema<SellerApplication>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    businessName: {
      type: String,
      required: [true, 'businessName is required'],
      trim: true,
      minlength: [2, 'businessName must be at least 2 characters'],
      maxlength: [100, 'businessName must be at most 100 characters'],
    },
    businessDescription: {
      type: String,
      required: [true, 'businessDescription is required'],
      trim: true,
      minlength: [20, 'businessDescription must be at least 20 characters'],
      maxlength: [2000, 'businessDescription must be at most 2000 characters'],
    },
    nidOrDocument: {
      type: String,
      required: [true, 'nidOrDocument is required'],
      trim: true,
      validate: {
        validator: isOpaqueDocumentReference,
        message: 'nidOrDocument must be an opaque private document public_id, not a URL',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...SELLER_APPLICATION_STATUSES],
        message: 'status must be one of: pending, approved, rejected',
      },
      default: 'pending',
      validate: {
        validator: reviewFieldsMatchStatus,
        message:
          'pending applications cannot have review fields; decided applications require reviewedBy and reviewedAt',
      },
    },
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
  {
    collection: 'sellerApplications',
    timestamps: true,
    versionKey: false,
  },
);

sellerApplicationSchema.index({ userId: 1, createdAt: -1 });
sellerApplicationSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
sellerApplicationSchema.index({ status: 1, createdAt: -1 });
sellerApplicationSchema.index({ reviewedBy: 1 });

const existingSellerApplicationModel = mongoose.models.SellerApplication;

export const SellerApplication: Model<SellerApplication> =
  existingSellerApplicationModel ??
  mongoose.model<SellerApplication>('SellerApplication', sellerApplicationSchema);
