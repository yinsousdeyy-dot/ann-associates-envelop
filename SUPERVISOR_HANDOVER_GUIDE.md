# Supervisor Handover Guide — Organization Domain Deployment

**Project:** Ann & Associates — New Year's Eve 2026 / Welcome 2027 Digital Envelope  
**Organization Domain:** `ann-associates.com`  
**Release Branch:** `org-domain-ready` *(keeps the developer preview on `main` completely isolated)*

---

## Executive Summary

This handover package prepares the Ann & Associates digital greeting envelope for launch under an **official organization domain**. It is designed so a supervisor or IT administrator can:

1. **Pick from 4 pre-prepared domain recommendations** (or enter any custom firm domain/subpath).
2. **Substitute the domain across every file in one step** — no manual HTML editing required.
3. **Deploy safely in full isolation** without touching the firm's primary corporate website (`ann-associates.com`), corporate email DNS (`MX`, `SPF`, `DKIM`, `DMARC`), or the developer's personal preview branch (`main`).

> **Privacy & Security Built In:**
> - Only the 5 files inside `public/` are published to the internet. Internal scripts, DNS guides, and handover docs stay strictly outside `public/`.
> - Search engines (Google/Bing) are blocked from indexing client links (`noindex, nofollow` + `robots.txt`), while **Telegram, Messenger, WhatsApp, and LinkedIn** remain explicitly allowed to display the luxury emerald-and-gold envelope preview image.
> - Recipients opening a personalized link (`?km=...&en=...`) automatically have the **"Create Personal Link"** button hidden, keeping the client view clean and official.

---

## Step 1 — Choose Your Organization Domain (Prepared Choices)

We strongly recommend hosting the digital envelope on a **dedicated isolated subdomain** of `ann-associates.com` rather than modifying the main corporate website (`ann-associates.com` / `www.ann-associates.com`).

| Choice | Domain | Recommendation | Why Choose This |
| :---: | :--- | :--- | :--- |
| **1** | **`greetings.ann-associates.com`** | **(Recommended)** | **Reusable all year** — works for International New Year, Khmer New Year, Pchum Ben, and future VIP invitations with zero future DNS changes. |
| **2** | `newyear.ann-associates.com` | Seasonal | Clear New Year branding for 2026–2027 holiday outreach. |
| **3** | `2027.ann-associates.com` | Campaign-specific | Short, memorable link specifically for the 2027 campaign. |
| **4** | `card.ann-associates.com` | Ultra-compact | Shortest clean link format for Telegram, WhatsApp, and SMS. |
| **5** | *Custom* (e.g., `wish.ann-associates.com` or `ann-associates.com/newyear2027`) | Flexible | Supported automatically by the configurator script. |

### Why Subdomain Isolation Matters
- **Zero risk to corporate website:** `https://ann-associates.com` and `https://www.ann-associates.com` remain 100% untouched.
- **Zero risk to firm email:** Your Microsoft 365 `MX`, `SPF`, `DKIM`, and `DMARC` records on `ann-associates.com` are untouched.
- **Instant clean rollback:** To pause or retire a seasonal campaign at any time, remove one single `CNAME` record.

---

## Step 2 — Apply the Chosen Domain (10 Seconds)

You can switch the domain **at any time** (and re-run as often as needed if leadership changes the preferred subdomain). Both **Mac** and **Windows** launchers sit directly in the top folder so they are easy to find:

### On Mac (macOS — Zero Setup Required)
- **Double-click** **`SET_ORG_DOMAIN_MAC.command`** in Finder, then enter **`1`**, **`2`**, **`3`**, **`4`**, or **`5`** and press **Return**.
  - *First-time macOS security tip:* If macOS says "unidentified developer", **Control-click (Right-click)** `SET_ORG_DOMAIN_MAC.command` → **Open**, **OR** open Terminal inside `digital_envelope/` and run:
    ```bash
    bash scripts/configure_org_domain.sh
    # Or one-line direct substitution:
    bash scripts/configure_org_domain.sh --domain greetings.ann-associates.com
    ```
  *(Uses built-in macOS `bash` — no Python, Homebrew, or Xcode Tools required.)*

### On Windows (Zero Setup Required)
- **Double-click** **`SET_ORG_DOMAIN_WINDOWS.bat`** in File Explorer, then enter **`1`–`5`** and press **Enter**.
- Or run in PowerShell:
  ```powershell
  .\scripts\configure_org_domain.ps1 -Domain greetings.ann-associates.com

  # Preview changes without modifying files
  .\scripts\configure_org_domain.ps1 -Domain newyear.ann-associates.com -DryRun
  ```

### Cross-Platform Python Fallback
```bash
python3 scripts/configure_org_domain.py --domain greetings.ann-associates.com
```

### What Gets Updated Automatically
Every run cleanly updates all 5 targets in sync:
- `public/index.html` — `canonical`, `og:url`, `og:image`, and `twitter:image`
- `wrangler.jsonc` — Cloudflare Workers Custom Domain route (with `workers_dev: false`)
- `deploy/DNS_SETUP_SHEET.txt` — Exact copy-paste DNS record sheet tailored to your chosen domain
- `org-domain.config.json` — Active domain state and timestamp
- `README.md` — Live URL and sample personalized link

*(Note: The interactive personalized link generator inside `public/index.html` automatically reads `window.location.href`, so links created by staff always use whichever live organization domain is open.)*

---

## Step 3 — Choose Your Hosting Method (Prepared Options)

Hand **`deploy/DNS_SETUP_SHEET.txt`** (auto-generated in Step 2) and the **`public/`** folder to IT / your domain administrator.

| Option | Platform | Cost | Works if DNS is on GoDaddy / Registrar? | Effort |
| :---: | :--- | :---: | :---: | :--- |
| **A** | **Cloudflare Pages + Custom Subdomain** *(Recommended)* | Free ($0) | **Yes** (1 `CNAME` record) | 5 mins |
| **B** | **Cloudflare Workers Custom Domain** (`wrangler.jsonc`) | Free ($0) | Only if `ann-associates.com` DNS is on Cloudflare | 3 mins |
| **C** | **Existing Web Hosting / cPanel / Apache / Nginx** | Existing | **Yes** | 5–10 mins |

### Option A Summary (Recommended for Most Organizations)
1. Sign in to the **official Ann & Associates Cloudflare account** *(do not use a personal staff account)*.
2. Go to **Workers & Pages → Create → Pages** and either:
   - Connect the firm's Git repository (`org-domain-ready` branch) with **Build output directory** set to **`public`**, **OR**
   - Use **Direct Upload** and drag-and-drop **ONLY the `public/` folder**.
3. Under the Pages project → **Custom domains** → add your chosen subdomain (e.g., `greetings.ann-associates.com`).
4. In `ann-associates.com`'s DNS manager (GoDaddy / registrar / Cloudflare), add the single `CNAME` record printed in `deploy/DNS_SETUP_SHEET.txt`:
   - **Type:** `CNAME`
   - **Name / Host:** `greetings` *(or your chosen subdomain label)*
   - **Target:** `ann-associates-greetings.pages.dev` *(exact project hostname shown in Cloudflare)*
5. Wait 5–15 minutes for DNS + automatic HTTPS SSL provisioning.

### Option B Summary (If `ann-associates.com` DNS Is Already on Cloudflare)
Run `npx wrangler deploy` from inside `digital_envelope/` while authenticated to the **organization's Cloudflare account**. `wrangler.jsonc` automatically serves `./public`, attaches your chosen custom domain, and disables `*.workers.dev`.

### Option C Summary (Existing cPanel / Apache / Nginx Web Host)
1. Create the subdomain (or subpath) on your web host with HTTPS/SSL enabled.
2. Upload **ONLY the contents of `public/`** (`index.html`, `annlogo.png`, `envelope-preview.jpg`, `robots.txt`).
3. Copy `deploy/apache.htaccess` into that folder and rename it to `.htaccess` (or apply `deploy/nginx-snippet.conf` for Nginx).

---

## Step 4 — Environment & Branch Isolation Policy

To prevent any mix-up between developer testing and official client communications:

| Environment | Git Branch | Domain | Purpose & Owner |
| :--- | :--- | :--- | :--- |
| **Developer Preview (Isolated)** | `main` | `https://ann-associates-envelop.yinsousdeyy.workers.dev/` | Private developer test link — **kept untouched and isolated**. Never send to clients. |
| **Organization Production** | `org-domain-ready` | Chosen `*.ann-associates.com` subdomain | Official firm deployment under the **organization's own hosting & Git account**. |

**Built-in Safeguards:**
- Both domain configurator scripts **refuse to run on `main`** by default so the preview deployment cannot be overwritten accidentally.
- Both scripts **warn and block** if someone accidentally enters the bare apex domain (`ann-associates.com`) or `www.ann-associates.com` without a subpath.

---

## Step 5 — Pre-Launch Verification & Client Sharing Checklist

Once DNS is live, complete these 5 quick checks before sending to VIP clients:

1. **Automated Technical Audit:** Run from inside `digital_envelope/`:
   ```bash
   # Mac / Linux (built-in bash + curl + dig)
   bash scripts/verify_live_domain.sh
   ```
   ```powershell
   # Windows PowerShell
   .\scripts\verify_live_domain.ps1
   ```
   Confirm **ALL CHECKS PASSED** (HTTPS 200, security headers, `og:image`, `robots.txt`, and private docs blocked).
2. **Refresh Telegram Link Preview:**
   - Open Telegram → message **`@WebpageBot`** → send your new live URL (e.g., `https://greetings.ann-associates.com/`).
   - Confirm the preview card shows the **luxury emerald & gold sealed envelope** (`envelope-preview.jpg`), not a broken image or old domain.
3. **Refresh Facebook / Messenger Link Preview:**
   - Visit `https://developers.facebook.com/tools/debug/`, paste the live URL, click **Debug** → **Scrape Again**.
4. **Test Creating a Personalized Client Link:**
   - Open the bare firm URL (e.g., `https://greetings.ann-associates.com/`).
   - Tap **"បង្កើតលីងជូនពរ • Create Personal Link"**, enter a test Khmer name, English name, and optional sender (`Ann & Associates`), then click **Copy Link**.
5. **Test as a Client (Mobile Telegram & Safari/Chrome):**
   - Open the copied personalized link on a phone.
   - Verify the recipient's name displays cleanly, tapping the gold wax seal plays the 3D opening animation + confetti, and the **"Create Personal Link" / "Send a Link"** button is **hidden** for the recipient.
