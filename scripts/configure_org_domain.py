#!/usr/bin/env python3
"""Quick organization domain configurator for the Ann & Associates Digital Envelope.

Cross-platform Python 3 twin of scripts/configure_org_domain.ps1 (zero third-party deps).
- Offers 4 prepared recommended isolated subdomains + custom domain/subpath input.
- Enforces Git 'main' branch isolation so the personal workers.dev preview stays untouched.
- Warns if an apex or www main corporate domain is entered without a subpath.
- Idempotently updates public/index.html, wrangler.jsonc, deploy/DNS_SETUP_SHEET.txt,
  org-domain.config.json, and README.md using lossless UTF-8.
"""

from __future__ import annotations

import argparse
import datetime
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = PROJECT_ROOT / "org-domain.config.json"
INDEX_PATH = PROJECT_ROOT / "public" / "index.html"
WRANGLER_PATH = PROJECT_ROOT / "wrangler.jsonc"
DNS_SHEET_PATH = PROJECT_ROOT / "deploy" / "DNS_SETUP_SHEET.txt"
README_PATH = PROJECT_ROOT / "README.md"

HOSTNAME_RE = re.compile(
    r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$"
)


def assert_branch_isolation(
    isolated_branch: str, isolated_url: str, allow_main: bool
) -> None:
    if not (PROJECT_ROOT / ".git").exists():
        return
    try:
        res = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return
    branch = res.stdout.strip()
    if branch == isolated_branch and not allow_main:
        print(
            f"\n[BLOCKED] Git branch '{isolated_branch}' is isolated for the personal preview domain:\n"
            f"          {isolated_url}\n\n"
            "Switch to branch 'org-domain-ready' first:\n"
            "    git checkout org-domain-ready\n\n"
            "Only pass --allow-main AFTER importing this project into the organization's own repository.",
            file=sys.stderr,
        )
        sys.exit(1)


def parse_target_domain(raw_input: str, org_root: str) -> dict[str, Any]:
    cleaned = raw_input.strip()
    if not cleaned:
        raise ValueError("Domain input cannot be empty.")
    if re.search(r"\s", cleaned):
        raise ValueError(f"Domain input cannot contain spaces: {cleaned!r}")

    normalized = re.sub(r"^https?://", "", cleaned, flags=re.IGNORECASE).rstrip("/")
    if "?" in normalized or "#" in normalized:
        raise ValueError(
            f"Provide only the domain (and optional subpath), without query or #hash: {cleaned!r}"
        )

    if "/" in normalized:
        host_part, rest = normalized.split("/", 1)
        host_part = host_part.lower()
        base_path = "/" + re.sub(r"/{2,}", "/", rest).strip("/") + "/"
    else:
        host_part = normalized.lower()
        base_path = "/"

    if not HOSTNAME_RE.match(host_part):
        raise ValueError(
            f"Invalid domain hostname: {host_part!r}. Example: greetings.{org_root}"
        )
    if host_part.endswith(".workers.dev") or host_part.endswith(".pages.dev"):
        raise ValueError(
            f"Enter the real organization domain (e.g., greetings.{org_root}), "
            "not a temporary workers.dev/pages.dev preview host."
        )

    canonical_url = f"https://{host_part}{base_path}"
    og_image_url = f"{canonical_url}envelope-preview.jpg"
    labels = host_part.split(".")
    is_apex_or_www = (
        host_part == org_root
        or host_part == f"www.{org_root}"
        or len(labels) <= 2
    )

    dns_zone = org_root
    if host_part == org_root:
        dns_host_label = "@"
    elif host_part.endswith(f".{org_root}"):
        dns_host_label = host_part[: -(len(org_root) + 1)]
    elif len(labels) >= 3:
        dns_host_label = ".".join(labels[:-2])
        dns_zone = ".".join(labels[-2:])
    else:
        dns_zone = host_part
        dns_host_label = "@"

    return {
        "host_name": host_part,
        "base_path": base_path,
        "canonical_url": canonical_url,
        "og_image_url": og_image_url,
        "is_subpath": base_path != "/",
        "is_apex_or_www": is_apex_or_www,
        "dns_host_label": dns_host_label,
        "dns_zone": dns_zone,
    }


def build_wrangler_jsonc(target: dict[str, Any], worker_name: str) -> str:
    if not target["is_subpath"]:
        return (
            "{\n"
            "  // Cloudflare Workers Static Assets configuration for Ann & Associates\n"
            "  // Deploys ONLY ./public so handover docs and scripts are never served publicly.\n"
            f'  "name": "{worker_name}",\n'
            '  "compatibility_date": "2026-01-01",\n'
            '  "workers_dev": false,\n'
            '  "preview_urls": false,\n'
            '  "assets": {\n'
            '    "directory": "./public"\n'
            "  },\n"
            '  "routes": [\n'
            "    {\n"
            f'      "pattern": "{target["host_name"]}",\n'
            '      "custom_domain": true\n'
            "    }\n"
            "  ]\n"
            "}\n"
        )
    route_pattern = f'{target["host_name"]}{target["base_path"]}*'
    return (
        "{\n"
        "  // Cloudflare Workers Static Assets configuration for Ann & Associates\n"
        f'  // NOTE: Subpath deployments ({target["base_path"]}) are usually uploaded to your\n'
        "  // existing web server under that folder. If routing via Cloudflare Workers instead,\n"
        f'  // ensure {target["host_name"]} is active on Cloudflare DNS.\n'
        f'  "name": "{worker_name}",\n'
        '  "compatibility_date": "2026-01-01",\n'
        '  "workers_dev": false,\n'
        '  "preview_urls": false,\n'
        '  "assets": {\n'
        '    "directory": "./public"\n'
        "  },\n"
        '  "routes": [\n'
        "    {\n"
        f'      "pattern": "{route_pattern}",\n'
        f'      "zone_name": "{target["dns_zone"]}"\n'
        "    }\n"
        "  ]\n"
        "}\n"
    )


def build_dns_setup_sheet(
    target: dict[str, Any], org_name: str, pages_proj: str, updated_utc: str
) -> str:
    sample_encoded = (
        f'{target["canonical_url"]}?km=%E1%9E%9B%E1%9F%84%E1%9E%80%20'
        "%E1%9E%9F%E1%9E%BB%E1%9E%81%20%E1%9E%85%E1%9E%93%E1%9F%92%E1%9E%91%E1%9F%92%E1%9E%9A%E1%9E%B6"
        "&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates"
    )
    pages_target = f"{pages_proj}.pages.dev"

    if not target["is_subpath"]:
        dns_block = f"""================================================================================
OPTION A (RECOMMENDED): CLOUDFLARE PAGES + EXTERNAL OR CLOUDFLARE DNS
================================================================================
Works even when {target["dns_zone"]} DNS stays on GoDaddy, Namecheap, or another
registrar. Zero impact on main website ({target["dns_zone"]}) or email (MX/SPF/DKIM/DMARC).

1. In the organization's Cloudflare account -> Workers & Pages -> Create -> Pages:
   - Connect the organization's Git repository (branch: org-domain-ready)
     OR drag-and-drop ONLY the 'public/' folder using Direct Upload.
   - Project name           : {pages_proj}
   - Framework preset       : None
   - Build command          : (leave empty)
   - Build output directory : public
2. Open the Pages project -> Custom domains -> Set up a custom domain:
   - Enter                  : {target["host_name"]}
3. Add this SINGLE DNS record in {target["dns_zone"]}'s DNS manager:

   Type   : CNAME
   Name   : {target["dns_host_label"]}
   Target : {pages_target}
   TTL    : Auto (or 3600)

   * Do NOT touch existing @, www, MX, TXT (SPF/DMARC), or _domainkey records.
   * Cloudflare automatically provisions a free HTTPS certificate once CNAME resolves.

================================================================================
OPTION B: CLOUDFLARE WORKERS CUSTOM DOMAIN (IF DNS IS ALREADY ON CLOUDFLARE)
================================================================================
If {target["dns_zone"]} nameservers are already managed inside the organization's
Cloudflare account, wrangler.jsonc is pre-configured for:
   - Custom Domain : {target["host_name"]}
   - Public Folder : ./public (internal docs/scripts are excluded)
   - workers.dev   : disabled (isolated strictly to the org domain)

Deploy command (from inside digital_envelope/):
   npx wrangler deploy

================================================================================
OPTION C: EXISTING WEB HOSTING / CPANEL / APACHE / NGINX
================================================================================
1. Create subdomain '{target["host_name"]}' in cPanel/hosting panel with HTTPS (SSL).
2. Upload ONLY the files inside 'public/' to that subdomain's document root:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Copy 'deploy/apache.htaccess' into the subdomain root and rename it to '.htaccess'
   (or apply 'deploy/nginx-snippet.conf' if using Nginx)."""
    else:
        dns_block = f"""================================================================================
SUBPATH DEPLOYMENT ON EXISTING WEB SERVER ({target["canonical_url"]})
================================================================================
No new DNS records are required because this uses existing host '{target["host_name"]}'.

1. On the existing web server for {target["host_name"]}, create folder:
   {target["base_path"]}
2. Upload ONLY the files inside 'public/' into that folder:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Optional Apache security headers:
   Copy 'deploy/apache.htaccess' into that folder and rename it to '.htaccess'.
   (Or include 'deploy/nginx-snippet.conf' for Nginx.)"""

    return f"""================================================================================
  {org_name} - DIGITAL ENVELOPE DNS & DEPLOYMENT SHEET
================================================================================
  Generated (UTC)  : {updated_utc}
  Production URL   : {target["canonical_url"]}
  OG Preview Image : {target["og_image_url"]}
  Isolated Scope   : Subdomain/Path only (Main corporate site & email DNS untouched)
  Public Web Root  : ./public/  (Upload/Publish ONLY this folder)

{dns_block}

================================================================================
POST-DEPLOY VERIFICATION & LINK PREVIEW CACHE REFRESH
================================================================================
1. Run automated live check:
   - Mac / Linux : bash scripts/verify_live_domain.sh
   - Windows     : .\\scripts\\verify_live_domain.ps1

2. Refresh Telegram link preview cache (shows luxury emerald & gold envelope):
   - Open Telegram -> chat with @WebpageBot
   - Send: {target["canonical_url"]}

3. Refresh Facebook / Messenger link preview cache:
   - Open https://developers.facebook.com/tools/debug/
   - Paste {target["canonical_url"]} -> Click "Debug" -> "Scrape Again"

4. Sample personalized client link (copy to test on mobile):
   {sample_encoded}
"""


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Configure the real organization domain for the Ann & Associates Digital Envelope."
    )
    parser.add_argument(
        "--domain",
        default="",
        help="Target domain or subpath (e.g., greetings.ann-associates.com). Omit for interactive menu.",
    )
    parser.add_argument(
        "--pages-project",
        default="",
        help="Optional Cloudflare Pages project slug override.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview planned changes without writing any files.",
    )
    parser.add_argument(
        "--allow-main",
        action="store_true",
        help="Allow running on git branch 'main' (only after moving repo to org GitHub).",
    )
    parser.add_argument(
        "--force-main-domain",
        action="store_true",
        help="Allow apex/www domain without a subpath (not recommended).",
    )
    args = parser.parse_args()

    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    assert_branch_isolation(
        config["isolatedPreviewBranch"],
        config["isolatedPreviewUrl"],
        args.allow_main,
    )

    org_root = config["rootDomain"]
    pages_project = (args.pages_project or config["cloudflarePagesProject"]).strip()
    worker_name = config["cloudflareWorkerName"]
    raw_domain = args.domain.strip()
    interactive = not raw_domain

    if interactive:
        print(f"\nCurrent configured URL : {config['activeUrl']}")
        print(
            f"Isolated preview (main): {config['isolatedPreviewUrl']}  [UNTOUCHED]\n"
        )
        print("Choose the organization domain to apply (prepared recommendations):\n")
        for choice in config["recommendedChoices"]:
            print(f"  [{choice['id']}] {choice['domain']:<32} [{choice['badge']}]")
            print(f"      {choice['summary']}")
        print("  [5] Custom domain or subpath         [Custom]")
        print(f"      e.g. wish.{org_root}  OR  {org_root}/newyear2027\n")

        choices_by_id = {str(c["id"]): c["domain"] for c in config["recommendedChoices"]}
        while not raw_domain:
            sel = input("Enter choice (1-5) [default: 1]: ").strip() or "1"
            if sel in choices_by_id:
                raw_domain = choices_by_id[sel]
            elif sel == "5":
                raw_domain = input(
                    f"Enter organization domain or subpath (e.g. greetings.{org_root}): "
                ).strip()
            else:
                print("Please enter 1, 2, 3, 4, or 5.")

    target = parse_target_domain(raw_domain, org_root)

    if (
        target["is_apex_or_www"]
        and not target["is_subpath"]
        and not args.force_main_domain
    ):
        print(
            f"\n[WARNING] MAIN DOMAIN ISOLATION CHECK\n"
            f"You entered '{target['host_name']}' without a subpath.\n"
            "Pointing the main corporate domain directly to the digital envelope can disrupt\n"
            "the firm's main website or email DNS records (MX/SPF/DKIM/DMARC).\n"
            f"Recommended isolated alternative: greetings.{org_root}  OR  {org_root}/newyear2027\n"
        )
        if interactive:
            confirm = input(
                f"Type YES to continue with '{target['host_name']}', or press Enter to abort: "
            ).strip()
            if confirm != "YES":
                print("Aborted safely. Re-run and choose an isolated subdomain.")
                return 2
        else:
            print(
                f"Aborted safely. Use an isolated subdomain (e.g. greetings.{org_root}) or pass --force-main-domain.",
                file=sys.stderr,
            )
            return 2

    timestamp_utc = (
        datetime.datetime.now(datetime.timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )

    html = INDEX_PATH.read_text(encoding="utf-8")
    html = re.sub(
        r'(<link\s+rel="canonical"\s+href=")[^"]*(")',
        rf"\g<1>{target['canonical_url']}\g<2>",
        html,
    )
    html = re.sub(
        r'(<meta\s+property="og:url"\s+content=")[^"]*(")',
        rf"\g<1>{target['canonical_url']}\g<2>",
        html,
    )
    html = re.sub(
        r'(<meta\s+property="og:image"\s+content=")[^"]*(")',
        rf"\g<1>{target['og_image_url']}\g<2>",
        html,
    )
    html = re.sub(
        r'(<meta\s+name="twitter:image"\s+content=")[^"]*(")',
        rf"\g<1>{target['og_image_url']}\g<2>",
        html,
    )

    if target["canonical_url"] not in html or target["og_image_url"] not in html:
        raise RuntimeError("Verification failed: expected updated URLs in public/index.html")

    wrangler_text = build_wrangler_jsonc(target, worker_name)
    dns_sheet_text = build_dns_setup_sheet(
        target, config["organization"], pages_project, timestamp_utc
    )

    config["activeDomain"] = target["host_name"]
    config["activeBasePath"] = target["base_path"]
    config["activeUrl"] = target["canonical_url"]
    config["cloudflarePagesProject"] = pages_project
    config["lastUpdatedUtc"] = timestamp_utc
    config_text = json.dumps(config, indent=2, ensure_ascii=False) + "\n"

    readme_text = None
    if README_PATH.exists():
        readme_before = README_PATH.read_text(encoding="utf-8")
        readme_text = re.sub(
            r"(\*\*Active Organization URL:\*\*\s*`)[^`]*(`)",
            rf"\g<1>{target['canonical_url']}\g<2>",
            readme_before,
        )
        readme_text = re.sub(
            r'https://[^\s`"]+/\?km=',
            f"{target['canonical_url']}?km=",
            readme_text,
        )

    if args.dry_run:
        print("\n[DRY RUN] No files were modified. Planned configuration:")
        print(f"  Production URL   : {target['canonical_url']}")
        print(f"  OG Preview Image : {target['og_image_url']}")
        print(
            f"  DNS Record       : CNAME {target['dns_host_label']} -> {pages_project}.pages.dev"
        )
        print(
            "  Files to update  : public/index.html, wrangler.jsonc, deploy/DNS_SETUP_SHEET.txt, org-domain.config.json, README.md"
        )
        return 0

    DNS_SHEET_PATH.parent.mkdir(parents=True, exist_ok=True)
    INDEX_PATH.write_text(html, encoding="utf-8", newline="\n")
    WRANGLER_PATH.write_text(wrangler_text, encoding="utf-8", newline="\n")
    DNS_SHEET_PATH.write_text(dns_sheet_text, encoding="utf-8", newline="\n")
    CONFIG_PATH.write_text(config_text, encoding="utf-8", newline="\n")
    if readme_text is not None:
        README_PATH.write_text(readme_text, encoding="utf-8", newline="\n")

    print("\n========================================================================")
    print("  ORGANIZATION DOMAIN CONFIGURED SUCCESSFULLY")
    print("========================================================================")
    print(f"  Production URL   : {target['canonical_url']}")
    print(f"  OG Preview Image : {target['og_image_url']}")
    print("  Public Folder    : digital_envelope/public/")
    print(
        f"  Branch Isolation : 'main' ({config['isolatedPreviewUrl']}) remains UNTOUCHED\n"
    )
    if not target["is_subpath"]:
        print("Quick DNS Record (Cloudflare Pages - Recommended):")
        print(
            f"  Type: CNAME  |  Name: {target['dns_host_label']}  |  Target: {pages_project}.pages.dev\n"
        )
    else:
        print("Quick Subpath Upload:")
        print(
            f"  Upload contents of 'public/' to {target['host_name']}{target['base_path']}\n"
        )
    print("Full copy-paste instructions saved to: deploy/DNS_SETUP_SHEET.txt")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
