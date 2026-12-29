import type { Types } from 'mongoose';
import { Order } from '../orders/order.model.js';
import { User } from '../users/user.model.js';

export async function countBuyerOrders(buyerId: Types.ObjectId): Promise<number> {
  return Order.countDocuments({ buyerId }).exec();
}

export async function sumBuyerPaidOrderAmount(buyerId: Types.ObjectId): Promise<number> {
  const rows = await Order.aggregate<{ totalAmountSpent: number }>([
    { $match: { buyerId, paymentStatus: 'paid' } },
    { $group: { _id: null, totalAmountSpent: { $sum: '$amount' } } },
  ]).exec();
  return rows[0]?.totalAmountSpent ?? 0;
}

export async function findUserWishlistCount(userId: Types.ObjectId): Promise<number> {
  const user = await User.findById(userId)
    .select({ wishlist: 1 })
    .lean<{ wishlist?: Types.ObjectId[] } | null>()
    .exec();
  return user?.wishlist?.length ?? 0;
}
