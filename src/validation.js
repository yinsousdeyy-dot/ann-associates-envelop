export const ALLOWED_PAGE_TYPES = new Set(["normal", "founder"]);
export const ALLOWED_FIRMS = new Set(["coltd", "academy", "lawfirm"]);
export const ALLOWED_THEMES = new Set(["coltd", "lawfirm", "academy"]);
export const ALLOWED_TONES = new Set(["collaborator", "leader", "beloved"]);
export const ALLOWED_NORMAL_FROM = new Set([
  "",
  "Ann & Associates Law Firm",
  "Ann & Associates Academy",
  "Ann & Associates Co., Ltd.",
]);

const TOKEN_REGEX = /^[0-9A-Za-z]{16,32}$/;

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

export function isValidToken(token) {
  return typeof token === "string" && TOKEN_REGEX.test(token);
}

/**
 * Validates and normalizes the POST /api/envelopes payload.
 * Returns { ok: true, value } or { ok: false, error, field }.
 */
export function validateCreateEnvelopeInput(body, { defaultExpiryDays = 90 } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const pageType = typeof body.pageType === "string" ? body.pageType.trim().toLowerCase() : "normal";
  if (!ALLOWED_PAGE_TYPES.has(pageType)) {
    return { ok: false, field: "pageType", error: "pageType must be 'normal' or 'founder'." };
  }

  const firm = typeof body.firm === "string" ? body.firm.trim().toLowerCase() : "coltd";
  if (!ALLOWED_FIRMS.has(firm)) {
    return { ok: false, field: "firm", error: "firm must be 'coltd', 'academy', or 'lawfirm'." };
  }

  const theme = typeof body.theme === "string" ? body.theme.trim().toLowerCase() : "coltd";
  if (!ALLOWED_THEMES.has(theme)) {
    return { ok: false, field: "theme", error: "theme must be 'coltd', 'lawfirm', or 'academy'." };
  }

  const tone = typeof body.tone === "string" ? body.tone.trim().toLowerCase() : "collaborator";
  if (!ALLOWED_TONES.has(tone)) {
    return { ok: false, field: "tone", error: "tone must be 'collaborator', 'leader', or 'beloved'." };
  }

  const showCorp = body.showCorp === undefined ? true : Boolean(body.showCorp);

  const km = sanitizeText(body.km ?? "", 64);
  const en = sanitizeText(body.en ?? "", 64);
  if (!km && !en) {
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

  return {
    ok: true,
    value: {
      pageType,
      firm,
      theme,
      tone,
      showCorp,
      fromLabel,
      km,
      en,
      msg,
      unlockAt,
      expiresAt: expiresAtDate.toISOString(),
    },
  };
}
