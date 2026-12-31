import type { Database } from 'better-sqlite3';
import type { AuditEntry, AuditLog, AuditOutcome, StoredAuditEntry } from '../security/audit.js';

interface AuditRow {
  id: number;
  ts: string;
  actor: string;
  tool: string;
  args_hash: string;
  args_redacted: string;
  outcome: AuditOutcome;
  duration_ms: number;
  request_id: string;
}

/** AuditLog over SQLite. The table rejects updates and deletes with triggers. */
export class SqliteAuditLog implements AuditLog {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  record(entry: AuditEntry): void {
    this.#db
      .prepare(
        `INSERT INTO audit_log
           (ts, actor, tool, args_hash, args_redacted, outcome, duration_ms, request_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.ts,
        entry.actor,
        entry.tool,
        entry.argsHash,
        entry.argsRedacted,
        entry.outcome,
        Math.round(entry.durationMs),
        entry.requestId,
      );
  }

  tail(limit: number): StoredAuditEntry[] {
    return this.#db
      .prepare<[number], AuditRow>('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?')
      .all(limit)
      .reverse()
      .map((row) => ({
        id: row.id,
        ts: row.ts,
        actor: row.actor,
        tool: row.tool,
        argsHash: row.args_hash,
        argsRedacted: row.args_redacted,
        outcome: row.outcome,
        durationMs: row.duration_ms,
        requestId: row.request_id,
      }));
  }
}
