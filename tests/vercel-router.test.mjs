import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildVercelEnv, handleVercelRequest } from "../api/router.js";

test("vercel.json is valid JSON with required rewrites, redirects, headers, and HTML includeFiles", () => {
  const raw = fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8");
  const cfg = JSON.parse(raw);

  assert.equal(cfg.outputDirectory, "public");
  assert.equal(cfg.functions["api/router.js"].includeFiles, "public/{index,admin}.html");

  const redirectSources = cfg.redirects.map((r) => r.source);
  assert.deepEqual(redirectSources, ["/firmfounder", "/firmfounder/", "/firmfounder/index.html"]);
  for (const r of cfg.redirects) {
    assert.equal(r.destination, "/");
    assert.equal(r.permanent, true);
  }

  const sources = cfg.rewrites.map((r) => r.source);
  assert.deepEqual(sources, [
    "/api/health",
    "/api/config",
    "/api/envelopes/bulk",
    "/api/envelopes",
    "/api/envelopes/:id/open",
    "/api/envelopes/:id",
    "/admin",
    "/admin/",
    "/to/:slugAndToken",
    "/e/:token",
  ]);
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
    CREATOR_PASSCODE: "secret-passcode",
  });

  assert.equal(resp.status, 200);
  const body = await resp.json();
  assert.equal(body.ok, true);
  assert.equal(body.databaseConfigured, true);
  assert.equal(body.cfAccessAuthenticated, false);
  assert.equal(body.passcodeRequired, true);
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
  assert.equal(resp.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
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

test("Vercel ASSETS binding loads the promoted founder HTML shell directly at root /", async () => {
  const env = buildVercelEnv({}, "https://card.ann-associates.com");

  const homeResp = await env.ASSETS.fetch(new Request("https://card.ann-associates.com/"));
  assert.equal(homeResp.status, 200);
  const homeHtml = await homeResp.text();
  assert.match(homeHtml, /Ann Sovathana/);
  assert.doesNotMatch(homeHtml, /\/firmfounder\//);
  // Ensure guest frame overlay is strictly deferred (zero eager src download on load) and offers WebP
  assert.doesNotMatch(homeHtml, /(?<![\w-])src="\/images\/guest-frame\.png"/);
  assert.match(homeHtml, /data-srcset="\/images\/guest-frame\.webp"/);
  // Ensure touch responsiveness, modal scroll containment, and animation-scoped will-change exist
  assert.match(homeHtml, /touch-action:\s*manipulation/);
  assert.match(homeHtml, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(homeHtml, /overscroll-behavior:\s*contain/);
  assert.match(homeHtml, /\.envelope-scene\.is-animating[\s\S]*will-change:\s*transform,\s*opacity/);
  // Ensure MiSans Khmer Bold & Medium fonts, 3-line blessing, and 3D wax-seal hit-test fix exist
  assert.match(homeHtml, /\/fonts\/MiSansKhmer-Bold\.ttf/);
  assert.match(homeHtml, /\/fonts\/MiSansKhmer-Medium\.ttf/);
  assert.match(homeHtml, /id="blessing-km-lead"/);
  assert.match(homeHtml, /id="blessing-km-body"/);
  assert.match(homeHtml, /blessing-km-line/);
  assert.match(homeHtml, /translate3d\(-50%, -50%, 24px\)/);
  // Ensure visually-hidden never un-hides on :active/:focus-within (prevents radio card jump mid-click)
  assert.doesNotMatch(homeHtml, /\.visually-hidden:where\(:not\(:focus-within,\s*:active\)\)/);
  assert.match(homeHtml, /\.choice-card > \*[\s\S]*pointer-events:\s*none/);
  // Ensure personal note & clean short link preview box are cleanly removed
  assert.doesNotMatch(homeHtml, /id="input-msg"/);
  assert.doesNotMatch(homeHtml, /id="personal-note-box"/);
  assert.doesNotMatch(homeHtml, /class="generated-box"/);
  assert.doesNotMatch(homeHtml, /id="generated-url"/);
  assert.match(homeHtml, /id="copy-feedback"[^>]*role="status"/);
  assert.match(homeHtml, /\.copy-feedback:empty[\s\S]*display:\s*none/);
  // Ensure existing receiver name inputs remain intact and receiver role/position fields are present
  assert.match(homeHtml, /id="input-km"/);
  assert.match(homeHtml, /id="input-en"/);
  assert.match(homeHtml, /id="input-role-km"[\s\S]*name="rkm"/);
  assert.match(homeHtml, /id="input-role-en"[\s\S]*name="ren"/);
  assert.match(homeHtml, /data-recipient-role-group/);
  assert.match(homeHtml, /data-recipient-role-km/);
  assert.match(homeHtml, /data-recipient-role-en/);
  // Ensure quality-preserving WebP <picture>/image-set delivery and Retina portrait compressor floor
  assert.match(homeHtml, /href="\/images\/founder-portrait\.webp"[^>]*fetchpriority="high"/);
  assert.match(homeHtml, /srcset="\/images\/corner-ornament\.webp"/);
  assert.match(homeHtml, /image-set\([\s\S]*\/paper-pattern\.webp/);
  assert.match(homeHtml, /QUALITY_STEPS\s*=\s*\[0\.88,\s*0\.84,\s*0\.80,\s*0\.78\]/);
  assert.doesNotMatch(homeHtml, /tryEncode\("image\/webp",\s*0\.56\)/);
  // Ensure General (ទូទៅ) mode controls and /admin link are present
  assert.match(homeHtml, /id="recipient-mode-general"/);
  assert.match(homeHtml, /ទូទៅ/);
  assert.match(homeHtml, /id="poster-recipient-block"/);
  assert.match(homeHtml, /href="\/admin"/);

  // Ensure /admin route loads admin.html with private noindex headers
  const adminReq = new Request("https://card.ann-associates.com/api/router?__route=admin", {
    method: "GET",
    headers: {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "card.ann-associates.com",
    },
  });
  const adminResp = await handleVercelRequest(adminReq, {});
  assert.equal(adminResp.status, 200);
  assert.equal(adminResp.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  const adminHtml = await adminResp.text();
  assert.match(adminHtml, /csv-utils\.js/);
  assert.match(adminHtml, /id="envelopes-tbody"/);
  assert.match(adminHtml, /id="generate-bulk-btn"/);
  assert.match(adminHtml, /id="edit-dialog"/);
});
