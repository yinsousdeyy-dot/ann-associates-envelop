import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { handleVercelRequest } from "../api/router.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = path.join(process.cwd(), "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

function mapPathnameToRoute(pathname) {
  if (pathname === "/" || pathname === "/index.html") return { __route: "root" };
  if (pathname === "/studio" || pathname === "/studio/") return { __route: "studio" };
  if (pathname === "/admin/version2" || pathname === "/admin/version2/") return { __route: "admin-version2" };
  if (pathname === "/admin" || pathname === "/admin/") return { __route: "admin" };
  if (pathname === "/api/health") return { __route: "health" };
  if (pathname === "/api/config") return { __route: "config" };
  if (pathname === "/api/admin/session") return { __route: "admin-session" };
  if (pathname === "/api/admin/login") return { __route: "admin-login" };
  if (pathname === "/api/admin/logout") return { __route: "admin-logout" };
  if (pathname === "/api/admin/gmail-bridge") return { __route: "admin-gmail-bridge" };
  if (pathname === "/api/envelopes/bulk" || pathname === "/api/envelopes/bulk/") {
    return { __route: "envelopes-bulk" };
  }
  if (pathname === "/api/envelopes/send-email-bulk" || pathname === "/api/envelopes/send-email-bulk/") {
    return { __route: "envelopes-send-email-bulk" };
  }
  if (pathname === "/api/envelopes" || pathname === "/api/envelopes/") {
    return { __route: "envelopes" };
  }

  const openMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/open\/?$/);
  if (openMatch) return { __route: "envelope-open", id: decodeURIComponent(openMatch[1]) };

  const sendEmailMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/send-email\/?$/);
  if (sendEmailMatch) return { __route: "envelope-send-email", id: decodeURIComponent(sendEmailMatch[1]) };

  const itemMatch = pathname.match(/^\/api\/envelopes\/([^/]+)\/?$/);
  if (itemMatch) return { __route: "envelope-get", id: decodeURIComponent(itemMatch[1]) };

  const toMatch = pathname.match(/^\/to\/([^/]+)\/?$/);
  if (toMatch) return { __route: "to", param: decodeURIComponent(toMatch[1]) };

  const legacyMatch = pathname.match(/^\/e\/([^/]+)\/?$/);
  if (legacyMatch) return { __route: "e", param: decodeURIComponent(legacyMatch[1]) };

  return null;
}

function tryServeStaticAsset(pathname, res) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  const normalized = path.normalize(decodedPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = path.join(PUBLIC_DIR, normalized);
  if (!fullPath.startsWith(PUBLIC_DIR)) return false;

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const localEnv = {
  ...process.env,
  // Enable zero-credential local in-memory storage automatically if DATABASE_URL is not provided
  LOCAL_DEV_STORE: process.env.DATABASE_URL ? "" : "true",
};

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const { pathname } = reqUrl;

    if (pathname === "/firmfounder" || pathname === "/firmfounder/" || pathname === "/firmfounder/index.html") {
      res.writeHead(302, { Location: "/" });
      res.end();
      return;
    }

    const mapped = mapPathnameToRoute(pathname);
    if (!mapped) {
      if (tryServeStaticAsset(pathname, res)) return;
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const routerUrl = new URL("/api/router", `http://${HOST}:${PORT}`);
    for (const [k, v] of Object.entries(mapped)) {
      routerUrl.searchParams.set(k, v);
    }
    for (const [k, v] of reqUrl.searchParams.entries()) {
      if (k !== "__route" && k !== "id" && k !== "param") {
        routerUrl.searchParams.append(k, v);
      }
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else {
        headers.set(k, v);
      }
    }
    headers.set("x-forwarded-proto", "http");
    headers.set("x-forwarded-host", `${HOST}:${PORT}`);

    const method = (req.method || "GET").toUpperCase();
    const init = { method, headers };
    if (method !== "GET" && method !== "HEAD") {
      init.body = await readRequestBody(req);
    }

    const response = await handleVercelRequest(new Request(routerUrl.toString(), init), localEnv);
    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    // Preserve Set-Cookie header properly
    const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    if (setCookies.length > 0) {
      responseHeaders["set-cookie"] = setCookies;
    }

    res.writeHead(response.status, responseHeaders);
    if (method === "HEAD") {
      res.end();
      return;
    }
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Local dev server error", detail: err?.message || String(err) }));
  }
});

server.listen(PORT, HOST, () => {
  const mode = process.env.DATABASE_URL ? "Neon PostgreSQL" : "Local Zero-Config Engine (no keys required)";
  console.log(`\n  Ann & Associates Digital Envelope — Local Engine`);
  console.log(`  URL:     http://localhost:${PORT}/`);
  console.log(`  Storage: ${mode}`);
  console.log(`  Admin:   Default password is configured (see README.md)\n`);
});
