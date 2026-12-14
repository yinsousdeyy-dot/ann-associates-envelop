const BASE62_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ENCODER = new TextEncoder();

/**
 * Generates an unguessable Base62 opaque token using CSPRNG with rejection
 * sampling to eliminate modulo bias.
 * Default 12 chars (~71.4 bits of CSPRNG entropy) keeps /to/<name>-<token>
 * links short, clean, and practically unguessable.
 */
export function generateOpaqueToken(length = 12) {
  const maxValidByte = 248; // Largest multiple of 62 <= 256 (62 * 4 = 248)
  const chars = [];
  const buf = new Uint8Array(Math.max(32, length * 2));

  while (chars.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < length; i++) {
      if (buf[i] < maxValidByte) {
        chars.push(BASE62_ALPHABET[buf[i] % 62]);
      }
    }
  }
  return chars.join("");
}

/**
 * Computes SHA-256 digest bytes using Web Crypto API.
 */
export async function sha256Bytes(value) {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(String(value)));
  return new Uint8Array(digest);
}

export async function sha256Hex(value) {
  const bytes = await sha256Bytes(value);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Constant-time string equality check.
 * Hashing both inputs to 32-byte SHA-256 digests first prevents length leaks
 * and byte-by-byte timing side-channels.
 */
export async function timingSafeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);

  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(hashA, hashB);
  }

  let diff = 0;
  for (let i = 0; i < hashA.length; i++) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

/**
 * Produces a privacy-preserving daily-salted SHA-256 hash of a client IP
 * so raw IP PII is never persisted in PostgreSQL.
 */
export async function hashClientIp(ip, salt = "") {
  const safeIp = (ip || "unknown").trim();
  const utcDay = new Date().toISOString().slice(0, 10);
  return sha256Hex(`${utcDay}:${salt}:${safeIp}`);
}

/**
 * Strict HTML escaping for server-injected meta tags or error templates.
 */
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely serializes JSON for embedding inside a <script type="application/json"> tag,
 * escaping HTML-significant characters and JS line separators to prevent script breakout.
 */
export function serializeJsonForScript(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Formats an ISO/Date UTC timestamp into Cambodia local time (Asia/Phnom_Penh, UTC+7).
 */
export function formatPhnomPenhTime(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return null;
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Phnom_Penh",
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date) + " (ICT, UTC+7)"
  );
}

export const STRICT_CSP =
  "default-src 'self'; " +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src 'self' https://fonts.gstatic.com; " +
  "script-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: https: blob:; " +
  "connect-src 'self'; " +
  "base-uri 'self'; " +
  "form-action 'self'; " +
  "frame-ancestors 'none'";

/**
 * Applies hardened response security headers.
 * Private invite routes (/to/*, /e/*, /api/envelopes/*) also receive
 * Referrer-Policy: no-referrer and X-Robots-Tag: noindex, nofollow.
 */
export function applySecurityHeaders(headers, { isPrivateInvite = false, isApi = false } = {}) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  if (!isApi) {
    headers.set("Content-Security-Policy", STRICT_CSP);
  }

  if (isPrivateInvite || isApi) {
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    headers.set("Cache-Control", "private, no-store, max-age=0");
  } else {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }

  return headers;
}
