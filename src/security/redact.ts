export const REDACTED = '[redacted]';

const MAX_PLAIN_STRING = 64;

export interface RedactionRules {
  /** Argument names the tool declares. Anything else was not expected and is not kept. */
  known: readonly string[];
  /** Declared arguments that carry free text or secrets. */
  sensitive: readonly string[];
}

/**
 * The version of a call's arguments that may be written to the audit log.
 * It works on raw, not yet validated input, so it keeps only what is known to
 * be harmless: short primitive values of declared, non-sensitive arguments.
 * Free text and secrets are replaced by a marker (with the length, which helps
 * an investigation without revealing content); undeclared arguments are counted.
 */
export function redactArgs(args: unknown, rules: RedactionRules): Record<string, unknown> {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return {};

  const redacted: Record<string, unknown> = {};
  let unexpected = 0;
  for (const [key, value] of Object.entries(args)) {
    if (!rules.known.includes(key)) {
      unexpected += 1;
    } else if (rules.sensitive.includes(key)) {
      redacted[key] =
        typeof value === 'string' ? `[redacted: ${String(value.length)} chars]` : REDACTED;
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      redacted[key] = value;
    } else if (typeof value === 'string' && value.length <= MAX_PLAIN_STRING) {
      redacted[key] = value;
    } else {
      redacted[key] = REDACTED;
    }
  }
  if (unexpected > 0) redacted._unexpected_arguments = unexpected;
  return redacted;
}
