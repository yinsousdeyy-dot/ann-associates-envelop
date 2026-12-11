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

Change the organization domain across every file in seconds (with 4 prepared recommended choices + custom domain support). Launchers for **Mac** and **Windows** are placed right at the top of the folder:

| Platform | Double-Click Launcher | Terminal / CLI Command | Live Verification |
| :--- | :--- | :--- | :--- |
| **Mac (macOS)** | [`SET_ORG_DOMAIN_MAC.command`](./SET_ORG_DOMAIN_MAC.command) | `bash scripts/configure_org_domain.sh` | `bash scripts/verify_live_domain.sh` |
| **Windows** | [`SET_ORG_DOMAIN_WINDOWS.bat`](./SET_ORG_DOMAIN_WINDOWS.bat) | `.\scripts\configure_org_domain.ps1` | `.\scripts\verify_live_domain.ps1` |
| **Python 3 (Any OS)** | — | `python3 scripts/configure_org_domain.py` | — |

One-line direct substitution examples:

```bash
# Mac / Linux (zero setup — uses built-in macOS bash)
bash scripts/configure_org_domain.sh --domain greetings.ann-associates.com
```

```powershell
# Windows PowerShell
.\scripts\configure_org_domain.ps1 -Domain greetings.ann-associates.com
```

---

## Folder Structure

```text
digital_envelope/
├── SET_ORG_DOMAIN_MAC.command       # Mac: double-click domain picker launcher
├── SET_ORG_DOMAIN_WINDOWS.bat       # Windows: double-click domain picker launcher
├── SUPERVISOR_HANDOVER_GUIDE.md     # Non-technical supervisor decision & rollout guide
├── README.md                        # Technical overview
├── org-domain.config.json           # Active org domain & prepared recommended choices
├── wrangler.jsonc                   # Cloudflare Workers config (serves ./public, workers_dev=false)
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
└── scripts/
    ├── configure_org_domain.sh      # Mac / Linux domain configurator (zero-setup built-in bash)
    ├── verify_live_domain.sh        # Mac / Linux live deployment verification (dig + curl)
    ├── configure_org_domain.ps1     # Windows PowerShell domain configurator
    ├── verify_live_domain.ps1       # Windows PowerShell live deployment verification
    └── configure_org_domain.py      # Cross-platform Python 3 fallback configurator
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
