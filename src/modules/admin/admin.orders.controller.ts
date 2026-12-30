import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { Order } from '../orders/order.model.js';
import { Payment } from '../payments/payment.model.js';
import { User } from '../users/user.model.js';

interface ListAdminOrdersQuery {
  q?: string;
  status?: string;
  paymentStatus?: string;
  buyerId?: string;
  sellerId?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export async function listAdminOrdersHandler(req: Request, res: Response): Promise<void> {
  try {
    const {
      q,
      status,
      paymentStatus,
      buyerId,
      sellerId,
      page = 1,
      limit = 20,
      sort = 'createdAt',
    } = req.query as unknown as ListAdminOrdersQuery;

    const filter: Record<string, unknown> = {};

    if (q) {
      const pattern = { $regex: q, $options: 'i' };
      filter.$or = [
        { '_id': q },
        { 'buyerId': q },
        { 'sellerId': q },
      ];
    }

    if (status) {
      filter.status = status;
    }

    if (paymentStatus) {
      filter.paymentStatus = paymentStatus;
    }

    if (buyerId) {
      filter.buyerId = buyerId;
    }

    if (sellerId) {
      filter.sellerId = sellerId;
    }

    const sortOptions: Record<string, 1 | -1> = {};
    sortOptions[sort as string] = -1;

    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .populate('buyerId', 'name email profileImage')
        .populate('sellerId', 'name email profileImage')
        .lean(),
      Order.countDocuments(filter),
    ]);

    const formattedOrders = orders.map((order) => ({
      id: order._id.toString(),
      orderId: order._id.toString(),
      buyer: {
        id: order.buyerId?._id?.toString() || '',
        name: order.buyerId?.name || '',
        email: order.buyerId?.email || '',
        profileImage: order.buyerId?.profileImage || null,
      },
      seller: {
        id: order.sellerId?._id?.toString() || '',
        businessName: order.sellerId?.businessName || '',
        profileImage: order.sellerId?.profileImage || null,
      },
      listing: {
        id: order.listingId?.toString() || '',
        title: order.listingSnapshot?.title || '',
        image: order.listingSnapshot?.image || '',
      },
      amount: order.amount,
      currency: order.currency,
      status: order.status,
      paymentStatus: order.paymentStatus,
      createdAt: order.createdAt,
    }));

    res.status(200).json(
      successEnvelope({
        success: true,
        data: {
          orders: formattedOrders as any,
          meta: {
            page: Number(page),
            limit: Number(limit),
            total,
            totalPages: Math.ceil(total / limit),
          },
        },
      }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch admin orders', res.locals.requestId ?? 'unknown'),
    );
  }
}

export async function getAdminOrderHandler(req: Request, res: Response): Promise<void> {
  try {
    const { orderId } = req.params;

    const order = await Order.findById(orderId)
      .populate('buyerId', 'name email profileImage')
      .populate('sellerId', 'name email profileImage')
      .populate('listingId', 'title images price')
      .lean();

    if (!order) {
      res.status(404).json(
        errorEnvelope('NOT_FOUND', 'Order not found', res.locals.requestId ?? 'unknown'),
      );
      return;
    }

    res.status(200).json(
      successEnvelope({
        success: true,
        data: {
          id: order._id.toString(),
          orderId: order._id.toString(),
          buyer: {
            id: order.buyerId?._id?.toString() || '',
            name: order.buyerId?.name || '',
            email: order.buyerId?.email || '',
            profileImage: order.buyerId?.profileImage || null,
          },
          seller: {
            id: order.sellerId?._id?.toString() || '',
            businessName: order.sellerId?.businessName || '',
            profileImage: order.sellerId?.profileImage || null,
          },
          listing: {
            id: order.listingId?._id?.toString() || '',
            title: order.listingSnapshot?.title || '',
            image: order.listingSnapshot?.image || '',
            price: order.listingSnapshot?.price || 0,
          },
          amount: order.amount,
          currency: order.currency,
          status: order.status,
          paymentStatus: order.paymentStatus,
          shippingAddress: order.shippingAddress,
          createdAt: order.createdAt,
          confirmedAt: order.confirmedAt,
          shippedAt: order.shippedAt,
          deliveredAt: order.deliveredAt,
          cancelledAt: order.cancelledAt,
          refundedAt: order.refundedAt,
          cancellationReason: order.cancellationReason,
          refundReason: order.refundReason,
        },
      }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch order details', res.locals.requestId ?? 'unknown'),
    );
  }
}

export async function handleRefundHandler(req: Request, res: Response): Promise<void> {
  try {
    const { orderId } = req.params;
    const { reason, refundAmount } = req.body;

    const order = await Order.findById(orderId);

    if (!order) {
      res.status(404).json(
        errorEnvelope('NOT_FOUND', 'Order not found', res.locals.requestId ?? 'unknown'),
      );
      return;
    }

    if (order.paymentStatus !== 'paid') {
      res.status(400).json(
        errorEnvelope('BAD_REQUEST', 'Only paid orders can be refunded', res.locals.requestId ?? 'unknown'),
      );
      return;
    }

    order.paymentStatus = 'refunded';
    order.status = 'refunded';
    order.refundReason = reason;
    order.refundedAt = new Date();

    if (refundAmount && refundAmount > 0) {
      // We'll track refund via payment model, but for now just mark the order
      order.amount = refundAmount;
    }

    await order.save();

    // Create a payment record for the refund
    await Payment.create({
      orderId: order._id,
      transactionId: `refund_${order._id}`,
      amount: refundAmount || order.amount,
      method: 'refund',
      status: 'refunded',
      provider: 'stripe',
    });

    res.status(200).json(
      successEnvelope({
        success: true,
        data: {
          id: order._id.toString(),
          orderId: order._id.toString(),
          refundStatus: 'processing',
          refundAmount: refundAmount || order.amount,
          refundedAt: order.refundedAt,
        },
      }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to process refund', res.locals.requestId ?? 'unknown'),
    );
  }
}

export default {
  list: listAdminOrdersHandler,
  get: getAdminOrderHandler,
  refund: handleRefundHandler,
};