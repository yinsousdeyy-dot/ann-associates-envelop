# Ann & Associates — New Year's Eve 2026 / Welcome 2027 Digital Envelope

A lightweight, static luxury **International New Year's Eve (31 December 2026 → 2027)** digital welcome envelope built with pure HTML, CSS, SVG, and HTML5 Canvas—ready for official organization domain deployment.

- **Active Organization URL:** `https://greetings.ann-associates.com/`
- **Supervisor Handover Guide:** [`SUPERVISOR_HANDOVER_GUIDE.md`](./SUPERVISOR_HANDOVER_GUIDE.md)
- **Auto-Generated DNS Sheet:** [`deploy/DNS_SETUP_SHEET.txt`](./deploy/DNS_SETUP_SHEET.txt)

---

## Branch & Domain Isolation

| Branch | Domain | Status |
| :--- | :--- | :--- |
| `main` | `https://ann-associates-envelop.yinsousdeyy.workers.dev/` | **Isolated developer preview** — left completely untouched |
| `org-domain-ready` | Official `*.ann-associates.com` subdomain (default: `greetings.ann-associates.com`) | **Organization handover & production package** |

---

## Quick Domain Substitution (For Supervisor / IT Admin)

Change the organization domain across every file in seconds (with 4 prepared recommended choices + custom domain support):

- **Windows (Double-Click):** Open [`SET_ORG_DOMAIN.bat`](./SET_ORG_DOMAIN.bat)
- **Windows PowerShell:**
  ```powershell
  .\scripts\configure_org_domain.ps1
  # Or one-line direct substitution:
  .\scripts\configure_org_domain.ps1 -Domain greetings.ann-associates.com
  ```
- **macOS / Linux / Python 3:**
  ```bash
  python scripts/configure_org_domain.py --domain greetings.ann-associates.com
  ```

After deploying **`public/`** to your organization's Cloudflare Pages, Cloudflare Workers, or web hosting, verify HTTPS, security headers, Open Graph preview tags, and private file isolation:

```powershell
.\scripts\verify_live_domain.ps1
```

---

## Folder Structure

```text
digital_envelope/
├── public/                          # ONLY deploy/upload this folder live
│   ├── index.html                   # Complete self-contained bilingual envelope app
│   ├── annlogo.png                  # Ann & Associates header emblem
│   ├── envelope-preview.jpg         # 1200x630 Open Graph luxury envelope preview
│   ├── _headers                     # Production security headers, HSTS, X-Robots-Tag & caching
│   └── robots.txt                   # Blocks search engines while allowing Telegram/FB/WhatsApp bots
├── deploy/
│   ├── DNS_SETUP_SHEET.txt          # Copy-paste DNS & deploy instructions (auto-updated)
│   ├── apache.htaccess              # Optional Apache / cPanel security & cache headers
│   └── nginx-snippet.conf           # Optional Nginx security & cache headers
├── scripts/
│   ├── configure_org_domain.ps1     # Windows PowerShell domain configurator
│   ├── configure_org_domain.py      # Cross-platform Python 3 domain configurator
│   └── verify_live_domain.ps1       # Post-deployment live verification check
├── SET_ORG_DOMAIN.bat               # Windows double-click domain picker launcher
├── org-domain.config.json           # Active org domain & prepared recommended choices
├── wrangler.jsonc                   # Cloudflare Workers config (serves ./public, workers_dev=false)
├── SUPERVISOR_HANDOVER_GUIDE.md     # Non-technical supervisor decision & rollout guide
└── README.md                        # Technical overview
```

---

## Features

- **Pure-CSS Woven Cotton Duck Canvas:** Multi-layered CSS basket-weave emerald cotton duck envelope with tailored gold saddle-stitching, curved Euro-flap geometry, silk inner liner, and hand-poured metallic gold wax seal.
- **Smooth 3D Reveal & Surprise Confetti:** Tapping the gold wax seal unfolds the flap in 3D, glides the ivory card upward, bursts gold-leaf petals on an HTML5 `<canvas>`, and opens a full-screen bilingual New Year 2027 greeting poster.
- **Bilingual Khmer & English Link Generator:** Senders open the bare firm URL to generate personalized links (`?km=...&en=...&from=...`, also compatible with `?to=` and `?name=`). Recipients opening a personalized link automatically have the creator button hidden.
- **Envelope Link Preview (`envelope-preview.jpg`):** Configured via Open Graph (`og:image`) so sharing the link on Telegram or Messenger previews the sealed luxury emerald-and-gold envelope.

## Example Personalized Link

```text
https://greetings.ann-associates.com/?km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates
```
