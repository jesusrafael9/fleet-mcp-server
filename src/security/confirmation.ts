import { randomBytes } from 'node:crypto';
import { DomainError } from '../domain/errors.js';
import { sha256Hex } from './hashing.js';

export const CONFIRMATION_TTL_MS = 5 * 60_000;

/** Expired, unused tokens are kept for a while so that a late call is told "expired", not "invalid". */
const PURGE_AFTER_MS = 60 * 60_000;

const TOKEN_PREFIX = 'cfm_';

/** What a token is bound to. A token only works for the same client, tool and arguments. */
export interface ConfirmationBinding {
  actor: string;
  tool: string;
  argsHash: string;
}

export interface StoredConfirmation extends ConfirmationBinding {
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  /** Set, together with `result`, once the action has run. */
  executedAt: string | null;
  result: string | null;
}

export interface ConfirmationStore {
  insert(confirmation: StoredConfirmation): void;
  find(tokenHash: string): StoredConfirmation | undefined;
  /**
   * Marks a token as used and keeps the result of its action. Returns false
   * if the token had already been used: the caller must then not act.
   */
  complete(tokenHash: string, executedAt: string, result: string): boolean;
  /** Forgets unused tokens that expired at or before `before`. Returns how many. */
  deleteExpired(before: string): number;
}

export class InvalidConfirmationTokenError extends DomainError {
  readonly code = 'invalid_confirmation_token';

  constructor() {
    super('the confirmation token is not valid for this call; nothing was executed');
  }
}

export class ConfirmationExpiredError extends DomainError {
  readonly code = 'confirmation_expired';

  constructor() {
    super(
      'the confirmation token has expired; nothing was executed. Call again without a token to get a new summary',
    );
  }
}

export class ConfirmationArgsMismatchError extends DomainError {
  readonly code = 'confirmation_args_mismatch';

  constructor() {
    super(
      'the arguments differ from the ones this token was issued for; nothing was executed. Call again without a token to get a new summary',
    );
  }
}

export interface IssuedConfirmation {
  /** Shown once to the client. Only its hash is stored. */
  token: string;
  expiresAt: Date;
}

/** Creates a single-use token bound to one client, tool and set of arguments. */
export function issueConfirmation(
  store: ConfirmationStore,
  now: Date,
  binding: ConfirmationBinding,
): IssuedConfirmation {
  store.deleteExpired(new Date(now.getTime() - PURGE_AFTER_MS).toISOString());
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  store.insert({
    ...binding,
    tokenHash: sha256Hex(token),
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    executedAt: null,
    result: null,
  });
  return { token, expiresAt };
}

export type Redemption =
  /** The token is good and unused: run the action, then call `completeConfirmation`. */
  | { kind: 'execute'; tokenHash: string }
  /** The token was already used: return what it produced then, and do nothing. */
  | { kind: 'replay'; result: string };

/**
 * Decides what a call that carries a token may do. Every rejection means
 * nothing is executed.
 *
 * - Unknown token, or one issued to another client or for another tool: invalid.
 *   The answer is the same in the three cases, so it reveals nothing.
 * - Same token, different arguments: mismatch. What the user approved is the
 *   summary of the original arguments, not these.
 * - Already used: replay of the stored result, so a retry never acts twice.
 * - Not used and past its expiry: expired.
 */
export function redeemConfirmation(
  store: ConfirmationStore,
  now: Date,
  token: string,
  binding: ConfirmationBinding,
): Redemption {
  const tokenHash = sha256Hex(token);
  const stored = store.find(tokenHash);
  if (!stored || stored.actor !== binding.actor || stored.tool !== binding.tool) {
    throw new InvalidConfirmationTokenError();
  }
  if (stored.argsHash !== binding.argsHash) throw new ConfirmationArgsMismatchError();
  if (stored.result !== null) return { kind: 'replay', result: stored.result };
  if (now.getTime() >= Date.parse(stored.expiresAt)) throw new ConfirmationExpiredError();
  return { kind: 'execute', tokenHash };
}

/** Spends the token. Throws if someone else spent it first, which undoes the caller's transaction. */
export function completeConfirmation(
  store: ConfirmationStore,
  now: Date,
  tokenHash: string,
  result: string,
): void {
  if (!store.complete(tokenHash, now.toISOString(), result)) {
    throw new Error('confirmation token was used concurrently');
  }
}
