import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthMiddleware } from '../../src/middleware/authenticate.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { notFound } from '../../src/middleware/not-found.js';
import { assignRequestId, exposeRequestId } from '../../src/middleware/request-context.js';
import { Category } from '../../src/modules/categories/category.model.js';
import { Listing } from '../../src/modules/listings/listing.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Payment } from '../../src/modules/payments/payment.model.js';
import { Review } from '../../src/modules/reviews/review.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { createApiRouter } from '../../src/routes/index.js';
import type {
  OrderPaymentStatus,
  OrderStatus,
  SellerStatus,
  UserRole,
} from '../../src/shared/domain-enums.js';

const ISSUER = 'http://localhost:3000';
const AUDIENCE = 'bechedaw-api';
const KID = 'test-ed25519-dashboard-key';
const validImage = 'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg';
const validShippingAddress = {
  fullName: 'Ayesha Rahman',
  phone: '+8801712345678',
  line1: 'House 12, Road 5',
  city: 'Dhaka',
  area: 'Dhanmondi',
  postalCode: '1205',
};

let mongod: MongoMemoryReplSet;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let app: Express;
let emailSequence = 0;

function nextEmail(): string {
  emailSequence += 1;
  return `dashboard_test_${emailSequence}@example.com`;
}

function objectId(): Types.ObjectId {
  return new Types.ObjectId();
}

interface CreateUserInput {
  name?: string;
  role?: UserRole;
  sellerStatus?: SellerStatus;
  isBanned?: boolean;
  businessName?: string;
  wishlist?: Types.ObjectId[];
}

async function createUser(input: CreateUserInput = {}) {
  const role = input.role ?? 'user';
  return User.create({
    name: input.name ?? 'Test User',
    email: nextEmail(),
    role,
    ...(role === 'seller' ? { sellerStatus: input.sellerStatus ?? 'approved' } : {}),
    isBanned: input.isBanned ?? false,
    ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
    ...(input.wishlist !== undefined ? { wishlist: input.wishlist } : {}),
  });
}

async function createListing(sellerId: Types.ObjectId, categoryId: Types.ObjectId) {
  return Listing.create({
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: [validImage],
    price: 100,
    categoryId,
    condition: 'used',
    location: 'Dhanmondi, Dhaka',
    sellerId,
    status: 'approved',
  });
}

async function createOrderSeed(
  buyerId: Types.ObjectId,
  sellerId: Types.ObjectId,
  listingId: Types.ObjectId,
  categoryId: Types.ObjectId,
  overrides: Record<string, unknown> = {},
) {
  const status = (overrides.status as OrderStatus | undefined) ?? 'delivered';
  const defaultPaymentStatus: OrderPaymentStatus =
    status === 'confirmed' || status === 'shipped' || status === 'delivered'
      ? 'paid'
      : status === 'refunded'
        ? 'refunded'
        : 'unpaid';
  const paymentStatus =
    (overrides.paymentStatus as OrderPaymentStatus | undefined) ?? defaultPaymentStatus;
  return Order.create({
    buyerId,
    sellerId,
    listingId,
    amount: 100,
    shippingAddress: validShippingAddress,
    listingSnapshot: {
      title: 'Mirrorless camera kit',
      image: validImage,
      price: 100,
      condition: 'used',
      categoryId,
      categoryName: 'Electronics',
    },
    currency: 'BDT',
    ...overrides,
    status,
    paymentStatus,
  });
}

async function signToken(subject: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'EdDSA', kid: KID })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + 15 * 60)
    .setSubject(subject)
    .sign(privateKey);
}

async function authHeader(user: { _id: Types.ObjectId }): Promise<string> {
  return `Bearer ${await signToken(user._id.toString())}`;
}

function createTestApp(): Express {
  const testApp = express();
  testApp.disable('x-powered-by');
  testApp.use(assignRequestId);
  testApp.use(exposeRequestId);
  testApp.use(express.json());

  const authenticate = createAuthMiddleware({
    jwksUrl: `${jwksBaseUrl}/jwks`,
    issuer: ISSUER,
    audience: AUDIENCE,
    cooldownDuration: 1_000,
    timeoutDuration: 1_000,
  });

  testApp.use('/api/v1', createApiRouter(authenticate));
  testApp.use(notFound);
  testApp.use(errorHandler);
  return testApp;
}

beforeAll(async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_dashboard_test' });
  await Promise.all([
    User.init(),
    Category.init(),
    Listing.init(),
    Order.init(),
    Payment.init(),
    Review.init(),
  ]);

  const keyPair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = keyPair.privateKey;
  const publicJwk = await exportJWK(keyPair.publicKey);
  const publicJwks = { keys: [{ ...publicJwk, kid: KID, alg: 'EdDSA', use: 'sig' }] };

  jwksServer = createServer((req, res) => {
    if (req.url === '/jwks') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(publicJwks));
      return;
    }
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'jwks unavailable' }));
  });
  await new Promise<void>((resolve) => {
    jwksServer.listen(0, '127.0.0.1', () => resolve());
  });
  const address = jwksServer.address() as AddressInfo;
  jwksBaseUrl = `http://127.0.0.1:${address.port}`;

  app = createTestApp();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    jwksServer.close((error) => (error ? reject(error) : resolve()));
  });
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Payment.deleteMany({}),
    Review.deleteMany({}),
    Order.deleteMany({}),
    Listing.deleteMany({}),
    Category.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe('GET /dashboard/user/overview', () => {
  it('returns buyer stats, latest five orders and latest five reviews scoped to the caller', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: "Ayesha's Closet",
    });
    const buyer = await createUser({ name: 'Buyer One' });
    const otherBuyer = await createUser({ name: 'Buyer Two' });
    const category = await Category.create({ name: 'Electronics' });
    const listing = await createListing(seller._id, category._id);
    const savedListingIds = [objectId(), objectId()];
    await User.updateOne(
      { _id: buyer._id },
      { $set: { wishlist: savedListingIds } },
    );

    const paidAmounts = [100, 200, 300, 400, 500, 600];
    const buyerOrders = [];
    for (let index = 0; index < paidAmounts.length; index += 1) {
      const order = await createOrderSeed(
        buyer._id,
        seller._id,
        listing._id,
        category._id,
        { amount: paidAmounts[index], status: 'delivered', paymentStatus: 'paid' },
      );
      const createdAt = new Date(`2026-01-0${index + 1}T10:00:00.000Z`);
      await Order.collection.updateOne(
        { _id: order._id },
        { $set: { createdAt, updatedAt: createdAt } },
      );
      buyerOrders.push(order);
    }
    const refundedOrder = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 700, status: 'refunded', paymentStatus: 'refunded' },
    );
    const pendingOrder = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 800, status: 'pending', paymentStatus: 'unpaid' },
    );
    for (const [order, day] of [
      [refundedOrder, 7],
      [pendingOrder, 8],
    ] as const) {
      const createdAt = new Date(`2026-01-0${day}T10:00:00.000Z`);
      await Order.collection.updateOne(
        { _id: order._id },
        { $set: { createdAt, updatedAt: createdAt } },
      );
    }

    const otherOrder = await createOrderSeed(
      otherBuyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 9999, status: 'delivered', paymentStatus: 'paid' },
    );
    await Order.collection.updateOne(
      { _id: otherOrder._id },
      { $set: { createdAt: new Date('2026-01-09T10:00:00.000Z') } },
    );

    for (let index = 0; index < buyerOrders.length; index += 1) {
      const review = await Review.create({
        orderId: buyerOrders[index]._id,
        reviewerId: buyer._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: (index % 5) + 1,
        comment: `Review number ${index + 1}`,
      });
      const createdAt = new Date(`2026-01-0${index + 1}T12:00:00.000Z`);
      await Review.collection.updateOne(
        { _id: review._id },
        { $set: { createdAt } },
      );
    }
    await Review.create({
      orderId: otherOrder._id,
      reviewerId: otherBuyer._id,
      sellerId: seller._id,
      listingId: listing._id,
      rating: 5,
      comment: 'Other buyer review',
    });

    const res = await request(app)
      .get('/api/v1/dashboard/user/overview')
      .set('Authorization', await authHeader(buyer));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.stats).toEqual({
      totalOrders: 8,
      totalAmountSpent: 2100,
      wishlistCount: 2,
    });
    expect(res.body.data.recentOrders).toHaveLength(5);
    expect(res.body.data.recentOrders.map((order: { id: string }) => order.id)).toEqual([
      pendingOrder._id.toString(),
      refundedOrder._id.toString(),
      buyerOrders[5]._id.toString(),
      buyerOrders[4]._id.toString(),
      buyerOrders[3]._id.toString(),
    ]);
    expect(res.body.data.recentOrders[0]).toMatchObject({
      amount: 800,
      currency: 'BDT',
      status: 'pending',
      paymentStatus: 'unpaid',
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit' },
      seller: { id: seller._id.toString(), businessName: "Ayesha's Closet" },
    });
    expect(res.body.data.recentReviews).toHaveLength(5);
    expect(res.body.data.recentReviews.map((review: { id: string }) => review.id)).toHaveLength(5);
    expect(
      res.body.data.recentReviews.map((review: { orderId: string }) => review.orderId),
    ).toEqual([
      buyerOrders[5]._id.toString(),
      buyerOrders[4]._id.toString(),
      buyerOrders[3]._id.toString(),
      buyerOrders[2]._id.toString(),
      buyerOrders[1]._id.toString(),
    ]);
    expect(res.body.data.recentReviews[0]).toMatchObject({
      rating: 1,
      comment: 'Review number 6',
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit' },
    });
  });

  it('enforces authentication and role access rules', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const admin = await createUser({ role: 'admin' });
    const banned = await createUser({ isBanned: true });

    const unauthenticated = await request(app).get('/api/v1/dashboard/user/overview');
    expect(unauthenticated.status).toBe(401);

    const adminRes = await request(app)
      .get('/api/v1/dashboard/user/overview')
      .set('Authorization', await authHeader(admin));
    expect(adminRes.status).toBe(403);

    const bannedRes = await request(app)
      .get('/api/v1/dashboard/user/overview')
      .set('Authorization', await authHeader(banned));
    expect(bannedRes.status).toBe(403);
    expect(bannedRes.body.error.code).toBe('ACCOUNT_BANNED');

    const pendingRes = await request(app)
      .get('/api/v1/dashboard/user/overview')
      .set('Authorization', await authHeader(pendingSeller));
    expect(pendingRes.status).toBe(403);

    const sellerRes = await request(app)
      .get('/api/v1/dashboard/user/overview')
      .set('Authorization', await authHeader(seller));
    expect(sellerRes.status).toBe(200);
    expect(sellerRes.body.data).toEqual({
      stats: { totalOrders: 0, totalAmountSpent: 0, wishlistCount: 0 },
      recentOrders: [],
      recentReviews: [],
    });
  });
});
