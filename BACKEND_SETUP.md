# Backend Setup Guide — Cloudflare Workers + Neon PostgreSQL

This branch (`backend/cloudflare-neon`) adds a hardened **Cloudflare Workers (Node.js compatibility) + Neon PostgreSQL** backend for tamper-proof short invitation links (`/e/<token>`) with server-authoritative timestamps and shared-passcode / Cloudflare Access creation protection (no user login system required).

## Architecture Overview

- **Hosting:** Cloudflare Workers + Static Assets ([wrangler.jsonc](wrangler.jsonc), [src/worker.js](src/worker.js))
- **Database:** Neon PostgreSQL over serverless HTTP (`@neondatabase/serverless` in [src/db.js](src/db.js)) — avoids TCP connection exhaustion across edge isolates
- **Schema:** [db/schema.sql](db/schema.sql) (`envelopes` + distributed `rate_limits` tables, all timestamps stored as UTC `TIMESTAMPTZ`)
- **Security Controls ([src/security.js](src/security.js), [src/validation.js](src/validation.js)):**
  - **No Admin Login Accounts:** Creation (`POST /api/envelopes`) requires either a **Cloudflare Access** authenticated header or a **shared secret passcode** (`X-Creator-Passcode`), verified with constant-time SHA-256 `timingSafeEqual`
  - **Tamper-Proof Short Links:** 128-bit CSPRNG Base62 tokens (22 chars, e.g. `/e/k9Xm2pQ7vR4nL8wZ1aB3cD`) — immutable in PostgreSQL; receiver pages ignore URL query params
  - **Bot-Safe Open Tracking:** `GET /e/:token` and `GET /api/envelopes/:token` are strictly read-only so Telegram/Messenger link-preview bots never trigger `first_opened_at`; `POST /api/envelopes/:token/open` fires only when the guest taps the gold wax seal
  - **Rate Limiting & Brute-Force Protection:** Per-IP distributed rate limits using daily-salted SHA-256 IP hashes (raw IP addresses are never stored)
  - **Privacy & Indexing Protection:** Private invites send `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`, and `Cache-Control: private, no-store`

## 1. Create Neon PostgreSQL Database & Apply Schema

1. Create a free PostgreSQL project on [Neon](https://neon.tech/).
2. Open the **Neon SQL Editor** (or use `psql`) and run [db/schema.sql](db/schema.sql).
3. Copy your **Pooled Connection String** (`postgresql://...pooler...neon.tech/neondb?sslmode=require`).

## 2. Install Dependencies

```bash
npm install
```

## 3. Configure Secrets (Never Commit to Git)

### Local Development
Copy `.dev.vars.example` to `.dev.vars` and set:
- `DATABASE_URL` — Neon pooled connection string
- `CREATOR_PASSCODE` — strong shared team passcode (e.g., `openssl rand -base64 24`)
- `IP_HASH_SALT` — random 64-char hex secret (e.g., `openssl rand -hex 32`)

Run locally:
```bash
npm run dev
```

### Production (Cloudflare Workers)
Set secrets securely in Cloudflare:
```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put CREATOR_PASSCODE
npx wrangler secret put IP_HASH_SALT
```

Deploy to Cloudflare:
```bash
npm run deploy
```

## 4. API Reference

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Verifies Neon DB connectivity and returns UTC + Cambodia (`Asia/Phnom_Penh`) server time |
| `POST /api/envelopes` | `X-Creator-Passcode` or Cloudflare Access | Validates input, mints 22-char Base62 token, stores immutable row in Neon, returns `shortUrl` (`/e/<token>`) |
| `GET /api/envelopes/:token` | Public (opaque token) | Read-only immutable envelope payload (never increments `open_count`) |
| `POST /api/envelopes/:token/open` | Public (opaque token) | Atomically records `first_opened_at`, `last_opened_at`, and increments `open_count` when wax seal is tapped |
| `GET /e/:token` | Public (opaque token) | Serves matching normal or founder HTML shell with escaped OG preview tags, `noindex`, and `no-referrer` |

## 5. Optional: Cloudflare Access (Zero Trust)

If you prefer zero passcode typing for your team:
1. In Cloudflare Zero Trust → **Access → Applications**, protect `/` and `/firmfounder/` (leaving `/e/*` and `/api/envelopes/*` open for guests) with email OTP for `@yourfirm.com`.
2. Cloudflare automatically attaches `Cf-Access-Authenticated-User-Email` + `Cf-Access-Jwt-Assertion`, and `src/worker.js` authorizes link creation automatically (`ALLOW_CF_ACCESS = "true"`).
