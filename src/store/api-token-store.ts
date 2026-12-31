import type { Database } from 'better-sqlite3';
import type { ApiTokenRecord, ApiTokenStore } from '../security/api-tokens.js';
import { formatScopes, parseScopes } from '../security/scopes.js';

interface ApiTokenRow {
  id: string;
  name: string;
  token_hash: string;
  scopes: string;
  active: number;
  created_at: string;
}

const toRecord = (row: ApiTokenRow): ApiTokenRecord => ({
  id: row.id,
  name: row.name,
  tokenHash: row.token_hash,
  scopes: parseScopes(row.scopes),
  active: row.active === 1,
  createdAt: row.created_at,
});

/** ApiTokenStore over SQLite. Tokens are stored as hashes, never in clear. */
export class SqliteApiTokenStore implements ApiTokenStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  insert(record: ApiTokenRecord): void {
    this.#db
      .prepare(
        `INSERT INTO api_tokens (id, name, token_hash, scopes, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.name,
        record.tokenHash,
        formatScopes(record.scopes),
        record.active ? 1 : 0,
        record.createdAt,
      );
  }

  find(id: string): ApiTokenRecord | undefined {
    const row = this.#db
      .prepare<[string], ApiTokenRow>('SELECT * FROM api_tokens WHERE id = ?')
      .get(id);
    return row ? toRecord(row) : undefined;
  }

  list(): ApiTokenRecord[] {
    return this.#db
      .prepare<[], ApiTokenRow>('SELECT * FROM api_tokens ORDER BY created_at, id')
      .all()
      .map(toRecord);
  }

  revoke(id: string): boolean {
    return this.#db.prepare('UPDATE api_tokens SET active = 0 WHERE id = ?').run(id).changes === 1;
  }
}
