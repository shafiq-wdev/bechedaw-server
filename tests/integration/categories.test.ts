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
import { User } from '../../src/modules/users/user.model.js';
import { createApiRouter } from '../../src/routes/index.js';
import type { SellerStatus, UserRole } from '../../src/shared/domain-enums.js';

const ISSUER = 'http://localhost:3000';
const AUDIENCE = 'bechedaw-api';
const KID = 'test-ed25519-category-key';

let mongod: MongoMemoryServer;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let publicJwks: { keys: Record<string, unknown>[] } = { keys: [] };
let app: Express;

let emailSequence = 0;
function nextEmail(): string {
  emailSequence += 1;
  return `categories_test_${emailSequence}@example.com`;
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
}

async function createUser(input: CreateUserInput = {}) {
  return User.create({
    name: input.name ?? 'Test User',
    email: input.email ?? nextEmail(),
    role: input.role ?? 'user',
    ...(input.sellerStatus !== undefined ? { sellerStatus: input.sellerStatus } : {}),
    isBanned: input.isBanned ?? false,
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

function bearer(token: string): string {
  return `Bearer ${token}`;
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

async function createCategory(overrides: Record<string, unknown> = {}) {
  return Category.create({
    name: 'Electronics',
    ...overrides,
  });
}

function validListingInput(categoryId: Types.ObjectId, sellerId: Types.ObjectId) {
  return {
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: ['https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg'],
    price: 28500,
    categoryId,
    condition: 'used' as const,
    location: 'Dhanmondi, Dhaka',
    sellerId,
    status: 'pending' as const,
  };
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_categories_test' });
  await Promise.all([Category.init(), Listing.init(), User.init()]);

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
  await Promise.all([Category.deleteMany({}), Listing.deleteMany({}), User.deleteMany({})]);
});

describe('public category reads', () => {
  it('lists only active categories with listing counts in stable order', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const electronics = await createCategory({
      name: 'Electronics',
      description: 'Phones, laptops and accessories',
      image: 'https://cdn.example.com/categories/electronics.jpg',
    });
    const books = await createCategory({ name: 'Books' });
    await createCategory({ name: 'Hidden Category', isActive: false });
    await Listing.create(validListingInput(electronics._id, seller._id));

    const res = await request(app).get('/api/v1/categories');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Books',
      'Electronics',
    ]);
    expect(res.body.data[1]).toMatchObject({
      id: electronics._id.toString(),
      name: 'Electronics',
      description: 'Phones, laptops and accessories',
      image: 'https://cdn.example.com/categories/electronics.jpg',
      isActive: true,
      listingCount: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(res.body.data[0]).toMatchObject({
      id: books._id.toString(),
      name: 'Books',
      description: null,
      image: null,
      isActive: true,
      listingCount: 0,
    });
    expect(JSON.stringify(res.body)).not.toContain('Hidden Category');
  });

  it('ignores includeInactive for anonymous and non-admin callers', async () => {
    await createCategory({ name: 'Active Category' });
    await createCategory({ name: 'Inactive Category', isActive: false });
    const user = await createUser({ role: 'user' });
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const userToken = await signToken(user._id.toString());
    const sellerToken = await signToken(seller._id.toString());

    const anonymous = await request(app).get('/api/v1/categories?includeInactive=true');
    expect(anonymous.status).toBe(200);
    expect(anonymous.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Active Category',
    ]);

    for (const token of [userToken, sellerToken]) {
      const res = await request(app)
        .get('/api/v1/categories?includeInactive=true')
        .set('Authorization', bearer(token));
      expect(res.status).toBe(200);
      expect(res.body.data.map((item: { name: string }) => item.name)).toEqual(['Active Category']);
    }

    const invalidToken = await request(app)
      .get('/api/v1/categories?includeInactive=true')
      .set('Authorization', 'Bearer not-a-jwt');
    expect(invalidToken.status).toBe(200);
    expect(invalidToken.body.data).toHaveLength(1);
  });

  it('returns inactive categories only to a verified admin with includeInactive=true', async () => {
    await createCategory({ name: 'Active Category' });
    await createCategory({ name: 'Inactive Category', isActive: false });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    const all = await request(app)
      .get('/api/v1/categories?includeInactive=true')
      .set('Authorization', bearer(adminToken));
    expect(all.status).toBe(200);
    expect(all.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Active Category',
      'Inactive Category',
    ]);

    const activeOnly = await request(app)
      .get('/api/v1/categories?includeInactive=false')
      .set('Authorization', bearer(adminToken));
    expect(activeOnly.status).toBe(200);
    expect(activeOnly.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Active Category',
    ]);
  });

  it('rejects unknown or malformed query parameters', async () => {
    const unknown = await request(app).get('/api/v1/categories?foo=bar');
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');

    const malformed = await request(app).get('/api/v1/categories?includeInactive=yes');
    expect(malformed.status).toBe(422);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns an active category by id and hides inactive or missing categories', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const active = await createCategory({ name: 'Fashion' });
    const inactive = await createCategory({ name: 'Retired', isActive: false });
    await Listing.create(validListingInput(active._id, seller._id));

    const found = await request(app).get(`/api/v1/categories/${active._id.toString()}`);
    expect(found.status).toBe(200);
    expect(found.body.data).toMatchObject({
      id: active._id.toString(),
      name: 'Fashion',
      isActive: true,
      listingCount: 1,
    });

    const hidden = await request(app).get(`/api/v1/categories/${inactive._id.toString()}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe('NOT_FOUND');

    const missing = await request(app).get(`/api/v1/categories/${objectId().toString()}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const invalidId = await request(app).get('/api/v1/categories/not-an-object-id');
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');
  });
});

describe('admin category management', () => {
  it('creates a category with defaults and trimmed fields', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    const res = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', bearer(adminToken))
      .send({
        name: '  Home & Garden  ',
        description: '  Furniture and decor  ',
        image: 'https://cdn.example.com/categories/home.jpg',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      name: 'Home & Garden',
      description: 'Furniture and decor',
      image: 'https://cdn.example.com/categories/home.jpg',
      isActive: true,
      listingCount: 0,
    });
    expect(res.body.data.id).toMatch(/^[0-9a-f]{24}$/);
    expect(res.body.data.createdAt).toEqual(expect.any(String));
    expect(res.body.data.updatedAt).toEqual(expect.any(String));

    const stored = await Category.findById(res.body.data.id).lean().exec();
    expect(stored?.name).toBe('Home & Garden');
    expect(stored?.isActive).toBe(true);
  });

  it('allows creating an inactive category and rejects duplicate names', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    const inactive = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Seasonal', isActive: false });
    expect(inactive.status).toBe(201);
    expect(inactive.body.data.isActive).toBe(false);

    const duplicate = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', bearer(adminToken))
      .send({ name: '  Seasonal  ' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CATEGORY_EXISTS');
    expect(await Category.countDocuments()).toBe(1);
  });

  it('enforces admin-only permissions on category writes', async () => {
    const category = await createCategory();
    const user = await createUser({ role: 'user' });
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const bannedAdmin = await createUser({ role: 'admin', isBanned: true });
    const userToken = await signToken(user._id.toString());
    const sellerToken = await signToken(seller._id.toString());
    const bannedAdminToken = await signToken(bannedAdmin._id.toString());

    const unauthenticatedCreate = await request(app)
      .post('/api/v1/admin/categories')
      .send({ name: 'New Category' });
    expect(unauthenticatedCreate.status).toBe(401);
    expect(unauthenticatedCreate.body.error.code).toBe('UNAUTHENTICATED');

    for (const token of [userToken, sellerToken]) {
      const create = await request(app)
        .post('/api/v1/admin/categories')
        .set('Authorization', bearer(token))
        .send({ name: 'New Category' });
      expect(create.status).toBe(403);
      expect(create.body.error.code).toBe('FORBIDDEN');

      const update = await request(app)
        .patch(`/api/v1/admin/categories/${category._id.toString()}`)
        .set('Authorization', bearer(token))
        .send({ name: 'Renamed' });
      expect(update.status).toBe(403);
      expect(update.body.error.code).toBe('FORBIDDEN');

      const remove = await request(app)
        .delete(`/api/v1/admin/categories/${category._id.toString()}`)
        .set('Authorization', bearer(token));
      expect(remove.status).toBe(403);
      expect(remove.body.error.code).toBe('FORBIDDEN');
    }

    const banned = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', bearer(bannedAdminToken))
      .send({ name: 'New Category' });
    expect(banned.status).toBe(403);
    expect(banned.body.error.code).toBe('ACCOUNT_BANNED');

    const unauthenticatedUpdate = await request(app)
      .patch(`/api/v1/admin/categories/${category._id.toString()}`)
      .send({ name: 'Renamed' });
    expect(unauthenticatedUpdate.status).toBe(401);

    const unauthenticatedDelete = await request(app).delete(
      `/api/v1/admin/categories/${category._id.toString()}`,
    );
    expect(unauthenticatedDelete.status).toBe(401);
  });

  it('rejects malformed or privileged category creation payloads', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    const cases: Record<string, unknown>[] = [
      {},
      { name: 'x' },
      { name: '   ' },
      { name: 'a'.repeat(81) },
      { name: 123 },
      { name: 'Valid Category', description: '' },
      { name: 'Valid Category', description: 123 },
      { name: 'Valid Category', description: 'a'.repeat(2001) },
      { name: 'Valid Category', image: 'javascript:alert(1)' },
      { name: 'Valid Category', image: 'not-a-url' },
      { name: 'Valid Category', isActive: 'yes' },
      { name: 'Valid Category', id: objectId().toString() },
      { name: 'Valid Category', createdAt: new Date().toISOString() },
    ];

    for (const body of cases) {
      const res = await request(app)
        .post('/api/v1/admin/categories')
        .set('Authorization', bearer(adminToken))
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
    }
    expect(await Category.countDocuments()).toBe(0);
  });

  it('updates partial fields and clears optional description/image with null', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const category = await createCategory({
      name: 'Electronics',
      description: 'Old description',
      image: 'https://cdn.example.com/categories/old.jpg',
    });

    const updated = await request(app)
      .patch(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({
        name: 'Electronics & Gadgets',
        description: 'Updated description',
        image: 'https://cdn.example.com/categories/new.jpg',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: category._id.toString(),
      name: 'Electronics & Gadgets',
      description: 'Updated description',
      image: 'https://cdn.example.com/categories/new.jpg',
      isActive: true,
      listingCount: 0,
    });

    const cleared = await request(app)
      .patch(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ description: null, image: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.description).toBeNull();
    expect(cleared.body.data.image).toBeNull();

    const stored = await Category.findById(category._id).lean().exec();
    expect(stored?.description).toBeUndefined();
    expect(stored?.image).toBeUndefined();
  });

  it('allows deactivating a category and hides it from public endpoints', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const category = await createCategory({ name: 'Seasonal' });

    const deactivated = await request(app)
      .patch(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: false });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.data.isActive).toBe(false);

    const publicList = await request(app).get('/api/v1/categories');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data).toEqual([]);

    const publicDetail = await request(app).get(`/api/v1/categories/${category._id.toString()}`);
    expect(publicDetail.status).toBe(404);

    const adminList = await request(app)
      .get('/api/v1/categories?includeInactive=true')
      .set('Authorization', bearer(adminToken));
    expect(adminList.status).toBe(200);
    expect(adminList.body.data).toHaveLength(1);
    expect(adminList.body.data[0].isActive).toBe(false);

    const reactivated = await request(app)
      .patch(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: true });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.data.isActive).toBe(true);
  });

  it('rejects duplicate names and validates update payloads and ids', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const electronics = await createCategory({ name: 'Electronics' });
    await createCategory({ name: 'Books' });

    const duplicate = await request(app)
      .patch(`/api/v1/admin/categories/${electronics._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Books' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CATEGORY_EXISTS');

    const sameName = await request(app)
      .patch(`/api/v1/admin/categories/${electronics._id.toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Electronics', description: 'Still electronics' });
    expect(sameName.status).toBe(200);
    expect(sameName.body.data.description).toBe('Still electronics');

    const invalidBodies: Record<string, unknown>[] = [
      {},
      { name: 'x' },
      { description: '' },
      { image: 'ftp://example.com/image.jpg' },
      { isActive: 'false' },
      { listingCount: 0 },
    ];
    for (const body of invalidBodies) {
      const res = await request(app)
        .patch(`/api/v1/admin/categories/${electronics._id.toString()}`)
        .set('Authorization', bearer(adminToken))
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const missing = await request(app)
      .patch(`/api/v1/admin/categories/${objectId().toString()}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Missing' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const invalidId = await request(app)
      .patch('/api/v1/admin/categories/not-an-id')
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Renamed' });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');
  });

  it('deletes a category with no listings and returns 204 with no body', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const category = await createCategory({ name: 'Temporary' });

    const res = await request(app)
      .delete(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(204);
    expect(res.text).toBe('');

    expect(await Category.findById(category._id).lean().exec()).toBeNull();

    const again = await request(app)
      .delete(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('NOT_FOUND');
  });

  it('blocks deletion when any listing references the category', async () => {
    const admin = await createUser({ role: 'admin' });
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const adminToken = await signToken(admin._id.toString());
    const category = await createCategory({ name: 'Referenced' });
    const listing = await Listing.create({
      ...validListingInput(category._id, seller._id),
      status: 'rejected',
      deletedAt: new Date(),
    });

    const res = await request(app)
      .delete(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CATEGORY_HAS_LISTINGS');

    expect(await Category.findById(category._id).lean().exec()).not.toBeNull();

    await Listing.findByIdAndDelete(listing._id).exec();
    const afterListingRemoved = await request(app)
      .delete(`/api/v1/admin/categories/${category._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(afterListingRemoved.status).toBe(204);
    expect(await Category.findById(category._id).lean().exec()).toBeNull();
  });

  it('validates delete ids and hides missing categories', async () => {
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    const invalidId = await request(app)
      .delete('/api/v1/admin/categories/not-an-id')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const missing = await request(app)
      .delete(`/api/v1/admin/categories/${objectId().toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });
});
