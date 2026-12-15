import { query, withTransaction } from '../config/db.js';

const MEETING_COLUMNS = `
  id, user_id, title, meeting_date, audio_url, original_filename, source_type,
  processing_status, processing_error, index_error, consent_acknowledged, created_at, updated_at
`;

export async function createMeeting({ userId, title, meetingDate, participants, transcript, consentAcknowledged }) {
  return withTransaction(async (client) => {
    const hasTranscript = Boolean(transcript);
    const meetingResult = await client.query(
      `INSERT INTO meetings (
         user_id, title, meeting_date, source_type, processing_status, consent_acknowledged
       )
       VALUES ($1, $2, $3, 'text', $4, $5)
       RETURNING ${MEETING_COLUMNS}`,
      [userId, title, meetingDate, hasTranscript ? 'transcribed' : 'draft', consentAcknowledged],
    );
    const meeting = meetingResult.rows[0];

    for (const name of participants) {
      await client.query(
        `INSERT INTO participants (meeting_id, participant_name) VALUES ($1, $2)`,
        [meeting.id, name],
      );
    }

    let savedTranscript = null;
    if (hasTranscript) {
      const transcriptResult = await client.query(
        `INSERT INTO transcripts (meeting_id, transcript_text, edited_by_user)
         VALUES ($1, $2, TRUE)
         RETURNING id, meeting_id, transcript_text, edited_by_user, created_at, updated_at`,
        [meeting.id, transcript],
      );
      savedTranscript = transcriptResult.rows[0];
    }

    return { meeting, transcript: savedTranscript };
  });
}

export async function listMeetings(userId, search) {
  const params = [userId];
  let searchClause = '';
  if (search) {
    params.push(`%${search}%`);
    searchClause = `AND m.title ILIKE $${params.length}`;
  }

  const result = await query(
    `SELECT
       m.id, m.title, m.meeting_date, m.source_type, m.processing_status,
       m.original_filename, m.created_at, m.updated_at,
       COALESCE(
         (SELECT json_agg(p.participant_name ORDER BY p.participant_name)
          FROM participants p WHERE p.meeting_id = m.id),
         '[]'::json
       ) AS participants,
       (SELECT COUNT(*)::int FROM action_items a WHERE a.meeting_id = m.id) AS action_item_count,
       EXISTS(SELECT 1 FROM summaries s WHERE s.meeting_id = m.id) AS has_summary
     FROM meetings m
     WHERE m.user_id = $1
     ${searchClause}
     ORDER BY m.meeting_date DESC, m.created_at DESC`,
    params,
  );
  return result.rows;
}

export async function findOwned(meetingId, userId) {
  const result = await query(
    `SELECT ${MEETING_COLUMNS}
     FROM meetings
     WHERE id = $1 AND user_id = $2`,
    [meetingId, userId],
  );
  return result.rows[0] || null;
}

export async function getParticipants(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, participant_name
     FROM participants
     WHERE meeting_id = $1
     ORDER BY participant_name`,
    [meetingId],
  );
  return result.rows;
}

export async function getTranscript(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, transcript_text, edited_by_user, created_at, updated_at
     FROM transcripts
     WHERE meeting_id = $1`,
    [meetingId],
  );
  return result.rows[0] || null;
}

export async function getSummary(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, short_summary, detailed_summary, discussion_points, decisions,
            problems, future_plans, key_takeaways, ai_generated, user_edited, truncated,
            created_at, updated_at
     FROM summaries
     WHERE meeting_id = $1`,
    [meetingId],
  );
  return result.rows[0] || null;
}

export async function updateMeeting({ meetingId, userId, title, meetingDate, participants }) {
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE meetings
       SET title = $1, meeting_date = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING ${MEETING_COLUMNS}`,
      [title, meetingDate, meetingId, userId],
    );
    if (!updated.rows[0]) return null;
    await client.query(`DELETE FROM participants WHERE meeting_id = $1`, [meetingId]);
    for (const name of participants) {
      await client.query(
        `INSERT INTO participants (meeting_id, participant_name) VALUES ($1, $2)`,
        [meetingId, name],
      );
    }
    return updated.rows[0];
  });
}

export async function attachFile({ meetingId, userId, filename, originalFilename, sourceType, nextStatus }) {
  const result = await query(
    `UPDATE meetings
     SET audio_url = $1,
         original_filename = $2,
         source_type = $3,
         processing_status = $4,
         processing_error = NULL,
         updated_at = NOW()
     WHERE id = $5 AND user_id = $6
     RETURNING ${MEETING_COLUMNS}`,
    [filename, originalFilename, sourceType, nextStatus, meetingId, userId],
  );
  return result.rows[0] || null;
}

export async function markStatus(meetingId, userId, fromStatuses, nextStatus) {
  const result = await query(
    `UPDATE meetings
     SET processing_status = $1, processing_error = NULL, updated_at = NOW()
     WHERE id = $2 AND user_id = $3 AND processing_status = ANY($4::varchar[])
     RETURNING ${MEETING_COLUMNS}`,
    [nextStatus, meetingId, userId, fromStatuses],
  );
  return result.rows[0] || null;
}

export async function finishProcessing(meetingId, status, processingError = null, indexError = null) {
  const result = await query(
    `UPDATE meetings
     SET processing_status = $1,
         processing_error = $2,
         index_error = $3,
         updated_at = NOW()
     WHERE id = $4
     RETURNING ${MEETING_COLUMNS}`,
    [status, processingError, indexError, meetingId],
  );
  return result.rows[0] || null;
}

export async function setIndexError(meetingId, indexError) {
  await query(
    `UPDATE meetings SET index_error = $1, updated_at = NOW() WHERE id = $2`,
    [indexError, meetingId],
  );
}

export async function saveTranscript(meetingId, transcriptText, editedByUser) {
  const result = await query(
    `INSERT INTO transcripts (meeting_id, transcript_text, edited_by_user)
     VALUES ($1, $2, $3)
     ON CONFLICT (meeting_id) DO UPDATE
     SET transcript_text = EXCLUDED.transcript_text,
         edited_by_user = EXCLUDED.edited_by_user,
         updated_at = NOW()
     RETURNING id, meeting_id, transcript_text, edited_by_user, created_at, updated_at`,
    [meetingId, transcriptText, editedByUser],
  );
  return result.rows[0];
}

export async function saveAnalysis(meetingId, analysis, actionItems) {
  return withTransaction(async (client) => {
    const summaryResult = await client.query(
      `INSERT INTO summaries (
         meeting_id, short_summary, detailed_summary, discussion_points, decisions,
         problems, future_plans, key_takeaways, ai_generated, user_edited, truncated
       )
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, TRUE, FALSE, $9)
       ON CONFLICT (meeting_id) DO UPDATE
       SET short_summary = EXCLUDED.short_summary,
           detailed_summary = EXCLUDED.detailed_summary,
           discussion_points = EXCLUDED.discussion_points,
           decisions = EXCLUDED.decisions,
           problems = EXCLUDED.problems,
           future_plans = EXCLUDED.future_plans,
           key_takeaways = EXCLUDED.key_takeaways,
           ai_generated = TRUE,
           user_edited = FALSE,
           truncated = EXCLUDED.truncated,
           updated_at = NOW()
       RETURNING id, meeting_id, short_summary, detailed_summary, discussion_points, decisions,
                 problems, future_plans, key_takeaways, ai_generated, user_edited, truncated,
                 created_at, updated_at`,
      [
        meetingId,
        analysis.shortSummary,
        analysis.detailedSummary,
        JSON.stringify(analysis.discussionPoints),
        JSON.stringify(analysis.decisions),
        JSON.stringify(analysis.problems),
        JSON.stringify(analysis.futurePlans),
        JSON.stringify(analysis.keyTakeaways),
        Boolean(analysis.truncated),
      ],
    );

    await client.query(
      `DELETE FROM action_items WHERE meeting_id = $1 AND ai_generated = TRUE`,
      [meetingId],
    );

    const savedItems = [];
    for (const item of actionItems) {
      const inserted = await client.query(
        `INSERT INTO action_items (
           meeting_id, task_description, assigned_to, deadline, deadline_date, priority, status, ai_generated
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'Pending', TRUE)
         RETURNING id, meeting_id, task_description, assigned_to, deadline, deadline_date,
                   priority, status, ai_generated, created_at, updated_at`,
        [
          meetingId,
          item.taskDescription,
          item.assignedTo,
          item.deadline,
          item.deadlineDate,
          item.priority,
        ],
      );
      savedItems.push(inserted.rows[0]);
    }

    await client.query(
      `UPDATE meetings
       SET processing_status = 'completed', processing_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [meetingId],
    );

    return { summary: summaryResult.rows[0], actionItems: savedItems };
  });
}

export async function updateSummary(meetingId, fields) {
  const result = await query(
    `UPDATE summaries
     SET short_summary = $1,
         detailed_summary = $2,
         discussion_points = $3::jsonb,
         decisions = $4::jsonb,
         problems = $5::jsonb,
         future_plans = $6::jsonb,
         key_takeaways = $7::jsonb,
         user_edited = TRUE,
         updated_at = NOW()
     WHERE meeting_id = $8
     RETURNING id, meeting_id, short_summary, detailed_summary, discussion_points, decisions,
               problems, future_plans, key_takeaways, ai_generated, user_edited, truncated,
               created_at, updated_at`,
    [
      fields.shortSummary,
      fields.detailedSummary,
      JSON.stringify(fields.discussionPoints),
      JSON.stringify(fields.decisions),
      JSON.stringify(fields.problems),
      JSON.stringify(fields.futurePlans),
      JSON.stringify(fields.keyTakeaways),
      meetingId,
    ],
  );
  return result.rows[0] || null;
}

export async function deleteMeeting(meetingId, userId) {
  const result = await query(
    `DELETE FROM meetings WHERE id = $1 AND user_id = $2 RETURNING audio_url`,
    [meetingId, userId],
  );
  return result.rows[0] || null;
}

export async function recoverInterruptedJobs() {
  await query(
    `UPDATE meetings
     SET processing_status = 'failed',
         processing_error = 'Processing stopped because the server restarted. Open the meeting and try again.',
         updated_at = NOW()
     WHERE processing_status IN ('transcribing', 'summarizing')`,
  );
}
