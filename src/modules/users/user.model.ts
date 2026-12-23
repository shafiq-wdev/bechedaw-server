import mongoose, { Schema, type Model, type Types } from 'mongoose';
import {
  SELLER_STATUSES,
  USER_ROLES,
  type SellerStatus,
  type UserRole,
} from '../../shared/domain-enums.js';
import {
  isValidEmailAddress,
  isValidPhoneNumber,
  readValidationContextField,
} from '../../shared/validation.js';

export { SELLER_STATUSES, USER_ROLES, type SellerStatus, type UserRole };

export interface User {
  _id: Types.ObjectId;
  name: string;
  email: string;
  profileImage?: string;
  phone?: string;
  address?: string;
  role: UserRole;
  sellerStatus?: SellerStatus | null;
  businessName?: string;
  businessDescription?: string;
  isBanned: boolean;
  wishlist: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
  bannedAt?: Date;
  banReason?: string;
  emailVerified: boolean;
}

function sellerStatusIsRequired(this: unknown): boolean {
  return readValidationContextField(this, 'role') === 'seller';
}

function sellerStatusMatchesRole(this: unknown, value: SellerStatus): boolean {
  const role = readValidationContextField(this, 'role');
  return role === 'seller' || value === undefined || value === null;
}

function hasUniqueWishlistEntries(ids: Types.ObjectId[]): boolean {
  return new Set(ids.map((id) => id.toString())).size === ids.length;
}

export const userSchema = new Schema<User>(
  {
    name: {
      type: String,
      required: [true, 'name is required'],
      trim: true,
      minlength: [2, 'name must be at least 2 characters'],
      maxlength: [80, 'name must be at most 80 characters'],
    },
    email: {
      type: String,
      required: [true, 'email is required'],
      trim: true,
      lowercase: true,
      maxlength: [254, 'email must be at most 254 characters'],
      validate: {
        validator: isValidEmailAddress,
        message: 'email must be a valid email address',
      },
    },
    // `password` is intentionally absent: BetterAuth stores password hashes in `accounts.password`.
    profileImage: {
      type: String,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
      validate: {
        validator: isValidPhoneNumber,
        message: 'phone must contain 7-15 digits and only digits, +, spaces or hyphens',
      },
    },
    address: {
      type: String,
      trim: true,
    },
    role: {
      type: String,
      required: [true, 'role is required'],
      enum: {
        values: [...USER_ROLES],
        message: 'role must be one of: admin, user, seller',
      },
      default: 'user',
    },
    sellerStatus: {
      type: String,
      enum: {
        values: [...SELLER_STATUSES],
        message: 'sellerStatus must be one of: pending, approved, rejected',
      },
      required: sellerStatusIsRequired,
      validate: {
        validator: sellerStatusMatchesRole,
        message: 'sellerStatus must be absent or null unless role is seller',
      },
    },
    businessName: {
      type: String,
      trim: true,
      minlength: [2, 'businessName must be at least 2 characters'],
      maxlength: [100, 'businessName must be at most 100 characters'],
    },
    businessDescription: {
      type: String,
      trim: true,
      maxlength: [2000, 'businessDescription must be at most 2000 characters'],
    },
    isBanned: {
      type: Boolean,
      required: true,
      default: false,
    },
    wishlist: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'Listing',
        },
      ],
      default: () => [],
      validate: {
        validator: hasUniqueWishlistEntries,
        message: 'wishlist must not contain duplicate listing ids',
      },
    },
    bannedAt: {
      type: Date,
    },
    banReason: {
      type: String,
      trim: true,
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  {
    collection: 'users',
    timestamps: true,
    versionKey: false,
  },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1, sellerStatus: 1 });
userSchema.index({ isBanned: 1 });
userSchema.index({ createdAt: -1 });

const existingUserModel = mongoose.models.User;

export const User: Model<User> = existingUserModel ?? mongoose.model<User>('User', userSchema);
