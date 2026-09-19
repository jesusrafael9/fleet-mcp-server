import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildApp, NotSeededError } from '../app.js';
import { ConfigError, loadConfig } from '../config.js';
import { createFleetServer } from '../mcp/server.js';
import { SystemClock } from '../simulator/clock.js';
import { openDatabase } from '../store/database.js';

// stdout carries the MCP protocol: every log line goes to stderr.
const log = (message: string): void => {
  console.error(`[fleet-mcp] ${message}`);
};

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = openDatabase(config.dbPath);

  const shutdown = (): void => {
    if (db.open) db.close();
  };

  try {
    const app = buildApp({
      db,
      systemClock: new SystemClock(),
      onInternalError: (tool, error) => {
        log(`internal error in ${tool}`);
        console.error(error);
      },
    });

    const server = createFleetServer(app.context);
    server.server.onclose = shutdown;
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        shutdown();
        process.exit(0);
      });
    }

    await server.connect(new StdioServerTransport());
    log(
      `ready on stdio (seed ${String(app.seedInfo.seed)}, simulated time ${app.context.clock.now().toISOString()})`,
    );
  } catch (error) {
    shutdown();
    throw error;
  }
}

main().catch((error: unknown) => {
  // Expected start-up problems get one clean line; anything else keeps its stack.
  if (error instanceof ConfigError || error instanceof NotSeededError) {
    log(error.message);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
