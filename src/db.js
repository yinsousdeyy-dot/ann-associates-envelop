import { neon } from "@neondatabase/serverless";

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

export async function pingDatabase(sql) {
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

/**
 * Inserts a new immutable envelope row with server-authoritative UTC timestamps.
 */
export async function createEnvelope(sql, data) {
  const rows = await sql`
    INSERT INTO envelopes (
      token,
      page_type,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      personal_note,
      unlock_at,
      expires_at,
      creator_actor,
      creator_ip_hash
    )
    VALUES (
      ${data.token},
      ${data.pageType},
      ${data.firm},
      ${data.theme},
      ${data.tone},
      ${data.showCorp},
      ${data.fromLabel},
      ${data.km},
      ${data.en},
      ${data.msg},
      ${data.unlockAt}::timestamptz,
      ${data.expiresAt}::timestamptz,
      ${data.creatorActor},
      ${data.creatorIpHash}
    )
    RETURNING
      token,
      page_type,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      personal_note,
      created_at,
      unlock_at,
      expires_at,
      first_opened_at,
      last_opened_at,
      open_count
  `;

  return rows[0] ?? null;
}

/**
 * Fetches an envelope by its opaque token (read-only — never increments open_count).
 */
export async function getEnvelopeByToken(sql, token) {
  const rows = await sql`
    SELECT
      token,
      page_type,
      firm,
      theme,
      tone,
      show_corp,
      from_label,
      recipient_km,
      recipient_en,
      personal_note,
      created_at,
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
 * Atomically records a genuine guest open event (only when envelope is active & unlocked).
 */
export async function recordEnvelopeOpen(sql, token) {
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
