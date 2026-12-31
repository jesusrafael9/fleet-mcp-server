import type { Database } from 'better-sqlite3';
import type { ConfirmationStore, StoredConfirmation } from '../security/confirmation.js';

/** ConfirmationStore over SQLite. Tokens are stored as hashes, never in clear. */
export class SqliteConfirmationStore implements ConfirmationStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  insert(confirmation: StoredConfirmation): void {
    this.#db
      .prepare(
        `INSERT INTO confirmations
           (token_hash, actor, tool, args_hash, created_at, expires_at, executed_at, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        confirmation.tokenHash,
        confirmation.actor,
        confirmation.tool,
        confirmation.argsHash,
        confirmation.createdAt,
        confirmation.expiresAt,
        confirmation.executedAt,
        confirmation.result,
      );
  }

  find(tokenHash: string): StoredConfirmation | undefined {
    return this.#db
      .prepare<[string], StoredConfirmation>(
        `SELECT token_hash AS tokenHash, actor, tool, args_hash AS argsHash,
                created_at AS createdAt, expires_at AS expiresAt,
                executed_at AS executedAt, result
         FROM confirmations WHERE token_hash = ?`,
      )
      .get(tokenHash);
  }

  complete(tokenHash: string, executedAt: string, result: string): boolean {
    // The condition makes spending atomic: of two concurrent calls, one changes the row.
    const { changes } = this.#db
      .prepare(
        `UPDATE confirmations SET executed_at = ?, result = ?
         WHERE token_hash = ? AND executed_at IS NULL`,
      )
      .run(executedAt, result, tokenHash);
    return changes === 1;
  }

  deleteExpired(before: string): number {
    return this.#db
      .prepare('DELETE FROM confirmations WHERE executed_at IS NULL AND expires_at <= ?')
      .run(before).changes;
  }
}
