-- Migration 006: Task Approval Workflow, 4-Column Kanban Statuses, Ordering & Duplicate Prevention

-- 1. Safely drop existing inline check constraints on action_items.status / approval_status regardless of generated constraint name
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'action_items'
      AND con.contype = 'c'
      AND (
        pg_get_constraintdef(con.oid) ILIKE '%status%'
        OR pg_get_constraintdef(con.oid) ILIKE '%approval_status%'
      )
  LOOP
    EXECUTE format('ALTER TABLE action_items DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;
END $$;

-- 2. Add Kanban ordering, completion, approval audit, title, and deduplication columns
ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS title VARCHAR(240) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS position DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suggestion_key VARCHAR(120);

-- 3. Preserve and safely migrate existing task statuses and approval states
UPDATE action_items
SET completed_at = COALESCE(completed_at, updated_at, NOW())
WHERE status = 'Completed' AND completed_at IS NULL;

UPDATE action_items SET status = 'backlog' WHERE status = 'Pending';
UPDATE action_items SET status = 'doing' WHERE status = 'In Progress';
UPDATE action_items SET status = 'done' WHERE status = 'Completed';

UPDATE action_items SET approval_status = 'suggested' WHERE approval_status = 'pending_review';
UPDATE action_items SET approval_status = 'approved' WHERE approval_status IS NULL OR approval_status NOT IN ('suggested', 'draft', 'approved', 'rejected');

UPDATE action_items
SET approved_at = COALESCE(approved_at, created_at)
WHERE approval_status = 'approved' AND approved_at IS NULL;

UPDATE action_items
SET title = LEFT(task_description, 160)
WHERE (title IS NULL OR title = '') AND task_description IS NOT NULL;

WITH ranked AS (
  SELECT id,
         (ROW_NUMBER() OVER (PARTITION BY workspace_id, status ORDER BY deadline_date NULLS LAST, created_at ASC) * 1000.0) AS seq_pos
  FROM action_items
  WHERE position = 0
)
UPDATE action_items a
SET position = ranked.seq_pos
FROM ranked
WHERE a.id = ranked.id;

ALTER TABLE action_items ALTER COLUMN status SET DEFAULT 'backlog';
ALTER TABLE action_items ALTER COLUMN approval_status SET DEFAULT 'approved';

ALTER TABLE action_items
  ADD CONSTRAINT action_items_status_check
  CHECK (status IN ('backlog', 'doing', 'review', 'done'));

ALTER TABLE action_items
  ADD CONSTRAINT action_items_approval_status_check
  CHECK (approval_status IN ('suggested', 'draft', 'approved', 'rejected'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_action_items_meeting_suggestion
  ON action_items(meeting_id, suggestion_key)
  WHERE suggestion_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_action_items_kanban
  ON action_items(workspace_id, approval_status, status, position);

CREATE INDEX IF NOT EXISTS idx_action_items_calendar
  ON action_items(workspace_id, approval_status, deadline_date);

-- 4. Store raw AI suggestions on summaries cleanly alongside transcript/model metadata
ALTER TABLE summaries
  ADD COLUMN IF NOT EXISTS suggested_action_items JSONB NOT NULL DEFAULT '[]'::jsonb;
