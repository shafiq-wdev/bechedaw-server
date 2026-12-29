import { Types, type ClientSession } from 'mongoose';
import { Category } from '../categories/category.model.js';
import { Listing } from '../listings/listing.model.js';
import { Payment } from '../payments/payment.model.js';
import { Review } from '../reviews/review.model.js';
import { User } from '../users/user.model.js';
import { Order, type ListingSnapshot, type ShippingAddress } from './order.model.js';
import type {
  OrderListingRecord,
  OrderPaymentRecord,
  OrderRecord,
  OrderReviewRecord,
  OrderUserRecord,
} from './order.types.js';
import type { ListBuyerOrdersQueryInput, ListSellerOrdersQueryInput } from './order.validation.js';

const PUBLIC_LISTING_STATUSES = ['approved', 'active'] as const;
const ACTIVE_ORDER_STATUSES = ['pending', 'confirmed', 'shipped'] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isObjectIdHex(value: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(value);
}

function buildOrderSort(sort: 'newest' | 'oldest'): Record<string, 1 | -1> {
  return sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
}

function applyOrderFilters(
  filter: Record<string, unknown>,
  query: Pick<ListBuyerOrdersQueryInput, 'status' | 'paymentStatus'>,
): void {
  if (query.status !== undefined) {
    filter.status = query.status;
  }
  if (query.paymentStatus !== undefined) {
    filter.paymentStatus = query.paymentStatus;
  }
}

export async function findOrderRecordById(
  orderId: Types.ObjectId,
  session?: ClientSession,
): Promise<OrderRecord | null> {
  const query = Order.findById(orderId);
  if (session !== undefined) {
    query.session(session);
  }
  return query.lean<OrderRecord | null>().exec();
}

export async function findBuyerOrderRecordById(
  orderId: Types.ObjectId,
  buyerId: Types.ObjectId,
): Promise<OrderRecord | null> {
  return Order.findOne({ _id: orderId, buyerId }).lean<OrderRecord | null>().exec();
}

export async function findSellerOrderRecordById(
  orderId: Types.ObjectId,
  sellerId: Types.ObjectId,
): Promise<OrderRecord | null> {
  return Order.findOne({ _id: orderId, sellerId }).lean<OrderRecord | null>().exec();
}

export async function findBuyerOrderRecords(
  buyerId: Types.ObjectId,
  query: ListBuyerOrdersQueryInput,
): Promise<{ records: OrderRecord[]; total: number }> {
  const filter: Record<string, unknown> = { buyerId };
  applyOrderFilters(filter, query);

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Order.find(filter)
      .sort(buildOrderSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<OrderRecord[]>()
      .exec(),
    Order.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

async function buildSellerOrderSearchFilter(
  sellerId: Types.ObjectId,
  q: string,
): Promise<Record<string, unknown>> {
  const trimmed = q.trim();
  if (trimmed.length === 0) {
    return {};
  }

  const pattern = new RegExp(escapeRegex(trimmed), 'i');
  const [buyers, listings] = await Promise.all([
    User.find({
      $or: [{ name: pattern }, { email: pattern }, { businessName: pattern }],
    })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec(),
    Listing.find({ sellerId, title: pattern })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec(),
  ]);

  const or: Record<string, unknown>[] = [
    { buyerId: { $in: buyers.map((buyer) => buyer._id) } },
    { listingId: { $in: listings.map((listing) => listing._id) } },
  ];
  if (isObjectIdHex(trimmed)) {
    or.push({ _id: new Types.ObjectId(trimmed) });
  }
  return { $or: or };
}

export async function findSellerOrderRecords(
  sellerId: Types.ObjectId,
  query: ListSellerOrdersQueryInput,
): Promise<{ records: OrderRecord[]; total: number }> {
  const filter: Record<string, unknown> = { sellerId };
  applyOrderFilters(filter, query);
  if (query.q !== undefined) {
    Object.assign(filter, await buildSellerOrderSearchFilter(sellerId, query.q));
  }

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Order.find(filter)
      .sort(buildOrderSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<OrderRecord[]>()
      .exec(),
    Order.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function findListingRecordForOrder(
  listingId: Types.ObjectId,
  session?: ClientSession,
): Promise<OrderListingRecord | null> {
  const query = Listing.findById(listingId);
  if (session !== undefined) {
    query.session(session);
  }
  return query
    .select({
      _id: 1,
      title: 1,
      images: 1,
      price: 1,
      condition: 1,
      categoryId: 1,
      sellerId: 1,
      status: 1,
      deletedAt: 1,
      soldAt: 1,
      reservedOrderId: 1,
      reservationExpiresAt: 1,
    })
    .lean<OrderListingRecord | null>()
    .exec();
}

export async function findOrderUserRecordById(
  userId: Types.ObjectId,
  session?: ClientSession,
): Promise<OrderUserRecord | null> {
  const query = User.findById(userId);
  if (session !== undefined) {
    query.session(session);
  }
  return query
    .select({
      _id: 1,
      name: 1,
      email: 1,
      profileImage: 1,
      phone: 1,
      businessName: 1,
      role: 1,
      sellerStatus: 1,
      isBanned: 1,
    })
    .lean<OrderUserRecord | null>()
    .exec();
}

export async function findOrderCategoryNameById(
  categoryId: Types.ObjectId,
  session?: ClientSession,
): Promise<string | null> {
  const query = Category.findById(categoryId).select({ _id: 1, name: 1 });
  if (session !== undefined) {
    query.session(session);
  }
  const category = await query.lean<{ _id: Types.ObjectId; name: string } | null>().exec();
  return category?.name ?? null;
}

export async function hasActiveOrderForListing(
  listingId: Types.ObjectId,
  session?: ClientSession,
): Promise<boolean> {
  const query = Order.exists({
    listingId,
    status: { $in: [...ACTIVE_ORDER_STATUSES] },
  });
  if (session !== undefined) {
    query.session(session);
  }
  return (await query.exec()) !== null;
}

export async function reserveListingForOrder(
  listingId: Types.ObjectId,
  orderId: Types.ObjectId,
  session: ClientSession,
): Promise<boolean> {
  const reserved = await Listing.findOneAndUpdate(
    {
      _id: listingId,
      status: { $in: [...PUBLIC_LISTING_STATUSES] },
      deletedAt: null,
      soldAt: null,
      reservedOrderId: null,
    },
    { $set: { reservedOrderId: orderId } },
    { returnDocument: 'after', runValidators: true, session },
  )
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();
  return reserved !== null;
}

export async function releaseListingReservationForOrder(
  listingId: Types.ObjectId,
  orderId: Types.ObjectId,
  session: ClientSession,
): Promise<void> {
  await Listing.updateOne(
    { _id: listingId, reservedOrderId: orderId },
    { $unset: { reservedOrderId: 1, reservationExpiresAt: 1 } },
    { runValidators: true, session },
  ).exec();
}

export interface CreateOrderRecordInput {
  _id: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  amount: number;
  shippingAddress: ShippingAddress;
  listingSnapshot: ListingSnapshot;
  currency: string;
}

export async function createOrderRecord(
  data: CreateOrderRecordInput,
  session: ClientSession,
): Promise<OrderRecord> {
  const [created] = await Order.create(
    [
      {
        _id: data._id,
        buyerId: data.buyerId,
        sellerId: data.sellerId,
        listingId: data.listingId,
        amount: data.amount,
        status: 'pending',
        paymentStatus: 'unpaid',
        shippingAddress: data.shippingAddress,
        listingSnapshot: data.listingSnapshot,
        currency: data.currency,
      },
    ],
    { session },
  );
  if (created === undefined) {
    throw new Error('Created order could not be loaded');
  }
  return created.toObject() as OrderRecord;
}

export async function cancelOrderRecord(
  orderId: Types.ObjectId,
  buyerId: Types.ObjectId,
  reason: string | undefined,
  session: ClientSession,
): Promise<OrderRecord | null> {
  const set: Record<string, unknown> = {
    status: 'cancelled',
    cancelledAt: new Date(),
  };
  if (reason !== undefined) {
    set.cancellationReason = reason;
  }
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      buyerId,
      status: 'pending',
      paymentStatus: { $in: ['unpaid', 'failed'] },
    },
    { $set: set },
    { returnDocument: 'after', runValidators: true, session },
  )
    .lean<OrderRecord | null>()
    .exec();
}

export async function shipOrderRecord(
  orderId: Types.ObjectId,
  sellerId: Types.ObjectId,
): Promise<OrderRecord | null> {
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      sellerId,
      status: 'confirmed',
      paymentStatus: 'paid',
    },
    { $set: { status: 'shipped', shippedAt: new Date() } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<OrderRecord | null>()
    .exec();
}

export async function deliverOrderRecord(
  orderId: Types.ObjectId,
  buyerId: Types.ObjectId,
): Promise<OrderRecord | null> {
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      buyerId,
      status: 'shipped',
      paymentStatus: 'paid',
    },
    { $set: { status: 'delivered', deliveredAt: new Date() } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<OrderRecord | null>()
    .exec();
}

export async function deliverSellerOrderRecord(
  orderId: Types.ObjectId,
  sellerId: Types.ObjectId,
): Promise<OrderRecord | null> {
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      sellerId,
      status: 'shipped',
      paymentStatus: 'paid',
    },
    { $set: { status: 'delivered', deliveredAt: new Date() } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<OrderRecord | null>()
    .exec();
}

export async function findOrderUsersByIds(
  userIds: readonly Types.ObjectId[],
): Promise<OrderUserRecord[]> {
  if (userIds.length === 0) {
    return [];
  }
  return User.find({ _id: { $in: userIds } })
    .select({
      _id: 1,
      name: 1,
      email: 1,
      profileImage: 1,
      phone: 1,
      businessName: 1,
      role: 1,
      sellerStatus: 1,
      isBanned: 1,
    })
    .lean<OrderUserRecord[]>()
    .exec();
}

export async function findOrderListingsByIds(
  listingIds: readonly Types.ObjectId[],
): Promise<OrderListingRecord[]> {
  if (listingIds.length === 0) {
    return [];
  }
  return Listing.find({ _id: { $in: listingIds } })
    .select({
      _id: 1,
      title: 1,
      images: 1,
      price: 1,
      condition: 1,
      categoryId: 1,
      sellerId: 1,
      status: 1,
      deletedAt: 1,
      soldAt: 1,
      reservedOrderId: 1,
      reservationExpiresAt: 1,
    })
    .lean<OrderListingRecord[]>()
    .exec();
}

export async function findActiveOrderReviewsByIds(
  orderIds: readonly Types.ObjectId[],
): Promise<OrderReviewRecord[]> {
  if (orderIds.length === 0) {
    return [];
  }
  return Review.find({
    orderId: { $in: orderIds },
    isRemoved: { $ne: true },
  })
    .select({ _id: 1, orderId: 1, rating: 1, comment: 1, createdAt: 1 })
    .lean<OrderReviewRecord[]>()
    .exec();
}

export async function findLatestPaymentForOrder(
  orderId: Types.ObjectId,
): Promise<OrderPaymentRecord | null> {
  const payments = await Payment.find({ orderId })
    .sort({ createdAt: -1, _id: -1 })
    .select({
      _id: 1,
      orderId: 1,
      transactionId: 1,
      amount: 1,
      method: 1,
      status: 1,
      currency: 1,
      refundedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    })
    .lean<(OrderPaymentRecord & { paidAt?: Date })[]>()
    .exec();
  if (payments.length === 0) {
    return null;
  }
  const settled = payments.find(
    (payment) => payment.status === 'paid' || payment.status === 'refunded',
  );
  return settled ?? payments[0] ?? null;
}

export function isPublicListingStatusForOrder(status: string): boolean {
  return (PUBLIC_LISTING_STATUSES as readonly string[]).includes(status);
}
