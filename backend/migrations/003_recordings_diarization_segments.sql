-- Migration 003: Recordings Metadata, Speakers, and Timestamped Transcript Segments with FTS

CREATE TABLE IF NOT EXISTS recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type VARCHAR(120),
  size_bytes BIGINT,
  duration_seconds INTEGER,
  sample_rate INTEGER,
  channels INTEGER,
  codec VARCHAR(60),
  sha256 VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recordings_meeting ON recordings(meeting_id, created_at DESC);

CREATE TABLE IF NOT EXISTS speakers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  speaker_key VARCHAR(64) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  participant_id UUID REFERENCES participants(id) ON DELETE SET NULL,
  color VARCHAR(24) NOT NULL DEFAULT '#4F46E5',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (meeting_id, speaker_key)
);

CREATE INDEX IF NOT EXISTS idx_speakers_meeting ON speakers(meeting_id);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  speaker_id UUID REFERENCES speakers(id) ON DELETE SET NULL,
  segment_index INTEGER NOT NULL,
  start_ms INTEGER NOT NULL DEFAULT 0,
  end_ms INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  confidence DOUBLE PRECISION,
  language VARCHAR(20),
  edited_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  search_vector TSVECTOR,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (meeting_id, segment_index)
);

CREATE INDEX IF NOT EXISTS idx_transcript_segments_meeting_time ON transcript_segments(meeting_id, start_ms);
CREATE INDEX IF NOT EXISTS idx_transcript_segments_fts ON transcript_segments USING GIN(search_vector);

CREATE OR REPLACE FUNCTION update_transcript_segment_search_vector()
RETURNS TRIGGER AS $$
BEGIN
  NEW.search_vector := to_tsvector('english', COALESCE(NEW.text, ''));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_transcript_segments_fts ON transcript_segments;
CREATE TRIGGER trg_transcript_segments_fts
BEFORE INSERT OR UPDATE OF text ON transcript_segments
FOR EACH ROW EXECUTE FUNCTION update_transcript_segment_search_vector();
