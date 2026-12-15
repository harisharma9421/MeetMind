import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';

const transcriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../database/sample_meeting.txt',
);
const transcript = fs.readFileSync(transcriptPath, 'utf8').trim();
const email = 'student@meetmind.test';
const password = 'MeetMind123';

const client = await pool.connect();

try {
  await client.query('BEGIN');
  const passwordHash = await bcrypt.hash(password, 10);
  const userResult = await client.query(
    `INSERT INTO users (name, email, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    ['MeetMind Student', email, passwordHash],
  );
  const userId = userResult.rows[0].id;

  const existing = await client.query(
    `SELECT id FROM meetings WHERE user_id = $1 AND title = $2`,
    [userId, 'Sprint Planning – Login Module'],
  );

  if (!existing.rows[0]) {
    const meeting = await client.query(
      `INSERT INTO meetings (
         user_id, title, meeting_date, source_type, processing_status, consent_acknowledged
       )
       VALUES ($1, $2, DATE '2026-12-02', 'text', 'transcribed', TRUE)
       RETURNING id`,
      [userId, 'Sprint Planning – Login Module'],
    );
    const meetingId = meeting.rows[0].id;
    for (const name of ['Priya', 'Amit', 'Rahul']) {
      await client.query(
        `INSERT INTO participants (meeting_id, participant_name) VALUES ($1, $2)`,
        [meetingId, name],
      );
    }
    await client.query(
      `INSERT INTO transcripts (meeting_id, transcript_text, edited_by_user)
       VALUES ($1, $2, FALSE)`,
      [meetingId, transcript],
    );
    console.log('Sample meeting inserted. Generate the summary from the meeting page.');
  } else {
    console.log('Sample meeting already exists.');
  }

  await client.query('COMMIT');
  console.log(`Sign in with ${email} / ${password}`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Seed failed. Apply the schema before seeding.');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
