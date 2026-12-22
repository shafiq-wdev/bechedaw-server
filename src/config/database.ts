import mongoose from 'mongoose';
import { DB_PING_TIMEOUT_MS } from './constants.js';
import { env } from './env.js';
import { logger } from '../shared/logger.js';

/** Connect to the shared MongoDB database. Models are added in later phases. */
export async function connectDatabase(): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.MONGODB_DB_NAME,
    serverSelectionTimeoutMS: 10_000,
    // Production indexes are applied by the idempotent release index script, never automatically.
    autoIndex: env.NODE_ENV !== 'production',
  });
  logger.info({ dbName: env.MONGODB_DB_NAME }, 'MongoDB connected');
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Lightweight readiness probe: confirms the driver has a live connection and the
 * deployment responds to a `ping` command within the timeout.
 */
export async function pingDatabase(timeoutMs: number = DB_PING_TIMEOUT_MS): Promise<boolean> {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) {
    return false;
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.command({ ping: 1 }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Database ping timed out')), timeoutMs);
        timer.unref();
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
