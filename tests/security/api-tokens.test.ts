import { describe, expect, it } from 'vitest';
import {
  authenticate,
  createApiToken,
  InvalidTokenNameError,
} from '../../src/security/api-tokens.js';
import { sha256Hex } from '../../src/security/hashing.js';
import { InvalidScopesError, type Scope } from '../../src/security/scopes.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { SqliteApiTokenStore } from '../../src/store/api-token-store.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';

const NOW = new Date('2031-07-01T08:00:00.000Z');

function setup(scopes: readonly Scope[] = ['fleet:read', 'alerts:ack']) {
  const db = openDatabase(':memory:');
  const store = new SqliteApiTokenStore(db);
  const created = createApiToken(store, NOW, 'bounded-agent', scopes);
  return { db, store, ...created };
}

describe('creating an API token', () => {
  it('returns the token once and a record with a public id', () => {
    const { token, record } = setup();
    expect(token).toMatch(/^fleet_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    expect(record).toEqual({
      id: `tok_${token.slice(6, 14)}`,
      name: 'bounded-agent',
      tokenHash: sha256Hex(token),
      scopes: ['fleet:read', 'alerts:ack'],
      active: true,
      createdAt: NOW.toISOString(),
    });
  });

  it('stores the hash, never the token', () => {
    const { db, token } = setup();
    const dump = JSON.stringify(db.prepare('SELECT * FROM api_tokens').all());
    expect(dump).toContain(sha256Hex(token));
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(token.slice(15));
  });

  it('never creates the same token twice', () => {
    const { store } = setup();
    const tokens = Array.from({ length: 20 }, (_, i) =>
      createApiToken(store, NOW, `client-${String(i)}`, ['fleet:read']),
    );
    expect(new Set(tokens.map((t) => t.token)).size).toBe(20);
    expect(new Set(tokens.map((t) => t.record.id)).size).toBe(20);
  });

  it('rejects names that are not a short plain label, and scopes it does not know', () => {
    const { store } = setup();
    for (const name of ['', 'two words', 'x'.repeat(41), 'drop;table', '<script>']) {
      expect(() => createApiToken(store, NOW, name, ['fleet:read']), name).toThrow(
        InvalidTokenNameError,
      );
    }
    expect(() => createApiToken(store, NOW, 'ok', [])).toThrow(InvalidScopesError);
    expect(() => createApiToken(store, NOW, 'ok', ['fleet:admin' as Scope])).toThrow(
      InvalidScopesError,
    );
    expect(store.list()).toHaveLength(1);
  });
});

describe('authenticating a request', () => {
  it('accepts the bearer token and returns who it is and what it may do', () => {
    const { store, token, record } = setup();
    const principal = authenticate(store, `Bearer ${token}`);
    expect(principal?.actor).toBe(`token:${record.id}`);
    expect([...(principal?.scopes ?? [])]).toEqual(['fleet:read', 'alerts:ack']);
    // The actor label identifies the token without containing any part of its secret.
    expect(principal?.actor).not.toContain(token.slice(15));
  });

  it('rejects everything else, always in the same way', () => {
    const { store, token } = setup();
    const secret = token.slice(15);
    const flipped = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
    const attempts: (string | undefined)[] = [
      undefined,
      '',
      'Bearer',
      'Bearer ',
      token,
      `bearer ${token}`,
      `Basic ${token}`,
      `Bearer ${token} extra`,
      `Bearer  ${token}`,
      `Bearer ${flipped}`,
      `Bearer fleet_00000000_${secret}`,
      `Bearer ${token.slice(0, 14)}_${'A'.repeat(43)}`,
      `Bearer ${secret}`,
      `Bearer ${sha256Hex(token)}`,
      `Bearer ${'x'.repeat(5000)}`,
      "Bearer ' OR 1=1 --",
    ];
    for (const header of attempts) {
      expect(authenticate(store, header), String(header).slice(0, 40)).toBeUndefined();
    }
  });

  it('stops accepting a token as soon as it is revoked', () => {
    const { store, token, record } = setup();
    expect(authenticate(store, `Bearer ${token}`)).toBeDefined();
    expect(store.revoke(record.id)).toBe(true);
    expect(authenticate(store, `Bearer ${token}`)).toBeUndefined();
    expect(store.find(record.id)?.active).toBe(false);
  });

  it('keeps tokens apart: each one has its own scopes', () => {
    const { store, token } = setup(['fleet:read']);
    const writer = createApiToken(store, NOW, 'dispatcher', ['fleet:read', 'fleet:write']);
    expect([...(authenticate(store, `Bearer ${token}`)?.scopes ?? [])]).toEqual(['fleet:read']);
    expect([...(authenticate(store, `Bearer ${writer.token}`)?.scopes ?? [])]).toEqual([
      'fleet:read',
      'fleet:write',
    ]);
  });
});

describe('the token store', () => {
  it('lists tokens in creation order and reports an unknown id when revoking', () => {
    const { store, record } = setup();
    const later = createApiToken(store, new Date(NOW.getTime() + 1000), 'second', ['fleet:read']);
    expect(store.list().map((t) => t.id)).toEqual([record.id, later.record.id]);
    expect(store.revoke('tok_missing0')).toBe(false);
  });

  it('survives a reseed of the fleet', () => {
    const { db, store, token } = setup();
    seedDatabase(db, generateFleet({ seed: 42, epoch: new Date('2026-01-05T00:00:00.000Z') }));
    expect(authenticate(store, `Bearer ${token}`)).toBeDefined();
  });
});
