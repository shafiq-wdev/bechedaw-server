import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Express, type RequestHandler } from 'express';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthMiddleware, type LiveUserLoader } from '../../src/middleware/authenticate.js';
import {
  assertOwnership,
  authorize,
  getAuthContext,
  requireApprovedSeller,
} from '../../src/middleware/authorize.js';
import { assignRequestId, exposeRequestId } from '../../src/middleware/request-context.js';
import { notFound } from '../../src/middleware/not-found.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { Listing } from '../../src/modules/listings/listing.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { AppError } from '../../src/shared/errors.js';
import { successEnvelope } from '../../src/shared/envelope.js';
import type { SellerStatus, UserRole } from '../../src/shared/domain-enums.js';

const ISSUER = 'http://localhost:3000';
const AUDIENCE = 'bechedaw-api';
const KID = 'test-ed25519-key';

let mongod: MongoMemoryServer;
let jwksServer: Server;
let jwksBaseUrl = '';
let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let publicJwks: { keys: Record<string, unknown>[] } = { keys: [] };
let app: Express;

let emailSequence = 0;
function nextEmail(): string {
  emailSequence += 1;
  return `auth_test_${emailSequence}@example.com`;
}

interface CreateUserInput {
  role?: UserRole;
  sellerStatus?: SellerStatus | null;
  isBanned?: boolean;
  name?: string;
}

async function createUser(input: CreateUserInput = {}) {
  return User.create({
    name: input.name ?? 'Auth Test User',
    email: nextEmail(),
    role: input.role ?? 'user',
    ...(input.sellerStatus !== undefined ? { sellerStatus: input.sellerStatus } : {}),
    isBanned: input.isBanned ?? false,
  });
}

interface TokenOptions {
  issuer?: string | null;
  audience?: string | null;
  expiresAt?: number | null;
  issuedAt?: number | null;
  includeSub?: boolean;
  claims?: Record<string, unknown>;
  kid?: string;
  alg?: 'EdDSA' | 'HS256';
  signingKey?: CryptoKey;
}

async function signToken(subject: string, options: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const alg = options.alg ?? 'EdDSA';
  const jwt = new SignJWT({ ...options.claims }).setProtectedHeader({
    alg,
    kid: options.kid ?? KID,
  });

  if (options.issuer !== null) {
    jwt.setIssuer(options.issuer ?? ISSUER);
  }
  if (options.audience !== null) {
    jwt.setAudience(options.audience ?? AUDIENCE);
  }
  if (options.issuedAt !== null) {
    jwt.setIssuedAt(options.issuedAt ?? now);
  }
  if (options.expiresAt !== null) {
    jwt.setExpirationTime(options.expiresAt ?? now + 15 * 60);
  }
  if (options.includeSub !== false) {
    jwt.setSubject(subject);
  }

  if (alg === 'HS256') {
    return jwt.sign(new TextEncoder().encode('attacker-controlled-secret'));
  }
  return jwt.sign(options.signingKey ?? privateKey);
}

function bearer(token: string): string {
  return `Bearer ${token}`;
}

function createTestApp(authenticate: RequestHandler): Express {
  const testApp = express();
  testApp.disable('x-powered-by');
  testApp.use(assignRequestId);
  testApp.use(exposeRequestId);
  testApp.use(express.json());

  const router = express.Router();

  router.get('/protected', (req, res) => {
    res.status(200).json(successEnvelope(getAuthContext(req)));
  });

  router.get('/me', (req, res) => {
    const auth = getAuthContext(req);
    res.status(200).json(successEnvelope({ userId: auth.userId, role: auth.role }));
  });

  router.get('/admin/users', authorize('admin'), (_req, res) => {
    res.status(200).json(successEnvelope({ scope: 'admin' }));
  });

  router.get('/seller/listings', requireApprovedSeller, (req, res) => {
    const auth = getAuthContext(req);
    res.status(200).json(successEnvelope({ sellerId: auth.userId }));
  });

  router.post('/seller/listings', requireApprovedSeller, async (req, res) => {
    const auth = getAuthContext(req);
    // Deliberately ignore client-supplied sellerId/status; the auth context is authoritative.
    void req.body;
    const listing = await Listing.create({
      title: 'Approved seller camera',
      description: 'Well maintained camera with lens and carrying case.',
      images: ['https://res.cloudinary.com/bechedaw/image/upload/listing-auth.jpg'],
      price: 15000,
      categoryId: new Types.ObjectId(),
      condition: 'used',
      location: 'Dhaka',
      sellerId: auth.userId,
      status: 'pending',
    });
    res.status(201).json(
      successEnvelope({
        id: listing._id.toString(),
        sellerId: listing.sellerId.toString(),
        status: listing.status,
      }),
    );
  });

  router.patch('/seller/listings/:id', requireApprovedSeller, async (req, res) => {
    const auth = getAuthContext(req);
    const rawId: unknown = req.params.id;
    if (typeof rawId !== 'string' || !/^[0-9a-f]{24}$/i.test(rawId)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid identifier');
    }
    const listing = await Listing.findOne({
      _id: new Types.ObjectId(rawId),
      sellerId: new Types.ObjectId(auth.userId),
    }).exec();
    if (listing === null) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    assertOwnership(auth, listing.sellerId);
    const title: unknown = req.body?.title;
    if (typeof title === 'string') {
      listing.title = title;
      await listing.save();
    }
    res.status(200).json(successEnvelope({ id: listing._id.toString(), title: listing.title }));
  });

  router.get('/orders/:id', authorize('user', 'seller'), async (req, res) => {
    const auth = getAuthContext(req);
    const rawId: unknown = req.params.id;
    if (typeof rawId !== 'string' || !/^[0-9a-f]{24}$/i.test(rawId)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid identifier');
    }
    const order = await Order.findById(new Types.ObjectId(rawId)).exec();
    if (order === null) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    assertOwnership(auth, order.buyerId);
    res.status(200).json(
      successEnvelope({
        id: order._id.toString(),
        buyerId: order.buyerId.toString(),
        amount: order.amount,
      }),
    );
  });

  testApp.use('/api/v1', authenticate, router);
  testApp.use(notFound);
  testApp.use(errorHandler);
  return testApp;
}

function createAuth(
  options: { loadUser?: LiveUserLoader; jwksPath?: string } = {},
): RequestHandler {
  return createAuthMiddleware({
    jwksUrl: `${jwksBaseUrl}${options.jwksPath ?? '/jwks'}`,
    issuer: ISSUER,
    audience: AUDIENCE,
    cooldownDuration: 1_000,
    timeoutDuration: 1_000,
    ...(options.loadUser !== undefined ? { loadUser: options.loadUser } : {}),
  });
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_auth_test' });
  await Promise.all([User.init(), Listing.init(), Order.init()]);

  const keyPair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = keyPair.privateKey;
  const otherPair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  otherPrivateKey = otherPair.privateKey;

  const publicJwk = await exportJWK(keyPair.publicKey);
  publicJwks = {
    keys: [{ ...publicJwk, kid: KID, alg: 'EdDSA', use: 'sig' }],
  };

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

  app = createTestApp(createAuth());
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    jwksServer.close((error) => (error ? reject(error) : resolve()));
  });
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Listing.deleteMany({}), Order.deleteMany({})]);
});

describe('authenticate: JWT verification and live-user loading', () => {
  it('rejects unauthenticated access to protected routes with 401 UNAUTHENTICATED', async () => {
    const missing = await request(app).get('/api/v1/protected');
    expect(missing.status).toBe(401);
    expect(missing.body).toMatchObject({
      success: false,
      error: { code: 'UNAUTHENTICATED' },
    });

    const malformedHeader = await request(app)
      .get('/api/v1/protected')
      .set('Authorization', 'Basic dXNlcjpwYXNz');
    expect(malformedHeader.status).toBe(401);
    expect(malformedHeader.body.error.code).toBe('UNAUTHENTICATED');

    const emptyBearer = await request(app).get('/api/v1/protected').set('Authorization', 'Bearer ');
    expect(emptyBearer.status).toBe(401);
    expect(emptyBearer.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects expired, malformed, wrongly signed and wrongly constrained tokens', async () => {
    const user = await createUser();
    const valid = await signToken(user._id.toString());
    const now = Math.floor(Date.now() / 1000);
    const signatureStart = valid.lastIndexOf('.') + 1;
    const tamperIndex = signatureStart + 10;
    const tamperChar = valid[tamperIndex] === 'A' ? 'B' : 'A';
    const tampered = `${valid.slice(0, tamperIndex)}${tamperChar}${valid.slice(tamperIndex + 1)}`;

    const invalidTokens = [
      'not-a-jwt',
      await signToken(user._id.toString(), { expiresAt: now - 60, issuedAt: now - 600 }),
      await signToken(user._id.toString(), { issuer: 'http://evil.example' }),
      await signToken(user._id.toString(), { audience: 'other-api' }),
      await signToken(user._id.toString(), { expiresAt: null }),
      await signToken(user._id.toString(), { issuer: null }),
      await signToken(user._id.toString(), { audience: null }),
      await signToken(user._id.toString(), { includeSub: false }),
      await signToken('not-a-24-hex-object-id'),
      await signToken('abcdefghijkl'), // 12-character ObjectId-like string is rejected
      await signToken(user._id.toString(), { signingKey: otherPrivateKey }),
      await signToken(user._id.toString(), { alg: 'HS256' }),
      await signToken(user._id.toString(), { kid: 'unknown-key' }),
      tampered,
    ];

    for (const token of invalidTokens) {
      const res = await request(app).get('/api/v1/protected').set('Authorization', bearer(token));
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        success: false,
        error: { code: 'UNAUTHENTICATED' },
      });
      expect(JSON.stringify(res.body)).not.toContain(token);
    }
  });

  it('rejects tokens for a deleted user with 401 UNAUTHENTICATED', async () => {
    const user = await createUser();
    const token = await signToken(user._id.toString());
    await User.deleteOne({ _id: user._id });

    const res = await request(app).get('/api/v1/protected').set('Authorization', bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('attaches only the live auth context and ignores client-supplied identity', async () => {
    const user = await createUser({ role: 'user' });
    const other = await createUser({ role: 'user' });
    const token = await signToken(user._id.toString());

    const res = await request(app)
      .get(`/api/v1/me?userId=${other._id.toString()}`)
      .set('Authorization', bearer(token));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { userId: user._id.toString(), role: 'user' },
    });
  });

  it('fails closed with 503 SERVICE_UNAVAILABLE when JWKS cannot be retrieved', async () => {
    const user = await createUser();
    const token = await signToken(user._id.toString());
    const unavailableApp = createTestApp(createAuth({ jwksPath: '/unavailable' }));

    const res = await request(unavailableApp)
      .get('/api/v1/protected')
      .set('Authorization', bearer(token));

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE' },
    });
  });

  it('fails closed with 503 SERVICE_UNAVAILABLE when loading the live user fails', async () => {
    const user = await createUser();
    const token = await signToken(user._id.toString());
    const failingDbApp = createTestApp(
      createAuth({
        loadUser: async () => {
          throw new Error('database offline');
        },
      }),
    );

    const res = await request(failingDbApp)
      .get('/api/v1/protected')
      .set('Authorization', bearer(token));

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE' },
    });
  });
});

describe('live user state and RBAC guards', () => {
  it('ignores role/status claims in the JWT and uses live database state', async () => {
    const user = await createUser({ role: 'user' });
    const token = await signToken(user._id.toString(), {
      claims: { role: 'admin', sellerStatus: 'approved', isBanned: false },
    });

    const admin = await request(app).get('/api/v1/admin/users').set('Authorization', bearer(token));
    expect(admin.status).toBe(403);
    expect(admin.body.error.code).toBe('FORBIDDEN');

    const seller = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(token));
    expect(seller.status).toBe(403);
    expect(seller.body.error.code).toBe('SELLER_NOT_APPROVED');

    const adminUser = await createUser({ role: 'admin' });
    const adminToken = await signToken(adminUser._id.toString(), {
      claims: { role: 'user', sellerStatus: 'pending' },
    });
    const allowed = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', bearer(adminToken));
    expect(allowed.status).toBe(200);
    expect(allowed.body.data).toEqual({ scope: 'admin' });
  });

  it('blocks user access to admin and seller APIs, and admin access to seller APIs', async () => {
    const user = await createUser({ role: 'user' });
    const admin = await createUser({ role: 'admin' });
    const userToken = await signToken(user._id.toString());
    const adminToken = await signToken(admin._id.toString());

    const userAdmin = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', bearer(userToken));
    expect(userAdmin.status).toBe(403);
    expect(userAdmin.body.error.code).toBe('FORBIDDEN');

    const userSeller = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(userToken));
    expect(userSeller.status).toBe(403);
    expect(userSeller.body.error.code).toBe('SELLER_NOT_APPROVED');

    const adminSeller = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(adminToken));
    expect(adminSeller.status).toBe(403);
    expect(adminSeller.body.error.code).toBe('SELLER_NOT_APPROVED');

    const userBuyer = await request(app).get('/api/v1/me').set('Authorization', bearer(userToken));
    expect(userBuyer.status).toBe(200);
  });

  it.each([
    ['pending', { role: 'seller' as const, sellerStatus: 'pending' as const }],
    ['rejected', { role: 'seller' as const, sellerStatus: 'rejected' as const }],
  ])('blocks %s sellers from seller-only APIs and listing creation', async (_label, input) => {
    const seller = await createUser(input);
    const token = await signToken(seller._id.toString());

    const read = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(token));
    expect(read.status).toBe(403);
    expect(read.body.error.code).toBe('SELLER_NOT_APPROVED');

    const create = await request(app)
      .post('/api/v1/seller/listings')
      .set('Authorization', bearer(token))
      .send({ title: 'Should not be created' });

    expect(create.status).toBe(403);
    expect(create.body.error.code).toBe('SELLER_NOT_APPROVED');
    expect(await Listing.countDocuments()).toBe(0);
  });

  it('allows an approved seller to create a listing with server-derived ownership/status', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const other = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const token = await signToken(seller._id.toString());

    const res = await request(app)
      .post('/api/v1/seller/listings')
      .set('Authorization', bearer(token))
      .send({
        sellerId: other._id.toString(),
        status: 'approved',
        isFeatured: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      sellerId: seller._id.toString(),
      status: 'pending',
    });

    const stored = await Listing.findById(res.body.data.id).exec();
    expect(stored).not.toBeNull();
    expect(stored?.sellerId.toString()).toBe(seller._id.toString());
    expect(stored?.status).toBe('pending');
    expect(stored?.isFeatured).toBe(false);
  });

  it('reloads live state on the next request: ban, role downgrade and deleted user', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const token = await signToken(seller._id.toString(), {
      claims: { role: 'admin', sellerStatus: 'approved', isBanned: false },
    });

    const beforeBan = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(token));
    expect(beforeBan.status).toBe(200);

    await User.updateOne({ _id: seller._id }, { $set: { isBanned: true } }).exec();
    const banned = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(token));
    expect(banned.status).toBe(403);
    expect(banned.body.error.code).toBe('ACCOUNT_BANNED');

    await User.updateOne(
      { _id: seller._id },
      { $set: { isBanned: false, role: 'user', sellerStatus: null } },
    ).exec();
    const downgraded = await request(app)
      .get('/api/v1/seller/listings')
      .set('Authorization', bearer(token));
    expect(downgraded.status).toBe(403);
    expect(downgraded.body.error.code).toBe('SELLER_NOT_APPROVED');

    await User.deleteOne({ _id: seller._id }).exec();
    const deleted = await request(app).get('/api/v1/protected').set('Authorization', bearer(token));
    expect(deleted.status).toBe(401);
    expect(deleted.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('object-level ownership protection', () => {
  it('hides and blocks one seller from reading or mutating another seller listing', async () => {
    const sellerA = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const sellerB = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const listing = await Listing.create({
      title: 'Seller B original title',
      description: 'Original description for seller B listing.',
      images: ['https://res.cloudinary.com/bechedaw/image/upload/b.jpg'],
      price: 20000,
      categoryId: new Types.ObjectId(),
      condition: 'used',
      location: 'Dhaka',
      sellerId: sellerB._id,
      status: 'approved',
    });
    const tokenA = await signToken(sellerA._id.toString());
    const tokenB = await signToken(sellerB._id.toString());

    const foreignUpdate = await request(app)
      .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
      .set('Authorization', bearer(tokenA))
      .send({ title: 'Hijacked title' });
    expect(foreignUpdate.status).toBe(404);
    expect(foreignUpdate.body.error.code).toBe('NOT_FOUND');

    const unchanged = await Listing.findById(listing._id).exec();
    expect(unchanged?.title).toBe('Seller B original title');
    expect(unchanged?.sellerId.toString()).toBe(sellerB._id.toString());

    const ownUpdate = await request(app)
      .patch(`/api/v1/seller/listings/${listing._id.toString()}`)
      .set('Authorization', bearer(tokenB))
      .send({ title: 'Seller B updated title' });
    expect(ownUpdate.status).toBe(200);
    expect(ownUpdate.body.data.title).toBe('Seller B updated title');
  });

  it('hides another user order and allows only the buyer to read their own order', async () => {
    const seller = await createUser({ role: 'seller', sellerStatus: 'approved' });
    const buyerA = await createUser({ role: 'user' });
    const buyerB = await createUser({ role: 'user' });
    const listingId = new Types.ObjectId();
    const order = await Order.create({
      buyerId: buyerA._id,
      sellerId: seller._id,
      listingId,
      amount: 4500,
      shippingAddress: {
        fullName: 'Buyer A',
        phone: '+8801712345678',
        line1: 'House 10, Road 2',
        city: 'Dhaka',
        area: 'Dhanmondi',
        postalCode: '1205',
      },
      listingSnapshot: {
        title: 'Desk lamp',
        image: 'https://res.cloudinary.com/bechedaw/image/upload/lamp.jpg',
        price: 4500,
        condition: 'used',
        categoryId: new Types.ObjectId(),
        categoryName: 'Home',
      },
    });
    const tokenA = await signToken(buyerA._id.toString());
    const tokenB = await signToken(buyerB._id.toString());

    const own = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', bearer(tokenA));
    expect(own.status).toBe(200);
    expect(own.body.data).toMatchObject({
      id: order._id.toString(),
      buyerId: buyerA._id.toString(),
    });

    const foreign = await request(app)
      .get(`/api/v1/orders/${order._id.toString()}`)
      .set('Authorization', bearer(tokenB));
    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(JSON.stringify(foreign.body)).not.toContain(order._id.toString());
  });
});
