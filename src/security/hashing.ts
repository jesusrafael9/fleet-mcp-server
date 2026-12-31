import { createHash } from 'node:crypto';

export const sha256Hex = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** JSON with object keys sorted at every level, so equal values always serialise the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
    return `{${entries.join(',')}}`;
  }
  // JSON has no undefined; it only reaches here as a top-level value.
  return value === undefined ? 'null' : JSON.stringify(value);
}

/** The argument that carries a confirmation token; it is a secret and not part of the request itself. */
export const CONFIRMATION_TOKEN_ARG = 'confirmation_token';

/**
 * Fingerprint of the arguments of a call. The confirmation token is left out,
 * so the proposal and its confirmation share one hash: that is what binds a
 * token to its arguments, and what lets the audit log pair both calls.
 */
export function hashArgs(args: unknown): string {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return sha256Hex(canonicalJson(args ?? {}));
  }
  const rest = Object.fromEntries(
    Object.entries(args).filter(([key]) => key !== CONFIRMATION_TOKEN_ARG),
  );
  return sha256Hex(canonicalJson(rest));
}
