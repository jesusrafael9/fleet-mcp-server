/** Permissions a client can hold. Every capability of the server requires exactly one. */
export const SCOPES = ['fleet:read', 'fleet:write', 'alerts:ack'] as const;
export type Scope = (typeof SCOPES)[number];

/** Who is calling: the label written to the audit log and what it is allowed to do. */
export interface Principal {
  /** `stdio` or `token:<token id>`. Never the token itself. */
  actor: string;
  scopes: ReadonlySet<Scope>;
}

export const STDIO_ACTOR = 'stdio';

/** What a stdio client gets when `FLEET_SCOPES` is not set: read-only. */
export const DEFAULT_STDIO_SCOPES: readonly Scope[] = ['fleet:read'];

export class InvalidScopesError extends Error {
  constructor() {
    super(`scopes must be one or more of: ${SCOPES.join(', ')}`);
    this.name = 'InvalidScopesError';
  }
}

const isScope = (value: string): value is Scope => (SCOPES as readonly string[]).includes(value);

/**
 * Parses a list of scopes separated by spaces or commas. Unknown names are an
 * error, not ignored: a typo must never widen or silently drop a permission.
 */
export function parseScopes(text: string): Scope[] {
  const names = text.split(/[\s,]+/).filter((name) => name !== '');
  if (names.length === 0 || !names.every(isScope)) throw new InvalidScopesError();
  // Keep the canonical order so equal sets always print the same way.
  return SCOPES.filter((scope) => names.includes(scope));
}

export function formatScopes(scopes: Iterable<Scope>): string {
  const held = new Set(scopes);
  return SCOPES.filter((scope) => held.has(scope)).join(' ');
}

export function principalOf(actor: string, scopes: Iterable<Scope>): Principal {
  return { actor, scopes: new Set(scopes) };
}
