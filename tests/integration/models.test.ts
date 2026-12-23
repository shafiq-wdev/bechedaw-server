import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Category } from '../../src/modules/categories/category.model.js';
import { Listing } from '../../src/modules/listings/listing.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Payment } from '../../src/modules/payments/payment.model.js';
import { Review } from '../../src/modules/reviews/review.model.js';
import { SellerApplication } from '../../src/modules/sellers/seller-application.model.js';
import { User } from '../../src/modules/users/user.model.js';

let mongod: MongoMemoryServer;
let emailSequence = 0;

function nextEmail(): string {
  emailSequence += 1;
  return `model_test_${emailSequence}@example.com`;
}

function objectId(): Types.ObjectId {
  return new Types.ObjectId();
}

const validShippingAddress = {
  fullName: 'Ayesha Rahman',
  phone: '+8801712345678',
  line1: 'House 12, Road 5',
  city: 'Dhaka',
  area: 'Dhanmondi',
  postalCode: '1205',
  notes: 'Call before delivery',
};

function validListingInput(sellerId: Types.ObjectId, categoryId: Types.ObjectId) {
  return {
    title: 'Mirrorless camera kit',
    description: 'Well maintained mirrorless camera with two lenses and original bag.',
    images: ['https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg'],
    price: 28500,
    categoryId,
    condition: 'used' as const,
    location: 'Dhanmondi, Dhaka',
    sellerId,
  };
}

function validOrderInput(
  buyerId: Types.ObjectId,
  sellerId: Types.ObjectId,
  listingId: Types.ObjectId,
  categoryId: Types.ObjectId,
) {
  return {
    buyerId,
    sellerId,
    listingId,
    amount: 28500,
    shippingAddress: validShippingAddress,
    listingSnapshot: {
      title: 'Mirrorless camera kit',
      image: 'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg',
      price: 28500,
      condition: 'used' as const,
      categoryId,
      categoryName: 'Electronics',
    },
  };
}

function validPaymentInput(orderId: Types.ObjectId, transactionId: string) {
  return {
    orderId,
    transactionId,
    amount: 28500,
    method: 'sslcommerz',
  };
}

function validApplicationInput(userId: Types.ObjectId) {
  return {
    userId,
    businessName: 'Ayesha Closet',
    businessDescription: 'Pre-loved fashion and accessories in excellent condition.',
    nidOrDocument: 'bechedaw/private/seller-documents/doc_123',
  };
}

async function expectValidationError(
  document: { validate(): Promise<unknown> },
  pattern: RegExp,
): Promise<void> {
  await expect(document.validate()).rejects.toThrow(pattern);
}

async function expectDuplicateKey(write: Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await write;
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject({ code: 11000 });
}

async function createSeller(): Promise<InstanceType<typeof User>> {
  return User.create({
    name: 'Seller One',
    email: nextEmail(),
    role: 'seller',
    sellerStatus: 'approved',
  });
}

async function createBuyer(): Promise<InstanceType<typeof User>> {
  return User.create({
    name: 'Buyer One',
    email: nextEmail(),
    role: 'user',
  });
}

async function createCategory(name = 'Electronics'): Promise<InstanceType<typeof Category>> {
  return Category.create({ name });
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'bechedaw_models_test' });
  await Promise.all([
    User.init(),
    Category.init(),
    Listing.init(),
    Order.init(),
    Payment.init(),
    Review.init(),
    SellerApplication.init(),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Listing.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
    Review.deleteMany({}),
    SellerApplication.deleteMany({}),
  ]);
});

describe('MongoDB model compilation and schema metadata', () => {
  it('compiles all seven models against the documented collections', () => {
    expect(User.modelName).toBe('User');
    expect(User.collection.collectionName).toBe('users');
    expect(Category.collection.collectionName).toBe('categories');
    expect(Listing.collection.collectionName).toBe('listings');
    expect(Order.collection.collectionName).toBe('orders');
    expect(Payment.collection.collectionName).toBe('payments');
    expect(Review.collection.collectionName).toBe('reviews');
    expect(SellerApplication.collection.collectionName).toBe('sellerApplications');
    expect(User.schema.path('password')).toBeUndefined();
  });

  it('defines the documented unique, partial, sparse and compound indexes', () => {
    expect(User.schema.indexes()).toContainEqual([
      { email: 1 },
      expect.objectContaining({ unique: true }),
    ]);
    expect(User.schema.indexes()).toContainEqual([
      { role: 1, sellerStatus: 1 },
      expect.any(Object),
    ]);
    expect(Category.schema.indexes()).toContainEqual([
      { name: 1 },
      expect.objectContaining({ unique: true }),
    ]);

    const listingIndexes = Listing.schema.indexes();
    expect(listingIndexes).toContainEqual([
      { status: 1, isFeatured: 1, createdAt: -1 },
      expect.any(Object),
    ]);
    expect(listingIndexes).toContainEqual([
      { status: 1, categoryId: 1, price: 1 },
      expect.any(Object),
    ]);
    expect(listingIndexes).toContainEqual([
      { title: 'text', description: 'text' },
      expect.any(Object),
    ]);
    expect(listingIndexes).toContainEqual([
      { reservedOrderId: 1 },
      expect.objectContaining({ sparse: true }),
    ]);

    expect(Order.schema.indexes()).toContainEqual([
      { buyerId: 1, createdAt: -1 },
      expect.any(Object),
    ]);
    expect(Order.schema.indexes()).toContainEqual([
      { sellerId: 1, createdAt: -1 },
      expect.any(Object),
    ]);

    expect(Payment.schema.indexes()).toContainEqual([
      { transactionId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
    expect(Payment.schema.indexes()).toContainEqual([
      { orderId: 1 },
      expect.objectContaining({
        unique: true,
        partialFilterExpression: { status: 'paid' },
      }),
    ]);
    expect(Payment.schema.indexes()).toContainEqual([
      { providerRef: 1 },
      expect.objectContaining({ unique: true, sparse: true }),
    ]);

    expect(Review.schema.indexes()).toContainEqual([
      { orderId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
    expect(SellerApplication.schema.indexes()).toContainEqual([
      { userId: 1 },
      expect.objectContaining({
        unique: true,
        partialFilterExpression: { status: 'pending' },
      }),
    ]);
  });

  it('defines references between collections', () => {
    const refOf = (model: unknown, path: string): unknown => {
      const typedModel = model as {
        schema: { path(field: string): { options?: { ref?: unknown } } | undefined };
      };
      return typedModel.schema.path(path)?.options?.ref;
    };

    expect(refOf(Listing, 'categoryId')).toBe('Category');
    expect(refOf(Listing, 'sellerId')).toBe('User');
    expect(refOf(Listing, 'moderation.reviewedBy')).toBe('User');
    expect(refOf(Listing, 'deletedBy')).toBe('User');
    expect(refOf(Listing, 'reservedOrderId')).toBe('Order');

    expect(refOf(Order, 'buyerId')).toBe('User');
    expect(refOf(Order, 'sellerId')).toBe('User');
    expect(refOf(Order, 'listingId')).toBe('Listing');
    expect(refOf(Order, 'listingSnapshot.categoryId')).toBe('Category');
    expect(refOf(Payment, 'orderId')).toBe('Order');

    expect(refOf(Review, 'orderId')).toBe('Order');
    expect(refOf(Review, 'reviewerId')).toBe('User');
    expect(refOf(Review, 'sellerId')).toBe('User');
    expect(refOf(Review, 'listingId')).toBe('Listing');
    expect(refOf(Review, 'removedBy')).toBe('User');

    expect(refOf(SellerApplication, 'userId')).toBe('User');
    expect(refOf(SellerApplication, 'reviewedBy')).toBe('User');
  });

  it('persists references and supports population without affecting stored ids', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory('Cameras');
    const listing = await Listing.create(validListingInput(seller._id, category._id));
    const order = await Order.create(
      validOrderInput(buyer._id, seller._id, listing._id, category._id),
    );

    const populatedOrder = await Order.findById(order._id)
      .populate<{
        buyerId: { name: string };
        sellerId: { name: string };
        listingId: { title: string };
      }>('buyerId sellerId listingId')
      .exec();

    expect(populatedOrder?.buyerId.name).toBe('Buyer One');
    expect(populatedOrder?.sellerId.name).toBe('Seller One');
    expect(populatedOrder?.listingId.title).toBe('Mirrorless camera kit');

    const populatedListing = await Listing.findById(listing._id)
      .populate<{ categoryId: { name: string }; sellerId: { name: string } }>('categoryId sellerId')
      .exec();
    expect(populatedListing?.categoryId.name).toBe('Cameras');
    expect(populatedListing?.sellerId.name).toBe('Seller One');

    const populatedApplication = await SellerApplication.create(
      validApplicationInput(buyer._id),
    ).then((application) =>
      SellerApplication.findById(application._id)
        .populate<{ userId: { email: string } }>('userId')
        .exec(),
    );
    expect(populatedApplication?.userId.email).toBe(buyer.email);
  });

  it('adds timestamps where documented and defaults status fields', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory();
    const listing = await Listing.create(validListingInput(seller._id, category._id));
    const order = await Order.create(
      validOrderInput(buyer._id, seller._id, listing._id, category._id),
    );
    const payment = await Payment.create(validPaymentInput(order._id, 'TXN-DEFAULT-1'));
    const review = await Review.create({
      orderId: order._id,
      reviewerId: buyer._id,
      sellerId: seller._id,
      listingId: listing._id,
      rating: 5,
    });
    const application = await SellerApplication.create(validApplicationInput(buyer._id));

    expect(seller.role).toBe('seller');
    expect(buyer.isBanned).toBe(false);
    expect(buyer.wishlist).toEqual([]);
    expect(buyer.emailVerified).toBe(false);
    expect(category.isActive).toBe(true);
    expect(listing.status).toBe('pending');
    expect(listing.isFeatured).toBe(false);
    expect(listing.views).toBe(0);
    expect(order.status).toBe('pending');
    expect(order.paymentStatus).toBe('unpaid');
    expect(order.currency).toBe('BDT');
    expect(payment.status).toBe('pending');
    expect(application.status).toBe('pending');

    expect(seller.createdAt).toBeInstanceOf(Date);
    expect(seller.updatedAt).toBeInstanceOf(Date);
    expect(category.updatedAt).toBeInstanceOf(Date);
    expect(listing.updatedAt).toBeInstanceOf(Date);
    expect(order.updatedAt).toBeInstanceOf(Date);
    expect(payment.updatedAt).toBeInstanceOf(Date);
    expect(review.createdAt).toBeInstanceOf(Date);
    expect('updatedAt' in review.toObject()).toBe(false);
    expect(application.updatedAt).toBeInstanceOf(Date);
  });
});

describe('model required fields and validation', () => {
  it('rejects documents missing required fields', async () => {
    await expectValidationError(new User({ email: nextEmail() }), /name/);
    await expectValidationError(new User({ name: 'Valid Name' }), /email/);
    await expectValidationError(new Category({}), /name/);
    await expectValidationError(new Listing({}), /title/);
    await expectValidationError(new Order({}), /buyerId/);
    await expectValidationError(new Payment({}), /orderId/);
    await expectValidationError(new Review({}), /orderId/);
    await expectValidationError(new SellerApplication({}), /userId/);
  });

  it('validates required nested fields and formats', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory();
    const listing = await Listing.create(validListingInput(seller._id, category._id));

    await expectValidationError(
      new Order({
        ...validOrderInput(buyer._id, seller._id, listing._id, category._id),
        shippingAddress: { ...validShippingAddress, city: '' },
      }),
      /city/,
    );
    await expectValidationError(
      new Order({
        ...validOrderInput(buyer._id, seller._id, listing._id, category._id),
        shippingAddress: { ...validShippingAddress, phone: 'abc' },
      }),
      /phone/,
    );
    await expectValidationError(new User({ name: 'Valid Name', email: 'not-an-email' }), /email/);
    await expectValidationError(
      new User({ name: 'Valid Name', email: nextEmail(), phone: '12-ab' }),
      /phone/,
    );
    await expectValidationError(
      new Listing({ ...validListingInput(seller._id, category._id), categoryId: 'bad-id' }),
      /categoryId/,
    );
    await expectValidationError(
      new SellerApplication({
        ...validApplicationInput(buyer._id),
        nidOrDocument: 'https://res.cloudinary.com/demo/image/authenticated/doc.jpg',
      }),
      /nidOrDocument/,
    );
  });

  it('rejects invalid enum values for status and type fields', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory();
    const listing = await Listing.create(validListingInput(seller._id, category._id));
    const order = await Order.create(
      validOrderInput(buyer._id, seller._id, listing._id, category._id),
    );

    await expectValidationError(
      new User({ name: 'Valid', email: nextEmail(), role: 'owner' }),
      /role/,
    );
    await expectValidationError(
      new User({
        name: 'Valid',
        email: nextEmail(),
        role: 'seller',
        sellerStatus: 'suspended',
      }),
      /sellerStatus/,
    );
    await expectValidationError(
      new Listing({ ...validListingInput(seller._id, category._id), condition: 'broken' }),
      /condition/,
    );
    await expectValidationError(
      new Listing({ ...validListingInput(seller._id, category._id), status: 'archived' }),
      /status/,
    );
    await expectValidationError(
      new Order({
        ...validOrderInput(buyer._id, seller._id, listing._id, category._id),
        status: 'paid',
      }),
      /status/,
    );
    await expectValidationError(
      new Order({
        ...validOrderInput(buyer._id, seller._id, listing._id, category._id),
        paymentStatus: 'pending',
      }),
      /paymentStatus/,
    );
    await expectValidationError(
      new Payment({ ...validPaymentInput(order._id, 'TXN-ENUM-1'), status: 'unpaid' }),
      /status/,
    );
    await expectValidationError(
      new Payment({ ...validPaymentInput(order._id, 'TXN-ENUM-2'), provider: 'paypal' }),
      /provider/,
    );
    await expectValidationError(
      new SellerApplication({ ...validApplicationInput(buyer._id), status: 'cancelled' }),
      /status/,
    );
  });

  it('enforces numeric, array, cross-field and conditional schema validators', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory();
    const listingInput = validListingInput(seller._id, category._id);
    const listing = await Listing.create(listingInput);
    const orderInput = validOrderInput(buyer._id, seller._id, listing._id, category._id);
    const order = await Order.create(orderInput);

    await expectValidationError(
      new User({ name: 'Valid', email: nextEmail(), role: 'user', sellerStatus: 'pending' }),
      /sellerStatus/,
    );
    await expectValidationError(
      new User({ name: 'Valid', email: nextEmail(), role: 'seller' }),
      /sellerStatus/,
    );
    const sellerWithoutStatus = new User({
      name: 'Valid Seller',
      email: nextEmail(),
      role: 'seller',
    });
    await expectValidationError(sellerWithoutStatus, /sellerStatus/);

    await expectValidationError(
      new User({
        name: 'Valid',
        email: nextEmail(),
        wishlist: [listing._id, listing._id],
      }),
      /wishlist/,
    );
    await expectValidationError(new Listing({ ...listingInput, price: 0 }), /price/);
    await expectValidationError(new Listing({ ...listingInput, price: -10 }), /price/);
    await expectValidationError(new Listing({ ...listingInput, images: [] }), /images/);
    await expectValidationError(new Listing({ ...listingInput, views: -1 }), /views/);
    await expectValidationError(new Listing({ ...listingInput, views: 1.5 }), /views/);

    await expectValidationError(new Order({ ...orderInput, sellerId: buyer._id }), /sellerId/);
    await expectValidationError(new Order({ ...orderInput, status: 'confirmed' }), /status/);
    await expectValidationError(
      new Order({ ...orderInput, status: 'refunded', paymentStatus: 'paid' }),
      /status/,
    );
    await expect(
      new Order({ ...orderInput, status: 'confirmed', paymentStatus: 'paid' }).validate(),
    ).resolves.toBeUndefined();
    await expectValidationError(new Order({ ...orderInput, amount: 0 }), /amount/);

    await expectValidationError(
      new Payment({ ...validPaymentInput(order._id, 'TXN-REFUND-1'), refundAmount: 30000 }),
      /refundAmount/,
    );
    await expectValidationError(new Listing({ ...listingInput, title: 'x' }), /title/);
    await expectValidationError(
      new Listing({
        ...listingInput,
        description: 'too short',
      }),
      /description/,
    );

    await expectValidationError(
      new Review({
        orderId: order._id,
        reviewerId: buyer._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 0,
      }),
      /rating/,
    );
    await expectValidationError(
      new Review({
        orderId: order._id,
        reviewerId: buyer._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 6,
      }),
      /rating/,
    );
    await expectValidationError(
      new Review({
        orderId: order._id,
        reviewerId: buyer._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 4.5,
      }),
      /rating/,
    );
    await expectValidationError(
      new Review({
        orderId: order._id,
        reviewerId: buyer._id,
        sellerId: seller._id,
        listingId: listing._id,
        rating: 5,
        comment: 'ok',
      }),
      /comment/,
    );

    await expectValidationError(
      new SellerApplication({
        ...validApplicationInput(buyer._id),
        status: 'pending',
        reviewedBy: seller._id,
      }),
      /status/,
    );
    await expectValidationError(
      new SellerApplication({
        ...validApplicationInput(buyer._id),
        status: 'approved',
      }),
      /status/,
    );
    await expectValidationError(
      new SellerApplication({
        ...validApplicationInput(buyer._id),
        businessDescription: 'Too short desc',
      }),
      /businessDescription/,
    );
    await expect(
      new SellerApplication({
        ...validApplicationInput(buyer._id),
        status: 'approved',
        reviewedBy: seller._id,
        reviewedAt: new Date(),
      }).validate(),
    ).resolves.toBeUndefined();
  });
});

describe('unique indexes and duplicate prevention', () => {
  it('enforces unique normalized emails and category names', async () => {
    await User.create({ name: 'First User', email: 'MixedCase@Example.com' });
    await expectDuplicateKey(User.create({ name: 'Second User', email: 'mixedcase@example.com' }));

    await Category.create({ name: 'Electronics' });
    await expectDuplicateKey(Category.create({ name: 'Electronics' }));
    await expectDuplicateKey(Category.create({ name: '  Electronics  ' }));
  });

  it('enforces unique payment transactionId and providerRef with sparse providerRef semantics', async () => {
    const orderId = objectId();
    await Payment.create(validPaymentInput(orderId, 'TXN-UNIQUE-1'));
    await expectDuplicateKey(Payment.create(validPaymentInput(orderId, 'TXN-UNIQUE-1')));

    await Payment.create({
      ...validPaymentInput(objectId(), 'TXN-PROVIDER-1'),
      providerRef: 'provider-ref-1',
    });
    await expectDuplicateKey(
      Payment.create({
        ...validPaymentInput(objectId(), 'TXN-PROVIDER-2'),
        providerRef: 'provider-ref-1',
      }),
    );

    // Missing providerRef is not indexed by the sparse unique index.
    await Payment.create(validPaymentInput(objectId(), 'TXN-NO-PROVIDER-1'));
    await Payment.create(validPaymentInput(objectId(), 'TXN-NO-PROVIDER-2'));

    await expectValidationError(
      new Payment({
        ...validPaymentInput(objectId(), 'TXN-EMPTY-PROVIDER'),
        providerRef: '',
      }),
      /providerRef/,
    );
  });

  it('allows failed payment attempts but at most one paid payment per order', async () => {
    const orderId = objectId();
    await Payment.create({
      ...validPaymentInput(orderId, 'TXN-ATTEMPT-1'),
      status: 'failed',
    });
    await Payment.create({
      ...validPaymentInput(orderId, 'TXN-ATTEMPT-2'),
      status: 'pending',
    });
    await Payment.create({
      ...validPaymentInput(orderId, 'TXN-ATTEMPT-3'),
      status: 'paid',
    });
    await expectDuplicateKey(
      Payment.create({
        ...validPaymentInput(orderId, 'TXN-ATTEMPT-4'),
        status: 'paid',
      }),
    );
  });

  it('enforces one review per order', async () => {
    const orderId = objectId();
    const review = {
      orderId,
      reviewerId: objectId(),
      sellerId: objectId(),
      listingId: objectId(),
      rating: 5,
    };
    await Review.create(review);
    await expectDuplicateKey(Review.create({ ...review, rating: 4 }));
  });

  it('enforces one pending seller application per user while preserving history', async () => {
    const userId = objectId();
    const reviewerId = objectId();
    const first = await SellerApplication.create(validApplicationInput(userId));

    await expectDuplicateKey(SellerApplication.create(validApplicationInput(userId)));

    first.status = 'rejected';
    first.reviewedBy = reviewerId;
    first.reviewedAt = new Date();
    first.rejectionReason = 'Document unreadable';
    await first.save();

    const second = await SellerApplication.create(validApplicationInput(userId));
    expect(second.status).toBe('pending');
    expect(second._id.equals(first._id)).toBe(false);
    expect(await SellerApplication.countDocuments({ userId })).toBe(2);
  });
});

describe('historical order consistency', () => {
  it('protects immutable financial and snapshot fields and keeps orders when listings change or are removed', async () => {
    const seller = await createSeller();
    const buyer = await createBuyer();
    const category = await createCategory();
    const listing = await Listing.create(validListingInput(seller._id, category._id));
    const order = await Order.create(
      validOrderInput(buyer._id, seller._id, listing._id, category._id),
    );

    listing.title = 'Updated listing title';
    listing.price = 99999;
    listing.images = ['https://res.cloudinary.com/bechedaw/image/upload/updated.jpg'];
    await listing.save();

    order.amount = 1;
    order.buyerId = objectId();
    order.sellerId = objectId();
    order.listingId = objectId();
    order.shippingAddress.fullName = 'Changed Recipient';
    order.listingSnapshot = {
      title: 'Tampered title',
      image: 'https://example.com/tampered.jpg',
      price: 1,
      condition: 'new',
      categoryId: category._id,
    };
    await order.save();
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          amount: 1,
          currency: 'USD',
          buyerId: objectId(),
          'shippingAddress.fullName': 'Updated Recipient',
          'listingSnapshot.title': 'Updated Snapshot Title',
        },
      },
    );

    const reloadedBeforeListingDelete = await Order.findById(order._id).lean();
    expect(reloadedBeforeListingDelete?.amount).toBe(28500);
    expect(reloadedBeforeListingDelete?.currency).toBe('BDT');
    expect(reloadedBeforeListingDelete?.buyerId.equals(buyer._id)).toBe(true);
    expect(reloadedBeforeListingDelete?.sellerId.equals(seller._id)).toBe(true);
    expect(reloadedBeforeListingDelete?.listingId.equals(listing._id)).toBe(true);
    expect(reloadedBeforeListingDelete?.shippingAddress.fullName).toBe('Ayesha Rahman');
    expect(reloadedBeforeListingDelete?.listingSnapshot?.title).toBe('Mirrorless camera kit');
    expect(reloadedBeforeListingDelete?.listingSnapshot?.price).toBe(28500);
    expect(reloadedBeforeListingDelete?.listingSnapshot?.image).toBe(
      'https://res.cloudinary.com/bechedaw/image/upload/listing-1.jpg',
    );

    await Listing.deleteOne({ _id: listing._id });

    const reloadedAfterListingDelete = await Order.findById(order._id).lean();
    expect(reloadedAfterListingDelete).not.toBeNull();
    expect(reloadedAfterListingDelete?.amount).toBe(28500);
    expect(reloadedAfterListingDelete?.listingSnapshot?.title).toBe('Mirrorless camera kit');
    expect(reloadedAfterListingDelete?.listingSnapshot?.categoryId.equals(category._id)).toBe(true);
  });
});
