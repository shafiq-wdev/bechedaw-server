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
const KID = 'test-ed25519-order-key';

const validImage = 'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg';
const updatedImage = 'https://res.cloudinary.com/bechedaw/image/upload/listing-updated.jpg';

const validShippingAddress = {
  fullName: 'Ayesha Rahman',
  phone: '+8801712345678',
  line1: 'House 12, Road 5',
  city: 'Dhaka',
  area: 'Dhanmondi',
  postalCode: '1205',
  notes: 'Call before delivery',
};

let mongod: MongoMemoryReplSet;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let publicJwks: { keys: Record<string, unknown>[] } = { keys: [] };
let app: Express;

let emailSequence = 0;
function nextEmail(): string {
  emailSequence += 1;
  return `orders_test_${emailSequence}@example.com`;
}

function objectId(): Types.ObjectId {
  return new Types.ObjectId();
}

interface CreateUserInput {
  name?: string;
  email?: string;
  role?: UserRole;
  sellerStatus?: SellerStatus | null;
  isBanned?: boolean;
  businessName?: string;
  profileImage?: string;
  phone?: string;
  address?: string;
}

async function createUser(input: CreateUserInput = {}) {
  const role = input.role ?? 'user';
  return User.create({
    name: input.name ?? 'Test User',
    email: input.email ?? nextEmail(),
    role,
    ...(role === 'seller' ? { sellerStatus: input.sellerStatus ?? 'approved' } : {}),
    ...(input.sellerStatus === null ? { sellerStatus: null } : {}),
    isBanned: input.isBanned ?? false,
    ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
    ...(input.profileImage !== undefined ? { profileImage: input.profileImage } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
  });
}

async function createCategory(name = 'Electronics', overrides: Record<string, unknown> = {}) {
  return Category.create({ name, ...overrides });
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
    price: 28500,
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
  const status = (overrides.status as OrderStatus | undefined) ?? 'pending';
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
    amount: 28500,
    shippingAddress: validShippingAddress,
    listingSnapshot: {
      title: 'Mirrorless camera kit',
      image: validImage,
      price: 28500,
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

function orderPayload(listingId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return {
    listingId: listingId.toString(),
    shippingAddress: { ...validShippingAddress },
    ...overrides,
  };
}

async function createPaidPayment(orderId: Types.ObjectId, amount: number, overrides: object = {}) {
  return Payment.create({
    orderId,
    transactionId: `txn_${objectId().toString()}`,
    amount,
    method: 'sslcommerz',
    status: 'paid',
    provider: 'sslcommerz',
    currency: 'BDT',
    gatewayResponse: { secretCardPayload: 'do-not-expose' },
    ...overrides,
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

async function setOrderCreatedAt(orderId: Types.ObjectId, date: Date): Promise<void> {
  await Order.collection.updateOne(
    { _id: orderId },
    { $set: { createdAt: date, updatedAt: date } },
  );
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
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_orders_test' });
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
  publicJwks = { keys: [{ ...publicJwk, kid: KID, alg: 'EdDSA', use: 'sig' }] };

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

describe('POST /orders order creation', () => {
  it('creates a pending/unpaid order with server-derived amount, seller, snapshots and reservation', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: 'Ayesha Closet',
      profileImage: 'https://cdn.example.com/avatars/seller.jpg',
      phone: '+8801711111111',
    });
    const buyer = await createUser({
      name: 'Buyer One',
      profileImage: 'https://cdn.example.com/avatars/buyer.jpg',
      phone: '+8801722222222',
    });
    const category = await createCategory('Electronics');
    const listing = await createListing(seller._id, category._id, {
      title: 'Sony A6400 kit',
      images: [validImage],
      price: 28500,
      status: 'approved',
    });

    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(buyer))
      .send(
        orderPayload(listing._id, {
          shippingAddress: {
            ...validShippingAddress,
            fullName: '  Ayesha Rahman  ',
            notes: '  Call before delivery  ',
          },
        }),
      );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      listing: {
        id: listing._id.toString(),
        title: 'Sony A6400 kit',
        image: validImage,
      },
      seller: {
        id: seller._id.toString(),
        businessName: 'Ayesha Closet',
        profileImage: 'https://cdn.example.com/avatars/seller.jpg',
      },
      buyer: {
        id: buyer._id.toString(),
        name: 'Buyer One',
        profileImage: 'https://cdn.example.com/avatars/buyer.jpg',
      },
      amount: 28500,
      currency: 'BDT',
      status: 'pending',
      paymentStatus: 'unpaid',
      shippingAddress: {
        fullName: 'Ayesha Rahman',
        phone: '+8801712345678',
        line1: 'House 12, Road 5',
        city: 'Dhaka',
        area: 'Dhanmondi',
        postalCode: '1205',
        notes: 'Call before delivery',
      },
      listingSnapshot: {
        title: 'Sony A6400 kit',
        image: validImage,
        price: 28500,
        condition: 'used',
        categoryId: category._id.toString(),
        categoryName: 'Electronics',
      },
      timeline: {
        createdAt: expect.any(String),
        confirmedAt: null,
        shippedAt: null,
        deliveredAt: null,
        cancelledAt: null,
        refundedAt: null,
      },
      payment: null,
      review: null,
      hasReview: false,
      canPay: true,
      canCancel: true,
      canDeliver: false,
      canReview: false,
      canShip: false,
      cancellationReason: null,
      refundReason: null,
    });
    expect(res.body.data.id).toMatch(/^[0-9a-f]{24}$/);
    expect(res.body.data.createdAt).toBe(res.body.data.timeline.createdAt);
    expect(JSON.stringify(res.body)).not.toContain(seller.email);
    expect(JSON.stringify(res.body)).not.toContain('+8801711111111');

    const stored = await Order.findById(res.body.data.id).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.buyerId.equals(buyer._id)).toBe(true);
    expect(stored?.sellerId.equals(seller._id)).toBe(true);
    expect(stored?.listingId.equals(listing._id)).toBe(true);
    expect(stored?.amount).toBe(28500);
    expect(stored?.status).toBe('pending');
    expect(stored?.paymentStatus).toBe('unpaid');
    expect(stored?.currency).toBe('BDT');
    expect(stored?.listingSnapshot?.categoryName).toBe('Electronics');
    expect(stored?.shippingAddress.fullName).toBe('Ayesha Rahman');

    const storedListing = await Listing.findById(listing._id).lean().exec();
    expect(storedListing?.reservedOrderId?.toString()).toBe(res.body.data.id);
  });

  it('allows an approved seller to buy another seller listing and accepts active listings', async () => {
    const seller = await createUser({ name: 'Seller One', role: 'seller' });
    const buyerSeller = await createUser({
      name: 'Seller Buyer',
      role: 'seller',
      sellerStatus: 'approved',
    });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, { status: 'active' });

    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(buyerSeller))
      .send(orderPayload(listing._id));

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      buyer: { id: buyerSeller._id.toString(), name: 'Seller Buyer' },
      seller: { id: seller._id.toString() },
      status: 'pending',
      paymentStatus: 'unpaid',
      amount: 28500,
    });
  });

  it('rejects unauthenticated, admin, pending-seller and banned callers', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const admin = await createUser({ role: 'admin' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const bannedBuyer = await createUser({ isBanned: true });
    const payload = orderPayload(listing._id);

    const unauthenticated = await request(app).post('/api/v1/orders').send(payload);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    for (const [actor, status, code] of [
      [admin, 403, 'FORBIDDEN'],
      [pendingSeller, 403, 'SELLER_NOT_APPROVED'],
      [bannedBuyer, 403, 'ACCOUNT_BANNED'],
    ] as const) {
      const res = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', await authHeader(actor))
        .send(payload);
      expect(res.status).toBe(status);
      expect(res.body.error.code).toBe(code);
    }

    expect(await Order.countDocuments()).toBe(0);
    const storedListing = await Listing.findById(listing._id).lean().exec();
    expect(storedListing?.reservedOrderId).toBeUndefined();
  });

  it('rejects buying own listing with CANNOT_BUY_OWN_LISTING', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);

    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(seller))
      .send(orderPayload(listing._id));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CANNOT_BUY_OWN_LISTING');
    expect(await Order.countDocuments()).toBe(0);

    const storedListing = await Listing.findById(listing._id).lean().exec();
    expect(storedListing?.reservedOrderId).toBeUndefined();
  });

  it('rejects malformed, missing and server-managed request fields', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const token = await authHeader(buyer);

    const invalidBodies: Record<string, unknown>[] = [
      {},
      orderPayload(listing._id, { listingId: 'not-an-object-id' }),
      { listingId: listing._id.toString() },
      orderPayload(listing._id, {
        shippingAddress: { ...validShippingAddress, phone: 'not-a-phone' },
      }),
      orderPayload(listing._id, {
        shippingAddress: { ...validShippingAddress, fullName: '   ' },
      }),
      orderPayload(listing._id, {
        shippingAddress: { ...validShippingAddress, city: undefined },
      }),
      orderPayload(listing._id, {
        shippingAddress: { ...validShippingAddress, extra: 'nope' },
      }),
      orderPayload(listing._id, { amount: 1 }),
      orderPayload(listing._id, { status: 'confirmed' }),
      orderPayload(listing._id, { paymentStatus: 'paid' }),
      orderPayload(listing._id, { sellerId: seller._id.toString() }),
      orderPayload(listing._id, { buyerId: buyer._id.toString() }),
      orderPayload(listing._id, { currency: 'USD' }),
      orderPayload(listing._id, { listingSnapshot: { title: 'Fake' } }),
    ];

    for (const body of invalidBodies) {
      const res = await request(app).post('/api/v1/orders').set('Authorization', token).send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
    }
    expect(await Order.countDocuments()).toBe(0);

    const missing = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', token)
      .send(orderPayload(objectId()));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LISTING_NOT_FOUND');
  });

  it('rejects non-public, deleted, sold, reserved, banned/unapproved seller and already-ordered listings', async () => {
    const seller = await createUser({ role: 'seller' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const userSeller = await createUser({ role: 'user' });
    const buyer = await createUser();
    const otherBuyer = await createUser();
    const category = await createCategory();

    const unavailableIds: Types.ObjectId[] = [];
    for (const overrides of [
      { status: 'pending' },
      { status: 'rejected' },
      { status: 'sold' },
      { status: 'approved', deletedAt: new Date() },
      { status: 'approved', reservedOrderId: objectId() },
      { status: 'approved', soldAt: new Date() },
    ]) {
      const listing = await createListing(seller._id, category._id, overrides);
      unavailableIds.push(listing._id);
    }
    unavailableIds.push((await createListing(bannedSeller._id, category._id))._id);
    unavailableIds.push((await createListing(pendingSeller._id, category._id))._id);
    unavailableIds.push((await createListing(userSeller._id, category._id))._id);

    const activeOrderListing = await createListing(seller._id, category._id);
    await createOrderSeed(buyer._id, seller._id, activeOrderListing._id, category._id);
    unavailableIds.push(activeOrderListing._id);

    for (const listingId of unavailableIds) {
      const res = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', await authHeader(otherBuyer))
        .send(orderPayload(listingId));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('LISTING_UNAVAILABLE');
    }

    expect(await Order.countDocuments()).toBe(1);
    expect(await Order.countDocuments({ listingId: activeOrderListing._id })).toBe(1);
  });
});

describe('buyer orders listing and seller sales listing', () => {
  it('lists only the buyer own orders with filters, sorting, pagination and review flags', async () => {
    const seller = await createUser({
      name: 'Seller Card',
      role: 'seller',
      businessName: 'Card Business',
      profileImage: 'https://cdn.example.com/seller.jpg',
    });
    const buyer = await createUser({ name: 'Buyer One' });
    const otherBuyer = await createUser({ name: 'Buyer Two' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);

    const pending = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'pending',
    });
    const confirmed = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'confirmed',
      listingSnapshot: undefined,
    });
    const shipped = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'shipped',
    });
    const delivered = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'delivered',
    });
    const unreviewedDelivered = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      {
        status: 'delivered',
      },
    );
    await Review.create({
      orderId: delivered._id,
      reviewerId: buyer._id,
      sellerId: seller._id,
      listingId: listing._id,
      rating: 5,
    });
    const otherOrder = await createOrderSeed(
      otherBuyer._id,
      seller._id,
      listing._id,
      category._id,
      { status: 'pending' },
    );

    await setOrderCreatedAt(pending._id, new Date('2026-01-01T00:00:00.000Z'));
    await setOrderCreatedAt(confirmed._id, new Date('2026-01-02T00:00:00.000Z'));
    await setOrderCreatedAt(shipped._id, new Date('2026-01-03T00:00:00.000Z'));
    await setOrderCreatedAt(unreviewedDelivered._id, new Date('2026-01-03T12:00:00.000Z'));
    await setOrderCreatedAt(delivered._id, new Date('2026-01-04T00:00:00.000Z'));
    await setOrderCreatedAt(otherOrder._id, new Date('2026-01-05T00:00:00.000Z'));

    const res = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', await authHeader(buyer));

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 5, totalPages: 1 });
    expect(res.body.data.map((item: { id: string }) => item.id)).toContain(
      delivered._id.toString(),
    );
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(
      otherOrder._id.toString(),
    );
    const newest = res.body.data[0];
    expect(newest).toMatchObject({
      id: delivered._id.toString(),
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit', image: validImage },
      seller: {
        id: seller._id.toString(),
        businessName: 'Card Business',
        profileImage: 'https://cdn.example.com/seller.jpg',
      },
      amount: 28500,
      currency: 'BDT',
      status: 'delivered',
      paymentStatus: 'paid',
      hasReview: true,
      canReview: false,
      canDeliver: false,
    });
    expect(newest).not.toHaveProperty('shippingAddress');

    const withoutSnapshot = await request(app)
      .get('/api/v1/orders?status=confirmed')
      .set('Authorization', await authHeader(buyer));
    expect(withoutSnapshot.status).toBe(200);
    expect(withoutSnapshot.body.data).toHaveLength(1);
    expect(withoutSnapshot.body.data[0]).toMatchObject({
      id: confirmed._id.toString(),
      listing: { title: 'Mirrorless camera kit', image: validImage },
      canReview: false,
      hasReview: false,
    });

    const shippedRes = await request(app)
      .get('/api/v1/orders?status=shipped')
      .set('Authorization', await authHeader(buyer));
    expect(shippedRes.body.data[0]).toMatchObject({
      id: shipped._id.toString(),
      canDeliver: true,
    });

    const deliveredReviewable = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { status: 'delivered' },
    );
    const reviewableDetail = await request(app)
      .get(`/api/v1/orders/${deliveredReviewable._id.toString()}`)
      .set('Authorization', await authHeader(buyer));
    expect(reviewableDetail.body.data).toMatchObject({ canReview: true, hasReview: false });

    const deliveredRes = await request(app)
      .get('/api/v1/orders?status=delivered')
      .set('Authorization', await authHeader(buyer));
    expect(deliveredRes.body.data).toHaveLength(3);

    const unpaid = await request(app)
      .get('/api/v1/orders?paymentStatus=unpaid')
      .set('Authorization', await authHeader(buyer));
    expect(unpaid.body.data.map((item: { id: string }) => item.id)).toEqual([
      pending._id.toString(),
    ]);

    const oldest = await request(app)
      .get('/api/v1/orders?sort=oldest')
      .set('Authorization', await authHeader(buyer));
    expect(oldest.body.data[0].id).toBe(pending._id.toString());

    const page2 = await request(app)
      .get('/api/v1/orders?page=2&limit=2&sort=newest')
      .set('Authorization', await authHeader(buyer));
    expect(page2.body.data).toHaveLength(2);
    expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 6, totalPages: 3 });

    for (const query of [
      'status=invalid',
      'paymentStatus=invalid',
      'sort=random',
      'limit=101',
      'limit=0',
      'page=0',
      'foo=bar',
    ]) {
      const invalid = await request(app)
        .get(`/api/v1/orders?${query}`)
        .set('Authorization', await authHeader(buyer));
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }

    const unauthenticated = await request(app).get('/api/v1/orders');
    expect(unauthenticated.status).toBe(401);

    const admin = await createUser({ role: 'admin' });
    const adminRes = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', await authHeader(admin));
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.error.code).toBe('FORBIDDEN');
  });

  it('lists approved sellers own sales with buyer display info, filters, search and authorization', async () => {
    const seller = await createUser({ name: 'Seller One', role: 'seller' });
    const otherSeller = await createUser({ name: 'Seller Two', role: 'seller' });
    const buyerA = await createUser({
      name: 'Ayesha Buyer',
      email: 'ayesha.buyer@example.com',
      profileImage: 'https://cdn.example.com/buyer-a.jpg',
      phone: '+8801733333333',
    });
    const buyerB = await createUser({ name: 'Karim Buyer', phone: '+8801744444444' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, { title: 'Camera Sale' });
    const otherListing = await createListing(otherSeller._id, category._id);

    const orderA = await createOrderSeed(buyerA._id, seller._id, listing._id, category._id, {
      status: 'confirmed',
      listingSnapshot: {
        title: 'Camera Sale',
        image: validImage,
        price: 28500,
        condition: 'used',
        categoryId: category._id,
        categoryName: 'Electronics',
      },
    });
    const orderB = await createOrderSeed(buyerB._id, seller._id, listing._id, category._id, {
      status: 'pending',
    });
    const otherOrder = await createOrderSeed(
      buyerA._id,
      otherSeller._id,
      otherListing._id,
      category._id,
      { status: 'confirmed' },
    );
    await setOrderCreatedAt(orderA._id, new Date('2026-01-01T00:00:00.000Z'));
    await setOrderCreatedAt(orderB._id, new Date('2026-01-02T00:00:00.000Z'));

    const res = await request(app)
      .get('/api/v1/seller/orders')
      .set('Authorization', await authHeader(seller));

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([
      orderB._id.toString(),
      orderA._id.toString(),
    ]);
    expect(res.body.data[1]).toMatchObject({
      id: orderA._id.toString(),
      buyer: {
        id: buyerA._id.toString(),
        name: 'Ayesha Buyer',
        profileImage: 'https://cdn.example.com/buyer-a.jpg',
        phone: '+8801733333333',
      },
      listing: { id: listing._id.toString(), title: 'Camera Sale', image: validImage },
      amount: 28500,
      currency: 'BDT',
      status: 'confirmed',
      paymentStatus: 'paid',
      canShip: true,
    });
    expect(JSON.stringify(res.body)).not.toContain('ayesha.buyer@example.com');
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(
      otherOrder._id.toString(),
    );

    const filtered = await request(app)
      .get('/api/v1/seller/orders?status=pending&paymentStatus=unpaid')
      .set('Authorization', await authHeader(seller));
    expect(filtered.body.data.map((item: { id: string }) => item.id)).toEqual([
      orderB._id.toString(),
    ]);

    const searchedBuyer = await request(app)
      .get('/api/v1/seller/orders?q=ayesha')
      .set('Authorization', await authHeader(seller));
    expect(searchedBuyer.body.data.map((item: { id: string }) => item.id)).toEqual([
      orderA._id.toString(),
    ]);

    const searchedOrderId = await request(app)
      .get(`/api/v1/seller/orders?q=${orderB._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(searchedOrderId.body.data.map((item: { id: string }) => item.id)).toEqual([
      orderB._id.toString(),
    ]);

    const searchedListing = await request(app)
      .get('/api/v1/seller/orders?q=camera')
      .set('Authorization', await authHeader(seller));
    expect(searchedListing.body.data).toHaveLength(2);

    const oldest = await request(app)
      .get('/api/v1/seller/orders?sort=oldest&page=1&limit=1')
      .set('Authorization', await authHeader(seller));
    expect(oldest.body.data.map((item: { id: string }) => item.id)).toEqual([
      orderA._id.toString(),
    ]);
    expect(oldest.body.meta).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });

    const invalid = await request(app)
      .get('/api/v1/seller/orders?foo=bar')
      .set('Authorization', await authHeader(seller));
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const user = await createUser();
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const admin = await createUser({ role: 'admin' });
    const unauthenticated = await request(app).get('/api/v1/seller/orders');
    expect(unauthenticated.status).toBe(401);
    for (const actor of [user, pendingSeller, admin]) {
      const denied = await request(app)
        .get('/api/v1/seller/orders')
        .set('Authorization', await authHeader(actor));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('SELLER_NOT_APPROVED');
    }
  });
});

describe('GET order details', () => {
  it('shows buyer and seller details to participants, hides from non-participants and includes payment/review context', async () => {
    const seller = await createUser({
      name: 'Seller Detail',
      role: 'seller',
      businessName: 'Detail Business',
      profileImage: 'https://cdn.example.com/seller-detail.jpg',
    });
    const buyer = await createUser({
      name: 'Buyer Detail',
      profileImage: 'https://cdn.example.com/buyer-detail.jpg',
      phone: '+8801755555555',
    });
    const otherBuyer = await createUser();
    const otherSeller = await createUser({ role: 'seller' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'confirmed',
    });
    const payment = await createPaidPayment(order._id, 28500);
    const review = await Review.create({
      orderId: order._id,
      reviewerId: buyer._id,
      sellerId: seller._id,
      listingId: listing._id,
      rating: 4,
      comment: 'Good condition as described',
    });

    const buyerRes = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(buyer));
    expect(buyerRes.status).toBe(200);
    expect(buyerRes.body.data).toMatchObject({
      id: order._id.toString(),
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit' },
      seller: { id: seller._id.toString(), businessName: 'Detail Business' },
      buyer: { id: buyer._id.toString(), name: 'Buyer Detail', phone: '+8801755555555' },
      amount: 28500,
      currency: 'BDT',
      status: 'confirmed',
      paymentStatus: 'paid',
      shippingAddress: validShippingAddress,
      listingSnapshot: {
        title: 'Mirrorless camera kit',
        price: 28500,
        condition: 'used',
        categoryId: category._id.toString(),
        categoryName: 'Electronics',
      },
      timeline: {
        createdAt: order.createdAt.toISOString(),
        confirmedAt: null,
        shippedAt: null,
        deliveredAt: null,
        cancelledAt: null,
        refundedAt: null,
      },
      payment: {
        id: payment._id.toString(),
        transactionId: payment.transactionId,
        amount: 28500,
        currency: 'BDT',
        method: 'sslcommerz',
        status: 'paid',
        paidAt: expect.any(String),
        refundedAt: null,
        createdAt: payment.createdAt.toISOString(),
      },
      review: {
        id: review._id.toString(),
        rating: 4,
        comment: 'Good condition as described',
        createdAt: review.createdAt.toISOString(),
      },
      hasReview: true,
      canPay: false,
      canCancel: false,
      canDeliver: false,
      canReview: false,
      canShip: false,
    });
    expect(JSON.stringify(buyerRes.body)).not.toContain('secretCardPayload');
    expect(JSON.stringify(buyerRes.body)).not.toContain('gatewayResponse');

    const sellerRes = await request(app)
      .get(`/api/v1/seller/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(sellerRes.status).toBe(200);
    expect(sellerRes.body.data).toMatchObject({
      id: order._id.toString(),
      buyer: {
        id: buyer._id.toString(),
        name: 'Buyer Detail',
        profileImage: 'https://cdn.example.com/buyer-detail.jpg',
        phone: '+8801755555555',
      },
      shippingAddress: validShippingAddress,
      canShip: true,
      canDeliver: false,
    });
    expect(JSON.stringify(sellerRes.body)).not.toContain(buyer.email);

    const otherBuyerRes = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(otherBuyer));
    expect(otherBuyerRes.status).toBe(404);
    expect(otherBuyerRes.body.error.code).toBe('NOT_FOUND');

    const otherSellerRes = await request(app)
      .get(`/api/v1/seller/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(otherSeller));
    expect(otherSellerRes.status).toBe(404);

    const sellerOnBuyerRoute = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(sellerOnBuyerRoute.status).toBe(404);

    const adminRes = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', await authHeader(admin));
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.error.code).toBe('FORBIDDEN');

    const missing = await request(app)
      .get(`/api/v1/orders/${objectId().toString()}`)
      .set('Authorization', await authHeader(buyer));
    expect(missing.status).toBe(404);

    const malformed = await request(app)
      .get('/api/v1/orders/not-an-id')
      .set('Authorization', await authHeader(buyer));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');

    const unauthenticated = await request(app).get(`/api/v1/orders/${order._id.toString()}`);
    expect(unauthenticated.status).toBe(401);
  });

  it('preserves historical order snapshots after listing edits and soft deletion', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, {
      title: 'Original title',
      images: [validImage],
      price: 28500,
    });

    const created = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(buyer))
      .send(orderPayload(listing._id));
    expect(created.status).toBe(201);

    await Listing.updateOne(
      { _id: listing._id },
      {
        $set: {
          title: 'Edited title',
          price: 99999,
          images: [updatedImage],
          deletedAt: new Date(),
          deletedBy: seller._id,
          status: 'pending',
        },
      },
    ).exec();

    const detail = await request(app)
      .get(`/api/v1/orders/${created.body.data.id}`)
      .set('Authorization', await authHeader(buyer));
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      listing: { id: listing._id.toString(), title: 'Original title', image: validImage },
      listingSnapshot: {
        title: 'Original title',
        image: validImage,
        price: 28500,
        condition: 'used',
        categoryId: category._id.toString(),
        categoryName: 'Electronics',
      },
      amount: 28500,
      shippingAddress: validShippingAddress,
    });

    const list = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', await authHeader(buyer));
    expect(list.body.data[0]).toMatchObject({
      listing: { title: 'Original title', image: validImage },
      amount: 28500,
    });

    const sellerList = await request(app)
      .get('/api/v1/seller/orders')
      .set('Authorization', await authHeader(seller));
    expect(sellerList.body.data[0]).toMatchObject({
      listing: { title: 'Original title', image: validImage },
      amount: 28500,
    });
    expect(sellerList.body.data[0]).not.toHaveProperty('listingSnapshot');
  });
});

describe('fulfilment transitions and cancellation', () => {
  it('lets the owning approved seller mark a paid, confirmed order as shipped with a guarded transition', async () => {
    const seller = await createUser({ role: 'seller' });
    const otherSeller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const validOrder = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'confirmed',
      confirmedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const invalidOrders = await Promise.all([
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'pending' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'shipped' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'delivered' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'cancelled' }),
    ]);

    const res = await request(app)
      .patch(`/api/v1/seller/orders/${validOrder._id.toString()}/ship`)
      .set('Authorization', await authHeader(seller))
      .send({ note: 'Handed to courier' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: validOrder._id.toString(),
      status: 'shipped',
      paymentStatus: 'paid',
      canShip: false,
      timeline: { shippedAt: expect.any(String), confirmedAt: '2026-01-01T00:00:00.000Z' },
    });
    const stored = await Order.findById(validOrder._id).lean().exec();
    expect(stored?.status).toBe('shipped');
    expect(stored?.shippedAt).toBeInstanceOf(Date);

    for (const order of invalidOrders) {
      const invalid = await request(app)
        .patch(`/api/v1/seller/orders/${order._id.toString()}/ship`)
        .set('Authorization', await authHeader(seller))
        .send({});
      expect(invalid.status).toBe(409);
      expect(invalid.body.error.code).toBe('INVALID_STATE');
    }

    const secondShip = await request(app)
      .patch(`/api/v1/seller/orders/${validOrder._id.toString()}/ship`)
      .set('Authorization', await authHeader(seller));
    expect(secondShip.status).toBe(409);
    expect(secondShip.body.error.code).toBe('INVALID_STATE');

    const nonOwner = await request(app)
      .patch(`/api/v1/seller/orders/${validOrder._id.toString()}/ship`)
      .set('Authorization', await authHeader(otherSeller));
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body.error.code).toBe('NOT_ORDER_SELLER');

    const buyerAttempt = await request(app)
      .patch(`/api/v1/seller/orders/${validOrder._id.toString()}/ship`)
      .set('Authorization', await authHeader(buyer));
    expect(buyerAttempt.status).toBe(403);
    expect(buyerAttempt.body.error.code).toBe('SELLER_NOT_APPROVED');

    const missing = await request(app)
      .patch(`/api/v1/seller/orders/${objectId().toString()}/ship`)
      .set('Authorization', await authHeader(seller));
    expect(missing.status).toBe(404);

    const malformed = await request(app)
      .patch('/api/v1/seller/orders/bad-id/ship')
      .set('Authorization', await authHeader(seller));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');

    const badBody = await request(app)
      .patch(`/api/v1/seller/orders/${validOrder._id.toString()}/ship`)
      .set('Authorization', await authHeader(seller))
      .send({ status: 'delivered' });
    expect(badBody.status).toBe(422);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lets only the owning buyer confirm delivery from shipped, guarded against invalid states', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const otherBuyer = await createUser();
    const admin = await createUser({ role: 'admin' });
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
    ]);

    const res = await request(app)
      .patch(`/api/v1/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(buyer));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: shipped._id.toString(),
      status: 'delivered',
      paymentStatus: 'paid',
      canDeliver: false,
      canReview: true,
      timeline: { deliveredAt: expect.any(String) },
    });
    const stored = await Order.findById(shipped._id).lean().exec();
    expect(stored?.status).toBe('delivered');
    expect(stored?.deliveredAt).toBeInstanceOf(Date);

    for (const order of invalidOrders) {
      const invalid = await request(app)
        .patch(`/api/v1/orders/${order._id.toString()}/deliver`)
        .set('Authorization', await authHeader(buyer));
      expect(invalid.status).toBe(409);
      expect(invalid.body.error.code).toBe('INVALID_STATE');
    }

    const secondDeliver = await request(app)
      .patch(`/api/v1/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(buyer));
    expect(secondDeliver.status).toBe(409);
    expect(secondDeliver.body.error.code).toBe('INVALID_STATE');

    const wrongBuyer = await request(app)
      .patch(`/api/v1/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(otherBuyer));
    expect(wrongBuyer.status).toBe(403);
    expect(wrongBuyer.body.error.code).toBe('NOT_ORDER_BUYER');

    const sellerAttempt = await request(app)
      .patch(`/api/v1/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(seller));
    expect(sellerAttempt.status).toBe(403);
    expect(sellerAttempt.body.error.code).toBe('NOT_ORDER_BUYER');

    const adminAttempt = await request(app)
      .patch(`/api/v1/orders/${shipped._id.toString()}/deliver`)
      .set('Authorization', await authHeader(admin));
    expect(adminAttempt.status).toBe(403);
    expect(adminAttempt.body.error.code).toBe('FORBIDDEN');

    const missing = await request(app)
      .patch(`/api/v1/orders/${objectId().toString()}/deliver`)
      .set('Authorization', await authHeader(buyer));
    expect(missing.status).toBe(404);
  });

  it('cancels only own unpaid/failed pending orders, releases reservation and stays idempotent', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const otherBuyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);

    const created = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(buyer))
      .send(orderPayload(listing._id));
    expect(created.status).toBe(201);
    const orderId = created.body.data.id as string;

    const res = await request(app)
      .patch(`/api/v1/orders/${orderId}/cancel`)
      .set('Authorization', await authHeader(buyer))
      .send({ reason: '  Changed my mind  ' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: orderId,
      status: 'cancelled',
      paymentStatus: 'unpaid',
      cancellationReason: 'Changed my mind',
      canPay: false,
      canCancel: false,
      canDeliver: false,
      canReview: false,
      timeline: { cancelledAt: expect.any(String) },
    });
    const cancelledAt = res.body.data.timeline.cancelledAt as string;

    const stored = await Order.findById(orderId).lean().exec();
    expect(stored?.status).toBe('cancelled');
    expect(stored?.cancelledAt).toBeInstanceOf(Date);
    const storedListing = await Listing.findById(listing._id).lean().exec();
    expect(storedListing?.reservedOrderId).toBeUndefined();
    expect(storedListing?.reservationExpiresAt).toBeUndefined();
    expect(storedListing?.status).toBe('approved');

    const repeat = await request(app)
      .patch(`/api/v1/orders/${orderId}/cancel`)
      .set('Authorization', await authHeader(buyer))
      .send({});
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.status).toBe('cancelled');
    expect(repeat.body.data.timeline.cancelledAt).toBe(cancelledAt);
    expect(repeat.body.data.cancellationReason).toBe('Changed my mind');

    const newOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', await authHeader(otherBuyer))
      .send(orderPayload(listing._id));
    expect(newOrder.status).toBe(201);
    expect(newOrder.body.data.status).toBe('pending');

    const failedPaymentOrder = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { status: 'pending', paymentStatus: 'failed' },
    );
    const failedCancel = await request(app)
      .patch(`/api/v1/orders/${failedPaymentOrder._id.toString()}/cancel`)
      .set('Authorization', await authHeader(buyer));
    expect(failedCancel.status).toBe(200);
    expect(failedCancel.body.data.status).toBe('cancelled');

    const invalidOrders = await Promise.all([
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
        status: 'confirmed',
      }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'shipped' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'delivered' }),
      createOrderSeed(buyer._id, seller._id, listing._id, category._id, { status: 'refunded' }),
    ]);
    for (const order of invalidOrders) {
      const invalid = await request(app)
        .patch(`/api/v1/orders/${order._id.toString()}/cancel`)
        .set('Authorization', await authHeader(buyer))
        .send({});
      expect(invalid.status).toBe(409);
      expect(invalid.body.error.code).toBe('INVALID_STATE');
    }

    const pendingOrder = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'pending',
    });
    const wrongBuyer = await request(app)
      .patch(`/api/v1/orders/${pendingOrder._id.toString()}/cancel`)
      .set('Authorization', await authHeader(otherBuyer));
    expect(wrongBuyer.status).toBe(403);
    expect(wrongBuyer.body.error.code).toBe('NOT_ORDER_BUYER');

    const sellerAttempt = await request(app)
      .patch(`/api/v1/orders/${pendingOrder._id.toString()}/cancel`)
      .set('Authorization', await authHeader(seller));
    expect(sellerAttempt.status).toBe(403);
    expect(sellerAttempt.body.error.code).toBe('NOT_ORDER_BUYER');

    const badBody = await request(app)
      .patch(`/api/v1/orders/${pendingOrder._id.toString()}/cancel`)
      .set('Authorization', await authHeader(buyer))
      .send({ reason: '   ' });
    expect(badBody.status).toBe(422);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

    const unknownBody = await request(app)
      .patch(`/api/v1/orders/${pendingOrder._id.toString()}/cancel`)
      .set('Authorization', await authHeader(buyer))
      .send({ status: 'cancelled' });
    expect(unknownBody.status).toBe(422);

    const missing = await request(app)
      .patch(`/api/v1/orders/${objectId().toString()}/cancel`)
      .set('Authorization', await authHeader(buyer));
    expect(missing.status).toBe(404);

    const malformed = await request(app)
      .patch('/api/v1/orders/bad-id/cancel')
      .set('Authorization', await authHeader(buyer));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');
  });
});

describe('GET buyer order receipt', () => {
  it('returns an escaped downloadable HTML receipt for the buyer own paid order', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: 'Ayesha & Co <Closet>',
    });
    const buyer = await createUser({ name: 'Buyer <One>' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'delivered',
      paymentStatus: 'paid',
      amount: 28500,
      shippingAddress: {
        ...validShippingAddress,
        fullName: 'Ayesha <Rahman>',
      },
      listingSnapshot: {
        title: '<script>alert("xss")</script> Camera & Lens',
        image: validImage,
        price: 28500,
        condition: 'like-new',
        categoryId: category._id,
        categoryName: 'Electronics',
      },
    });
    await createPaidPayment(order._id, 28500, {
      transactionId: 'txn_<paid>&"quoted"',
      method: 'sslcommerz',
    });

    const res = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}/receipt`)
      .set('Authorization', await authHeader(buyer));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="bechedaw-receipt-${order._id.toString()}.html"`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toContain('Bechedaw receipt');
    expect(res.text).toContain(order._id.toString());
    expect(res.text).toContain('BDT 28,500.00');
    expect(res.text).toContain('Ayesha &amp; Co &lt;Closet&gt;');
    expect(res.text).toContain('Ayesha &lt;Rahman&gt;');
    expect(res.text).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; Camera &amp; Lens');
    expect(res.text).toContain('txn_&lt;paid&gt;&amp;&quot;quoted&quot;');
    expect(res.text).toContain('Sslcommerz');
    expect(res.text).not.toContain('<script>alert("xss")</script>');
  });

  it('rejects unpaid, refunded, non-owner, missing and unauthenticated receipt requests', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const otherBuyer = await createUser();
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);

    const unpaidOrder = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'pending',
      paymentStatus: 'unpaid',
    });
    const refundedOrder = await createOrderSeed(
      buyer._id,
      seller._id,
      listing._id,
      category._id,
      { status: 'refunded', paymentStatus: 'refunded' },
    );
    const paidOrder = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    await createPaidPayment(paidOrder._id, 28500);

    for (const order of [unpaidOrder, refundedOrder]) {
      const res = await request(app)
        .get(`/api/v1/orders/${order._id.toString()}/receipt`)
        .set('Authorization', await authHeader(buyer));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }

    const otherBuyerRes = await request(app)
      .get(`/api/v1/orders/${paidOrder._id.toString()}/receipt`)
      .set('Authorization', await authHeader(otherBuyer));
    expect(otherBuyerRes.status).toBe(404);

    const sellerRes = await request(app)
      .get(`/api/v1/orders/${paidOrder._id.toString()}/receipt`)
      .set('Authorization', await authHeader(seller));
    expect(sellerRes.status).toBe(404);

    const adminRes = await request(app)
      .get(`/api/v1/orders/${paidOrder._id.toString()}/receipt`)
      .set('Authorization', await authHeader(admin));
    expect(adminRes.status).toBe(403);

    const missing = await request(app)
      .get(`/api/v1/orders/${objectId().toString()}/receipt`)
      .set('Authorization', await authHeader(buyer));
    expect(missing.status).toBe(404);

    const malformed = await request(app)
      .get('/api/v1/orders/bad-id/receipt')
      .set('Authorization', await authHeader(buyer));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');

    const unauthenticated = await request(app).get(
      `/api/v1/orders/${paidOrder._id.toString()}/receipt`,
    );
    expect(unauthenticated.status).toBe(401);
  });
});

describe('concurrent order creation', () => {
  it('allows exactly one of two simultaneous buyers to reserve and order the same listing', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyerOne = await createUser({ name: 'Buyer One' });
    const buyerTwo = await createUser({ name: 'Buyer Two' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);

    const [tokenOne, tokenTwo] = await Promise.all([authHeader(buyerOne), authHeader(buyerTwo)]);
    const [resOne, resTwo] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', tokenOne)
        .send(orderPayload(listing._id)),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', tokenTwo)
        .send(orderPayload(listing._id)),
    ]);

    const statuses = [resOne.status, resTwo.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const winner = resOne.status === 201 ? resOne : resTwo;
    const loser = resOne.status === 201 ? resTwo : resOne;
    expect(loser.body.error.code).toBe('LISTING_UNAVAILABLE');

    expect(await Order.countDocuments({ listingId: listing._id })).toBe(1);
    const storedOrder = await Order.findOne({ listingId: listing._id }).lean().exec();
    expect(storedOrder?._id.toString()).toBe(winner.body.data.id);
    const storedListing = await Listing.findById(listing._id).lean().exec();
    expect(storedListing?.reservedOrderId?.toString()).toBe(winner.body.data.id);
  });
});
