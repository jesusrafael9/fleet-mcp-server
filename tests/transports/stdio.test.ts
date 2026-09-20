import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateFleet } from '../../src/simulator/generate.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';

const ENTRY = ['--import', 'tsx', 'src/transports/stdio.ts'];

/** Environment for the child process: what it needs to run, nothing inherited by accident. */
const childEnv = (dbPath: string): Record<string, string> => ({
  PATH: process.env.PATH ?? '',
  FLEET_DB_PATH: dbPath,
});

describe('stdio transport (real child process)', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fleet-stdio-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('speaks MCP over stdin/stdout: handshake, tools, resources and prompts', async () => {
    const dbPath = join(dir, 'seeded.db');
    const db = openDatabase(dbPath);
    seedDatabase(db, generateFleet({ seed: 42, epoch: new Date('2026-01-05T00:00:00.000Z') }));
    db.close();

    const client = new Client({ name: 'stdio-test', version: '0.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ENTRY,
      env: childEnv(dbPath),
      stderr: 'pipe',
    });
    try {
      await client.connect(transport);
      expect(client.getServerVersion()?.name).toBe('fleet-mcp-server');
      expect(client.getInstructions()).toContain('untrusted_text');

      const { tools } = await client.listTools();
      expect(tools).toHaveLength(6);

      const result = await client.callTool({ name: 'list_trucks', arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ count: 12 });

      const { resources } = await client.listResources();
      expect(resources).toHaveLength(20);
      const { resourceTemplates } = await client.listResourceTemplates();
      expect(resourceTemplates).toHaveLength(2);
      const { contents } = await client.readResource({ uri: 'fleet://alerts/open' });
      expect(contents[0]).toMatchObject({
        uri: 'fleet://alerts/open',
        mimeType: 'application/json',
      });

      const { prompts } = await client.listPrompts();
      expect(prompts.map((p) => p.name).sort()).toEqual([
        'daily_fleet_briefing',
        'investigate_temperature_excursion',
      ]);
      const briefing = await client.getPrompt({ name: 'daily_fleet_briefing' });
      expect(briefing.messages).toHaveLength(1);
    } finally {
      await client.close();
    }
  }, 20_000);

  it('exits with a clear message, and no protocol output, when the database is not seeded', async () => {
    const client = new Client({ name: 'stdio-test', version: '0.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ENTRY,
      env: childEnv(join(dir, 'empty.db')),
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    await expect(client.connect(transport)).rejects.toThrow();
    expect(stderr).toContain('npm run seed');
    expect(stderr).not.toMatch(/\bat \S+ \(/);
  }, 20_000);
});
