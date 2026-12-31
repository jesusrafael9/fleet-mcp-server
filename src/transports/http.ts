import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildApp, NotSeededError } from '../app.js';
import { ConfigError, loadConfig } from '../config.js';
import { RateLimiter } from '../security/rate-limit.js';
import { SystemClock } from '../simulator/clock.js';
import { openDatabase } from '../store/database.js';
import { createHttpListener, HEALTH_PATH, MCP_PATH } from './http-server.js';

const log = (message: string): void => {
  console.error(`[fleet-mcp] ${message}`);
};

function main(): void {
  const config = loadConfig(process.env);
  const db = openDatabase(config.dbPath);

  try {
    const systemClock = new SystemClock();
    const app = buildApp({
      db,
      systemClock,
      onInternalError: (source, error) => {
        log(`internal error in ${source}`);
        console.error(error);
      },
    });
    const limiter = new RateLimiter({
      limit: config.http.rateLimitPerMinute,
      windowMs: 60_000,
      clock: systemClock,
    });

    const server = createServer(
      createHttpListener(app, { limiter, allowedOrigins: config.http.allowedOrigins, log }),
    );
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        log('shutting down');
        server.close(() => {
          db.close();
        });
        // Do not wait for idle keep-alive connections.
        server.closeIdleConnections();
      });
    }

    server.listen(config.http.port, config.http.host, () => {
      const { port } = server.address() as AddressInfo;
      const host = config.http.host.includes(':') ? `[${config.http.host}]` : config.http.host;
      log(
        `ready on http://${host}:${String(port)}${MCP_PATH} (health: ${HEALTH_PATH}, seed ${String(app.seedInfo.seed)}, ` +
          `${String(app.tokens.list().filter((t) => t.active).length)} active tokens, ` +
          `${String(config.http.rateLimitPerMinute)} requests/min per token, simulated time ${app.clock.now().toISOString()})`,
      );
    });
  } catch (error) {
    db.close();
    throw error;
  }
}

try {
  main();
} catch (error) {
  // Expected start-up problems get one clean line; anything else keeps its stack.
  if (error instanceof ConfigError || error instanceof NotSeededError) {
    log(error.message);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
}
