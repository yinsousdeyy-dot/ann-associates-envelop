import assert from "node:assert/strict";
import test from "node:test";

import {
  applySecurityHeaders,
  escapeHtml,
  generateOpaqueToken,
  hashClientIp,
  timingSafeEqualStrings,
} from "../src/security.js";
import { isValidToken, sanitizeText, validateCreateEnvelopeInput } from "../src/validation.js";

test("generateOpaqueToken produces 22-char Base62 CSPRNG tokens with no collisions", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const token = generateOpaqueToken(22);
    assert.equal(token.length, 22);
    assert.equal(isValidToken(token), true);
    assert.equal(seen.has(token), false);
    seen.add(token);
  }
});

test("timingSafeEqualStrings matches identical secrets and rejects mismatches", async () => {
  assert.equal(await timingSafeEqualStrings("SuperSecret#2027", "SuperSecret#2027"), true);
  assert.equal(await timingSafeEqualStrings("SuperSecret#2027", "SuperSecret#2026"), false);
  assert.equal(await timingSafeEqualStrings("short", "much-longer-secret"), false);
  assert.equal(await timingSafeEqualStrings("", ""), true);
  assert.equal(await timingSafeEqualStrings(null, "abc"), false);
});

test("hashClientIp produces deterministic daily-salted hex digest without raw IP", async () => {
  const h1 = await hashClientIp("203.0.113.42", "salt-1");
  const h2 = await hashClientIp("203.0.113.42", "salt-1");
  const h3 = await hashClientIp("203.0.113.42", "salt-2");
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.length, 64);
  assert.equal(h1.includes("203.0.113.42"), false);
});

test("escapeHtml neutralizes XSS payloads for OG meta tags", () => {
  const raw = `Mr. "O'Neil" <script>alert(1)</script> & Co.`;
  assert.equal(
    escapeHtml(raw),
    "Mr. &quot;O&#39;Neil&quot; &lt;script&gt;alert(1)&lt;/script&gt; &amp; Co."
  );
});

test("sanitizeText preserves Khmer Unicode while stripping control & bidi spoofing chars", () => {
  const input = "  លោក\u202E សុខ\n\tចន្ទ្រា\u0007  ";
  assert.equal(sanitizeText(input, 64), "លោក សុខ ចន្ទ្រា");
});

test("validateCreateEnvelopeInput accepts valid founder and normal payloads", () => {
  const founder = validateCreateEnvelopeInput({
    pageType: "founder",
    theme: "coltd",
    tone: "beloved",
    showCorp: false,
    km: "គ្រួសារជាទីស្រឡាញ់",
    en: "My Beloved Family",
    msg: "Wishing you peace and joy in 2027!",
    expiresInDays: 60,
  });
  assert.equal(founder.ok, true);
  assert.equal(founder.value.theme, "coltd");
  assert.equal(founder.value.showCorp, false);

  const founderLeader = validateCreateEnvelopeInput({
    pageType: "founder",
    theme: "lawfirm",
    tone: "leader",
    km: "ឯកឧត្តម ប្រធាន",
    en: "H.E. Chairman",
  });
  assert.equal(founderLeader.ok, true);
  assert.equal(founderLeader.value.theme, "lawfirm");
  assert.equal(founderLeader.value.tone, "leader");

  const normal = validateCreateEnvelopeInput({
    pageType: "normal",
    firm: "academy",
    km: "លោក សុខ ចន្ទ្រា",
    from: "Ann & Associates Academy",
  });
  assert.equal(normal.ok, true);
  assert.equal(normal.value.firm, "academy");
  assert.equal(normal.value.fromLabel, "Ann & Associates Academy");
});

test("validateCreateEnvelopeInput rejects missing names and disallowed enum values", () => {
  assert.equal(validateCreateEnvelopeInput({ pageType: "normal", firm: "coltd" }).ok, false);
  assert.equal(
    validateCreateEnvelopeInput({ pageType: "normal", firm: "hacked", km: "Guest" }).ok,
    false
  );
  assert.equal(
    validateCreateEnvelopeInput({ pageType: "founder", theme: "onyx", km: "Guest" }).ok,
    false
  );
  assert.equal(
    validateCreateEnvelopeInput({ pageType: "founder", tone: "unknown", km: "Guest" }).ok,
    false
  );
  assert.equal(
    validateCreateEnvelopeInput({
      pageType: "normal",
      firm: "coltd",
      km: "Guest",
      from: "Fake Impersonator Firm",
    }).ok,
    false
  );
  assert.equal(
    validateCreateEnvelopeInput({
      pageType: "founder",
      km: "Guest",
      expiresInDays: 9999,
    }).ok,
    false
  );
});

test("applySecurityHeaders sets noindex and no-referrer on private invite links", () => {
  const headers = new Headers();
  applySecurityHeaders(headers, { isPrivateInvite: true });
  assert.equal(headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.match(headers.get("Content-Security-Policy") || "", /connect-src 'self'/);
});
