-- ============================================================================
-- Migration: Freeze all existing `version2` envelopes (Create Link + Email Draft)
--            onto immutable `version2` and route newly created envelopes to
--            `version3` (Create Link only, no draft copy email).
-- Idempotent, atomic, and safe to re-run (also applied automatically by
-- `ensureSchema()` in src/db.js inside a single transaction).
--
-- Snapshot date:  2026-12-22 10:20 ICT (source commit 6a3bc45)
-- Frozen HTML:    templates/envelope-version2.html, templates/admin-version2.html
-- Frozen assets:  public/frozen/version2/
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS app_settings (
  key         VARCHAR(80) PRIMARY KEY,
  value       TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure column exists (legacy DBs that never ran the v1 migration keep pre-existing rows on version1)
ALTER TABLE envelopes
  ADD COLUMN IF NOT EXISTS template_version VARCHAR(32) NOT NULL DEFAULT 'version1';

-- Preserve all existing 'version1' and 'version2' rows; route all future inserts to 'version3'
ALTER TABLE envelopes
  ALTER COLUMN template_version SET DEFAULT 'version3';

-- Record one-time freeze marker for version2 -> version3 transition
INSERT INTO app_settings (key, value)
VALUES ('migration_freeze_version2_2026_12_22', '2026-12-22T10:20:00+07:00')
ON CONFLICT (key) DO NOTHING;

COMMIT;

-- Optional verification query (run after COMMIT):
-- SELECT template_version, COUNT(*) AS total FROM envelopes GROUP BY template_version ORDER BY template_version;
