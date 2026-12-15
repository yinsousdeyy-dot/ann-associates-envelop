import { neon } from "@neondatabase/serverless";

let schemaReadyPromise = null;

/**
 * Creates a stateless HTTP Neon SQL executor for Cloudflare Workers.
 * Uses Neon's serverless HTTP transport to avoid TCP connection-pool exhaustion
 * across Cloudflare edge isolates.
 */
export function createDb(env) {
  if (!env.DATABASE_URL) {
    throw new Error("Missing DATABASE_URL secret in Cloudflare Worker environment.");
  }
  return neon(env.DATABASE_URL);
}

/**
 * Idempotently ensures the Neon PostgreSQL tables and all latest columns exist.
 * Cached per Worker isolate so steady-state requests incur zero DDL overhead.
 */
export async function ensureSchema(sql) {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await sql.transaction([
        sql`
          CREATE TABLE IF NOT EXISTS envelopes (
            id                  BIGSERIAL PRIMARY KEY,
            token               VARCHAR(32) NOT NULL UNIQUE,
            slug                VARCHAR(80) NOT NULL DEFAULT '',
            page_type           VARCHAR(16) NOT NULL CHECK (page_type IN ('normal', 'founder')),
            is_general          BOOLEAN NOT NULL DEFAULT FALSE,
            firm                VARCHAR(16) NOT NULL DEFAULT 'coltd' CHECK (firm IN ('coltd', 'academy', 'lawfirm')),
            theme               VARCHAR(16) NOT NULL DEFAULT 'coltd' CHECK (theme IN ('coltd', 'lawfirm', 'academy', 'emerald', 'navy', 'burgundy', 'onyx')),
            tone                VARCHAR(16) NOT NULL DEFAULT 'collaborator' CHECK (tone IN ('collaborator', 'leader', 'beloved')),
            show_corp           BOOLEAN NOT NULL DEFAULT TRUE,
            from_label          VARCHAR(80) NOT NULL DEFAULT '',
            recipient_km        VARCHAR(64) NOT NULL DEFAULT '',
            recipient_en        VARCHAR(64) NOT NULL DEFAULT '',
            recipient_role_km   VARCHAR(100) NOT NULL DEFAULT '',
            recipient_role_en   VARCHAR(100) NOT NULL DEFAULT '',
            company_name        VARCHAR(120) NOT NULL DEFAULT '',
            personal_note       VARCHAR(220) NOT NULL DEFAULT '',
            guest_img           TEXT NOT NULL DEFAULT '',
            sender_km           VARCHAR(64) NOT NULL DEFAULT '',
            sender_en           VARCHAR(64) NOT NULL DEFAULT '',
            sender_title_km     VARCHAR(100) NOT NULL DEFAULT '',
            sender_title_en     VARCHAR(100) NOT NULL DEFAULT '',
            has_custom_title_km BOOLEAN NOT NULL DEFAULT FALSE,
            has_custom_title_en BOOLEAN NOT NULL DEFAULT FALSE,
            sender_photo        TEXT NOT NULL DEFAULT '',
            show_sender_photo   BOOLEAN NOT NULL DEFAULT TRUE,
            has_custom_sender   BOOLEAN NOT NULL DEFAULT FALSE,
            created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            unlock_at           TIMESTAMPTZ NULL,
            expires_at          TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
            first_opened_at     TIMESTAMPTZ NULL,
            last_opened_at      TIMESTAMPTZ NULL,
            open_count          INTEGER NOT NULL DEFAULT 0 CHECK (open_count >= 0),
            creator_actor       VARCHAR(128) NOT NULL DEFAULT 'open',
            creator_ip_hash     VARCHAR(64) NOT NULL DEFAULT '',
            CONSTRAINT chk_receiver_name_present CHECK (
              is_general = TRUE OR LENGTH(TRIM(recipient_km)) > 0 OR LENGTH(TRIM(recipient_en)) > 0
            ),
            CONSTRAINT chk_expiry_after_creation CHECK (expires_at > created_at)
          )
        `,
        sql`CREATE INDEX IF NOT EXISTS idx_envelopes_expires_at ON envelopes (expires_at)`,
        sql`CREATE INDEX IF NOT EXISTS idx_envelopes_created_at ON envelopes (created_at DESC)`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS slug VARCHAR(80) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS is_general BOOLEAN NOT NULL DEFAULT FALSE`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS recipient_role_km VARCHAR(100) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS recipient_role_en VARCHAR(100) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS company_name VARCHAR(120) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS guest_img TEXT NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_km VARCHAR(64) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_en VARCHAR(64) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_title_km VARCHAR(100) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_title_en VARCHAR(100) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_title_km BOOLEAN NOT NULL DEFAULT FALSE`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_title_en BOOLEAN NOT NULL DEFAULT FALSE`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS sender_photo TEXT NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS show_sender_photo BOOLEAN NOT NULL DEFAULT TRUE`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS has_custom_sender BOOLEAN NOT NULL DEFAULT FALSE`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
        sql`ALTER TABLE envelopes ALTER COLUMN theme SET DEFAULT 'coltd'`,
        sql`ALTER TABLE envelopes DROP CONSTRAINT IF EXISTS envelopes_theme_check`,
        sql`ALTER TABLE envelopes ADD CONSTRAINT envelopes_theme_check CHECK (theme IN ('coltd', 'lawfirm', 'academy', 'emerald', 'navy', 'burgundy', 'onyx'))`,
        sql`ALTER TABLE envelopes DROP CONSTRAINT IF EXISTS envelopes_tone_check`,
        sql`ALTER TABLE envelopes ADD CONSTRAINT envelopes_tone_check CHECK (tone IN ('collaborator', 'leader', 'beloved'))`,
        sql`ALTER TABLE envelopes DROP CONSTRAINT IF EXISTS chk_receiver_name_present`,
        sql`ALTER TABLE envelopes ADD CONSTRAINT chk_receiver_name_present CHECK (is_general = TRUE OR LENGTH(TRIM(recipient_km)) > 0 OR LENGTH(TRIM(recipient_en)) > 0)`,
        sql`
          CREATE TABLE IF NOT EXISTS rate_limits (
            bucket_key    VARCHAR(128) NOT NULL,
            window_start  TIMESTAMPTZ NOT NULL,
            hit_count     INTEGER NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
            PRIMARY KEY (bucket_key, window_start)
          )
        `,
        sql`CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits (window_start)`,
      ]);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  return schemaReadyPromise;
}

export async function pingDatabase(sql) {
  await ensureSchema(sql);
  const rows = await sql`SELECT NOW() AS server_now`;
  return rows[0]?.server_now ?? new Date().toISOString();
}

/**
 * Atomic fixed-window distributed rate limiter backed by PostgreSQL.
 * Returns { allowed, count, remaining, retryAfterSeconds }.
 */
export async function checkAndIncrementRateLimit(sql, bucketKey, windowSeconds, maxHits) {
  await ensureSchema(sql);
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const windowStartIso = new Date(windowStartMs).toISOString();

  const rows = await sql`
    INSERT INTO rate_limits (bucket_key, window_start, hit_count)
    VALUES (${bucketKey}, ${windowStartIso}::timestamptz, 1)
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET hit_count = rate_limits.hit_count + 1
    RETURNING hit_count
  `;

  // Opportunistic lightweight cleanup (~2% of requests) so rate_limits stays tiny
  if (Math.random() < 0.02) {
    sql`DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL '2 days'`.catch(() => {});
  }

  const count = Number(rows[0]?.hit_count ?? 1);
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStartMs + windowMs - nowMs) / 1000));

  return {
    allowed: count <= maxHits,
    count,
    remaining: Math.max(0, maxHits - count),
    retryAfterSeconds,
  };
}

function buildInsertEnvelopeQuery(sql, data) {
  return sql`
    INSERT INTO envelopes (
      token,
      slug,
      page_type,
      is_general,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      recipient_role_km,
      recipient_role_en,
      company_name,
      personal_note,
      guest_img,
      sender_km,
      sender_en,
      sender_title_km,
      sender_title_en,
      has_custom_title_km,
      has_custom_title_en,
      sender_photo,
      show_sender_photo,
      has_custom_sender,
      unlock_at,
      expires_at,
      creator_actor,
      creator_ip_hash
    )
    VALUES (
      ${data.token},
      ${data.slug},
      ${data.pageType},
      ${Boolean(data.isGeneral)},
      ${data.firm},
      ${data.theme},
      ${data.tone},
      ${data.showCorp},
      ${data.fromLabel},
      ${data.km},
      ${data.en},
      ${data.roleKm || ""},
      ${data.roleEn || ""},
      ${data.companyName || ""},
      ${data.msg},
      ${data.guestImg},
      ${data.senderKm},
      ${data.senderEn},
      ${data.senderTitleKm},
      ${data.senderTitleEn},
      ${data.hasCustomTitleKm},
      ${data.hasCustomTitleEn},
      ${data.senderPhoto},
      ${data.showSenderPhoto},
      ${data.hasCustomSender},
      ${data.unlockAt}::timestamptz,
      ${data.expiresAt}::timestamptz,
      ${data.creatorActor},
      ${data.creatorIpHash}
    )
    RETURNING
      id,
      token,
      slug,
      page_type,
      is_general,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      recipient_role_km,
      recipient_role_en,
      company_name,
      personal_note,
      guest_img,
      sender_km,
      sender_en,
      sender_title_km,
      sender_title_en,
      has_custom_title_km,
      has_custom_title_en,
      sender_photo,
      show_sender_photo,
      has_custom_sender,
      created_at,
      updated_at,
      unlock_at,
      expires_at,
      first_opened_at,
      last_opened_at,
      open_count,
      NOW() AS server_now
  `;
}

/**
 * Inserts a new envelope row with server-authoritative UTC timestamps.
 */
export async function createEnvelope(sql, data) {
  await ensureSchema(sql);
  const rows = await buildInsertEnvelopeQuery(sql, data);
  return rows[0] ?? null;
}

/**
 * Inserts multiple envelopes in a single atomic Neon transaction (for CSV bulk generation).
 */
export async function createEnvelopesBulk(sql, items) {
  await ensureSchema(sql);
  if (!Array.isArray(items) || items.length === 0) return [];
  const queries = items.map((item) => buildInsertEnvelopeQuery(sql, item));
  const results = await sql.transaction(queries);
  return results.map((rows) => rows[0]).filter(Boolean);
}

/**
 * Lists saved envelopes for the admin table (omits heavy raw image blobs for speed).
 */
export async function listEnvelopes(sql, { q = "", filterType = "all", filterTheme = "all", limit = 250, offset = 0 } = {}) {
  await ensureSchema(sql);
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 250));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const searchPattern = q ? `%${q}%` : "";
  const typeFilter = filterType === "general" || filterType === "personal" ? filterType : "all";
  const themeFilter = ["coltd", "lawfirm", "academy"].includes(filterTheme) ? filterTheme : "all";

  const [rows, statsRows] = await sql.transaction([
    sql`
      SELECT
        id,
        token,
        slug,
        page_type,
        is_general,
        firm,
        theme,
        tone,
        show_corp,
        from_label,
        recipient_km,
        recipient_en,
        recipient_role_km,
        recipient_role_en,
        company_name,
        personal_note,
        (LENGTH(guest_img) > 0) AS has_guest_img,
        sender_km,
        sender_en,
        sender_title_km,
        sender_title_en,
        has_custom_title_km,
        has_custom_title_en,
        (LENGTH(sender_photo) > 0) AS has_custom_sender_photo,
        show_sender_photo,
        has_custom_sender,
        created_at,
        updated_at,
        unlock_at,
        expires_at,
        first_opened_at,
        last_opened_at,
        open_count,
        NOW() AS server_now
      FROM envelopes
      WHERE
        (${typeFilter} = 'all'
          OR (${typeFilter} = 'general' AND is_general = TRUE)
          OR (${typeFilter} = 'personal' AND is_general = FALSE))
        AND (${themeFilter} = 'all' OR theme = ${themeFilter})
        AND (${searchPattern} = ''
          OR recipient_km ILIKE ${searchPattern}
          OR recipient_en ILIKE ${searchPattern}
          OR recipient_role_km ILIKE ${searchPattern}
          OR recipient_role_en ILIKE ${searchPattern}
          OR company_name ILIKE ${searchPattern}
          OR slug ILIKE ${searchPattern}
          OR token ILIKE ${searchPattern})
      ORDER BY created_at DESC, id DESC
      LIMIT ${safeLimit}
      OFFSET ${safeOffset}
    `,
    sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE is_general = TRUE)::int AS general_count,
        COUNT(*) FILTER (WHERE is_general = FALSE)::int AS personal_count,
        COALESCE(SUM(open_count), 0)::int AS total_opens,
        COUNT(*) FILTER (WHERE open_count > 0)::int AS opened_envelopes
      FROM envelopes
    `,
  ]);

  const stats = statsRows[0] || {
    total: 0,
    general_count: 0,
    personal_count: 0,
    total_opens: 0,
    opened_envelopes: 0,
  };

  return { rows, stats };
}

/**
 * Fetches an envelope by its opaque token (read-only — never increments open_count).
 */
export async function getEnvelopeByToken(sql, token) {
  await ensureSchema(sql);
  const rows = await sql`
    SELECT
      id,
      token,
      slug,
      page_type,
      is_general,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      recipient_role_km,
      recipient_role_en,
      company_name,
      personal_note,
      guest_img,
      sender_km,
      sender_en,
      sender_title_km,
      sender_title_en,
      has_custom_title_km,
      has_custom_title_en,
      sender_photo,
      show_sender_photo,
      has_custom_sender,
      created_at,
      updated_at,
      unlock_at,
      expires_at,
      first_opened_at,
      last_opened_at,
      open_count,
      NOW() AS server_now
    FROM envelopes
    WHERE token = ${token}
    LIMIT 1
  `;

  return rows[0] ?? null;
}

/**
 * Updates an existing envelope in-place while preserving its short-link token & open tracking.
 */
export async function updateEnvelopeByToken(sql, token, data) {
  await ensureSchema(sql);
  const rows = await sql`
    UPDATE envelopes
    SET
      slug = ${data.slug},
      page_type = ${data.pageType},
      is_general = ${Boolean(data.isGeneral)},
      firm = ${data.firm},
      theme = ${data.theme},
      tone = ${data.tone},
      show_corp = ${data.showCorp},
      from_label = ${data.fromLabel},
      recipient_km = ${data.km},
      recipient_en = ${data.en},
      recipient_role_km = ${data.roleKm || ""},
      recipient_role_en = ${data.roleEn || ""},
      company_name = ${data.companyName || ""},
      personal_note = ${data.msg},
      guest_img = ${data.guestImg},
      sender_km = ${data.senderKm},
      sender_en = ${data.senderEn},
      sender_title_km = ${data.senderTitleKm},
      sender_title_en = ${data.senderTitleEn},
      has_custom_title_km = ${data.hasCustomTitleKm},
      has_custom_title_en = ${data.hasCustomTitleEn},
      sender_photo = ${data.senderPhoto},
      show_sender_photo = ${data.showSenderPhoto},
      has_custom_sender = ${data.hasCustomSender},
      updated_at = NOW()
    WHERE token = ${token}
    RETURNING
      id,
      token,
      slug,
      page_type,
      is_general,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      recipient_role_km,
      recipient_role_en,
      company_name,
      personal_note,
      guest_img,
      sender_km,
      sender_en,
      sender_title_km,
      sender_title_en,
      has_custom_title_km,
      has_custom_title_en,
      sender_photo,
      show_sender_photo,
      has_custom_sender,
      created_at,
      updated_at,
      unlock_at,
      expires_at,
      first_opened_at,
      last_opened_at,
      open_count,
      NOW() AS server_now
  `;

  return rows[0] ?? null;
}

/**
 * Deletes an envelope by its token (admin management).
 */
export async function deleteEnvelopeByToken(sql, token) {
  await ensureSchema(sql);
  const rows = await sql`
    DELETE FROM envelopes
    WHERE token = ${token}
    RETURNING token
  `;
  return rows[0] ?? null;
}

/**
 * Atomically records a genuine guest open event (only when envelope is active & unlocked).
 */
export async function recordEnvelopeOpen(sql, token) {
  await ensureSchema(sql);
  const rows = await sql`
    UPDATE envelopes
    SET
      first_opened_at = COALESCE(first_opened_at, NOW()),
      last_opened_at = NOW(),
      open_count = open_count + 1
    WHERE token = ${token}
      AND expires_at > NOW()
      AND (unlock_at IS NULL OR unlock_at <= NOW())
    RETURNING
      token,
      first_opened_at,
      last_opened_at,
      open_count,
      NOW() AS server_now
  `;

  return rows[0] ?? null;
}
