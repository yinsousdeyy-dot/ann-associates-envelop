import {
  ADMIN_SESSION_REMEMBER_TTL,
  ADMIN_SESSION_SHORT_TTL,
  buildAdminSessionCookie,
  getAdminPassword,
  getAdminSessionSecret,
  hasValidAdminSession,
  signAdminSessionToken,
} from "./admin-auth.js";
import {
  checkAndIncrementRateLimit,
  clearGmailBridgeSettings,
  createDb,
  createEnvelope,
  createEnvelopesBulk,
  deleteEnvelopeByToken,
  getEnvelopeByToken,
  getGmailBridgeSettings,
  listEnvelopes,
  pingDatabase,
  recordEnvelopeEmailResult,
  recordEnvelopeOpen,
  saveGmailBridgeSettings,
  updateEnvelopeByToken,
} from "./db.js";
import { getEmailProviderStatus, sendEmailViaProvider } from "./email-provider.js";
import { buildEnvelopeEmail } from "../public/email-template.js";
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
  sanitizeEmail,
  validateBulkCreateInput,
  validateBulkSendEmailInput,
  validateCreateEnvelopeInput,
  validateGmailBridgeInput,
  validateSendEmailInput,
} from "./validation.js";

const MAX_CREATE_BODY_BYTES = 160 * 1024; // 160 KB (accommodates 2 compressed portrait photos + metadata)
const MAX_BULK_BODY_BYTES = 512 * 1024; // 512 KB (up to 200 CSV text rows per batch)
const NOINDEX_HEADER_VALUE = "noindex, nofollow, noarchive, nosnippet";

const FIRM_DISPLAY_NAMES = {
  coltd: "Ann & Associates Co., Ltd.",
  lawfirm: "Ann & Associates Law Firm",
  academy: "Ann & Associates Academy",
};

const CURRENT_TEMPLATE_VERSION = "version3";

const FROZEN_VERSION1_ASSET_PATHS = new Set([
  "/fonts/MiSansKhmer-Bold.ttf",
  "/fonts/MiSansKhmer-Medium.ttf",
  "/paper-pattern.png",
  "/paper-pattern.webp",
  "/envelope-preview.jpg",
  "/images/corner-ornament.png",
  "/images/corner-ornament.webp",
  "/images/founder-portrait.jpg",
  "/images/founder-portrait.webp",
  "/images/guest-frame.png",
  "/images/guest-frame.webp",
  "/images/logo-academy.png",
  "/images/logo-academy.webp",
  "/images/logo-coltd-web.png",
  "/images/logo-coltd-web.webp",
  "/images/logo-law-firm.png",
  "/images/logo-law-firm.webp",
  "/images/email-envelope-academy.jpg",
  "/images/email-envelope-coltd.jpg",
  "/images/email-envelope-lawfirm.jpg",
]);

const FROZEN_VERSION2_ASSET_PATHS = new Set([
  ...FROZEN_VERSION1_ASSET_PATHS,
  "/csv-utils.js",
  "/email-template.js",
]);

const FROZEN_TEMPLATE_VERSIONS = Object.freeze({
  version1: Object.freeze({
    version: "version1",
    frozen: true,
    shellPath: "/_envelope-shell-version1",
    assetPrefix: "/frozen/version1",
    assetPaths: FROZEN_VERSION1_ASSET_PATHS,
  }),
  version2: Object.freeze({
    version: "version2",
    frozen: true,
    shellPath: "/_envelope-shell-version2",
    adminShellPath: "/_admin-shell-version2",
    assetPrefix: "/frozen/version2",
    assetPaths: FROZEN_VERSION2_ASSET_PATHS,
  }),
});

function isFrozenTemplateVersion(version) {
  return typeof version === "string" && Object.prototype.hasOwnProperty.call(FROZEN_TEMPLATE_VERSIONS, version);
}

function resolveTemplateConfig(version) {
  const clean = typeof version === "string" ? version.trim() : "";
  if (isFrozenTemplateVersion(clean)) {
    return FROZEN_TEMPLATE_VERSIONS[clean];
  }
  return {
    version: CURRENT_TEMPLATE_VERSION,
    frozen: false,
    shellPath: "/_envelope-shell",
    assetPrefix: "",
    assetPaths: null,
  };
}

function remapFrozenAssetSrc(src, templateCfg) {
  if (!src || !templateCfg?.frozen || !templateCfg.assetPrefix || !templateCfg.assetPaths) {
    return src;
  }
  const clean = String(src).trim();
  if (clean.startsWith(`${templateCfg.assetPrefix}/`)) return clean;
  return templateCfg.assetPaths.has(clean) ? `${templateCfg.assetPrefix}${clean}` : clean;
}

function applyPrivateNoIndexHeaders(headers, opts = {}) {
  applySecurityHeaders(headers, opts);
  headers.set("X-Robots-Tag", NOINDEX_HEADER_VALUE);
  return headers;
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  applyPrivateNoIndexHeaders(headers, { isApi: true });
  return new Response(JSON.stringify(payload), { status, headers });
}

function getClientIp(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}

function getCfAccessIdentity(request, env) {
  const allowCfAccess = String(env.ALLOW_CF_ACCESS ?? "true").toLowerCase() !== "false";
  if (!allowCfAccess) return null;
  const email = request.headers.get("Cf-Access-Authenticated-User-Email")?.trim();
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();
  return email && jwt ? email.slice(0, 100) : null;
}

function serializeEnvelopeForClient(row, { omitImages = false } = {}) {
  const serverNowMs = new Date(row.server_now || Date.now()).getTime();
  const unlockMs = row.unlock_at ? new Date(row.unlock_at).getTime() : null;
  const expiresMs = new Date(row.expires_at).getTime();
  const isLocked = unlockMs !== null && unlockMs > serverNowMs;
  const isExpired = expiresMs <= serverNowMs;
  const isGeneral = Boolean(row.is_general);
  const effectiveSlug =
    (row.slug || "").trim() ||
    buildReceiverSlug({
      en: row.recipient_en || "",
      km: row.recipient_km || "",
      isGeneral,
    });

  const hasGuestImg =
    row.has_guest_img !== undefined ? Boolean(row.has_guest_img) : Boolean(row.guest_img);
  const hasCustomSenderPhoto =
    row.has_custom_sender_photo !== undefined
      ? Boolean(row.has_custom_sender_photo)
      : Boolean(row.sender_photo);

  const hasCustomSender = Boolean(row.has_custom_sender);
  const rawSenderPhoto = omitImages ? "" : row.sender_photo || "";
  const isDefaultFounderImg = /founder-portrait\.(?:jpg|jpeg|webp|png)(?:$|[?#])/i.test(rawSenderPhoto);
  const effectiveHasCustomSenderPhoto = hasCustomSender
    ? Boolean(hasCustomSenderPhoto && !isDefaultFounderImg)
    : false;
  const effectiveSenderPhoto = hasCustomSender && !isDefaultFounderImg ? rawSenderPhoto : "";
  const effectiveShowSenderPhoto = hasCustomSender
    ? Boolean(row.show_sender_photo !== false && effectiveHasCustomSenderPhoto)
    : row.show_sender_photo !== false;

  const templateCfg = resolveTemplateConfig(row.template_version);
  const rawGuestImg = omitImages || isGeneral ? "" : row.guest_img || "";
  const effectiveGuestImg = remapFrozenAssetSrc(rawGuestImg, templateCfg);

  return {
    token: row.token,
    slug: effectiveSlug,
    shortPath: buildShortPath(row.token, effectiveSlug),
    pageType: row.page_type,
    templateVersion: templateCfg.version,
    isFrozen: templateCfg.frozen,
    isGeneral,
    firm: row.firm,
    theme: row.theme,
    tone: row.tone,
    showCorp: Boolean(row.show_corp),
    from: row.from_label || "",
    km: isGeneral ? "" : row.recipient_km || "",
    en: isGeneral ? "" : row.recipient_en || "",
    roleKm: isGeneral ? "" : row.recipient_role_km || "",
    roleEn: isGeneral ? "" : row.recipient_role_en || "",
    companyName: isGeneral ? "" : row.company_name || "",
    email: row.recipient_email || "",
    msg: row.personal_note || "",
    guestImg: effectiveGuestImg,
    hasGuestImg: isGeneral ? false : hasGuestImg,
    senderKm: hasCustomSender ? row.sender_km || "" : "",
    senderEn: hasCustomSender ? row.sender_en || "" : "",
    senderTitleKm: hasCustomSender ? row.sender_title_km || "" : "",
    senderTitleEn: hasCustomSender ? row.sender_title_en || "" : "",
    hasCustomTitleKm: hasCustomSender ? Boolean(row.sender_title_km) : false,
    hasCustomTitleEn: hasCustomSender ? Boolean(row.sender_title_en) : false,
    senderPhoto: remapFrozenAssetSrc(effectiveSenderPhoto, templateCfg),
    hasCustomSenderPhoto: effectiveHasCustomSenderPhoto,
    showSenderPhoto: effectiveShowSenderPhoto,
    hasCustomSender,
    createdAt: row.created_at,
    createdAtLocal: formatPhnomPenhTime(row.created_at),
    updatedAt: row.updated_at || row.created_at,
    updatedAtLocal: formatPhnomPenhTime(row.updated_at || row.created_at),
    unlockAt: row.unlock_at,
    unlockAtLocal: row.unlock_at ? formatPhnomPenhTime(row.unlock_at) : null,
    expiresAt: row.expires_at,
    expiresAtLocal: formatPhnomPenhTime(row.expires_at),
    firstOpenedAt: row.first_opened_at,
    lastOpenedAt: row.last_opened_at,
    lastOpenedAtLocal: row.last_opened_at ? formatPhnomPenhTime(row.last_opened_at) : null,
    openCount: Number(row.open_count ?? 0),
    emailSentAt: row.email_sent_at || null,
    emailSentAtLocal: row.email_sent_at ? formatPhnomPenhTime(row.email_sent_at) : null,
    emailSendCount: Number(row.email_send_count ?? 0),
    emailLastStatus: row.email_last_status || "",
    emailLastError: row.email_last_error || "",
    serverNow: row.server_now || new Date().toISOString(),
    isLocked,
    isExpired,
  };
}

/**
 * Strictly authorizes ALL Admin Portal & envelope creation/management operations.
 * Nobody except an authenticated Admin can list, create, bulk-generate, edit, or delete links.
 * Accepts:
 *   1. Cloudflare Access authenticated identity (when ALLOW_CF_ACCESS !== "false"), OR
 *   2. Signed HttpOnly admin session cookie (`ann_admin_session`), OR
 *   3. Constant-time verified `X-Admin-Password` / `X-Creator-Passcode` header matching
 *      `ADMIN_PASSWORD` (default: "firmAdmin@123").
 */
async function authorizeAdmin(request, env, sql, ipHash) {
  const cfEmail = getCfAccessIdentity(request, env);
  if (cfEmail) {
    return { authorized: true, actor: `cf-access:${cfEmail}` };
  }

  if (await hasValidAdminSession(request, env)) {
    return { authorized: true, actor: "admin-session" };
  }

  const expectedPassword = getAdminPassword(env);
  const providedPassword = (
    request.headers.get("X-Admin-Password") ||
    request.headers.get("X-Creator-Passcode") ||
    ""
  ).trim();

  if (
    providedPassword.length > 0 &&
    (await timingSafeEqualStrings(providedPassword, expectedPassword))
  ) {
    return { authorized: true, actor: "admin-password" };
  }

  if (providedPassword.length > 0 && sql) {
    const authFailLimit = Number(env.RATE_LIMIT_AUTH_FAIL_PER_15M || 8);
    const failStatus = await checkAndIncrementRateLimit(
      sql,
      `admin-auth-fail:${ipHash}`,
      15 * 60,
      authFailLimit
    );
    if (!failStatus.allowed) {
      return {
        authorized: false,
        status: 429,
        retryAfter: failStatus.retryAfterSeconds,
        requiresAdminLogin: true,
        error: "ព្យាយាមចូលច្រើនដងពេក សូមរង់ចាំបន្តិច • Too many invalid sign-in attempts. Please try again later.",
      };
    }
  }

  return {
    authorized: false,
    status: 401,
    requiresAdminLogin: true,
    error: "សូមចូលប្រើជា Admin ជាមុនសិន • Admin sign-in is required.",
  };
}

function renderStatusHtmlPage({ status, titleKm, titleEn, messageKm, messageEn }) {
  const html = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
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
  applyPrivateNoIndexHeaders(headers, { isPrivateInvite: true });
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

  out = upsertMetaTag(out, "name", "description", description);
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

function maskWebhookUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (s.length <= 48) return s;
  return `${s.slice(0, 38)}...${s.slice(-12)}`;
}

async function resolveEffectiveEmailEnv(env, sql) {
  const envStatus = getEmailProviderStatus(env);
  if (envStatus.configured) {
    return { effectiveEnv: env, status: envStatus, source: "env", savedBridge: null };
  }
  if (!sql) {
    return { effectiveEnv: env, status: envStatus, source: null, savedBridge: null };
  }
  try {
    const saved = await getGmailBridgeSettings(sql);
    if (saved && saved.webhookUrl) {
      const mergedEnv = {
        ...env,
        EMAIL_WEBHOOK_URL: saved.webhookUrl,
        EMAIL_WEBHOOK_SECRET: saved.webhookSecret || "",
        ...(saved.fromEmail ? { EMAIL_FROM: saved.fromEmail } : {}),
        ...(saved.fromName ? { EMAIL_FROM_NAME: saved.fromName } : {}),
      };
      const mergedStatus = getEmailProviderStatus(mergedEnv);
      if (mergedStatus.configured) {
        return { effectiveEnv: mergedEnv, status: mergedStatus, source: "database", savedBridge: saved };
      }
    }
  } catch {
    // Fall back cleanly if DB is temporarily unreachable on /api/config
  }
  return { effectiveEnv: env, status: envStatus, source: null, savedBridge: null };
}

async function handleApiConfig(request, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET" });
  }
  const cfEmail = getCfAccessIdentity(request, env);
  const adminAuthenticated = Boolean(cfEmail) || (await hasValidAdminSession(request, env));
  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }
  const { status: emailStatus, source: emailConfigSource } = await resolveEffectiveEmailEnv(env, sql);
  return jsonResponse({
    ok: true,
    buildVersion: env.BUILD_VERSION || "",
    passcodeRequired: !adminAuthenticated,
    adminAuthenticated,
    cfAccessAuthenticated: Boolean(cfEmail),
    databaseConfigured: Boolean(env.DATABASE_URL),
    emailConfigured: emailStatus.configured,
    emailConfigSource,
    emailProvider: emailStatus.provider,
    emailProviderLabel: emailStatus.providerLabel,
    emailSupportsDraft: emailStatus.provider === "webhook",
    emailFrom: emailStatus.fromEmail,
    emailFromName: emailStatus.fromName,
  });
}

async function handleAdminGmailBridgeApi(request, env) {
  if (!["GET", "PUT", "DELETE"].includes(request.method)) {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET, PUT, DELETE" });
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  if (request.method === "GET") {
    const { status, source, savedBridge } = await resolveEffectiveEmailEnv(env, sql);
    return jsonResponse({
      ok: true,
      configured: status.configured,
      source,
      provider: status.provider,
      providerLabel: status.providerLabel,
      supportsDraft: status.provider === "webhook",
      webhookUrlMasked: savedBridge ? maskWebhookUrl(savedBridge.webhookUrl) : "",
      hasSecret: Boolean(savedBridge?.webhookSecret),
      fromEmail: savedBridge?.fromEmail || status.fromEmail || "",
      fromName: savedBridge?.fromName || "",
    });
  }

  if (request.method === "DELETE") {
    await clearGmailBridgeSettings(sql);
    const { status, source } = await resolveEffectiveEmailEnv(env, sql);
    return jsonResponse({
      ok: true,
      configured: status.configured,
      source,
      provider: status.provider,
      providerLabel: status.providerLabel,
      supportsDraft: status.provider === "webhook",
    });
  }

  // PUT: Validate, verify Apps Script health check, and save to DB
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const validated = validateGmailBridgeInput(body);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error, field: validated.field || null }, 400);
  }

  if (validated.value.verifyConnection) {
    try {
      const probe = await fetch(validated.value.webhookUrl, {
        method: "GET",
        redirect: "follow",
        headers: { Accept: "application/json" },
      });
      const probeText = await probe.text();
      let probeJson = null;
      try {
        probeJson = JSON.parse(probeText);
      } catch {
        probeJson = null;
      }
      if (!probe.ok || !probeJson || probeJson.ok !== true) {
        const looksLikeGoogleLogin = /accounts\.google\.com|ServiceLogin|Sign in/i.test(probeText);
        return jsonResponse(
          {
            ok: false,
            error: looksLikeGoogleLogin
              ? 'Google Apps Script returned a login page. In script.google.com → Deploy → Manage deployments, set "Who has access" to "Anyone" and deploy again.'
              : `Could not verify Apps Script URL (HTTP ${probe.status}). Confirm you copied the Web App URL ending in /exec.`,
          },
          400
        );
      }
    } catch {
      return jsonResponse(
        {
          ok: false,
          error: "Unable to reach your Google Apps Script URL. Check the URL ending in /exec and try again.",
        },
        502
      );
    }
  }

  const saved = await saveGmailBridgeSettings(sql, validated.value);
  return jsonResponse({
    ok: true,
    configured: true,
    source: "database",
    provider: "webhook",
    providerLabel: "Gmail (Google Apps Script)",
    supportsDraft: true,
    webhookUrlMasked: maskWebhookUrl(saved.webhookUrl),
    hasSecret: Boolean(saved.webhookSecret),
    fromEmail: saved.fromEmail,
    fromName: saved.fromName,
  });
}

async function handleAdminSession(request, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET" });
  }
  const cfEmail = getCfAccessIdentity(request, env);
  const authenticated = Boolean(cfEmail) || (await hasValidAdminSession(request, env));
  return jsonResponse({
    ok: true,
    authenticated,
    actor: cfEmail ? `cf-access:${cfEmail}` : authenticated ? "admin-session" : null,
  });
}

async function handleAdminLogin(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const providedPassword = typeof body?.password === "string" ? body.password.trim() : "";
  const remember = body?.remember !== false;
  const expectedPassword = getAdminPassword(env);

  const isMatch =
    providedPassword.length > 0 &&
    (await timingSafeEqualStrings(providedPassword, expectedPassword));

  if (!isMatch) {
    try {
      const sql = createDb(env);
      const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
      const authFailLimit = Number(env.RATE_LIMIT_AUTH_FAIL_PER_15M || 8);
      const failStatus = await checkAndIncrementRateLimit(
        sql,
        `admin-auth-fail:${ipHash}`,
        15 * 60,
        authFailLimit
      );
      if (!failStatus.allowed) {
        return jsonResponse(
          {
            ok: false,
            error: "ព្យាយាមចូលច្រើនដងពេក សូមរង់ចាំបន្តិច • Too many invalid sign-in attempts. Please try again later.",
          },
          429,
          { "Retry-After": String(failStatus.retryAfterSeconds) }
        );
      }
    } catch {
      // Still return 401 when DB is unavailable in tests
    }

    return jsonResponse(
      {
        ok: false,
        error: "ពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ • Invalid admin password.",
      },
      401
    );
  }

  const ttlSeconds = remember ? ADMIN_SESSION_REMEMBER_TTL : ADMIN_SESSION_SHORT_TTL;
  const sessionToken = await signAdminSessionToken(getAdminSessionSecret(env), ttlSeconds);

  return jsonResponse(
    { ok: true, authenticated: true, remembered: remember },
    200,
    { "Set-Cookie": buildAdminSessionCookie(sessionToken, request, { ttlSeconds }) }
  );
}

async function handleAdminLogout(request) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }
  return jsonResponse(
    { ok: true, authenticated: false },
    200,
    { "Set-Cookie": buildAdminSessionCookie("", request, { clear: true }) }
  );
}

async function handleApiHealth(env) {
  try {
    const sql = createDb(env);
    const serverNow = await pingDatabase(sql);
    return jsonResponse({
      ok: true,
      database: "neon-postgresql",
      adminAuthRequired: true,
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

async function handleListEnvelopes(request, env) {
  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const filterType = (url.searchParams.get("type") || "all").trim().toLowerCase();
  const filterTheme = (url.searchParams.get("theme") || "all").trim().toLowerCase();
  const limit = Number(url.searchParams.get("limit") || 250);
  const offset = Number(url.searchParams.get("offset") || 0);

  try {
    const { rows, stats } = await listEnvelopes(sql, { q, filterType, filterTheme, limit, offset });
    const origin = url.origin;
    const items = rows.map((row) => {
      const serialized = serializeEnvelopeForClient(row, { omitImages: true });
      return {
        ...serialized,
        shortUrl: `${origin}${serialized.shortPath}`,
      };
    });

    return jsonResponse({
      ok: true,
      items,
      stats: {
        total: Number(stats.total ?? 0),
        personalCount: Number(stats.personal_count ?? 0),
        generalCount: Number(stats.general_count ?? 0),
        totalOpens: Number(stats.total_opens ?? 0),
        openedEnvelopes: Number(stats.opened_envelopes ?? 0),
        emailedEnvelopes: Number(stats.emailed_envelopes ?? 0),
        withEmailCount: Number(stats.with_email_count ?? 0),
      },
    });
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to load saved envelopes.",
        detail: err instanceof Error ? err.message : "Database error",
      },
      500
    );
  }
}

async function handleCreateEnvelope(request, env) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_CREATE_BODY_BYTES) {
    return jsonResponse({ error: "Request body too large." }, 413);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");

  // Strictly Admin-only creation
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      {
        error: auth.error,
        requiresAdminLogin: Boolean(auth.requiresAdminLogin),
        requiresPasscode: true,
      },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const createLimit = Number(env.RATE_LIMIT_CREATE_PER_HOUR || 100);
  const rate = await checkAndIncrementRateLimit(sql, `create:${ipHash}`, 3600, createLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Creation rate limit exceeded. Please try again shortly." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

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

  const token = generateOpaqueToken(12);
  let row;
  try {
    row = await createEnvelope(sql, {
      ...validated.value,
      templateVersion: CURRENT_TEMPLATE_VERSION,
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

async function handleBulkCreateEnvelopes(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_BULK_BODY_BYTES) {
    return jsonResponse({ error: "Bulk request body too large." }, 413);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const bulkLimit = Number(env.RATE_LIMIT_BULK_PER_HOUR || 30);
  const rate = await checkAndIncrementRateLimit(sql, `bulk:${ipHash}`, 3600, bulkLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Bulk generation rate limit exceeded. Please try again shortly." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  let body;
  try {
    const rawText = await request.text();
    if (rawText.length > MAX_BULK_BODY_BYTES) {
      return jsonResponse({ error: "Bulk request body too large." }, 413);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const defaultExpiryDays = Number(env.DEFAULT_EXPIRY_DAYS || 90);
  const validated = validateBulkCreateInput(body, { defaultExpiryDays });
  if (!validated.ok) {
    return jsonResponse(
      {
        error: validated.error,
        field: validated.field || null,
        rowIndex: validated.rowIndex ?? null,
      },
      400
    );
  }

  const preparedItems = validated.items.map((item) => ({
    ...item,
    templateVersion: CURRENT_TEMPLATE_VERSION,
    token: generateOpaqueToken(12),
    creatorActor: auth.actor,
    creatorIpHash: ipHash,
  }));

  let rows;
  try {
    rows = await createEnvelopesBulk(sql, preparedItems);
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to save bulk envelopes to database.",
        detail: err instanceof Error ? err.message : "Database error",
      },
      500
    );
  }

  const origin = new URL(request.url).origin;
  const items = rows.map((row) => {
    const serialized = serializeEnvelopeForClient(row, { omitImages: true });
    return {
      ...serialized,
      shortUrl: `${origin}${serialized.shortPath}`,
    };
  });

  return jsonResponse(
    {
      ok: true,
      createdCount: items.length,
      items,
    },
    201,
    { "X-RateLimit-Remaining": String(rate.remaining) }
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

async function handleUpdateEnvelopeApi(rawId, request, env) {
  const parsed = extractTokenFromShortParam(rawId);
  if (!parsed) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_CREATE_BODY_BYTES) {
    return jsonResponse({ error: "Request body too large." }, 413);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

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

  const existing = await getEnvelopeByToken(sql, parsed.token);
  if (!existing) {
    return jsonResponse({ error: "Envelope not found." }, 404);
  }

  if (isFrozenTemplateVersion(existing.template_version)) {
    return jsonResponse(
      {
        error: `This envelope is frozen on ${existing.template_version} and cannot be modified.`,
        frozen: true,
        templateVersion: existing.template_version,
      },
      403
    );
  }

  const mergedBody = {
    pageType: body.pageType ?? existing.page_type ?? "founder",
    isGeneral: body.isGeneral !== undefined ? Boolean(body.isGeneral) : Boolean(existing.is_general),
    firm: body.firm ?? existing.firm ?? "coltd",
    theme: body.theme ?? existing.theme ?? "coltd",
    tone: body.tone ?? existing.tone ?? "collaborator",
    showCorp: body.showCorp !== undefined ? Boolean(body.showCorp) : Boolean(existing.show_corp),
    from: body.from ?? existing.from_label ?? "",
    km: body.km !== undefined ? body.km : existing.recipient_km ?? "",
    en: body.en !== undefined ? body.en : existing.recipient_en ?? "",
    roleKm: body.roleKm !== undefined ? body.roleKm : existing.recipient_role_km ?? "",
    roleEn: body.roleEn !== undefined ? body.roleEn : existing.recipient_role_en ?? "",
    companyName: body.companyName !== undefined ? body.companyName : existing.company_name ?? "",
    email: body.email !== undefined ? body.email : existing.recipient_email ?? "",
    msg: body.msg !== undefined ? body.msg : existing.personal_note ?? "",
    guestImg:
      body.keepExistingGuestImg === true
        ? existing.guest_img || ""
        : body.guestImg !== undefined
          ? body.guestImg
          : existing.guest_img || "",
    hasCustomSender:
      body.hasCustomSender !== undefined ? Boolean(body.hasCustomSender) : Boolean(existing.has_custom_sender),
    senderKm: body.senderKm !== undefined ? body.senderKm : existing.sender_km ?? "",
    senderEn: body.senderEn !== undefined ? body.senderEn : existing.sender_en ?? "",
    senderTitleKm: body.senderTitleKm !== undefined ? body.senderTitleKm : existing.sender_title_km ?? "",
    senderTitleEn: body.senderTitleEn !== undefined ? body.senderTitleEn : existing.sender_title_en ?? "",
    hasCustomTitleKm:
      body.hasCustomTitleKm !== undefined
        ? Boolean(body.hasCustomTitleKm)
        : Boolean(existing.has_custom_title_km),
    hasCustomTitleEn:
      body.hasCustomTitleEn !== undefined
        ? Boolean(body.hasCustomTitleEn)
        : Boolean(existing.has_custom_title_en),
    senderPhoto:
      body.keepExistingSenderPhoto === true
        ? existing.sender_photo || ""
        : body.senderPhoto !== undefined
          ? body.senderPhoto
          : existing.sender_photo || "",
    showSenderPhoto:
      body.showSenderPhoto !== undefined ? Boolean(body.showSenderPhoto) : existing.show_sender_photo !== false,
  };

  const defaultExpiryDays = Number(env.DEFAULT_EXPIRY_DAYS || 90);
  const validated = validateCreateEnvelopeInput(mergedBody, { defaultExpiryDays });
  if (!validated.ok) {
    return jsonResponse(
      { error: validated.error, field: validated.field || null },
      400
    );
  }

  let updated;
  try {
    updated = await updateEnvelopeByToken(sql, parsed.token, validated.value);
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to update envelope.",
        detail: err instanceof Error ? err.message : "Database error",
      },
      500
    );
  }

  if (!updated) {
    return jsonResponse({ error: "Envelope not found." }, 404);
  }

  const serialized = serializeEnvelopeForClient(updated);
  const origin = new URL(request.url).origin;
  const shortUrl = `${origin}${serialized.shortPath}`;

  return jsonResponse({
    ok: true,
    token: serialized.token,
    slug: serialized.slug,
    shortPath: serialized.shortPath,
    shortUrl,
    envelope: serialized,
  });
}

async function handleDeleteEnvelopeApi(rawId, request, env) {
  const parsed = extractTokenFromShortParam(rawId);
  if (!parsed) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  try {
    const existing = await getEnvelopeByToken(sql, parsed.token);
    if (!existing) {
      return jsonResponse({ error: "Envelope not found." }, 404);
    }
    if (isFrozenTemplateVersion(existing.template_version)) {
      return jsonResponse(
        {
          error: `This envelope is frozen on ${existing.template_version} and cannot be deleted.`,
          frozen: true,
          templateVersion: existing.template_version,
        },
        403
      );
    }
    const deleted = await deleteEnvelopeByToken(sql, parsed.token);
    if (!deleted) {
      return jsonResponse({ error: "Envelope not found." }, 404);
    }
    return jsonResponse({ ok: true, deletedToken: deleted.token });
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to delete envelope.",
        detail: err instanceof Error ? err.message : "Database error",
      },
      500
    );
  }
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

async function handleSendEnvelopeEmailApi(rawId, request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  const parsed = extractTokenFromShortParam(rawId);
  if (!parsed) {
    return jsonResponse({ error: "Invalid envelope token." }, 400);
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const emailLimit = Number(env.RATE_LIMIT_EMAIL_PER_HOUR || 120);
  const rate = await checkAndIncrementRateLimit(sql, `send-email:${ipHash}`, 3600, emailLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Email sending rate limit exceeded. Please try again shortly." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const existing = await getEnvelopeByToken(sql, parsed.token);
  if (!existing) {
    return jsonResponse({ error: "Envelope not found." }, 404);
  }

  const serialized = serializeEnvelopeForClient(existing, { omitImages: true });
  if (serialized.isExpired) {
    return jsonResponse({ error: "Cannot send an expired envelope link." }, 410);
  }

  const validated = validateSendEmailInput(body, { fallbackEmail: existing.recipient_email || "" });
  if (!validated.ok) {
    return jsonResponse({ error: validated.error, field: validated.field || null }, 400);
  }

  const { effectiveEnv, status: providerStatus } = await resolveEffectiveEmailEnv(env, sql);
  if (!providerStatus.configured) {
    return jsonResponse(
      {
        ok: false,
        emailConfigured: false,
        error: providerStatus.missingReason,
      },
      503
    );
  }

  const origin = new URL(request.url).origin;
  const shortUrl = `${origin}${serialized.shortPath}`;
  const built = buildEnvelopeEmail(
    { ...serialized, shortUrl },
    {
      origin,
      layout: validated.value.layout,
      language: validated.value.language,
      customSubject: validated.value.customSubject,
      customIntro: validated.value.customIntro,
      customButtonLabel: validated.value.customButtonLabel,
    }
  );

  const emailHtmlBody =
    validated.value.layout === "image" || providerStatus.provider === "webhook"
      ? built.gmailHtml
      : built.html;

  const sendResult = await sendEmailViaProvider(effectiveEnv, {
    to: validated.value.to,
    subject: built.subject,
    html: emailHtmlBody,
    text: built.text,
    mode: validated.value.mode,
  });

  const effectiveMode = sendResult.mode || validated.value.mode || "send";
  const updatedRow = await recordEnvelopeEmailResult(sql, parsed.token, {
    recipientEmail: validated.value.to,
    saveEmail: validated.value.saveEmail && !isFrozenTemplateVersion(existing.template_version),
    ok: sendResult.ok,
    error: sendResult.ok ? "" : sendResult.error,
    mode: effectiveMode,
  });

  const updatedSerialized = updatedRow
    ? {
        ...serializeEnvelopeForClient(updatedRow, { omitImages: true }),
        shortUrl,
      }
    : { ...serialized, shortUrl };

  if (!sendResult.ok) {
    return jsonResponse(
      {
        ok: false,
        provider: sendResult.provider,
        error: sendResult.error || "Failed to send email.",
        envelope: updatedSerialized,
      },
      sendResult.status === 503 ? 503 : 502
    );
  }

  return jsonResponse(
    {
      ok: true,
      mode: effectiveMode,
      provider: sendResult.provider,
      providerLabel: providerStatus.providerLabel,
      messageId: sendResult.messageId || "",
      draftUrl: sendResult.draftUrl || "",
      to: validated.value.to,
      subject: built.subject,
      envelope: updatedSerialized,
    },
    200,
    { "X-RateLimit-Remaining": String(rate.remaining) }
  );
}

async function handleBulkSendEnvelopeEmailsApi(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }

  let sql = null;
  try {
    sql = createDb(env);
  } catch {
    sql = null;
  }

  const ipHash = await hashClientIp(getClientIp(request), env.IP_HASH_SALT || "");
  const auth = await authorizeAdmin(request, env, sql, ipHash);
  if (!auth.authorized) {
    const extraHeaders = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
    return jsonResponse(
      { error: auth.error, requiresAdminLogin: Boolean(auth.requiresAdminLogin) },
      auth.status,
      extraHeaders
    );
  }

  if (!sql) {
    return jsonResponse({ error: "Backend database is not configured." }, 503);
  }

  const bulkEmailLimit = Number(env.RATE_LIMIT_EMAIL_BULK_PER_HOUR || 20);
  const rate = await checkAndIncrementRateLimit(sql, `send-email-bulk:${ipHash}`, 3600, bulkEmailLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Bulk email rate limit exceeded. Please try again shortly." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Malformed JSON body." }, 400);
  }

  const validated = validateBulkSendEmailInput(body);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error, field: validated.field || null }, 400);
  }

  const { effectiveEnv, status: providerStatus } = await resolveEffectiveEmailEnv(env, sql);
  if (!providerStatus.configured) {
    return jsonResponse(
      {
        ok: false,
        emailConfigured: false,
        error: providerStatus.missingReason,
      },
      503
    );
  }

  const origin = new URL(request.url).origin;
  const results = [];
  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const token of validated.value.tokens) {
    const row = await getEnvelopeByToken(sql, token);
    if (!row) {
      skippedCount++;
      results.push({ token, status: "skipped", error: "Envelope not found." });
      continue;
    }

    const serialized = serializeEnvelopeForClient(row, { omitImages: true });
    if (serialized.isExpired) {
      skippedCount++;
      results.push({ token, email: serialized.email, status: "skipped", error: "Envelope expired." });
      continue;
    }

    const recipientEmail = sanitizeEmail(row.recipient_email || "");
    if (!recipientEmail) {
      skippedCount++;
      results.push({ token, status: "skipped", error: "No valid email saved on this client." });
      continue;
    }

    const shortUrl = `${origin}${serialized.shortPath}`;
    const built = buildEnvelopeEmail(
      { ...serialized, shortUrl },
      {
        origin,
        layout: validated.value.layout,
        language: validated.value.language,
        customSubject: validated.value.customSubject,
        customIntro: validated.value.customIntro,
        customButtonLabel: validated.value.customButtonLabel,
      }
    );

    const emailHtmlBody =
      validated.value.layout === "image" || providerStatus.provider === "webhook"
        ? built.gmailHtml
        : built.html;

    const sendResult = await sendEmailViaProvider(effectiveEnv, {
      to: recipientEmail,
      subject: built.subject,
      html: emailHtmlBody,
      text: built.text,
      mode: validated.value.mode,
    });

    const effectiveMode = sendResult.mode || validated.value.mode || "send";
    await recordEnvelopeEmailResult(sql, token, {
      recipientEmail,
      saveEmail: false,
      ok: sendResult.ok,
      error: sendResult.ok ? "" : sendResult.error,
      mode: effectiveMode,
    });

    if (sendResult.ok) {
      sentCount++;
      results.push({
        token,
        email: recipientEmail,
        status: effectiveMode === "draft" ? "draft" : "sent",
        messageId: sendResult.messageId || "",
      });
    } else {
      failedCount++;
      results.push({
        token,
        email: recipientEmail,
        status: "failed",
        error: sendResult.error || "Email delivery failed.",
      });
    }
  }

  return jsonResponse(
    {
      ok: true,
      provider: providerStatus.provider,
      providerLabel: providerStatus.providerLabel,
      sentCount,
      failedCount,
      skippedCount,
      results,
    },
    200,
    { "X-RateLimit-Remaining": String(rate.remaining) }
  );
}

async function fetchTemplateHtml(shellPath, reqUrl, env) {
  const assetUrl = new URL(shellPath, reqUrl.origin);
  let assetResp = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (assetResp.status >= 300 && assetResp.status < 400) {
    const loc = assetResp.headers.get("Location");
    if (loc) {
      assetResp = await env.ASSETS.fetch(
        new Request(new URL(loc, reqUrl.origin).toString(), { method: "GET" })
      );
    }
  }
  return assetResp;
}

/**
 * Root route (`/`) and `/studio`:
 *   - Unauthenticated visitor -> Private Admin Sign-In screen (`/_login-shell`)
 *   - Signed-in Admin -> 3D Envelope Studio (`/_envelope-shell`) with Create Link + Manage Client List (/admin)
 */
async function handleRootPage(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const reqUrl = new URL(request.url);
  const cfEmail = getCfAccessIdentity(request, env);
  const authed = Boolean(cfEmail) || (await hasValidAdminSession(request, env));

  const shellPath = authed ? "/_envelope-shell" : "/_login-shell";
  const assetResp = await fetchTemplateHtml(shellPath, reqUrl, env);
  const headers = new Headers(assetResp.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  applyPrivateNoIndexHeaders(headers, { isPrivateInvite: true });
  return new Response(request.method === "HEAD" ? null : assetResp.body, {
    status: assetResp.status,
    headers,
  });
}

/**
 * Admin Workspace (`/admin`):
 *   - Unauthenticated visitor -> redirects to `/?next=/admin` (Sign-In screen)
 *   - Signed-in Admin -> Clean Link-Only Admin Workspace (`/_admin-shell`, version3)
 */
async function handleAdminPage(request, env, { shellPath = "/_admin-shell", basePath = "/admin" } = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const reqUrl = new URL(request.url);
  const cfEmail = getCfAccessIdentity(request, env);
  const authed = Boolean(cfEmail) || (await hasValidAdminSession(request, env));
  if (!authed) {
    const nextQuery = reqUrl.search ? encodeURIComponent(`${basePath}${reqUrl.search}`) : basePath;
    return Response.redirect(new URL(`/?next=${nextQuery}`, reqUrl.origin).toString(), 302);
  }

  const assetResp = await fetchTemplateHtml(shellPath, reqUrl, env);
  const headers = new Headers(assetResp.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  applyPrivateNoIndexHeaders(headers, { isPrivateInvite: true });
  return new Response(request.method === "HEAD" ? null : assetResp.body, {
    status: assetResp.status,
    headers,
  });
}

/**
 * Frozen page <title> & Open Graph metadata builder for immutable `version1` links
 * (snapshotted 2026-12-16 from commit eff90d4). Do NOT edit; modify
 * `buildEnvelopePageMetaLive` for version2+ changes instead.
 */
function buildEnvelopePageMetaVersion1(serialized, origin, assetPrefix) {
  const firmNamesV1 = {
    coltd: "Ann & Associates Co., Ltd.",
    lawfirm: "Ann & Associates Law Firm",
    academy: "Ann & Associates Academy",
  };
  const firmLabel = firmNamesV1[serialized.theme] || "Ann & Associates";
  const senderLabel =
    serialized.pageType === "founder"
      ? serialized.hasCustomSender
        ? firmLabel
        : "លោក អាន សុវឌ្ឍនា"
      : serialized.from || firmNamesV1[serialized.firm] || "Ann & Associates";

  let ogSiteName;
  let ogTitle;
  let ogDesc;
  let pageTitle;

  if (serialized.isGeneral) {
    ogSiteName = firmLabel;
    ogTitle = `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ពី ${senderLabel} — Tap the gold wax seal to open your New Year 2027 greeting.`;
    pageTitle = `សួស្តីឆ្នាំថ្មី ២០២៧ | ${senderLabel}`;
  } else {
    const receiverPrimary = serialized.km || serialized.en || "ភ្ញៀវកិត្តិយស";
    const hasDistinctEn =
      Boolean(serialized.km) &&
      Boolean(serialized.en) &&
      serialized.km.toLowerCase() !== serialized.en.toLowerCase();

    const combinedReceiver = hasDistinctEn ? `${serialized.km} • ${serialized.en}` : receiverPrimary;
    ogSiteName = combinedReceiver.length <= 48 ? combinedReceiver : receiverPrimary;

    const receiverRole = serialized.roleKm || serialized.roleEn;
    const receiverWithRole = receiverRole ? `${receiverPrimary} (${receiverRole})` : receiverPrimary;

    ogTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ជូន ${receiverWithRole} — Tap the gold wax seal to open your personal New Year 2027 surprise.`;
    pageTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary} | ${senderLabel}`;
  }

  const ogThemeKey = ["coltd", "lawfirm", "academy"].includes(serialized.theme) ? serialized.theme : "coltd";
  const ogImageUrl = new URL(`${assetPrefix}/images/email-envelope-${ogThemeKey}.jpg`, origin).toString();
  return { pageTitle, ogSiteName, ogTitle, ogDesc, ogImageUrl };
}

/**
 * Frozen page <title> & Open Graph metadata builder for immutable `version2` links
 * (snapshotted 2026-12-22 from commit 6a3bc45). Do NOT edit; modify
 * `buildEnvelopePageMetaLive` for version3+ changes instead.
 */
function buildEnvelopePageMetaVersion2(serialized, origin, assetPrefix) {
  const firmNamesV2 = {
    coltd: "Ann & Associates Co., Ltd.",
    lawfirm: "Ann & Associates Law Firm",
    academy: "Ann & Associates Academy",
  };
  const firmLabel = firmNamesV2[serialized.theme] || "Ann & Associates";
  const senderLabel =
    serialized.pageType === "founder"
      ? serialized.hasCustomSender
        ? firmLabel
        : "លោក អាន សុវឌ្ឍនា"
      : serialized.from || firmNamesV2[serialized.firm] || "Ann & Associates";

  let ogSiteName;
  let ogTitle;
  let ogDesc;
  let pageTitle;

  if (serialized.isGeneral) {
    ogSiteName = firmLabel;
    ogTitle = `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ពី ${senderLabel} — Tap the gold wax seal to open your New Year 2027 greeting.`;
    pageTitle = `សួស្តីឆ្នាំថ្មី ២០២៧ | ${senderLabel}`;
  } else {
    const receiverPrimary = serialized.km || serialized.en || "ភ្ញៀវកិត្តិយស";
    const hasDistinctEn =
      Boolean(serialized.km) &&
      Boolean(serialized.en) &&
      serialized.km.toLowerCase() !== serialized.en.toLowerCase();

    const combinedReceiver = hasDistinctEn ? `${serialized.km} • ${serialized.en}` : receiverPrimary;
    ogSiteName = combinedReceiver.length <= 48 ? combinedReceiver : receiverPrimary;

    const receiverRole = serialized.roleKm || serialized.roleEn;
    const receiverWithRole = receiverRole ? `${receiverPrimary} (${receiverRole})` : receiverPrimary;

    ogTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ជូន ${receiverWithRole} — Tap the gold wax seal to open your personal New Year 2027 surprise.`;
    pageTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary} | ${senderLabel}`;
  }

  const ogThemeKey = ["coltd", "lawfirm", "academy"].includes(serialized.theme) ? serialized.theme : "coltd";
  const ogImageUrl = new URL(`${assetPrefix}/images/email-envelope-${ogThemeKey}.jpg`, origin).toString();
  return { pageTitle, ogSiteName, ogTitle, ogDesc, ogImageUrl };
}

function buildEnvelopePageMetaLive(serialized, origin) {
  const firmLabel = FIRM_DISPLAY_NAMES[serialized.theme] || "Ann & Associates";
  const senderLabel =
    serialized.pageType === "founder"
      ? serialized.hasCustomSender
        ? firmLabel
        : "លោក អាន សុវឌ្ឍនា"
      : serialized.from || FIRM_DISPLAY_NAMES[serialized.firm] || "Ann & Associates";

  let ogSiteName;
  let ogTitle;
  let ogDesc;
  let pageTitle;

  if (serialized.isGeneral) {
    ogSiteName = firmLabel;
    ogTitle = `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ពី ${senderLabel} — Tap the gold wax seal to open your New Year 2027 greeting.`;
    pageTitle = `សួស្តីឆ្នាំថ្មី ២០២៧ | ${senderLabel}`;
  } else {
    const receiverPrimary = serialized.km || serialized.en || "ភ្ញៀវកិត្តិយស";
    const hasDistinctEn =
      Boolean(serialized.km) &&
      Boolean(serialized.en) &&
      serialized.km.toLowerCase() !== serialized.en.toLowerCase();

    const combinedReceiver = hasDistinctEn ? `${serialized.km} • ${serialized.en}` : receiverPrimary;
    ogSiteName = combinedReceiver.length <= 48 ? combinedReceiver : receiverPrimary;

    const receiverRole = serialized.roleKm || serialized.roleEn;
    const receiverWithRole = receiverRole ? `${receiverPrimary} (${receiverRole})` : receiverPrimary;

    // For custom-sender links, show ONLY the receiver name in page <title> & OG title (never custom sender name)
    ogTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • ${senderLabel}`;
    ogDesc = `សារលិខិតជូនពរឆ្នាំថ្មី ២០២៧ ជូន ${receiverWithRole} — Tap the gold wax seal to open your personal New Year 2027 surprise.`;
    pageTitle = serialized.hasCustomSender
      ? `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary}`
      : `សួស្តីឆ្នាំថ្មី ២០២៧ • ${receiverPrimary} | ${senderLabel}`;
  }

  const ogThemeKey = ["coltd", "lawfirm", "academy"].includes(serialized.theme) ? serialized.theme : "coltd";
  const ogImageUrl = new URL(`/images/email-envelope-${ogThemeKey}.jpg`, origin).toString();
  return { pageTitle, ogSiteName, ogTitle, ogDesc, ogImageUrl };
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

  if (enforceCanonicalSlug && serialized.slug && parsed.slug !== serialized.slug) {
    return Response.redirect(canonicalUrl, 302);
  }

  const templateCfg = resolveTemplateConfig(serialized.templateVersion);
  const assetResp = await fetchTemplateHtml(templateCfg.shellPath, reqUrl, env);
  let html = await assetResp.text();

  const { pageTitle, ogSiteName, ogTitle, ogDesc, ogImageUrl } =
    templateCfg.version === "version1"
      ? buildEnvelopePageMetaVersion1(serialized, reqUrl.origin, templateCfg.assetPrefix)
      : templateCfg.version === "version2"
        ? buildEnvelopePageMetaVersion2(serialized, reqUrl.origin, templateCfg.assetPrefix)
        : buildEnvelopePageMetaLive(serialized, reqUrl.origin);

  html = injectDynamicOgAndBootstrap(html, {
    pageTitle,
    siteName: ogSiteName,
    url: canonicalUrl,
    title: ogTitle,
    description: ogDesc,
    imageUrl: ogImageUrl,
    bootstrapData: serialized,
  });

  // Prevent any brief pre-JS flash of Ann Sovathana's portrait or name on custom-sender links
  if (serialized.hasCustomSender) {
    html = html
      .replace(/<link[^>]*href="(?:\/frozen\/[A-Za-z0-9_-]+)?\/images\/founder-portrait\.webp"[^>]*>\s*/i, "")
      .replace(
        /<\/head>/i,
        serialized.showSenderPhoto && serialized.senderPhoto
          ? `  <style id="custom-sender-guard-style">[data-sender-name-km],[data-sender-name-en]{visibility:hidden}</style>\n</head>`
          : `  <style id="custom-sender-guard-style">[data-sender-photo-wrap],#founder-signature-rule{display:none!important}[data-sender-name-km],[data-sender-name-en]{visibility:hidden}</style>\n</head>`
      );
  }

  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "X-Envelope-Template-Version": templateCfg.version,
  });
  applyPrivateNoIndexHeaders(headers, { isPrivateInvite: true });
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

    if (pathname === "/api/admin/session") {
      return handleAdminSession(request, env);
    }

    if (pathname === "/api/admin/login") {
      return handleAdminLogin(request, env);
    }

    if (pathname === "/api/admin/logout") {
      return handleAdminLogout(request);
    }

    if (pathname === "/api/admin/gmail-bridge" || pathname === "/api/admin/gmail-bridge/") {
      return handleAdminGmailBridgeApi(request, env);
    }

    if (pathname === "/api/envelopes/bulk" || pathname === "/api/envelopes/bulk/") {
      return handleBulkCreateEnvelopes(request, env);
    }

    if (pathname === "/api/envelopes/send-email-bulk" || pathname === "/api/envelopes/send-email-bulk/") {
      return handleBulkSendEnvelopeEmailsApi(request, env);
    }

    if (pathname === "/api/envelopes" || pathname === "/api/envelopes/") {
      if (request.method === "GET") {
        return handleListEnvelopes(request, env);
      }
      if (request.method === "POST") {
        return handleCreateEnvelope(request, env);
      }
      return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET, POST" });
    }

    const apiOpenMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/open\/?$/);
    if (apiOpenMatch) {
      return handleOpenEnvelopeApi(apiOpenMatch[1], request, env);
    }

    const apiSendEmailMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/send-email\/?$/);
    if (apiSendEmailMatch) {
      return handleSendEnvelopeEmailApi(apiSendEmailMatch[1], request, env);
    }

    const apiItemMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/?$/);
    if (apiItemMatch) {
      if (request.method === "GET") {
        return handleGetEnvelopeApi(apiItemMatch[1], env);
      }
      if (request.method === "PATCH" || request.method === "PUT") {
        return handleUpdateEnvelopeApi(apiItemMatch[1], request, env);
      }
      if (request.method === "DELETE") {
        return handleDeleteEnvelopeApi(apiItemMatch[1], request, env);
      }
      return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "GET, PATCH, PUT, DELETE" });
    }

    // 2. Root (`/`, `/index.html`, `/studio`) -> Sign-In when unauthenticated, 3D Envelope Studio when signed in
    if (pathname === "/" || pathname === "/index.html" || pathname === "/studio" || pathname === "/studio/") {
      return handleRootPage(request, env);
    }

    // 3. Frozen version2 Admin Workspace (`/admin/version2`) — holds Create Link + Copy Email Draft
    if (pathname === "/admin/version2" || pathname === "/admin/version2/" || pathname === "/admin-version2.html") {
      return handleAdminPage(request, env, {
        shellPath: "/_admin-shell-version2",
        basePath: "/admin/version2",
      });
    }

    // 3a. Active version3 Admin Workspace (`/admin`) — Link-only (no draft copy email)
    if (pathname === "/admin" || pathname === "/admin/" || pathname === "/admin.html") {
      return handleAdminPage(request, env);
    }

    // 3b. Legacy /firmfounder redirect to root "/"
    if (pathname === "/firmfounder" || pathname === "/firmfounder/" || pathname === "/firmfounder/index.html") {
      return Response.redirect(new URL("/", url.origin).toString(), 302);
    }

    // 4. Clean receiver-named short invite route (`/to/<receiver-name>-<token>`)
    const receiverShortMatch = pathname.match(/^\/to\/([^/]+)\/?$/);
    if (receiverShortMatch) {
      return handleShortLinkPage(receiverShortMatch[1], request, env, { enforceCanonicalSlug: true });
    }

    // 5. Backwards-compatible short invite route (`/e/:token`)
    const legacyShortMatch = pathname.match(/^\/e\/([^/]+)\/?$/);
    if (legacyShortMatch) {
      return handleShortLinkPage(legacyShortMatch[1], request, env, { enforceCanonicalSlug: false });
    }

    // 6. Static assets fallback (/, robots.txt, images, fonts, csv-utils.js) — always noindex
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    applyPrivateNoIndexHeaders(headers, { isPrivateInvite: pathname === "/" || pathname === "/index.html" });
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
