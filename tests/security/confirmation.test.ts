import { describe, expect, it } from 'vitest';
import {
  completeConfirmation,
  CONFIRMATION_TTL_MS,
  ConfirmationArgsMismatchError,
  ConfirmationExpiredError,
  InvalidConfirmationTokenError,
  issueConfirmation,
  redeemConfirmation,
} from '../../src/security/confirmation.js';
import { hashArgs, sha256Hex } from '../../src/security/hashing.js';
import { SqliteConfirmationStore } from '../../src/store/confirmation-store.js';
import { openDatabase } from '../../src/store/database.js';

const T0 = new Date('2031-07-01T08:00:00.000Z');
const after = (ms: number): Date => new Date(T0.getTime() + ms);

const ARGS = { route_id: 'R-20260108-3', truck_id: 'T-03', driver_id: 'D-08' };
const binding = { actor: 'stdio', tool: 'assign_route', argsHash: hashArgs(ARGS) };

function setup() {
  const db = openDatabase(':memory:');
  const store = new SqliteConfirmationStore(db);
  const issued = issueConfirmation(store, T0, binding);
  const count = (): number =>
    db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM confirmations').get()?.n ?? -1;
  return { db, store, issued, count };
}

describe('issuing a confirmation token', () => {
  it('returns an unguessable token that expires in five minutes', () => {
    const { issued } = setup();
    expect(CONFIRMATION_TTL_MS).toBe(5 * 60_000);
    expect(issued.token).toMatch(/^cfm_[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt).toEqual(after(5 * 60_000));
  });

  it('never issues the same token twice', () => {
    const { store } = setup();
    const tokens = Array.from({ length: 50 }, () => issueConfirmation(store, T0, binding).token);
    expect(new Set(tokens).size).toBe(50);
  });

  it('stores only the hash of the token', () => {
    const { db, issued } = setup();
    const dump = JSON.stringify(db.prepare('SELECT * FROM confirmations').all());
    expect(dump).not.toContain(issued.token);
    expect(dump).toContain(sha256Hex(issued.token));
  });
});

describe('redeeming a confirmation token', () => {
  it('allows the action once, for the same client, tool and arguments', () => {
    const { store, issued } = setup();
    expect(redeemConfirmation(store, after(60_000), issued.token, binding)).toEqual({
      kind: 'execute',
      tokenHash: sha256Hex(issued.token),
    });
  });

  it('rejects a token that does not exist', () => {
    const { store } = setup();
    for (const token of ['cfm_' + 'A'.repeat(43), '', 'undefined']) {
      expect(() => redeemConfirmation(store, T0, token, binding)).toThrow(
        InvalidConfirmationTokenError,
      );
    }
  });

  it('rejects a token once its five minutes have passed', () => {
    const { store, issued } = setup();
    const lastMoment = after(CONFIRMATION_TTL_MS - 1);
    expect(redeemConfirmation(store, lastMoment, issued.token, binding).kind).toBe('execute');
    for (const late of [
      after(CONFIRMATION_TTL_MS),
      after(CONFIRMATION_TTL_MS + 1),
      after(86_400_000),
    ]) {
      expect(() => redeemConfirmation(store, late, issued.token, binding)).toThrow(
        ConfirmationExpiredError,
      );
    }
  });

  it('rejects a token used with arguments other than the ones it was issued for', () => {
    const { store, issued } = setup();
    const variants = [
      { ...ARGS, truck_id: 'T-06' },
      { ...ARGS, driver_id: 'D-10' },
      { ...ARGS, route_id: 'R-20260108-6' },
      { route_id: ARGS.route_id, truck_id: ARGS.truck_id },
      { ...ARGS, extra: true },
    ];
    for (const args of variants) {
      expect(() =>
        redeemConfirmation(store, T0, issued.token, { ...binding, argsHash: hashArgs(args) }),
      ).toThrow(ConfirmationArgsMismatchError);
    }
    // The token itself was not burnt by the failed attempts.
    expect(redeemConfirmation(store, T0, issued.token, binding).kind).toBe('execute');
  });

  it('rejects a token presented by another client or for another tool, without saying why', () => {
    const { store, issued } = setup();
    const others = [
      { ...binding, actor: 'token:tok_other' },
      { ...binding, tool: 'reschedule_delivery' },
    ];
    for (const other of others) {
      expect(() => redeemConfirmation(store, T0, issued.token, other)).toThrow(
        InvalidConfirmationTokenError,
      );
    }
  });

  it('gives every rejection a stable code and a message that says nothing was executed', () => {
    const errors = [
      new InvalidConfirmationTokenError(),
      new ConfirmationExpiredError(),
      new ConfirmationArgsMismatchError(),
    ];
    expect(errors.map((e) => e.code)).toEqual([
      'invalid_confirmation_token',
      'confirmation_expired',
      'confirmation_args_mismatch',
    ]);
    for (const error of errors) expect(error.message).toContain('nothing was executed');
  });
});

describe('a spent confirmation token', () => {
  it('replays the stored result instead of allowing the action again', () => {
    const { store, issued } = setup();
    const first = redeemConfirmation(store, T0, issued.token, binding);
    if (first.kind !== 'execute') throw new Error('expected to execute');
    completeConfirmation(store, T0, first.tokenHash, '{"status":"executed"}');

    for (const when of [T0, after(60_000), after(CONFIRMATION_TTL_MS + 60_000)]) {
      expect(redeemConfirmation(store, when, issued.token, binding)).toEqual({
        kind: 'replay',
        result: '{"status":"executed"}',
      });
    }
  });

  it('still checks who is asking and with which arguments before replaying', () => {
    const { store, issued } = setup();
    completeConfirmation(store, T0, sha256Hex(issued.token), '{"status":"executed"}');
    expect(() =>
      redeemConfirmation(store, T0, issued.token, { ...binding, actor: 'token:tok_other' }),
    ).toThrow(InvalidConfirmationTokenError);
    expect(() =>
      redeemConfirmation(store, T0, issued.token, { ...binding, argsHash: hashArgs({}) }),
    ).toThrow(ConfirmationArgsMismatchError);
  });

  it('cannot be spent twice: the second attempt fails and keeps the first result', () => {
    const { store, issued } = setup();
    const tokenHash = sha256Hex(issued.token);
    completeConfirmation(store, T0, tokenHash, '{"n":1}');
    expect(() => {
      completeConfirmation(store, T0, tokenHash, '{"n":2}');
    }).toThrow(/concurrently/);
    expect(store.find(tokenHash)?.result).toBe('{"n":1}');
  });
});

describe('housekeeping', () => {
  it('forgets unused tokens an hour after they expired, and keeps the used ones', () => {
    const { store, issued, count } = setup();
    const used = issueConfirmation(store, T0, binding);
    completeConfirmation(store, T0, sha256Hex(used.token), '{}');
    expect(count()).toBe(2);

    // Shortly after expiry the token is still known, so a late call is told "expired".
    issueConfirmation(store, after(CONFIRMATION_TTL_MS + 60_000), binding);
    expect(count()).toBe(3);
    expect(() =>
      redeemConfirmation(store, after(CONFIRMATION_TTL_MS + 60_000), issued.token, binding),
    ).toThrow(ConfirmationExpiredError);

    issueConfirmation(store, after(2 * 3_600_000), binding);
    expect(store.find(sha256Hex(issued.token))).toBeUndefined();
    expect(store.find(sha256Hex(used.token))?.result).toBe('{}');
  });
});
