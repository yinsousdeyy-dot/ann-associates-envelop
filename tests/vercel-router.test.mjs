import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildVercelEnv, handleVercelRequest } from "../api/router.js";
import { createEnvelope, updateEnvelopeByToken } from "../src/db.js";

test("vercel.json routes / through auth-aware router, includes templates/*.html, and sets global noindex + robots.txt", () => {
  const raw = fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8");
  const cfg = JSON.parse(raw);

  assert.equal(cfg.outputDirectory, "public");
  assert.equal(cfg.functions["api/router.js"].includeFiles, "templates/*.html");
  assert.equal(fs.existsSync(path.join(process.cwd(), "public", "index.html")), false);

  const redirectSources = cfg.redirects.map((r) => r.source);
  assert.deepEqual(redirectSources, ["/firmfounder", "/firmfounder/", "/firmfounder/index.html"]);
  for (const r of cfg.redirects) {
    assert.equal(r.destination, "/");
  }

  const sources = cfg.rewrites.map((r) => r.source);
  assert.deepEqual(sources, [
    "/",
    "/index.html",
    "/studio",
    "/studio/",
    "/admin",
    "/admin/",
    "/api/health",
    "/api/config",
    "/api/admin/session",
    "/api/admin/login",
    "/api/admin/logout",
    "/api/admin/gmail-bridge",
    "/api/envelopes/bulk",
    "/api/envelopes/send-email-bulk",
    "/api/envelopes",
    "/api/envelopes/:id/open",
    "/api/envelopes/:id/send-email",
    "/api/envelopes/:id",
    "/to/:slugAndToken",
    "/e/:token",
  ]);

  const globalHeaders = cfg.headers.find((h) => h.source === "/(.*)")?.headers || [];
  const xRobots = globalHeaders.find((h) => h.key === "X-Robots-Tag")?.value || "";
  assert.match(xRobots, /noindex/);
  assert.match(xRobots, /nofollow/);

  const robotsTxt = fs.readFileSync(path.join(process.cwd(), "public", "robots.txt"), "utf8");
  assert.match(robotsTxt, /User-agent:\s*\*/);
  assert.match(robotsTxt, /Disallow:\s*\//);
});

test("handleVercelRequest routes /api/config and ignores spoofed CF-Access headers by default", async () => {
  const req = new Request("https://card.ann-associates.com/api/router?__route=config", {
    method: "GET",
    headers: {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "card.ann-associates.com",
      "cf-access-authenticated-user-email": "attacker@evil.com",
      "cf-access-jwt-assertion": "fake.jwt.token",
    },
  });

  const resp = await handleVercelRequest(req, {
    DATABASE_URL: "postgresql://user:pass@ep-example-pooler.aws.neon.tech/neondb?sslmode=require",
  });

  assert.equal(resp.status, 200);
  const body = await resp.json();
  assert.equal(body.ok, true);
  assert.equal(body.databaseConfigured, true);
  assert.equal(body.cfAccessAuthenticated, false);
  assert.equal(body.adminAuthenticated, false);
});

test("Complete UX flow: / shows Login first -> after firmAdmin@123 login / shows 3D Envelope with Manage Client List -> /admin shows clean English-only admin page with short Create Link guides", async () => {
  // 1. Unauthenticated GET / shows Sign-In screen (English-only, no language switcher)
  const unauthRoot = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=root", { method: "GET" }),
    {}
  );
  assert.equal(unauthRoot.status, 200);
  assert.match(unauthRoot.headers.get("X-Robots-Tag") || "", /noindex/);
  const loginHtml = await unauthRoot.text();
  assert.match(loginHtml, /<html lang="en">/);
  assert.match(loginHtml, /id="login-form"/);
  assert.doesNotMatch(loginHtml, /id="lang-km"/);
  assert.doesNotMatch(loginHtml, /id="lang-en"/);
  assert.doesNotMatch(loginHtml, /[\u1780-\u17FF]/);

  // 2. Unauthenticated GET /admin redirects to /?next=/admin (and preserves ?create=1)
  const unauthAdmin = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin", { method: "GET" }),
    {}
  );
  assert.equal(unauthAdmin.status, 302);
  assert.equal(unauthAdmin.headers.get("Location"), "https://card.ann-associates.com/?next=/admin");

  const unauthAdminCreate = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin&create=1", { method: "GET" }),
    {}
  );
  assert.equal(unauthAdminCreate.status, 302);
  assert.equal(
    unauthAdminCreate.headers.get("Location"),
    "https://card.ann-associates.com/?next=%2Fadmin%3Fcreate%3D1"
  );

  // 3. Unauthenticated GET/POST /api/envelopes rejected with 401
  const unauthList = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", { method: "GET" }),
    {}
  );
  assert.equal(unauthList.status, 401);

  const unauthCreate = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isGeneral: true }),
    }),
    {}
  );
  assert.equal(unauthCreate.status, 401);

  // 4. Sign in with default password "firmAdmin@123" + remember: true
  const goodLogin = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
      body: JSON.stringify({ password: "firmAdmin@123", remember: true }),
    }),
    {}
  );
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get("Set-Cookie") || "";
  assert.match(setCookie, /ann_admin_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Max-Age=31536000/);
  const cookiePair = setCookie.split(";")[0];

  // 5. Authenticated GET / now serves the 3D Envelope page with a single Create & Manage Links button (/admin)
  const authedRoot = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=root", {
      method: "GET",
      headers: { Cookie: cookiePair },
    }),
    {}
  );
  assert.equal(authedRoot.status, 200);
  const envHtml = await authedRoot.text();
  assert.match(envHtml, /Ann Sovathana/);
  assert.match(envHtml, /id="recipient-mode-general"/);
  assert.match(envHtml, /id="stage1-admin-link" href="\/admin\?create=1"/);
  assert.match(envHtml, /id="stage2-admin-link" href="\/admin\?create=1"/);
  assert.match(envHtml, /Create &amp; Manage Links/);
  assert.doesNotMatch(envHtml, /id="stage1-create-btn"/);

  // 6. Authenticated GET /admin serves the minimal English-only Admin Page (Create Link + ready-to-copy email template + short guides)
  const authedAdmin = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin", {
      method: "GET",
      headers: { Cookie: cookiePair },
    }),
    {}
  );
  assert.equal(authedAdmin.status, 200);
  assert.match(authedAdmin.headers.get("X-Robots-Tag") || "", /noindex/);
  const adminHtml = await authedAdmin.text();
  assert.match(adminHtml, /<html lang="en">/);
  assert.doesNotMatch(adminHtml, /id="lang-km"/);
  assert.doesNotMatch(adminHtml, /id="lang-en"/);
  assert.doesNotMatch(adminHtml, /data-email-lang/);
  assert.doesNotMatch(adminHtml, /ខ្មែរ/);
  assert.match(adminHtml, /language:\s*"en"/);
  assert.match(adminHtml, /id="workspace-guide"/);
  assert.match(adminHtml, /id="create-guide"/);
  assert.match(adminHtml, /Quick Guide — How to Create a Link/);
  assert.match(adminHtml, /How to create a link/);
  assert.match(adminHtml, /id="open-new-btn"/);
  assert.match(adminHtml, /id="template-subject"/);
  assert.match(adminHtml, /id="template-body-card"/);
  assert.match(adminHtml, /id="copy-email-btn"/);
  assert.match(adminHtml, /id="copy-subject-btn"/);
  assert.match(adminHtml, /id="copy-link-btn"/);
  assert.match(adminHtml, /id="edit-guest-file"/);
  assert.match(adminHtml, /id="edit-custom-sender"/);
  assert.match(adminHtml, /initialParams\.get\("create"\) === "1"/);
  assert.match(adminHtml, /openEditModal\(null\)/);
  assert.match(adminHtml, /history\.replaceState/);
  // Removed clutter: no Connect Gmail, no CSV import, no + General Wish, no Bulk Email, no stats grid, and no created-links table
  assert.doesNotMatch(adminHtml, /id="open-gmail-connect-btn"/);
  assert.doesNotMatch(adminHtml, /id="gmail-connect-dialog"/);
  assert.doesNotMatch(adminHtml, /id="open-csv-btn"/);
  assert.doesNotMatch(adminHtml, /id="csv-studio-panel"/);
  assert.doesNotMatch(adminHtml, /id="generate-bulk-btn"/);
  assert.doesNotMatch(adminHtml, /id="quick-general-btn"/);
  assert.doesNotMatch(adminHtml, /id="open-bulk-email-btn"/);
  assert.doesNotMatch(adminHtml, /id="bulk-email-dialog"/);
  assert.doesNotMatch(adminHtml, /id="envelopes-tbody"/);
  assert.doesNotMatch(adminHtml, /id="links-table"/);
  assert.doesNotMatch(adminHtml, /class="stats-grid"/);
  assert.doesNotMatch(adminHtml, /class="short-link-anchor"/);
});

test("handleVercelRequest returns 404 when /api/router is called directly without __route", async () => {
  const req = new Request("https://card.ann-associates.com/api/router", { method: "GET" });
  const resp = await handleVercelRequest(req, {});
  assert.equal(resp.status, 404);
});

test("handleVercelRequest returns 404 HTML page for invalid /to/ short links", async () => {
  const req = new Request("https://card.ann-associates.com/api/router?__route=to&param=bad", {
    method: "GET",
    headers: {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "card.ann-associates.com",
    },
  });

  const resp = await handleVercelRequest(req, {});
  assert.equal(resp.status, 404);
  assert.match(resp.headers.get("X-Robots-Tag") || "", /noindex, nofollow, noarchive/);
  assert.equal(resp.headers.get("Referrer-Policy"), "no-referrer");
  const html = await resp.text();
  assert.match(html, /Invitation Not Found/);
});

test("handleVercelRequest returns 400 JSON for invalid /api/envelopes/:id token", async () => {
  const req = new Request("https://card.ann-associates.com/api/router?__route=envelope-get&id=bad", {
    method: "GET",
  });
  const resp = await handleVercelRequest(req, {});
  assert.equal(resp.status, 400);
  const body = await resp.json();
  assert.match(body.error, /Invalid envelope token/);
});

test("Private envelope template preserves all quality, accessibility, and General mode features", async () => {
  const env = buildVercelEnv({}, "https://card.ann-associates.com");
  const shellResp = await env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell"));
  assert.equal(shellResp.status, 200);
  const homeHtml = await shellResp.text();
  assert.match(homeHtml, /Ann Sovathana/);
  assert.doesNotMatch(homeHtml, /New Year's Eve/i);
  assert.doesNotMatch(homeHtml, /\/firmfounder\//);
  assert.doesNotMatch(homeHtml, /(?<![\w-])src="\/images\/guest-frame\.png"/);
  assert.match(homeHtml, /data-srcset="\/images\/guest-frame\.webp"/);
  assert.match(homeHtml, /touch-action:\s*manipulation/);
  assert.match(homeHtml, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(homeHtml, /overscroll-behavior:\s*contain/);
  assert.match(homeHtml, /\.envelope-scene\.is-animating[\s\S]*will-change:\s*transform,\s*opacity/);
  assert.match(homeHtml, /\/fonts\/MiSansKhmer-Bold\.ttf/);
  assert.match(homeHtml, /\/fonts\/MiSansKhmer-Medium\.ttf/);
  assert.match(homeHtml, /id="blessing-km-lead"/);
  assert.match(homeHtml, /id="blessing-km-body"/);
  assert.match(homeHtml, /blessing-km-line/);
  assert.match(homeHtml, /translate3d\(-50%, -50%, 24px\)/);
  assert.doesNotMatch(homeHtml, /\.visually-hidden:where\(:not\(:focus-within,\s*:active\)\)/);
  assert.match(homeHtml, /\.choice-card > \*[\s\S]*pointer-events:\s*none/);
  assert.doesNotMatch(homeHtml, /id="input-msg"/);
  assert.doesNotMatch(homeHtml, /id="personal-note-box"/);
  assert.doesNotMatch(homeHtml, /class="generated-box"/);
  assert.doesNotMatch(homeHtml, /id="generated-url"/);
  assert.match(homeHtml, /id="copy-feedback"[^>]*role="status"/);
  assert.match(homeHtml, /\.copy-feedback:empty[\s\S]*display:\s*none/);
  assert.match(homeHtml, /id="input-km"/);
  assert.match(homeHtml, /id="input-en"/);
  assert.match(homeHtml, /id="input-role-km"[\s\S]*name="rkm"/);
  assert.match(homeHtml, /id="input-role-en"[\s\S]*name="ren"/);
  assert.match(homeHtml, /data-recipient-role-group/);
  assert.match(homeHtml, /data-recipient-role-km/);
  assert.match(homeHtml, /data-recipient-role-en/);
  assert.match(homeHtml, /href="\/images\/founder-portrait\.webp"[^>]*fetchpriority="high"/);
  assert.match(homeHtml, /srcset="\/images\/corner-ornament\.webp"/);
  assert.match(homeHtml, /image-set\([\s\S]*\/paper-pattern\.webp/);
  assert.match(homeHtml, /QUALITY_STEPS\s*=\s*\[0\.88,\s*0\.84,\s*0\.80,\s*0\.78\]/);
  assert.doesNotMatch(homeHtml, /tryEncode\("image\/webp",\s*0\.56\)/);
  assert.match(homeHtml, /id="recipient-mode-general"/);
  assert.match(homeHtml, /id="poster-recipient-block"/);
});

test("Frozen version1 snapshot is self-contained and isolated from live version2", async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8"));
  const frozenHeader = cfg.headers.find((h) => h.source === "/frozen/:path*");
  assert.ok(frozenHeader, "vercel.json must configure immutable cache header for /frozen/:path*");
  assert.match(frozenHeader.headers[0].value, /immutable/);

  const env = buildVercelEnv({}, "https://card.ann-associates.com");
  const [v1Resp, v2DefaultResp, v2AliasResp] = await Promise.all([
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell-version1")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell-version2")),
  ]);
  assert.equal(v1Resp.status, 200);
  assert.equal(v2DefaultResp.status, 200);
  assert.equal(v2AliasResp.status, 200);

  const v1Html = await v1Resp.text();
  const v2Html = await v2DefaultResp.text();
  const v2AliasHtml = await v2AliasResp.text();

  assert.equal(v2Html, v2AliasHtml);
  // Both templates keep the proper Khmer text, while only version1 uses /frozen/version1/ assets
  assert.match(v1Html, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v1Html, /សំបុត្រភ្ាកផ្អើល/);
  assert.match(v2Html, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v2Html, /សំបុត្រភ្ាកផ្អើល/);
  assert.match(v1Html, /\/frozen\/version1\//);
  assert.doesNotMatch(v2Html, /\/frozen\/version1\//);
  assert.match(v1Html, /id="stage1-admin-link" href="\/admin"/);
  assert.match(v1Html, /id="stage2-admin-link" href="\/admin"/);
  assert.doesNotMatch(v1Html, /\/admin\?create=1/);
  assert.match(v2Html, /id="stage1-admin-link" href="\/admin\?create=1"/);
  assert.match(v2Html, /id="stage2-admin-link" href="\/admin\?create=1"/);

  // Every local static asset inside version1 must point under /frozen/version1/ and exist on disk
  const unversioned = v1Html.match(
    /(["'(])\/(?!frozen\/)[^"')\s]+\.(?:png|jpe?g|webp|svg|gif|ttf|woff2?|css|js|ico)/gi
  );
  assert.equal(unversioned, null, `Found unversioned local assets in version1: ${unversioned}`);

  const referenced = new Set(
    (v1Html.match(/\/frozen\/version1\/[^"')\s]+\.(?:png|jpe?g|webp|ttf)/gi) || []).concat([
      "/frozen/version1/envelope-preview.jpg",
      "/frozen/version1/images/email-envelope-coltd.jpg",
      "/frozen/version1/images/email-envelope-lawfirm.jpg",
      "/frozen/version1/images/email-envelope-academy.jpg",
    ])
  );
  assert.equal(referenced.size, 20);
  for (const relUrl of referenced) {
    const diskPath = path.join(process.cwd(), "public", relUrl.replace(/^\//, ""));
    assert.equal(fs.existsSync(diskPath), true, `Missing frozen asset on disk: ${relUrl}`);
  }
});

test("version1 links stay frozen, resist edit/delete, and coexist with new version2 links", async () => {
  const localEnv = { LOCAL_DEV_STORE: "true" };
  const localSql = { __isLocalStore: true };

  // Seed a frozen version1 row simulating an existing DB row (including capitalized slug like id 27)
  await createEnvelope(localSql, {
    token: "V1FrozenTest1",
    slug: "Yin-Sousdey",
    pageType: "founder",
    templateVersion: "version1",
    isGeneral: false,
    firm: "coltd",
    theme: "coltd",
    tone: "collaborator",
    showCorp: true,
    en: "Yin Sousdey",
    guestImg: "/images/logo-coltd-web.png",
  });

  // Seed a frozen version1 custom-sender row to ensure frozen preload link is stripped
  await createEnvelope(localSql, {
    token: "V1FrozenCust2",
    slug: "custom-guest",
    pageType: "founder",
    templateVersion: "version1",
    isGeneral: false,
    firm: "coltd",
    theme: "coltd",
    tone: "collaborator",
    showCorp: true,
    en: "Custom Guest",
    hasCustomSender: true,
    senderEn: "Partner Sender",
    showSenderPhoto: false,
  });

  // 1. Sign in as Admin
  const loginResp = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
      body: JSON.stringify({ password: "firmAdmin@123" }),
    }),
    localEnv
  );
  assert.equal(loginResp.status, 200);
  const cookie = (loginResp.headers.get("Set-Cookie") || "").split(";")[0];

  // 2. Create a brand-new envelope -> must be stamped version2
  const createResp = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
      body: JSON.stringify({ en: "New Guest V2", theme: "coltd", pageType: "founder" }),
    }),
    localEnv
  );
  assert.equal(createResp.status, 201);
  const created = await createResp.json();
  assert.equal(created.envelope.templateVersion, "version2");
  assert.equal(created.envelope.isFrozen, false);

  // 3. Opening version1 link renders frozen version1 template, frozen OG image, and remapped relative asset
  const v1Page = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=to&param=Yin-Sousdey-V1FrozenTest1", {
      method: "GET",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
    }),
    localEnv
  );
  assert.equal(v1Page.status, 200);
  assert.equal(v1Page.headers.get("X-Envelope-Template-Version"), "version1");
  const v1Body = await v1Page.text();
  assert.match(v1Body, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v1Body, /សំបុត្រភ្ាកផ្អើល/);
  assert.match(
    v1Body,
    /property="og:image" content="https:\/\/card\.ann-associates\.com\/frozen\/version1\/images\/email-envelope-coltd\.jpg"/
  );
  assert.match(v1Body, /"guestImg":"\/frozen\/version1\/images\/logo-coltd-web\.png"/);
  assert.match(v1Body, /"templateVersion":"version1"/);
  assert.match(v1Body, /"isFrozen":true/);

  // 4. Custom-sender version1 strips the frozen founder-portrait preload link
  const v1CustomPage = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=to&param=custom-guest-V1FrozenCust2", {
      method: "GET",
    }),
    localEnv
  );
  assert.equal(v1CustomPage.status, 200);
  const v1CustomBody = await v1CustomPage.text();
  assert.doesNotMatch(v1CustomBody, /<link[^>]*founder-portrait\.webp/);

  // 5. Opening newly created version2 link renders version2 template and live OG image
  const v2Param = `${created.slug}-${created.token}`;
  const v2Page = await handleVercelRequest(
    new Request(`https://card.ann-associates.com/api/router?__route=to&param=${encodeURIComponent(v2Param)}`, {
      method: "GET",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
    }),
    localEnv
  );
  assert.equal(v2Page.status, 200);
  assert.equal(v2Page.headers.get("X-Envelope-Template-Version"), "version2");
  const v2Body = await v2Page.text();
  assert.match(v2Body, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v2Body, /សំបុត្រភ្ាកផ្អើល/);
  assert.doesNotMatch(v2Body, /\/frozen\/version1\//);
  assert.match(
    v2Body,
    /property="og:image" content="https:\/\/card\.ann-associates\.com\/images\/email-envelope-coltd\.jpg"/
  );

  // 6. Open-tracking still works on frozen version1 links
  const openResp = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-open&id=V1FrozenTest1", {
      method: "POST",
    }),
    localEnv
  );
  assert.equal(openResp.status, 200);
  const openData = await openResp.json();
  assert.equal(openData.openCount, 1);

  // 7. Unauthenticated DELETE returns 401 (does not leak frozen status); authenticated PATCH & DELETE return 403
  const unauthDel = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-get&id=V1FrozenTest1", {
      method: "DELETE",
    }),
    localEnv
  );
  assert.equal(unauthDel.status, 401);

  const patchV1 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-get&id=V1FrozenTest1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ en: "Tampered" }),
    }),
    localEnv
  );
  assert.equal(patchV1.status, 403);

  const delV1 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-get&id=V1FrozenTest1", {
      method: "DELETE",
      headers: { Cookie: cookie },
    }),
    localEnv
  );
  assert.equal(delV1.status, 403);

  // 8. Defense-in-depth: direct DB update preserves existing template_version
  const updatedDirect = await updateEnvelopeByToken(localSql, "V1FrozenTest1", {
    slug: "Yin-Sousdey",
    pageType: "founder",
    templateVersion: "version2",
    en: "Yin Sousdey",
  });
  assert.equal(updatedDirect.template_version, "version1");

  // 9. Unfrozen version2 row can still be deleted normally
  const delV2 = await handleVercelRequest(
    new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${created.token}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    }),
    localEnv
  );
  assert.equal(delV2.status, 200);
});

test("Immutable release v1.0.0 files match pinned SHA-256 checksums in manifest and SHA256SUMS.txt", () => {
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "releases", "v1.0.0", "manifest.json"), "utf8"));
  const sumsRaw = fs.readFileSync(path.join(root, "releases", "v1.0.0", "SHA256SUMS.txt"), "utf8");
  const sumLines = sumsRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  assert.equal(manifest.releaseTag, "v1.0.0");
  assert.equal(manifest.templateVersion, "version1");
  assert.equal(manifest.fileCount, manifest.files.length);
  assert.equal(sumLines.length, manifest.files.length);

  for (let i = 0; i < manifest.files.length; i++) {
    const entry = manifest.files[i];
    const [expectedHash, expectedPath] = sumLines[i].split(/\s{2,}/);
    assert.equal(expectedPath, entry.path);
    assert.equal(expectedHash, entry.sha256);

    const abs = path.join(root, entry.path);
    const buf =
      entry.encoding === "utf8-lf"
        ? Buffer.from(fs.readFileSync(abs, "utf8").replaceAll("\r\n", "\n"), "utf8")
        : fs.readFileSync(abs);
    const actualHash = crypto.createHash("sha256").update(buf).digest("hex");
    assert.equal(buf.length, entry.bytes, `Byte length changed for frozen file ${entry.path}`);
    assert.equal(actualHash, entry.sha256, `SHA-256 mismatch for frozen file ${entry.path}`);
  }
});
