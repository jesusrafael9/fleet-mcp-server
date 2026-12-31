import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqliteAuditLog } from '../../src/store/audit-log.js';
import { openDatabase } from '../../src/store/database.js';

const tsx = (script: string, ...args: string[]): string[] => ['--import', 'tsx', script, ...args];

/**
 * The commands of the README, run as real processes against one database
 * file: seed, create a token, serve over HTTP, connect, revoke.
 */
describe('HTTP server and its commands (real processes)', () => {
  let dir: string;
  let dbPath: string;
  let server: ChildProcess | undefined;

  const environment = (path: string): Record<string, string> => ({
    PATH: process.env.PATH ?? '',
    FLEET_DB_PATH: path,
    FLEET_HTTP_PORT: '0',
  });

  const run = (
    script: string,
    args: string[] = [],
    path = dbPath,
  ): { stdout: string; stderr: string; status: number | null } => {
    const { stdout, stderr, status } = spawnSync(process.execPath, tsx(script, ...args), {
      env: environment(path),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20_000,
    });
    return { stdout, stderr, status };
  };

  const token = (...args: string[]) => run('src/store/token-cli.ts', args);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fleet-http-'));
    dbPath = join(dir, 'fleet.db');
  });

  afterAll(() => {
    server?.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  });

  it('seeds only when the database is empty with --if-empty', () => {
    expect(run('src/store/seed.ts', ['--if-empty']).stdout).toContain('Seeded');
    expect(run('src/store/seed.ts', ['--if-empty']).stdout).toContain('already seeded');
    const wrong = run('src/store/seed.ts', ['--force']);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('usage: npm run seed');
  }, 30_000);

  it('creates a token, printing it once and alone on stdout', () => {
    const created = token('create', '--name', 'demo', '--scopes', 'fleet:read alerts:ack');
    expect(created.status).toBe(0);
    expect(created.stdout).toMatch(/^fleet_[0-9a-f]{8}_[A-Za-z0-9_-]{43}\n$/);
    expect(created.stderr).toMatch(
      /Created token tok_[0-9a-f]{8} \(demo\) with scopes: fleet:read alerts:ack/,
    );
    expect(created.stderr).toContain('shown only now');
    expect(created.stderr).not.toContain(created.stdout.trim());

    const listed = token('list').stdout;
    expect(listed).toMatch(/tok_[0-9a-f]{8}\s+demo\s+yes\s+\S+\s+fleet:read alerts:ack/);
    expect(listed).not.toContain(created.stdout.trim());
    expect(listed).not.toContain(created.stdout.trim().slice(15));
  }, 30_000);

  it('rejects wrong usage with a clean message', () => {
    const cases: string[][] = [
      [],
      ['create'],
      ['create', '--name', 'x'],
      ['create', '--name', 'x', '--scopes', 'fleet:admin'],
      ['create', '--name', 'two words', '--scopes', 'fleet:read'],
      ['create', '--name', 'x', '--scopes', 'fleet:read', '--admin'],
      ['revoke'],
      ['revoke', 'tok_missing0'],
      ['delete-everything'],
    ];
    for (const args of cases) {
      const { stdout, stderr, status } = token(...args);
      expect(status, args.join(' ')).toBe(1);
      expect(stdout, args.join(' ')).toBe('');
      expect(stderr, args.join(' ')).not.toBe('');
      expect(stderr, args.join(' ')).not.toMatch(/\bat \S+ \(/);
    }
  }, 90_000);

  it('serves MCP over HTTP to a client with a token, until the token is revoked', async () => {
    const secret = token('create', '--name', 'e2e', '--scopes', 'fleet:read').stdout.trim();
    const id = `tok_${secret.slice(6, 14)}`;

    const child = spawn(process.execPath, tsx('src/transports/http.ts'), {
      env: environment(dbPath),
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    server = child;
    const url = await new Promise<string>((resolve, reject) => {
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
        const match = /ready on (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(stderr);
        if (match?.[1]) resolve(match[1]);
      });
      child.once('exit', () => {
        reject(new Error(`the server exited before it was ready: ${stderr}`));
      });
    });

    const client = new Client({ name: 'http-process-test', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      }),
    );
    try {
      expect((await client.listTools()).tools).toHaveLength(6);
      const result = await client.callTool({ name: 'list_trucks', arguments: {} });
      expect(result.structuredContent).toMatchObject({ count: 12 });

      expect(token('revoke', id).stderr).toContain(`Revoked token ${id}`);
      await expect(client.listTools()).rejects.toThrow();

      const audit = new SqliteAuditLog(openDatabase(dbPath)).tail(1)[0];
      expect(audit).toMatchObject({ actor: `token:${id}`, tool: 'list_trucks', outcome: 'ok' });
    } finally {
      await client.close();
    }

    const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
  }, 60_000);

  it('refuses to serve a database that has not been seeded', () => {
    const { stderr, status } = run('src/transports/http.ts', [], join(dir, 'empty.db'));
    expect(status).toBe(1);
    expect(stderr).toContain('npm run seed');
    expect(stderr).not.toMatch(/\bat \S+ \(/);
  }, 30_000);
});
