export const AUDIT_OUTCOMES = ['ok', 'denied', 'error', 'confirmation_required'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export interface AuditEntry {
  /** Real (wall-clock) time of the call, ISO 8601 UTC. */
  ts: string;
  /** `stdio` or `token:<token id>`. */
  actor: string;
  /** Tool name, or `resource:<name>` / `prompt:<name>` for the other capabilities. */
  tool: string;
  argsHash: string;
  /** JSON of the arguments after redaction. */
  argsRedacted: string;
  outcome: AuditOutcome;
  durationMs: number;
  requestId: string;
}

export interface StoredAuditEntry extends AuditEntry {
  id: number;
}

/** Append-only record of every call. There is deliberately no update or delete. */
export interface AuditLog {
  record(entry: AuditEntry): void;
  /** The most recent entries, oldest first. */
  tail(limit: number): StoredAuditEntry[];
}
