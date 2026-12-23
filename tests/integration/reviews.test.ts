import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthMiddleware } from '../../src/middleware/authenticate.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { notFound } from '../../src/middleware/not-found.js';
import { assignRequestId, exposeRequestId } from '../../src/middleware/request-context.js';
import { Category } from '../../src/modules/categories/category.model.js';
import { Listing } from '../../src/modules/listings/listing.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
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
const KID = 'test-ed25519-review-key';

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

let mongod: MongoMemoryServer;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let publicJwks: { keys: Record<string, unknown>[] } = { keys: [] };
let app: Express;

let emailSequence = 0;
function nextEmail(): string {
  emailSequence += 1;
  return `reviews_test_${emailSequence}@example.com`;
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
  });
}

async function createCategory(name = 'Electronics') {
  return Category.create({ name });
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
    ...(status === 'delivered' ? { deliveredAt: new Date('2026-01-04T00:00:00.000Z') } : {}),
    ...overrides,
    status,
    paymentStatus,
  });
}

async function createReviewSeed(
  order: {
    _id: Types.ObjectId;
    buyerId: Types.ObjectId;
    sellerId: Types.ObjectId;
    listingId: Types.ObjectId;
  },
  overrides: Record<string, unknown> = {},
) {
  return Review.create({
    orderId: order._id,
    reviewerId: order.buyerId,
    sellerId: order.sellerId,
    listingId: order.listingId,
    rating: 5,
    comment: 'Great seller, item as described.',
    ...overrides,
  });
}

function reviewPayload(orderId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return {
    orderId: orderId.toString(),
    rating: 5,
    comment: 'Great seller, item as described.',
    ...overrides,
  };
}

async function setReviewCreatedAt(reviewId: Types.ObjectId, date: Date): Promise<void> {
  await Review.collection.updateOne({ _id: reviewId }, { $set: { createdAt: date } });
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
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_reviews_test' });
  await Promise.all([User.init(), Category.init(), Listing.init(), Order.init(), Review.init()]);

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
    Review.deleteMany({}),
    Order.deleteMany({}),
    Listing.deleteMany({}),
    Category.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe('POST /reviews review creation', () => {
  it('creates a review for the buyer delivered order using server-derived ids and safe DTO', async () => {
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
    });
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      listingSnapshot: {
        title: 'Sony A6400 kit',
        image: validImage,
        price: 28500,
        condition: 'used',
        categoryId: category._id,
        categoryName: 'Electronics',
      },
    });

    const res = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', await authHeader(buyer))
      .send(
        reviewPayload(order._id, {
          rating: 5,
          comment: '  Great seller, item as described.  ',
        }),
      );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      orderId: order._id.toString(),
      rating: 5,
      comment: 'Great seller, item as described.',
      createdAt: expect.any(String),
      reviewer: {
        id: buyer._id.toString(),
        name: 'Buyer One',
        profileImage: 'https://cdn.example.com/avatars/buyer.jpg',
      },
      seller: {
        id: seller._id.toString(),
        businessName: 'Ayesha Closet',
      },
      listing: {
        id: listing._id.toString(),
        title: 'Sony A6400 kit',
        image: validImage,
      },
    });
    expect(res.body.data.id).toMatch(/^[0-9a-f]{24}$/);
    expect(res.body.data).not.toHaveProperty('order');
    expect(JSON.stringify(res.body)).not.toContain(seller.email);
    expect(JSON.stringify(res.body)).not.toContain(buyer.email);
    expect(JSON.stringify(res.body)).not.toContain('+8801711111111');
    expect(JSON.stringify(res.body)).not.toContain('+8801722222222');

    const stored = await Review.findById(res.body.data.id).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.orderId.equals(order._id)).toBe(true);
    expect(stored?.reviewerId.equals(buyer._id)).toBe(true);
    expect(stored?.sellerId.equals(seller._id)).toBe(true);
    expect(stored?.listingId.equals(listing._id)).toBe(true);
    expect(stored?.rating).toBe(5);
    expect(stored?.comment).toBe('Great seller, item as described.');
    expect(stored?.createdAt).toBeInstanceOf(Date);
    expect(stored?.isRemoved).toBeUndefined();

    const storedOrder = await Order.findById(order._id).lean().exec();
    expect(storedOrder?.status).toBe('delivered');
    expect(storedOrder?.paymentStatus).toBe('paid');
  });

  it('allows an approved seller to review another seller delivered purchase and accepts rating boundaries', async () => {
    const seller = await createUser({ name: 'Seller A', role: 'seller' });
    const buyerSeller = await createUser({
      name: 'Seller Buyer',
      role: 'seller',
      sellerStatus: 'approved',
    });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const firstOrder = await createOrderSeed(
      buyerSeller._id,
      seller._id,
      listing._id,
      category._id,
    );
    const secondOrder = await createOrderSeed(
      buyerSeller._id,
      seller._id,
      listing._id,
      category._id,
    );
    const token = await authHeader(buyerSeller);

    const lowest = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', token)
      .send({ orderId: firstOrder._id.toString(), rating: 1 });
    expect(lowest.status).toBe(201);
    expect(lowest.body.data).toMatchObject({
      orderId: firstOrder._id.toString(),
      rating: 1,
      comment: null,
      reviewer: { id: buyerSeller._id.toString(), name: 'Seller Buyer' },
      seller: { id: seller._id.toString() },
    });

    const highest = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', token)
      .send({ orderId: secondOrder._id.toString(), rating: 5, comment: 'Perfect' });
    expect(highest.status).toBe(201);
    expect(highest.body.data).toMatchObject({ rating: 5, comment: 'Perfect' });
    expect(await Review.countDocuments()).toBe(2);
  });

  it('rejects unauthenticated, admin, pending/rejected seller and banned callers before creating', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const admin = await createUser({ role: 'admin' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const rejectedSeller = await createUser({ role: 'seller', sellerStatus: 'rejected' });
    const bannedBuyer = await createUser({ isBanned: true });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);
    const payload = reviewPayload(order._id);

    const unauthenticated = await request(app).post('/api/v1/reviews').send(payload);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    for (const [actor, expectedCode] of [
      [admin, 'FORBIDDEN'],
      [pendingSeller, 'SELLER_NOT_APPROVED'],
      [rejectedSeller, 'SELLER_NOT_APPROVED'],
      [bannedBuyer, 'ACCOUNT_BANNED'],
    ] as const) {
      const res = await request(app)
        .post('/api/v1/reviews')
        .set('Authorization', await authHeader(actor))
        .send(payload);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(expectedCode);
    }
    expect(await Review.countDocuments()).toBe(0);
  });

  it('rejects malformed and server-managed fields with 422 VALIDATION_ERROR', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);
    const token = await authHeader(buyer);

    const invalidBodies: unknown[] = [
      {},
      { orderId: order._id.toString() },
      { orderId: 'not-an-object-id', rating: 5 },
      { orderId: order._id.toString(), rating: 0 },
      { orderId: order._id.toString(), rating: 6 },
      { orderId: order._id.toString(), rating: 4.5 },
      { orderId: order._id.toString(), rating: '5' },
      { orderId: order._id.toString(), rating: null },
      reviewPayload(order._id, { comment: 'ok' }),
      reviewPayload(order._id, { comment: '   ' }),
      reviewPayload(order._id, { comment: 'a'.repeat(1001) }),
      reviewPayload(order._id, { comment: 123 }),
      reviewPayload(order._id, { comment: null }),
      reviewPayload(order._id, { reviewerId: buyer._id.toString() }),
      reviewPayload(order._id, { sellerId: seller._id.toString() }),
      reviewPayload(order._id, { listingId: listing._id.toString() }),
      reviewPayload(order._id, { isRemoved: true }),
      reviewPayload(order._id, { removedBy: buyer._id.toString() }),
      reviewPayload(order._id, { removedAt: new Date().toISOString() }),
      reviewPayload(order._id, { createdAt: new Date().toISOString() }),
    ];

    for (const body of invalidBodies) {
      const res = await request(app)
        .post('/api/v1/reviews')
        .set('Authorization', token)
        .send(body as object);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
    }
    expect(await Review.countDocuments()).toBe(0);
  });

  it('rejects non-buyers, undelivered orders and missing orders', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const otherBuyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const delivered = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);

    const sellerAttempt = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', await authHeader(seller))
      .send(reviewPayload(delivered._id));
    expect(sellerAttempt.status).toBe(403);
    expect(sellerAttempt.body.error.code).toBe('NOT_ORDER_BUYER');

    const otherBuyerAttempt = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', await authHeader(otherBuyer))
      .send(reviewPayload(delivered._id));
    expect(otherBuyerAttempt.status).toBe(403);
    expect(otherBuyerAttempt.body.error.code).toBe('NOT_ORDER_BUYER');

    const invalidStatuses: OrderStatus[] = [
      'pending',
      'confirmed',
      'shipped',
      'cancelled',
      'refunded',
    ];
    for (const status of invalidStatuses) {
      const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
        status,
      });
      const res = await request(app)
        .post('/api/v1/reviews')
        .set('Authorization', await authHeader(buyer))
        .send(reviewPayload(order._id));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ORDER_NOT_DELIVERED');
    }

    const missing = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', await authHeader(buyer))
      .send(reviewPayload(objectId()));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    expect(await Review.countDocuments()).toBe(0);
  });

  it('enforces one review per order and preserves the existing review on duplicate attempts', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);
    const token = await authHeader(buyer);

    const first = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', token)
      .send(reviewPayload(order._id, { rating: 5, comment: 'First review' }));
    expect(first.status).toBe(201);

    const duplicate = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', token)
      .send(reviewPayload(order._id, { rating: 1, comment: 'Attempted overwrite' }));
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('REVIEW_EXISTS');

    const stored = await Review.find({ orderId: order._id }).lean().exec();
    expect(stored).toHaveLength(1);
    expect(stored[0]?._id.toString()).toBe(first.body.data.id);
    expect(stored[0]?.rating).toBe(5);
    expect(stored[0]?.comment).toBe('First review');
  });

  it('handles concurrent duplicate submissions with the unique orderId index', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser();
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);
    const token = await authHeader(buyer);

    const indexes = await Review.collection.indexes();
    expect(indexes).toContainEqual(expect.objectContaining({ key: { orderId: 1 }, unique: true }));

    const [first, second] = await Promise.all([
      request(app)
        .post('/api/v1/reviews')
        .set('Authorization', token)
        .send(reviewPayload(order._id, { rating: 5, comment: 'Concurrent review one' })),
      request(app)
        .post('/api/v1/reviews')
        .set('Authorization', token)
        .send(reviewPayload(order._id, { rating: 4, comment: 'Concurrent review two' })),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const winner = first.status === 201 ? first : second;
    const loser = first.status === 201 ? second : first;
    expect(loser.body.error.code).toBe('REVIEW_EXISTS');

    const stored = await Review.find({ orderId: order._id }).lean().exec();
    expect(stored).toHaveLength(1);
    expect(stored[0]?._id.toString()).toBe(winner.body.data.id);
    expect(stored[0]?.rating).toBe(winner.body.data.rating);
    expect(stored[0]?.comment).toBe(winner.body.data.comment);
  });
});

describe('public listing and seller reviews', () => {
  it('lists only active reviews by listing with pagination, sorting and rating summary', async () => {
    const seller = await createUser({
      name: 'Seller Listing',
      role: 'seller',
      businessName: 'Listing Business',
      profileImage: 'https://cdn.example.com/seller.jpg',
    });
    const buyerOne = await createUser({
      name: 'Buyer One',
      email: 'buyer.one@example.com',
      phone: '+8801733333333',
    });
    const buyerTwo = await createUser({
      name: 'Buyer Two',
      email: 'buyer.two@example.com',
      phone: '+8801744444444',
    });
    const buyerThree = await createUser({ name: 'Buyer Three' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const otherListing = await createListing(seller._id, category._id, {
      title: 'Other listing',
    });

    const orderOne = await createOrderSeed(buyerOne._id, seller._id, listing._id, category._id);
    const orderTwo = await createOrderSeed(buyerTwo._id, seller._id, listing._id, category._id);
    const orderThree = await createOrderSeed(buyerThree._id, seller._id, listing._id, category._id);
    const otherOrder = await createOrderSeed(
      buyerTwo._id,
      seller._id,
      otherListing._id,
      category._id,
    );

    const reviewOne = await createReviewSeed(orderOne, {
      rating: 5,
      comment: 'Excellent condition',
    });
    const reviewTwo = await createReviewSeed(orderTwo, {
      rating: 4,
      comment: 'Good condition',
    });
    const removedReview = await createReviewSeed(orderThree, {
      rating: 1,
      comment: 'Removed review',
      isRemoved: true,
      removedBy: objectId(),
      removedAt: new Date('2026-01-06T00:00:00.000Z'),
    });
    await createReviewSeed(otherOrder, { rating: 3, comment: 'Other listing review' });

    await setReviewCreatedAt(reviewOne._id, new Date('2026-01-01T00:00:00.000Z'));
    await setReviewCreatedAt(reviewTwo._id, new Date('2026-01-02T00:00:00.000Z'));
    await setReviewCreatedAt(removedReview._id, new Date('2026-01-03T00:00:00.000Z'));

    const res = await request(app).get(`/api/v1/listings/${listing._id.toString()}/reviews`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.meta).toEqual({
      page: 1,
      limit: 20,
      total: 2,
      totalPages: 1,
      summary: { average: 4.5, count: 2 },
    });
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toMatchObject({
      id: reviewTwo._id.toString(),
      orderId: orderTwo._id.toString(),
      rating: 4,
      comment: 'Good condition',
      reviewer: { id: buyerTwo._id.toString(), name: 'Buyer Two', profileImage: null },
      seller: { id: seller._id.toString(), businessName: 'Listing Business' },
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit', image: validImage },
    });
    expect(res.body.data[1].id).toBe(reviewOne._id.toString());
    expect(JSON.stringify(res.body)).not.toContain('buyer.one@example.com');
    expect(JSON.stringify(res.body)).not.toContain('buyer.two@example.com');
    expect(JSON.stringify(res.body)).not.toContain('+8801733333333');
    expect(JSON.stringify(res.body)).not.toContain('+8801744444444');
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(
      removedReview._id.toString(),
    );

    const oldest = await request(app)
      .get(`/api/v1/listings/${listing._id.toString()}/reviews`)
      .query({ sort: 'oldest', page: 1, limit: 1 });
    expect(oldest.status).toBe(200);
    expect(oldest.body.data).toHaveLength(1);
    expect(oldest.body.data[0].id).toBe(reviewOne._id.toString());
    expect(oldest.body.meta).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      summary: { average: 4.5, count: 2 },
    });

    const secondPage = await request(app)
      .get(`/api/v1/listings/${listing._id.toString()}/reviews`)
      .query({ page: 2, limit: 1 });
    expect(secondPage.status).toBe(200);
    expect(secondPage.body.data[0].id).toBe(reviewOne._id.toString());

    for (const query of [
      { page: 0 },
      { limit: 101 },
      { limit: 0 },
      { sort: 'random' },
      { foo: 'bar' },
    ]) {
      const invalid = await request(app)
        .get(`/api/v1/listings/${listing._id.toString()}/reviews`)
        .query(query);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }

    const malformed = await request(app).get('/api/v1/listings/not-an-id/reviews');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');
  });

  it('returns 404 for missing, non-public, deleted and banned-seller listings', async () => {
    const seller = await createUser({ role: 'seller' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const category = await createCategory();

    const unavailableListings = [
      await createListing(seller._id, category._id, { status: 'pending' }),
      await createListing(seller._id, category._id, { status: 'rejected' }),
      await createListing(seller._id, category._id, { status: 'sold' }),
      await createListing(seller._id, category._id, {
        status: 'approved',
        deletedAt: new Date(),
      }),
      await createListing(bannedSeller._id, category._id, { status: 'approved' }),
    ];

    for (const listing of [...unavailableListings, { _id: objectId() }]) {
      const res = await request(app).get(`/api/v1/listings/${listing._id.toString()}/reviews`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('LISTING_NOT_FOUND');
    }
  });

  it('lists seller reviews across their listings and excludes removed or other seller reviews', async () => {
    const seller = await createUser({
      name: 'Seller One',
      role: 'seller',
      businessName: 'Seller One Business',
    });
    const otherSeller = await createUser({
      name: 'Seller Two',
      role: 'seller',
      businessName: 'Seller Two Business',
    });
    const buyerOne = await createUser({
      name: 'Buyer One',
      email: 'buyer.one@example.com',
      phone: '+8801755555555',
    });
    const buyerTwo = await createUser({ name: 'Buyer Two' });
    const buyerThree = await createUser({ name: 'Buyer Three' });
    const category = await createCategory();
    const listingOne = await createListing(seller._id, category._id);
    const listingTwo = await createListing(seller._id, category._id, {
      title: 'Second listing',
    });
    const otherListing = await createListing(otherSeller._id, category._id, {
      title: 'Other seller listing',
    });

    const orderOne = await createOrderSeed(buyerOne._id, seller._id, listingOne._id, category._id);
    const orderTwo = await createOrderSeed(buyerTwo._id, seller._id, listingTwo._id, category._id);
    const removedOrder = await createOrderSeed(
      buyerThree._id,
      seller._id,
      listingOne._id,
      category._id,
    );
    const otherOrder = await createOrderSeed(
      buyerTwo._id,
      otherSeller._id,
      otherListing._id,
      category._id,
    );

    const reviewOne = await createReviewSeed(orderOne, {
      rating: 5,
      comment: 'Seller one great',
    });
    const reviewTwo = await createReviewSeed(orderTwo, {
      rating: 3,
      comment: 'Seller one okay',
    });
    const removedReview = await createReviewSeed(removedOrder, {
      rating: 1,
      comment: 'Removed seller review',
      isRemoved: true,
      removedBy: objectId(),
      removedAt: new Date('2026-01-07T00:00:00.000Z'),
    });
    await createReviewSeed(otherOrder, { rating: 4, comment: 'Other seller review' });

    await setReviewCreatedAt(reviewOne._id, new Date('2026-01-01T00:00:00.000Z'));
    await setReviewCreatedAt(reviewTwo._id, new Date('2026-01-02T00:00:00.000Z'));
    await setReviewCreatedAt(removedReview._id, new Date('2026-01-03T00:00:00.000Z'));

    const res = await request(app).get(`/api/v1/sellers/${seller._id.toString()}/reviews`);
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({
      page: 1,
      limit: 20,
      total: 2,
      totalPages: 1,
      summary: { average: 4, count: 2 },
    });
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([
      reviewTwo._id.toString(),
      reviewOne._id.toString(),
    ]);
    expect(res.body.data[0]).toMatchObject({
      rating: 3,
      seller: { id: seller._id.toString(), businessName: 'Seller One Business' },
      listing: { id: listingTwo._id.toString(), title: 'Mirrorless camera kit' },
    });
    expect(JSON.stringify(res.body)).not.toContain('buyer.one@example.com');
    expect(JSON.stringify(res.body)).not.toContain('+8801755555555');

    const otherSellerRes = await request(app).get(
      `/api/v1/sellers/${otherSeller._id.toString()}/reviews`,
    );
    expect(otherSellerRes.status).toBe(200);
    expect(otherSellerRes.body.meta).toMatchObject({
      total: 1,
      summary: { average: 4, count: 1 },
    });
    expect(otherSellerRes.body.data[0]).toMatchObject({ rating: 4 });

    const nonSeller = await createUser({ role: 'user' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    for (const id of [objectId(), nonSeller._id, pendingSeller._id, bannedSeller._id]) {
      const missing = await request(app).get(`/api/v1/sellers/${id.toString()}/reviews`);
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('NOT_FOUND');
    }

    const malformed = await request(app).get('/api/v1/sellers/not-an-id/reviews');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');

    const invalidQuery = await request(app)
      .get(`/api/v1/sellers/${seller._id.toString()}/reviews`)
      .query({ sort: 'random' });
    expect(invalidQuery.status).toBe(422);
    expect(invalidQuery.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('preserves historical review listing context after listing edits and removal', async () => {
    const seller = await createUser({
      name: 'Historical Seller',
      role: 'seller',
      businessName: 'Historical Business',
    });
    const buyer = await createUser({ name: 'Historical Buyer' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, {
      title: 'Original title',
      images: [validImage],
    });
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id, {
      listingSnapshot: {
        title: 'Original title',
        image: validImage,
        price: 28500,
        condition: 'used',
        categoryId: category._id,
        categoryName: 'Electronics',
      },
    });
    const review = await createReviewSeed(order, { comment: 'Historical review' });

    await Listing.updateOne(
      { _id: listing._id },
      {
        $set: {
          title: 'Edited title',
          images: [updatedImage],
          status: 'pending',
          deletedAt: new Date(),
          deletedBy: seller._id,
        },
      },
    ).exec();

    const sellerReviews = await request(app).get(
      `/api/v1/sellers/${seller._id.toString()}/reviews`,
    );
    expect(sellerReviews.status).toBe(200);
    expect(sellerReviews.body.data[0]).toMatchObject({
      id: review._id.toString(),
      listing: { id: listing._id.toString(), title: 'Original title', image: validImage },
    });

    const listingReviews = await request(app).get(
      `/api/v1/listings/${listing._id.toString()}/reviews`,
    );
    expect(listingReviews.status).toBe(404);
    expect(listingReviews.body.error.code).toBe('LISTING_NOT_FOUND');

    const adminReviews = await request(app)
      .get('/api/v1/admin/reviews')
      .set('Authorization', await authHeader(admin));
    expect(adminReviews.status).toBe(200);
    expect(adminReviews.body.data[0]).toMatchObject({
      id: review._id.toString(),
      listing: { id: listing._id.toString(), title: 'Original title', image: validImage },
    });
  });
});

describe('GET /reviews/mine', () => {
  it('lists only the authenticated buyers active submitted reviews with order context', async () => {
    const sellerOne = await createUser({ name: 'Seller One', role: 'seller' });
    const sellerTwo = await createUser({ name: 'Seller Two', role: 'seller' });
    const buyerOne = await createUser({
      name: 'Buyer One',
      email: 'buyer.one@example.com',
      phone: '+8801766666666',
    });
    const buyerTwo = await createUser({ name: 'Buyer Two' });
    const category = await createCategory();
    const listingOne = await createListing(sellerOne._id, category._id);
    const listingTwo = await createListing(sellerTwo._id, category._id, {
      title: 'Second listing',
    });

    const orderOne = await createOrderSeed(
      buyerOne._id,
      sellerOne._id,
      listingOne._id,
      category._id,
    );
    const orderTwo = await createOrderSeed(
      buyerOne._id,
      sellerTwo._id,
      listingTwo._id,
      category._id,
    );
    const removedOrder = await createOrderSeed(
      buyerOne._id,
      sellerOne._id,
      listingOne._id,
      category._id,
    );
    const otherBuyerOrder = await createOrderSeed(
      buyerTwo._id,
      sellerOne._id,
      listingOne._id,
      category._id,
    );

    const reviewOne = await createReviewSeed(orderOne, {
      rating: 5,
      comment: 'My first review',
    });
    const reviewTwo = await createReviewSeed(orderTwo, {
      rating: 4,
      comment: 'My second review',
    });
    const removedReview = await createReviewSeed(removedOrder, {
      rating: 1,
      comment: 'My removed review',
      isRemoved: true,
      removedBy: objectId(),
      removedAt: new Date('2026-01-08T00:00:00.000Z'),
    });
    const otherReview = await createReviewSeed(otherBuyerOrder, {
      rating: 2,
      comment: 'Other buyers review',
    });

    await setReviewCreatedAt(reviewOne._id, new Date('2026-01-01T00:00:00.000Z'));
    await setReviewCreatedAt(reviewTwo._id, new Date('2026-01-02T00:00:00.000Z'));
    await setReviewCreatedAt(removedReview._id, new Date('2026-01-03T00:00:00.000Z'));
    await setReviewCreatedAt(otherReview._id, new Date('2026-01-04T00:00:00.000Z'));

    const res = await request(app)
      .get('/api/v1/reviews/mine')
      .set('Authorization', await authHeader(buyerOne));
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([
      reviewTwo._id.toString(),
      reviewOne._id.toString(),
    ]);
    expect(res.body.data[0]).toMatchObject({
      orderId: orderTwo._id.toString(),
      rating: 4,
      comment: 'My second review',
      reviewer: { id: buyerOne._id.toString(), name: 'Buyer One', profileImage: null },
      seller: { id: sellerTwo._id.toString(), businessName: 'Seller Two' },
      listing: { id: listingTwo._id.toString(), title: 'Mirrorless camera kit' },
      order: {
        id: orderTwo._id.toString(),
        status: 'delivered',
        paymentStatus: 'paid',
        amount: 28500,
        currency: 'BDT',
        createdAt: orderTwo.createdAt.toISOString(),
        deliveredAt: '2026-01-04T00:00:00.000Z',
      },
    });
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(
      removedReview._id.toString(),
    );
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(
      otherReview._id.toString(),
    );
    expect(JSON.stringify(res.body)).not.toContain('buyer.one@example.com');
    expect(JSON.stringify(res.body)).not.toContain('+8801766666666');

    const oldestPage = await request(app)
      .get('/api/v1/reviews/mine')
      .query({ sort: 'oldest', page: 2, limit: 1 })
      .set('Authorization', await authHeader(buyerOne));
    expect(oldestPage.status).toBe(200);
    expect(oldestPage.body.data[0].id).toBe(reviewTwo._id.toString());
    expect(oldestPage.body.meta).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });

    const buyerTwoRes = await request(app)
      .get('/api/v1/reviews/mine')
      .set('Authorization', await authHeader(buyerTwo));
    expect(buyerTwoRes.status).toBe(200);
    expect(buyerTwoRes.body.data.map((item: { id: string }) => item.id)).toEqual([
      otherReview._id.toString(),
    ]);
  });

  it('allows approved sellers to read their own submitted reviews and enforces access rules', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyerSeller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyerSeller._id, seller._id, listing._id, category._id);
    const review = await createReviewSeed(order, { comment: 'Seller buyer review' });

    const sellerMine = await request(app)
      .get('/api/v1/reviews/mine')
      .set('Authorization', await authHeader(buyerSeller));
    expect(sellerMine.status).toBe(200);
    expect(sellerMine.body.data[0].id).toBe(review._id.toString());

    const unauthenticated = await request(app).get('/api/v1/reviews/mine');
    expect(unauthenticated.status).toBe(401);

    const admin = await createUser({ role: 'admin' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const rejectedSeller = await createUser({ role: 'seller', sellerStatus: 'rejected' });
    const bannedUser = await createUser({ isBanned: true });
    for (const [actor, code] of [
      [admin, 'FORBIDDEN'],
      [pendingSeller, 'SELLER_NOT_APPROVED'],
      [rejectedSeller, 'SELLER_NOT_APPROVED'],
      [bannedUser, 'ACCOUNT_BANNED'],
    ] as const) {
      const denied = await request(app)
        .get('/api/v1/reviews/mine')
        .set('Authorization', await authHeader(actor));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe(code);
    }

    const invalid = await request(app)
      .get('/api/v1/reviews/mine')
      .query({ foo: 'bar' })
      .set('Authorization', await authHeader(buyerSeller));
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('admin review moderation', () => {
  async function seedModerationData() {
    const sellerOne = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: 'Ayesha Closet',
    });
    const sellerTwo = await createUser({
      name: 'Karim Seller',
      role: 'seller',
      businessName: 'Karim Electronics',
    });
    const buyerOne = await createUser({
      name: 'Ayesha Buyer',
      email: 'ayesha.buyer@example.com',
      phone: '+8801777777777',
    });
    const buyerTwo = await createUser({
      name: 'Rina Buyer',
      email: 'rina.buyer@example.com',
    });
    const admin = await createUser({
      name: 'Admin One',
      email: 'admin.one@example.com',
      role: 'admin',
    });
    const category = await createCategory();
    const listingOne = await createListing(sellerOne._id, category._id, {
      title: 'Camera Sale',
    });
    const listingTwo = await createListing(sellerTwo._id, category._id, {
      title: 'Laptop Sale',
    });

    const orderOne = await createOrderSeed(
      buyerOne._id,
      sellerOne._id,
      listingOne._id,
      category._id,
    );
    const orderTwo = await createOrderSeed(
      buyerTwo._id,
      sellerOne._id,
      listingOne._id,
      category._id,
    );
    const orderThree = await createOrderSeed(
      buyerOne._id,
      sellerTwo._id,
      listingTwo._id,
      category._id,
    );

    const reviewOne = await createReviewSeed(orderOne, {
      rating: 5,
      comment: 'Excellent camera condition',
      listingId: listingOne._id,
      listingSnapshot: undefined,
    });
    const reviewTwo = await createReviewSeed(orderTwo, {
      rating: 3,
      comment: 'Average experience',
    });
    const removedReview = await createReviewSeed(orderThree, {
      rating: 1,
      comment: 'Abusive removed review',
      isRemoved: true,
      removedBy: admin._id,
      removedAt: new Date('2026-01-09T00:00:00.000Z'),
    });

    await setReviewCreatedAt(reviewOne._id, new Date('2026-01-01T00:00:00.000Z'));
    await setReviewCreatedAt(reviewTwo._id, new Date('2026-01-02T00:00:00.000Z'));
    await setReviewCreatedAt(removedReview._id, new Date('2026-01-03T00:00:00.000Z'));

    return {
      sellerOne,
      sellerTwo,
      buyerOne,
      buyerTwo,
      admin,
      category,
      listingOne,
      listingTwo,
      orderOne,
      orderTwo,
      orderThree,
      reviewOne,
      reviewTwo,
      removedReview,
    };
  }

  it('lists all reviews for admins with filters, search, sorting, pagination and moderation fields', async () => {
    const data = await seedModerationData();
    const token = await authHeader(data.admin);

    const res = await request(app).get('/api/v1/admin/reviews').set('Authorization', token);
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.removedReview._id.toString(),
      data.reviewTwo._id.toString(),
      data.reviewOne._id.toString(),
    ]);
    expect(res.body.data[2]).toMatchObject({
      id: data.reviewOne._id.toString(),
      orderId: data.orderOne._id.toString(),
      rating: 5,
      comment: 'Excellent camera condition',
      reviewer: {
        id: data.buyerOne._id.toString(),
        name: 'Ayesha Buyer',
        email: 'ayesha.buyer@example.com',
        profileImage: null,
      },
      seller: { id: data.sellerOne._id.toString(), businessName: 'Ayesha Closet' },
      listing: {
        id: data.listingOne._id.toString(),
        title: 'Mirrorless camera kit',
        image: validImage,
      },
      order: { id: data.orderOne._id.toString(), status: 'delivered', paymentStatus: 'paid' },
      isRemoved: false,
      removedBy: null,
      removedAt: null,
    });
    expect(res.body.data[0]).toMatchObject({
      id: data.removedReview._id.toString(),
      isRemoved: true,
      removedBy: data.admin._id.toString(),
      removedAt: '2026-01-09T00:00:00.000Z',
    });

    const bySeller = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ sellerId: data.sellerOne._id.toString() })
      .set('Authorization', token);
    expect(bySeller.body.meta.total).toBe(2);
    expect(
      bySeller.body.data.every(
        (item: { seller: { id: string } }) => item.seller.id === data.sellerOne._id.toString(),
      ),
    ).toBe(true);

    const byListing = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ listingId: data.listingTwo._id.toString() })
      .set('Authorization', token);
    expect(byListing.body.meta.total).toBe(1);
    expect(byListing.body.data[0].id).toBe(data.removedReview._id.toString());

    const byReviewer = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ reviewerId: data.buyerTwo._id.toString() })
      .set('Authorization', token);
    expect(byReviewer.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewTwo._id.toString(),
    ]);

    const byRating = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ rating: 3 })
      .set('Authorization', token);
    expect(byRating.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewTwo._id.toString(),
    ]);

    const searchedComment = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: 'excellent' })
      .set('Authorization', token);
    expect(searchedComment.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewOne._id.toString(),
    ]);

    const searchedBuyer = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: 'rina' })
      .set('Authorization', token);
    expect(searchedBuyer.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewTwo._id.toString(),
    ]);

    const searchedSeller = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: 'Karim Electronics' })
      .set('Authorization', token);
    expect(searchedSeller.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.removedReview._id.toString(),
    ]);

    const searchedListing = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: 'Camera Sale' })
      .set('Authorization', token);
    expect(searchedListing.body.meta.total).toBe(2);

    const searchedOrder = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: data.orderTwo._id.toString() })
      .set('Authorization', token);
    expect(searchedOrder.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewTwo._id.toString(),
    ]);

    const searchedReview = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ q: data.reviewOne._id.toString() })
      .set('Authorization', token);
    expect(searchedReview.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewOne._id.toString(),
    ]);

    const oldestPaged = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ sort: 'oldest', page: 2, limit: 1 })
      .set('Authorization', token);
    expect(oldestPaged.body.data.map((item: { id: string }) => item.id)).toEqual([
      data.reviewTwo._id.toString(),
    ]);
    expect(oldestPaged.body.meta).toEqual({ page: 2, limit: 1, total: 3, totalPages: 3 });

    for (const query of [
      { sellerId: 'bad-id' },
      { listingId: 'bad-id' },
      { reviewerId: 'bad-id' },
      { rating: 0 },
      { rating: 6 },
      { rating: 'abc' },
      { sort: 'random' },
      { page: 0 },
      { limit: 101 },
      { foo: 'bar' },
    ]) {
      const invalid = await request(app)
        .get('/api/v1/admin/reviews')
        .query(query)
        .set('Authorization', token);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('enforces admin-only access for listing and removing reviews', async () => {
    const data = await seedModerationData();
    const user = await createUser({ role: 'user' });
    const seller = await createUser({ role: 'seller' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const bannedAdmin = await createUser({ role: 'admin', isBanned: true });

    const unauthenticatedList = await request(app).get('/api/v1/admin/reviews');
    expect(unauthenticatedList.status).toBe(401);

    const unauthenticatedDelete = await request(app).delete(
      `/api/v1/admin/reviews/${data.reviewOne._id.toString()}`,
    );
    expect(unauthenticatedDelete.status).toBe(401);

    for (const [actor, code] of [
      [user, 'FORBIDDEN'],
      [seller, 'FORBIDDEN'],
      [pendingSeller, 'FORBIDDEN'],
      [bannedAdmin, 'ACCOUNT_BANNED'],
    ] as const) {
      const listRes = await request(app)
        .get('/api/v1/admin/reviews')
        .set('Authorization', await authHeader(actor));
      expect(listRes.status).toBe(403);
      expect(listRes.body.error.code).toBe(code);

      const deleteRes = await request(app)
        .delete(`/api/v1/admin/reviews/${data.reviewOne._id.toString()}`)
        .set('Authorization', await authHeader(actor));
      expect(deleteRes.status).toBe(403);
      expect(deleteRes.body.error.code).toBe(code);
    }

    const stored = await Review.findById(data.reviewOne._id).lean().exec();
    expect(stored?.isRemoved).toBeUndefined();
  });

  it('soft-removes a review idempotently, hides it from public/buyer views and preserves the unique order slot', async () => {
    const seller = await createUser({
      name: 'Moderation Seller',
      role: 'seller',
      businessName: 'Moderation Business',
    });
    const buyer = await createUser({ name: 'Moderation Buyer' });
    const admin = await createUser({ name: 'Moderation Admin', role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id);
    const order = await createOrderSeed(buyer._id, seller._id, listing._id, category._id);
    const buyerToken = await authHeader(buyer);
    const adminToken = await authHeader(admin);

    const created = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', buyerToken)
      .send(reviewPayload(order._id, { rating: 5, comment: 'Temporary review' }));
    expect(created.status).toBe(201);
    const reviewId = created.body.data.id as string;

    const beforeListing = await request(app).get(
      `/api/v1/listings/${listing._id.toString()}/reviews`,
    );
    expect(beforeListing.body.meta).toMatchObject({ total: 1, summary: { average: 5, count: 1 } });
    const beforeMine = await request(app)
      .get('/api/v1/reviews/mine')
      .set('Authorization', buyerToken);
    expect(beforeMine.body.meta.total).toBe(1);

    const removed = await request(app)
      .delete(`/api/v1/admin/reviews/${reviewId}`)
      .set('Authorization', adminToken);
    expect(removed.status).toBe(200);
    expect(removed.body.data).toMatchObject({
      id: reviewId,
      orderId: order._id.toString(),
      rating: 5,
      comment: 'Temporary review',
      reviewer: { id: buyer._id.toString(), name: 'Moderation Buyer' },
      seller: { id: seller._id.toString(), businessName: 'Moderation Business' },
      listing: { id: listing._id.toString(), title: 'Mirrorless camera kit', image: validImage },
      order: { id: order._id.toString(), status: 'delivered', paymentStatus: 'paid' },
      isRemoved: true,
      removedBy: admin._id.toString(),
      removedAt: expect.any(String),
    });
    const removedAt = removed.body.data.removedAt as string;

    const stored = await Review.findById(reviewId).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.isRemoved).toBe(true);
    expect(stored?.removedBy?.toString()).toBe(admin._id.toString());
    expect(stored?.removedAt).toBeInstanceOf(Date);
    expect(stored?.orderId.equals(order._id)).toBe(true);
    expect(stored?.rating).toBe(5);
    expect(stored?.comment).toBe('Temporary review');

    const afterListing = await request(app).get(
      `/api/v1/listings/${listing._id.toString()}/reviews`,
    );
    expect(afterListing.status).toBe(200);
    expect(afterListing.body.data).toEqual([]);
    expect(afterListing.body.meta).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      summary: { average: 0, count: 0 },
    });

    const afterSeller = await request(app).get(`/api/v1/sellers/${seller._id.toString()}/reviews`);
    expect(afterSeller.body.data).toEqual([]);
    expect(afterSeller.body.meta.summary).toEqual({ average: 0, count: 0 });

    const afterMine = await request(app)
      .get('/api/v1/reviews/mine')
      .set('Authorization', buyerToken);
    expect(afterMine.body.data).toEqual([]);
    expect(afterMine.body.meta.total).toBe(0);

    const adminList = await request(app)
      .get('/api/v1/admin/reviews')
      .set('Authorization', adminToken);
    expect(adminList.body.meta.total).toBe(1);
    expect(adminList.body.data[0]).toMatchObject({
      id: reviewId,
      isRemoved: true,
      removedBy: admin._id.toString(),
      removedAt,
    });

    const duplicateAfterRemoval = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', buyerToken)
      .send(reviewPayload(order._id, { rating: 1, comment: 'Replacement attempt' }));
    expect(duplicateAfterRemoval.status).toBe(409);
    expect(duplicateAfterRemoval.body.error.code).toBe('REVIEW_EXISTS');

    const repeatedRemoval = await request(app)
      .delete(`/api/v1/admin/reviews/${reviewId}`)
      .set('Authorization', adminToken);
    expect(repeatedRemoval.status).toBe(200);
    expect(repeatedRemoval.body.data).toMatchObject({
      id: reviewId,
      isRemoved: true,
      removedBy: admin._id.toString(),
      removedAt,
    });
    expect(await Review.countDocuments()).toBe(1);
  });

  it('returns 404 for missing reviews and 400 for malformed moderation ids', async () => {
    const admin = await createUser({ role: 'admin' });
    const token = await authHeader(admin);

    const missing = await request(app)
      .delete(`/api/v1/admin/reviews/${objectId().toString()}`)
      .set('Authorization', token);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const malformed = await request(app)
      .delete('/api/v1/admin/reviews/not-an-id')
      .set('Authorization', token);
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');
  });
});
