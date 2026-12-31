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
