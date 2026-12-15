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

  const existingWs = await client.query(
    `SELECT workspace_id FROM workspace_members WHERE user_id = $1 LIMIT 1`,
    [userId],
  );
  let workspaceId = existingWs.rows[0]?.workspace_id;
  if (!workspaceId) {
    const ws = await client.query(
      `INSERT INTO workspaces (name, slug, owner_id)
       VALUES ($1, $2, $3)
       RETURNING id`,
      ['MeetMind Student Workspace', `ws-seed-${userId.slice(0, 8)}`, userId],
    );
    workspaceId = ws.rows[0].id;
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, invited_by)
       VALUES ($1, $2, 'Owner', $2)`,
      [workspaceId, userId],
    );
  }

  const existing = await client.query(
    `SELECT id FROM meetings WHERE workspace_id = $1 AND title = $2`,
    [workspaceId, 'Sprint Planning – Login Module'],
  );

  if (!existing.rows[0]) {
    const meeting = await client.query(
      `INSERT INTO meetings (
         user_id, workspace_id, title, meeting_date, source_type, processing_status, consent_acknowledged, consent_by, consent_recorded_at
       )
       VALUES ($1, $2, $3, DATE '2026-12-02', 'text', 'transcribed', TRUE, $1, NOW())
       RETURNING id`,
      [userId, workspaceId, 'Sprint Planning – Login Module'],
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
