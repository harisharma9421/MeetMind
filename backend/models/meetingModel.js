import { createHash } from 'crypto';
import { query, withTransaction } from '../config/db.js';

const MEETING_COLUMNS = `
  id, user_id, workspace_id, project_id, title, meeting_date, audio_url, original_filename, source_type,
  processing_status, processing_error, index_error, consent_acknowledged, language, duration_seconds,
  diarization_mode, expected_speakers, min_speakers, max_speakers, diarization_status, diarization_error, speaker_count_raw,
  created_at, updated_at
`;

export async function createMeeting({ userId, workspaceId, projectId = null, title, meetingDate, participants, transcript, consentAcknowledged }) {
  return withTransaction(async (client) => {
    const hasTranscript = Boolean(transcript);
    const meetingResult = await client.query(
      `INSERT INTO meetings (
         user_id, workspace_id, project_id, title, meeting_date, source_type, processing_status,
         consent_acknowledged, consent_by, consent_recorded_at
       )
       VALUES ($1, $2, $3, $4, $5, 'text', $6, $7, $1, NOW())
       RETURNING ${MEETING_COLUMNS}`,
      [userId, workspaceId, projectId, title, meetingDate, hasTranscript ? 'transcribed' : 'draft', consentAcknowledged],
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

export async function listMeetings(workspaceId, { search = '', projectId = null, status = null } = {}) {
  const params = [workspaceId];
  const clauses = ['m.workspace_id = $1'];
  if (search) {
    params.push(`%${search}%`);
    clauses.push(`m.title ILIKE $${params.length}`);
  }
  if (projectId) {
    params.push(projectId);
    clauses.push(`m.project_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    clauses.push(`m.processing_status = $${params.length}`);
  }

  const result = await query(
    `SELECT
       m.id, m.user_id, m.workspace_id, m.project_id, m.title, m.meeting_date, m.source_type,
       m.processing_status, m.original_filename, m.language, m.duration_seconds, m.created_at, m.updated_at,
       p_proj.name AS project_name,
       COALESCE(
         (SELECT json_agg(p.participant_name ORDER BY p.participant_name)
          FROM participants p WHERE p.meeting_id = m.id),
         '[]'::json
       ) AS participants,
       (SELECT COUNT(*)::int FROM action_items a WHERE a.meeting_id = m.id AND a.approval_status = 'approved') AS action_item_count,
       EXISTS(SELECT 1 FROM summaries s WHERE s.meeting_id = m.id AND s.is_current = TRUE) AS has_summary
     FROM meetings m
     LEFT JOIN projects p_proj ON p_proj.id = m.project_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY m.meeting_date DESC, m.created_at DESC`,
    params,
  );
  return result.rows;
}

export async function findAccessible(meetingId, workspaceId, userId) {
  const result = await query(
    `SELECT ${MEETING_COLUMNS}
     FROM meetings
     WHERE id = $1
       AND (
         workspace_id = $2
         OR EXISTS (SELECT 1 FROM meeting_shares ms WHERE ms.meeting_id = meetings.id AND ms.shared_with_user_id = $3)
       )`,
    [meetingId, workspaceId, userId],
  );
  return result.rows[0] || null;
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
    `SELECT id, meeting_id, version, prompt_version, model_name, approval_status, approved_by, approved_at,
            short_summary, detailed_summary, executive_summary, discussion_points, decisions,
            problems, future_plans, key_takeaways, topics, chapters, open_questions, commitments,
            follow_ups, agenda_coverage, suggested_action_items, ai_generated, user_edited, truncated, is_current,
            created_at, updated_at
     FROM summaries
     WHERE meeting_id = $1 AND is_current = TRUE`,
    [meetingId],
  );
  return result.rows[0] || null;
}

export async function updateMeeting({ meetingId, workspaceId, title, meetingDate, projectId = undefined, participants }) {
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE meetings
       SET title = $1,
           meeting_date = $2,
           project_id = CASE WHEN $5::boolean THEN $6 ELSE project_id END,
           updated_at = NOW()
       WHERE id = $3 AND workspace_id = $4
       RETURNING ${MEETING_COLUMNS}`,
      [title, meetingDate, meetingId, workspaceId, projectId !== undefined, projectId ?? null],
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

export async function attachFile({ meetingId, workspaceId, filename, originalFilename, sourceType, nextStatus }) {
  const result = await query(
    `UPDATE meetings
     SET audio_url = $1,
         original_filename = $2,
         source_type = $3,
         processing_status = $4,
         processing_error = NULL,
         updated_at = NOW()
     WHERE id = $5 AND workspace_id = $6
     RETURNING ${MEETING_COLUMNS}`,
    [filename, originalFilename, sourceType, nextStatus, meetingId, workspaceId],
  );
  return result.rows[0] || null;
}

export async function markStatus(meetingId, workspaceId, fromStatuses, nextStatus) {
  const result = await query(
    `UPDATE meetings
     SET processing_status = $1, processing_error = NULL, updated_at = NOW()
     WHERE id = $2 AND workspace_id = $3 AND processing_status = ANY($4::varchar[])
     RETURNING ${MEETING_COLUMNS}`,
    [nextStatus, meetingId, workspaceId, fromStatuses],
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

function buildSuggestionKey(taskText) {
  const normalized = String(taskText || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

function findBestSupportingSegment(segments, taskText, assignedTo) {
  if (!Array.isArray(segments) || !segments.length) return null;
  const words = String(taskText || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
  const owner = assignedTo && assignedTo !== 'Not specified' ? assignedTo.toLowerCase() : '';
  let best = null;
  let bestScore = 0;

  for (const seg of segments) {
    const segText = String(seg.text || '').toLowerCase();
    let score = 0;
    for (const w of words) {
      if (segText.includes(w)) score += 1;
    }
    if (owner && segText.includes(owner)) score += 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = seg;
    }
  }
  return bestScore >= 1.5 ? best : null;
}

export async function saveAnalysis(meetingId, analysis, actionItems) {
  return withTransaction(async (client) => {
    const meetingRow = await client.query(`SELECT workspace_id FROM meetings WHERE id = $1`, [meetingId]);
    const workspaceId = meetingRow.rows[0]?.workspace_id || null;

    const segRes = await client.query(
      `SELECT id, start_ms, text FROM transcript_segments WHERE meeting_id = $1 ORDER BY segment_index ASC`,
      [meetingId],
    );
    const segments = segRes.rows || [];

    const enrichedSuggestions = (actionItems || [])
      .map((item) => {
        const taskDesc = String(item.taskDescription || item.task || '').trim();
        if (!taskDesc) return null;
        const suggestionKey = buildSuggestionKey(taskDesc);
        const match = findBestSupportingSegment(segments, taskDesc, item.assignedTo);
        return {
          suggestionKey,
          title: taskDesc.slice(0, 160),
          taskDescription: taskDesc,
          assignedTo: item.assignedTo || 'Not specified',
          deadline: item.deadline || 'Not specified',
          deadlineDate: item.deadlineDate || null,
          priority: item.priority || 'Not specified',
          evidenceSegmentIds: match ? [match.id] : [],
          evidenceQuote: match ? match.text : null,
          startMs: match ? match.start_ms : null,
        };
      })
      .filter(Boolean);

    const verRes = await client.query(
      `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM summaries WHERE meeting_id = $1`,
      [meetingId],
    );
    const nextVersion = (verRes.rows[0]?.max_ver || 0) + 1;

    await client.query(
      `UPDATE summaries SET is_current = FALSE WHERE meeting_id = $1 AND is_current = TRUE`,
      [meetingId],
    );

    const summaryResult = await client.query(
      `INSERT INTO summaries (
         meeting_id, version, prompt_version, model_name, approval_status,
         short_summary, detailed_summary, executive_summary, discussion_points, decisions,
         problems, future_plans, key_takeaways, topics, chapters, open_questions, commitments,
         follow_ups, agenda_coverage, suggested_action_items, ai_generated, user_edited, truncated, is_current
       )
       VALUES (
         $1, $2, $3, $4, 'pending_review',
         $5, $6, $7, $8::jsonb, $9::jsonb,
         $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb,
         $17::jsonb, $18::jsonb, $19::jsonb, TRUE, FALSE, $20, TRUE
       )
       RETURNING id, meeting_id, version, prompt_version, model_name, approval_status,
                 short_summary, detailed_summary, executive_summary, discussion_points, decisions,
                 problems, future_plans, key_takeaways, topics, chapters, open_questions, commitments,
                 follow_ups, agenda_coverage, suggested_action_items, ai_generated, user_edited, truncated, is_current,
                 created_at, updated_at`,
      [
        meetingId,
        nextVersion,
        analysis.promptVersion || 'v1',
        analysis.modelName || null,
        analysis.shortSummary,
        analysis.detailedSummary,
        analysis.executiveSummary || analysis.shortSummary,
        JSON.stringify(analysis.discussionPoints),
        JSON.stringify(analysis.decisions),
        JSON.stringify(analysis.problems),
        JSON.stringify(analysis.futurePlans),
        JSON.stringify(analysis.keyTakeaways),
        JSON.stringify(analysis.topics || []),
        JSON.stringify(analysis.chapters || []),
        JSON.stringify(analysis.openQuestions || []),
        JSON.stringify(analysis.commitments || []),
        JSON.stringify(analysis.followUps || []),
        JSON.stringify(analysis.agendaCoverage || []),
        JSON.stringify(enrichedSuggestions),
        Boolean(analysis.truncated),
      ],
    );

    // Replace only unreviewed AI suggestions; never overwrite or duplicate drafts, approved tasks, or rejected discards.
    await client.query(
      `DELETE FROM action_items WHERE meeting_id = $1 AND ai_generated = TRUE AND approval_status = 'suggested'`,
      [meetingId],
    );

    const savedSuggestions = [];
    for (const item of enrichedSuggestions) {
      const inserted = await client.query(
        `INSERT INTO action_items (
           meeting_id, workspace_id, title, task_description, assigned_to, deadline, deadline_date,
           priority, status, ai_generated, approval_status, suggestion_key,
           evidence_segment_ids, evidence_quote, start_ms
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'backlog', TRUE, 'suggested', $9, $10::uuid[], $11, $12)
         ON CONFLICT (meeting_id, suggestion_key) WHERE suggestion_key IS NOT NULL DO NOTHING
         RETURNING id, meeting_id, workspace_id, title, task_description, assigned_to, deadline, deadline_date,
                   priority, status, ai_generated, approval_status, suggestion_key,
                   evidence_segment_ids, evidence_quote, start_ms, created_at, updated_at`,
        [
          meetingId,
          workspaceId,
          item.title,
          item.taskDescription,
          item.assignedTo,
          item.deadline,
          item.deadlineDate,
          item.priority,
          item.suggestionKey,
          item.evidenceSegmentIds,
          item.evidenceQuote,
          item.startMs,
        ],
      );
      if (inserted.rows[0]) {
        savedSuggestions.push(inserted.rows[0]);
      }
    }

    await client.query(
      `UPDATE meetings
       SET processing_status = 'completed', processing_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [meetingId],
    );

    return { summary: summaryResult.rows[0], actionItems: savedSuggestions };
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
     WHERE meeting_id = $8 AND is_current = TRUE
     RETURNING id, meeting_id, version, approval_status, short_summary, detailed_summary, discussion_points, decisions,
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

export async function deleteMeeting(meetingId, workspaceId) {
  const result = await query(
    `DELETE FROM meetings WHERE id = $1 AND workspace_id = $2 RETURNING audio_url, user_id`,
    [meetingId, workspaceId],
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

const SPEAKER_COLORS = ['#4F46E5', '#059669', '#D97706', '#0EA5E9', '#E11D48', '#7C3AED'];

export async function saveRecordingMetadata({
  meetingId,
  storageKey,
  originalFilename,
  mimeType = null,
  sizeBytes = null,
  durationSeconds = null,
  sampleRate = null,
  channels = null,
  codec = null,
  sha256 = null,
}) {
  const result = await query(
    `INSERT INTO recordings (
       meeting_id, storage_key, original_filename, mime_type, size_bytes,
       duration_seconds, sample_rate, channels, codec, sha256
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, meeting_id, storage_key, original_filename, mime_type, size_bytes,
               duration_seconds, sample_rate, channels, codec, created_at`,
    [
      meetingId,
      storageKey,
      originalFilename,
      mimeType,
      sizeBytes,
      durationSeconds !== null ? Math.round(durationSeconds) : null,
      sampleRate,
      channels,
      codec,
      sha256,
    ],
  );
  return result.rows[0];
}

export async function listSpeakers(meetingId) {
  const result = await query(
    `SELECT id, meeting_id, speaker_key, display_name, participant_id, color, created_at, updated_at
     FROM speakers
     WHERE meeting_id = $1
     ORDER BY speaker_key ASC`,
    [meetingId],
  );
  return result.rows;
}

export async function listSegments(meetingId) {
  const result = await query(
    `SELECT ts.id, ts.meeting_id, ts.speaker_id, s.speaker_key,
            s.display_name AS speaker_label, s.color AS speaker_color,
            ts.segment_index, ts.start_ms, ts.end_ms,
            ROUND((ts.start_ms / 1000.0)::numeric, 3)::double precision AS start_time,
            ROUND((ts.end_ms / 1000.0)::numeric, 3)::double precision AS end_time,
            ts.text, ts.confidence, ts.language, ts.edited_by_user, ts.created_at, ts.updated_at
     FROM transcript_segments ts
     LEFT JOIN speakers s ON s.id = ts.speaker_id
     WHERE ts.meeting_id = $1
     ORDER BY ts.segment_index ASC, ts.start_ms ASC`,
    [meetingId],
  );
  return result.rows;
}

export async function saveTranscriptSegments(meetingId, { segments = [], language = null, durationSeconds = null } = {}) {
  return withTransaction(async (client) => {
    const existingSpeakersRes = await client.query(
      `SELECT id, speaker_key, display_name FROM speakers WHERE meeting_id = $1`,
      [meetingId],
    );
    const speakerByKey = new Map(existingSpeakersRes.rows.map((r) => [r.speaker_key, r]));

    for (const seg of segments) {
      const key = seg.speakerKey ? String(seg.speakerKey).trim() : '';
      if (!key || speakerByKey.has(key)) continue;
      const color = SPEAKER_COLORS[speakerByKey.size % SPEAKER_COLORS.length];
      const displayName = String(seg.speakerLabel || key).trim().slice(0, 120);
      const inserted = await client.query(
        `INSERT INTO speakers (meeting_id, speaker_key, display_name, color)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (meeting_id, speaker_key) DO UPDATE SET updated_at = NOW()
         RETURNING id, speaker_key, display_name`,
        [meetingId, key, displayName, color],
      );
      speakerByKey.set(key, inserted.rows[0]);
    }

    await client.query(`DELETE FROM transcript_segments WHERE meeting_id = $1`, [meetingId]);

    for (let idx = 0; idx < segments.length; idx += 1) {
      const seg = segments[idx];
      const speakerId = seg.speakerKey && speakerByKey.has(seg.speakerKey)
        ? speakerByKey.get(seg.speakerKey).id
        : null;
      const startMs = Math.max(0, Math.round(Number(seg.startTime ?? seg.startMs / 1000 ?? 0) * 1000));
      const endMs = Math.max(startMs + 50, Math.round(Number(seg.endTime ?? seg.endMs / 1000 ?? 0) * 1000));
      await client.query(
        `INSERT INTO transcript_segments (
           meeting_id, speaker_id, segment_index, start_ms, end_ms, text, confidence, language, edited_by_user
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE)`,
        [
          meetingId,
          speakerId,
          idx,
          startMs,
          endMs,
          String(seg.text || '').trim(),
          seg.confidence ?? null,
          seg.language || language || null,
        ],
      );
    }

    if (language || durationSeconds !== null) {
      await client.query(
        `UPDATE meetings
         SET language = COALESCE($1, language),
             duration_seconds = COALESCE($2, duration_seconds),
             updated_at = NOW()
         WHERE id = $3`,
        [language || null, durationSeconds !== null ? Math.round(durationSeconds) : null, meetingId],
      );
    }
  });
}

export async function renameSpeaker(meetingId, speakerId, displayName) {
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE speakers
       SET display_name = $1, updated_at = NOW()
       WHERE id = $2 AND meeting_id = $3
       RETURNING id, meeting_id, speaker_key, display_name, color, updated_at`,
      [displayName, speakerId, meetingId],
    );
    if (!updated.rows[0]) return null;

    await syncFullTranscriptFromSegments(client, meetingId);
    return updated.rows[0];
  });
}

export async function updateSegment(meetingId, segmentId, { text, speakerId }) {
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE transcript_segments
       SET text = COALESCE($1, text),
           speaker_id = CASE WHEN $2::boolean THEN $3 ELSE speaker_id END,
           edited_by_user = TRUE,
           updated_at = NOW()
       WHERE id = $4 AND meeting_id = $5
       RETURNING id, meeting_id, speaker_id, segment_index, start_ms, end_ms, text, language, edited_by_user, updated_at`,
      [text ?? null, speakerId !== undefined, speakerId ?? null, segmentId, meetingId],
    );
    if (!updated.rows[0]) return null;
    await syncFullTranscriptFromSegments(client, meetingId);
    return updated.rows[0];
  });
}

async function syncFullTranscriptFromSegments(client, meetingId) {
  const segs = await client.query(
    `SELECT ts.text, s.display_name
     FROM transcript_segments ts
     LEFT JOIN speakers s ON s.id = ts.speaker_id
     WHERE ts.meeting_id = $1
     ORDER BY ts.segment_index ASC, ts.start_ms ASC`,
    [meetingId],
  );
  if (!segs.rows.length) return;
  const fullText = segs.rows
    .map((r) => (r.display_name ? `${r.display_name}: ${r.text}` : r.text))
    .join('\n');
  await client.query(
    `INSERT INTO transcripts (meeting_id, transcript_text, edited_by_user)
     VALUES ($1, $2, TRUE)
     ON CONFLICT (meeting_id) DO UPDATE
     SET transcript_text = EXCLUDED.transcript_text,
         edited_by_user = TRUE,
         updated_at = NOW()`,
    [meetingId, fullText],
  );
}

export async function updateDiarizationState(
  meetingId,
  {
    speakerMode = undefined,
    expectedSpeakers = undefined,
    minSpeakers = undefined,
    maxSpeakers = undefined,
    status = undefined,
    error = undefined,
    speakerCountRaw = undefined,
  } = {},
) {
  const result = await query(
    `UPDATE meetings
     SET diarization_mode = COALESCE($1, diarization_mode),
         expected_speakers = CASE WHEN $2::boolean THEN $3 ELSE expected_speakers END,
         min_speakers = CASE WHEN $4::boolean THEN $5 ELSE min_speakers END,
         max_speakers = CASE WHEN $6::boolean THEN $7 ELSE max_speakers END,
         diarization_status = COALESCE($8, diarization_status),
         diarization_error = CASE WHEN $9::boolean THEN $10 ELSE diarization_error END,
         speaker_count_raw = COALESCE($11, speaker_count_raw),
         updated_at = NOW()
     WHERE id = $12
     RETURNING ${MEETING_COLUMNS}`,
    [
      speakerMode ?? null,
      expectedSpeakers !== undefined,
      expectedSpeakers ?? null,
      minSpeakers !== undefined,
      minSpeakers ?? null,
      maxSpeakers !== undefined,
      maxSpeakers ?? null,
      status ?? null,
      error !== undefined,
      error ?? null,
      speakerCountRaw ?? null,
      meetingId,
    ],
  );
  return result.rows[0] || null;
}

export async function applySpeakerTurns(meetingId, turns = [], meta = {}) {
  if (!Array.isArray(turns) || !turns.length) {
    return { updatedCount: 0, speakerCount: 0 };
  }
  return withTransaction(async (client) => {
    const segRes = await client.query(
      `SELECT id, start_ms, end_ms FROM transcript_segments WHERE meeting_id = $1 ORDER BY segment_index ASC, start_ms ASC`,
      [meetingId],
    );
    if (!segRes.rows.length) {
      return { updatedCount: 0, speakerCount: 0 };
    }

    const existingSpeakers = await client.query(
      `SELECT id, speaker_key, display_name FROM speakers WHERE meeting_id = $1`,
      [meetingId],
    );
    const speakerByKey = new Map(existingSpeakers.rows.map((r) => [r.speaker_key, r]));

    for (const turn of turns) {
      const key = String(turn.speakerKey || '').trim();
      if (!key || speakerByKey.has(key)) continue;
      const color = SPEAKER_COLORS[speakerByKey.size % SPEAKER_COLORS.length];
      const displayName = String(turn.speakerLabel || key).trim().slice(0, 120);
      const inserted = await client.query(
        `INSERT INTO speakers (meeting_id, speaker_key, display_name, color)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (meeting_id, speaker_key) DO UPDATE SET updated_at = NOW()
         RETURNING id, speaker_key, display_name`,
        [meetingId, key, displayName, color],
      );
      speakerByKey.set(key, inserted.rows[0]);
    }

    const normalizedTurns = turns.map((t) => ({
      speakerKey: String(t.speakerKey || '').trim(),
      startMs: Math.round(Number(t.startTime || 0) * 1000),
      endMs: Math.round(Number(t.endTime || 0) * 1000),
    }));

    let updatedCount = 0;
    for (const seg of segRes.rows) {
      // Accumulate total overlapping ms per speaker across all turns within the segment
      const overlapByKey = new Map();
      for (const turn of normalizedTurns) {
        const overlap = Math.min(seg.end_ms, turn.endMs) - Math.max(seg.start_ms, turn.startMs);
        if (overlap > 0 && turn.speakerKey) {
          overlapByKey.set(turn.speakerKey, (overlapByKey.get(turn.speakerKey) || 0) + overlap);
        }
      }

      let bestKey = null;
      let bestOverlap = 0;
      for (const [key, totalOv] of overlapByKey.entries()) {
        if (totalOv > bestOverlap) {
          bestOverlap = totalOv;
          bestKey = key;
        }
      }

      if (!bestKey && normalizedTurns.length) {
        const mid = (seg.start_ms + seg.end_ms) / 2;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const turn of normalizedTurns) {
          const turnMid = (turn.startMs + turn.endMs) / 2;
          const dist = Math.abs(turnMid - mid);
          if (dist < bestDist) {
            bestDist = dist;
            bestKey = turn.speakerKey;
          }
        }
      }

      const speakerId = bestKey && speakerByKey.has(bestKey) ? speakerByKey.get(bestKey).id : null;
      if (speakerId) {
        await client.query(
          `UPDATE transcript_segments SET speaker_id = $1, updated_at = NOW() WHERE id = $2`,
          [speakerId, seg.id],
        );
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      await client.query(
        `DELETE FROM speakers s
         WHERE s.meeting_id = $1
           AND NOT EXISTS (SELECT 1 FROM transcript_segments ts WHERE ts.speaker_id = s.id)`,
        [meetingId],
      );
      await syncFullTranscriptFromSegments(client, meetingId);
    }

    const finalCountRes = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM speakers WHERE meeting_id = $1`,
      [meetingId],
    );
    const finalSpeakerCount = finalCountRes.rows[0]?.cnt ?? 0;

    if (meta.status || meta.speakerCountRaw !== undefined) {
      await client.query(
        `UPDATE meetings
         SET diarization_status = COALESCE($1, diarization_status),
             diarization_error = CASE WHEN $2::boolean THEN $3 ELSE diarization_error END,
             speaker_count_raw = COALESCE($4, speaker_count_raw),
             updated_at = NOW()
         WHERE id = $5`,
        [
          meta.status ?? null,
          meta.error !== undefined,
          meta.error ?? null,
          meta.speakerCountRaw ?? null,
          meetingId,
        ],
      );
    }

    return { updatedCount, speakerCount: finalSpeakerCount };
  });
}

export async function mergeSpeakers(meetingId, { sourceSpeakerIds = [], targetSpeakerId }) {
  return withTransaction(async (client) => {
    const targetRes = await client.query(
      `SELECT id, meeting_id, speaker_key, display_name, color
       FROM speakers
       WHERE id = $1 AND meeting_id = $2`,
      [targetSpeakerId, meetingId],
    );
    if (!targetRes.rows[0]) return null;

    const cleanSources = [...new Set(sourceSpeakerIds)].filter((id) => id && id !== targetSpeakerId);
    if (!cleanSources.length) {
      return { target: targetRes.rows[0], mergedCount: 0, reassignedSegments: 0 };
    }

    const updatedSegs = await client.query(
      `UPDATE transcript_segments
       SET speaker_id = $1, updated_at = NOW()
       WHERE meeting_id = $2 AND speaker_id = ANY($3::uuid[])
       RETURNING id`,
      [targetSpeakerId, meetingId, cleanSources],
    );

    const deletedSpk = await client.query(
      `DELETE FROM speakers
       WHERE meeting_id = $1 AND id = ANY($2::uuid[])
       RETURNING id`,
      [meetingId, cleanSources],
    );

    await syncFullTranscriptFromSegments(client, meetingId);
    return {
      target: targetRes.rows[0],
      mergedCount: deletedSpk.rowCount || 0,
      reassignedSegments: updatedSegs.rowCount || 0,
    };
  });
}

export async function getSpeakerParticipation(meetingId) {
  const result = await query(
    `SELECT COALESCE(s.id::text, 'unassigned') AS speaker_id,
            COALESCE(s.display_name, 'Unidentified') AS speaker_label,
            COALESCE(s.color, '#64748b') AS color,
            COUNT(*)::int AS segment_count,
            ROUND((SUM(GREATEST(ts.end_ms - ts.start_ms, 0)) / 1000.0)::numeric, 2)::double precision AS speaking_seconds
     FROM transcript_segments ts
     LEFT JOIN speakers s ON s.id = ts.speaker_id
     WHERE ts.meeting_id = $1
     GROUP BY s.id, s.display_name, s.color
     ORDER BY speaking_seconds DESC`,
    [meetingId],
  );
  return result.rows;
}
