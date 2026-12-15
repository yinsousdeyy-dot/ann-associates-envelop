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
  serializeJsonForScript,
  timingSafeEqualStrings,
} from "./security.js";
import {
  buildReceiverSlug,
  buildShortPath,
  extractTokenFromShortParam,
  validateCreateEnvelopeInput,
} from "./validation.js";

const MAX_CREATE_BODY_BYTES = 160 * 1024; // 160 KB (accommodates 2 compressed portrait photos + metadata)

const FIRM_DISPLAY_NAMES = {
  coltd: "Ann & Associates Co., Ltd.",
  lawfirm: "Ann & Associates Law Firm",
  academy: "Ann & Associates Academy",
};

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

function isPasscodeConfigured(env) {
  return typeof env.CREATOR_PASSCODE === "string" && env.CREATOR_PASSCODE.trim().length > 0;
}

function getCfAccessIdentity(request, env) {
  const allowCfAccess = String(env.ALLOW_CF_ACCESS ?? "true").toLowerCase() !== "false";
  if (!allowCfAccess) return null;
  const email = request.headers.get("Cf-Access-Authenticated-User-Email")?.trim();
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();
  return email && jwt ? email.slice(0, 100) : null;
}

function serializeEnvelopeForClient(row) {
  const serverNowMs = new Date(row.server_now || Date.now()).getTime();
  const unlockMs = row.unlock_at ? new Date(row.unlock_at).getTime() : null;
  const expiresMs = new Date(row.expires_at).getTime();
  const isLocked = unlockMs !== null && unlockMs > serverNowMs;
  const isExpired = expiresMs <= serverNowMs;
  const effectiveSlug =
    (row.slug || "").trim() ||
    buildReceiverSlug({ en: row.recipient_en || "", km: row.recipient_km || "" });

  return {
    token: row.token,
    slug: effectiveSlug,
    shortPath: buildShortPath(row.token, effectiveSlug),
    pageType: row.page_type,
    firm: row.firm,
    theme: row.theme,
    tone: row.tone,
    showCorp: Boolean(row.show_corp),
    from: row.from_label || "",
    km: row.recipient_km || "",
    en: row.recipient_en || "",
    roleKm: row.recipient_role_km || "",
    roleEn: row.recipient_role_en || "",
    msg: row.personal_note || "",
    guestImg: row.guest_img || "",
    senderKm: row.sender_km || "",
    senderEn: row.sender_en || "",
    senderTitleKm: row.sender_title_km || "",
    senderTitleEn: row.sender_title_en || "",
    hasCustomTitleKm: Boolean(row.has_custom_title_km),
    hasCustomTitleEn: Boolean(row.has_custom_title_en),
    senderPhoto: row.sender_photo || "",
    showSenderPhoto: row.show_sender_photo !== false,
    hasCustomSender: Boolean(row.has_custom_sender),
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
 * Authorizes envelope creation via:
 *   1. Cloudflare Access authenticated identity header (when ALLOW_CF_ACCESS !== "false"), OR
 *   2. Constant-time verified shared secret passcode (`X-Creator-Passcode`) when `CREATOR_PASSCODE` is set, OR
 *   3. Open creation (still rate-limited per IP) when `CREATOR_PASSCODE` is unset/empty.
 */
async function authorizeCreator(request, env, sql, ipHash) {
  const cfEmail = getCfAccessIdentity(request, env);
  if (cfEmail) {
    return { authorized: true, actor: `cf-access:${cfEmail}` };
  }

  const expectedPasscode = typeof env.CREATOR_PASSCODE === "string" ? env.CREATOR_PASSCODE.trim() : "";
  if (!expectedPasscode) {
    return { authorized: true, actor: "open" };
  }

  const authFailLimit = Number(env.RATE_LIMIT_AUTH_FAIL_PER_15M || 8);
  const providedPasscode = (request.headers.get("X-Creator-Passcode") || "").trim();

  const isMatch =
    providedPasscode.length > 0 &&
    (await timingSafeEqualStrings(providedPasscode, expectedPasscode));

  if (!isMatch) {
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
        requiresPasscode: true,
        error: "Too many invalid passcode attempts. Please try again later.",
      };
    }
    return {
      authorized: false,
      status: 401,
      requiresPasscode: true,
      error: "Creator passcode is required to generate a short link.",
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
      background: radial-gradient(ellipse 80% 60% at 50% 25%, #5c271c 0%, #2b110c 62%, #180805 100%);
      color: #fbf4e9;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      text-align: center;
    }
    main {
      max-width: 28rem;
      padding: 2rem 1.75rem;
      border-radius: 1rem;
      border: 1px solid rgba(248, 239, 196, 0.28);
      background: rgba(42, 16, 11, 0.88);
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
      color: #e8d5c2;
    }
    p {
      margin: 0.5rem 0 0;
      line-height: 1.7;
      color: #f2e5d5;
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

function upsertMetaTag(html, attrName, attrValue, contentValue) {
  const escapedContent = escapeHtml(contentValue);
  const tag = `<meta ${attrName}="${attrValue}" content="${escapedContent}">`;
  const regex = new RegExp(`<meta\\s+${attrName}="${attrValue}"\\s+content="[^"]*">`, "i");
  if (regex.test(html)) {
    return html.replace(regex, tag);
  }
  return html.replace(/<\/head>/i, `  ${tag}\n</head>`);
}

function injectDynamicOgAndBootstrap(html, { pageTitle, siteName, url, title, description, imageUrl, bootstrapData }) {
  let out = html;

  if (pageTitle) {
    out = out.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(pageTitle)}</title>`);
  }

  out = upsertMetaTag(out, "property", "og:site_name", siteName);
  out = upsertMetaTag(out, "property", "og:url", url);
  out = upsertMetaTag(out, "property", "og:title", title);
  out = upsertMetaTag(out, "property", "og:description", description);
  out = upsertMetaTag(out, "property", "og:image", imageUrl);
  out = upsertMetaTag(out, "name", "twitter:title", title);
  out = upsertMetaTag(out, "name", "twitter:description", description);
  out = upsertMetaTag(out, "name", "twitter:image", imageUrl);

  if (bootstrapData) {
    const scriptTag = `<script id="envelope-bootstrap" type="application/json">${serializeJsonForScript(bootstrapData)}</script>`;
    out = out.replace(/<\/head>/i, `  ${scriptTag}\n</head>`);
  }

  return out;
}

async function handleApiConfig(request, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET" });
  }
  const cfEmail = getCfAccessIdentity(request, env);
  return jsonResponse({
    ok: true,
    passcodeRequired: !cfEmail && isPasscodeConfigured(env),
    cfAccessAuthenticated: Boolean(cfEmail),
    databaseConfigured: Boolean(env.DATABASE_URL),
  });
}

async function handleApiHealth(env) {
  try {
    const sql = createDb(env);
    const serverNow = await pingDatabase(sql);
    return jsonResponse({
      ok: true,
      database: "neon-postgresql",
      passcodeRequired: isPasscodeConfigured(env),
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

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_CREATE_BODY_BYTES) {
    return jsonResponse({ error: "Request body too large." }, 413);
  }

  let sql;
  try {
    sql = createDb(env);
  } catch {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");

  // 1. Authorize creator (Cloudflare Access, optional shared passcode, or open)
  const auth = await authorizeCreator(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      {
        error: auth.error,
        requiresPasscode: Boolean(auth.requiresPasscode),
      },
      auth.status,
      extraHeaders
    );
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
    if (rawText.length > MAX_CREATE_BODY_BYTES) {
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

  // 4. Generate compact 12-char CSPRNG Base62 token & persist immutable row in Neon
  const token = generateOpaqueToken(12);
  let row;
  try {
    row = await createEnvelope(sql, {
      ...validated.value,
      token,
      creatorActor: auth.actor,
      creatorIpHash: ipHash,
    });
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to save envelope to database.",
        detail: err instanceof Error ? err.message : "Database error",
      },
      500
    );
  }

  if (!row) {
    return jsonResponse({ error: "Failed to create envelope link." }, 500);
  }

  const serialized = serializeEnvelopeForClient(row);
  const origin = new URL(request.url).origin;
  const shortUrl = `${origin}${serialized.shortPath}`;

  return jsonResponse(
    {
      token: serialized.token,
      slug: serialized.slug,
      shortPath: serialized.shortPath,
      shortUrl,
      envelope: serialized,
    },
    201,
    {
      "X-RateLimit-Remaining": String(rate.remaining),
    }
  );
}

async function handleGetEnvelopeApi(rawId, env) {
  const parsed = extractTokenFromShortParam(rawId);
  if (!parsed) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  let sql;
  try {
    sql = createDb(env);
  } catch {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const row = await getEnvelopeByToken(sql, parsed.token);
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

async function handleOpenEnvelopeApi(rawId, request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  const parsed = extractTokenFromShortParam(rawId);
  if (!parsed) {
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
  const rate = await checkAndIncrementRateLimit(sql, `open:${ipHash}:${parsed.token}`, 60, 12);
  if (!rate.allowed) {
    return jsonResponse({ error: "Too many open requests." }, 429, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  const updated = await recordEnvelopeOpen(sql, parsed.token);
  if (!updated) {
    const existing = await getEnvelopeByToken(sql, parsed.token);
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

async function handleShortLinkPage(rawParam, request, env, { enforceCanonicalSlug = false } = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const parsed = extractTokenFromShortParam(rawParam);
  if (!parsed) {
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
    row = await getEnvelopeByToken(sql, parsed.token);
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

  const reqUrl = new URL(request.url);
  const canonicalUrl = new URL(serialized.shortPath, reqUrl.origin).toString();

  // Prevent tampering with the receiver name in `/to/<slug>-<token>`: redirect to the true DB slug.
  if (enforceCanonicalSlug && serialized.slug && parsed.slug !== serialized.slug) {
    return Response.redirect(canonicalUrl, 302);
  }

  // Fetch the root static HTML shell ("/") from Cloudflare Workers Assets.
  // The founder greeting experience now lives directly at "/" (no /firmfounder URL path).
  const assetPath = "/";
  const assetUrl = new URL(assetPath, reqUrl.origin);
  let assetResp = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (assetResp.status >= 300 && assetResp.status < 400) {
    const loc = assetResp.headers.get("Location");
    if (loc) {
      assetResp = await env.ASSETS.fetch(new Request(new URL(loc, reqUrl.origin).toString(), { method: "GET" }));
    }
  }
  let html = await assetResp.text();

  const receiverPrimary = serialized.km || serialized.en || "ភ្ញៀវកិត្តិយស";
  const hasDistinctEn =
    Boolean(serialized.km) &&
    Boolean(serialized.en) &&
    serialized.km.toLowerCase() !== serialized.en.toLowerCase();

  // `og:site_name` is rendered by Telegram in the top colored header line of the link preview card,
  // replacing `ann-associates-envelop.yinsousdeyy.workers.dev` with the receiver's name.
  const combinedReceiver = hasDistinctEn ? `${serialized.km} • ${serialized.en}` : receiverPrimary;
  const ogSiteName = combinedReceiver.length <= 48 ? combinedReceiver : receiverPrimary;

  const senderLabel =
    serialized.pageType === "founder"
      ? (serialized.hasCustomSender && (serialized.senderKm || serialized.senderEn)) || "លោក អាន សុវឌ្ឍនា"
      : serialized.from || FIRM_DISPLAY_NAMES[serialized.firm] || "Ann & Associates";

  const receiverRole = serialized.roleKm || serialized.roleEn;
  const receiverWithRole = receiverRole ? `${receiverPrimary} (${receiverRole})` : receiverPrimary;

  const ogTitle = `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
  const ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ជូន ${receiverWithRole} — Tap the gold wax seal to open your personal New Year 2027 surprise.`;
  const pageTitle = `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary} | ${senderLabel}`;
  const ogImageUrl = new URL("/envelope-preview.jpg", reqUrl.origin).toString();

  html = injectDynamicOgAndBootstrap(html, {
    pageTitle,
    siteName: ogSiteName,
    url: canonicalUrl,
    title: ogTitle,
    description: ogDesc,
    imageUrl: ogImageUrl,
    bootstrapData: serialized,
  });

  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
  applySecurityHeaders(headers, { isPrivateInvite: true });
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Clean JSON API routes
    if (pathname === "/api/health") {
      return handleApiHealth(env);
    }

    if (pathname === "/api/config") {
      return handleApiConfig(request, env);
    }

    if (pathname === "/api/envelopes") {
      return handleCreateEnvelope(request, env);
    }

    const apiOpenMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/open\/?$/);
    if (apiOpenMatch) {
      return handleOpenEnvelopeApi(apiOpenMatch[1], request, env);
    }

    const apiGetMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/?$/);
    if (apiGetMatch) {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET" });
      }
      return handleGetEnvelopeApi(apiGetMatch[1], env);
    }

    // 2. Clean receiver-named short invite route (`/to/<receiver-name>-<token>`)
    const receiverShortMatch = pathname.match(/^\/to\/([^/]+)\/?$/);
    if (receiverShortMatch) {
      return handleShortLinkPage(receiverShortMatch[1], request, env, { enforceCanonicalSlug: true });
    }

    // 3. Backwards-compatible short invite route (`/e/:token`)
    const legacyShortMatch = pathname.match(/^\/e\/([^/]+)\/?$/);
    if (legacyShortMatch) {
      return handleShortLinkPage(legacyShortMatch[1], request, env, { enforceCanonicalSlug: false });
    }

    // 3b. Permanently redirect legacy /firmfounder path to root "/" (never show /firmfounder in URL)
    if (pathname === "/firmfounder" || pathname === "/firmfounder/" || pathname === "/firmfounder/index.html") {
      const target = new URL("/", url.origin);
      target.search = url.search;
      return Response.redirect(target.toString(), 301);
    }

    // 4. Static assets fallback (/, images, logos)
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
