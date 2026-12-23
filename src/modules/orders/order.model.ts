import mongoose, { Schema, Types, type Model } from 'mongoose';
import {
  LISTING_CONDITIONS,
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  type ListingCondition,
  type OrderPaymentStatus,
  type OrderStatus,
} from '../../shared/domain-enums.js';
import {
  isFinitePositiveNumber,
  isThreeLetterCurrencyCode,
  isValidPhoneNumber,
  readValidationContextField,
} from '../../shared/validation.js';

export { ORDER_PAYMENT_STATUSES, ORDER_STATUSES, type OrderPaymentStatus, type OrderStatus };

export interface ShippingAddress {
  fullName: string;
  phone: string;
  line1: string;
  city: string;
  area?: string;
  postalCode?: string;
  notes?: string;
}

export interface ListingSnapshot {
  title: string;
  image: string;
  price: number;
  condition: ListingCondition;
  categoryId: Types.ObjectId;
  categoryName?: string;
}

export interface Order {
  _id: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  amount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  shippingAddress: ShippingAddress;
  createdAt: Date;
  updatedAt: Date;
  listingSnapshot?: ListingSnapshot;
  currency: string;
  confirmedAt?: Date;
  shippedAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  refundedAt?: Date;
  cancellationReason?: string;
  refundReason?: string;
}

const shippingAddressSchema = new Schema<ShippingAddress>(
  {
    fullName: {
      type: String,
      required: [true, 'shippingAddress.fullName is required'],
      trim: true,
      immutable: true,
    },
    phone: {
      type: String,
      required: [true, 'shippingAddress.phone is required'],
      trim: true,
      immutable: true,
      validate: {
        validator: isValidPhoneNumber,
        message:
          'shippingAddress.phone must contain 7-15 digits and only digits, +, spaces or hyphens',
      },
    },
    line1: {
      type: String,
      required: [true, 'shippingAddress.line1 is required'],
      trim: true,
      immutable: true,
    },
    city: {
      type: String,
      required: [true, 'shippingAddress.city is required'],
      trim: true,
      immutable: true,
    },
    area: {
      type: String,
      trim: true,
      immutable: true,
    },
    postalCode: {
      type: String,
      trim: true,
      immutable: true,
    },
    notes: {
      type: String,
      trim: true,
      immutable: true,
    },
  },
  { _id: false },
);

const listingSnapshotSchema = new Schema<ListingSnapshot>(
  {
    title: {
      type: String,
      required: [true, 'listingSnapshot.title is required'],
      trim: true,
      immutable: true,
    },
    image: {
      type: String,
      required: [true, 'listingSnapshot.image is required'],
      trim: true,
      immutable: true,
    },
    price: {
      type: Number,
      required: [true, 'listingSnapshot.price is required'],
      immutable: true,
      validate: {
        validator: isFinitePositiveNumber,
        message: 'listingSnapshot.price must be a finite number greater than 0',
      },
    },
    condition: {
      type: String,
      required: [true, 'listingSnapshot.condition is required'],
      immutable: true,
      enum: {
        values: [...LISTING_CONDITIONS],
        message: 'listingSnapshot.condition must be one of: new, like-new, used, refurbished',
      },
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'listingSnapshot.categoryId is required'],
      immutable: true,
    },
    categoryName: {
      type: String,
      trim: true,
      immutable: true,
    },
  },
  { _id: false },
);

function idsAreEqual(left: unknown, right: Types.ObjectId): boolean {
  if (left instanceof Types.ObjectId) {
    return left.equals(right);
  }
  if (typeof left === 'string') {
    return left === right.toString();
  }
  return false;
}

function sellerDiffersFromBuyer(this: unknown, sellerId: Types.ObjectId): boolean {
  const buyerId = readValidationContextField(this, 'buyerId');
  if (buyerId === undefined) {
    return true;
  }
  return !idsAreEqual(buyerId, sellerId);
}

function orderStatusMatchesPaymentStatus(this: unknown, status: OrderStatus): boolean {
  const paymentStatus = readValidationContextField(this, 'paymentStatus');
  if (typeof paymentStatus !== 'string') {
    return true;
  }
  if (status === 'confirmed' || status === 'shipped' || status === 'delivered') {
    return paymentStatus === 'paid';
  }
  if (status === 'refunded') {
    return paymentStatus === 'refunded';
  }
  return true;
}

export const orderSchema = new Schema<Order>(
  {
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'buyerId is required'],
      immutable: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'sellerId is required'],
      immutable: true,
      validate: {
        validator: sellerDiffersFromBuyer,
        message: 'sellerId must differ from buyerId',
      },
    },
    listingId: {
      type: Schema.Types.ObjectId,
      ref: 'Listing',
      required: [true, 'listingId is required'],
      immutable: true,
    },
    amount: {
      type: Number,
      required: [true, 'amount is required'],
      immutable: true,
      validate: {
        validator: isFinitePositiveNumber,
        message: 'amount must be a finite number greater than 0',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...ORDER_STATUSES],
        message:
          'status must be one of: pending, confirmed, shipped, delivered, cancelled, refunded',
      },
      default: 'pending',
      validate: {
        validator: orderStatusMatchesPaymentStatus,
        message: 'order status requires a compatible paymentStatus',
      },
    },
    paymentStatus: {
      type: String,
      required: true,
      enum: {
        values: [...ORDER_PAYMENT_STATUSES],
        message: 'paymentStatus must be one of: unpaid, paid, failed, refunded',
      },
      default: 'unpaid',
    },
    shippingAddress: {
      type: shippingAddressSchema,
      required: [true, 'shippingAddress is required'],
      immutable: true,
    },
    listingSnapshot: {
      type: listingSnapshotSchema,
      immutable: true,
    },
    currency: {
      type: String,
      default: 'BDT',
      uppercase: true,
      trim: true,
      immutable: true,
      validate: {
        validator: isThreeLetterCurrencyCode,
        message: 'currency must be a 3-letter currency code',
      },
    },
    confirmedAt: {
      type: Date,
    },
    shippedAt: {
      type: Date,
    },
    deliveredAt: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
    refundedAt: {
      type: Date,
    },
    cancellationReason: {
      type: String,
      trim: true,
    },
    refundReason: {
      type: String,
      trim: true,
    },
  },
  {
    collection: 'orders',
    timestamps: true,
    versionKey: false,
  },
);

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ sellerId: 1, createdAt: -1 });
orderSchema.index({ listingId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ paymentStatus: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ buyerId: 1, status: 1 });

const existingOrderModel = mongoose.models.Order;

export const Order: Model<Order> =
  existingOrderModel ?? mongoose.model<Order>('Order', orderSchema);
