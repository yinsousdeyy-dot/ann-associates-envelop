-- ============================================================================
-- Migration: Align founder themes to 3 brand logos (coltd, lawfirm, academy)
--            and add 'leader' (ថ្នាក់ដឹកនាំ) greeting tone.
-- Safe to run on an existing Neon PostgreSQL database without data loss.
-- ============================================================================

ALTER TABLE envelopes
  ALTER COLUMN theme SET DEFAULT 'coltd';

ALTER TABLE envelopes
  DROP CONSTRAINT IF EXISTS envelopes_theme_check;

ALTER TABLE envelopes
  ADD CONSTRAINT envelopes_theme_check
  CHECK (theme IN ('coltd', 'lawfirm', 'academy', 'emerald', 'navy', 'burgundy', 'onyx'));

ALTER TABLE envelopes
  DROP CONSTRAINT IF EXISTS envelopes_tone_check;

ALTER TABLE envelopes
  ADD CONSTRAINT envelopes_tone_check
  CHECK (tone IN ('collaborator', 'leader', 'beloved'));
