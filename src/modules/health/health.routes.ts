import { Router } from 'express';
import { pingDatabase } from '../../config/database.js';

export const healthRouter = Router();

/** Liveness: the process is up. Plain JSON (health probes are not envelope responses). */
healthRouter.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ status: 'ok', uptime: process.uptime() });
});

/** Readiness: MongoDB answers a ping. Returns 503 when the dependency is unavailable. */
healthRouter.get('/ready', async (_req, res) => {
  const dbReady = await pingDatabase();
  res.setHeader('Cache-Control', 'no-store');
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ready' : 'not_ready',
    checks: { db: dbReady ? 'ok' : 'unavailable' },
  });
});
