import { ConfigError, loadConfig } from '../config.js';
import { generateFleet } from '../simulator/generate.js';
import { openDatabase } from './database.js';
import { seedDatabase } from './seed-world.js';

/** CLI entry point for `npm run seed`: rebuilds the simulated fleet in the database. */
function main(): void {
  const config = loadConfig(process.env);
  const world = generateFleet({ seed: config.seed, epoch: config.epoch });

  const db = openDatabase(config.dbPath);
  try {
    seedDatabase(db, world);
  } finally {
    db.close();
  }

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
