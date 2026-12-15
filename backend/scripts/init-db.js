import 'dotenv/config';
import { pool } from '../config/db.js';
import { runMigrations } from './migrate.js';

try {
  const result = await runMigrations(pool);
  console.log(
    result.applied.length
      ? `MeetMind schema ready. Applied: ${result.applied.join(', ')}`
      : `MeetMind schema is up to date (${result.total} migrations).`,
  );
} catch (error) {
  console.error('Could not apply migrations. Create the database first, then check DATABASE_URL.');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
