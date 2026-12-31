import type { Database } from 'better-sqlite3';
import { type Config, ConfigError, loadConfig } from '../config.js';
import { generateFleet } from '../simulator/generate.js';
import { openDatabase } from './database.js';
import { readSeedInfo } from './seed-info.js';
import { seedDatabase } from './seed-world.js';

/**
 * CLI entry point for `npm run seed`: rebuilds the simulated fleet in the
 * database. With `--if-empty` it leaves an already seeded database alone,
 * which is what a container wants on every start.
 */
function main(): void {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--if-empty')) {
    throw new ConfigError('usage: npm run seed [-- --if-empty]');
  }
  const config = loadConfig(process.env);

  const db = openDatabase(config.dbPath);
  try {
    if (args.includes('--if-empty') && readSeedInfo(db)) {
      console.log(`${config.dbPath} is already seeded: left as it is`);
      return;
    }
    seedAndReport(db, config);
  } finally {
    db.close();
  }
}

function seedAndReport(db: Database, config: Config): void {
  const world = generateFleet({ seed: config.seed, epoch: config.epoch });
  seedDatabase(db, world);

  console.log(
    [
      `Seeded ${config.dbPath} (seed ${String(world.seed)}, ${String(world.days)} days from ${world.epoch.slice(0, 10)})`,
      `  trucks: ${String(world.trucks.length)}  drivers: ${String(world.drivers.length)}  routes: ${String(world.routes.length)}`,
      `  deliveries: ${String(world.deliveries.length)}  readings: ${String(world.readings.length)}  alerts: ${String(world.alerts.length)}`,
    ].join('\n'),
  );
}

try {
  main();
} catch (error) {
  // Configuration problems are expected; anything else keeps its stack for debugging.
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
