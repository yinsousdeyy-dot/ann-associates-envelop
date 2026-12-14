import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildVercelEnv, handleVercelRequest } from "../api/router.js";

test("vercel.json is valid JSON with required rewrites, redirects, headers, and HTML includeFiles", () => {
  const raw = fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8");
  const cfg = JSON.parse(raw);

  assert.equal(cfg.outputDirectory, "public");
  assert.equal(cfg.functions["api/router.js"].includeFiles, "public/index.html");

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
    "/api/envelopes",
    "/api/envelopes/:id/open",
    "/api/envelopes/:id",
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
});
