import { neon } from "@neondatabase/serverless";

let schemaReadyPromise = null;

const localEnvelopeStore = new Map();
const localRateLimitStore = new Map();
const localSettingsStore = new Map();
let localSeqId = 1;

function toLocalRow(data, existing = null) {
  const nowIso = new Date().toISOString();
  return {
    id: existing ? existing.id : localSeqId++,
    token: existing ? existing.token : data.token,
    slug: data.slug || "",
    page_type: data.pageType || "founder",
    template_version: existing ? existing.template_version || "version1" : data.templateVersion || "version3",
    is_general: Boolean(data.isGeneral),
    firm: data.firm || "coltd",
    theme: data.theme || "coltd",
    tone: data.tone || "collaborator",
    show_corp: data.showCorp !== false,
    from_label: data.fromLabel || "",
    recipient_km: data.km || "",
    recipient_en: data.en || "",
    recipient_role_km: data.roleKm || "",
    recipient_role_en: data.roleEn || "",
    company_name: data.companyName || "",
    recipient_email: data.email || "",
    personal_note: data.msg || "",
    guest_img: data.guestImg || "",
    sender_km: data.senderKm || "",
    sender_en: data.senderEn || "",
    sender_title_km: data.senderTitleKm || "",
    sender_title_en: data.senderTitleEn || "",
    has_custom_title_km: Boolean(data.hasCustomTitleKm),
    has_custom_title_en: Boolean(data.hasCustomTitleEn),
    sender_photo: data.senderPhoto || "",
    show_sender_photo: data.showSenderPhoto !== false,
    has_custom_sender: Boolean(data.hasCustomSender),
    created_at: existing ? existing.created_at : nowIso,
    updated_at: nowIso,
    unlock_at: data.unlockAt || null,
    expires_at: existing ? existing.expires_at : data.expiresAt || new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
    first_opened_at: existing ? existing.first_opened_at : null,
    last_opened_at: existing ? existing.last_opened_at : null,
    open_count: existing ? existing.open_count : 0,
    email_sent_at: existing ? existing.email_sent_at : null,
    email_send_count: existing ? Number(existing.email_send_count || 0) : 0,
    email_last_status: existing ? existing.email_last_status || "" : "",
    email_last_error: existing ? existing.email_last_error || "" : "",
    server_now: nowIso,
  };
}

/**
 * Creates a stateless HTTP Neon SQL executor for Cloudflare Workers / Vercel.
 * In local zero-credential dev mode (`LOCAL_DEV_STORE === "true"` without `DATABASE_URL`),
 * returns an in-memory local store so `npm run dev` runs with zero secrets.
 */
export function createDb(env) {
  if (!env.DATABASE_URL) {
    if (String(env.LOCAL_DEV_STORE || "").toLowerCase() === "true") {
      return { __isLocalStore: true };
    }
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
            template_version    VARCHAR(32) NOT NULL DEFAULT 'version3',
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
            recipient_email     VARCHAR(254) NOT NULL DEFAULT '',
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
            email_sent_at       TIMESTAMPTZ NULL,
            email_send_count    INTEGER NOT NULL DEFAULT 0 CHECK (email_send_count >= 0),
            email_last_status   VARCHAR(24) NOT NULL DEFAULT '',
            email_last_error    VARCHAR(240) NOT NULL DEFAULT '',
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
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(254) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ NULL`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS email_send_count INTEGER NOT NULL DEFAULT 0`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS email_last_status VARCHAR(24) NOT NULL DEFAULT ''`,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS email_last_error VARCHAR(240) NOT NULL DEFAULT ''`,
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
        sql`
          CREATE TABLE IF NOT EXISTS app_settings (
            key         VARCHAR(80) PRIMARY KEY,
            value       TEXT NOT NULL DEFAULT '',
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `,
        sql`ALTER TABLE envelopes ADD COLUMN IF NOT EXISTS template_version VARCHAR(32) NOT NULL DEFAULT 'version1'`,
        sql`ALTER TABLE envelopes ALTER COLUMN template_version SET DEFAULT 'version2'`,
        sql`
          UPDATE envelopes
          SET template_version = 'version1'
          WHERE id <= 27
            AND template_version IS DISTINCT FROM 'version1'
            AND NOT EXISTS (
              SELECT 1 FROM app_settings WHERE key = 'migration_freeze_version1_2026_12_16'
            )
        `,
        sql`
          INSERT INTO app_settings (key, value)
          VALUES ('migration_freeze_version1_2026_12_16', '2026-12-16T16:35:00+07:00')
          ON CONFLICT (key) DO NOTHING
        `,
        sql`ALTER TABLE envelopes ALTER COLUMN template_version SET DEFAULT 'version3'`,
        sql`
          INSERT INTO app_settings (key, value)
          VALUES ('migration_freeze_version2_2026_12_22', '2026-12-22T10:20:00+07:00')
          ON CONFLICT (key) DO NOTHING
        `,
      ]);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  return schemaReadyPromise;
}

export async function pingDatabase(sql) {
  if (sql?.__isLocalStore) return new Date().toISOString();
  await ensureSchema(sql);
  const rows = await sql`SELECT NOW() AS server_now`;
  return rows[0]?.server_now ?? new Date().toISOString();
}

/**
 * Atomic fixed-window distributed rate limiter backed by PostgreSQL.
 * Returns { allowed, count, remaining, retryAfterSeconds }.
 */
export async function checkAndIncrementRateLimit(sql, bucketKey, windowSeconds, maxHits) {
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStartMs + windowMs - nowMs) / 1000));

  if (sql?.__isLocalStore) {
    const key = `${bucketKey}:${windowStartMs}`;
    const count = (localRateLimitStore.get(key) || 0) + 1;
    localRateLimitStore.set(key, count);
    return { allowed: count <= maxHits, count, remaining: Math.max(0, maxHits - count), retryAfterSeconds };
  }

  await ensureSchema(sql);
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
      template_version,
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
      recipient_email,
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
      ${data.templateVersion || "version3"},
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
      ${data.email || ""},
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
      template_version,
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
      recipient_email,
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
      email_sent_at,
      email_send_count,
      email_last_status,
      email_last_error,
      NOW() AS server_now
  `;
}

/**
 * Inserts a new envelope row with server-authoritative UTC timestamps.
 */
export async function createEnvelope(sql, data) {
  if (sql?.__isLocalStore) {
    const row = toLocalRow(data);
    localEnvelopeStore.set(row.token, row);
    return row;
  }
  await ensureSchema(sql);
  const rows = await buildInsertEnvelopeQuery(sql, data);
  return rows[0] ?? null;
}

/**
 * Inserts multiple envelopes in a single atomic Neon transaction (for CSV bulk generation).
 */
export async function createEnvelopesBulk(sql, items) {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (sql?.__isLocalStore) {
    return items.map((item) => {
      const row = toLocalRow(item);
      localEnvelopeStore.set(row.token, row);
      return row;
    });
  }
  await ensureSchema(sql);
  const queries = items.map((item) => buildInsertEnvelopeQuery(sql, item));
  const results = await sql.transaction(queries);
  return results.map((rows) => rows[0]).filter(Boolean);
}

/**
 * Lists saved envelopes for the admin table (omits heavy raw image blobs for speed).
 */
export async function listEnvelopes(sql, { q = "", filterType = "all", filterTheme = "all", limit = 250, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 250));
  const safeOffset = Math.max(0, Number(offset) || 0);
  if (sql?.__isLocalStore) {
    const all = Array.from(localEnvelopeStore.values()).sort((a, b) => b.id - a.id);
    const needle = String(q || "").trim().toLowerCase();
    const filtered = all.filter((r) => {
      if (filterType === "general" && !r.is_general) return false;
      if (filterType === "personal" && r.is_general) return false;
      if (["coltd", "lawfirm", "academy"].includes(filterTheme) && r.theme !== filterTheme) return false;
      if (needle) {
        const hay = `${r.recipient_km} ${r.recipient_en} ${r.recipient_role_km} ${r.recipient_role_en} ${r.company_name} ${r.recipient_email || ""} ${r.slug} ${r.token}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const nowIso = new Date().toISOString();
    const rows = filtered.slice(safeOffset, safeOffset + safeLimit).map((r) => ({
      ...r,
      has_guest_img: Boolean(r.guest_img),
      has_custom_sender_photo: Boolean(r.sender_photo),
      server_now: nowIso,
    }));
    const stats = {
      total: all.length,
      general_count: all.filter((r) => r.is_general).length,
      personal_count: all.filter((r) => !r.is_general).length,
      total_opens: all.reduce((sum, r) => sum + Number(r.open_count || 0), 0),
      opened_envelopes: all.filter((r) => Number(r.open_count || 0) > 0).length,
      emailed_envelopes: all.filter((r) => Number(r.email_send_count || 0) > 0).length,
      with_email_count: all.filter((r) => String(r.recipient_email || "").trim().length > 0).length,
    };
    return { rows, stats };
  }
  await ensureSchema(sql);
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
        template_version,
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
        recipient_email,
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
        email_sent_at,
        email_send_count,
        email_last_status,
        email_last_error,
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
          OR recipient_email ILIKE ${searchPattern}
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
        COUNT(*) FILTER (WHERE open_count > 0)::int AS opened_envelopes,
        COUNT(*) FILTER (WHERE email_send_count > 0)::int AS emailed_envelopes,
        COUNT(*) FILTER (WHERE LENGTH(TRIM(recipient_email)) > 0)::int AS with_email_count
      FROM envelopes
    `,
  ]);

  const stats = statsRows[0] || {
    total: 0,
    general_count: 0,
    personal_count: 0,
    total_opens: 0,
    opened_envelopes: 0,
    emailed_envelopes: 0,
    with_email_count: 0,
  };

  return { rows, stats };
}

/**
 * Fetches an envelope by its opaque token (read-only — never increments open_count).
 */
export async function getEnvelopeByToken(sql, token) {
  if (sql?.__isLocalStore) {
    const row = localEnvelopeStore.get(token);
    return row ? { ...row, server_now: new Date().toISOString() } : null;
  }
  await ensureSchema(sql);
  const rows = await sql`
    SELECT
      id,
      token,
      slug,
      page_type,
      template_version,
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
      recipient_email,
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
      email_sent_at,
      email_send_count,
      email_last_status,
      email_last_error,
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
  if (sql?.__isLocalStore) {
    const existing = localEnvelopeStore.get(token);
    if (!existing) return null;
    const updated = toLocalRow(data, existing);
    localEnvelopeStore.set(token, updated);
    return updated;
  }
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
      recipient_email = ${data.email || ""},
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
      template_version,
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
      recipient_email,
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
      email_sent_at,
      email_send_count,
      email_last_status,
      email_last_error,
      NOW() AS server_now
  `;

  return rows[0] ?? null;
}

/**
 * Records an email delivery attempt (success or failure) on an envelope row.
 * Optionally updates `recipient_email` when `saveEmail` is true.
 */
export async function recordEnvelopeEmailResult(
  sql,
  token,
  { recipientEmail = "", saveEmail = false, ok = true, error = "", mode = "send" } = {}
) {
  const cleanEmail = String(recipientEmail || "").trim().slice(0, 254);
  const cleanError = ok ? "" : String(error || "Email delivery failed.").trim().slice(0, 240);
  const isDraft = mode === "draft";
  const status = ok ? (isDraft ? "draft" : "sent") : "failed";
  const countAsSent = Boolean(ok && !isDraft);

  if (sql?.__isLocalStore) {
    const row = localEnvelopeStore.get(token);
    if (!row) return null;
    const nowIso = new Date().toISOString();
    if (saveEmail && cleanEmail) {
      row.recipient_email = cleanEmail;
    }
    if (countAsSent) {
      row.email_sent_at = nowIso;
      row.email_send_count = Number(row.email_send_count || 0) + 1;
    }
    row.email_last_status = status;
    row.email_last_error = cleanError;
    row.updated_at = nowIso;
    return { ...row, server_now: nowIso };
  }

  await ensureSchema(sql);
  const rows = await sql`
    UPDATE envelopes
    SET
      recipient_email = CASE
        WHEN ${Boolean(saveEmail)} AND LENGTH(${cleanEmail}) > 0 THEN ${cleanEmail}
        ELSE recipient_email
      END,
      email_sent_at = CASE WHEN ${countAsSent} THEN NOW() ELSE email_sent_at END,
      email_send_count = CASE WHEN ${countAsSent} THEN email_send_count + 1 ELSE email_send_count END,
      email_last_status = ${status},
      email_last_error = ${cleanError},
      updated_at = NOW()
    WHERE token = ${token}
    RETURNING
      id,
      token,
      slug,
      page_type,
      template_version,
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
      recipient_email,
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
      email_sent_at,
      email_send_count,
      email_last_status,
      email_last_error,
      NOW() AS server_now
  `;
  return rows[0] ?? null;
}

/**
 * Deletes an envelope by its token (admin management).
 */
export async function deleteEnvelopeByToken(sql, token) {
  if (sql?.__isLocalStore) {
    if (!localEnvelopeStore.has(token)) return null;
    localEnvelopeStore.delete(token);
    return { token };
  }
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
  if (sql?.__isLocalStore) {
    const row = localEnvelopeStore.get(token);
    if (!row) return null;
    const nowIso = new Date().toISOString();
    if (new Date(row.expires_at).getTime() <= Date.now()) return null;
    if (row.unlock_at && new Date(row.unlock_at).getTime() > Date.now()) return null;
    row.first_opened_at = row.first_opened_at || nowIso;
    row.last_opened_at = nowIso;
    row.open_count = Number(row.open_count || 0) + 1;
    return {
      token: row.token,
      first_opened_at: row.first_opened_at,
      last_opened_at: row.last_opened_at,
      open_count: row.open_count,
      server_now: nowIso,
    };
  }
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

const GMAIL_BRIDGE_SETTING_KEYS = [
  "gmail_bridge_webhook_url",
  "gmail_bridge_webhook_secret",
  "gmail_bridge_from_email",
  "gmail_bridge_from_name",
];

/**
 * Reads optional admin-configured Google Apps Script Gmail Bridge settings from DB.
 */
export async function getGmailBridgeSettings(sql) {
  if (!sql) {
    return { webhookUrl: "", webhookSecret: "", fromEmail: "", fromName: "", updatedAt: null };
  }
  if (sql?.__isLocalStore) {
    return {
      webhookUrl: localSettingsStore.get("gmail_bridge_webhook_url")?.value || "",
      webhookSecret: localSettingsStore.get("gmail_bridge_webhook_secret")?.value || "",
      fromEmail: localSettingsStore.get("gmail_bridge_from_email")?.value || "",
      fromName: localSettingsStore.get("gmail_bridge_from_name")?.value || "",
      updatedAt: localSettingsStore.get("gmail_bridge_webhook_url")?.updatedAt || null,
    };
  }
  await ensureSchema(sql);
  const rows = await sql`
    SELECT key, value, updated_at
    FROM app_settings
    WHERE key = ANY(${GMAIL_BRIDGE_SETTING_KEYS})
  `;
  const map = new Map(rows.map((r) => [r.key, r]));
  return {
    webhookUrl: map.get("gmail_bridge_webhook_url")?.value || "",
    webhookSecret: map.get("gmail_bridge_webhook_secret")?.value || "",
    fromEmail: map.get("gmail_bridge_from_email")?.value || "",
    fromName: map.get("gmail_bridge_from_name")?.value || "",
    updatedAt: map.get("gmail_bridge_webhook_url")?.updated_at || null,
  };
}

/**
 * Saves admin-configured Google Apps Script Gmail Bridge settings into DB (zero Vercel redeploy).
 */
export async function saveGmailBridgeSettings(
  sql,
  { webhookUrl = "", webhookSecret = "", fromEmail = "", fromName = "" } = {}
) {
  const entries = [
    ["gmail_bridge_webhook_url", String(webhookUrl || "").trim()],
    ["gmail_bridge_webhook_secret", String(webhookSecret || "").trim()],
    ["gmail_bridge_from_email", String(fromEmail || "").trim().toLowerCase()],
    ["gmail_bridge_from_name", String(fromName || "").trim()],
  ];

  if (sql?.__isLocalStore) {
    const nowIso = new Date().toISOString();
    for (const [k, v] of entries) {
      localSettingsStore.set(k, { value: v, updatedAt: nowIso });
    }
    return getGmailBridgeSettings(sql);
  }

  await ensureSchema(sql);
  await sql.transaction(
    entries.map(
      ([k, v]) => sql`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (${k}, ${v}, NOW())
        ON CONFLICT (key)
        DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `
    )
  );
  return getGmailBridgeSettings(sql);
}

/**
 * Clears DB-saved Gmail Bridge settings.
 */
export async function clearGmailBridgeSettings(sql) {
  if (!sql) return;
  if (sql?.__isLocalStore) {
    for (const k of GMAIL_BRIDGE_SETTING_KEYS) {
      localSettingsStore.delete(k);
    }
    return;
  }
  await ensureSchema(sql);
  await sql`
    DELETE FROM app_settings
    WHERE key = ANY(${GMAIL_BRIDGE_SETTING_KEYS})
  `;
}
