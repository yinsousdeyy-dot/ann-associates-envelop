# Delivery & Organization Domain Setup Guide

**Project:** Ann & Associates — New Year 2027 Digital Greeting Envelope  
**Repository Branch:** `main`  
**Stack:** Cloudflare Workers (Static Assets + API) + Neon PostgreSQL (URL Shortener)  
**Target Organization Domain:** `ann-associates.com` *(recommended subdomain: `greetings.ann-associates.com` or `card.ann-associates.com`)*

---

## 1. What Is Delivered

| Feature | Details |
| :--- | :--- |
| **Founder Personal Envelope** (`/firmfounder/`) | Personal greeting from **លោក អាន សុវឌ្ឍនា (Ann Sovathana)** with editable sender option, optional **Guest Gold Photo Frame**, bilingual receiver names, personal note, and 2 tone presets (**ដៃគូសហការ • Collaborator** and **មនុស្សជាទីស្រឡាញ់ • Beloved**) with official 2027 Khmer & English blessings. |
| **Corporate Firm Envelope** (`/`) | Official greeting envelopes for all 3 entities with matching woven-cotton 3D envelopes, silk liners, and wordmarks: **Co., Ltd.** (`#E2725B` Carrot Terracotta), **Law Firm** (`#3CC60E` Leaf Green), and **Academy** (`#FC1E26` Imperial Red). |
| **Clean Receiver-Named URL Shortener** | Saves all recipient details, guest photos, and custom sender info in Neon PostgreSQL and generates clean, tamper-proof links:<br>`https://greetings.ann-associates.com/to/mr-sok-chantrea-a7Kx9mQ2vR4n` |
| **Clean Telegram / Messenger Preview** | Automatically injects `<meta property="og:site_name" content="<Receiver Name>">` so Telegram displays the **receiver's name** in the link preview header instead of a raw worker domain, paired with the luxury envelope thumbnail (`envelope-preview.jpg`). |
| **Privacy & Security Built In** | Guest links (`/to/*`) send `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer`, hide all creator controls from recipients, ignore URL tampering, and track real opens only when the guest taps the gold wax seal (bot-safe). |

---

## 2. Quick Setup Overview (Under 10 Minutes)

You only need **3 free accounts/items** to go live on your real organization domain:
1. **Organization Domain DNS** (`ann-associates.com`)
2. **Neon PostgreSQL** (Free tier — stores short links & photos)
3. **Cloudflare Account** (Organization's Cloudflare Workers Free tier — hosts site + shortener API + free SSL)

```text
[Step 1] Choose Subdomain  ──▶  [Step 2] Create Neon DB  ──▶  [Step 3] Deploy Worker & Secrets  ──▶  [Step 4] Attach Org Domain  ──▶  [Step 5] Test & Go Live
```

---

## Step 1 — Choose Your Official Subdomain

We strongly recommend using a **dedicated subdomain** so your main corporate website (`ann-associates.com` / `www.ann-associates.com`) and corporate email (`MX`, `SPF`, `DKIM`, `DMARC`) are **100% untouched**.

| Option | Subdomain | Best For | Example Guest Link |
| :---: | :--- | :--- | :--- |
| **1** | **`greetings.ann-associates.com`** *(Recommended)* | Reusable year-round (International New Year, Khmer New Year, Pchum Ben, VIP events) | `https://greetings.ann-associates.com/to/sok-chantrea-a7Kx9mQ2vR4n` |
| **2** | **`card.ann-associates.com`** | Shortest, cleanest URLs in Telegram, WhatsApp, and SMS | `https://card.ann-associates.com/to/sok-chantrea-a7Kx9mQ2vR4n` |
| **3** | `newyear.ann-associates.com` | Seasonal New Year branding | `https://newyear.ann-associates.com/to/sok-chantrea-a7Kx9mQ2vR4n` |
| **4** | `2027.ann-associates.com` | Dedicated 2027 campaign | `https://2027.ann-associates.com/to/sok-chantrea-a7Kx9mQ2vR4n` |

> **Zero Risk Guarantee:** Using a subdomain never modifies your main website or firm email records, and you can pause or retire a seasonal subdomain anytime by removing a single domain route.

---

## Step 2 — Create Neon PostgreSQL Database (2 Minutes)

1. Go to [https://neon.tech](https://neon.tech) and sign in with the organization account.
2. Click **New Project**:
   - **Project name:** `ann-associates-envelope`
   - **Region:** Singapore (`aws-ap-southeast-1`) — closest to Cambodia for fast loading.
3. Click **Connect** → switch **Pooled connection** to **ON** → copy the connection string:
   ```text
   postgresql://neondb_owner:PASSWORD@ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. **Database Tables:** **No manual SQL step is required!** The Worker automatically creates and migrates all tables (`envelopes` and `rate_limits`) on the first request.  
   *(If your DBA prefers applying SQL manually, run [`db/schema.sql`](db/schema.sql) in the Neon SQL Editor.)*

---

## Step 3 — Deploy to Organization Cloudflare Workers (3 Minutes)

### Option A — Deploy Directly from GitHub (Easiest, Auto-Updates on Push)
1. Log into the **organization's Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Workers** → **Import a repository**.
2. Select this GitHub repository (`ann-associates-envelop`), branch **`main`**.
3. Cloudflare reads [`wrangler.jsonc`](wrangler.jsonc) automatically:
   - **Worker name:** `ann-associates-envelop` *(or rename in `wrangler.jsonc` if desired)*
   - **Deploy command:** `npx wrangler deploy`
   - **Assets directory:** `./public` *(automatically keeps `src/`, `db/`, and docs private)*
4. Click **Save and Deploy**.

### Option B — Deploy via Command Line (Wrangler CLI)
```bash
npm install
npx wrangler login
npx wrangler deploy
```

### Add Required Secrets in Cloudflare Dashboard
Open **Workers & Pages → `ann-associates-envelop` → Settings → Variables and Secrets → Add**:

| Variable Name | Type | Required? | Value |
| :--- | :---: | :---: | :--- |
| `DATABASE_URL` | **Secret** | **Required** | Paste your Neon **Pooled** connection string from Step 2 |
| `IP_HASH_SALT` | **Secret** | Recommended | Any long random string (e.g., `a9f4c2...` 64 hex chars) for privacy-safe rate limiting |
| `CREATOR_PASSCODE` | **Secret** | Optional | Set a shared team password if you want a passcode prompt before creating links. **Leave unset** to allow direct link creation without a passcode. |

*(Or via CLI: `npx wrangler secret put DATABASE_URL`, `npx wrangler secret put IP_HASH_SALT`, `npx wrangler secret put CREATOR_PASSCODE`.)*

---

## Step 4 — Attach Your Real Organization Domain (2 Minutes)

> **Good news:** All generated short links (`/to/<receiver-name>-<token>`) and their Telegram OG previews automatically use whatever real domain the Worker is accessed from—no backend code edits needed!

### Case A — `ann-associates.com` DNS Is Already on Cloudflare *(Fastest — 3 Clicks)*
1. In Cloudflare Dashboard, open **Workers & Pages → `ann-associates-envelop` → Settings → Domains & Routes**.
2. Click **+ Add** → select **Custom domain**.
3. Enter your chosen subdomain (e.g., `greetings.ann-associates.com`) and click **Add domain**.
4. Wait ~30–60 seconds: Cloudflare automatically creates the DNS record and activates free HTTPS/SSL.

*(Optional: you can also declare it in [`wrangler.jsonc`](wrangler.jsonc) so CLI deploys preserve the route:)*
```jsonc
"workers_dev": false,
"routes": [
  { "pattern": "greetings.ann-associates.com", "custom_domain": true }
]
```

### Case B — `ann-associates.com` DNS Is at Another Registrar (GoDaddy, Namecheap, Route 53, etc.)
Cloudflare Workers Custom Domains require the domain (or subdomain) to have an active Cloudflare zone:
- **Recommended (Free & Zero Downtime):**
  1. In the organization's Cloudflare Dashboard, click **Add a site** → enter `ann-associates.com` → choose the **Free** plan.
  2. Cloudflare scans and copies all your existing DNS records (`@`, `www`, `MX`, `SPF`, `DKIM`, `DMARC`) automatically. **Verify every email (`MX`/`TXT`) and website (`A`/`CNAME`) record matches 1-to-1.**
  3. Update the two nameservers at your registrar to the Cloudflare nameservers shown.
  4. Once Cloudflare shows **Active**, follow **Case A** above to attach `greetings.ann-associates.com` in 3 clicks.
- **Alternative (Enterprise/DNS-only Subdomain Delegation):**
  - If corporate policy forbids moving the apex zone `ann-associates.com`, delegate just `greetings.ann-associates.com` via `NS` records (available on Cloudflare Enterprise Subdomain Setup) and attach the Custom Domain there.

### Disable the Developer Preview URL (`*.workers.dev`)
Once your real domain works:
1. Go to **Workers & Pages → `ann-associates-envelop` → Settings → Domains & Routes**.
2. Toggle **`workers.dev`** to **Disabled** (or set `"workers_dev": false` in `wrangler.jsonc`).  
   Now the envelope is reachable **only** on your official organization domain.

### Update Static Fallback OG Tags (Optional Polish)
While `/to/<receiver-name>-<token>` links already inject your real org domain dynamically, replace `ann-associates-envelop.yinsousdeyy.workers.dev` with `greetings.ann-associates.com` in these two files so sharing the bare homepage `/` or `/firmfounder/` also points to your org domain:
- [`public/index.html`](public/index.html) (lines 12–25)
- [`public/firmfounder/index.html`](public/firmfounder/index.html) (lines 12–25)

---

## Step 5 — Optional Team Protection (Keep Creator Studio Private)

Anyone with a `/to/<receiver-name>-<token>` link only sees the guest envelope (creator buttons are automatically hidden). If you also want to restrict who can **generate** new links on `/` and `/firmfounder/`:

- **Easy Option (Shared Passcode):** Set the `CREATOR_PASSCODE` secret in Cloudflare (Step 3). The modal automatically reveals a passcode field (remembered for the browser session), and invalid attempts are brute-force rate limited.
- **Enterprise Option (Zero Password — Cloudflare Access):**
  1. Open **Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted**.
  2. Protect `greetings.ann-associates.com/` and `greetings.ann-associates.com/firmfounder/` with One-Time PIN login restricted to emails ending in `@ann-associates.com`.
  3. Leave `/to/*`, `/e/*`, and `/api/envelopes/*` **bypassed/public** so guests open envelopes with zero login screen.
  4. The Worker automatically detects Cloudflare Access headers (`ALLOW_CF_ACCESS = "true"`).

---

## Step 6 — 60-Second Go-Live Verification Checklist

Replace `greetings.ann-associates.com` below with your chosen subdomain:

- [ ] **1. Health Check:** Open `https://greetings.ann-associates.com/api/health`  
  Expected response: `{"ok": true, "database": "neon-postgresql", ...}`
- [ ] **2. Config Check:** Open `https://greetings.ann-associates.com/api/config`  
  Expected response: `{"ok": true, "databaseConfigured": true, ...}`
- [ ] **3. Founder Studio:** Open `https://greetings.ann-associates.com/firmfounder/`  
  Verify the `#E2725B` Co., Ltd. envelope, Law Firm green, and Academy red swatches switch smoothly.
- [ ] **4. Create & Copy a Short Link:**
  1. Click **សរសេរឈ្មោះអ្នកទទួល • Write Receiver Name & Send**.
  2. Enter a test Khmer & English name (e.g., `លោក សុខ ចន្ទ្រា` / `Mr. Sok Chantrea`), optionally upload a guest photo, choose **ដៃគូសហការ** or **មនុស្សជាទីស្រឡាញ់**, and click **បង្កើត & ចម្លងលីង / Create & Copy Link**.
  3. Confirm the copied URL looks clean:  
     `https://greetings.ann-associates.com/to/mr-sok-chantrea-xxxxxxxxxxxx`
- [ ] **5. Telegram Preview Check:**
  - Send the copied link in a test Telegram chat (or to `@WebpageBot` to refresh cache).
  - Verify:
    - The URL is clean and shows the receiver's name.
    - The top colored preview header shows the **receiver's name** (from `og:site_name`).
    - The luxury sealed envelope image appears cleanly.
- [ ] **6. Guest Mobile Experience Check:**
  - Open the short link on a phone.
  - Confirm creator buttons are hidden, the envelope opens smoothly when tapping the gold wax seal, and the exact 2027 Khmer & English blessing displays cleanly.

---

## Daily Staff Usage Guide (3 Simple Steps)

1. Open **`https://greetings.ann-associates.com/firmfounder/`** (personal founder greeting) or **`https://greetings.ann-associates.com/`** (company greeting).
2. Click **សរសេរឈ្មោះអ្នកទទួល • Write Receiver Name & Send**, fill in:
   - Receiver's **Khmer name** and **English name** *(adding English produces the cleanest ASCII sub-URL)*
   - Optional **Guest Photo Frame** (upload portrait — automatically compressed & stored in Neon, never bloats the URL)
   - Greeting style (**ដៃគូសហការ • Collaborator** or **មនុស្សជាទីស្រឡាញ់ • Beloved**) & Envelope color (**Co., Ltd. `#E2725B`**, **Law Firm**, or **Academy**)
   - Optional custom sender & personal note
3. Click **បង្កើត & ចម្លងលីង / Create & Copy Link** and paste directly into Telegram, WhatsApp, Messenger, or Email.

---

## Troubleshooting Quick Reference

| Issue | Cause | Quick Fix |
| :--- | :--- | :--- |
| `/api/health` returns `503` (`Missing DATABASE_URL`) | Neon connection string not added in Cloudflare | Add `DATABASE_URL` secret in **Workers & Pages → Settings → Variables and Secrets** and re-check `/api/health`. |
| Link creation shows `401 Creator passcode is required` | `CREATOR_PASSCODE` secret is configured | Enter the team passcode in the modal (auto-saved for the session), or remove `CREATOR_PASSCODE` in Cloudflare to allow open creation. |
| Telegram still shows an old preview image/title | Telegram caches link previews aggressively | Message **`@WebpageBot`** on Telegram with the link to force an immediate re-scrape, or mint a fresh short link. |
| Facebook/Messenger shows an old preview | Meta crawler cache | Paste the link into [Meta Sharing Debugger](https://developers.facebook.com/tools/debug/) and click **Scrape Again**. |
| Link returns `410 Invitation Expired` | Link passed its expiry window (default 90 days) | Adjust `DEFAULT_EXPIRY_DAYS` in `wrangler.jsonc` (up to `365`) and mint a new link. |
