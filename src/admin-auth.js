import { generateOpaqueToken, timingSafeEqualStrings } from "./security.js";

const ENCODER = new TextEncoder();

export const DEFAULT_ADMIN_PASSWORD = "firmAdmin@123";
export const ADMIN_SESSION_COOKIE = "ann_admin_session";
export const ADMIN_SESSION_REMEMBER_TTL = 365 * 24 * 60 * 60; // 1 year (remembered after first sign-in)
export const ADMIN_SESSION_SHORT_TTL = 24 * 60 * 60; // 24 hours when "Remember me" is unchecked

/**
 * Resolves the active Admin Portal password:
 *   1. ADMIN_PASSWORD environment secret (if configured), OR
 *   2. CREATOR_PASSCODE environment secret (if configured), OR
 *   3. Default admin password ("firmAdmin@123").
 */
export function getAdminPassword(env = {}) {
  const fromAdminEnv = typeof env.ADMIN_PASSWORD === "string" ? env.ADMIN_PASSWORD.trim() : "";
  if (fromAdminEnv) return fromAdminEnv;
  const fromCreatorEnv = typeof env.CREATOR_PASSCODE === "string" ? env.CREATOR_PASSCODE.trim() : "";
  if (fromCreatorEnv) return fromCreatorEnv;
  return DEFAULT_ADMIN_PASSWORD;
}

export function getAdminSessionSecret(env = {}) {
  const explicit = typeof env.ADMIN_SESSION_SECRET === "string" ? env.ADMIN_SESSION_SECRET.trim() : "";
  const salt = typeof env.IP_HASH_SALT === "string" ? env.IP_HASH_SALT.trim() : "";
  const pass = getAdminPassword(env);
  return explicit || `ann-admin-portal-v1:${salt}:${pass}`;
}

async function hmacSha256Hex(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    ENCODER.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, ENCODER.encode(String(message)));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Creates a signed, expiring stateless admin session token: `v1.<exp>.<nonce>.<hmac>`.
 */
export async function signAdminSessionToken(
  secret,
  ttlSeconds = ADMIN_SESSION_REMEMBER_TTL,
  nowMs = Date.now()
) {
  const exp = Math.floor(nowMs / 1000) + Math.max(60, Number(ttlSeconds) || ADMIN_SESSION_REMEMBER_TTL);
  const nonce = generateOpaqueToken(12);
  const payload = `v1.${exp}.${nonce}`;
  const sig = await hmacSha256Hex(payload, secret);
  return `${payload}.${sig}`;
}

/**
 * Verifies a signed admin session token's HMAC signature and expiration timestamp.
 */
export async function verifyAdminSessionToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== "string" || !token || !secret) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [version, expStr, nonce, providedSig] = parts;
  if (version !== "v1" || !/^\d{10,12}$/.test(expStr) || !/^[0-9A-Za-z]{8,32}$/.test(nonce)) {
    return false;
  }
  const expSec = Number(expStr);
  if (!Number.isFinite(expSec) || expSec * 1000 <= nowMs) {
    return false;
  }
  const expectedSig = await hmacSha256Hex(`${version}.${expStr}.${nonce}`, secret);
  return timingSafeEqualStrings(providedSig, expectedSig);
}

/**
 * Parses a Cookie header string into a key-value map.
 */
export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== "string" || !cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Builds an HttpOnly SameSite=Lax cookie string for the signed admin session.
 */
export function buildAdminSessionCookie(
  token,
  request,
  { clear = false, ttlSeconds = ADMIN_SESSION_REMEMBER_TTL } = {}
) {
  const isHttps = new URL(request.url).protocol === "https:";
  const maxAge = clear ? 0 : Math.max(60, Number(ttlSeconds) || ADMIN_SESSION_REMEMBER_TTL);
  const attrs = [
    `${ADMIN_SESSION_COOKIE}=${clear ? "" : encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (!clear) {
    const expiresDate = new Date(Date.now() + maxAge * 1000).toUTCString();
    attrs.push(`Expires=${expiresDate}`);
  } else {
    attrs.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

/**
 * Checks whether the incoming request carries a valid signed admin session cookie.
 */
export async function hasValidAdminSession(request, env = {}) {
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const token = cookies[ADMIN_SESSION_COOKIE];
  if (!token) return false;
  return verifyAdminSessionToken(token, getAdminSessionSecret(env));
}
