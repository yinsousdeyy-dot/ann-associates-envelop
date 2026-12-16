-- ============================================================================
-- Migration: Freeze all existing envelopes (id <= 27) onto immutable `version1`
--            and route newly created envelopes to `version2`.
-- Idempotent, atomic, and safe to re-run (also applied automatically by
-- `ensureSchema()` in src/db.js inside a single transaction).
--
-- Snapshot date: 2026-12-16 16:35 ICT (source commit eff90d4)
-- Frozen HTML:   templates/envelope-version1.html
-- Frozen assets: public/frozen/version1/
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS app_settings (
  key         VARCHAR(80) PRIMARY KEY,
  value       TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Assign 'version1' to every pre-existing row when the column is first added
ALTER TABLE envelopes
  ADD COLUMN IF NOT EXISTS template_version VARCHAR(32) NOT NULL DEFAULT 'version1';

-- Route all future inserts (including any without an explicit template_version) to 'version2'
ALTER TABLE envelopes
  ALTER COLUMN template_version SET DEFAULT 'version2';

-- One-time backfill safeguard for id <= 27 (covers DBs where the column was added manually)
UPDATE envelopes
SET template_version = 'version1'
WHERE id <= 27
  AND template_version IS DISTINCT FROM 'version1'
  AND NOT EXISTS (
    SELECT 1 FROM app_settings WHERE key = 'migration_freeze_version1_2026_12_16'
  );

INSERT INTO app_settings (key, value)
VALUES ('migration_freeze_version1_2026_12_16', '2026-12-16T16:35:00+07:00')
ON CONFLICT (key) DO NOTHING;

COMMIT;

-- Optional verification query (run after COMMIT):
-- SELECT id, slug, template_version, created_at, expires_at FROM envelopes ORDER BY id;
