import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('falls back to reproducible defaults', () => {
    const config = loadConfig({});
    expect(config.seed).toBe(42);
    expect(config.epoch.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(config.dbPath).toBe('data/fleet.db');
  });

  it('gives a stdio client read-only access unless told otherwise', () => {
    expect(loadConfig({}).scopes).toEqual(['fleet:read']);
    expect(loadConfig({ FLEET_SCOPES: '' }).scopes).toEqual(['fleet:read']);
    expect(loadConfig({ FLEET_SCOPES: 'alerts:ack, fleet:write fleet:read' }).scopes).toEqual([
      'fleet:read',
      'fleet:write',
      'alerts:ack',
    ]);
  });

  it('listens on loopback, port 3400, with a rate limit, unless told otherwise', () => {
    expect(loadConfig({}).http).toEqual({
      host: '127.0.0.1',
      port: 3400,
      rateLimitPerMinute: 120,
      allowedOrigins: [],
    });
    expect(
      loadConfig({
        FLEET_HTTP_HOST: '0.0.0.0',
        FLEET_HTTP_PORT: '8080',
        FLEET_RATE_LIMIT_PER_MINUTE: '30',
        FLEET_HTTP_ALLOWED_ORIGINS: 'https://a.example.test, http://localhost:5173',
      }).http,
    ).toEqual({
      host: '0.0.0.0',
      port: 8080,
      rateLimitPerMinute: 30,
      allowedOrigins: ['https://a.example.test', 'http://localhost:5173'],
    });
  });

  it('rejects HTTP settings that make no sense', () => {
    const cases: [string, string][] = [
      ['FLEET_HTTP_PORT', '70000'],
      ['FLEET_HTTP_PORT', 'http'],
      ['FLEET_HTTP_HOST', 'local host'],
      ['FLEET_HTTP_HOST', 'example.test/path'],
      ['FLEET_RATE_LIMIT_PER_MINUTE', '0'],
      ['FLEET_RATE_LIMIT_PER_MINUTE', '-5'],
      ['FLEET_HTTP_ALLOWED_ORIGINS', '*'],
      ['FLEET_HTTP_ALLOWED_ORIGINS', 'https://a.example.test/path'],
      ['FLEET_HTTP_ALLOWED_ORIGINS', 'ftp://a.example.test'],
    ];
    for (const [name, value] of cases) {
      expect(() => loadConfig({ [name]: value }), `${name}=${value}`).toThrow(
        new RegExp(`^invalid configuration: ${name}$`),
      );
    }
  });

  it('refuses to start with a scope it does not know, naming the variable only', () => {
    for (const FLEET_SCOPES of ['fleet:admin', 'fleet:read,everything', '*']) {
      expect(() => loadConfig({ FLEET_SCOPES })).toThrow(ConfigError);
      expect(() => loadConfig({ FLEET_SCOPES })).toThrow(/^invalid configuration: FLEET_SCOPES$/);
    }
  });

  it('treats empty variables as unset, as they come from .env.example', () => {
    expect(loadConfig({ FLEET_SEED: '', FLEET_EPOCH: '', FLEET_DB_PATH: '' }).seed).toBe(42);
  });

  it('reads seed, epoch and database path from the environment', () => {
    const config = loadConfig({
      FLEET_SEED: '7',
      FLEET_EPOCH: '2026-03-02',
      FLEET_DB_PATH: '/tmp/fleet-test.db',
    });
    expect(config.seed).toBe(7);
    expect(config.epoch.toISOString()).toBe('2026-03-02T00:00:00.000Z');
    expect(config.dbPath).toBe('/tmp/fleet-test.db');
  });

  it('rejects invalid values without echoing them back', () => {
    for (const env of [
      { FLEET_SEED: 'abc' },
      { FLEET_SEED: '-1' },
      { FLEET_SEED: '1.5' },
      { FLEET_EPOCH: '05/01/2026' },
      { FLEET_EPOCH: '2026-02-30' },
      { FLEET_EPOCH: '2026-01-05T10:00:00Z' },
    ]) {
      expect(() => loadConfig(env), JSON.stringify(env)).toThrow(ConfigError);
    }
  });
});
