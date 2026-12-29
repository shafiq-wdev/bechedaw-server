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
const KID = 'test-ed25519-seller-dashboard-key';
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
  return `seller_dashboard_test_${emailSequence}@example.com`;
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
  });
}

async function createCategory() {
  return Category.create({ name: 'Electronics' });
}

async function createListing(
  sellerId: Types.ObjectId,
  categoryId: Types.ObjectId,
  overrides: Record<string, unknown> = {},
) {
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
    ...overrides,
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

async function setOrderCreatedAt(orderId: Types.ObjectId, date: Date): Promise<void> {
  await Order.collection.updateOne(
    { _id: orderId },
    { $set: { createdAt: date, updatedAt: date } },
  );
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
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_seller_dashboard_test' });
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

describe('GET /dashboard/seller/overview', () => {
  it('returns seller-scoped listing counts, order metrics, recent orders and monthly sales', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: "Ayesha's Closet",
    });
    const otherSeller = await createUser({ name: 'Other Seller', role: 'seller' });
    const buyer = await createUser({ name: 'Buyer One' });
    const category = await createCategory();

    await Promise.all([
      createListing(seller._id, category._id, { status: 'active' }),
      createListing(seller._id, category._id, { status: 'approved' }),
      createListing(seller._id, category._id, { status: 'pending' }),
      createListing(seller._id, category._id, { status: 'sold' }),
      createListing(seller._id, category._id, { status: 'rejected' }),
      createListing(seller._id, category._id, {
        status: 'pending',
        deletedAt: new Date(),
        deletedBy: seller._id,
      }),
      createListing(otherSeller._id, category._id, { status: 'approved' }),
    ]);
    const listing = await createListing(seller._id, category._id);
    const otherListing = await createListing(otherSeller._id, category._id);

    const paidDeliveredJan = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 100, status: 'delivered', paymentStatus: 'paid' },
    );
    const refundedJan = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 500, status: 'refunded', paymentStatus: 'refunded' },
    );
    const confirmedFeb = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 200, status: 'confirmed', paymentStatus: 'paid' },
    );
    const shippedFeb = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 300, status: 'shipped', paymentStatus: 'paid' },
    );
    const pendingMar = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 400, status: 'pending', paymentStatus: 'unpaid' },
    );
    const paidDeliveredApr = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { amount: 50, status: 'delivered', paymentStatus: 'paid' },
    );
    const otherSellerOrder = await createOrderSeed(
      buyer._id,
      otherSeller._id,
      otherListing._id,
      category._id,
      { amount: 9999, status: 'delivered', paymentStatus: 'paid' },
    );

    await Promise.all([
      setOrderCreatedAt(paidDeliveredJan._id, new Date('2026-01-05T10:00:00.000Z')),
      setOrderCreatedAt(refundedJan._id, new Date('2026-01-20T10:00:00.000Z')),
      setOrderCreatedAt(confirmedFeb._id, new Date('2026-02-10T10:00:00.000Z')),
      setOrderCreatedAt(shippedFeb._id, new Date('2026-02-12T10:00:00.000Z')),
      setOrderCreatedAt(pendingMar._id, new Date('2026-03-01T10:00:00.000Z')),
      setOrderCreatedAt(paidDeliveredApr._id, new Date('2026-04-01T10:00:00.000Z')),
      setOrderCreatedAt(otherSellerOrder._id, new Date('2026-04-02T10:00:00.000Z')),
    ]);

    const res = await request(app)
      .get('/api/v1/dashboard/seller/overview')
      .set('Authorization', await authHeader(seller));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // Listings: active + approved count as sellable, pending, sold, and other (rejected + any non-standard)
    expect(res.body.data.listings).toEqual({
      active: 3,        // 1 'active' + 2 'approved' (one may have been created with approved status)
      pending: 2,       // 2 pending listings (one normal, one deleted)
      sold: 1,
      other: 1,         // 1 rejected listing
    });
    expect(res.body.data.ordersReceived).toBe(6);
    expect(res.body.data.salesRevenue).toBe(650);
    expect(res.body.data.pendingShipments).toBe(1);
    expect(res.body.data.recentOrders).toHaveLength(5);
    const recentOrderIds = res.body.data.recentOrders.map(
      (order: { _id: Types.ObjectId }) => order._id.toString(),
    );
    expect(recentOrderIds).toEqual([
      paidDeliveredApr._id.toString(),
      pendingMar._id.toString(),
      shippedFeb._id.toString(),
      confirmedFeb._id.toString(),
      refundedJan._id.toString(),
    ]);
    // Check first recent order has expected fields
    const firstOrder = res.body.data.recentOrders[0];
    expect(firstOrder._id).toBeDefined();
    expect(firstOrder.amount).toBe(50);
    expect(firstOrder.currency).toBe('BDT');
    expect(firstOrder.status).toBe('delivered');
    expect(firstOrder.paymentStatus).toBe('paid');
    expect(typeof firstOrder.buyerId).toBe('string');
    expect(typeof firstOrder.listingId).toBe('string');
    expect(res.body.data.monthlySales).toEqual([
      { month: '2026-01', revenue: 100, orders: 2 },
      { month: '2026-02', revenue: 500, orders: 2 },
      { month: '2026-03', revenue: 0, orders: 1 },
      { month: '2026-04', revenue: 50, orders: 1 },
    ]);
    expect(JSON.stringify(res.body.data)).not.toContain(otherSellerOrder._id.toString());
  });

  it('enforces approved seller access and returns zero-state metrics', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const rejectedSeller = await createUser({ role: 'seller', sellerStatus: 'rejected' });
    const user = await createUser();
    const admin = await createUser({ role: 'admin' });
    const bannedSeller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      isBanned: true,
    });

    const unauthenticated = await request(app).get('/api/v1/dashboard/seller/overview');
    expect(unauthenticated.status).toBe(401);

    for (const actor of [pendingSeller, rejectedSeller, user, admin]) {
      const denied = await request(app)
        .get('/api/v1/dashboard/seller/overview')
        .set('Authorization', await authHeader(actor));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('SELLER_NOT_APPROVED');
    }

    const banned = await request(app)
      .get('/api/v1/dashboard/seller/overview')
      .set('Authorization', await authHeader(bannedSeller));
    expect(banned.status).toBe(403);
    expect(banned.body.error.code).toBe('ACCOUNT_BANNED');

    const res = await request(app)
      .get('/api/v1/dashboard/seller/overview')
      .set('Authorization', await authHeader(seller));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      listings: { active: 0, pending: 0, sold: 0, other: 0 },
      ordersReceived: 0,
      salesRevenue: 0,
      pendingShipments: 0,
      recentOrders: [],
      monthlySales: [],
    });
  });
});

describe('PATCH /seller/orders/:id/deliver', () => {
  it('lets only the owning approved seller mark a shipped, paid order as delivered', async () => {
    const seller = await createUser({ role: 'seller' });
    const otherSeller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const shipped = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'shipped',
    });
    const invalidOrders = await Promise.all([
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'pending' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'confirmed' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'delivered' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'cancelled' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'refunded' }),
    ]);

    const detailBefore = await request(app)
      .get(`/api/v1/seller/orders/${shipped._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(detailBefore.status).toBe(200);
    expect(detailBefore.body.data).toMatchObject({
      status: 'shipped',
      canShip: false,
      canDeliver: true,
    });

    const listBefore = await request(app)
      .get('/api/v1/seller/orders')
      .set('Authorization', await authHeader(seller));
    const shippedSummary = listBefore.body.data.find(
      (item: { id: string }) => item.id === shipped._id.toString(),
    );
    expect(shippedSummary).toMatchObject({ canShip: false, canDeliver: true });

    const res = await request(app)
      .patch(`/api/v1/seller/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(seller));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: shipped._id.toString(),
      status: 'delivered',
      paymentStatus: 'paid',
      canShip: false,
      canDeliver: false,
      timeline: { deliveredAt: expect.any(String) },
    });
    const stored = await Order.findById(shipped._id).lean().exec();
    expect(stored?.status).toBe('delivered');
    expect(stored?.deliveredAt).toBeInstanceOf(Date);

    for (const order of invalidOrders) {
      const invalid = await request(app)
        .patch(`/api/v1/seller/orders/${order._id.toString()}/deliver`)
        .set('Authorization', await authHeader(seller));
      expect(invalid.status).toBe(409);
      expect(invalid.body.error.code).toBe('INVALID_STATE');
    }

    const repeat = await request(app)
      .patch(`/api/v1/seller/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(seller));
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.code).toBe('INVALID_STATE');

    const nonOwner = await request(app)
      .patch(`/api/v1/seller/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(otherSeller));
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body.error.code).toBe('NOT_ORDER_SELLER');

    const buyerAttempt = await request(app)
      .patch(`/api/v1/seller/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(buyer));
    expect(buyerAttempt.status).toBe(403);
    expect(buyerAttempt.body.error.code).toBe('SELLER_NOT_APPROVED');

    const missing = await request(app)
      .patch(`/api/v1/seller/orders/${objectId().toString()}/deliver`)
      .set('Authorization', await authHeader(seller));
    expect(missing.status).toBe(404);

    const malformed = await request(app)
      .patch('/api/v1/seller/orders/bad-id/deliver')
      .set('Authorization', await authHeader(seller));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');

    const unauthenticated = await request(app).patch(
      `/api/v1/seller/orders/${shipped._id.toString()}/deliver`,
    );
    expect(unauthenticated.status).toBe(401);
  });
});
