import { describeQueryContract } from '../domain/query-contract.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { SqliteFleetRepository } from '../../src/store/sqlite-repository.js';

describeQueryContract('SQLite', (world) => {
  const db = openDatabase(':memory:');
  seedDatabase(db, world);
  return new SqliteFleetRepository(db);
});
