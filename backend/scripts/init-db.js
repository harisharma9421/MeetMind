import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../config/db.js';

const schemaPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/schema.sql');
const sql = fs.readFileSync(schemaPath, 'utf8');

try {
  await pool.query(sql);
  console.log('MeetMind schema is ready.');
} catch (error) {
  console.error('Could not apply the schema. Create the database first, then check DATABASE_URL.');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
