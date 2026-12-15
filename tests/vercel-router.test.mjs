import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildVercelEnv, handleVercelRequest } from "../api/router.js";

test("vercel.json is valid JSON with admin-only portal, noindex headers, robots.txt, and private envelope template", () => {
  const raw = fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8");
  const cfg = JSON.parse(raw);

  assert.equal(cfg.outputDirectory, "public");
  assert.equal(cfg.functions["api/router.js"].includeFiles, "templates/envelope.html");

  const redirectSources = cfg.redirects.map((r) => r.source);
  assert.deepEqual(redirectSources, [
    "/admin",
    "/admin/",
    "/admin.html",
    "/firmfounder",
    "/firmfounder/",
    "/firmfounder/index.html",
  ]);
  for (const r of cfg.redirects) {
    assert.equal(r.destination, "/");
  }

  const sources = cfg.rewrites.map((r) => r.source);
  assert.deepEqual(sources, [
    "/api/health",
    "/api/config",
    "/api/admin/session",
    "/api/admin/login",
    "/api/admin/logout",
    "/api/envelopes/bulk",
    "/api/envelopes",
    "/api/envelopes/:id/open",
    "/api/envelopes/:id",
    "/studio",
    "/studio/",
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

test("Admin sign-in accepts default password firmAdmin@123, issues remembered cookie, and blocks unauthenticated API/studio access", async () => {
  // 1. Unauthenticated GET /api/envelopes is rejected with 401
  const unauthList = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", { method: "GET" }),
    {}
  );
  assert.equal(unauthList.status, 401);

  // 2. Unauthenticated POST /api/envelopes is rejected with 401
  const unauthCreate = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isGeneral: true }),
    }),
    {}
  );
  assert.equal(unauthCreate.status, 401);

  // 3. Unauthenticated GET /studio redirects to / (Admin Sign-In)
  const unauthStudio = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=studio", { method: "GET" }),
    {}
  );
  assert.equal(unauthStudio.status, 302);
  assert.equal(unauthStudio.headers.get("Location"), "https://card.ann-associates.com/");

  // 4. Wrong password is rejected with 401
  const wrongLogin = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong-password", remember: true }),
    }),
    {}
  );
  assert.equal(wrongLogin.status, 401);

  // 5. Default password "firmAdmin@123" signs in and issues a 1-year HttpOnly cookie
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

  // 6. Signed cookie stays authenticated on /api/admin/session & unlocks /studio
  const sessionCheck = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=admin-session", {
      method: "GET",
      headers: { Cookie: cookiePair },
    }),
    {}
  );
  assert.equal(sessionCheck.status, 200);
  const sessionBody = await sessionCheck.json();
  assert.equal(sessionBody.authenticated, true);

  const authStudio = await handleVercelRequest(
    new Request("https://card.ann-associates.com/api/router?__route=studio", {
      method: "GET",
      headers: { Cookie: cookiePair },
    }),
    {}
  );
  assert.equal(authStudio.status, 200);
  assert.match(authStudio.headers.get("X-Robots-Tag") || "", /noindex/);
  const studioHtml = await authStudio.text();
  assert.match(studioHtml, /Ann Sovathana/);
  assert.match(studioHtml, /id="recipient-mode-general"/);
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

test("Root / serves the private Admin Portal Sign-In and /_envelope-shell preserves all envelope features", async () => {
  const env = buildVercelEnv({}, "https://card.ann-associates.com");

  // Root "/" is now the single Admin Portal Sign-In & Workspace
  const portalResp = await env.ASSETS.fetch(new Request("https://card.ann-associates.com/"));
  assert.equal(portalResp.status, 200);
  const portalHtml = await portalResp.text();
  assert.match(portalHtml, /name="robots" content="noindex, nofollow, noarchive, nosnippet"/);
  assert.match(portalHtml, /id="login-form"/);
  assert.match(portalHtml, /id="login-password"/);
  assert.match(portalHtml, /id="login-remember"/);
  assert.match(portalHtml, /id="admin-workspace"[^>]*hidden/);
  assert.match(portalHtml, /id="envelopes-tbody"/);
  assert.match(portalHtml, /id="generate-bulk-btn"/);
  assert.match(portalHtml, /csv-utils\.js/);

  // Private envelope template still preserves all quality, accessibility, and General mode features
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
