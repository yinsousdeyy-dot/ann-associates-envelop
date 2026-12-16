# Ann & Associates — New Year 2027 Digital Envelope Portal

A luxury **New Year 2027** bilingual (Khmer & English) 3D digital greeting envelope platform for **Ann & Associates** (`Co., Ltd.`, `Law Firm`, and `Academy`), with a private Admin Portal, bulk CSV/Excel link generator, and clean personalized or general (`ទូទៅ`) receiver links.

---

## Quick Start — Running Locally (No Keys or Credentials Required)

You can run the full application locally right away without setting up any `.env` file, API keys, or external database credentials.

### 1. Prerequisites
- **Node.js 20 or newer** (`node -v`)

### 2. Install & Run
```bash
npm install
npm run dev
```

### 3. Open in Browser
Open **`http://localhost:3000`** in your browser:
1. **Admin Sign-In** appears first.
   - Sign in with the default admin password (`firmAdmin@123`).
   - Keep **Remember me** checked so you only sign in once on your device.
2. After signing in, the **3D Envelope Preview** opens automatically.
   - Switch between the 3 firm envelope themes (**Co., Ltd.**, **Law Firm**, **Academy**) and tap the gold wax seal to preview the greeting card.
3. Click **`គ្រប់គ្រង & បង្កើតលីង • Create & Manage Links`** (opens `/admin`) to:
   - Toggle the Admin UI between **Khmer (`ខ្មែរ`)** and **English (`EN`)**.
   - Create a **Personalized** link (name, position, optional guest photo frame, optional custom sender) or a **General (`ទូទៅ`)** wish-only link for everyone.
   - **Bulk Import CSV / Excel** client lists:
     - Auto-detects Khmer vs English names (`Khmer → Khmer`, `English → English`) and optional **Email** column.
     - Automatically formats `Position = Position + "of" + Company Name`.
     - Generates all links in one click and records them in the client list.
   - **Send via Email (`✉ អ៊ីមែល • Email` & `✉ Bulk Send Email`):**
     - Live interactive inbox preview combining a **clickable theme-matched sealed envelope image** (Method 1) and a **bulletproof HTML CTA button** (Method 2), or choose either layout individually.
     - **Zero-setup manual flow (works immediately with no API key):** 1-click **Copy for Gmail / Outlook** (pastes clickable envelope + styled button directly into Gmail/Outlook), **Open Gmail & Copy**, or **Download `.eml` Draft** (opens directly in Outlook / Apple Mail).
     - **Direct automated sending (single & bulk):** Sends individual personalized emails directly from `/admin` once an email provider key is configured, tracking sent count and delivery status per client.
     - Recipients who click the email button or envelope land directly on their **sealed 3D envelope** (`/to/<name>-<token>`) ready to tap the gold wax seal.
   - **Copy Link**, **Email**, **Open**, **Edit** (updates receiver info while keeping the original link active), or **Delete** any entry.

> **Local Storage Behavior:** When run locally with `npm run dev` without environment variables, the local engine runs with a built-in zero-config local store so every feature works immediately without credentials. Restarting the local server clears temporary local test data unless a PostgreSQL `DATABASE_URL` is configured.

---

## Key Features

- **Private Admin-Only Portal:** Visiting the root URL `/` requires Admin sign-in first (1-year remembered `HttpOnly` session cookie). Unauthenticated visitors cannot access `/admin`, create links, or view client data, and search-engine indexing is disabled globally (`robots.txt` + `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`).
- **3 Branded Envelope Themes:**
  - **Ann & Associates Co., Ltd.** — Terracotta (`coltd`)
  - **Ann & Associates Law Firm** — Leaf Green (`lawfirm`)
  - **Ann & Associates Academy** — Imperial Red (`academy`)
- **Two Recipient Modes:**
  - **Personalized (`បុគ្គល`):** Displays receiver name (Khmer/English), position/company, and optional gold guest portrait frame.
  - **General (`ទូទៅ • Everyone`):** Hides receiver name, position, and guest frame — displays only the New Year 2027 wish cleanly.
- **Clean Receiver Links (`/to/<name>-<token>`):** Recipients open their shared invitation directly with zero login required and all admin controls hidden.
- **Integrated Email Delivery (Manual + Automated):** Every recipient envelope can be previewed and sent via **Gmail / Outlook rich-HTML copy**, **`.eml` draft**, or **direct 1-click / bulk API sending** (Resend, Brevo, Postmark, SendGrid, Microsoft 365 Graph API, or Custom Webhook / Google Apps Script).

---

## Useful Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Starts the local engine on `http://localhost:3000` (no credentials needed) |
| `npm test` | Runs the automated test suite (validation, auth, CSV, email templates/providers, and routing checks) |
| `npm run dev:worker` | Optional: runs via Cloudflare Wrangler CLI |
| `npm run deploy` | Optional: deploys to Cloudflare Workers |

---

## Production Deployment (Vercel / Cloudflare)

For production persistence (Neon PostgreSQL) and a custom private admin password, configure these environment variables in your hosting dashboard (**Vercel → Project Settings → Environment Variables** or **Cloudflare Workers Secrets**):

- `DATABASE_URL` — Neon PostgreSQL pooled connection string (tables auto-initialize on first request; SQL reference in `db/schema.sql`)
- `ADMIN_PASSWORD` — Custom private password for the Admin Portal (overrides the default password)
- `ADMIN_SESSION_SECRET` — Long random string used to sign admin session cookies
- `IP_HASH_SALT` — Random string used for privacy-safe hashed IP rate limiting

### Optional: Direct Automated Email Sending

The **Copy for Gmail / Outlook** and **Download `.eml` Draft** buttons work immediately with zero configuration. To enable **Direct Send** and **Bulk Send Email** from `/admin`, configure `EMAIL_FROM` plus one provider in your hosting dashboard (see `.dev.vars.example` for all supported providers):

- `EMAIL_FROM` — Verified firm sender address (e.g. `greetings@ann-associates.com`)
- `EMAIL_FROM_NAME` — Optional sender display name (default: `Ann & Associates`)
- **Provider (pick one):**
  - `RESEND_API_KEY` *(Recommended — Resend)*
  - `BREVO_API_KEY` *(Brevo)*
  - `POSTMARK_SERVER_TOKEN` *(Postmark)*
  - `SENDGRID_API_KEY` *(SendGrid)*
  - `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`, `MS_GRAPH_SENDER_EMAIL` *(Microsoft 365)*
  - `EMAIL_WEBHOOK_URL` (+ optional `EMAIL_WEBHOOK_SECRET`) *(Google Workspace Apps Script / Make / n8n bridge)*
