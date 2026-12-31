import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { App } from '../app.js';
import { createFleetServer } from '../mcp/server.js';
import { authenticate } from '../security/api-tokens.js';
import type { RateLimiter } from '../security/rate-limit.js';

export const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/healthz';

/** Largest request body accepted. The biggest legitimate call is a few hundred bytes. */
export const MAX_BODY_BYTES = 256 * 1024;

export interface HttpListenerOptions {
  limiter: RateLimiter;
  /** Browser origins allowed to call the server. Requests without `Origin` are not browsers. */
  allowedOrigins: readonly string[];
  log: (message: string) => void;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

// JSON-RPC shaped errors, as MCP clients expect from the endpoint. The
// messages are fixed strings: nothing from the request is echoed back.
function reject(res: ServerResponse, error: HttpError): void {
  res
    .writeHead(error.status, { 'content-type': 'application/json', ...error.headers })
    .end(
      JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: error.message }, id: null }),
    );
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request body too large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'request body is not valid JSON');
  }
}

/**
 * The HTTP side of the server: one endpoint, `POST /mcp`, speaking MCP
 * Streamable HTTP in stateless mode.
 *
 * Every request is authenticated on its own, and gets a server built for the
 * scopes of its token. There is no session to hijack or to outlive a revoked
 * token: revoking takes effect on the next request. What must survive between
 * requests (confirmation tokens, audit log) lives in the database.
 *
 * Order matters: nothing about the fleet, not even "method not allowed", is
 * answered before the token has been checked.
 */
export function createHttpListener(app: App, options: HttpListenerOptions): RequestListener {
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;

    // Liveness only: no fleet data, no version, no authentication needed.
    if (path === HEALTH_PATH && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
      return;
    }
    if (path !== MCP_PATH) throw new HttpError(404, 'not found');

    // A browser page on another site must not be able to drive this server.
    const { origin } = req.headers;
    if (origin !== undefined && !options.allowedOrigins.includes(origin)) {
      throw new HttpError(403, 'origin not allowed');
    }

    const principal = authenticate(app.tokens, req.headers.authorization);
    if (!principal) {
      throw new HttpError(401, 'a valid bearer token is required', {
        'www-authenticate': 'Bearer realm="fleet-mcp-server"',
      });
    }

    const limit = options.limiter.take(principal.actor);
    if (!limit.allowed) {
      options.log(`rate limit reached for ${principal.actor}`);
      throw new HttpError(429, 'rate limit exceeded, retry later', {
        'retry-after': String(limit.retryAfterSeconds),
      });
    }

    // Stateless mode has no server-to-client stream to open and no session to delete.
    if (req.method !== 'POST') throw new HttpError(405, 'method not allowed', { allow: 'POST' });

    const body = await readJsonBody(req);
    const server = createFleetServer(app.contextFor(principal));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  return (req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end();
      } else if (error instanceof HttpError) {
        reject(res, error);
      } else {
        options.log('unexpected error while handling a request');
        console.error(error);
        reject(res, new HttpError(500, 'internal error'));
      }
    });
  };
}
