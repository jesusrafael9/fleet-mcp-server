import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256Hex } from './hashing.js';
import { parseScopes, type Principal, principalOf, type Scope } from './scopes.js';

/**
 * An API token is `fleet_<id>_<secret>`: a public id, used to find the row,
 * and 32 random bytes. Only the SHA-256 of the whole token is stored.
 */
const TOKEN_FORMAT = /^fleet_([0-9a-f]{8})_[A-Za-z0-9_-]{43}$/;
const BEARER = /^Bearer ([\x21-\x7e]{1,200})$/;

export const TOKEN_NAME_FORMAT = /^[A-Za-z0-9._-]{1,40}$/;

export interface ApiTokenRecord {
  /** Public identifier, `tok_<8 hex>`. It is what the audit log shows as the actor. */
  id: string;
  /** Label chosen by the operator, to remember who the token was given to. */
  name: string;
  tokenHash: string;
  scopes: Scope[];
  active: boolean;
  createdAt: string;
}

export interface ApiTokenStore {
  insert(record: ApiTokenRecord): void;
  find(id: string): ApiTokenRecord | undefined;
  list(): ApiTokenRecord[];
  /** Returns false if there is no such token. */
  revoke(id: string): boolean;
}

export interface NewApiToken {
  /** The only moment the token exists in clear: show it once, never store it. */
  token: string;
  record: ApiTokenRecord;
}

export class InvalidTokenNameError extends Error {
  constructor() {
    super('the token name must be 1 to 40 characters: letters, digits, dot, dash or underscore');
    this.name = 'InvalidTokenNameError';
  }
}

export function createApiToken(
  store: ApiTokenStore,
  now: Date,
  name: string,
  scopes: readonly Scope[],
): NewApiToken {
  if (!TOKEN_NAME_FORMAT.test(name)) throw new InvalidTokenNameError();
  const idHex = randomBytes(4).toString('hex');
  const token = `fleet_${idHex}_${randomBytes(32).toString('base64url')}`;
  const record: ApiTokenRecord = {
    id: `tok_${idHex}`,
    name,
    tokenHash: sha256Hex(token),
    scopes: parseScopes(scopes.join(' ')),
    active: true,
    createdAt: now.toISOString(),
  };
  store.insert(record);
  return { token, record };
}

/**
 * Who an `Authorization` header belongs to, or undefined. Every failure looks
 * the same from outside: missing header, wrong scheme, malformed, unknown,
 * wrong secret or revoked token.
 */
export function authenticate(
  store: ApiTokenStore,
  authorization: string | undefined,
): Principal | undefined {
  const token = BEARER.exec(authorization ?? '')?.[1];
  const idHex = token === undefined ? undefined : TOKEN_FORMAT.exec(token)?.[1];
  if (token === undefined || idHex === undefined) return undefined;

  const record = store.find(`tok_${idHex}`);
  if (!record) return undefined;
  const presented = Buffer.from(sha256Hex(token), 'hex');
  const expected = Buffer.from(record.tokenHash, 'hex');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return undefined;
  }
  if (!record.active) return undefined;
  return principalOf(`token:${record.id}`, record.scopes);
}
