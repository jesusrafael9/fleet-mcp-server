import { ConfigError, loadConfig } from '../config.js';
import { formatAuditEntries, parseLimit } from './audit-format.js';
import { SqliteAuditLog } from './audit-log.js';
import { openDatabase } from './database.js';

/** CLI entry point for `npm run audit:tail`: prints the latest audit entries. */
function main(): void {
  const limit = parseLimit(process.argv[2]);
  const config = loadConfig(process.env);
  const db = openDatabase(config.dbPath);
  try {
    console.log(formatAuditEntries(new SqliteAuditLog(db).tail(limit)));
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  // Usage and configuration problems are expected; anything else keeps its stack.
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
