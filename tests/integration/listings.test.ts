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
const KID = 'test-ed25519-listing-key';

const validImage = 'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg';
const secondImage = 'https://res.cloudinary.com/bechedaw/image/upload/listing-2.jpg';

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
  return `listings_test_${emailSequence}@example.com`;
}

function objectId(): Types.ObjectId {
  return new Types.ObjectId();
}

interface CreateUserInput {
  name?: string;
  email?: string;
  role?: UserRole;
  sellerStatus?: SellerStatus;
  isBanned?: boolean;
  businessName?: string;
  profileImage?: string;
  address?: string;
  phone?: string;
}

async function createUser(input: CreateUserInput = {}) {
  const role = input.role ?? 'user';
  return User.create({
    name: input.name ?? 'Test User',
    email: input.email ?? nextEmail(),
    role,
    ...(role === 'seller' ? { sellerStatus: input.sellerStatus ?? 'approved' } : {}),
    isBanned: input.isBanned ?? false,
    ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
    ...(input.profileImage !== undefined ? { profileImage: input.profileImage } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
  });
}

async function createCategory(name = 'Electronics', overrides: Record<string, unknown> = {}) {
  return Category.create({ name, ...overrides });
}

function defaultListingInput(categoryId: Types.ObjectId, sellerId: Types.ObjectId) {
  return {
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: [validImage],
    price: 28500,
    categoryId,
    condition: 'used' as const,
    location: 'Dhanmondi, Dhaka',
    sellerId,
  };
}

async function createListing(
  sellerId: Types.ObjectId,
  categoryId: Types.ObjectId,
  overrides: Record<string, unknown> = {},
) {
  return Listing.create({ ...defaultListingInput(categoryId, sellerId), ...overrides });
}

function createListingPayload(categoryId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return {
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: [validImage],
    price: 28500,
    categoryId: categoryId.toString(),
    condition: 'used',
    location: 'Dhanmondi, Dhaka',
    ...overrides,
  };
}

async function createOrder(
  buyerId: Types.ObjectId,
  sellerId: Types.ObjectId,
  listingId: Types.ObjectId,
  overrides: Record<string, unknown> = {},
) {
  const status: OrderStatus = (overrides.status as OrderStatus | undefined) ?? 'pending';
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

async function setCreatedAt(listingId: Types.ObjectId, date: Date): Promise<void> {
  await Listing.collection.updateOne({ _id: listingId }, { $set: { createdAt: date } });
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
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_listings_test' });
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
    Listing.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
    Category.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe('seller listing creation and permissions', () => {
  it('creates a pending listing owned by the authenticated approved seller', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: 'Ayesha Closet',
      profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
      address: 'Dhanmondi, Dhaka',
      phone: '+8801712345678',
    });
    const category = await createCategory('Electronics');
    const token = await authHeader(seller);

    const res = await request(app)
      .post('/api/v1/seller/listings')
      .set('Authorization', token)
      .send(
        createListingPayload(category._id, {
          title: '  Mirrorless camera kit  ',
          description: '  Well maintained mirrorless camera with two lenses.  ',
          images: [validImage, secondImage],
        }),
      );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      title: 'Mirrorless camera kit',
      description: 'Well maintained mirrorless camera with two lenses.',
      shortDescription: 'Well maintained mirrorless camera with two lenses.',
      images: [validImage, secondImage],
      coverImage: validImage,
      price: 28500,
      currency: 'BDT',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      categoryId: category._id.toString(),
      category: { id: category._id.toString(), name: 'Electronics' },
      seller: {
        id: seller._id.toString(),
        name: 'Ayesha Seller',
        sellerRating: { average: 0, count: 0 },
      },
      status: 'pending',
      isFeatured: false,
      views: 0,
      rejectionReason: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(res.body.data.sellerId).toBeUndefined();
    expect(res.body.data.id).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(res.body)).not.toContain('ayesha@example.com');
    expect(JSON.stringify(res.body)).not.toContain('+8801712345678');

    const stored = await Listing.findById(res.body.data.id).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.sellerId.equals(seller._id)).toBe(true);
    expect(stored?.categoryId.equals(category._id)).toBe(true);
    expect(stored?.status).toBe('pending');
    expect(stored?.isFeatured).toBe(false);
    expect(stored?.views).toBe(0);
  });

  it('requires an approved, unbanned seller account for creation', async () => {
    const category = await createCategory();
    const payload = createListingPayload(category._id);
    const unauthenticated = await request(app).post('/api/v1/seller/listings').send(payload);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    const admin = await createUser({ role: 'admin' });
    const user = await createUser({ role: 'user' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const rejectedSeller = await createUser({ role: 'seller', sellerStatus: 'rejected' });
    const bannedSeller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      isBanned: true,
    });

    for (const [actor, expectedCode] of [
      [admin, 'SELLER_NOT_APPROVED'],
      [user, 'SELLER_NOT_APPROVED'],
      [pendingSeller, 'SELLER_NOT_APPROVED'],
      [rejectedSeller, 'SELLER_NOT_APPROVED'],
      [bannedSeller, 'ACCOUNT_BANNED'],
    ] as const) {
      const res = await request(app)
        .post('/api/v1/seller/listings')
        .set('Authorization', await authHeader(actor))
        .send(payload);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(expectedCode);
    }
    expect(await Listing.countDocuments()).toBe(0);
  });

  it('validates create payloads and requires an active category', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory('Electronics');
    const inactiveCategory = await createCategory('Retired', { isActive: false });
    const token = await authHeader(seller);

    const invalidBodies: Record<string, unknown>[] = [
      {},
      createListingPayload(category._id, { title: 'ab' }),
      createListingPayload(category._id, { description: 'too short' }),
      createListingPayload(category._id, { images: [] }),
      createListingPayload(category._id, { images: ['javascript:alert(1)'] }),
      createListingPayload(category._id, { price: 0 }),
      createListingPayload(category._id, { price: -10 }),
      createListingPayload(category._id, { price: '28500' }),
      createListingPayload(category._id, { categoryId: 'not-an-object-id' }),
      createListingPayload(category._id, { condition: 'broken' }),
      createListingPayload(category._id, { location: 'x' }),
      { ...createListingPayload(category._id), sellerId: objectId().toString() },
      { ...createListingPayload(category._id), status: 'approved' },
      { ...createListingPayload(category._id), isFeatured: true },
      { ...createListingPayload(category._id), views: 100 },
      { ...createListingPayload(category._id), deletedAt: new Date().toISOString() },
    ];

    for (const body of invalidBodies) {
      const res = await request(app)
        .post('/api/v1/seller/listings')
        .set('Authorization', token)
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
    }

    for (const categoryId of [objectId(), inactiveCategory._id]) {
      const res = await request(app)
        .post('/api/v1/seller/listings')
        .set('Authorization', token)
        .send(createListingPayload(categoryId));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'categoryId' })]),
      );
    }
    expect(await Listing.countDocuments()).toBe(0);
  });
});

describe('public listing discovery and detail', () => {
  it('lists only public listings and excludes banned sellers and soft-deleted records', async () => {
    const seller = await createUser({ name: 'Approved Seller', role: 'seller' });
    const bannedSeller = await createUser({
      name: 'Banned Seller',
      role: 'seller',
      isBanned: true,
    });
    const category = await createCategory();
    const t1 = new Date('2026-01-01T00:00:00.000Z');
    const t2 = new Date('2026-01-02T00:00:00.000Z');

    const approved = await createListing(seller._id, category._id, {
      title: 'Approved listing',
      status: 'approved',
    });
    const active = await createListing(seller._id, category._id, {
      title: 'Active listing',
      status: 'active',
    });
    await createListing(seller._id, category._id, { title: 'Pending listing', status: 'pending' });
    await createListing(seller._id, category._id, {
      title: 'Rejected listing',
      status: 'rejected',
    });
    await createListing(seller._id, category._id, { title: 'Sold listing', status: 'sold' });
    await createListing(seller._id, category._id, {
      title: 'Deleted listing',
      status: 'approved',
      deletedAt: new Date(),
    });
    await createListing(bannedSeller._id, category._id, {
      title: 'Banned seller listing',
      status: 'approved',
    });
    await setCreatedAt(approved._id, t1);
    await setCreatedAt(active._id, t2);

    const res = await request(app).get('/api/v1/listings');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.map((item: { title: string }) => item.title)).toEqual([
      'Active listing',
      'Approved listing',
    ]);
    expect(res.body.meta).toEqual({ page: 1, limit: 12, total: 2, totalPages: 1 });
    expect(res.body.data[0]).toMatchObject({
      id: active._id.toString(),
      title: 'Active listing',
      shortDescription: expect.any(String),
      price: 28500,
      currency: 'BDT',
      coverImage: validImage,
      condition: 'used',
      category: { id: category._id.toString(), name: 'Electronics' },
      location: 'Dhanmondi, Dhaka',
      seller: {
        id: seller._id.toString(),
        name: 'Approved Seller',
        sellerRating: { average: 0, count: 0 },
      },
      isFeatured: false,
      views: 0,
    });
    expect(res.body.data[0].status).toBeUndefined();
    expect(res.body.data[0].description).toBeUndefined();
    expect(res.body.data[0].seller.email).toBeUndefined();
    expect(res.body.data[0].seller.phone).toBeUndefined();
  });

  it('spans multiple pages by default once more than 12 public listings exist', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory();

    for (let index = 1; index <= 15; index += 1) {
      await createListing(seller._id, category._id, {
        title: `Seed catalogue listing ${String(index).padStart(2, '0')}`,
        status: index % 2 === 0 ? 'active' : 'approved',
        price: index * 1000,
        views: index,
      });
    }

    const firstPage = await request(app).get('/api/v1/listings');
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.data).toHaveLength(12);
    expect(firstPage.body.meta).toEqual({ page: 1, limit: 12, total: 15, totalPages: 2 });
    const firstPageIds = new Set(
      firstPage.body.data.map((item: { id: string; title: string }) => item.id),
    );
    expect(firstPage.body.data[0].title).toBe('Seed catalogue listing 15');

    const secondPage = await request(app).get('/api/v1/listings?page=2');
    expect(secondPage.status).toBe(200);
    expect(secondPage.body.data).toHaveLength(3);
    expect(secondPage.body.meta).toEqual({ page: 2, limit: 12, total: 15, totalPages: 2 });
    for (const item of secondPage.body.data as { id: string }[]) {
      expect(firstPageIds.has(item.id)).toBe(false);
    }

    const largerPage = await request(app).get('/api/v1/listings?limit=24');
    expect(largerPage.status).toBe(200);
    expect(largerPage.body.data).toHaveLength(15);
    expect(largerPage.body.meta).toEqual({ page: 1, limit: 24, total: 15, totalPages: 1 });
  });

  it('searches, filters, sorts and paginates public listings in MongoDB', async () => {
    const seller = await createUser({ role: 'seller' });
    const cameras = await createCategory('Cameras');
    const phones = await createCategory('Phones');
    const furniture = await createCategory('Furniture');

    const camera = await createListing(seller._id, cameras._id, {
      title: 'C++ Camera Kit',
      description: 'Mirrorless camera body and prime lens in great shape.',
      price: 30000,
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      status: 'approved',
      views: 10,
    });
    const phone = await createListing(seller._id, phones._id, {
      title: 'iPhone 12 Blue',
      description: 'Good battery health with a clean screen.',
      price: 28000,
      condition: 'like-new',
      location: 'Gulshan, Dhaka',
      status: 'approved',
      views: 50,
    });
    const chair = await createListing(seller._id, furniture._id, {
      title: 'Office Chair',
      description: 'Ergonomic mesh chair for long work days.',
      price: 8000,
      condition: 'new',
      location: 'Banani, Dhaka',
      status: 'active',
      views: 5,
    });
    const filmCamera = await createListing(seller._id, cameras._id, {
      title: 'Vintage Camera',
      description: 'Film camera from the 1980s with original strap.',
      price: 15000,
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      status: 'approved',
      views: 20,
    });
    await createListing(seller._id, cameras._id, {
      title: 'Hidden Camera',
      description: 'This pending camera should never be searched.',
      price: 10000,
      location: 'Dhanmondi, Dhaka',
      status: 'pending',
    });

    await setCreatedAt(camera._id, new Date('2026-01-01T00:00:00.000Z'));
    await setCreatedAt(phone._id, new Date('2026-01-02T00:00:00.000Z'));
    await setCreatedAt(chair._id, new Date('2026-01-03T00:00:00.000Z'));
    await setCreatedAt(filmCamera._id, new Date('2026-01-04T00:00:00.000Z'));

    const literalSearch = await request(app).get(`/api/v1/listings?q=${encodeURIComponent('C++')}`);
    expect(literalSearch.status).toBe(200);
    expect(literalSearch.body.data.map((item: { id: string }) => item.id)).toEqual([
      camera._id.toString(),
    ]);

    const descriptionSearch = await request(app).get('/api/v1/listings?q=MIRRORLESS');
    expect(descriptionSearch.body.data.map((item: { id: string }) => item.id)).toEqual([
      camera._id.toString(),
    ]);

    const regexInjection = await request(app).get(`/api/v1/listings?q=${encodeURIComponent('.*')}`);
    expect(regexInjection.status).toBe(200);
    expect(regexInjection.body.data).toEqual([]);

    const categoryFilter = await request(app).get(
      `/api/v1/listings?category=${cameras._id.toString()}&sort=price_asc`,
    );
    expect(categoryFilter.body.data.map((item: { id: string }) => item.id)).toEqual([
      filmCamera._id.toString(),
      camera._id.toString(),
    ]);

    const priceFilter = await request(app).get('/api/v1/listings?minPrice=15000&maxPrice=28000');
    expect(priceFilter.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [phone._id.toString(), filmCamera._id.toString()].sort(),
    );

    const conditionFilter = await request(app).get('/api/v1/listings?condition=like-new');
    expect(conditionFilter.body.data.map((item: { id: string }) => item.id)).toEqual([
      phone._id.toString(),
    ]);

    const locationFilter = await request(app).get('/api/v1/listings?location=dhanmondi');
    expect(locationFilter.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [camera._id.toString(), filmCamera._id.toString()].sort(),
    );

    const combinedPage1 = await request(app).get(
      `/api/v1/listings?category=${cameras._id.toString()}&condition=used&location=dhaka&minPrice=10000&maxPrice=40000&sort=price_asc&page=1&limit=1`,
    );
    expect(combinedPage1.status).toBe(200);
    expect(combinedPage1.body.data.map((item: { id: string }) => item.id)).toEqual([
      filmCamera._id.toString(),
    ]);
    expect(combinedPage1.body.meta).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });

    const combinedPage2 = await request(app).get(
      `/api/v1/listings?category=${cameras._id.toString()}&condition=used&location=dhaka&minPrice=10000&maxPrice=40000&sort=price_asc&page=2&limit=1`,
    );
    expect(combinedPage2.body.data.map((item: { id: string }) => item.id)).toEqual([
      camera._id.toString(),
    ]);

    const priceDescending = await request(app).get('/api/v1/listings?sort=price_desc');
    expect(priceDescending.body.data.map((item: { id: string }) => item.id)).toEqual([
      camera._id.toString(),
      phone._id.toString(),
      filmCamera._id.toString(),
      chair._id.toString(),
    ]);

    const popular = await request(app).get('/api/v1/listings?sort=popular');
    expect(popular.body.data.map((item: { id: string }) => item.id)).toEqual([
      phone._id.toString(),
      filmCamera._id.toString(),
      camera._id.toString(),
      chair._id.toString(),
    ]);

    const newest = await request(app).get('/api/v1/listings');
    expect(newest.body.data.map((item: { id: string }) => item.id)).toEqual([
      filmCamera._id.toString(),
      chair._id.toString(),
      phone._id.toString(),
      camera._id.toString(),
    ]);

    const secondPage = await request(app).get('/api/v1/listings?page=2&limit=2');
    expect(secondPage.body.data.map((item: { id: string }) => item.id)).toEqual([
      phone._id.toString(),
      camera._id.toString(),
    ]);
    expect(secondPage.body.meta).toEqual({ page: 2, limit: 2, total: 4, totalPages: 2 });

    const invalidQueries = [
      'minPrice=30000&maxPrice=10000',
      'sort=random',
      'limit=51',
      'limit=0',
      'page=0',
      'condition=broken',
      'foo=bar',
    ];
    for (const query of invalidQueries) {
      const res = await request(app).get(`/api/v1/listings?${query}`);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const operatorInjection = await request(app).get(
      `/api/v1/listings?category[$ne]=${objectId().toString()}`,
    );
    expect(operatorInjection.status).toBe(422);
    expect(operatorInjection.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns featured public listings newest first and bounds the limit', async () => {
    const seller = await createUser({ role: 'seller' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const category = await createCategory();

    const first = await createListing(seller._id, category._id, {
      title: 'Featured one',
      status: 'approved',
      isFeatured: true,
    });
    const second = await createListing(seller._id, category._id, {
      title: 'Featured two',
      status: 'active',
      isFeatured: true,
    });
    await createListing(seller._id, category._id, {
      title: 'Not featured',
      status: 'approved',
      isFeatured: false,
    });
    await createListing(seller._id, category._id, {
      title: 'Featured pending',
      status: 'pending',
      isFeatured: true,
    });
    await createListing(seller._id, category._id, {
      title: 'Featured deleted',
      status: 'approved',
      isFeatured: true,
      deletedAt: new Date(),
    });
    await createListing(bannedSeller._id, category._id, {
      title: 'Featured banned seller',
      status: 'approved',
      isFeatured: true,
    });
    await setCreatedAt(first._id, new Date('2026-01-01T00:00:00.000Z'));
    await setCreatedAt(second._id, new Date('2026-01-02T00:00:00.000Z'));

    const res = await request(app).get('/api/v1/listings/featured');
    expect(res.status).toBe(200);
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([
      second._id.toString(),
      first._id.toString(),
    ]);

    const limited = await request(app).get('/api/v1/listings/featured?limit=1');
    expect(limited.status).toBe(200);
    expect(limited.body.data.map((item: { id: string }) => item.id)).toEqual([
      second._id.toString(),
    ]);

    for (const query of ['limit=0', 'limit=25', 'foo=bar']) {
      const invalid = await request(app).get(`/api/v1/listings/featured?${query}`);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }

    await Listing.deleteMany({});
    const empty = await request(app).get('/api/v1/listings/featured');
    expect(empty.status).toBe(200);
    expect(empty.body.data).toEqual([]);
  });

  it('returns detail with seller summary, viewer flags and atomic view increments', async () => {
    const seller = await createUser({
      name: 'Ayesha Seller',
      role: 'seller',
      businessName: 'Ayesha Closet',
      profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
      address: 'Dhanmondi, Dhaka',
      phone: '+8801712345678',
    });
    const buyer = await createUser({ name: 'Buyer One', role: 'user' });
    const admin = await createUser({ name: 'Admin One', role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, {
      status: 'approved',
      images: [validImage, secondImage],
      description:
        'A very well maintained mirrorless camera kit with two lenses, batteries, charger and the original carrying bag included. The camera has been used gently for personal travel photography and everything works perfectly.',
    });
    const reviewer1 = await createUser();
    const reviewer2 = await createUser();

    await Review.create([
      {
        orderId: objectId(),
        reviewerId: reviewer1._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 5,
      },
      {
        orderId: objectId(),
        reviewerId: reviewer2._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 4,
      },
      {
        orderId: objectId(),
        reviewerId: reviewer2._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 1,
        isRemoved: true,
      },
    ]);

    const adminRes = await request(app)
      .get(`/api/v1/listings/${listing._id.toString()}`)
      .set('Authorization', await authHeader(admin));
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data).toMatchObject({
      id: listing._id.toString(),
      status: 'approved',
      views: 0,
      isInWishlist: false,
      canBuy: false,
      seller: {
        id: seller._id.toString(),
        name: 'Ayesha Seller',
        businessName: 'Ayesha Closet',
        profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
        location: 'Dhanmondi, Dhaka',
        sellerRating: { average: 4.5, count: 2 },
      },
    });

    const ownerRes = await request(app)
      .get(`/api/v1/listings/${listing._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data.views).toBe(0);
    expect(ownerRes.body.data.canBuy).toBe(false);
    expect(ownerRes.body.data.status).toBe('approved');

    const anonymousRes = await request(app).get(`/api/v1/listings/${listing._id.toString()}`);
    expect(anonymousRes.status).toBe(200);
    expect(anonymousRes.body.data).toMatchObject({
      id: listing._id.toString(),
      title: 'Mirrorless camera kit',
      description:
        'A very well maintained mirrorless camera kit with two lenses, batteries, charger and the original carrying bag included. The camera has been used gently for personal travel photography and everything works perfectly.',
      images: [validImage, secondImage],
      coverImage: validImage,
      views: 1,
      isInWishlist: false,
      canBuy: false,
      seller: {
        id: seller._id.toString(),
        name: 'Ayesha Seller',
        businessName: 'Ayesha Closet',
        profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
        location: 'Dhanmondi, Dhaka',
        sellerRating: { average: 4.5, count: 2 },
      },
    });
    expect(anonymousRes.body.data.shortDescription.length).toBeLessThanOrEqual(160);
    expect(anonymousRes.body.data.shortDescription.endsWith('…')).toBe(true);
    expect(anonymousRes.body.data.status).toBeUndefined();
    expect(JSON.stringify(anonymousRes.body)).not.toContain(seller.email);
    expect(JSON.stringify(anonymousRes.body)).not.toContain('+8801712345678');

    await User.updateOne({ _id: buyer._id }, { $addToSet: { wishlist: listing._id } }).exec();
    const buyerRes = await request(app)
      .get(`/api/v1/listings/${listing._id.toString()}`)
      .set('Authorization', await authHeader(buyer));
    expect(buyerRes.status).toBe(200);
    expect(buyerRes.body.data).toMatchObject({
      views: 2,
      isInWishlist: true,
      canBuy: true,
    });
    expect(buyerRes.body.data.status).toBeUndefined();
    expect(buyerRes.body.data.rejectionReason).toBeUndefined();

    const stored = await Listing.findById(listing._id).lean().exec();
    expect(stored?.views).toBe(2);

    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).get(`/api/v1/listings/${listing._id.toString()}`),
      ),
    );
    expect(concurrent.every((response) => response.status === 200)).toBe(true);
    const afterConcurrent = await Listing.findById(listing._id).lean().exec();
    expect(afterConcurrent?.views).toBe(7);
  });

  it('hides non-public and deleted listings while allowing owner and admin previews', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser({ role: 'user' });
    const admin = await createUser({ role: 'admin' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const category = await createCategory();
    const adminId = objectId();

    const rejected = await createListing(seller._id, category._id, {
      status: 'rejected',
      moderation: {
        reviewedBy: adminId,
        reviewedAt: new Date('2026-01-05T00:00:00.000Z'),
        rejectionReason: 'Blurry photos',
      },
    });
    const deleted = await createListing(seller._id, category._id, {
      status: 'approved',
      deletedAt: new Date(),
      deletedBy: admin._id,
    });
    const bannedListing = await createListing(bannedSeller._id, category._id, {
      status: 'approved',
    });
    const pending = await createListing(seller._id, category._id, { status: 'pending' });

    for (const path of [
      `/api/v1/listings/${rejected._id.toString()}`,
      `/api/v1/listings/${deleted._id.toString()}`,
      `/api/v1/listings/${bannedListing._id.toString()}`,
    ]) {
      const anonymous = await request(app).get(path);
      expect(anonymous.status).toBe(404);
      expect(anonymous.body.error.code).toBe('LISTING_NOT_FOUND');
    }

    const otherUser = await request(app)
      .get(`/api/v1/listings/${pending._id.toString()}`)
      .set('Authorization', await authHeader(buyer));
    expect(otherUser.status).toBe(404);
    expect(otherUser.body.error.code).toBe('LISTING_NOT_FOUND');

    const ownerPreview = await request(app)
      .get(`/api/v1/listings/${rejected._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(ownerPreview.status).toBe(200);
    expect(ownerPreview.body.data).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Blurry photos',
      views: 0,
      canBuy: false,
    });
    expect((await Listing.findById(rejected._id).lean().exec())?.views).toBe(0);

    const adminPreview = await request(app)
      .get(`/api/v1/listings/${pending._id.toString()}`)
      .set('Authorization', await authHeader(admin));
    expect(adminPreview.status).toBe(200);
    expect(adminPreview.body.data).toMatchObject({ status: 'pending', views: 0 });

    for (const actor of [seller, admin]) {
      const deletedPreview = await request(app)
        .get(`/api/v1/listings/${deleted._id.toString()}`)
        .set('Authorization', await authHeader(actor));
      expect(deletedPreview.status).toBe(404);
      expect(deletedPreview.body.error.code).toBe('LISTING_NOT_FOUND');
    }

    const invalidToken = await request(app)
      .get(`/api/v1/listings/${pending._id.toString()}`)
      .set('Authorization', 'Bearer not-a-jwt');
    expect(invalidToken.status).toBe(404);
    expect(invalidToken.body.error.code).toBe('LISTING_NOT_FOUND');

    const missing = await request(app).get(`/api/v1/listings/${objectId().toString()}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LISTING_NOT_FOUND');

    const invalidId = await request(app).get('/api/v1/listings/not-an-object-id');
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');
  });
});

describe('seller listing management, moderation and deletion', () => {
  it('lists own listings with status search sort and pagination', async () => {
    const seller = await createUser({ role: 'seller' });
    const otherSeller = await createUser({ role: 'seller' });
    const category = await createCategory();

    const alpha = await createListing(seller._id, category._id, {
      title: 'Camera Alpha',
      status: 'approved',
      price: 30000,
      views: 10,
    });
    const tripod = await createListing(seller._id, category._id, {
      title: 'Tripod Stand',
      status: 'pending',
      price: 10000,
      views: 40,
    });
    const lamp = await createListing(seller._id, category._id, {
      title: 'Desk Lamp',
      status: 'rejected',
      price: 5000,
      views: 2,
    });
    await createListing(seller._id, category._id, {
      title: 'Deleted listing',
      status: 'approved',
      deletedAt: new Date(),
    });
    await createListing(otherSeller._id, category._id, {
      title: 'Other seller camera',
      status: 'approved',
    });
    await setCreatedAt(alpha._id, new Date('2026-02-01T00:00:00.000Z'));
    await setCreatedAt(tripod._id, new Date('2026-02-02T00:00:00.000Z'));
    await setCreatedAt(lamp._id, new Date('2026-02-03T00:00:00.000Z'));

    const token = await authHeader(seller);
    const all = await request(app).get('/api/v1/seller/listings').set('Authorization', token);
    expect(all.status).toBe(200);
    expect(all.body.data.map((item: { id: string }) => item.id)).toEqual([
      lamp._id.toString(),
      tripod._id.toString(),
      alpha._id.toString(),
    ]);
    expect(all.body.meta).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
    expect(all.body.data[0]).toMatchObject({
      status: 'rejected',
      category: { id: category._id.toString(), name: 'Electronics' },
      seller: { id: seller._id.toString(), name: seller.name },
    });

    const pendingOnly = await request(app)
      .get('/api/v1/seller/listings?status=pending')
      .set('Authorization', token);
    expect(pendingOnly.body.data.map((item: { id: string }) => item.id)).toEqual([
      tripod._id.toString(),
    ]);

    const search = await request(app)
      .get('/api/v1/seller/listings?q=ALPHA')
      .set('Authorization', token);
    expect(search.body.data.map((item: { id: string }) => item.id)).toEqual([alpha._id.toString()]);

    const sorted = await request(app)
      .get('/api/v1/seller/listings?sort=views&page=2&limit=2')
      .set('Authorization', token);
    expect(sorted.status).toBe(200);
    expect(sorted.body.data.map((item: { id: string }) => item.id)).toEqual([lamp._id.toString()]);
    expect(sorted.body.meta).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });

    const priceAscending = await request(app)
      .get('/api/v1/seller/listings?sort=price_asc')
      .set('Authorization', token);
    expect(priceAscending.body.data.map((item: { id: string }) => item.id)).toEqual([
      lamp._id.toString(),
      tripod._id.toString(),
      alpha._id.toString(),
    ]);

    const invalid = await request(app)
      .get('/api/v1/seller/listings?foo=bar')
      .set('Authorization', token);
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns own listings in any status and hides other sellers and deleted records', async () => {
    const seller = await createUser({ role: 'seller' });
    const otherSeller = await createUser({ role: 'seller' });
    const category = await createCategory();
    const rejected = await createListing(seller._id, category._id, { status: 'rejected' });
    const deleted = await createListing(seller._id, category._id, {
      status: 'approved',
      deletedAt: new Date(),
    });

    const own = await request(app)
      .get(`/api/v1/seller/listings/${rejected._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(own.status).toBe(200);
    expect(own.body.data.id).toBe(rejected._id.toString());
    expect(own.body.data.status).toBe('rejected');

    const other = await request(app)
      .get(`/api/v1/seller/listings/${rejected._id.toString()}`)
      .set('Authorization', await authHeader(otherSeller));
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('LISTING_NOT_FOUND');

    const deletedOwn = await request(app)
      .get(`/api/v1/seller/listings/${deleted._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(deletedOwn.status).toBe(404);
    expect(deletedOwn.body.error.code).toBe('LISTING_NOT_FOUND');

    const invalidId = await request(app)
      .get('/api/v1/seller/listings/not-an-id')
      .set('Authorization', await authHeader(seller));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');
  });

  it('updates pending listings and validates update payloads', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory('Electronics');
    const nextCategory = await createCategory('Cameras');
    const listing = await createListing(seller._id, category._id, { status: 'pending' });
    const token = await authHeader(seller);

    const updated = await request(app)
      .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
      .set('Authorization', token)
      .send({
        title: 'Updated camera kit',
        description: 'Updated description with more complete details.',
        images: [secondImage],
        price: 32000,
        categoryId: nextCategory._id.toString(),
        condition: 'refurbished',
        location: 'Gulshan, Dhaka',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      title: 'Updated camera kit',
      description: 'Updated description with more complete details.',
      images: [secondImage],
      coverImage: secondImage,
      price: 32000,
      categoryId: nextCategory._id.toString(),
      category: { id: nextCategory._id.toString(), name: 'Cameras' },
      condition: 'refurbished',
      location: 'Gulshan, Dhaka',
      status: 'pending',
      isFeatured: false,
    });

    const invalidBodies: Record<string, unknown>[] = [
      {},
      { title: 'x' },
      { price: 0 },
      { condition: 'bad' },
      { categoryId: 'bad-id' },
      { sellerId: objectId().toString() },
      { status: 'approved' },
      { views: 99 },
    ];
    for (const body of invalidBodies) {
      const res = await request(app)
        .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
        .set('Authorization', token)
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const invalidCategory = await request(app)
      .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
      .set('Authorization', token)
      .send({ categoryId: objectId().toString() });
    expect(invalidCategory.status).toBe(422);
    expect(invalidCategory.body.error.code).toBe('VALIDATION_ERROR');

    const invalidId = await request(app)
      .patch('/api/v1/seller/listings/not-an-id')
      .set('Authorization', token)
      .send({ title: 'Valid title' });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const missing = await request(app)
      .patch(`/api/v1/seller/listings/${objectId().toString()}`)
      .set('Authorization', token)
      .send({ title: 'Valid title' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LISTING_NOT_FOUND');
  });

  it('resubmits rejected listings to pending and clears moderation', async () => {
    const seller = await createUser({ role: 'seller' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, {
      status: 'rejected',
      isFeatured: true,
      moderation: {
        reviewedBy: admin._id,
        reviewedAt: new Date('2026-01-01T00:00:00.000Z'),
        rejectionReason: 'Blurry photos',
      },
    });

    const res = await request(app)
      .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
      .set('Authorization', await authHeader(seller))
      .send({ description: 'New clearer description without blurry photos.' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'pending',
      isFeatured: false,
      rejectionReason: null,
    });

    const stored = await Listing.findById(listing._id).lean().exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.isFeatured).toBe(false);
    expect(stored?.moderation).toBeUndefined();
  });

  it('keeps harmless public edits live and resets significant edits to pending', async () => {
    const seller = await createUser({ role: 'seller' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory('Electronics');
    const nextCategory = await createCategory('Cameras');
    const token = await authHeader(seller);
    const moderation = {
      reviewedBy: admin._id,
      reviewedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const harmlessListing = await createListing(seller._id, category._id, {
      status: 'approved',
      isFeatured: true,
      moderation,
    });
    const harmless = await request(app)
      .patch(`/api/v1/seller/listings/${harmlessListing._id.toString()}`)
      .set('Authorization', token)
      .send({
        description: 'Updated description that remains within the same listing details.',
        location: 'Gulshan, Dhaka',
      });
    expect(harmless.status).toBe(200);
    expect(harmless.body.data).toMatchObject({
      status: 'approved',
      isFeatured: true,
      location: 'Gulshan, Dhaka',
      rejectionReason: null,
    });
    const harmlessStored = await Listing.findById(harmlessListing._id).lean().exec();
    expect(harmlessStored?.moderation?.reviewedBy?.equals(admin._id)).toBe(true);
    const publicVisible = await request(app).get(
      `/api/v1/listings/${harmlessListing._id.toString()}`,
    );
    expect(publicVisible.status).toBe(200);

    const significantChanges: Array<Record<string, unknown>> = [
      { title: 'Significantly renamed listing' },
      { price: 99999 },
      { images: [secondImage] },
      { categoryId: nextCategory._id.toString() },
      { condition: 'new' },
    ];
    for (const [index, change] of significantChanges.entries()) {
      const listing = await createListing(seller._id, category._id, {
        title: `Public listing ${index}`,
        status: 'approved',
        isFeatured: true,
        moderation,
      });
      const res = await request(app)
        .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
        .set('Authorization', token)
        .send(change);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'pending',
        isFeatured: false,
        rejectionReason: null,
      });
      const stored = await Listing.findById(listing._id).lean().exec();
      expect(stored?.status).toBe('pending');
      expect(stored?.isFeatured).toBe(false);
      expect(stored?.moderation).toBeUndefined();
    }
  });

  it('blocks sold edits and protected edits when confirmed or fulfilled orders exist', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser({ role: 'user' });
    const category = await createCategory();
    const token = await authHeader(seller);

    const sold = await createListing(seller._id, category._id, { status: 'sold' });
    const soldRes = await request(app)
      .patch(`/api/v1/seller/listings/${sold._id.toString()}`)
      .set('Authorization', token)
      .send({ description: 'Try editing a sold listing description.' });
    expect(soldRes.status).toBe(409);
    expect(soldRes.body.error.code).toBe('INVALID_STATE');

    for (const orderStatus of ['confirmed', 'shipped', 'delivered'] as const) {
      const listing = await createListing(seller._id, category._id, { status: 'approved' });
      await createOrder(buyer._id, seller._id, listing._id, { status: orderStatus });

      const blocked = await request(app)
        .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
        .set('Authorization', token)
        .send({ title: `Changed title for ${orderStatus}` });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('LISTING_HAS_ACTIVE_ORDER');

      const blockedImages = await request(app)
        .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
        .set('Authorization', token)
        .send({ images: [secondImage] });
      expect(blockedImages.status).toBe(409);
      expect(blockedImages.body.error.code).toBe('LISTING_HAS_ACTIVE_ORDER');
    }

    const deliveredListing = await createListing(seller._id, category._id, {
      status: 'approved',
    });
    await createOrder(buyer._id, seller._id, deliveredListing._id, { status: 'delivered' });
    const harmless = await request(app)
      .patch(`/api/v1/seller/listings/${deliveredListing._id.toString()}`)
      .set('Authorization', token)
      .send({ description: 'Harmless description update with an active order.' });
    expect(harmless.status).toBe(200);
    expect(harmless.body.data.status).toBe('approved');

    const pendingOrderListing = await createListing(seller._id, category._id, {
      status: 'approved',
    });
    await createOrder(buyer._id, seller._id, pendingOrderListing._id, { status: 'pending' });
    const pendingOrderEdit = await request(app)
      .patch(`/api/v1/seller/listings/${pendingOrderListing._id.toString()}`)
      .set('Authorization', token)
      .send({ price: 31000 });
    expect(pendingOrderEdit.status).toBe(200);
    expect(pendingOrderEdit.body.data).toMatchObject({
      price: 31000,
      status: 'pending',
    });
  });

  it('deletes owned listings safely and archives listings referenced by orders', async () => {
    const seller = await createUser({ role: 'seller' });
    const otherSeller = await createUser({ role: 'seller' });
    const buyer = await createUser({ role: 'user' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const token = await authHeader(seller);

    const unreferenced = await createListing(seller._id, category._id, { status: 'pending' });
    const deleted = await request(app)
      .delete(`/api/v1/seller/listings/${unreferenced._id.toString()}`)
      .set('Authorization', token);
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');
    expect(await Listing.findById(unreferenced._id).lean().exec()).toBeNull();

    const deletedAgain = await request(app)
      .delete(`/api/v1/seller/listings/${unreferenced._id.toString()}`)
      .set('Authorization', token);
    expect(deletedAgain.status).toBe(404);
    expect(deletedAgain.body.error.code).toBe('LISTING_NOT_FOUND');

    const referenced = await createListing(seller._id, category._id, {
      status: 'approved',
      isFeatured: true,
    });
    const order = await createOrder(buyer._id, seller._id, referenced._id, { status: 'pending' });
    const archived = await request(app)
      .delete(`/api/v1/seller/listings/${referenced._id.toString()}`)
      .set('Authorization', token);
    expect(archived.status).toBe(204);
    expect(archived.text).toBe('');

    const stored = await Listing.findById(referenced._id).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(stored?.deletedBy?.equals(seller._id)).toBe(true);
    expect(stored?.isFeatured).toBe(false);

    const orderStillExists = await Order.findById(order._id).lean().exec();
    expect(orderStillExists?.listingId.equals(referenced._id)).toBe(true);
    expect(orderStillExists?.status).toBe('pending');

    const publicList = await request(app).get('/api/v1/listings');
    expect(publicList.body.data).toEqual([]);
    const publicDetail = await request(app).get(`/api/v1/listings/${referenced._id.toString()}`);
    expect(publicDetail.status).toBe(404);
    const sellerDetail = await request(app)
      .get(`/api/v1/seller/listings/${referenced._id.toString()}`)
      .set('Authorization', token);
    expect(sellerDetail.status).toBe(404);

    const adminDetail = await request(app)
      .get(`/api/v1/admin/listings/${referenced._id.toString()}`)
      .set('Authorization', await authHeader(admin));
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.data.deletedAt).toEqual(expect.any(String));
    expect(adminDetail.body.data.deletedBy).toBe(seller._id.toString());

    const otherOwned = await createListing(seller._id, category._id, { status: 'pending' });
    const otherDelete = await request(app)
      .delete(`/api/v1/seller/listings/${otherOwned._id.toString()}`)
      .set('Authorization', await authHeader(otherSeller));
    expect(otherDelete.status).toBe(404);
    expect(otherDelete.body.error.code).toBe('LISTING_NOT_FOUND');
    expect(await Listing.findById(otherOwned._id).lean().exec()).not.toBeNull();
  });

  it('enforces approved-seller permissions on all seller listing routes', async () => {
    const seller = await createUser({ role: 'seller' });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, { status: 'pending' });
    const user = await createUser({ role: 'user' });
    const pendingSeller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const rejectedSeller = await createUser({ role: 'seller', sellerStatus: 'rejected' });
    const bannedSeller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      isBanned: true,
    });

    for (const actor of [user, pendingSeller, rejectedSeller]) {
      const token = await authHeader(actor);
      const requests = [
        request(app).get('/api/v1/seller/listings').set('Authorization', token),
        request(app)
          .post('/api/v1/seller/listings')
          .set('Authorization', token)
          .send(createListingPayload(category._id)),
        request(app)
          .get(`/api/v1/seller/listings/${listing._id.toString()}`)
          .set('Authorization', token),
        request(app)
          .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
          .set('Authorization', token)
          .send({ title: 'Valid title' }),
        request(app)
          .delete(`/api/v1/seller/listings/${listing._id.toString()}`)
          .set('Authorization', token),
      ];
      for (const response of await Promise.all(requests)) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('SELLER_NOT_APPROVED');
      }
    }

    const bannedToken = await authHeader(bannedSeller);
    const bannedRequests = [
      request(app).get('/api/v1/seller/listings').set('Authorization', bannedToken),
      request(app)
        .post('/api/v1/seller/listings')
        .set('Authorization', bannedToken)
        .send(createListingPayload(category._id)),
      request(app)
        .delete(`/api/v1/seller/listings/${listing._id.toString()}`)
        .set('Authorization', bannedToken),
    ];
    for (const response of await Promise.all(bannedRequests)) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ACCOUNT_BANNED');
    }

    const unauthenticated = await request(app).get('/api/v1/seller/listings');
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');
    expect(await Listing.findById(listing._id).lean().exec()).not.toBeNull();
  });
});

describe('admin listing management, moderation, featured and deletion', () => {
  it('restricts admin listing routes to live admins', async () => {
    const seller = await createUser({ role: 'seller' });
    const user = await createUser({ role: 'user' });
    const bannedAdmin = await createUser({ role: 'admin', isBanned: true });
    const category = await createCategory();
    const listing = await createListing(seller._id, category._id, { status: 'pending' });

    const unauthenticated = await request(app).get('/api/v1/admin/listings');
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    for (const actor of [user, seller]) {
      const token = await authHeader(actor);
      const requests = [
        request(app).get('/api/v1/admin/listings').set('Authorization', token),
        request(app)
          .get(`/api/v1/admin/listings/${listing._id.toString()}`)
          .set('Authorization', token),
        request(app)
          .patch(`/api/v1/admin/listings/${listing._id.toString()}/approve`)
          .set('Authorization', token),
        request(app)
          .patch(`/api/v1/admin/listings/${listing._id.toString()}/reject`)
          .set('Authorization', token)
          .send({}),
        request(app)
          .patch(`/api/v1/admin/listings/${listing._id.toString()}/feature`)
          .set('Authorization', token)
          .send({ isFeatured: true }),
        request(app)
          .delete(`/api/v1/admin/listings/${listing._id.toString()}`)
          .set('Authorization', token),
      ];
      for (const response of await Promise.all(requests)) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('FORBIDDEN');
      }
    }

    const banned = await request(app)
      .get('/api/v1/admin/listings')
      .set('Authorization', await authHeader(bannedAdmin));
    expect(banned.status).toBe(403);
    expect(banned.body.error.code).toBe('ACCOUNT_BANNED');

    const stored = await Listing.findById(listing._id).lean().exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.deletedAt).toBeUndefined();
  });

  it('lists all listings including soft-deleted with admin filters search and pagination', async () => {
    const sellerOne = await createUser({
      name: 'Ayesha Seller',
      email: 'ayesha.seller@example.com',
      role: 'seller',
      businessName: 'Ayesha Closet',
    });
    const sellerTwo = await createUser({
      name: 'Rafiq Seller',
      email: 'rafiq.seller@example.com',
      role: 'seller',
      businessName: 'Rafiq Gadgets',
    });
    const admin = await createUser({ role: 'admin' });
    const electronics = await createCategory('Electronics');
    const furniture = await createCategory('Furniture');
    const token = await authHeader(admin);

    const first = await createListing(sellerOne._id, electronics._id, {
      title: 'Alpha Camera',
      status: 'approved',
      price: 30000,
      deletedAt: new Date(),
      deletedBy: admin._id,
    });
    const second = await createListing(sellerOne._id, electronics._id, {
      title: 'Beta Phone',
      status: 'pending',
      price: 15000,
    });
    const third = await createListing(sellerTwo._id, furniture._id, {
      title: 'Gamma Chair',
      status: 'rejected',
      price: 7000,
    });
    const fourth = await createListing(sellerTwo._id, furniture._id, {
      title: 'Delta Table',
      status: 'sold',
      price: 12000,
    });
    await setCreatedAt(first._id, new Date('2026-03-01T00:00:00.000Z'));
    await setCreatedAt(second._id, new Date('2026-03-02T00:00:00.000Z'));
    await setCreatedAt(third._id, new Date('2026-03-03T00:00:00.000Z'));
    await setCreatedAt(fourth._id, new Date('2026-03-04T00:00:00.000Z'));

    const all = await request(app).get('/api/v1/admin/listings').set('Authorization', token);
    expect(all.status).toBe(200);
    expect(all.body.data.map((item: { id: string }) => item.id)).toEqual([
      fourth._id.toString(),
      third._id.toString(),
      second._id.toString(),
      first._id.toString(),
    ]);
    expect(all.body.meta).toEqual({ page: 1, limit: 20, total: 4, totalPages: 1 });
    expect(all.body.data[3]).toMatchObject({
      id: first._id.toString(),
      sellerId: sellerOne._id.toString(),
      seller: {
        id: sellerOne._id.toString(),
        name: 'Ayesha Seller',
        email: 'ayesha.seller@example.com',
        businessName: 'Ayesha Closet',
      },
      deletedAt: expect.any(String),
      deletedBy: admin._id.toString(),
    });

    const byStatus = await request(app)
      .get('/api/v1/admin/listings?status=pending')
      .set('Authorization', token);
    expect(byStatus.body.data.map((item: { id: string }) => item.id)).toEqual([
      second._id.toString(),
    ]);

    const byCategory = await request(app)
      .get(`/api/v1/admin/listings?categoryId=${furniture._id.toString()}`)
      .set('Authorization', token);
    expect(byCategory.body.data.map((item: { id: string }) => item.id)).toEqual([
      fourth._id.toString(),
      third._id.toString(),
    ]);

    const bySeller = await request(app)
      .get(`/api/v1/admin/listings?sellerId=${sellerOne._id.toString()}&sort=price_asc`)
      .set('Authorization', token);
    expect(bySeller.body.data.map((item: { id: string }) => item.id)).toEqual([
      second._id.toString(),
      first._id.toString(),
    ]);

    const byTitleSearch = await request(app)
      .get('/api/v1/admin/listings?q=chair')
      .set('Authorization', token);
    expect(byTitleSearch.body.data.map((item: { id: string }) => item.id)).toEqual([
      third._id.toString(),
    ]);

    const bySellerSearch = await request(app)
      .get('/api/v1/admin/listings?q=rafiq.seller%40example.com')
      .set('Authorization', token);
    expect(bySellerSearch.body.data.map((item: { id: string }) => item.id)).toEqual([
      fourth._id.toString(),
      third._id.toString(),
    ]);

    const paginated = await request(app)
      .get('/api/v1/admin/listings?sort=price_desc&page=2&limit=2')
      .set('Authorization', token);
    expect(paginated.body.data.map((item: { id: string }) => item.id)).toEqual([
      fourth._id.toString(),
      third._id.toString(),
    ]);
    expect(paginated.body.meta).toEqual({ page: 2, limit: 2, total: 4, totalPages: 2 });

    const detail = await request(app)
      .get(`/api/v1/admin/listings/${first._id.toString()}`)
      .set('Authorization', token);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      id: first._id.toString(),
      moderation: {
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
      },
      deletedAt: expect.any(String),
      deletedBy: admin._id.toString(),
    });

    for (const query of ['foo=bar', 'categoryId=bad-id', 'limit=101']) {
      const invalid = await request(app)
        .get(`/api/v1/admin/listings?${query}`)
        .set('Authorization', token);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }

    const missing = await request(app)
      .get(`/api/v1/admin/listings/${objectId().toString()}`)
      .set('Authorization', token);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LISTING_NOT_FOUND');

    const invalidId = await request(app)
      .get('/api/v1/admin/listings/not-an-id')
      .set('Authorization', token);
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');
  });

  it('approves only eligible pending listings and records moderation', async () => {
    const seller = await createUser({ role: 'seller' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory('Electronics');
    const inactiveCategory = await createCategory('Retired', { isActive: false });
    const token = await authHeader(admin);

    const pending = await createListing(seller._id, category._id, { status: 'pending' });
    const approved = await request(app)
      .patch(`/api/v1/admin/listings/${pending._id.toString()}/approve`)
      .set('Authorization', token);
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({
      id: pending._id.toString(),
      status: 'approved',
      rejectionReason: null,
      moderation: {
        reviewedBy: admin._id.toString(),
        reviewedAt: expect.any(String),
        rejectionReason: null,
      },
    });

    const stored = await Listing.findById(pending._id).lean().exec();
    expect(stored?.status).toBe('approved');
    expect(stored?.moderation?.reviewedBy?.equals(admin._id)).toBe(true);
    expect(stored?.moderation?.reviewedAt).toBeInstanceOf(Date);

    const publicList = await request(app).get('/api/v1/listings');
    expect(publicList.body.data.map((item: { id: string }) => item.id)).toEqual([
      pending._id.toString(),
    ]);

    const approveAgain = await request(app)
      .patch(`/api/v1/admin/listings/${pending._id.toString()}/approve`)
      .set('Authorization', token);
    expect(approveAgain.status).toBe(409);
    expect(approveAgain.body.error.code).toBe('INVALID_STATE');

    const rejected = await createListing(seller._id, category._id, { status: 'rejected' });
    const rejectApprove = await request(app)
      .patch(`/api/v1/admin/listings/${rejected._id.toString()}/approve`)
      .set('Authorization', token);
    expect(rejectApprove.status).toBe(409);
    expect(rejectApprove.body.error.code).toBe('INVALID_STATE');

    const inactiveCategoryListing = await createListing(seller._id, inactiveCategory._id, {
      status: 'pending',
    });
    const inactiveResult = await request(app)
      .patch(`/api/v1/admin/listings/${inactiveCategoryListing._id.toString()}/approve`)
      .set('Authorization', token);
    expect(inactiveResult.status).toBe(409);
    expect(inactiveResult.body.error.code).toBe('INVALID_STATE');

    const bannedSellerListing = await createListing(bannedSeller._id, category._id, {
      status: 'pending',
    });
    const bannedResult = await request(app)
      .patch(`/api/v1/admin/listings/${bannedSellerListing._id.toString()}/approve`)
      .set('Authorization', token);
    expect(bannedResult.status).toBe(409);
    expect(bannedResult.body.error.code).toBe('INVALID_STATE');

    const deleted = await createListing(seller._id, category._id, {
      status: 'pending',
      deletedAt: new Date(),
    });
    const deletedResult = await request(app)
      .patch(`/api/v1/admin/listings/${deleted._id.toString()}/approve`)
      .set('Authorization', token);
    expect(deletedResult.status).toBe(404);
    expect(deletedResult.body.error.code).toBe('LISTING_NOT_FOUND');
  });

  it('rejects only pending listings with optional reason and validates reject bodies', async () => {
    const seller = await createUser({ role: 'seller' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const token = await authHeader(admin);

    const withReason = await createListing(seller._id, category._id, { status: 'pending' });
    const rejected = await request(app)
      .patch(`/api/v1/admin/listings/${withReason._id.toString()}/reject`)
      .set('Authorization', token)
      .send({ reason: 'Prohibited item' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({
      id: withReason._id.toString(),
      status: 'rejected',
      rejectionReason: 'Prohibited item',
      moderation: {
        reviewedBy: admin._id.toString(),
        reviewedAt: expect.any(String),
        rejectionReason: 'Prohibited item',
      },
    });

    const ownerView = await request(app)
      .get(`/api/v1/seller/listings/${withReason._id.toString()}`)
      .set('Authorization', await authHeader(seller));
    expect(ownerView.status).toBe(200);
    expect(ownerView.body.data.rejectionReason).toBe('Prohibited item');

    const withoutReason = await createListing(seller._id, category._id, { status: 'pending' });
    const rejectedNoReason = await request(app)
      .patch(`/api/v1/admin/listings/${withoutReason._id.toString()}/reject`)
      .set('Authorization', token)
      .send({});
    expect(rejectedNoReason.status).toBe(200);
    expect(rejectedNoReason.body.data.rejectionReason).toBeNull();

    const nonPending = await createListing(seller._id, category._id, { status: 'approved' });
    const nonPendingReject = await request(app)
      .patch(`/api/v1/admin/listings/${nonPending._id.toString()}/reject`)
      .set('Authorization', token)
      .send({ reason: 'Should fail' });
    expect(nonPendingReject.status).toBe(409);
    expect(nonPendingReject.body.error.code).toBe('INVALID_STATE');

    const invalidBodies: Record<string, unknown>[] = [
      { reason: '' },
      { reason: 'x'.repeat(501) },
      { reason: 123 },
      { extra: 'field' },
    ];
    for (const body of invalidBodies) {
      const res = await request(app)
        .patch(`/api/v1/admin/listings/${withoutReason._id.toString()}/reject`)
        .set('Authorization', token)
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const deleted = await createListing(seller._id, category._id, {
      status: 'pending',
      deletedAt: new Date(),
    });
    const deletedReject = await request(app)
      .patch(`/api/v1/admin/listings/${deleted._id.toString()}/reject`)
      .set('Authorization', token)
      .send({});
    expect(deletedReject.status).toBe(404);
    expect(deletedReject.body.error.code).toBe('LISTING_NOT_FOUND');
  });

  it('features only public listings while allowing unfeature', async () => {
    const seller = await createUser({ role: 'seller' });
    const bannedSeller = await createUser({ role: 'seller', isBanned: true });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const token = await authHeader(admin);

    const approved = await createListing(seller._id, category._id, { status: 'approved' });
    const active = await createListing(seller._id, category._id, { status: 'active' });

    for (const listing of [approved, active]) {
      const res = await request(app)
        .patch(`/api/v1/admin/listings/${listing._id.toString()}/feature`)
        .set('Authorization', token)
        .send({ isFeatured: true });
      expect(res.status).toBe(200);
      expect(res.body.data.isFeatured).toBe(true);
    }

    for (const status of ['pending', 'rejected', 'sold'] as const) {
      const listing = await createListing(seller._id, category._id, { status });
      const res = await request(app)
        .patch(`/api/v1/admin/listings/${listing._id.toString()}/feature`)
        .set('Authorization', token)
        .send({ isFeatured: true });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }

    const bannedListing = await createListing(bannedSeller._id, category._id, {
      status: 'approved',
    });
    const bannedFeature = await request(app)
      .patch(`/api/v1/admin/listings/${bannedListing._id.toString()}/feature`)
      .set('Authorization', token)
      .send({ isFeatured: true });
    expect(bannedFeature.status).toBe(409);
    expect(bannedFeature.body.error.code).toBe('INVALID_STATE');

    const pending = await createListing(seller._id, category._id, {
      status: 'pending',
      isFeatured: true,
    });
    const unfeaturePending = await request(app)
      .patch(`/api/v1/admin/listings/${pending._id.toString()}/feature`)
      .set('Authorization', token)
      .send({ isFeatured: false });
    expect(unfeaturePending.status).toBe(200);
    expect(unfeaturePending.body.data.isFeatured).toBe(false);

    const unfeatureApproved = await request(app)
      .patch(`/api/v1/admin/listings/${approved._id.toString()}/feature`)
      .set('Authorization', token)
      .send({ isFeatured: false });
    expect(unfeatureApproved.status).toBe(200);
    expect(unfeatureApproved.body.data.isFeatured).toBe(false);

    const featuredList = await request(app).get('/api/v1/listings/featured');
    expect(featuredList.body.data.map((item: { id: string }) => item.id)).toEqual([
      active._id.toString(),
    ]);

    const deleted = await createListing(seller._id, category._id, {
      status: 'approved',
      deletedAt: new Date(),
    });
    const deletedFeature = await request(app)
      .patch(`/api/v1/admin/listings/${deleted._id.toString()}/feature`)
      .set('Authorization', token)
      .send({ isFeatured: true });
    expect(deletedFeature.status).toBe(404);
    expect(deletedFeature.body.error.code).toBe('LISTING_NOT_FOUND');

    const invalidBodies: Record<string, unknown>[] = [
      {},
      { isFeatured: 'yes' },
      { isFeatured: true, extra: 'field' },
    ];
    for (const body of invalidBodies) {
      const res = await request(app)
        .patch(`/api/v1/admin/listings/${active._id.toString()}/feature`)
        .set('Authorization', token)
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('soft-removes listings as an idempotent admin action while preserving orders', async () => {
    const seller = await createUser({ role: 'seller' });
    const buyer = await createUser({ role: 'user' });
    const admin = await createUser({ role: 'admin' });
    const category = await createCategory();
    const token = await authHeader(admin);

    const listing = await createListing(seller._id, category._id, {
      status: 'approved',
      isFeatured: true,
    });
    const order = await createOrder(buyer._id, seller._id, listing._id, { status: 'pending' });

    const removed = await request(app)
      .delete(`/api/v1/admin/listings/${listing._id.toString()}`)
      .set('Authorization', token)
      .send({ reason: 'Inappropriate content' });
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');

    const stored = await Listing.findById(listing._id).lean().exec();
    expect(stored).not.toBeNull();
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(stored?.deletedBy?.equals(admin._id)).toBe(true);
    expect(stored?.isFeatured).toBe(false);
    expect(stored?.moderation?.reviewedBy?.equals(admin._id)).toBe(true);
    expect(stored?.moderation?.reviewedAt).toBeInstanceOf(Date);
    expect(stored?.moderation?.rejectionReason).toBe('Inappropriate content');

    const orderStillExists = await Order.findById(order._id).lean().exec();
    expect(orderStillExists?.listingId.equals(listing._id)).toBe(true);
    expect(orderStillExists?.status).toBe('pending');

    const publicList = await request(app).get('/api/v1/listings');
    expect(publicList.body.data).toEqual([]);
    const publicDetail = await request(app).get(`/api/v1/listings/${listing._id.toString()}`);
    expect(publicDetail.status).toBe(404);

    const detail = await request(app)
      .get(`/api/v1/admin/listings/${listing._id.toString()}`)
      .set('Authorization', token);
    expect(detail.status).toBe(200);
    expect(detail.body.data.deletedAt).toEqual(expect.any(String));
    expect(detail.body.data.deletedBy).toBe(admin._id.toString());

    const firstDeletedAt = stored?.deletedAt?.toISOString();
    const idempotent = await request(app)
      .delete(`/api/v1/admin/listings/${listing._id.toString()}`)
      .set('Authorization', token);
    expect(idempotent.status).toBe(204);
    const afterRepeat = await Listing.findById(listing._id).lean().exec();
    expect(afterRepeat?.deletedAt?.toISOString()).toBe(firstDeletedAt);

    const noBody = await createListing(seller._id, category._id, { status: 'pending' });
    const removedNoBody = await request(app)
      .delete(`/api/v1/admin/listings/${noBody._id.toString()}`)
      .set('Authorization', token);
    expect(removedNoBody.status).toBe(204);

    const missing = await request(app)
      .delete(`/api/v1/admin/listings/${objectId().toString()}`)
      .set('Authorization', token);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LISTING_NOT_FOUND');

    const invalidId = await request(app)
      .delete('/api/v1/admin/listings/not-an-id')
      .set('Authorization', token);
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const invalidBody = await request(app)
      .delete(`/api/v1/admin/listings/${noBody._id.toString()}`)
      .set('Authorization', token)
      .send({ reason: '' });
    expect(invalidBody.status).toBe(422);
    expect(invalidBody.body.error.code).toBe('VALIDATION_ERROR');
  });
});
