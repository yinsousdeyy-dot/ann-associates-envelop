-- ============================================================================
-- Migration: Add clean receiver URL slug, guest photo frame, and editable
--            sender fields to existing `envelopes` table in Neon PostgreSQL.
-- Idempotent & safe to re-run without data loss.
-- Note: src/db.js also applies these additive columns automatically on startup.
-- ============================================================================

ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS slug VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS recipient_role_km VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS recipient_role_en VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS guest_img TEXT NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_km VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_en VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_title_km VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_title_en VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_title_km BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_title_en BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_photo TEXT NOT NULL DEFAULT '';
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS show_sender_photo BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_sender BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE envelopes ALTER COLUMN theme SET DEFAULT 'coltd';

ALTER TABLE envelopes DROP CONSTRAINT IF EXISTS envelopes_theme_check;
ALTER TABLE envelopes
  ADD CONSTRAINT envelopes_theme_check
  CHECK (theme IN ('coltd', 'lawfirm', 'academy', 'emerald', 'navy', 'burgundy', 'onyx'));

ALTER TABLE envelopes DROP CONSTRAINT IF EXISTS envelopes_tone_check;
ALTER TABLE envelopes
  ADD CONSTRAINT envelopes_tone_check
  CHECK (tone IN ('collaborator', 'leader', 'beloved'));
