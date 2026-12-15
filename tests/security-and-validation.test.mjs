import assert from "node:assert/strict";
import test from "node:test";

import {
  applySecurityHeaders,
  escapeHtml,
  generateOpaqueToken,
  hashClientIp,
  serializeJsonForScript,
  timingSafeEqualStrings,
} from "../src/security.js";
import {
  buildReceiverSlug,
  buildShortPath,
  extractTokenFromShortParam,
  isValidToken,
  sanitizeImageSrc,
  sanitizeText,
  validateCreateEnvelopeInput,
} from "../src/validation.js";

test("generateOpaqueToken produces clean 12-char Base62 CSPRNG tokens with no collisions", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const token = generateOpaqueToken(12);
    assert.equal(token.length, 12);
    assert.equal(isValidToken(token), true);
    assert.equal(seen.has(token), false);
    seen.add(token);
  }
});

test("buildReceiverSlug prefers clean ASCII English slug and falls back to clean Khmer slug", () => {
  assert.equal(
    buildReceiverSlug({ en: "Mr. Sok Chantrea", km: "លោក សុខ ចន្ទ្រា" }),
    "mr-sok-chantrea"
  );
  assert.equal(
    buildReceiverSlug({ en: "H.E. Ann Sovathana", km: "" }),
    "he-ann-sovathana"
  );
  assert.equal(
    buildReceiverSlug({ en: "", km: "លោក សុខ ចន្ទ្រា" }),
    "លោក-សុខ-ចន្ទ្រា"
  );
  assert.equal(buildReceiverSlug({ en: "", km: "   " }), "");
});

test("extractTokenFromShortParam parses both /to/<slug>-<token> and bare /e/<token>", () => {
  const token12 = "a7Kx9mQ2vR4n";
  const parsedSlug = extractTokenFromShortParam(`mr-sok-chantrea-${token12}`);
  assert.deepEqual(parsedSlug, { slug: "mr-sok-chantrea", token: token12 });

  const encodedKhmer = encodeURIComponent(`លោក-សុខ-ចន្ទ្រា-${token12}`);
  const parsedKhmer = extractTokenFromShortParam(encodedKhmer);
  assert.deepEqual(parsedKhmer, { slug: "លោក-សុខ-ចន្ទ្រា", token: token12 });

  const legacyToken22 = "k9Xm2pQ7vR4nL8wZ1aB3cD";
  assert.deepEqual(extractTokenFromShortParam(legacyToken22), { slug: "", token: legacyToken22 });

  assert.equal(extractTokenFromShortParam("invalid-short"), null);
  assert.equal(extractTokenFromShortParam("%E0%A4%A"), null);
  assert.equal(buildShortPath(token12, "mr-sok-chantrea"), `/to/mr-sok-chantrea-${token12}`);
  assert.equal(buildShortPath(token12, ""), `/to/${token12}`);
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

test("escapeHtml & serializeJsonForScript neutralize XSS payloads", () => {
  const raw = `Mr. "O'Neil" <script>alert(1)</script> & Co.`;
  assert.equal(
    escapeHtml(raw),
    "Mr. &quot;O&#39;Neil&quot; &lt;script&gt;alert(1)&lt;/script&gt; &amp; Co."
  );

  const json = serializeJsonForScript({ km: "</script><script>alert(1)</script>" });
  assert.equal(json.includes("</script>"), false);
  assert.equal(json.includes("\\u003c/script\\u003e"), true);
});

test("sanitizeText preserves Khmer Unicode while stripping control & bidi spoofing chars", () => {
  const input = "  លោក\u202E សុខ\n\tចន្ទ្រា\u0007  ";
  assert.equal(sanitizeText(input, 64), "លោក សុខ ចន្ទ្រា");
});

test("sanitizeImageSrc accepts safe data URLs and https URLs and rejects javascript:", () => {
  assert.equal(sanitizeImageSrc(""), "");
  assert.equal(
    sanitizeImageSrc("data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA="),
    "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA="
  );
  assert.equal(sanitizeImageSrc("https://example.com/photo.jpg"), "https://example.com/photo.jpg");
  assert.equal(sanitizeImageSrc("javascript:alert(1)"), null);
  assert.equal(sanitizeImageSrc("data:image/svg+xml;base64,PHN2Zz4="), null);
});

test("validateCreateEnvelopeInput accepts founder photo/custom sender and normal payloads", () => {
  const founder = validateCreateEnvelopeInput({
    pageType: "founder",
    theme: "coltd",
    tone: "beloved",
    showCorp: false,
    km: "គ្រួសារជាទីស្រឡាញ់",
    en: "My Beloved Family",
    roleKm: "  អគ្គនាយក\u202E  ក្រុមហ៊ុន  ",
    roleEn: "Managing Director",
    msg: "Wishing you peace and joy in 2027!",
    guestImg: "https://example.com/guest.jpg",
    hasCustomSender: true,
    senderKm: "លោក សុខា",
    senderEn: "Sokha",
    hasCustomTitleKm: true,
    senderTitleKm: "នាយកប្រតិបត្តិ",
    showSenderPhoto: false,
    expiresInDays: 60,
  });
  assert.equal(founder.ok, true);
  assert.equal(founder.value.slug, "my-beloved-family");
  assert.equal(founder.value.roleKm, "អគ្គនាយក ក្រុមហ៊ុន");
  assert.equal(founder.value.roleEn, "Managing Director");
  assert.equal(founder.value.guestImg, "https://example.com/guest.jpg");
  assert.equal(founder.value.hasCustomSender, true);
  assert.equal(founder.value.showSenderPhoto, false);

  const normal = validateCreateEnvelopeInput({
    pageType: "normal",
    firm: "academy",
    km: "លោក សុខ ចន្ទ្រា",
    from: "Ann & Associates Academy",
  });
  assert.equal(normal.ok, true);
  assert.equal(normal.value.firm, "academy");
  assert.equal(normal.value.slug, "លោក-សុខ-ចន្ទ្រា");
  assert.equal(normal.value.fromLabel, "Ann & Associates Academy");
});

test("validateCreateEnvelopeInput rejects missing names, unsafe images, and disallowed enums", () => {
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
      pageType: "founder",
      km: "Guest",
      guestImg: "javascript:alert(1)",
    }).ok,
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
});

test("applySecurityHeaders sets noindex and no-referrer on private invite links", () => {
  const headers = new Headers();
  applySecurityHeaders(headers, { isPrivateInvite: true });
  assert.equal(headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.match(headers.get("Content-Security-Policy") || "", /connect-src 'self'/);
  assert.match(headers.get("Content-Security-Policy") || "", /img-src 'self' data: https: blob:/);
});
