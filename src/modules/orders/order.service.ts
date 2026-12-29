import mongoose, { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/authorize.js';
import { AppError } from '../../shared/errors.js';
import {
  cancelOrderRecord,
  createOrderRecord,
  deliverOrderRecord,
  deliverSellerOrderRecord,
  findActiveOrderReviewsByIds,
  findBuyerOrderRecordById,
  findBuyerOrderRecords,
  findLatestPaymentForOrder,
  findListingRecordForOrder,
  findOrderCategoryNameById,
  findOrderListingsByIds,
  findOrderRecordById,
  findOrderUserRecordById,
  findOrderUsersByIds,
  findSellerOrderRecordById,
  findSellerOrderRecords,
  hasActiveOrderForListing,
  isPublicListingStatusForOrder,
  releaseListingReservationForOrder,
  reserveListingForOrder,
  shipOrderRecord,
} from './order.repository.js';
import {
  buildPaginationMeta,
  serializeOrderDetail,
  serializeOrderSummary,
  serializeSellerOrderSummary,
  type OrderDetailViewer,
} from './order.serializer.js';
import type {
  OrderContext,
  OrderDetailDto,
  OrderListResult,
  OrderRecord,
  OrderSummaryDto,
  SellerOrderSummaryDto,
} from './order.types.js';
import type {
  CancelOrderBodyInput,
  CreateOrderInput,
  ListBuyerOrdersQueryInput,
  ListSellerOrdersQueryInput,
  ShipOrderBodyInput,
} from './order.validation.js';
import type { ListingSnapshot, ShippingAddress } from './order.model.js';
import { renderOrderReceiptHtml } from './order.receipt.js';

const CURRENCY = 'BDT';

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function uniqueObjectIds(values: readonly Types.ObjectId[]): Types.ObjectId[] {
  const unique = new Map<string, Types.ObjectId>();
  for (const value of values) {
    unique.set(value.toHexString(), value);
  }
  return [...unique.values()];
}

function listingUnavailableError(): AppError {
  return new AppError(409, 'LISTING_UNAVAILABLE', 'Listing is not available for purchase');
}

function invalidStateError(message: string): AppError {
  return new AppError(409, 'INVALID_STATE', message);
}

function notFoundError(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Resource not found');
}

function assertApprovedSeller(auth: AuthContext): void {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role !== 'seller' || auth.sellerStatus !== 'approved') {
    throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
  }
}

function assertCanCreateOrder(auth: AuthContext): void {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role === 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
  }
  if (auth.role === 'seller' && auth.sellerStatus !== 'approved') {
    throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
  }
}

function normalizeShippingAddress(address: CreateOrderInput['shippingAddress']): ShippingAddress {
  const normalized: ShippingAddress = {
    fullName: address.fullName,
    phone: address.phone,
    line1: address.line1,
    city: address.city,
  };
  if (address.area !== undefined) {
    normalized.area = address.area;
  }
  if (address.postalCode !== undefined) {
    normalized.postalCode = address.postalCode;
  }
  if (address.notes !== undefined) {
    normalized.notes = address.notes;
  }
  return normalized;
}

async function loadOrderContext(records: readonly OrderRecord[]): Promise<OrderContext> {
  const buyerIds = uniqueObjectIds(records.map((record) => record.buyerId));
  const sellerIds = uniqueObjectIds(records.map((record) => record.sellerId));
  const userIds = uniqueObjectIds([...buyerIds, ...sellerIds]);
  const listingIds = uniqueObjectIds(records.map((record) => record.listingId));
  const orderIds = records.map((record) => record._id);

  const [users, listings, reviews] = await Promise.all([
    findOrderUsersByIds(userIds),
    findOrderListingsByIds(listingIds),
    findActiveOrderReviewsByIds(orderIds),
  ]);

  const usersById = new Map(users.map((user) => [user._id.toHexString(), user]));
  return {
    buyers: new Map(
      records.map((record) => [
        record.buyerId.toHexString(),
        usersById.get(record.buyerId.toHexString()) ?? {
          _id: record.buyerId,
          name: 'Unknown user',
        },
      ]),
    ),
    sellers: new Map(
      records.map((record) => [
        record.sellerId.toHexString(),
        usersById.get(record.sellerId.toHexString()) ?? {
          _id: record.sellerId,
          name: 'Unknown seller',
        },
      ]),
    ),
    listings: new Map(listings.map((listing) => [listing._id.toHexString(), listing])),
    reviews: new Map(reviews.map((review) => [review.orderId.toHexString(), review])),
  };
}

async function buildOrderDetail(
  record: OrderRecord,
  viewer: OrderDetailViewer,
): Promise<OrderDetailDto> {
  const [context, payment] = await Promise.all([
    loadOrderContext([record]),
    findLatestPaymentForOrder(record._id),
  ]);
  return serializeOrderDetail(record, context, payment, viewer);
}

export async function createOrder(
  auth: AuthContext,
  input: CreateOrderInput,
): Promise<OrderDetailDto> {
  assertCanCreateOrder(auth);
  const buyerId = toObjectId(auth.userId);
  const listingId = toObjectId(input.listingId);

  let createdOrderId: Types.ObjectId | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      createdOrderId = null;
      const listing = await findListingRecordForOrder(listingId, session);
      if (listing === null) {
        throw new AppError(404, 'LISTING_NOT_FOUND', 'Listing not found');
      }
      if (listing.sellerId.equals(buyerId)) {
        throw new AppError(400, 'CANNOT_BUY_OWN_LISTING', 'You cannot buy your own listing');
      }
      if (
        listing.deletedAt !== undefined ||
        !isPublicListingStatusForOrder(listing.status) ||
        listing.soldAt !== undefined ||
        listing.reservedOrderId !== undefined
      ) {
        throw listingUnavailableError();
      }

      const seller = await findOrderUserRecordById(listing.sellerId, session);
      if (
        seller === null ||
        seller.role !== 'seller' ||
        seller.sellerStatus !== 'approved' ||
        seller.isBanned === true
      ) {
        throw listingUnavailableError();
      }

      if (await hasActiveOrderForListing(listing._id, session)) {
        throw listingUnavailableError();
      }

      const orderId = new Types.ObjectId();
      const reserved = await reserveListingForOrder(listing._id, orderId, session);
      if (!reserved) {
        throw listingUnavailableError();
      }

      const categoryName = await findOrderCategoryNameById(listing.categoryId, session);
      const snapshot: ListingSnapshot = {
        title: listing.title,
        image: listing.images[0] ?? '',
        price: listing.price,
        condition: listing.condition,
        categoryId: listing.categoryId,
      };
      if (categoryName !== null) {
        snapshot.categoryName = categoryName;
      }

      await createOrderRecord(
        {
          _id: orderId,
          buyerId,
          sellerId: listing.sellerId,
          listingId: listing._id,
          amount: listing.price,
          shippingAddress: normalizeShippingAddress(input.shippingAddress),
          listingSnapshot: snapshot,
          currency: CURRENCY,
        },
        session,
      );
      createdOrderId = orderId;
    });
  } finally {
    await session.endSession();
  }

  if (createdOrderId === null) {
    throw new Error('Order creation did not produce an order');
  }
  const record = await findOrderRecordById(createdOrderId);
  if (record === null) {
    throw new Error('Created order could not be reloaded');
  }
  return buildOrderDetail(record, 'buyer');
}

export async function listBuyerOrders(
  auth: AuthContext,
  query: ListBuyerOrdersQueryInput,
): Promise<OrderListResult<OrderSummaryDto>> {
  const buyerId = toObjectId(auth.userId);
  const { records, total } = await findBuyerOrderRecords(buyerId, query);
  const context = await loadOrderContext(records);
  return {
    data: records.map((record) => serializeOrderSummary(record, context)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function listSellerOrders(
  auth: AuthContext,
  query: ListSellerOrdersQueryInput,
): Promise<OrderListResult<SellerOrderSummaryDto>> {
  assertApprovedSeller(auth);
  const sellerId = toObjectId(auth.userId);
  const { records, total } = await findSellerOrderRecords(sellerId, query);
  const context = await loadOrderContext(records);
  return {
    data: records.map((record) => serializeSellerOrderSummary(record, context)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getBuyerOrderDetail(
  auth: AuthContext,
  orderId: string,
): Promise<OrderDetailDto> {
  const record = await findBuyerOrderRecordById(toObjectId(orderId), toObjectId(auth.userId));
  if (record === null) {
    throw notFoundError();
  }
  return buildOrderDetail(record, 'buyer');
}

export interface OrderReceiptFile {
  filename: string;
  html: string;
}

export async function getBuyerOrderReceipt(
  auth: AuthContext,
  orderId: string,
): Promise<OrderReceiptFile> {
  const record = await findBuyerOrderRecordById(toObjectId(orderId), toObjectId(auth.userId));
  if (record === null) {
    throw notFoundError();
  }
  if (record.paymentStatus !== 'paid') {
    throw invalidStateError('Receipt is only available for paid orders');
  }
  const order = await buildOrderDetail(record, 'buyer');
  return {
    filename: `bechedaw-receipt-${order.id}.html`,
    html: renderOrderReceiptHtml(order),
  };
}

export async function getSellerOrderDetail(
  auth: AuthContext,
  orderId: string,
): Promise<OrderDetailDto> {
  assertApprovedSeller(auth);
  const record = await findSellerOrderRecordById(toObjectId(orderId), toObjectId(auth.userId));
  if (record === null) {
    throw notFoundError();
  }
  return buildOrderDetail(record, 'seller');
}

export async function cancelBuyerOrder(
  auth: AuthContext,
  orderId: string,
  input: CancelOrderBodyInput,
): Promise<OrderDetailDto> {
  const id = toObjectId(orderId);
  const buyerId = toObjectId(auth.userId);
  let cancelled: OrderRecord | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      cancelled = null;
      const existing = await findOrderRecordById(id, session);
      if (existing === null) {
        throw notFoundError();
      }
      if (!existing.buyerId.equals(buyerId)) {
        throw new AppError(403, 'NOT_ORDER_BUYER', 'Only the order buyer can cancel this order');
      }
      if (existing.status === 'cancelled') {
        cancelled = existing;
        return;
      }
      if (
        existing.status !== 'pending' ||
        (existing.paymentStatus !== 'unpaid' && existing.paymentStatus !== 'failed')
      ) {
        throw invalidStateError('Order can only be cancelled before payment is completed');
      }

      const updated = await cancelOrderRecord(id, buyerId, input.reason, session);
      if (updated === null) {
        throw invalidStateError('Order can only be cancelled before payment is completed');
      }
      await releaseListingReservationForOrder(existing.listingId, existing._id, session);
      cancelled = updated;
    });
  } finally {
    await session.endSession();
  }

  if (cancelled === null) {
    throw invalidStateError('Order could not be cancelled');
  }
  return buildOrderDetail(cancelled, 'buyer');
}

export async function deliverBuyerOrder(
  auth: AuthContext,
  orderId: string,
): Promise<OrderDetailDto> {
  const id = toObjectId(orderId);
  const buyerId = toObjectId(auth.userId);
  const existing = await findOrderRecordById(id);
  if (existing === null) {
    throw notFoundError();
  }
  if (!existing.buyerId.equals(buyerId)) {
    throw new AppError(403, 'NOT_ORDER_BUYER', 'Only the order buyer can confirm delivery');
  }
  if (existing.status !== 'shipped' || existing.paymentStatus !== 'paid') {
    throw invalidStateError('Only shipped orders can be marked as delivered');
  }

  const updated = await deliverOrderRecord(id, buyerId);
  if (updated === null) {
    throw invalidStateError('Only shipped orders can be marked as delivered');
  }
  return buildOrderDetail(updated, 'buyer');
}

export async function deliverSellerOrder(
  auth: AuthContext,
  orderId: string,
): Promise<OrderDetailDto> {
  assertApprovedSeller(auth);
  const id = toObjectId(orderId);
  const sellerId = toObjectId(auth.userId);
  const existing = await findOrderRecordById(id);
  if (existing === null) {
    throw notFoundError();
  }
  if (!existing.sellerId.equals(sellerId)) {
    throw new AppError(403, 'NOT_ORDER_SELLER', 'Only the order seller can mark it as delivered');
  }
  if (existing.status !== 'shipped' || existing.paymentStatus !== 'paid') {
    throw invalidStateError('Only shipped, paid orders can be marked as delivered');
  }

  const updated = await deliverSellerOrderRecord(id, sellerId);
  if (updated === null) {
    throw invalidStateError('Only shipped, paid orders can be marked as delivered');
  }
  return buildOrderDetail(updated, 'seller');
}

export async function shipSellerOrder(
  auth: AuthContext,
  orderId: string,
  _input: ShipOrderBodyInput,
): Promise<OrderDetailDto> {
  assertApprovedSeller(auth);
  const id = toObjectId(orderId);
  const sellerId = toObjectId(auth.userId);
  const existing = await findOrderRecordById(id);
  if (existing === null) {
    throw notFoundError();
  }
  if (!existing.sellerId.equals(sellerId)) {
    throw new AppError(403, 'NOT_ORDER_SELLER', 'Only the order seller can mark it as shipped');
  }
  if (existing.status !== 'confirmed' || existing.paymentStatus !== 'paid') {
    throw invalidStateError('Only paid, confirmed orders can be marked as shipped');
  }

  const updated = await shipOrderRecord(id, sellerId);
  if (updated === null) {
    throw invalidStateError('Only paid, confirmed orders can be marked as shipped');
  }
  return buildOrderDetail(updated, 'seller');
}
