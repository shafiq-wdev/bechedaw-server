import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { Payment } from '../payments/payment.model.js';
import { Order } from '../orders/order.model.js';
import { User } from '../users/user.model.js';

interface ListAdminTransactionsQuery {
  q?: string;
  status?: string;
  method?: string;
  buyerId?: string;
  sellerId?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export async function listAdminTransactionsHandler(req: Request, res: Response): Promise<void> {
  try {
    const {
      q,
      status,
      method,
      buyerId,
      sellerId,
      page = 1,
      limit = 20,
      sort = 'createdAt',
    } = req.query as unknown as ListAdminTransactionsQuery;

    const filter: Record<string, unknown> = {};

    if (q) {
      const pattern = { $regex: q, $options: 'i' };
      filter.$or = [
        { transactionId: pattern },
        { 'orderId': q },
      ];
    }

    if (status) {
      filter.status = status;
    }

    if (method) {
      filter.method = { $regex: method, $options: 'i' };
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

    const [transactions, total] = await Promise.all([
      Payment.find(filter)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .populate('orderId', 'buyerId sellerId amount status')
        .populate('orderId.buyerId', 'name email profileImage')
        .populate('orderId.sellerId', 'name email profileImage')
        .lean(),
      Payment.countDocuments(filter),
    ]);

    const formattedTransactions = transactions.map((payment) => ({
      id: payment._id.toString(),
      transactionId: payment.transactionId,
      orderId: payment.orderId?._id?.toString() || '',
      buyer: {
        id: payment.orderId?.buyerId?._id?.toString() || '',
        name: payment.orderId?.buyerId?.name || '',
        email: payment.orderId?.buyerId?.email || '',
        profileImage: payment.orderId?.buyerId?.profileImage || null,
      },
      seller: {
        id: payment.orderId?.sellerId?._id?.toString() || '',
        businessName: payment.orderId?.sellerId?.businessName || '',
        profileImage: payment.orderId?.sellerId?.profileImage || null,
      },
      amount: payment.amount,
      currency: payment.currency || 'BDT',
      method: payment.method,
      status: payment.status,
      createdAt: payment.createdAt,
    }));

    res.status(200).json(
      successEnvelope({
        success: true,
        data: {
          transactions: formattedTransactions as any,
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
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch admin transactions', res.locals.requestId ?? 'unknown'),
    );
  }
}

export default {
  list: listAdminTransactionsHandler,
};