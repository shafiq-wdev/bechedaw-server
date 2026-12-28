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
import { Listing } from '../../src/modules/listings/listing.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Review } from '../../src/modules/reviews/review.model.js';
import { SellerApplication } from '../../src/modules/sellers/seller-application.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { createApiRouter } from '../../src/routes/index.js';
import type { SellerStatus, UserRole } from '../../src/shared/domain-enums.js';

const ISSUER = 'http://localhost:3000';
const AUDIENCE = 'bechedaw-api';
const KID = 'test-ed25519-key';

let mongod: MongoMemoryReplSet;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let publicJwks: { keys: Record<string, unknown>[] } = { keys: [] };
let app: Express;

let emailSequence = 0;
function nextEmail(): string {
  emailSequence += 1;
  return `users_sellers_test_${emailSequence}@example.com`;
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
  phone?: string;
  address?: string;
  profileImage?: string;
  businessName?: string;
  businessDescription?: string;
  wishlist?: Types.ObjectId[];
}

async function createUser(input: CreateUserInput = {}) {
  return User.create({
    name: input.name ?? 'Test User',
    email: input.email ?? nextEmail(),
    role: input.role ?? 'user',
    ...(input.sellerStatus !== undefined ? { sellerStatus: input.sellerStatus } : {}),
    isBanned: input.isBanned ?? false,
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.profileImage !== undefined ? { profileImage: input.profileImage } : {}),
    ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
    ...(input.businessDescription !== undefined
      ? { businessDescription: input.businessDescription }
      : {}),
    ...(input.wishlist !== undefined ? { wishlist: input.wishlist } : {}),
  });
}

async function signToken(subject: string, claims: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ ...claims })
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

const APPLICATION_DOCUMENT = 'bechedaw/private/seller-documents/doc_123';

function validApplicationInput(overrides: Record<string, unknown> = {}) {
  return {
    businessName: 'Ayesha Closet',
    businessDescription: 'Pre-loved fashion and accessories in excellent condition.',
    nidOrDocument: APPLICATION_DOCUMENT,
    ...overrides,
  };
}

async function createApplication(userId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return SellerApplication.create({
    userId,
    ...validApplicationInput(overrides),
  });
}

const validShippingAddress = {
  fullName: 'Ayesha Rahman',
  phone: '+8801712345678',
  line1: 'House 12, Road 5',
  city: 'Dhaka',
  area: 'Dhanmondi',
  postalCode: '1205',
};

function validListingInput(sellerId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return {
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: ['https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg'],
    price: 28500,
    categoryId: objectId(),
    condition: 'used' as const,
    location: 'Dhanmondi, Dhaka',
    sellerId,
    status: 'approved' as const,
    ...overrides,
  };
}

function validOrderInput(
  buyerId: Types.ObjectId,
  sellerId: Types.ObjectId,
  listingId: Types.ObjectId,
  overrides: Record<string, unknown> = {},
) {
  return {
    buyerId,
    sellerId,
    listingId,
    amount: 28500,
    status: 'confirmed' as const,
    paymentStatus: 'paid' as const,
    shippingAddress: validShippingAddress,
    listingSnapshot: {
      title: 'Mirrorless camera kit',
      image: 'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg',
      price: 28500,
      condition: 'used' as const,
      categoryId: objectId(),
    },
    ...overrides,
  };
}

beforeAll(async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_users_sellers_test' });
  await Promise.all([
    User.init(),
    SellerApplication.init(),
    Listing.init(),
    Order.init(),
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
    User.deleteMany({}),
    SellerApplication.deleteMany({}),
    Listing.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
  ]);
});

describe('current user profile (/me and /seller-profile)', () => {
  it('requires authentication for profile endpoints', async () => {
    const getRes = await request(app).get('/api/v1/me');
    expect(getRes.status).toBe(401);
    expect(getRes.body.error.code).toBe('UNAUTHENTICATED');

    const patchRes = await request(app).patch('/api/v1/me').send({ name: 'No Auth' });
    expect(patchRes.status).toBe(401);
    expect(patchRes.body.error.code).toBe('UNAUTHENTICATED');

    const sellerPatch = await request(app)
      .patch('/api/v1/seller-profile')
      .send({ businessName: 'No Auth' });
    expect(sellerPatch.status).toBe(401);
    expect(sellerPatch.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns only the live profile of the authenticated user with derived seller rating', async () => {
    const user = await createUser({
      name: 'Ayesha Rahman',
      phone: '+8801712345678',
      address: 'Dhanmondi, Dhaka',
      profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
      wishlist: [objectId(), objectId()],
    });
    const other = await createUser({ name: 'Other User' });
    await Review.create([
      {
        orderId: objectId(),
        reviewerId: other._id,
        sellerId: user._id,
        listingId: objectId(),
        rating: 5,
      },
      {
        orderId: objectId(),
        reviewerId: other._id,
        sellerId: user._id,
        listingId: objectId(),
        rating: 4,
      },
      {
        orderId: objectId(),
        reviewerId: other._id,
        sellerId: user._id,
        listingId: objectId(),
        rating: 1,
        isRemoved: true,
      },
    ]);
    const token = await signToken(user._id.toString());

    const res = await request(app)
      .get(`/api/v1/me?userId=${other._id.toString()}`)
      .set('Authorization', bearer(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      id: user._id.toString(),
      name: 'Ayesha Rahman',
      email: user.email,
      phone: '+8801712345678',
      address: 'Dhanmondi, Dhaka',
      profileImage: 'https://cdn.example.com/avatars/ayesha.jpg',
      role: 'user',
      sellerStatus: null,
      isBanned: false,
      wishlistCount: 2,
      sellerRating: { average: 4.5, count: 2 },
    });
    expect(res.body.data).not.toHaveProperty('password');
    expect(JSON.stringify(res.body)).not.toContain(other.email);
  });

  it('updates whitelisted profile fields and can clear nullable fields', async () => {
    const user = await createUser({ phone: '+8801712345678', address: 'Old address' });
    const token = await signToken(user._id.toString());

    const updated = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', bearer(token))
      .send({
        name: 'Updated Name',
        phone: '+8801987654321',
        address: 'New address',
        profileImage: null,
      });

    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: user._id.toString(),
      name: 'Updated Name',
      phone: '+8801987654321',
      address: 'New address',
      profileImage: null,
    });

    const cleared = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', bearer(token))
      .send({ phone: null, address: null });

    expect(cleared.status).toBe(200);
    expect(cleared.body.data.phone).toBeNull();
    expect(cleared.body.data.address).toBeNull();

    const stored = await User.findById(user._id).exec();
    expect(stored?.name).toBe('Updated Name');
    expect(stored?.phone).toBeUndefined();
    expect(stored?.address).toBeUndefined();
  });

  it('rejects empty, invalid and privileged profile updates', async () => {
    const user = await createUser();
    const token = await signToken(user._id.toString());

    const cases: Record<string, unknown>[] = [
      {},
      { phone: 'not-a-phone' },
      { name: 'x' },
      { profileImage: 'javascript:alert(1)' },
      { role: 'admin' },
      { email: 'attacker@example.com' },
      { sellerStatus: 'approved' },
      { isBanned: true },
    ];

    for (const body of cases) {
      const res = await request(app)
        .patch('/api/v1/me')
        .set('Authorization', bearer(token))
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const stored = await User.findById(user._id).exec();
    expect(stored?.role).toBe('user');
    expect(stored?.isBanned).toBe(false);
    expect(stored?.email).toBe(user.email);
  });

  it('restricts seller business profile updates to approved sellers and validates them', async () => {
    const user = await createUser();
    const pendingSeller = await createUser({
      role: 'seller',
      sellerStatus: 'pending',
      businessName: 'Pending Shop',
    });
    const approvedSeller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      businessName: 'Old Shop',
      businessDescription: 'Old description',
    });
    const userToken = await signToken(user._id.toString());
    const pendingToken = await signToken(pendingSeller._id.toString());
    const sellerToken = await signToken(approvedSeller._id.toString());

    const forbiddenUser = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(userToken))
      .send({ businessName: 'Not Allowed' });
    expect(forbiddenUser.status).toBe(403);
    expect(forbiddenUser.body.error.code).toBe('SELLER_NOT_APPROVED');

    const forbiddenPending = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(pendingToken))
      .send({ businessName: 'Not Allowed' });
    expect(forbiddenPending.status).toBe(403);
    expect(forbiddenPending.body.error.code).toBe('SELLER_NOT_APPROVED');

    const invalid = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(sellerToken))
      .send({ businessName: 'x' });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const invalidRoleField = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(sellerToken))
      .send({ role: 'admin' });
    expect(invalidRoleField.status).toBe(422);

    const updated = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(sellerToken))
      .send({
        businessName: 'Ayesha Closet',
        businessDescription: 'Curated pre-loved fashion in great condition.',
        phone: '+8801712345678',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: approvedSeller._id.toString(),
      role: 'seller',
      sellerStatus: 'approved',
      businessName: 'Ayesha Closet',
      businessDescription: 'Curated pre-loved fashion in great condition.',
      phone: '+8801712345678',
    });
  });
});

describe('seller applications (/seller-applications and admin review)', () => {
  it('submits an application for the authenticated user without exposing the private document', async () => {
    const user = await createUser({ name: 'Ayesha Rahman' });
    const token = await signToken(user._id.toString());

    const res = await request(app)
      .post('/api/v1/seller-applications')
      .set('Authorization', bearer(token))
      .send(validApplicationInput());

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      userId: user._id.toString(),
      applicant: {
        id: user._id.toString(),
        name: 'Ayesha Rahman',
        email: user.email,
        profileImage: null,
      },
      businessName: 'Ayesha Closet',
      businessDescription: 'Pre-loved fashion and accessories in excellent condition.',
      hasDocument: true,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: null,
    });
    expect(res.body.data).not.toHaveProperty('nidOrDocument');
    expect(JSON.stringify(res.body)).not.toContain(APPLICATION_DOCUMENT);

    const stored = await SellerApplication.findOne({ userId: user._id }).exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.nidOrDocument).toBe(APPLICATION_DOCUMENT);
    expect(stored?.reviewedBy).toBeUndefined();
    expect(stored?.reviewedAt).toBeUndefined();
  });

  it('validates submission input and rejects unauthenticated or non-user callers', async () => {
    const user = await createUser();
    const seller = await createUser({ role: 'seller', sellerStatus: 'pending' });
    const admin = await createUser({ role: 'admin' });
    const userToken = await signToken(user._id.toString());
    const sellerToken = await signToken(seller._id.toString());
    const adminToken = await signToken(admin._id.toString());

    const unauthenticated = await request(app)
      .post('/api/v1/seller-applications')
      .send(validApplicationInput());
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    for (const token of [sellerToken, adminToken]) {
      const forbidden = await request(app)
        .post('/api/v1/seller-applications')
        .set('Authorization', bearer(token))
        .send(validApplicationInput());
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.error.code).toBe('FORBIDDEN');
    }

    const invalidBodies: Record<string, unknown>[] = [
      {
        businessName: 'x',
        businessDescription: validApplicationInput().businessDescription,
        nidOrDocument: APPLICATION_DOCUMENT,
      },
      {
        businessName: 'Valid Shop',
        businessDescription: 'Too short',
        nidOrDocument: APPLICATION_DOCUMENT,
      },
      {
        businessName: 'Valid Shop',
        businessDescription: validApplicationInput().businessDescription,
        nidOrDocument: 'https://res.cloudinary.com/demo/image/upload/doc.jpg',
      },
      { ...validApplicationInput(), userId: objectId().toString() },
      { ...validApplicationInput(), status: 'approved' },
    ];

    for (const body of invalidBodies) {
      const res = await request(app)
        .post('/api/v1/seller-applications')
        .set('Authorization', bearer(userToken))
        .send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    expect(await SellerApplication.countDocuments()).toBe(0);
  });

  it('prevents duplicate pending applications but allows a new one after rejection', async () => {
    const user = await createUser();
    const admin = await createUser({ role: 'admin' });
    const token = await signToken(user._id.toString());

    const first = await request(app)
      .post('/api/v1/seller-applications')
      .set('Authorization', bearer(token))
      .send(validApplicationInput());
    expect(first.status).toBe(201);

    const duplicate = await request(app)
      .post('/api/v1/seller-applications')
      .set('Authorization', bearer(token))
      .send(validApplicationInput({ businessName: 'Second Attempt' }));
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('APPLICATION_PENDING');

    const stored = await SellerApplication.findOne({ userId: user._id }).exec();
    expect(stored).not.toBeNull();
    if (stored !== null) {
      stored.status = 'rejected';
      stored.reviewedBy = admin._id;
      stored.reviewedAt = new Date();
      stored.rejectionReason = 'Incomplete document';
      await stored.save();
    }

    const second = await request(app)
      .post('/api/v1/seller-applications')
      .set('Authorization', bearer(token))
      .send(validApplicationInput({ businessName: 'Second Attempt' }));
    expect(second.status).toBe(201);
    expect(second.body.data.businessName).toBe('Second Attempt');
    expect(await SellerApplication.countDocuments({ userId: user._id })).toBe(2);
  });

  it('returns only the caller latest application status and never leaks the document', async () => {
    const user = await createUser({ name: 'Applicant One' });
    const other = await createUser({ name: 'Applicant Two' });
    const admin = await createUser({ role: 'admin' });
    const token = await signToken(user._id.toString());

    const empty = await request(app)
      .get('/api/v1/seller-applications/me')
      .set('Authorization', bearer(token));
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ success: true, data: null });

    const own = await createApplication(user._id, { businessName: 'Own Shop' });
    await createApplication(other._id, { businessName: 'Other Shop' });

    const res = await request(app)
      .get(`/api/v1/seller-applications/me?userId=${other._id.toString()}`)
      .set('Authorization', bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: own._id.toString(),
      userId: user._id.toString(),
      businessName: 'Own Shop',
      applicant: { id: user._id.toString(), name: 'Applicant One' },
    });
    expect(JSON.stringify(res.body)).not.toContain(APPLICATION_DOCUMENT);
    expect(JSON.stringify(res.body)).not.toContain('Other Shop');

    const adminToken = await signToken(admin._id.toString());
    const adminAccess = await request(app)
      .get('/api/v1/seller-applications/me')
      .set('Authorization', bearer(adminToken));
    expect(adminAccess.status).toBe(403);
    expect(adminAccess.body.error.code).toBe('FORBIDDEN');

    const unauthenticated = await request(app).get('/api/v1/seller-applications/me');
    expect(unauthenticated.status).toBe(401);
  });

  it('lists and filters applications for admins with pagination and no document leak', async () => {
    const userA = await createUser({ name: 'Ayesha Rahman' });
    const userB = await createUser({ name: 'Karim Uddin' });
    const userC = await createUser({ name: 'Nadia Akter' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const userToken = await signToken(userA._id.toString());

    await createApplication(userA._id, { businessName: 'Ayesha Closet' });
    const approved = await createApplication(userB._id, { businessName: 'Karim Electronics' });
    approved.status = 'approved';
    approved.reviewedBy = admin._id;
    approved.reviewedAt = new Date();
    await approved.save();
    await createApplication(userC._id, { businessName: 'Nadia Books' });

    const forbidden = await request(app)
      .get('/api/v1/admin/seller-applications')
      .set('Authorization', bearer(userToken));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const unauthenticated = await request(app).get('/api/v1/admin/seller-applications');
    expect(unauthenticated.status).toBe(401);

    const all = await request(app)
      .get('/api/v1/admin/seller-applications?page=1&limit=2')
      .set('Authorization', bearer(adminToken));
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(JSON.stringify(all.body)).not.toContain(APPLICATION_DOCUMENT);

    const pending = await request(app)
      .get('/api/v1/admin/seller-applications?status=pending')
      .set('Authorization', bearer(adminToken));
    expect(pending.status).toBe(200);
    expect(pending.body.meta.total).toBe(2);
    expect(pending.body.data.every((item: { status: string }) => item.status === 'pending')).toBe(
      true,
    );

    const searchByApplicant = await request(app)
      .get('/api/v1/admin/seller-applications?q=Karim')
      .set('Authorization', bearer(adminToken));
    expect(searchByApplicant.status).toBe(200);
    expect(searchByApplicant.body.data).toHaveLength(1);
    expect(searchByApplicant.body.data[0].businessName).toBe('Karim Electronics');

    const searchByBusiness = await request(app)
      .get('/api/v1/admin/seller-applications?q=Nadia')
      .set('Authorization', bearer(adminToken));
    expect(searchByBusiness.status).toBe(200);
    expect(searchByBusiness.body.data).toHaveLength(1);
    expect(searchByBusiness.body.data[0].applicant.name).toBe('Nadia Akter');

    const invalidQuery = await request(app)
      .get('/api/v1/admin/seller-applications?status=unknown')
      .set('Authorization', bearer(adminToken));
    expect(invalidQuery.status).toBe(422);
  });

  it('returns an application detail for admins with invalid/missing id handling', async () => {
    const user = await createUser({ name: 'Ayesha Rahman' });
    const admin = await createUser({ role: 'admin' });
    const application = await createApplication(user._id);
    const adminToken = await signToken(admin._id.toString());
    const userToken = await signToken(user._id.toString());

    const res = await request(app)
      .get(`/api/v1/admin/seller-applications/${application._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: application._id.toString(),
      userId: user._id.toString(),
      applicant: { id: user._id.toString(), name: 'Ayesha Rahman' },
      hasDocument: true,
      status: 'pending',
    });
    expect(JSON.stringify(res.body)).not.toContain(APPLICATION_DOCUMENT);

    const forbidden = await request(app)
      .get(`/api/v1/admin/seller-applications/${application._id.toString()}`)
      .set('Authorization', bearer(userToken));
    expect(forbidden.status).toBe(403);

    const invalidId = await request(app)
      .get('/api/v1/admin/seller-applications/not-an-object-id')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const missing = await request(app)
      .get(`/api/v1/admin/seller-applications/${objectId().toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('approves an application atomically, promoting the applicant once', async () => {
    const user = await createUser({ name: 'Ayesha Rahman' });
    const admin = await createUser({ role: 'admin' });
    const application = await createApplication(user._id);
    const adminToken = await signToken(admin._id.toString());
    const userToken = await signToken(user._id.toString());

    const forbidden = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/approve`)
      .set('Authorization', bearer(userToken));
    expect(forbidden.status).toBe(403);

    const approved = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({
      id: application._id.toString(),
      status: 'approved',
      reviewedBy: admin._id.toString(),
      reviewedAt: expect.any(String),
      rejectionReason: null,
    });
    expect(JSON.stringify(approved.body)).not.toContain(APPLICATION_DOCUMENT);

    const storedApplication = await SellerApplication.findById(application._id).exec();
    expect(storedApplication?.status).toBe('approved');
    expect(storedApplication?.reviewedBy?.toString()).toBe(admin._id.toString());
    expect(storedApplication?.reviewedAt).toBeInstanceOf(Date);

    const storedUser = await User.findById(user._id).exec();
    expect(storedUser?.role).toBe('seller');
    expect(storedUser?.sellerStatus).toBe('approved');

    const ownStatus = await request(app)
      .get('/api/v1/seller-applications/me')
      .set('Authorization', bearer(userToken));
    expect(ownStatus.status).toBe(200);
    expect(ownStatus.body.data.status).toBe('approved');

    const sellerProfile = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(userToken))
      .send({ businessName: 'Ayesha Closet' });
    expect(sellerProfile.status).toBe(200);

    const secondApproval = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(secondApproval.status).toBe(409);
    expect(secondApproval.body.error.code).toBe('APPLICATION_ALREADY_REVIEWED');

    const invalidId = await request(app)
      .patch('/api/v1/admin/seller-applications/bad-id/approve')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const missing = await request(app)
      .patch(`/api/v1/admin/seller-applications/${objectId().toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(missing.status).toBe(404);
  });

  it('rolls back approval when the applicant account is missing', async () => {
    const admin = await createUser({ role: 'admin' });
    const application = await createApplication(objectId());
    const adminToken = await signToken(admin._id.toString());

    const res = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');

    const stored = await SellerApplication.findById(application._id).exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.reviewedBy).toBeUndefined();
  });

  it('rejects an application, keeps the applicant unchanged and prevents a second decision', async () => {
    const user = await createUser();
    const admin = await createUser({ role: 'admin' });
    const application = await createApplication(user._id);
    const adminToken = await signToken(admin._id.toString());

    const rejected = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/reject`)
      .set('Authorization', bearer(adminToken))
      .send({ reason: 'Incomplete document' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({
      status: 'rejected',
      reviewedBy: admin._id.toString(),
      reviewedAt: expect.any(String),
      rejectionReason: 'Incomplete document',
    });

    const storedUser = await User.findById(user._id).exec();
    expect(storedUser?.role).toBe('user');
    expect(storedUser?.sellerStatus ?? null).toBeNull();

    const secondReject = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/reject`)
      .set('Authorization', bearer(adminToken))
      .send({ reason: 'Again' });
    expect(secondReject.status).toBe(409);
    expect(secondReject.body.error.code).toBe('APPLICATION_ALREADY_REVIEWED');

    const approveAfterReject = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(approveAfterReject.status).toBe(409);

    const invalidBody = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/reject`)
      .set('Authorization', bearer(adminToken))
      .send({ reason: '' });
    expect(invalidBody.status).toBe(422);

    const forbidden = await request(app)
      .patch(`/api/v1/admin/seller-applications/${application._id.toString()}/reject`)
      .set('Authorization', bearer(await signToken(user._id.toString())));
    expect(forbidden.status).toBe(403);

    const missing = await request(app)
      .patch(`/api/v1/admin/seller-applications/${objectId().toString()}/reject`)
      .set('Authorization', bearer(adminToken))
      .send({});
    expect(missing.status).toBe(404);
  });
});

describe('admin users (/admin/users)', () => {
  it('lists only user accounts with search, sorting, pagination and order counts', async () => {
    const userA = await createUser({ name: 'Ayesha Rahman' });
    const userB = await createUser({ name: 'Karim Uddin' });
    await createUser({ role: 'seller', sellerStatus: 'approved', name: 'Seller Account' });
    await createUser({ role: 'admin', name: 'Admin Account' });
    const seller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Seller For Orders',
      businessName: 'Ayesha Closet',
    });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    await Order.create([
      validOrderInput(userA._id, seller._id, objectId()),
      validOrderInput(userA._id, seller._id, objectId()),
      validOrderInput(userB._id, seller._id, objectId()),
    ]);

    const res = await request(app)
      .get('/api/v1/admin/users?sort=name')
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(res.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Ayesha Rahman',
      'Karim Uddin',
    ]);
    expect(res.body.data[0]).toMatchObject({
      id: userA._id.toString(),
      name: 'Ayesha Rahman',
      email: userA.email,
      isBanned: false,
      ordersCount: 2,
    });
    expect(res.body.data[1].ordersCount).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(
      res.body.data.some((item: { name: string }) =>
        ['Seller Account', 'Admin Account', 'Seller For Orders'].includes(item.name),
      ),
    ).toBe(false);

    const filtered = await request(app)
      .get('/api/v1/admin/users?q=karim&page=1&limit=1')
      .set('Authorization', bearer(adminToken));
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].name).toBe('Karim Uddin');
    expect(filtered.body.meta.total).toBe(1);

    const paginated = await request(app)
      .get('/api/v1/admin/users?page=2&limit=1')
      .set('Authorization', bearer(adminToken));
    expect(paginated.status).toBe(200);
    expect(paginated.body.data).toHaveLength(1);
    expect(paginated.body.meta).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });

    const userToken = await signToken(userA._id.toString());
    const forbidden = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', bearer(userToken));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const invalidQuery = await request(app)
      .get('/api/v1/admin/users?sort=unknown')
      .set('Authorization', bearer(adminToken));
    expect(invalidQuery.status).toBe(422);
  });

  it('returns user detail with recent orders and hides non-user accounts', async () => {
    const user = await createUser({
      name: 'Ayesha Rahman',
      address: 'Dhanmondi, Dhaka',
      wishlist: [objectId(), objectId(), objectId()],
    });
    const seller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Seller One',
      businessName: 'Ayesha Closet',
    });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const orderOne = await Order.create(validOrderInput(user._id, seller._id, objectId()));
    const orderTwo = await Order.create(validOrderInput(user._id, seller._id, objectId()));

    const res = await request(app)
      .get(`/api/v1/admin/users/${user._id.toString()}?ordersPage=1&ordersLimit=1`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      id: user._id.toString(),
      name: 'Ayesha Rahman',
      address: 'Dhanmondi, Dhaka',
      role: 'user',
      sellerStatus: null,
      wishlistCount: 3,
      ordersCount: 2,
      bannedAt: null,
      banReason: null,
    });
    expect(res.body.data.orders).toHaveLength(1);
    expect(res.body.data.orders[0]).toMatchObject({
      id: orderTwo._id.toString(),
      listing: { title: 'Mirrorless camera kit' },
      seller: { id: seller._id.toString(), businessName: 'Ayesha Closet' },
      amount: 28500,
      currency: 'BDT',
      status: 'confirmed',
      paymentStatus: 'paid',
      hasReview: false,
      canReview: false,
    });
    expect(res.body.data.ordersMeta).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
    });
    expect(res.body.data.orders.map((order: { id: string }) => order.id)).not.toContain(
      orderOne._id.toString(),
    );

    const sellerDetail = await request(app)
      .get(`/api/v1/admin/users/${seller._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(sellerDetail.status).toBe(404);
    expect(sellerDetail.body.error.code).toBe('NOT_FOUND');

    const adminDetail = await request(app)
      .get(`/api/v1/admin/users/${admin._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(adminDetail.status).toBe(404);

    const invalidId = await request(app)
      .get('/api/v1/admin/users/not-an-id')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const userToken = await signToken(user._id.toString());
    const forbidden = await request(app)
      .get(`/api/v1/admin/users/${user._id.toString()}`)
      .set('Authorization', bearer(userToken));
    expect(forbidden.status).toBe(403);
  });

  it('bans and unbans a user with live immediate effect on their token', async () => {
    const user = await createUser({ name: 'Ayesha Rahman' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const userToken = await signToken(user._id.toString());

    const before = await request(app).get('/api/v1/me').set('Authorization', bearer(userToken));
    expect(before.status).toBe(200);

    const banned = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: true, reason: 'Fraudulent activity' });
    expect(banned.status).toBe(200);
    expect(banned.body.data).toMatchObject({
      id: user._id.toString(),
      isBanned: true,
      bannedAt: expect.any(String),
      banReason: 'Fraudulent activity',
    });

    const storedBanned = await User.findById(user._id).exec();
    expect(storedBanned?.isBanned).toBe(true);
    expect(storedBanned?.bannedAt).toBeInstanceOf(Date);
    expect(storedBanned?.banReason).toBe('Fraudulent activity');

    const blocked = await request(app).get('/api/v1/me').set('Authorization', bearer(userToken));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_BANNED');

    const unbanned = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: false });
    expect(unbanned.status).toBe(200);
    expect(unbanned.body.data).toMatchObject({
      id: user._id.toString(),
      isBanned: false,
      bannedAt: null,
      banReason: null,
    });

    const storedUnbanned = await User.findById(user._id).exec();
    expect(storedUnbanned?.isBanned).toBe(false);
    expect(storedUnbanned?.bannedAt).toBeUndefined();
    expect(storedUnbanned?.banReason).toBeUndefined();

    const restored = await request(app).get('/api/v1/me').set('Authorization', bearer(userToken));
    expect(restored.status).toBe(200);

    const invalidBody = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ reason: 'Missing banned' });
    expect(invalidBody.status).toBe(422);

    const forbidden = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/ban`)
      .set('Authorization', bearer(userToken))
      .send({ banned: true });
    expect(forbidden.status).toBe(403);

    const missing = await request(app)
      .patch(`/api/v1/admin/users/${objectId().toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: true });
    expect(missing.status).toBe(404);
  });

  it('promotes only user accounts to approved sellers', async () => {
    const user = await createUser({ name: 'Promotable User' });
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const userToken = await signToken(user._id.toString());

    const promoted = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({ note: 'Verified offline' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data).toMatchObject({
      id: user._id.toString(),
      role: 'seller',
      sellerStatus: 'approved',
    });

    const stored = await User.findById(user._id).exec();
    expect(stored?.role).toBe('seller');
    expect(stored?.sellerStatus).toBe('approved');

    const sellerProfile = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(userToken))
      .send({ businessName: 'Promoted Shop' });
    expect(sellerProfile.status).toBe(200);

    const repeat = await request(app)
      .patch(`/api/v1/admin/users/${user._id.toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({});
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.code).toBe('USER_NOT_PROMOTABLE');

    const sellerTarget = await request(app)
      .patch(`/api/v1/admin/users/${seller._id.toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({});
    expect(sellerTarget.status).toBe(409);
    expect(sellerTarget.body.error.code).toBe('USER_NOT_PROMOTABLE');

    const adminTarget = await request(app)
      .patch(`/api/v1/admin/users/${admin._id.toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({});
    expect(adminTarget.status).toBe(409);
    expect(adminTarget.body.error.code).toBe('USER_NOT_PROMOTABLE');

    const missing = await request(app)
      .patch(`/api/v1/admin/users/${objectId().toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({});
    expect(missing.status).toBe(404);

    const invalidBody = await request(app)
      .patch(`/api/v1/admin/users/${objectId().toString()}/promote`)
      .set('Authorization', bearer(adminToken))
      .send({ note: 123 });
    expect(invalidBody.status).toBe(422);

    const forbidden = await request(app)
      .patch(`/api/v1/admin/users/${objectId().toString()}/promote`)
      .set('Authorization', bearer(userToken))
      .send({});
    expect(forbidden.status).toBe(403);
  });
});

describe('admin sellers (/admin/sellers)', () => {
  it('lists seller accounts with filters, counts and sales totals', async () => {
    const sellerA = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Ayesha Seller',
      businessName: 'Ayesha Closet',
    });
    const sellerB = await createUser({
      role: 'seller',
      sellerStatus: 'pending',
      name: 'Karim Seller',
      businessName: 'Karim Electronics',
    });
    const buyer = await createUser({ name: 'Buyer One' });
    await createUser({ name: 'Plain User' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());

    await Listing.create([
      validListingInput(sellerA._id),
      validListingInput(sellerA._id, { title: 'Camera lens' }),
      validListingInput(sellerB._id),
    ]);
    await Order.create([
      validOrderInput(buyer._id, sellerA._id, objectId(), { amount: 1000 }),
      validOrderInput(buyer._id, sellerA._id, objectId(), {
        amount: 2000,
        paymentStatus: 'unpaid',
        status: 'pending',
      }),
    ]);

    const res = await request(app)
      .get('/api/v1/admin/sellers?sort=name')
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(res.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Ayesha Seller',
      'Karim Seller',
    ]);
    expect(res.body.data[0]).toMatchObject({
      id: sellerA._id.toString(),
      name: 'Ayesha Seller',
      email: sellerA.email,
      businessName: 'Ayesha Closet',
      sellerStatus: 'approved',
      isBanned: false,
      listingsCount: 2,
      totalSales: 1000,
    });
    expect(res.body.data[1]).toMatchObject({
      id: sellerB._id.toString(),
      sellerStatus: 'pending',
      listingsCount: 1,
      totalSales: 0,
    });

    const filtered = await request(app)
      .get('/api/v1/admin/sellers?sellerStatus=pending&q=Karim')
      .set('Authorization', bearer(adminToken));
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].name).toBe('Karim Seller');

    const invalidQuery = await request(app)
      .get('/api/v1/admin/sellers?sellerStatus=suspended')
      .set('Authorization', bearer(adminToken));
    expect(invalidQuery.status).toBe(422);

    const forbidden = await request(app)
      .get('/api/v1/admin/sellers')
      .set('Authorization', bearer(await signToken(sellerA._id.toString())));
    expect(forbidden.status).toBe(403);
  });

  it('returns seller detail with listings, sales and stats', async () => {
    const seller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Ayesha Seller',
      businessName: 'Ayesha Closet',
    });
    const buyer = await createUser({ name: 'Buyer One' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const listing = await Listing.create(validListingInput(seller._id));
    const secondListing = await Listing.create(
      validListingInput(seller._id, { title: 'Desk lamp', price: 4500 }),
    );
    const order = await Order.create(
      validOrderInput(buyer._id, seller._id, listing._id, { amount: 28500 }),
    );

    const res = await request(app)
      .get(`/api/v1/admin/sellers/${seller._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.seller).toMatchObject({
      id: seller._id.toString(),
      businessName: 'Ayesha Closet',
      listingsCount: 2,
      totalSales: 28500,
    });
    expect(res.body.data.listings).toHaveLength(2);
    expect(res.body.data.listings.map((item: { id: string }) => item.id)).toEqual([
      secondListing._id.toString(),
      listing._id.toString(),
    ]);
    expect(res.body.data.listingsMeta).toEqual({
      page: 1,
      limit: 20,
      total: 2,
      totalPages: 1,
    });
    expect(res.body.data.sales).toHaveLength(1);
    expect(res.body.data.sales[0]).toMatchObject({
      id: order._id.toString(),
      buyer: { id: buyer._id.toString(), name: 'Buyer One' },
      seller: { id: seller._id.toString(), businessName: 'Ayesha Closet' },
      amount: 28500,
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    expect(res.body.data.salesMeta).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
    expect(res.body.data.stats).toEqual({
      listingsCount: 2,
      totalSales: 28500,
      salesCount: 1,
    });

    const userTarget = await request(app)
      .get(`/api/v1/admin/sellers/${buyer._id.toString()}`)
      .set('Authorization', bearer(adminToken));
    expect(userTarget.status).toBe(404);

    const invalidId = await request(app)
      .get('/api/v1/admin/sellers/not-an-id')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const forbidden = await request(app)
      .get(`/api/v1/admin/sellers/${seller._id.toString()}`)
      .set('Authorization', bearer(await signToken(seller._id.toString())));
    expect(forbidden.status).toBe(403);
  });

  it('approves a pending seller account so seller tools unlock', async () => {
    const pendingSeller = await createUser({
      role: 'seller',
      sellerStatus: 'pending',
      name: 'Pending Seller',
      businessName: 'Pending Shop',
    });
    const approvedSeller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Approved Seller',
    });
    const buyer = await createUser({ name: 'Buyer One' });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const pendingToken = await signToken(pendingSeller._id.toString());

    const beforeApproval = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(pendingToken))
      .send({ businessName: 'Still Pending' });
    expect(beforeApproval.status).toBe(403);
    expect(beforeApproval.body.error.code).toBe('SELLER_NOT_APPROVED');

    const approved = await request(app)
      .patch(`/api/v1/admin/sellers/${pendingSeller._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({
      id: pendingSeller._id.toString(),
      sellerStatus: 'approved',
      isBanned: false,
    });

    const stored = await User.findById(pendingSeller._id).exec();
    expect(stored?.role).toBe('seller');
    expect(stored?.sellerStatus).toBe('approved');

    const afterApproval = await request(app)
      .patch('/api/v1/seller-profile')
      .set('Authorization', bearer(pendingToken))
      .send({ businessName: 'Now Approved Shop' });
    expect(afterApproval.status).toBe(200);
    expect(afterApproval.body.data.businessName).toBe('Now Approved Shop');

    const repeat = await request(app)
      .patch(`/api/v1/admin/sellers/${pendingSeller._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.code).toBe('SELLER_ALREADY_APPROVED');

    const alreadyApproved = await request(app)
      .patch(`/api/v1/admin/sellers/${approvedSeller._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(alreadyApproved.status).toBe(409);
    expect(alreadyApproved.body.error.code).toBe('SELLER_ALREADY_APPROVED');

    const buyerTarget = await request(app)
      .patch(`/api/v1/admin/sellers/${buyer._id.toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(buyerTarget.status).toBe(404);
    expect(buyerTarget.body.error.code).toBe('NOT_FOUND');

    const invalidId = await request(app)
      .patch('/api/v1/admin/sellers/not-an-id/approve')
      .set('Authorization', bearer(adminToken));
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('INVALID_ID');

    const missing = await request(app)
      .patch(`/api/v1/admin/sellers/${objectId().toString()}/approve`)
      .set('Authorization', bearer(adminToken));
    expect(missing.status).toBe(404);

    const forbidden = await request(app)
      .patch(`/api/v1/admin/sellers/${pendingSeller._id.toString()}/approve`)
      .set('Authorization', bearer(pendingToken));
    expect(forbidden.status).toBe(403);
  });

  it('bans and unbans a seller with live immediate effect on their token', async () => {
    const seller = await createUser({
      role: 'seller',
      sellerStatus: 'approved',
      name: 'Ayesha Seller',
      businessName: 'Ayesha Closet',
    });
    const admin = await createUser({ role: 'admin' });
    const adminToken = await signToken(admin._id.toString());
    const sellerToken = await signToken(seller._id.toString());

    const before = await request(app).get('/api/v1/me').set('Authorization', bearer(sellerToken));
    expect(before.status).toBe(200);

    const banned = await request(app)
      .patch(`/api/v1/admin/sellers/${seller._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: true, reason: 'Policy violation' });
    expect(banned.status).toBe(200);
    expect(banned.body.data).toMatchObject({
      id: seller._id.toString(),
      sellerStatus: 'approved',
      isBanned: true,
      listingsCount: 0,
      totalSales: 0,
    });

    const stored = await User.findById(seller._id).exec();
    expect(stored?.isBanned).toBe(true);
    expect(stored?.bannedAt).toBeInstanceOf(Date);
    expect(stored?.banReason).toBe('Policy violation');

    const blocked = await request(app).get('/api/v1/me').set('Authorization', bearer(sellerToken));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_BANNED');

    const unbanned = await request(app)
      .patch(`/api/v1/admin/sellers/${seller._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: false });
    expect(unbanned.status).toBe(200);
    expect(unbanned.body.data.isBanned).toBe(false);

    const restored = await request(app).get('/api/v1/me').set('Authorization', bearer(sellerToken));
    expect(restored.status).toBe(200);

    const invalidBody = await request(app)
      .patch(`/api/v1/admin/sellers/${seller._id.toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: 'yes' });
    expect(invalidBody.status).toBe(422);

    const forbidden = await request(app)
      .patch(`/api/v1/admin/sellers/${seller._id.toString()}/ban`)
      .set('Authorization', bearer(sellerToken))
      .send({ banned: true });
    expect(forbidden.status).toBe(403);

    const missing = await request(app)
      .patch(`/api/v1/admin/sellers/${objectId().toString()}/ban`)
      .set('Authorization', bearer(adminToken))
      .send({ banned: true });
    expect(missing.status).toBe(404);
  });
});
