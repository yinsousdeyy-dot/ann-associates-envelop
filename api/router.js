import fs from "node:fs";
import path from "node:path";
import worker from "../src/worker.js";

export const ROUTER_BUILD_VERSION = "2026-12-22-version3-link-only-v1";

function createVercelAssetsBinding(publicOrigin) {
  return {
    async fetch(assetRequest) {
      const reqUrl = new URL(typeof assetRequest === "string" ? assetRequest : assetRequest.url);
      const pathname = reqUrl.pathname;

      if (pathname === "/_login-shell") {
        // Explicit literal path so Vercel @vercel/nft traces template changes into the function build cache
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "login.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      if (pathname === "/_envelope-shell-version1") {
        // Immutable frozen version1 snapshot (commit eff90d4, 2026-12-16)
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "envelope-version1.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      if (pathname === "/_envelope-shell-version2") {
        // Immutable frozen version2 snapshot (commit 6a3bc45, 2026-12-22)
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "envelope-version2.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      if (pathname === "/_admin-shell-version2") {
        // Immutable frozen version2 admin snapshot (Create Link + Copy Email Draft, commit 6a3bc45)
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "admin-version2.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      if (pathname === "/_envelope-shell" || pathname === "/_envelope-shell-version3") {
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "envelope.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      if (pathname === "/_admin-shell" || pathname === "/_admin-shell-version3") {
        const html = fs.readFileSync(path.join(process.cwd(), "templates", "admin.html"), "utf8");
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        });
      }

      return new Response("Not Found", { status: 404 });
    },
  };
}

export function buildVercelEnv(processEnv = process.env, publicOrigin = "https://localhost") {
  return {
    DATABASE_URL: processEnv.DATABASE_URL || "",
    IP_HASH_SALT: processEnv.IP_HASH_SALT || "",
    CREATOR_PASSCODE: processEnv.CREATOR_PASSCODE || "",
    ADMIN_PASSWORD: processEnv.ADMIN_PASSWORD || "",
    ADMIN_SESSION_SECRET: processEnv.ADMIN_SESSION_SECRET || "",
    LOCAL_DEV_STORE: processEnv.LOCAL_DEV_STORE || "",
    DEFAULT_EXPIRY_DAYS: processEnv.DEFAULT_EXPIRY_DAYS || "90",
    RATE_LIMIT_CREATE_PER_HOUR: processEnv.RATE_LIMIT_CREATE_PER_HOUR || "100",
    RATE_LIMIT_BULK_PER_HOUR: processEnv.RATE_LIMIT_BULK_PER_HOUR || "30",
    RATE_LIMIT_EMAIL_PER_HOUR: processEnv.RATE_LIMIT_EMAIL_PER_HOUR || "120",
    RATE_LIMIT_EMAIL_BULK_PER_HOUR: processEnv.RATE_LIMIT_EMAIL_BULK_PER_HOUR || "20",
    RATE_LIMIT_AUTH_FAIL_PER_15M: processEnv.RATE_LIMIT_AUTH_FAIL_PER_15M || "8",
    EMAIL_PROVIDER: processEnv.EMAIL_PROVIDER || "",
    EMAIL_FROM: processEnv.EMAIL_FROM || "",
    EMAIL_FROM_NAME: processEnv.EMAIL_FROM_NAME || "",
    EMAIL_REPLY_TO: processEnv.EMAIL_REPLY_TO || "",
    RESEND_API_KEY: processEnv.RESEND_API_KEY || "",
    BREVO_API_KEY: processEnv.BREVO_API_KEY || "",
    POSTMARK_SERVER_TOKEN: processEnv.POSTMARK_SERVER_TOKEN || "",
    POSTMARK_MESSAGE_STREAM: processEnv.POSTMARK_MESSAGE_STREAM || "",
    SENDGRID_API_KEY: processEnv.SENDGRID_API_KEY || "",
    MS_GRAPH_TENANT_ID: processEnv.MS_GRAPH_TENANT_ID || "",
    MS_GRAPH_CLIENT_ID: processEnv.MS_GRAPH_CLIENT_ID || "",
    MS_GRAPH_CLIENT_SECRET: processEnv.MS_GRAPH_CLIENT_SECRET || "",
    MS_GRAPH_SENDER_EMAIL: processEnv.MS_GRAPH_SENDER_EMAIL || "",
    EMAIL_WEBHOOK_URL: processEnv.EMAIL_WEBHOOK_URL || "",
    EMAIL_WEBHOOK_SECRET: processEnv.EMAIL_WEBHOOK_SECRET || "",
    ALLOW_CF_ACCESS: processEnv.ALLOW_CF_ACCESS ?? "false",
    BUILD_VERSION: processEnv.BUILD_VERSION || ROUTER_BUILD_VERSION,
    ASSETS: createVercelAssetsBinding(publicOrigin),
  };
}

function resolveRewrittenPathname(searchParams) {
  const route = searchParams.get("__route") || "";
  if (route === "root") return "/";
  if (route === "admin-version2") return "/admin/version2";
  if (route === "admin") return "/admin";
  if (route === "studio") return "/studio";
  if (route === "health") return "/api/health";
  if (route === "config") return "/api/config";
  if (route === "admin-session") return "/api/admin/session";
  if (route === "admin-login") return "/api/admin/login";
  if (route === "admin-logout") return "/api/admin/logout";
  if (route === "admin-gmail-bridge") return "/api/admin/gmail-bridge";
  if (route === "envelopes") return "/api/envelopes";
  if (route === "envelopes-bulk") return "/api/envelopes/bulk";
  if (route === "envelopes-send-email-bulk") return "/api/envelopes/send-email-bulk";

  if (route === "envelope-open") {
    const id = searchParams.get("id") || "";
    return id ? `/api/envelopes/${encodeURIComponent(id)}/open` : null;
  }

  if (route === "envelope-send-email") {
    const id = searchParams.get("id") || "";
    return id ? `/api/envelopes/${encodeURIComponent(id)}/send-email` : null;
  }

  if (route === "envelope-get") {
    const id = searchParams.get("id") || "";
    return id ? `/api/envelopes/${encodeURIComponent(id)}` : null;
  }

  if (route === "to") {
    const param = searchParams.get("param") || "";
    return param ? `/to/${encodeURIComponent(param)}` : null;
  }

  if (route === "e") {
    const param = searchParams.get("param") || "";
    return param ? `/e/${encodeURIComponent(param)}` : null;
  }

  return null;
}

export async function handleVercelRequest(request, processEnv = process.env) {
  const incomingUrl = new URL(request.url);
  const targetPathname = resolveRewrittenPathname(incomingUrl.searchParams);

  if (!targetPathname) {
    return new Response(JSON.stringify({ error: "Not found." }), {
      status: 404,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const proto = (request.headers.get("x-forwarded-proto") || incomingUrl.protocol.replace(":", "") || "https")
    .split(",")[0]
    .trim();
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || incomingUrl.host)
    .split(",")[0]
    .trim();
  const publicOrigin = `${proto}://${host}`;

  // Strip internal rewrite query parameters while preserving any user query parameters
  const cleanUrl = new URL(targetPathname, publicOrigin);
  for (const [key, value] of incomingUrl.searchParams.entries()) {
    if (key === "__route" || key === "id" || key === "param") continue;
    cleanUrl.searchParams.append(key, value);
  }

  // Sanitize proxy headers so untrusted clients cannot spoof Cloudflare headers on Vercel
  const forwardedHeaders = new Headers(request.headers);
  const allowCfAccess = String(processEnv.ALLOW_CF_ACCESS ?? "false").toLowerCase() === "true";
  forwardedHeaders.delete("cf-connecting-ip");
  if (!allowCfAccess) {
    forwardedHeaders.delete("cf-access-authenticated-user-email");
    forwardedHeaders.delete("cf-access-jwt-assertion");
  }

  const trustedVercelIp =
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (trustedVercelIp) {
    forwardedHeaders.set("x-forwarded-for", trustedVercelIp);
  }

  const method = request.method.toUpperCase();
  const init = {
    method,
    headers: forwardedHeaders,
  };

  if (method !== "GET" && method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  const forwardedRequest = new Request(cleanUrl.toString(), init);
  const env = buildVercelEnv(processEnv, publicOrigin);
  return worker.fetch(forwardedRequest, env);
}

export default {
  async fetch(request) {
    return handleVercelRequest(request, process.env);
  },
};
