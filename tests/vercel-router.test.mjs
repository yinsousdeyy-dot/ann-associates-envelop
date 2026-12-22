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
    "/admin/version2",
    "/admin/version2/", // why not exist, is it just unecessary code?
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

test("Complete UX flow: / shows Login first -> after firmAdmin@123 login / shows 3D Envelope -> /admin serves version3 link-only page (no email draft) while /admin/version2 serves frozen version2 (Create Link + Copy Email Draft)", async () => {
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

  // 2b. Unauthenticated GET /admin/version2 redirects to /?next=/admin/version2 (and preserves ?create=1)
  const unauthAdminV2 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-version2", { method: "GET" }),
    {}
  );
  assert.equal(unauthAdminV2.status, 302);
  assert.equal(unauthAdminV2.headers.get("Location"), "https://card.ann-associates.com/?next=/admin/version2");

  const unauthAdminV2Create = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-version2&create=1", { method: "GET" }),
    {}
  );
  assert.equal(unauthAdminV2Create.status, 302);
  assert.equal(
    unauthAdminV2Create.headers.get("Location"),
    "https://card.ann-associates.com/?next=%2Fadmin%2Fversion2%3Fcreate%3D1"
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

  // 6. Authenticated GET /admin serves NEW version3 link-only Admin Page (NO email draft or copy email)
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
  assert.match(adminHtml, /id="workspace-guide"/);
  assert.match(adminHtml, /id="create-guide"/);
  assert.match(adminHtml, /Quick Guide — How to Create a Link/);
  assert.match(adminHtml, /How to create a link/);
  assert.match(adminHtml, /id="open-new-btn"/);
  assert.match(adminHtml, /id="hero-create-btn"/);
  assert.match(adminHtml, /id="create-another-btn"/);
  assert.match(adminHtml, /id="empty-state"/);
  assert.match(adminHtml, /id="link-result-panel"/);
  assert.match(adminHtml, /id="active-short-url"/);
  assert.match(adminHtml, /id="copy-link-btn"/);
  assert.match(adminHtml, /id="edit-guest-file"/);
  assert.match(adminHtml, /id="edit-custom-sender"/);
  assert.match(adminHtml, /href="\/admin\/version2"/);
  assert.match(adminHtml, /initialParams\.get\("create"\) === "1"/);
  assert.match(adminHtml, /openEditModal\(null\)/);
  assert.match(adminHtml, /history\.replaceState/);
  // No email draft / copy email UI in version3
  assert.doesNotMatch(adminHtml, /email-template\.js/);
  assert.doesNotMatch(adminHtml, /buildEnvelopeEmail/);
  assert.doesNotMatch(adminHtml, /id="template-subject"/);
  assert.doesNotMatch(adminHtml, /id="template-body-card"/);
  assert.doesNotMatch(adminHtml, /id="copy-email-btn"/);
  assert.doesNotMatch(adminHtml, /id="copy-subject-btn"/);
  assert.doesNotMatch(adminHtml, /Copy Email/);
  assert.doesNotMatch(adminHtml, /Copy Template/);
  assert.doesNotMatch(adminHtml, /id="preview-theme-group"/);
  // Removed clutter from earlier versions stays removed
  assert.doesNotMatch(adminHtml, /id="open-gmail-connect-btn"/);
  assert.doesNotMatch(adminHtml, /id="open-csv-btn"/);
  assert.doesNotMatch(adminHtml, /id="quick-general-btn"/);
  assert.doesNotMatch(adminHtml, /id="open-bulk-email-btn"/);
  assert.doesNotMatch(adminHtml, /id="envelopes-tbody"/);

  // 7. Authenticated GET /admin/version2 serves FROZEN version2 Admin Page (Create Link + Copy Email Draft)
  const authedAdminV2 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-version2", {
      method: "GET",
      headers: { Cookie: cookiePair },
    }),
    {}
  );
  assert.equal(authedAdminV2.status, 200);
  assert.match(authedAdminV2.headers.get("X-Robots-Tag") || "", /noindex/);
  const adminV2Html = await authedAdminV2.text();
  assert.match(adminV2Html, /<html lang="en">/);
  assert.match(adminV2Html, /id="open-new-btn"/);
  assert.match(adminV2Html, /id="template-subject"/);
  assert.match(adminV2Html, /id="template-body-card"/);
  assert.match(adminV2Html, /id="copy-email-btn"/);
  assert.match(adminV2Html, /id="copy-subject-btn"/);
  assert.match(adminV2Html, /id="copy-link-btn"/);
  assert.match(adminV2Html, /\/frozen\/version2\/email-template\.js/);
  assert.match(adminV2Html, /\/frozen\/version2\/csv-utils\.js/);
  assert.match(adminV2Html, /\/frozen\/version2\/images\/founder-portrait\.jpg/);
  assert.match(adminV2Html, /\/\?next=\/admin\/version2/);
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

test("Frozen version1 and version2 snapshots are self-contained and isolated from live version3", async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8"));
  const frozenHeader = cfg.headers.find((h) => h.source === "/frozen/:path*");
  assert.ok(frozenHeader, "vercel.json must configure immutable cache header for /frozen/:path*");
  assert.match(frozenHeader.headers[0].value, /immutable/);

  const env = buildVercelEnv({}, "https://card.ann-associates.com");
  const [v1Resp, v2EnvResp, v2AdminResp, v3DefaultResp, v3AliasResp, v3AdminAliasResp, v3AdminResp] = await Promise.all([
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell-version1")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell-version2")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_admin-shell-version2")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_envelope-shell-version3")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_admin-shell-version3")),
    env.ASSETS.fetch(new Request("https://card.ann-associates.com/_admin-shell")),
  ]);
  assert.equal(v1Resp.status, 200);
  assert.equal(v2EnvResp.status, 200);
  assert.equal(v2AdminResp.status, 200);
  assert.equal(v3DefaultResp.status, 200);
  assert.equal(v3AliasResp.status, 200);
  assert.equal(v3AdminAliasResp.status, 200);
  assert.equal(v3AdminResp.status, 200);

  const v1Html = await v1Resp.text();
  const v2EnvHtml = await v2EnvResp.text();
  const v2AdminHtml = await v2AdminResp.text();
  const v3Html = await v3DefaultResp.text();
  const v3AliasHtml = await v3AliasResp.text();
  const v3AdminHtml = await v3AdminResp.text();
  const v3AdminAliasHtml = await v3AdminAliasResp.text();

  assert.equal(v3Html, v3AliasHtml);
  assert.equal(v3AdminHtml, v3AdminAliasHtml);

  // Khmer text checks across frozen v1, frozen v2, and live v3
  assert.match(v1Html, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v1Html, /សំបុត្រភ្ាកផ្អើល/);
  assert.match(v2EnvHtml, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v2EnvHtml, /សំបុត្រភ្ាកផ្អើល/);
  assert.match(v3Html, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v3Html, /សំបុត្រភ្ាកផ្អើល/);

  // Isolation checks: each frozen template points only to its own /frozen/versionN/ prefix
  assert.match(v1Html, /\/frozen\/version1\//);
  assert.doesNotMatch(v1Html, /\/frozen\/version2\//);
  assert.match(v2EnvHtml, /\/frozen\/version2\//);
  assert.doesNotMatch(v2EnvHtml, /\/frozen\/version1\//);
  assert.doesNotMatch(v3Html, /\/frozen\/version[12]\//);
  assert.doesNotMatch(v3AdminHtml, /\/frozen\/version[12]\//);

  // Admin links: v1 -> /admin, v2 -> /admin/version2?create=1, v3 -> /admin?create=1
  assert.match(v1Html, /id="stage1-admin-link" href="\/admin"/);
  assert.match(v1Html, /id="stage2-admin-link" href="\/admin"/);
  assert.doesNotMatch(v1Html, /\/admin\?create=1/);
  assert.match(v2EnvHtml, /id="stage1-admin-link" href="\/admin\/version2\?create=1"/);
  assert.match(v2EnvHtml, /id="stage2-admin-link" href="\/admin\/version2\?create=1"/);
  assert.match(v3Html, /id="stage1-admin-link" href="\/admin\?create=1"/);
  assert.match(v3Html, /id="stage2-admin-link" href="\/admin\?create=1"/);

  // Every local static asset inside version1, version2 envelope, version2 admin, and frozen v2 email-template.js must be versioned and exist on disk
  const unversionedRegex =
    /(["'(])\/(?!frozen\/)[^"')\s]+\.(?:png|jpe?g|webp|svg|gif|ttf|woff2?|css|js|ico)/gi;
  assert.equal(v1Html.match(unversionedRegex), null, "Found unversioned local assets in version1");
  assert.equal(v2EnvHtml.match(unversionedRegex), null, "Found unversioned local assets in version2 envelope");
  assert.equal(v2AdminHtml.match(unversionedRegex), null, "Found unversioned local assets in version2 admin");

  const frozenV2EmailTpl = fs.readFileSync(
    path.join(process.cwd(), "public", "frozen", "version2", "email-template.js"),
    "utf8"
  );
  assert.equal(frozenV2EmailTpl.match(unversionedRegex), null, "Found unversioned local assets in frozen v2 email-template.js");
  assert.match(frozenV2EmailTpl, /\/frozen\/version2\/images\/email-envelope-lawfirm\.jpg/);
  assert.match(frozenV2EmailTpl, /\/frozen\/version2\/images\/founder-portrait\.jpg/);

  const v1Referenced = new Set(
    (v1Html.match(/\/frozen\/version1\/[^"')\s]+\.(?:png|jpe?g|webp|ttf)/gi) || []).concat([
      "/frozen/version1/envelope-preview.jpg",
      "/frozen/version1/images/email-envelope-coltd.jpg",
      "/frozen/version1/images/email-envelope-lawfirm.jpg",
      "/frozen/version1/images/email-envelope-academy.jpg",
    ])
  );
  assert.equal(v1Referenced.size, 20);
  for (const relUrl of v1Referenced) {
    const diskPath = path.join(process.cwd(), "public", relUrl.replace(/^\//, ""));
    assert.equal(fs.existsSync(diskPath), true, `Missing frozen v1 asset on disk: ${relUrl}`);
  }

  const v2Referenced = new Set(
    (v2EnvHtml.match(/\/frozen\/version2\/[^"')\s]+\.(?:png|jpe?g|webp|ttf)/gi) || [])
      .concat(v2AdminHtml.match(/\/frozen\/version2\/[^"')\s]+\.(?:png|jpe?g|webp|ttf|js)/gi) || [])
      .concat([
        "/frozen/version2/envelope-preview.jpg",
        "/frozen/version2/images/email-envelope-coltd.jpg",
        "/frozen/version2/images/email-envelope-lawfirm.jpg",
        "/frozen/version2/images/email-envelope-academy.jpg",
      ])
  );
  assert.equal(v2Referenced.size, 22);
  for (const relUrl of v2Referenced) {
    const diskPath = path.join(process.cwd(), "public", relUrl.replace(/^\//, ""));
    assert.equal(fs.existsSync(diskPath), true, `Missing frozen v2 asset on disk: ${relUrl}`);
  }
});

test("version1 and version2 links stay frozen, resist edit/delete, and coexist with new version3 links", async () => {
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

  // Seed a frozen version2 row (holds Create Link + Copy Email Draft era)
  await createEnvelope(localSql, {
    token: "V2FrozenTest1",
    slug: "Frozen-V2-Guest",
    pageType: "founder",
    templateVersion: "version2",
    isGeneral: false,
    firm: "lawfirm",
    theme: "lawfirm",
    tone: "collaborator",
    showCorp: true,
    en: "Frozen V2 Guest",
    guestImg: "/images/logo-law-firm.png",
  });

  // Seed a frozen version2 custom-sender row
  await createEnvelope(localSql, {
    token: "V2FrozenCust2",
    slug: "custom-v2",
    pageType: "founder",
    templateVersion: "version2",
    isGeneral: false,
    firm: "lawfirm",
    theme: "lawfirm",
    tone: "collaborator",
    showCorp: true,
    en: "Custom V2 Guest",
    hasCustomSender: true,
    senderEn: "Partner Sender V2",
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

  // 2. Create a brand-new envelope -> must be stamped version3
  const createResp = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
      body: JSON.stringify({ en: "New Guest V3", theme: "coltd", pageType: "founder" }),
    }),
    localEnv
  );
  assert.equal(createResp.status, 201);
  const created = await createResp.json();
  assert.equal(created.envelope.templateVersion, "version3");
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

  // 5. Opening version2 link renders frozen version2 template, frozen OG image, remapped relative asset, and /admin/version2?create=1
  const v2Page = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=to&param=Frozen-V2-Guest-V2FrozenTest1", {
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
  assert.doesNotMatch(v2Body, /\/frozen\/version1\//);
  assert.match(
    v2Body,
    /property="og:image" content="https:\/\/card\.ann-associates\.com\/frozen\/version2\/images\/email-envelope-lawfirm\.jpg"/
  );
  assert.match(v2Body, /"guestImg":"\/frozen\/version2\/images\/logo-law-firm\.png"/);
  assert.match(v2Body, /"templateVersion":"version2"/);
  assert.match(v2Body, /"isFrozen":true/);
  assert.match(v2Body, /href="\/admin\/version2\?create=1"/);

  // 6. Custom-sender version2 strips the frozen founder-portrait preload link
  const v2CustomPage = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=to&param=custom-v2-V2FrozenCust2", {
      method: "GET",
    }),
    localEnv
  );
  assert.equal(v2CustomPage.status, 200);
  const v2CustomBody = await v2CustomPage.text();
  assert.doesNotMatch(v2CustomBody, /<link[^>]*founder-portrait\.webp/);

  // 7. Opening newly created version3 link renders live version3 template and live OG image
  const v3Param = `${created.slug}-${created.token}`;
  const v3Page = await handleVercelRequest(
    new Request(`https://card.ann-associates.com/api/router?__route=to&param=${encodeURIComponent(v3Param)}`, {
      method: "GET",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "card.ann-associates.com",
      },
    }),
    localEnv
  );
  assert.equal(v3Page.status, 200);
  assert.equal(v3Page.headers.get("X-Envelope-Template-Version"), "version3");
  const v3Body = await v3Page.text();
  assert.match(v3Body, /សំបុត្រភ្ញាក់ផ្អើល/);
  assert.doesNotMatch(v3Body, /\/frozen\/version[12]\//);
  assert.match(
    v3Body,
    /property="og:image" content="https:\/\/card\.ann-associates\.com\/images\/email-envelope-coltd\.jpg"/
  );

  // 8. Open-tracking still works on both frozen version1 and frozen version2 links
  const openV1 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-open&id=V1FrozenTest1", {
      method: "POST",
    }),
    localEnv
  );
  assert.equal(openV1.status, 200);
  assert.equal((await openV1.json()).openCount, 1);

  const openV2 = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelope-open&id=V2FrozenTest1", {
      method: "POST",
    }),
    localEnv
  );
  assert.equal(openV2.status, 200);
  assert.equal((await openV2.json()).openCount, 1);

  // 9. Unauthenticated DELETE returns 401; authenticated PATCH & DELETE on frozen v1/v2 return 403
  for (const frozenToken of ["V1FrozenTest1", "V2FrozenTest1"]) {
    const unauthDel = await handleVercelRequest(
      new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${frozenToken}`, {
        method: "DELETE",
      }),
      localEnv
    );
    assert.equal(unauthDel.status, 401);

    const patchFrozen = await handleVercelRequest(
      new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${frozenToken}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ en: "Tampered" }),
      }),
      localEnv
    );
    assert.equal(patchFrozen.status, 403);

    const delFrozen = await handleVercelRequest(
      new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${frozenToken}`, {
        method: "DELETE",
        headers: { Cookie: cookie },
      }),
      localEnv
    );
    assert.equal(delFrozen.status, 403);
  }

  // 10. Defense-in-depth: direct DB update preserves existing template_version for both v1 and v2
  const updatedV1 = await updateEnvelopeByToken(localSql, "V1FrozenTest1", {
    slug: "Yin-Sousdey",
    pageType: "founder",
    templateVersion: "version3",
    en: "Yin Sousdey",
  });
  assert.equal(updatedV1.template_version, "version1");

  const updatedV2 = await updateEnvelopeByToken(localSql, "V2FrozenTest1", {
    slug: "Frozen-V2-Guest",
    pageType: "founder",
    templateVersion: "version3",
    en: "Frozen V2 Guest",
  });
  assert.equal(updatedV2.template_version, "version2");

  // 11. Unfrozen version3 row can still be edited and deleted normally
  const patchV3 = await handleVercelRequest(
    new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${created.token}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ en: "New Guest V3 Edited" }),
    }),
    localEnv
  );
  assert.equal(patchV3.status, 200);
  assert.equal((await patchV3.json()).envelope.en, "New Guest V3 Edited");

  const delV3 = await handleVercelRequest(
    new Request(`https://card.ann-associates.com/api/router?__route=envelope-get&id=${created.token}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    }),
    localEnv
  );
  assert.equal(delV3.status, 200);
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

test("Immutable release v2.0.0 files match pinned SHA-256 checksums in manifest and SHA256SUMS.txt", () => {
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "releases", "v2.0.0", "manifest.json"), "utf8"));
  const sumsRaw = fs.readFileSync(path.join(root, "releases", "v2.0.0", "SHA256SUMS.txt"), "utf8");
  const sumLines = sumsRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  assert.equal(manifest.releaseTag, "v2.0.0");
  assert.equal(manifest.templateVersion, "version2");
  assert.equal(manifest.adminRoute, "/admin/version2");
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
    assert.equal(buf.length, entry.bytes, `Byte length changed for frozen v2 file ${entry.path}`);
    assert.equal(actualHash, entry.sha256, `SHA-256 mismatch for frozen v2 file ${entry.path}`);
  }
});
