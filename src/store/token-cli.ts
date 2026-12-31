import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from '../config.js';
import {
  type ApiTokenRecord,
  createApiToken,
  InvalidTokenNameError,
} from '../security/api-tokens.js';
import { formatScopes, InvalidScopesError, parseScopes } from '../security/scopes.js';
import { SystemClock } from '../simulator/clock.js';
import { SqliteApiTokenStore } from './api-token-store.js';
import { openDatabase } from './database.js';

const USAGE = [
  'usage:',
  '  npm run token -- create --name <label> --scopes "<fleet:read fleet:write alerts:ack>"',
  '  npm run token -- list',
  '  npm run token -- revoke <token id>',
].join('\n');

class UsageError extends Error {}

function describe(tokens: readonly ApiTokenRecord[]): string {
  if (tokens.length === 0) return 'no API tokens';
  const rows = [
    ['id', 'name', 'active', 'created_at', 'scopes'],
    ...tokens.map((t) => [
      t.id,
      t.name,
      t.active ? 'yes' : 'no',
      t.createdAt,
      formatScopes(t.scopes),
    ]),
  ];
  const widths = rows[0]?.map((_, column) =>
    Math.max(...rows.map((row) => row[column]?.length ?? 0)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths?.[column] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/**
 * CLI entry point for `npm run token`: manages the API tokens of the HTTP
 * transport. A token is printed exactly once, on stdout and alone, so it can
 * be captured by a script; everything else goes to stderr.
 */
function main(): void {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { name: { type: 'string' }, scopes: { type: 'string' } },
  });
  const [command, argument] = positionals;

  const db = openDatabase(loadConfig(process.env).dbPath);
  try {
    const store = new SqliteApiTokenStore(db);
    if (command === 'create' && values.name !== undefined && values.scopes !== undefined) {
      const scopes = parseScopes(values.scopes);
      const { token, record } = createApiToken(store, new SystemClock().now(), values.name, scopes);
      console.error(
        `Created token ${record.id} (${record.name}) with scopes: ${formatScopes(record.scopes)}\n` +
          'The token is shown only now and cannot be recovered; only its hash is stored.',
      );
      console.log(token);
    } else if (command === 'list' && argument === undefined) {
      console.log(describe(store.list()));
    } else if (command === 'revoke' && argument !== undefined) {
      if (!store.revoke(argument)) throw new UsageError(`there is no token with that id`);
      console.error(`Revoked token ${argument}: it stops working on the next request.`);
    } else {
      throw new UsageError(USAGE);
    }
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  // Usage and configuration problems are expected; anything else keeps its stack.
  const expected =
    error instanceof UsageError ||
    error instanceof ConfigError ||
    error instanceof InvalidScopesError ||
    error instanceof InvalidTokenNameError;
  if (expected) {
    console.error(error.message);
    process.exitCode = 1;
  } else if (error instanceof TypeError && 'code' in error) {
    // parseArgs rejects unknown options with a coded TypeError.
    console.error(USAGE);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
