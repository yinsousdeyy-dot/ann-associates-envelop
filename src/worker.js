import {
  checkAndIncrementRateLimit,
  createDb,
  createEnvelope,
  getEnvelopeByToken,
  pingDatabase,
  recordEnvelopeOpen,
} from "./db.js";
import {
  applySecurityHeaders,
  escapeHtml,
  formatPhnomPenhTime,
  generateOpaqueToken,
  hashClientIp,
  timingSafeEqualStrings,
} from "./security.js";
import { isValidToken, validateCreateEnvelopeInput } from "./validation.js";

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  applySecurityHeaders(headers, { isApi: true });
  return new Response(JSON.stringify(payload), { status, headers });
}

function getClientIp(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}

function serializeEnvelopeForClient(row) {
  const serverNowMs = new Date(row.server_now || Date.now()).getTime();
  const unlockMs = row.unlock_at ? new Date(row.unlock_at).getTime() : null;
  const expiresMs = new Date(row.expires_at).getTime();
  const isLocked = unlockMs !== null && unlockMs > serverNowMs;
  const isExpired = expiresMs <= serverNowMs;

  return {
    token: row.token,
    pageType: row.page_type,
    firm: row.firm,
    theme: row.theme,
    tone: row.tone,
    showCorp: Boolean(row.show_corp),
    from: row.from_label || "",
    km: row.recipient_km || "",
    en: row.recipient_en || "",
    msg: row.personal_note || "",
    createdAt: row.created_at,
    createdAtLocal: formatPhnomPenhTime(row.created_at),
    unlockAt: row.unlock_at,
    unlockAtLocal: row.unlock_at ? formatPhnomPenhTime(row.unlock_at) : null,
    expiresAt: row.expires_at,
    expiresAtLocal: formatPhnomPenhTime(row.expires_at),
    firstOpenedAt: row.first_opened_at,
    lastOpenedAt: row.last_opened_at,
    openCount: Number(row.open_count ?? 0),
    serverNow: row.server_now || new Date().toISOString(),
    isLocked,
    isExpired,
  };
}

/**
 * Authorizes envelope creation via EITHER:
 *   1. Cloudflare Access authenticated identity header (when ALLOW_CF_ACCESS !== "false"), OR
 *   2. Constant-time verified shared secret passcode (`X-Creator-Passcode` header)
 * No user accounts or login tables required.
 */
async function authorizeCreator(request, env, sql, ipHash) {
  const allowCfAccess = String(env.ALLOW_CF_ACCESS ?? "true").toLowerCase() !== "false";
  const cfAccessEmail = request.headers.get("Cf-Access-Authenticated-User-Email")?.trim();
  const cfAccessJwt = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();

  if (allowCfAccess && cfAccessEmail && cfAccessJwt) {
    return { authorized: true, actor: `cf-access:${cfAccessEmail.slice(0, 100)}` };
  }

  const expectedPasscode = env.CREATOR_PASSCODE;
  if (!expectedPasscode) {
    return {
      authorized: false,
      status: 503,
      error: "Server creator passcode is not configured yet.",
    };
  }

  const authFailLimit = Number(env.RATE_LIMIT_AUTH_FAIL_PER_15M || 8);
  const providedPasscode = request.headers.get("X-Creator-Passcode") || "";

  const isMatch = providedPasscode.length > 0 && (await timingSafeEqualStrings(providedPasscode, expectedPasscode));
  if (!isMatch) {
    // Count failed passcode attempts to stop brute-force guessing
    const failStatus = await checkAndIncrementRateLimit(
      sql,
      `auth-fail:${ipHash}`,
      15 * 60,
      authFailLimit
    );
    if (!failStatus.allowed) {
      return {
        authorized: false,
        status: 429,
        retryAfter: failStatus.retryAfterSeconds,
        error: "Too many invalid passcode attempts. Please try again later.",
      };
    }
    return {
      authorized: false,
      status: 401,
      error: "Invalid or missing creator passcode.",
    };
  }

  return { authorized: true, actor: "passcode" };
}

function renderStatusHtmlPage({ status, titleKm, titleEn, messageKm, messageEn }) {
  const html = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(titleEn)} | Ann &amp; Associates</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      background: radial-gradient(ellipse 80% 60% at 50% 25%, #0e3a2d 0%, #051c16 62%, #03110d 100%);
      color: #f7f2e7;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      text-align: center;
    }
    main {
      max-width: 28rem;
      padding: 2rem 1.75rem;
      border-radius: 1rem;
      border: 1px solid rgba(248, 239, 196, 0.28);
      background: rgba(5, 24, 19, 0.84);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    }
    .code {
      font-size: 0.78rem;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: #f8efc4;
      opacity: 0.85;
      margin: 0 0 0.75rem;
    }
    h1 {
      margin: 0 0 0.35rem;
      font-size: 1.35rem;
      color: #f8efc4;
    }
    h2 {
      margin: 0 0 1rem;
      font-size: 0.92rem;
      font-weight: 500;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #d6cab0;
    }
    p {
      margin: 0.5rem 0 0;
      line-height: 1.7;
      color: #e9e0cc;
      font-size: 0.95rem;
    }
  </style>
</head>
<body>
  <main>
    <p class="code">Ann &amp; Associates • ${escapeHtml(String(status))}</p>
    <h1>${escapeHtml(titleKm)}</h1>
    <h2>${escapeHtml(titleEn)}</h2>
    <p>${escapeHtml(messageKm)}</p>
    <p>${escapeHtml(messageEn)}</p>
  </main>
</body>
</html>`;

  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
  applySecurityHeaders(headers, { isPrivateInvite: true });
  return new Response(html, { status, headers });
}

function injectDynamicOgMeta(html, { url, title, description }) {
  const safeUrl = escapeHtml(url);
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);

  return html
    .replace(/<meta\s+property="og:url"\s+content="[^"]*">/i, `<meta property="og:url" content="${safeUrl}">`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*">/i, `<meta property="og:title" content="${safeTitle}">`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*">/i, `<meta property="og:description" content="${safeDesc}">`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*">/i, `<meta name="twitter:title" content="${safeTitle}">`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*">/i, `<meta name="twitter:description" content="${safeDesc}">`);
}

async function handleApiHealth(env) {
  try {
    const sql = createDb(env);
    const serverNow = await pingDatabase(sql);
    return jsonResponse({
      ok: true,
      database: "neon-postgresql",
      serverNow,
      serverNowPhnomPenh: formatPhnomPenhTime(serverNow),
    });
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: "Database health check failed.",
        detail: err instanceof Error ? err.message : "Unknown error",
      },
      503
    );
  }
}

async function handleCreateEnvelope(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  // Enforce JSON Content-Type and reasonable payload size ceiling
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 8192) {
    return jsonResponse({ error: "Request body too large." }, 413);
  }

  let sql;
  try {
    sql = createDb(env);
  } catch {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");

  // 1. Authenticate creator (Cloudflare Access or Shared Secret Passcode)
  const auth = await authorizeCreator(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse({ error: auth.error }, auth.status, extraHeaders);
  }

  // 2. Enforce distributed per-IP creation rate limit
  const createLimit = Number(env.RATE_LIMIT_CREATE_PER_HOUR || 40);
  const rate = await checkAndIncrementRateLimit(sql, `create:${ipHash}`, 3600, createLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Creation rate limit exceeded. Please try again shortly." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  // 3. Parse & strictly validate input body
  let body;
  try {
    const rawText = await request.text();
    if (rawText.length > 8192) {
      return jsonResponse({ error: "Request body too large." }, 413);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const defaultExpiryDays = Number(env.DEFAULT_EXPIRY_DAYS || 90);
  const validated = validateCreateEnvelopeInput(body, { defaultExpiryDays });
  if (!validated.ok) {
    return jsonResponse(
      { error: validated.error, field: validated.field || null },
      400
    );
  }

  // 4. Generate 128-bit CSPRNG opaque short token & persist immutable row
  const token = generateOpaqueToken(22);
  const row = await createEnvelope(sql, {
    ...validated.value,
    token,
    creatorActor: auth.actor,
    creatorIpHash: ipHash,
  });

  if (!row) {
    return jsonResponse({ error: "Failed to create envelope link." }, 500);
  }

  const origin = new URL(request.url).origin;
  const shortUrl = `${origin}/e/${row.token}`;

  return jsonResponse(
    {
      token: row.token,
      shortUrl,
      envelope: serializeEnvelopeForClient(row),
    },
    201,
    {
      "X-RateLimit-Remaining": String(rate.remaining),
    }
  );
}

async function handleGetEnvelopeApi(token, env) {
  if (!isValidToken(token)) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  let sql;
  try {
    sql = createDb(env);
  } catch {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const row = await getEnvelopeByToken(sql, token);
  if (!row) {
    return jsonResponse({ error: "Envelope not found." }, 404);
  }

  const serialized = serializeEnvelopeForClient(row);
  if (serialized.isExpired) {
    return jsonResponse(
      {
        error: "This invitation envelope has expired.",
        expiredAt: serialized.expiresAt,
      },
      410
    );
  }

  return jsonResponse({ envelope: serialized }, 200);
}

async function handleOpenEnvelopeApi(token, request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }
  if (!isValidToken(token)) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  let sql;
  try {
    sql = createDb(env);
  } catch {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  // Light per-IP open rate limit (prevents open_count inflation spam)
  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const rate = await checkAndIncrementRateLimit(sql, `open:${ipHash}:${token}`, 60, 12);
  if (!rate.allowed) {
    return jsonResponse({ error: "Too many open requests." }, 429, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  const updated = await recordEnvelopeOpen(sql, token);
  if (!updated) {
    const existing = await getEnvelopeByToken(sql, token);
    if (!existing) {
      return jsonResponse({ error: "Envelope not found." }, 404);
    }
    const serialized = serializeEnvelopeForClient(existing);
    if (serialized.isExpired) {
      return jsonResponse({ error: "Envelope has expired." }, 410);
    }
    if (serialized.isLocked) {
      return jsonResponse(
        {
          error: "This envelope is scheduled to unlock later.",
          unlockAt: serialized.unlockAt,
          unlockAtLocal: serialized.unlockAtLocal,
        },
        423
      );
    }
    return jsonResponse({ error: "Unable to open envelope." }, 400);
  }

  return jsonResponse(
    {
      token: updated.token,
      firstOpenedAt: updated.first_opened_at,
      lastOpenedAt: updated.last_opened_at,
      openCount: Number(updated.open_count),
    },
    200
  );
}

async function handleShortLinkPage(token, request, env) {
  if (!isValidToken(token)) {
    return renderStatusHtmlPage({
      status: 404,
      titleKm: "រកមិនឃើញសំបុត្រជូនពរនេះទេ",
      titleEn: "Invitation Not Found",
      messageKm: "លីងសំបុត្រជូនពរនេះមិនត្រឹមត្រូវ ឬមិនមានក្នុងប្រព័ន្ធឡើយ។",
      messageEn: "This invitation link is invalid or does not exist.",
    });
  }

  let row;
  try {
    const sql = createDb(env);
    row = await getEnvelopeByToken(sql, token);
  } catch {
    return renderStatusHtmlPage({
      status: 503,
      titleKm: "ប្រព័ន្ធកំពុងរៀបចំ",
      titleEn: "Service Temporarily Unavailable",
      messageKm: "សូមព្យាយាមបើកម្តងទៀតនៅពេលបន្តិចទៀត។",
      messageEn: "Please try opening your invitation again in a moment.",
    });
  }

  if (!row) {
    return renderStatusHtmlPage({
      status: 404,
      titleKm: "រកមិនឃើញសំបុត្រជូនពរនេះទេ",
      titleEn: "Invitation Not Found",
      messageKm: "លីងសំបុត្រជូនពរនេះមិនត្រឹមត្រូវ ឬត្រូវបានលុបចោល។",
      messageEn: "This invitation link could not be found.",
    });
  }

  const serialized = serializeEnvelopeForClient(row);
  if (serialized.isExpired) {
    return renderStatusHtmlPage({
      status: 410,
      titleKm: "សំបុត្រជូនពរនេះបានផុតកំណត់ហើយ",
      titleEn: "Invitation Expired",
      messageKm: "សំបុត្រជូនពរឆ្នាំថ្មីនេះបានផុតសុពលភាពហើយ។",
      messageEn: "This New Year 2027 invitation link has expired.",
    });
  }

  // Fetch the corresponding static HTML shell from Cloudflare Workers Assets.
  // Use canonical directory URLs ("/" and "/firmfounder/") because Cloudflare Assets
  // auto-redirects "/index.html" -> "/" with 307 by default.
  const assetPath = serialized.pageType === "founder" ? "/firmfounder/" : "/";
  const assetUrl = new URL(assetPath, request.url);
  let assetResp = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (assetResp.status >= 300 && assetResp.status < 400) {
    const loc = assetResp.headers.get("Location");
    if (loc) {
      assetResp = await env.ASSETS.fetch(new Request(new URL(loc, request.url).toString(), { method: "GET" }));
    }
  }
  let html = await assetResp.text();

  const receiverLabel = serialized.km || serialized.en || "ភ្ញៀវកិត្តិយស";
  const senderLabel = serialized.pageType === "founder" ? "លោក អាន សុវឌ្ឍនា" : (serialized.from || "Ann & Associates");
  const ogTitle = `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverLabel}`;
  const ogDesc = `សំបុត្រជូនពរឆ្នាំថ្មី ២០២៧ ពី ${senderLabel} — Tap the gold wax seal to open your personal New Year surprise.`;

  html = injectDynamicOgMeta(html, {
    url: new URL(`/e/${serialized.token}`, request.url).toString(),
    title: ogTitle,
    description: ogDesc,
  });

  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
  applySecurityHeaders(headers, { isPrivateInvite: true });
  return new Response(html, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. API routes
    if (pathname === "/api/health") {
      return handleApiHealth(env);
    }

    if (pathname === "/api/envelopes") {
      return handleCreateEnvelope(request, env);
    }

    const apiOpenMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/open$/);
    if (apiOpenMatch) {
      return handleOpenEnvelopeApi(apiOpenMatch[1], request, env);
    }

    const apiGetMatch = pathname.match(/^\/api\/envelopes\/([^/]+)$/);
    if (apiGetMatch) {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET" });
      }
      return handleGetEnvelopeApi(apiGetMatch[1], env);
    }

    // 2. Tamper-proof short invite page route (/e/:token)
    const shortLinkMatch = pathname.match(/^\/e\/([^/]+)\/?$/);
    if (shortLinkMatch) {
      return handleShortLinkPage(shortLinkMatch[1], request, env);
    }

    // 3. Static assets fallback (/, /firmfounder/, images, logos)
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    applySecurityHeaders(headers, { isPrivateInvite: false, isApi: false });
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
