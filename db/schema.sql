-- ============================================================================
-- Ann & Associates Digital Envelope — Neon PostgreSQL Schema
-- All timestamps are stored as UTC TIMESTAMPTZ (server-authoritative).
-- Display formatting converts to Asia/Phnom_Penh (UTC+7) on the client/API.
-- ============================================================================

CREATE TABLE IF NOT EXISTS envelopes (
  id              BIGSERIAL PRIMARY KEY,
  -- Cryptographically random 128-bit Base62 token (16..32 chars, unguessable)
  token           VARCHAR(32) NOT NULL UNIQUE,

  -- Envelope experience type & styling (strict allowlist enforced in DB + API)
  page_type       VARCHAR(16) NOT NULL CHECK (page_type IN ('normal', 'founder')),
  firm            VARCHAR(16) NOT NULL DEFAULT 'coltd' CHECK (firm IN ('coltd', 'academy', 'lawfirm')),
  theme           VARCHAR(16) NOT NULL DEFAULT 'coltd' CHECK (theme IN ('coltd', 'lawfirm', 'academy', 'emerald', 'navy', 'burgundy', 'onyx')),
  tone            VARCHAR(16) NOT NULL DEFAULT 'collaborator' CHECK (tone IN ('collaborator', 'leader', 'beloved')),
  show_corp       BOOLEAN NOT NULL DEFAULT TRUE,

  -- Sender & Receiver fields (normalized Unicode NFC, length-bounded)
  from_label      VARCHAR(80) NOT NULL DEFAULT '',
  recipient_km    VARCHAR(64) NOT NULL DEFAULT '',
  recipient_en    VARCHAR(64) NOT NULL DEFAULT '',
  personal_note   VARCHAR(220) NOT NULL DEFAULT '',

  -- Server-authoritative lifecycle & open-tracking timestamps (UTC)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unlock_at       TIMESTAMPTZ NULL,
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  first_opened_at TIMESTAMPTZ NULL,
  last_opened_at  TIMESTAMPTZ NULL,
  open_count      INTEGER NOT NULL DEFAULT 0 CHECK (open_count >= 0),

  -- Privacy-safe creator metadata (daily-salted SHA-256 IP hash or CF Access actor; no raw IP)
  creator_actor   VARCHAR(128) NOT NULL DEFAULT 'passcode',
  creator_ip_hash VARCHAR(64) NOT NULL DEFAULT '',

  -- At least one receiver name must be provided
  CONSTRAINT chk_receiver_name_present CHECK (
    LENGTH(TRIM(recipient_km)) > 0 OR LENGTH(TRIM(recipient_en)) > 0
  ),
  -- Expiry must be strictly after creation
  CONSTRAINT chk_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_envelopes_expires_at ON envelopes (expires_at);
CREATE INDEX IF NOT EXISTS idx_envelopes_created_at ON envelopes (created_at DESC);

-- ============================================================================
-- Distributed Edge Rate Limiting Table (Works across all Cloudflare POPs)
-- Tracks fixed-window counters keyed by hashed IP + action bucket.
-- ============================================================================
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key    VARCHAR(128) NOT NULL,
  window_start  TIMESTAMPTZ NOT NULL,
  hit_count     INTEGER NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  PRIMARY KEY (bucket_key, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits (window_start);
