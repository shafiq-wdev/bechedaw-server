/**
 * Idempotent database seed script.
 *
 * Creates the bootstrap admin from ADMIN_SEED_EMAIL / ADMIN_SEED_PASSWORD and,
 * outside production, demo users, categories, listings, one delivered order,
 * its paid payment, a review, wishlist entries and seller applications.
 *
 * Run from server/:  npm run seed
 * Production guard: refuses to run when NODE_ENV=production unless `--force`
 * is passed; with `--force` in production only the admin account is seeded.
 */
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import mongoose, { Types } from 'mongoose';
import { Category } from '../modules/categories/category.model.js';
import { Listing } from '../modules/listings/listing.model.js';
import { Order } from '../modules/orders/order.model.js';
import { Payment } from '../modules/payments/payment.model.js';
import { Review } from '../modules/reviews/review.model.js';
import { SellerApplication } from '../modules/sellers/seller-application.model.js';
import { User } from '../modules/users/user.model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(serverDir, '..');

loadDotenv({ path: path.join(serverDir, '.env'), quiet: true });

const DEMO_PASSWORD = 'Demo1234';
const demoImageDir = path.resolve(repoRoot, 'client', 'public', 'demo', 'v2');

// Matches BetterAuth's default node scrypt password hashing (@better-auth/utils).
const SCRYPT_N = 16384;
const SCRYPT_R = 16;
const SCRYPT_P = 1;
const SCRYPT_DK_LEN = 64;

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password.normalize('NFKC'),
      salt,
      SCRYPT_DK_LEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 128 * SCRYPT_N * SCRYPT_R * 2 },
      (error, key) => {
        if (error) {
          reject(error);
        } else {
          resolve(key);
        }
      },
    );
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt);
  return `${salt}:${key.toString('hex')}`;
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/** Verify a file exists under client/public/demo/v2 and return its public URL path. */
async function assertImageExists(publicRelativePath: string): Promise<string> {
  const absolute = path.join(demoImageDir, publicRelativePath);
  try {
    await access(absolute);
  } catch {
    throw new Error(
      `Demo image not found: ${absolute}. Run "node scripts/generate-demo-images.mjs" in client/ first.`,
    );
  }
  return `/demo/v2/${publicRelativePath.split(path.sep).join('/')}`;
}

interface SeedUserInput {
  name: string;
  email: string;
  password: string;
  role: 'admin' | 'user' | 'seller';
  sellerStatus?: 'approved' | 'pending' | 'rejected' | null;
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
}

async function ensureCredentialAccount(userId: Types.ObjectId, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  const now = new Date();
  await mongoose.connection.collection('accounts').updateOne(
    { userId, providerId: 'credential' },
    {
      $set: { password: passwordHash, updatedAt: now },
      $setOnInsert: {
        _id: new Types.ObjectId(),
        accountId: userId.toString(),
        providerId: 'credential',
        userId,
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

async function ensureUser(input: SeedUserInput) {
  const email = input.email.trim().toLowerCase();
  const sellerStatus = input.role === 'seller' ? (input.sellerStatus ?? 'approved') : null;
  const sharedFields = {
    name: input.name,
    email,
    role: input.role,
    sellerStatus,
    isBanned: false,
    emailVerified: true,
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
    ...(input.businessDescription !== undefined
      ? { businessDescription: input.businessDescription }
      : {}),
  };

  const existing = await User.findOne({ email });
  let user = existing;
  if (existing === null) {
    user = await User.create({ ...sharedFields, wishlist: [] });
  } else {
    user = await User.findByIdAndUpdate(
      existing._id,
      { $set: sharedFields },
      { returnDocument: 'after', runValidators: true },
    );
  }
  if (user === null) {
    throw new Error(`Failed to upsert user ${email}`);
  }
  await ensureCredentialAccount(user._id, input.password);
  return user;
}

interface CategorySeed {
  key: string;
  name: string;
  description: string;
  imageSlug: string;
}

const CATEGORIES: CategorySeed[] = [
  {
    key: 'electronics',
    name: 'Electronics',
    description: 'Phones, laptops, audio and gadgets in tested condition.',
    imageSlug: 'electronics.png',
  },
  {
    key: 'fashion',
    name: 'Fashion',
    description: 'Clothing, sarees, jackets and accessories for every season.',
    imageSlug: 'fashion.png',
  },
  {
    key: 'home-living',
    name: 'Home & Living',
    description: 'Furniture, decor and everyday essentials for your home.',
    imageSlug: 'home-living.png',
  },
  {
    key: 'books-hobbies',
    name: 'Books & Hobbies',
    description: 'Books, music gear and hobby supplies.',
    imageSlug: 'books-hobbies.png',
  },
  {
    key: 'sports-outdoors',
    name: 'Sports & Outdoors',
    description: 'Bikes, fitness equipment and outdoor gear.',
    imageSlug: 'sports-outdoors.png',
  },
];

interface ListingSeed {
  slug: string;
  title: string;
  description: string;
  price: number;
  category: string;
  condition: 'new' | 'like-new' | 'used' | 'refurbished';
  location: string;
  seller: 'seller1' | 'seller2';
  isFeatured: boolean;
  views: number;
  status: 'active' | 'sold';
}

const LISTINGS: ListingSeed[] = [
  {
    slug: 'iphone-13',
    title: 'iPhone 13 128GB — Midnight',
    description:
      'Well cared for iPhone 13 in midnight finish with 128GB storage. Battery health is 89%, face ID works perfectly, and it comes with the original box and a 20W charger. No scratches or dents.',
    price: 52000,
    category: 'electronics',
    condition: 'like-new',
    location: 'Dhaka',
    seller: 'seller1',
    isFeatured: true,
    views: 412,
    status: 'active',
  },
  {
    slug: 'macbook-air',
    title: 'MacBook Air M1 13-inch (8GB/256GB)',
    description:
      'Apple M1 MacBook Air with 8GB unified memory and 256GB SSD. Cycle count is under 150 and the body is free from dents. Includes original 30W USB-C adapter and cable.',
    price: 78000,
    category: 'electronics',
    condition: 'used',
    location: 'Dhaka',
    seller: 'seller1',
    isFeatured: true,
    views: 356,
    status: 'active',
  },
  {
    slug: 'sony-headphones',
    title: 'Sony WH-1000XM4 Wireless Headphones',
    description:
      'Industry-leading noise cancelling headphones with excellent battery life. Earpads are clean and intact, ANC and touch controls work flawlessly. Comes with carrying case and audio cable.',
    price: 21500,
    category: 'electronics',
    condition: 'like-new',
    location: 'Chattogram',
    seller: 'seller1',
    isFeatured: false,
    views: 198,
    status: 'active',
  },
  {
    slug: 'leather-jacket',
    title: 'Vintage Brown Leather Biker Jacket',
    description:
      'Genuine leather biker jacket in a classic brown shade, size L. Beautifully broken in with a soft patina, all zips and snaps work. A timeless piece for winter.',
    price: 3500,
    category: 'fashion',
    condition: 'used',
    location: 'Dhaka',
    seller: 'seller2',
    isFeatured: false,
    views: 84,
    status: 'active',
  },
  {
    slug: 'jamdani-saree',
    title: 'Handwoven Jamdani Saree — Crimson & Gold',
    description:
      'Traditional handwoven Jamdani saree in deep crimson with fine gold geometric motifs. Lightweight cotton, saree is 12.5 haath with matching blouse piece. Brand new, never worn.',
    price: 8500,
    category: 'fashion',
    condition: 'new',
    location: 'Dhaka',
    seller: 'seller2',
    isFeatured: true,
    views: 267,
    status: 'active',
  },
  {
    slug: 'study-desk',
    title: 'Mid-Century Walnut Study Desk',
    description:
      'Solid walnut study desk with one drawer and slim tapered legs. Sturdy and roomy enough for a laptop and monitor. Minor surface wear consistent with careful home use.',
    price: 12000,
    category: 'home-living',
    condition: 'used',
    location: 'Sylhet',
    seller: 'seller2',
    isFeatured: false,
    views: 73,
    status: 'active',
  },
  {
    slug: 'table-lamp',
    title: 'Ceramic Table Lamp with Linen Shade',
    description:
      'Modern ceramic table lamp in a warm neutral tone with a beige linen drum shade. Perfect for a bedside table or reading corner. Brand new, bulb included.',
    price: 2800,
    category: 'home-living',
    condition: 'new',
    location: 'Dhaka',
    seller: 'seller2',
    isFeatured: false,
    views: 51,
    status: 'active',
  },
  {
    slug: 'road-bike',
    title: '21-Speed Road Bike — Red',
    description:
      'Lightweight aluminium frame road bike with 21-speed Shimano gearing and dual hand brakes. Recently serviced with new brake pads. Ideal for daily commutes and weekend rides.',
    price: 18500,
    category: 'sports-outdoors',
    condition: 'used',
    location: 'Khulna',
    seller: 'seller1',
    isFeatured: false,
    views: 143,
    status: 'active',
  },
  {
    slug: 'acoustic-guitar',
    title: 'Natural Wood Acoustic Guitar',
    description:
      'Full-size acoustic guitar with a warm natural wood finish and rich tone. Action is low and comfortable, strings recently changed. Includes a padded gig bag.',
    price: 9500,
    category: 'books-hobbies',
    condition: 'like-new',
    location: 'Dhaka',
    seller: 'seller1',
    isFeatured: true,
    views: 176,
    status: 'active',
  },
  {
    slug: 'kindle-paperwhite',
    title: 'Kindle Paperwhite 11th Gen (8GB)',
    description:
      'Kindle Paperwhite with a 6.8-inch glare-free display, adjustable warm light and 8GB storage. Screen is flawless and battery lasts weeks. Includes a protective cover.',
    price: 8200,
    category: 'electronics',
    condition: 'used',
    location: 'Dhaka',
    seller: 'seller1',
    isFeatured: false,
    views: 221,
    status: 'sold',
  },
  {
    slug: 'ps5-console',
    title: 'PlayStation 5 Slim Disc Edition',
    description:
      'Lightly used PlayStation 5 Slim with disc drive, one DualSense controller and original packaging. Kept in a smoke-free home and always stored in a media cabinet.',
    price: 62000,
    category: 'electronics',
    condition: 'like-new',
    location: 'Dhaka',
    seller: 'seller1',
    isFeatured: false,
    views: 305,
    status: 'active',
  },
  {
    slug: 'canon-dslr',
    title: 'Canon EOS 200D DSLR Camera',
    description:
      'Professionally refurbished DSLR camera with 18-55mm kit lens, two batteries, charger and strap. Sensor cleaned, shutter tested and body in great shape.',
    price: 38000,
    category: 'electronics',
    condition: 'refurbished',
    location: 'Chattogram',
    seller: 'seller1',
    isFeatured: false,
    views: 128,
    status: 'active',
  },
  {
    slug: 'coffee-table',
    title: 'Oak Nesting Coffee Table Set',
    description:
      'Set of two solid oak nesting coffee tables with rounded edges and a natural matte finish. Small surface marks on the larger table, structurally solid.',
    price: 6500,
    category: 'home-living',
    condition: 'used',
    location: 'Sylhet',
    seller: 'seller2',
    isFeatured: false,
    views: 47,
    status: 'active',
  },
  {
    slug: 'textbook-set',
    title: 'University Calculus & Physics Textbook Set',
    description:
      'Bundle of three university textbooks covering calculus, mechanics and electromagnetism. Clean pages with light pencil annotations in two chapters.',
    price: 2200,
    category: 'books-hobbies',
    condition: 'used',
    location: 'Rajshahi',
    seller: 'seller2',
    isFeatured: false,
    views: 63,
    status: 'active',
  },
  {
    slug: 'camping-tent',
    title: '4-Person Waterproof Camping Tent',
    description:
      'Brand new four-person dome tent with waterproof rainfly, fiberglass poles and carrying bag. Easy to pitch for weekend trips and festivals.',
    price: 7200,
    category: 'sports-outdoors',
    condition: 'new',
    location: 'Chattogram',
    seller: 'seller1',
    isFeatured: false,
    views: 94,
    status: 'active',
  },
  {
    slug: 'winter-coat',
    title: 'Wool Blend Long Winter Coat',
    description:
      'Charcoal wool-blend overcoat in size M with notch lapels and deep pockets. Worn only a few times and freshly dry cleaned before listing.',
    price: 4800,
    category: 'fashion',
    condition: 'like-new',
    location: 'Dhaka',
    seller: 'seller2',
    isFeatured: false,
    views: 119,
    status: 'active',
  },
];

async function main(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const force = process.argv.includes('--force');
  if (isProduction && !force) {
    throw new Error('Refusing to seed with NODE_ENV=production. Re-run with --force for admin only.');
  }
  const seedDemoData = !isProduction;

  const mongoUri = requireEnv('MONGODB_URI');
  const dbName = process.env.MONGODB_DB_NAME?.trim() || 'bechedaw';
  const adminEmail = requireEnv('ADMIN_SEED_EMAIL').toLowerCase();
  const adminPassword = requireEnv('ADMIN_SEED_PASSWORD');
  const adminName = process.env.ADMIN_SEED_NAME?.trim() || 'Bechedaw Admin';

  if (adminPassword.length < 6) {
    throw new Error('ADMIN_SEED_PASSWORD must be at least 6 characters');
  }

  // Validate local demo assets before touching the database.
  if (seedDemoData) {
    for (const listing of LISTINGS) {
      await assertImageExists(`listings/${listing.slug}.png`);
    }
    for (const category of CATEGORIES) {
      await assertImageExists(`categories/${category.imageSlug}`);
    }
  }

  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 10_000 });
  console.log(`Connected to MongoDB database "${dbName}".`);

  try {
    const admin = await ensureUser({
      name: adminName,
      email: adminEmail,
      password: adminPassword,
      role: 'admin',
    });
    console.log(`Admin ready: ${admin.email}`);

    if (!seedDemoData) {
      console.log('Production mode: skipped demo data (admin only).');
      return;
    }

    const buyer = await ensureUser({
      name: 'Tanvir Ahmed',
      email: 'buyer@bechedaw.com',
      password: DEMO_PASSWORD,
      role: 'user',
      phone: '+8801712345678',
      address: 'House 12, Road 5, Dhanmondi, Dhaka 1205',
    });

    const seller1 = await ensureUser({
      name: 'Rahim Uddin',
      email: 'seller@bechedaw.com',
      password: DEMO_PASSWORD,
      role: 'seller',
      sellerStatus: 'approved',
      phone: '+8801812345678',
      address: 'Mirpur 10, Dhaka 1216',
      businessName: "Rahim's Gadget Hub",
      businessDescription:
        'Trusted seller of tested phones, laptops, audio gear and bicycles in Dhaka since 2021.',
    });

    const seller2 = await ensureUser({
      name: 'Nusrat Jahan',
      email: 'seller2@bechedaw.com',
      password: DEMO_PASSWORD,
      role: 'seller',
      sellerStatus: 'approved',
      phone: '+8801912345678',
      address: 'Agrabad, Chattogram 4100',
      businessName: "Nusrat's Closet",
      businessDescription:
        'Curated pre-loved fashion, handloom sarees and home decor pieces from across Bangladesh.',
    });

    const sellers = { seller1, seller2 };

    for (const seller of [seller1, seller2]) {
      await SellerApplication.findOneAndUpdate(
        { userId: seller._id },
        {
          $set: {
            businessName: seller.businessName,
            businessDescription: seller.businessDescription,
            nidOrDocument: `demo-seed-document-${seller._id.toString().slice(-6)}`,
            status: 'approved',
            reviewedBy: admin._id,
            reviewedAt: daysAgo(30),
          },
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      );
    }

    const categoriesByKey = new Map<string, Types.ObjectId>();
    for (const category of CATEGORIES) {
      const image = await assertImageExists(`categories/${category.imageSlug}`);
      const saved = await Category.findOneAndUpdate(
        { name: category.name },
        { $set: { description: category.description, image, isActive: true } },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
      );
      if (saved === null) {
        throw new Error(`Failed to upsert category ${category.name}`);
      }
      categoriesByKey.set(category.key, saved._id);
    }

    const listingsBySlug = new Map<string, Types.ObjectId>();
    for (const listing of LISTINGS) {
      const categoryId = categoriesByKey.get(listing.category);
      if (categoryId === undefined) {
        throw new Error(`Unknown category key: ${listing.category}`);
      }
      const seller = sellers[listing.seller];
      const image = await assertImageExists(`listings/${listing.slug}.png`);
      const listingFields = {
        description: listing.description,
        images: [image],
        price: listing.price,
        categoryId,
        condition: listing.condition,
        location: listing.location,
        sellerId: seller._id,
        status: listing.status,
        isFeatured: listing.isFeatured,
        views: listing.views,
        moderation: { reviewedBy: admin._id, reviewedAt: daysAgo(21) },
        ...(listing.status === 'sold' ? { soldAt: daysAgo(6) } : {}),
      };
      const saved = await Listing.findOneAndUpdate(
        { title: listing.title, sellerId: seller._id },
        { $set: listingFields },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
      );
      if (saved === null) {
        throw new Error(`Failed to upsert listing ${listing.title}`);
      }
      listingsBySlug.set(listing.slug, saved._id);
    }

    // Delivered demo order for the sold Kindle listing.
    const kindleId = listingsBySlug.get('kindle-paperwhite');
    const electronicsId = categoriesByKey.get('electronics');
    if (kindleId === undefined || electronicsId === undefined) {
      throw new Error('Demo reference data is incomplete');
    }

    let order = await Order.findOne({ buyerId: buyer._id, listingId: kindleId });
    if (order === null) {
      order = await Order.create({
        buyerId: buyer._id,
        sellerId: seller1._id,
        listingId: kindleId,
        amount: 8200,
        currency: 'BDT',
        status: 'delivered',
        paymentStatus: 'paid',
        shippingAddress: {
          fullName: 'Tanvir Ahmed',
          phone: '+8801712345678',
          line1: 'House 12, Road 5, Dhanmondi',
          city: 'Dhaka',
          area: 'Dhanmondi',
          postalCode: '1205',
        },
        listingSnapshot: {
          title: 'Kindle Paperwhite 11th Gen (8GB)',
          image: '/demo/v2/listings/kindle-paperwhite.png',
          price: 8200,
          condition: 'used',
          categoryId: electronicsId,
          categoryName: 'Electronics',
        },
        confirmedAt: daysAgo(6),
        shippedAt: daysAgo(5),
        deliveredAt: daysAgo(3),
      });
    }

    const transactionId = 'DEMO-SEED-PAY-KINDLE-001';
    await Payment.findOneAndUpdate(
      { transactionId },
      {
        $set: {
          orderId: order._id,
          amount: 8200,
          method: 'sslcommerz',
          status: 'paid',
          provider: 'sslcommerz',
          providerRef: 'DEMO-PAY-REF-001',
          currency: 'BDT',
          idempotencyKey: `bechedaw__${order._id.toString()}__${transactionId}`,
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );

    await Review.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          reviewerId: buyer._id,
          sellerId: seller1._id,
          listingId: kindleId,
          rating: 5,
          comment: 'Exactly as described, well packed and delivered quickly. Highly recommended!',
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );

    const wishlistSlugs = ['jamdani-saree', 'acoustic-guitar', 'table-lamp'];
    const wishlist = wishlistSlugs
      .map((slug) => listingsBySlug.get(slug))
      .filter((id): id is Types.ObjectId => id !== undefined);
    await User.findByIdAndUpdate(
      buyer._id,
      { $set: { wishlist } },
      { returnDocument: 'after', runValidators: true },
    );

    console.log('Demo data ready:');
    console.log('  Categories:  5');
    console.log('  Listings:    16 (15 active, 1 sold — spans 2 pages at 12 per page)');
    console.log('  Order:       1 delivered + paid, 1 review, 1 payment');
    console.log('  Seller apps: 2 approved');
    console.log('  Demo logins (password: Demo1234):');
    console.log('    Buyer:   buyer@bechedaw.com');
    console.log('    Seller:  seller@bechedaw.com');
    console.log('    Seller2: seller2@bechedaw.com');
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
