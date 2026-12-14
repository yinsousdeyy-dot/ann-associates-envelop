# Backend Setup Guide — Cloudflare Workers + Neon PostgreSQL URL Shortener

This repository runs on **Cloudflare Workers (Node.js compatibility) + Neon PostgreSQL** to generate clean, receiver-named short invitation links (`/to/<receiver-name>-<token>`) with dynamic Telegram/Messenger link previews (`og:site_name` displays the receiver's name instead of `yinsousdeyy.workers.dev`).

## Architecture Overview

- **Hosting:** Cloudflare Workers + Static Assets ([wrangler.jsonc](wrangler.jsonc), [src/worker.js](src/worker.js))
- **Database:** Neon PostgreSQL over serverless HTTP (`@neondatabase/serverless` in [src/db.js](src/db.js)) — auto-initializes tables & columns on first request, with full SQL scripts in [db/schema.sql](db/schema.sql) and [db/migration-url-shortener-and-founder-fields.sql](db/migration-url-shortener-and-founder-fields.sql)
- **Clean Receiver-Named Short Links:**
  - `POST /api/envelopes` saves all fields (including compressed guest photo frame and custom sender identity) to Neon PostgreSQL and returns a clean short URL:
    `https://<your-domain>/to/<receiver-name>-<12-char-token>`
  - `GET /to/<receiver-name>-<token>` (and backwards-compatible `GET /e/<token>`) serves the envelope HTML shell with:
    - Dynamic `<meta property="og:site_name" content="<Receiver Name>">` so Telegram displays the receiver's name in the link preview header instead of `yinsousdeyy.workers.dev`
    - Instant zero-flash server-side bootstrap JSON (`<script id="envelope-bootstrap" type="application/json">`)
    - Tamper-proof slug verification (editing the name in `/to/...` redirects back to the true stored receiver slug)
- **Optional Creator Passcode:**
  - If `CREATOR_PASSCODE` is set as a Worker secret in Cloudflare, `POST /api/envelopes` requires it (constant-time SHA-256 verification + brute-force rate limit), and the modal automatically reveals the passcode input.
  - If `CREATOR_PASSCODE` is not set (or Cloudflare Access is active), short links are generated seamlessly with per-IP rate limiting.

## 1. Configure Secrets in Cloudflare Workers

In your Cloudflare Workers dashboard (**Settings → Variables and Secrets**) or via Wrangler CLI:

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put IP_HASH_SALT
# Optional: only set if you want a creator passcode prompt before generating links
npx wrangler secret put CREATOR_PASSCODE
```

- `DATABASE_URL` — Neon **Pooled Connection String** (`postgresql://...pooler...neon.tech/neondb?sslmode=require`)
- `IP_HASH_SALT` — random 64-char hex string (for privacy-safe hashed IP rate limiting)
- `CREATOR_PASSCODE` *(optional)* — shared passcode for your team

## 2. Optional Manual Schema Execution

`src/db.js` automatically runs idempotent `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements on cold start. If you prefer applying schema manually in the Neon SQL Editor:
- Fresh database: run [db/schema.sql](db/schema.sql)
- Existing database from earlier backend branch: run [db/migration-url-shortener-and-founder-fields.sql](db/migration-url-shortener-and-founder-fields.sql)

## 3. API Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Verifies Neon DB connectivity and returns UTC + Cambodia (`Asia/Phnom_Penh`) server time |
| `GET /api/config` | Returns whether `CREATOR_PASSCODE` is required so the modal shows/hides the passcode field automatically |
| `POST /api/envelopes` | Validates input (including guest photo & custom sender), stores row in Neon, returns clean `shortUrl` (`/to/<receiver-name>-<token>`) |
| `GET /api/envelopes/:id` | Read-only immutable envelope payload (accepts bare `:token` or `<slug>-<token>`, never increments `open_count`) |
| `POST /api/envelopes/:id/open` | Atomically records `first_opened_at`, `last_opened_at`, and increments `open_count` when wax seal is tapped |
| `GET /to/:slugAndToken` | Serves matching normal or founder HTML shell with receiver-named `og:site_name`, dynamic OG tags, and server bootstrap |
| `GET /e/:token` | Backwards-compatible legacy short link route |
