import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { SHUTDOWN_TIMEOUT_MS } from './config/constants.js';
import { env } from './config/env.js';
import { logger } from './shared/logger.js';

async function main(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Bechedaw API listening');
  });

  server.on('error', (error: Error) => {
    logger.error({ err: error }, 'HTTP server error');
    process.exit(1);
  });

  let shuttingDown = false;

  const shutdown = (signal: string, exitCode = 0): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');

    const forceTimer = setTimeout(() => {
      logger.error(
        { timeoutMs: SHUTDOWN_TIMEOUT_MS },
        'Graceful shutdown timed out; force-closing connections',
      );
      server.closeAllConnections();
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close((closeError?: Error) => {
      if (closeError) {
        logger.error({ err: closeError }, 'Error while closing HTTP server');
      }
      void disconnectDatabase()
        .catch((error: unknown) => {
          logger.error({ err: error }, 'Error disconnecting MongoDB');
        })
        .finally(() => {
          clearTimeout(forceTimer);
          process.exit(closeError ? 1 : exitCode);
        });
    });

    // Stop keep-alive connections from holding the server open while in-flight requests finish.
    server.closeIdleConnections();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (error: Error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    shutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason: unknown) => {
    logger.fatal(
      { err: reason instanceof Error ? reason : new Error('Unhandled promise rejection') },
      'Unhandled rejection',
    );
    shutdown('unhandledRejection', 1);
  });
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Failed to start Bechedaw API');
  process.exit(1);
});
