# MeetMind 2.0 — Database Design

## 1. Current Schema (`database/schema.sql`)

PostgreSQL with `pgcrypto` (`gen_random_uuid()`). Currently contains **8 tables**:

1. `users` (`id`, `name`, `email` UNIQUE, `password_hash`, `created_at`)
2. `meetings` (`id`, `user_id` FK->users, `title`, `meeting_date`, `audio_url`, `original_filename`, `source_type` CHECK audio/video/text, `processing_status` CHECK draft/uploaded/transcribing/transcribed/summarizing/completed/failed, `processing_error`, `index_error`, `consent_acknowledged`, `created_at`, `updated_at`)
3. `participants` (`id`, `meeting_id` FK->meetings, `participant_name`)
4. `transcripts` (`id`, `meeting_id` UNIQUE FK->meetings, `transcript_text`, `edited_by_user`, `created_at`, `updated_at`)
5. `summaries` (`id`, `meeting_id` UNIQUE FK->meetings, `short_summary`, `detailed_summary`, `discussion_points` JSONB, `decisions` JSONB, `problems` JSONB, `future_plans` JSONB, `key_takeaways` JSONB, `ai_generated`, `user_edited`, `truncated`, `created_at`, `updated_at`)
6. `action_items` (`id`, `meeting_id` FK->meetings, `task_description`, `assigned_to`, `deadline`, `deadline_date`, `priority`, `status` CHECK Pending/In Progress/Completed, `ai_generated`, `created_at`, `updated_at`)
7. `conversations` (`id`, `user_id` FK->users, `title`, `created_at`)
8. `chat_history` (`id`, `user_id` FK->users, `conversation_id` FK->conversations, `role` CHECK user/assistant, `message`, `sources` JSONB, `created_at`)

---

## 2. Target MeetMind 2.0 Entity-Relationship Model

All schema changes will be delivered via **idempotent, versioned SQL migrations** (`backend/migrations/001_*.sql`, etc.) tracked in `schema_migrations`, without dropping existing tables or user data.

```mermaid
erDiagram
    users ||--o{ workspace_members : belongs
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ teams : organizes
    workspaces ||--o{ projects : contains
    workspaces ||--o{ meetings : owns
    projects ||--o{ meetings : groups
    meetings ||--o{ participants : lists
    meetings ||--o{ recordings : stores
    meetings ||--o{ speakers : identifies
    meetings ||--o{ transcript_segments : segments
    speakers ||--o{ transcript_segments : speaks
    meetings ||--o| transcripts : full_text
    meetings ||--o{ summaries : versioned_intelligence
    meetings ||--o{ decisions : extracts
    meetings ||--o{ risks : extracts
    meetings ||--o{ action_items : tracks
    meetings ||--o{ processing_jobs : executes
    meetings ||--o{ comments : discusses
    workspaces ||--o{ conversations : scopes
    conversations ||--o{ chat_history : stores
    users ||--o{ notifications : receives
    workspaces ||--o{ audit_logs : records
    evaluation_runs ||--o{ evaluation_metrics : measures
```

### Planned New & Extended Entities

1. **Multi-Workspace & Collaboration (Phase 7 / 10):**
   - `workspaces` (`id`, `name`, `slug` UNIQUE, `owner_id` FK->users, `retention_days`, `created_at`, `updated_at`)
   - `workspace_members` (`id`, `workspace_id`, `user_id`, `role` CHECK Owner/Admin/Member/Viewer, `invited_by`, `joined_at`, UNIQUE `(workspace_id, user_id)`)
   - `workspace_invitations` (`id`, `workspace_id`, `email`, `role`, `token_hash`, `expires_at`, `accepted_at`)
   - `teams` (`id`, `workspace_id`, `name`, `description`) & `team_members` (`team_id`, `user_id`)
   - `projects` (`id`, `workspace_id`, `name`, `description`, `status`, `created_by`, `created_at`)
   - `meetings` extended with `workspace_id` (backfilled safely for existing rows), `project_id` nullable, `language`, `duration_seconds`, `consent_recorded_at`, `consent_by`, `search_vector` (`tsvector` GIN index).
   - `meeting_shares` (`id`, `meeting_id`, `shared_with_user_id`, `permission`, `created_by`)
   - `comments` (`id`, `workspace_id`, `meeting_id`, `action_item_id`, `author_id`, `body`, `created_at`, `updated_at`)
   - `notifications` (`id`, `user_id`, `workspace_id`, `type`, `title`, `body`, `link`, `read_at`, `created_at`)
   - `audit_logs` (`id`, `workspace_id`, `actor_id`, `action`, `resource_type`, `resource_id`, `metadata` JSONB, `ip_address`, `created_at`)

2. **Media, Diarization & Transcript Segments (Phase 3 / 10):**
   - `recordings` (`id`, `meeting_id`, `storage_key`, `original_filename`, `mime_type`, `size_bytes`, `duration_seconds`, `sample_rate`, `channels`, `codec`, `sha256`, `created_at`)
   - `speakers` (`id`, `meeting_id`, `speaker_key` e.g. `SPEAKER_00`, `display_name`, `participant_id` nullable, UNIQUE `(meeting_id, speaker_key)`)
   - `transcript_segments` (`id`, `meeting_id`, `speaker_id` nullable, `segment_index`, `start_ms`, `end_ms`, `text`, `confidence`, `language`, `edited_by_user`, `search_vector` `tsvector`, `created_at`, `updated_at`)

3. **Versioned AI Intelligence & Evidence (Phase 5 / 8 / 10):**
   - `summaries` extended with `version`, `prompt_version`, `model_name`, `approval_status` (`draft`/`approved`/`rejected`), `approved_by`, `approved_at`, `executive_summary`, `topics` JSONB, `chapters` JSONB, `open_questions` JSONB, `commitments` JSONB, `follow_ups` JSONB, `agenda_coverage` JSONB, `is_current` BOOLEAN.
   - `decisions` (`id`, `meeting_id`, `workspace_id`, `summary_text`, `rationale`, `status`, `evidence_segment_ids` UUID[], `evidence_quote`, `start_ms`, `ai_generated`, `approved`, `created_at`)
   - `risks` (`id`, `meeting_id`, `workspace_id`, `kind` CHECK risk/blocker/open_question, `description`, `severity`, `mitigation`, `status`, `evidence_segment_ids` UUID[], `evidence_quote`, `start_ms`, `ai_generated`, `approved`, `created_at`)
   - `action_items` extended with `workspace_id`, `assignee_user_id` nullable, `approval_status` (`pending_review`/`approved`/`rejected`), `evidence_segment_ids` UUID[], `evidence_quote`, `start_ms`, `depends_on_id` FK->action_items, `reminder_at`.
   - `action_item_activities` (`id`, `action_item_id`, `actor_id`, `event_type`, `payload` JSONB, `created_at`)

4. **Async Jobs, Checkpoints, Auth Security & AI Evaluations (Phase 4 / 9 / 11 / 10):**
   - `refresh_tokens` (`id`, `user_id`, `token_hash` UNIQUE, `expires_at`, `revoked_at`, `created_at`)
   - `processing_jobs` (`id`, `workspace_id`, `meeting_id`, `job_type`, `queue_job_id`, `idempotency_key` UNIQUE, `status` CHECK `queued`/`active`/`processing`/`paused`/`completed`/`failed`/`cancelled`, `progress_pct`, `telemetry` JSONB, `attempts`, `error_message`, `started_at`, `completed_at`, `created_at`)
   - `summarization_checkpoints` (`id`, `workspace_id`, `meeting_id`, `job_id`, `chunk_id`, `chunk_index`, `start_ms`, `end_ms`, `transcript_hash`, `chunk_hash`, `model_name`, `prompt_version`, `schema_version`, `config_hash`, `status`, `result_json` JSONB, `input_tokens`, `output_tokens`, `reasoning_tokens`, `retry_count`, `duration_ms`, `error_message`, `completed_at`, `created_at`, UNIQUE `(meeting_id, transcript_hash, chunk_hash, config_hash)`)
   - `meetings` diarization metadata (`diarization_mode`, `expected_speakers`, `min_speakers`, `max_speakers`, `diarization_status`, `diarization_error`, `speaker_count_raw`)
   - `conversations` extended with `workspace_id`, `project_id`, `meeting_id` (optional scope).
   - `evaluation_runs` (`id`, `workspace_id` nullable, `suite_name`, `dataset_name`, `model_config` JSONB, `status`, `started_at`, `completed_at`)
   - `evaluation_metrics` (`id`, `run_id` FK->evaluation_runs, `metric_name`, `metric_value` DOUBLE PRECISION, `unit`, `sample_count`, `details` JSONB)

---

## 3. Data Migration & Safety Strategy

- Existing `users` rows get a personal `"<Name>'s Workspace"` created in migration with `Owner` membership.
- Existing `meetings` and `conversations` rows are backfilled with that user's personal `workspace_id`.
- Existing `transcripts`, `summaries`, and `action_items` remain untouched; `action_items` created prior to 2.0 default to `approval_status = 'approved'` so existing user workflows keep working seamlessly.
- `ON DELETE CASCADE` applies to meeting-owned child records, paired with application/worker cleanup for disk/S3 media and ChromaDB vectors.
