import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildVercelEnv, handleVercelRequest } from "../api/router.js";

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

test("Complete UX flow: / shows Login first -> after firmAdmin@123 login / shows 3D Envelope with Manage Client List -> /admin shows clean bilingual admin page without raw link text", async () => {
  // 1. Unauthenticated GET / shows Sign-In screen (with Khmer/EN switch)
  const unauthRoot = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=root", { method: "GET" }),
    {}
  );
  assert.equal(unauthRoot.status, 200);
  assert.match(unauthRoot.headers.get("X-Robots-Tag") || "", /noindex/);
  const loginHtml = await unauthRoot.text();
  assert.match(loginHtml, /id="login-form"/);
  assert.match(loginHtml, /id="lang-km"/);
  assert.match(loginHtml, /id="lang-en"/);

  // 2. Unauthenticated GET /admin redirects to /?next=/admin
  const unauthAdmin = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin", { method: "GET" }),
    {}
  );
  assert.equal(unauthAdmin.status, 302);
  assert.equal(unauthAdmin.headers.get("Location"), "https://card.ann-associates.com/?next=/admin");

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
  assert.match(envHtml, /href="\/admin"/);
  assert.match(envHtml, /Create &amp; Manage Links/);
  assert.doesNotMatch(envHtml, /id="stage1-create-btn"/);

  // 6. Authenticated GET /admin serves the clean bilingual Admin Page with Create Link, Guest Photo, Custom Sender, and no raw URL column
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
  assert.match(adminHtml, /id="lang-km"/);
  assert.match(adminHtml, /id="lang-en"/);
  assert.match(adminHtml, /id="envelopes-tbody"/);
  assert.match(adminHtml, /id="generate-bulk-btn"/);
  assert.match(adminHtml, /id="edit-guest-file"/);
  assert.match(adminHtml, /id="edit-custom-sender"/);
  assert.match(adminHtml, /id="edit-email"/);
  assert.match(adminHtml, /id="email-dialog"/);
  assert.match(adminHtml, /id="email-tag-status"/);
  assert.match(adminHtml, /id="email-tag-save-btn"/);
  assert.match(adminHtml, /id="email-tagged-chip"/);
  assert.match(adminHtml, /id="email-ready-portal"/);
  assert.match(adminHtml, /id="email-send-now-btn"/);
  assert.match(adminHtml, /id="email-open-gmail-app-link"/);
  assert.match(adminHtml, /id="email-connect-phone-btn"/);
  assert.match(adminHtml, /id="open-gmail-connect-btn"/);
  assert.match(adminHtml, /id="gmail-connect-dialog"/);
  assert.match(adminHtml, /id="gmail-copy-script-btn"/);
  assert.match(adminHtml, /id="gmail-webhook-url"/);
  assert.match(adminHtml, /id="email-subject"[\s\S]*autocomplete="off"/);
  assert.doesNotMatch(adminHtml, /id="email-preview-frame"/);
  assert.doesNotMatch(adminHtml, /id="email-dest-outlook"/);
  assert.doesNotMatch(adminHtml, /id="email-dest-eml"/);
  assert.doesNotMatch(adminHtml, /id="email-copy-rich-btn"/);
  assert.doesNotMatch(adminHtml, /class="email-manual-box"/);
  assert.doesNotMatch(adminHtml, /id="email-copy-html-btn"/);
  assert.doesNotMatch(adminHtml, /id="email-download-eml-btn"/);
  assert.match(adminHtml, /id="bulk-email-dialog"/);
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
