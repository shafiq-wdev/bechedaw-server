import mongoose, { Schema, type Model, type Types } from 'mongoose';
import {
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES,
  type PaymentProvider,
  type PaymentStatus,
} from '../../shared/domain-enums.js';
import {
  isFinitePositiveNumber,
  isThreeLetterCurrencyCode,
  readValidationContextField,
} from '../../shared/validation.js';

export { PAYMENT_PROVIDERS, PAYMENT_STATUSES, type PaymentProvider, type PaymentStatus };

export interface Payment {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  transactionId: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  /** Sanitised provider payload for audit/dispute only; never returned to user/seller APIs. */
  gatewayResponse?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  provider?: PaymentProvider;
  providerRef?: string;
  currency?: string;
  failureReason?: string;
  refundRef?: string;
  refundedAt?: Date;
  refundAmount?: number;
  idempotencyKey?: string;
}

function isValidRefundAmount(this: unknown, value: number): boolean {
  if (!isFinitePositiveNumber(value)) {
    return false;
  }
  const amount = readValidationContextField(this, 'amount');
  if (typeof amount !== 'number') {
    return true;
  }
  return value <= amount;
}

export const paymentSchema = new Schema<Payment>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: [true, 'orderId is required'],
    },
    transactionId: {
      type: String,
      required: [true, 'transactionId is required'],
      trim: true,
      minlength: [1, 'transactionId must not be empty'],
    },
    amount: {
      type: Number,
      required: [true, 'amount is required'],
      validate: {
        validator: isFinitePositiveNumber,
        message: 'amount must be a finite number greater than 0',
      },
    },
    method: {
      type: String,
      required: [true, 'method is required'],
      trim: true,
      minlength: [1, 'method must not be empty'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...PAYMENT_STATUSES],
        message: 'status must be one of: pending, paid, failed, refunded',
      },
      default: 'pending',
    },
    // Mixed is deliberately used here: provider gateway payload shapes vary (field table: Mixed / Object).
    // Services must sanitise payloads before writing and never expose this field outside admin views.
    gatewayResponse: {
      type: Schema.Types.Mixed,
    },
    provider: {
      type: String,
      enum: {
        values: [...PAYMENT_PROVIDERS],
        message: 'provider must be one of: sslcommerz, stripe',
      },
    },
    providerRef: {
      type: String,
      trim: true,
      minlength: [1, 'providerRef must not be empty'],
    },
    currency: {
      type: String,
      uppercase: true,
      trim: true,
      validate: {
        validator: isThreeLetterCurrencyCode,
        message: 'currency must be a 3-letter currency code',
      },
    },
    failureReason: {
      type: String,
      trim: true,
    },
    refundRef: {
      type: String,
      trim: true,
    },
    refundedAt: {
      type: Date,
    },
    refundAmount: {
      type: Number,
      validate: {
        validator: isValidRefundAmount,
        message: 'refundAmount must be positive and not exceed the payment amount',
      },
    },
    idempotencyKey: {
      type: String,
      trim: true,
    },
  },
  {
    collection: 'payments',
    timestamps: true,
    versionKey: false,
  },
);

paymentSchema.index({ transactionId: 1 }, { unique: true });
paymentSchema.index({ orderId: 1 }, { unique: true, partialFilterExpression: { status: 'paid' } });
paymentSchema.index({ orderId: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ providerRef: 1 }, { unique: true, sparse: true });
paymentSchema.index({ createdAt: -1 });

const existingPaymentModel = mongoose.models.Payment;

export const Payment: Model<Payment> =
  existingPaymentModel ?? mongoose.model<Payment>('Payment', paymentSchema);
