import { describe, expect, it } from 'vitest';
import { canonicalJson, hashArgs, sha256Hex } from '../../src/security/hashing.js';

describe('canonicalJson', () => {
  it('does not depend on the order of the keys, at any depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }),
    );
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('keeps the order of arrays and tells values of different types apart', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: '1' }));
  });

  it('treats undefined like a missing key', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });
});

describe('hashArgs', () => {
  it('is a SHA-256 of the canonical arguments', () => {
    expect(hashArgs({ truck_id: 'T-01' })).toBe(sha256Hex('{"truck_id":"T-01"}'));
    expect(hashArgs({ truck_id: 'T-01' })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when any argument changes', () => {
    const base = hashArgs({ route_id: 'R-1', truck_id: 'T-01', driver_id: 'D-01' });
    expect(hashArgs({ route_id: 'R-1', truck_id: 'T-02', driver_id: 'D-01' })).not.toBe(base);
    expect(hashArgs({ route_id: 'R-1', truck_id: 'T-01' })).not.toBe(base);
    expect(hashArgs({ driver_id: 'D-01', truck_id: 'T-01', route_id: 'R-1' })).toBe(base);
  });

  it('leaves the confirmation token out, so a proposal and its confirmation share one hash', () => {
    const args = { alert_id: 'A-001', note: 'checked' };
    expect(hashArgs({ ...args, confirmation_token: 'secret-1' })).toBe(hashArgs(args));
    expect(hashArgs({ ...args, confirmation_token: 'secret-2' })).toBe(hashArgs(args));
  });

  it('accepts anything a client may send as arguments', () => {
    for (const args of [undefined, null, 'text', 7, [1, 2]]) {
      expect(hashArgs(args)).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(hashArgs(undefined)).toBe(hashArgs({}));
  });
});
