import assert from "node:assert/strict";
import test from "node:test";

import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_REMEMBER_TTL,
  DEFAULT_ADMIN_PASSWORD,
  getAdminPassword,
  parseCookies,
  signAdminSessionToken,
  verifyAdminSessionToken,
} from "../src/admin-auth.js";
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
  GENERAL_ENVELOPE_SLUG,
  isValidToken,
  sanitizeImageSrc,
  sanitizeText,
  validateBulkCreateInput,
  validateCreateEnvelopeInput,
} from "../src/validation.js";
import {
  autoDetectColumns,
  buildEnvelopeDraftFromRow,
  containsKhmer,
  formatPositionWithCompany,
  generateEnvelopesCsvExport,
  parseDelimitedText,
  splitByLanguage,
} from "../public/csv-utils.js";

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

test("Custom sender business rule strictly excludes Ann Sovathana's portrait and name when not default sender", () => {
  // 1. Custom sender with English-only name & showSenderPhoto=true but NO custom photo -> forces showSenderPhoto=false, senderKm=""
  const enOnly = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Bong Philen",
    hasCustomSender: true,
    senderKm: "",
    senderEn: "YIN SOUSDEY",
    showSenderPhoto: true,
    senderPhoto: "",
  });
  assert.equal(enOnly.ok, true);
  assert.equal(enOnly.value.hasCustomSender, true);
  assert.equal(enOnly.value.senderKm, "");
  assert.equal(enOnly.value.senderEn, "YIN SOUSDEY");
  assert.equal(enOnly.value.senderPhoto, "");
  assert.equal(enOnly.value.showSenderPhoto, false);

  // 2. Custom sender attempting to reuse default founder-portrait.jpg -> stripped and photo hidden
  const reuseDefaultPhoto = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Bong Philen",
    hasCustomSender: true,
    senderEn: "YIN SOUSDEY",
    showSenderPhoto: true,
    senderPhoto: "/images/founder-portrait.jpg",
  });
  assert.equal(reuseDefaultPhoto.ok, true);
  assert.equal(reuseDefaultPhoto.value.senderPhoto, "");
  assert.equal(reuseDefaultPhoto.value.showSenderPhoto, false);

  // 3. Custom sender with their own custom photo -> allowed
  const withOwnPhoto = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Bong Philen",
    hasCustomSender: true,
    senderEn: "YIN SOUSDEY",
    showSenderPhoto: true,
    senderPhoto: "https://example.com/yin-sousdey.jpg",
  });
  assert.equal(withOwnPhoto.ok, true);
  assert.equal(withOwnPhoto.value.senderPhoto, "https://example.com/yin-sousdey.jpg");
  assert.equal(withOwnPhoto.value.showSenderPhoto, true);

  // 4. Custom sender with empty Khmer & English names -> rejected
  const emptyCustom = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Bong Philen",
    hasCustomSender: true,
    senderKm: "",
    senderEn: "",
  });
  assert.equal(emptyCustom.ok, false);
  assert.equal(emptyCustom.field, "senderKm");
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

test("validateCreateEnvelopeInput supports General (ទូទៅ) mode with no receiver name/position/frame", () => {
  const general = validateCreateEnvelopeInput({
    pageType: "founder",
    isGeneral: true,
    theme: "lawfirm",
    tone: "collaborator",
    showCorp: true,
    km: "Should Be Cleared",
    roleEn: "Should Be Cleared",
    guestImg: "https://example.com/ignored.jpg",
  });
  assert.equal(general.ok, true);
  assert.equal(general.value.isGeneral, true);
  assert.equal(general.value.km, "");
  assert.equal(general.value.en, "");
  assert.equal(general.value.roleKm, "");
  assert.equal(general.value.roleEn, "");
  assert.equal(general.value.guestImg, "");
  assert.equal(general.value.slug, GENERAL_ENVELOPE_SLUG);
});

test("validateBulkCreateInput validates arrays of client envelopes and reports row-specific errors", () => {
  const valid = validateBulkCreateInput({
    items: [
      { pageType: "founder", en: "Mr. Sok Chantrea", roleEn: "CEO of ABC Bank", companyName: "ABC Bank", theme: "coltd" },
      { pageType: "founder", km: "លោកស្រី ចាន់ ដារ៉ា", roleKm: "នាយិកា នៃ ក្រុមហ៊ុន អេប៊ីស៊ី", theme: "lawfirm" },
      { pageType: "founder", isGeneral: true, theme: "academy" },
    ],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.items.length, 3);
  assert.equal(valid.items[0].companyName, "ABC Bank");
  assert.equal(valid.items[2].isGeneral, true);

  const invalid = validateBulkCreateInput({
    items: [
      { pageType: "founder", en: "Valid Name" },
      { pageType: "founder", km: "", en: "" },
    ],
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.rowIndex, 1);
  assert.match(invalid.error, /Row 2/);
});

test("CSV parser, language auto-detection, position formula, and export work accurately", () => {
  assert.equal(containsKhmer("លោក សុខ ចន្ទ្រា"), true);
  assert.equal(containsKhmer("Mr. Sok Chantrea"), false);

  assert.deepEqual(splitByLanguage("លោក សុខ ចន្ទ្រា"), { km: "លោក សុខ ចន្ទ្រា", en: "" });
  assert.deepEqual(splitByLanguage("Mr. Sok Chantrea"), { km: "", en: "Mr. Sok Chantrea" });

  // Bong Philen's formula: position = position + "of" + "Company name"
  assert.equal(formatPositionWithCompany("CEO", "ABC Bank"), "CEO of ABC Bank");
  assert.equal(formatPositionWithCompany("CEO of", "ABC Bank"), "CEO of ABC Bank");
  assert.equal(formatPositionWithCompany("CEO of ABC Bank", "ABC Bank"), "CEO of ABC Bank");
  assert.equal(formatPositionWithCompany("អគ្គនាយក", "ក្រុមហ៊ុន អេប៊ីស៊ី"), "អគ្គនាយក នៃ ក្រុមហ៊ុន អេប៊ីស៊ី");
  assert.equal(formatPositionWithCompany("Managing Director", ""), "Managing Director");
  assert.equal(formatPositionWithCompany("", "ABC Bank"), "ABC Bank");

  const csv = [
    "\uFEFFName,Position,Company",
    'Mr. Sok Chantrea,Managing Director,"Ann & Associates Co., Ltd."',
    'លោកស្រី ចាន់ ដារ៉ា,ប្រធាននាយកដ្ឋាន,"ធនាគារ អេប៊ីស៊ី"',
  ].join("\r\n");

  const parsed = parseDelimitedText(csv);
  assert.deepEqual(parsed.headers, ["Name", "Position", "Company"]);
  assert.equal(parsed.rows.length, 2);

  const mapping = autoDetectColumns(parsed.headers);
  assert.equal(mapping.nameAuto, 0);
  assert.equal(mapping.position, 1);
  assert.equal(mapping.company, 2);

  const rowEn = buildEnvelopeDraftFromRow(parsed.rows[0], mapping, { defaultTheme: "lawfirm" });
  assert.equal(rowEn.km, "");
  assert.equal(rowEn.en, "Mr. Sok Chantrea");
  assert.equal(rowEn.roleKm, "");
  assert.equal(rowEn.roleEn, "Managing Director of Ann & Associates Co., Ltd.");
  assert.equal(rowEn.companyName, "Ann & Associates Co., Ltd.");
  assert.equal(rowEn.theme, "lawfirm");

  const rowKm = buildEnvelopeDraftFromRow(parsed.rows[1], mapping, { defaultTheme: "coltd" });
  assert.equal(rowKm.km, "លោកស្រី ចាន់ ដារ៉ា");
  assert.equal(rowKm.en, "");
  assert.equal(rowKm.roleKm, "ប្រធាននាយកដ្ឋាន នៃ ធនាគារ អេប៊ីស៊ី");
  assert.equal(rowKm.roleEn, "");

  const exported = generateEnvelopesCsvExport(
    [
      {
        isGeneral: false,
        km: "",
        en: "Mr. Sok Chantrea",
        roleEn: "CEO of ABC",
        companyName: "ABC",
        theme: "coltd",
        tone: "collaborator",
        shortUrl: "https://example.com/to/mr-sok-chantrea-a7Kx9mQ2vR4n",
        openCount: 3,
      },
      {
        isGeneral: true,
        theme: "lawfirm",
        tone: "collaborator",
        shortPath: "/to/happy-new-year-2027-b8Ly0nR3wS5p",
        openCount: 12,
      },
    ],
    "https://example.com"
  );
  assert.equal(exported.startsWith("\uFEFF"), true);
  assert.match(exported, /Mr\. Sok Chantrea/);
  assert.match(exported, /General \(ទូទៅ\)/);
  assert.match(exported, /https:\/\/example\.com\/to\/happy-new-year-2027-b8Ly0nR3wS5p/);
});

test("admin-auth defaults to firmAdmin@123 and signs/verifies remembered session cookies securely", async () => {
  assert.equal(DEFAULT_ADMIN_PASSWORD, "firmAdmin@123");
  assert.equal(getAdminPassword({}), "firmAdmin@123");
  assert.equal(getAdminPassword({ ADMIN_PASSWORD: "Custom#2027" }), "Custom#2027");
  assert.equal(ADMIN_SESSION_REMEMBER_TTL, 365 * 24 * 60 * 60);

  const secret = "test-signing-secret";
  const now = Date.now();
  const token = await signAdminSessionToken(secret, 3600, now);
  assert.equal(await verifyAdminSessionToken(token, secret, now + 1000), true);
  assert.equal(await verifyAdminSessionToken(token, "wrong-secret", now + 1000), false);
  assert.equal(await verifyAdminSessionToken(token, secret, now + 3700 * 1000), false);
  assert.equal(await verifyAdminSessionToken(`${token}tampered`, secret, now + 1000), false);

  const parsed = parseCookies(`foo=bar; ${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`);
  assert.equal(parsed[ADMIN_SESSION_COOKIE], token);
});
