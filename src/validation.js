export const ALLOWED_PAGE_TYPES = new Set(["normal", "founder"]);
export const ALLOWED_FIRMS = new Set(["coltd", "academy", "lawfirm"]);
export const ALLOWED_THEMES = new Set(["coltd", "lawfirm", "academy"]);
export const ALLOWED_TONES = new Set(["collaborator", "beloved"]);
export const ALLOWED_NORMAL_FROM = new Set([
  "",
  "Ann & Associates Law Firm",
  "Ann & Associates Academy",
  "Ann & Associates Co., Ltd.",
]);

export const GENERAL_ENVELOPE_SLUG = "happy-new-year-2027";
export const MAX_BULK_ITEMS = 200;

const TOKEN_REGEX = /^[0-9A-Za-z]{10,32}$/;
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_IMAGE_DATA_URL_LEN = 65000;
const MAX_IMAGE_HTTP_URL_LEN = 600;

/**
 * Normalizes Khmer/English text to Unicode NFC, strips ASCII control characters
 * and bidirectional override characters, collapses excessive whitespace,
 * and enforces a strict character length ceiling.
 */
export function sanitizeText(raw, maxLen) {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFC")
    // Strip ASCII control chars, DEL, and Unicode bidi override chars (trojan-source / spoofing defense)
    .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
}

/**
 * Validates and sanitizes an optional guest or sender portrait image source.
 * Allows compressed data:image/* base64 strings (<= 65KB) or safe https/root-relative URLs.
 */
export function sanitizeImageSrc(raw) {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (DATA_IMAGE_REGEX.test(trimmed)) {
    return trimmed.length <= MAX_IMAGE_DATA_URL_LEN ? trimmed : null;
  }

  if (trimmed.length > MAX_IMAGE_HTTP_URL_LEN) return null;
  if (/^(https?:\/\/|\/(?!\/))/i.test(trimmed) && !/[\s"'<>\\]/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function isValidToken(token) {
  return typeof token === "string" && TOKEN_REGEX.test(token);
}

/**
 * Builds a clean, short, readable URL slug from the receiver's name for `/to/<slug>-<token>`.
 * Prefers English name when available so the URL stays pure ASCII without percent-encoding;
 * falls back to a clean Khmer Unicode slug when only a Khmer name is entered.
 * For general/everyone envelopes (`isGeneral: true`), returns a clean festive slug.
 */
export function buildReceiverSlug({ en = "", km = "", isGeneral = false } = {}) {
  if (isGeneral) {
    return GENERAL_ENVELOPE_SLUG;
  }

  const cleanEn = sanitizeText(en, 64);
  if (cleanEn) {
    const asciiSlug = cleanEn
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[.']/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)
      .replace(/-+$/g, "");
    if (asciiSlug) return asciiSlug;
  }

  const cleanKm = sanitizeText(km, 64);
  if (cleanKm) {
    // Keep Khmer letters/marks/digits and ASCII letters/digits, strip Khmer punctuation (។ ៕ ៖ etc.)
    const khmerSlug = cleanKm
      .normalize("NFC")
      .replace(/[\u17D4-\u17DC\u17F0-\u17F9.']/g, " ")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");

    if (khmerSlug) {
      // Truncate cleanly without splitting combining marks or trailing hyphen
      const parts = khmerSlug.split("-").filter(Boolean);
      let acc = "";
      for (const part of parts) {
        const next = acc ? `${acc}-${part}` : part;
        if (next.length > 32 && acc) break;
        acc = next;
        if (acc.length >= 24) break;
      }
      if (acc.length > 36) {
        acc = acc.slice(0, 36).replace(/[\u17B6-\u17D3\u17DD-]+$/u, "");
      }
      if (acc) return acc;
    }
  }

  return "";
}

/**
 * Extracts `{ slug, token }` from either:
 *   - `/to/<slug>-<token>` (e.g. `mr-sok-chantrea-a7Kx9mQ2vR4n`)
 *   - `/to/<token>` or `/e/<token>` (bare opaque token)
 * Returns `null` if the token is missing or invalid.
 */
export function extractTokenFromShortParam(rawParam) {
  if (typeof rawParam !== "string" || !rawParam.trim()) return null;

  let decoded;
  try {
    decoded = decodeURIComponent(rawParam.trim()).normalize("NFC");
  } catch {
    return null;
  }

  if (isValidToken(decoded)) {
    return { slug: "", token: decoded };
  }

  const lastDash = decoded.lastIndexOf("-");
  if (lastDash <= 0 || lastDash >= decoded.length - 1) {
    return null;
  }

  const slug = decoded.slice(0, lastDash);
  const token = decoded.slice(lastDash + 1);
  if (!isValidToken(token)) {
    return null;
  }

  return { slug, token };
}

/**
 * Formats the canonical short path (`/to/<slug>-<token>` or `/to/<token>`).
 */
export function buildShortPath(token, slug = "") {
  const cleanSlug = typeof slug === "string" ? slug.trim() : "";
  return cleanSlug ? `/to/${cleanSlug}-${token}` : `/to/${token}`;
}

/**
 * Validates and normalizes the POST /api/envelopes and PATCH /api/envelopes/:id payloads.
 * Returns { ok: true, value } or { ok: false, error, field }.
 */
export function validateCreateEnvelopeInput(body, { defaultExpiryDays = 90 } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const pageType = typeof body.pageType === "string" ? body.pageType.trim().toLowerCase() : "founder";
  if (!ALLOWED_PAGE_TYPES.has(pageType)) {
    return { ok: false, field: "pageType", error: "pageType must be 'normal' or 'founder'." };
  }

  const isGeneral = Boolean(body.isGeneral);

  const firm = typeof body.firm === "string" ? body.firm.trim().toLowerCase() : "coltd";
  if (!ALLOWED_FIRMS.has(firm)) {
    return { ok: false, field: "firm", error: "firm must be 'coltd', 'academy', or 'lawfirm'." };
  }

  const theme = typeof body.theme === "string" ? body.theme.trim().toLowerCase() : "coltd";
  if (!ALLOWED_THEMES.has(theme)) {
    return { ok: false, field: "theme", error: "theme must be 'coltd', 'lawfirm', or 'academy'." };
  }

  const rawTone = typeof body.tone === "string" ? body.tone.trim().toLowerCase() : "collaborator";
  const tone = rawTone === "leader" ? "collaborator" : rawTone;
  if (!ALLOWED_TONES.has(tone)) {
    return { ok: false, field: "tone", error: "tone must be 'collaborator' or 'beloved'." };
  }

  const showCorp = body.showCorp === undefined ? true : Boolean(body.showCorp);

  const km = isGeneral ? "" : sanitizeText(body.km ?? "", 64);
  const en = isGeneral ? "" : sanitizeText(body.en ?? "", 64);
  const roleKm = isGeneral ? "" : sanitizeText(body.roleKm ?? "", 100);
  const roleEn = isGeneral ? "" : sanitizeText(body.roleEn ?? "", 100);
  const companyName = isGeneral ? "" : sanitizeText(body.companyName ?? "", 120);

  if (!isGeneral && !km && !en) {
    return {
      ok: false,
      field: "km",
      error: "Please enter at least a Khmer or English receiver name.",
    };
  }

  const msg = pageType === "founder" ? sanitizeText(body.msg ?? "", 220) : "";

  let fromLabel = "";
  if (pageType === "normal") {
    const rawFrom = sanitizeText(body.from ?? "", 80);
    if (!ALLOWED_NORMAL_FROM.has(rawFrom)) {
      return {
        ok: false,
        field: "from",
        error: "Invalid firm 'from' option.",
      };
    }
    fromLabel = rawFrom;
  }

  // Optional Founder-page Guest Photo Frame & Custom Sender fields
  let guestImg = "";
  let senderKm = "";
  let senderEn = "";
  let senderTitleKm = "";
  let senderTitleEn = "";
  let hasCustomTitleKm = false;
  let hasCustomTitleEn = false;
  let senderPhoto = "";
  let showSenderPhoto = true;
  let hasCustomSender = false;

  if (pageType === "founder") {
    if (!isGeneral) {
      const sanitizedGuest = sanitizeImageSrc(body.guestImg ?? "");
      if (sanitizedGuest === null) {
        return {
          ok: false,
          field: "guestImg",
          error: "Invalid guest photo format or image exceeds 65KB limit.",
        };
      }
      guestImg = sanitizedGuest;
    }

    hasCustomSender = Boolean(body.hasCustomSender);
    if (hasCustomSender) {
      senderKm = sanitizeText(body.senderKm ?? "", 64);
      senderEn = sanitizeText(body.senderEn ?? "", 64);
      hasCustomTitleKm = Boolean(body.hasCustomTitleKm);
      hasCustomTitleEn = Boolean(body.hasCustomTitleEn);
      senderTitleKm = hasCustomTitleKm ? sanitizeText(body.senderTitleKm ?? "", 100) : "";
      senderTitleEn = hasCustomTitleEn ? sanitizeText(body.senderTitleEn ?? "", 100) : "";
      showSenderPhoto = body.showSenderPhoto === undefined ? true : Boolean(body.showSenderPhoto);

      if (showSenderPhoto) {
        const sanitizedSender = sanitizeImageSrc(body.senderPhoto ?? "");
        if (sanitizedSender === null) {
          return {
            ok: false,
            field: "senderPhoto",
            error: "Invalid sender photo format or image exceeds 65KB limit.",
          };
        }
        senderPhoto = sanitizedSender;
      }
    }
  }

  // Expiry validation (1..365 days from server NOW())
  let expiresInDays = defaultExpiryDays;
  if (body.expiresInDays !== undefined && body.expiresInDays !== null && body.expiresInDays !== "") {
    const parsedDays = Number(body.expiresInDays);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 365) {
      return {
        ok: false,
        field: "expiresInDays",
        error: "expiresInDays must be an integer between 1 and 365.",
      };
    }
    expiresInDays = parsedDays;
  }

  // Optional scheduled unlock timestamp (ISO-8601 UTC string)
  let unlockAt = null;
  if (body.unlockAt !== undefined && body.unlockAt !== null && String(body.unlockAt).trim() !== "") {
    const parsedUnlock = new Date(String(body.unlockAt).trim());
    if (Number.isNaN(parsedUnlock.getTime())) {
      return {
        ok: false,
        field: "unlockAt",
        error: "unlockAt must be a valid ISO-8601 date/time string.",
      };
    }
    const maxUnlock = Date.now() + 365 * 24 * 60 * 60 * 1000;
    if (parsedUnlock.getTime() > maxUnlock) {
      return {
        ok: false,
        field: "unlockAt",
        error: "unlockAt cannot be more than 1 year in the future.",
      };
    }
    unlockAt = parsedUnlock.toISOString();
  }

  const expiresAtDate = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  if (unlockAt && new Date(unlockAt).getTime() >= expiresAtDate.getTime()) {
    return {
      ok: false,
      field: "unlockAt",
      error: "unlockAt must be earlier than the envelope expiration date.",
    };
  }

  const slug = buildReceiverSlug({ en, km, isGeneral });

  return {
    ok: true,
    value: {
      pageType,
      isGeneral,
      firm,
      theme,
      tone,
      showCorp,
      fromLabel,
      km,
      en,
      roleKm,
      roleEn,
      companyName,
      slug,
      msg,
      guestImg,
      senderKm,
      senderEn,
      senderTitleKm,
      senderTitleEn,
      hasCustomTitleKm,
      hasCustomTitleEn,
      senderPhoto,
      showSenderPhoto,
      hasCustomSender,
      unlockAt,
      expiresAt: expiresAtDate.toISOString(),
    },
  };
}

/**
 * Validates a bulk envelope creation request `{ items: [...] }`.
 */
export function validateBulkCreateInput(body, { defaultExpiryDays = 90 } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object with an 'items' array." };
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return { ok: false, field: "items", error: "Please provide at least one row to generate." };
  }
  if (body.items.length > MAX_BULK_ITEMS) {
    return {
      ok: false,
      field: "items",
      error: `Maximum ${MAX_BULK_ITEMS} rows can be generated per batch.`,
    };
  }

  const validatedItems = [];
  for (let i = 0; i < body.items.length; i++) {
    const res = validateCreateEnvelopeInput(body.items[i], { defaultExpiryDays });
    if (!res.ok) {
      return {
        ok: false,
        rowIndex: i,
        field: res.field || null,
        error: `Row ${i + 1}: ${res.error}`,
      };
    }
    validatedItems.push(res.value);
  }

  return { ok: true, items: validatedItems };
}
