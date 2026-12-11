#!/usr/bin/env bash
# ==============================================================================
# Ann & Associates - Organization Domain Configurator (macOS / Linux)
# Zero external dependencies: uses only built-in POSIX utilities + bash 3.2+.
# Works on macOS out of the box (no Python, Homebrew, or Xcode Tools required).
#
# Usage:
#   bash scripts/configure_org_domain.sh
#   bash scripts/configure_org_domain.sh --domain greetings.ann-associates.com
#   bash scripts/configure_org_domain.sh --domain newyear.ann-associates.com --dry-run
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG_PATH="$PROJECT_ROOT/org-domain.config.json"
INDEX_PATH="$PROJECT_ROOT/public/index.html"
WRANGLER_PATH="$PROJECT_ROOT/wrangler.jsonc"
DNS_SHEET_PATH="$PROJECT_ROOT/deploy/DNS_SETUP_SHEET.txt"
README_PATH="$PROJECT_ROOT/README.md"

DOMAIN_ARG=""
PAGES_PROJECT_ARG=""
DRY_RUN=0
ALLOW_MAIN=0
FORCE_MAIN_DOMAIN=0

usage() {
  cat <<'EOF'
Usage:
  bash scripts/configure_org_domain.sh [options]

Options:
  --domain <host[/path]>     Target domain or subpath (omit for interactive menu)
  --pages-project <slug>     Optional Cloudflare Pages project slug override
  --dry-run                  Preview planned changes without writing files
  --allow-main               Allow running on git branch 'main' (only in org repo)
  --force-main-domain        Allow apex/www domain without a subpath (not recommended)
  -h, --help                 Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --domain)
      [ $# -ge 2 ] || { echo "Error: --domain requires a value." >&2; exit 1; }
      DOMAIN_ARG="$2"
      shift 2
      ;;
    --pages-project)
      [ $# -ge 2 ] || { echo "Error: --pages-project requires a value." >&2; exit 1; }
      PAGES_PROJECT_ARG="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --allow-main)
      ALLOW_MAIN=1
      shift
      ;;
    --force-main-domain)
      FORCE_MAIN_DOMAIN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option '$1'. Run with --help for usage." >&2
      exit 1
      ;;
  esac
done

json_get() {
  key="$1"
  file="$2"
  awk -v k="\"$key\"" '
    index($0, k) {
      sub(/^[^:]*:[[:space:]]*"/, "")
      sub(/"[[:space:]]*,?[[:space:]]*$/, "")
      print
      exit
    }
  ' "$file"
}

if [ ! -f "$CONFIG_PATH" ]; then
  echo "Error: Missing config file: $CONFIG_PATH" >&2
  exit 1
fi
if [ ! -f "$INDEX_PATH" ]; then
  echo "Error: Missing file: $INDEX_PATH" >&2
  exit 1
fi

ORG_NAME="$(json_get "organization" "$CONFIG_PATH")"
ORG_ROOT="$(json_get "rootDomain" "$CONFIG_PATH")"
ISOLATED_BRANCH="$(json_get "isolatedPreviewBranch" "$CONFIG_PATH")"
ISOLATED_URL="$(json_get "isolatedPreviewUrl" "$CONFIG_PATH")"
CURRENT_URL="$(json_get "activeUrl" "$CONFIG_PATH")"
PAGES_PROJECT="$(json_get "cloudflarePagesProject" "$CONFIG_PATH")"
WORKER_NAME="$(json_get "cloudflareWorkerName" "$CONFIG_PATH")"

[ -n "$ORG_NAME" ] || ORG_NAME="Ann & Associates"
[ -n "$ORG_ROOT" ] || ORG_ROOT="ann-associates.com"
[ -n "$ISOLATED_BRANCH" ] || ISOLATED_BRANCH="main"
[ -n "$ISOLATED_URL" ] || ISOLATED_URL="https://ann-associates-envelop.yinsousdeyy.workers.dev/"
[ -n "$PAGES_PROJECT_ARG" ] && PAGES_PROJECT="$PAGES_PROJECT_ARG"
[ -n "$PAGES_PROJECT" ] || PAGES_PROJECT="ann-associates-greetings"
[ -n "$WORKER_NAME" ] || WORKER_NAME="ann-associates-greetings"

# 1. Enforce Git 'main' branch isolation
if [ -d "$PROJECT_ROOT/.git" ] && command -v git >/dev/null 2>&1; then
  CURRENT_BRANCH="$(git -C "$PROJECT_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  if [ "$CURRENT_BRANCH" = "$ISOLATED_BRANCH" ] && [ "$ALLOW_MAIN" -ne 1 ]; then
    echo "" >&2
    echo "[BLOCKED] Git branch '$ISOLATED_BRANCH' is isolated for the personal preview domain:" >&2
    echo "          $ISOLATED_URL" >&2
    echo "" >&2
    echo "Switch to branch 'org-domain-ready' first:" >&2
    echo "    git checkout org-domain-ready" >&2
    echo "" >&2
    echo "Only pass --allow-main AFTER importing this project into the organization's own repository." >&2
    exit 1
  fi
fi

# 2. Interactive menu when --domain is omitted
INTERACTIVE=0
if [ -z "$DOMAIN_ARG" ]; then
  INTERACTIVE=1
  echo ""
  echo "Current configured URL : $CURRENT_URL"
  echo "Isolated preview (main): $ISOLATED_URL  [UNTOUCHED]"
  echo ""
  echo "Choose the organization domain to apply (prepared recommendations):"
  echo ""
  echo "  [1] greetings.$ORG_ROOT       [Recommended]"
  echo "      Reusable year-round (International New Year, Khmer New Year, Pchum Ben, client cards)."
  echo "  [2] newyear.$ORG_ROOT         [Seasonal]"
  echo "      Clear New Year campaign branding for 2026-2027 holiday messages."
  echo "  [3] 2027.$ORG_ROOT            [Campaign]"
  echo "      Short, memorable URL dedicated specifically to the 2027 New Year greeting."
  echo "  [4] card.$ORG_ROOT            [Compact]"
  echo "      Shortest clean link format for Telegram, WhatsApp, Messenger, and SMS."
  echo "  [5] Custom domain or subpath  [Custom]"
  echo "      e.g. wish.$ORG_ROOT  OR  $ORG_ROOT/newyear2027"
  echo ""

  while [ -z "$DOMAIN_ARG" ]; do
    printf "Enter choice (1-5) [default: 1]: "
    read -r SEL || SEL="1"
    SEL="$(printf "%s" "$SEL" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    [ -n "$SEL" ] || SEL="1"
    case "$SEL" in
      1) DOMAIN_ARG="greetings.$ORG_ROOT" ;;
      2) DOMAIN_ARG="newyear.$ORG_ROOT" ;;
      3) DOMAIN_ARG="2027.$ORG_ROOT" ;;
      4) DOMAIN_ARG="card.$ORG_ROOT" ;;
      5)
        printf "Enter organization domain or subpath (e.g. greetings.%s): " "$ORG_ROOT"
        read -r CUSTOM_IN || CUSTOM_IN=""
        CUSTOM_IN="$(printf "%s" "$CUSTOM_IN" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        [ -n "$CUSTOM_IN" ] && DOMAIN_ARG="$CUSTOM_IN"
        ;;
      *)
        echo "Please enter 1, 2, 3, 4, or 5."
        ;;
    esac
  done
fi

# 3. Normalize and validate target domain / optional subpath
RAW_CLEAN="$(printf "%s" "$DOMAIN_ARG" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
if [ -z "$RAW_CLEAN" ]; then
  echo "Error: Domain input cannot be empty." >&2
  exit 1
fi
case "$RAW_CLEAN" in
  *[[:space:]]*)
    echo "Error: Domain input cannot contain spaces: '$RAW_CLEAN'" >&2
    exit 1
    ;;
  *"?"*|*"#"*)
    echo "Error: Provide only the domain (and optional subpath), without ?query or #hash: '$RAW_CLEAN'" >&2
    exit 1
    ;;
esac

NORM="$(printf "%s" "$RAW_CLEAN" | sed -E 's#^[Hh][Tt][Tt][Pp][Ss]?://##; s#/+$##')"
if printf "%s" "$NORM" | grep -q '/'; then
  HOST_PART="$(printf "%s" "${NORM%%/*}" | tr '[:upper:]' '[:lower:]')"
  PATH_RAW="/${NORM#*/}"
  BASE_PATH="$(printf "%s" "$PATH_RAW" | sed -E 's#/+#/#g; s#/+$##')/"
  IS_SUBPATH=1
else
  HOST_PART="$(printf "%s" "$NORM" | tr '[:upper:]' '[:lower:]')"
  BASE_PATH="/"
  IS_SUBPATH=0
fi

if ! printf "%s" "$HOST_PART" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'; then
  echo "Error: Invalid domain hostname '$HOST_PART'. Example: greetings.$ORG_ROOT" >&2
  exit 1
fi

case "$HOST_PART" in
  *.workers.dev|*.pages.dev)
    echo "Error: Enter the real organization domain (e.g., greetings.$ORG_ROOT), not a temporary workers.dev/pages.dev host." >&2
    exit 1
    ;;
esac

CANONICAL_URL="https://${HOST_PART}${BASE_PATH}"
OG_IMAGE_URL="${CANONICAL_URL}envelope-preview.jpg"

LABEL_COUNT="$(printf "%s" "$HOST_PART" | awk -F'.' '{print NF}')"
IS_APEX_OR_WWW=0
if [ "$HOST_PART" = "$ORG_ROOT" ] || [ "$HOST_PART" = "www.$ORG_ROOT" ] || [ "$LABEL_COUNT" -le 2 ]; then
  IS_APEX_OR_WWW=1
fi

DNS_ZONE="$ORG_ROOT"
if [ "$HOST_PART" = "$ORG_ROOT" ]; then
  DNS_HOST_LABEL="@"
elif [ "${HOST_PART%."$ORG_ROOT"}" != "$HOST_PART" ]; then
  DNS_HOST_LABEL="${HOST_PART%."$ORG_ROOT"}"
elif [ "$LABEL_COUNT" -ge 3 ]; then
  DNS_HOST_LABEL="$(printf "%s" "$HOST_PART" | awk -F'.' '{for(i=1;i<=NF-2;i++){printf "%s%s",(i>1?".":""),$i}}')"
  DNS_ZONE="$(printf "%s" "$HOST_PART" | awk -F'.' '{printf "%s.%s",$(NF-1),$NF}')"
else
  DNS_ZONE="$HOST_PART"
  DNS_HOST_LABEL="@"
fi

# 4. Main corporate domain isolation check
if [ "$IS_APEX_OR_WWW" -eq 1 ] && [ "$IS_SUBPATH" -eq 0 ] && [ "$FORCE_MAIN_DOMAIN" -ne 1 ]; then
  echo ""
  echo "[WARNING] MAIN DOMAIN ISOLATION CHECK"
  echo "You entered '$HOST_PART' without a subpath."
  echo "Pointing the main corporate domain directly to the digital envelope can disrupt"
  echo "the firm's main website or email DNS records (MX/SPF/DKIM/DMARC)."
  echo "Recommended isolated alternative: greetings.$ORG_ROOT  OR  $ORG_ROOT/newyear2027"
  echo ""
  if [ "$INTERACTIVE" -eq 1 ]; then
    printf "Type YES to continue with '%s', or press Enter to abort: " "$HOST_PART"
    read -r CONFIRM || CONFIRM=""
    CONFIRM="$(printf "%s" "$CONFIRM" | tr -d '\r')"
    if [ "$CONFIRM" != "YES" ]; then
      echo "Aborted safely. Re-run and choose an isolated subdomain."
      exit 2
    fi
  else
    echo "Aborted safely. Use an isolated subdomain (e.g. greetings.$ORG_ROOT) or pass --force-main-domain." >&2
    exit 2
  fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo ""
  echo "[DRY RUN] No files were modified. Planned configuration:"
  echo "  Production URL   : $CANONICAL_URL"
  echo "  OG Preview Image : $OG_IMAGE_URL"
  echo "  DNS Record       : CNAME $DNS_HOST_LABEL -> ${PAGES_PROJECT}.pages.dev"
  echo "  Files to update  : public/index.html, wrangler.jsonc, deploy/DNS_SETUP_SHEET.txt, org-domain.config.json, README.md"
  exit 0
fi

TIMESTAMP_UTC="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
mkdir -p "$PROJECT_ROOT/deploy"

# 5. Update public/index.html atomically (preserves UTF-8 Khmer byte-for-byte)
TMP_INDEX="$(mktemp "$PROJECT_ROOT/public/.index.html.XXXXXX")"
trap 'rm -f "$TMP_INDEX"' EXIT

LC_ALL=C awk -v canon="$CANONICAL_URL" -v ogimg="$OG_IMAGE_URL" '
  {
    line = $0
    sub(/\r$/, "", line)
    if (line ~ /^[[:space:]]*<link[[:space:]]+rel="canonical"[[:space:]]+href="/) {
      match(line, /^[[:space:]]*/)
      indent = substr(line, 1, RLENGTH)
      print indent "<link rel=\"canonical\" href=\"" canon "\">"
      next
    }
    if (line ~ /^[[:space:]]*<meta[[:space:]]+property="og:url"[[:space:]]+content="/) {
      match(line, /^[[:space:]]*/)
      indent = substr(line, 1, RLENGTH)
      print indent "<meta property=\"og:url\" content=\"" canon "\">"
      next
    }
    if (line ~ /^[[:space:]]*<meta[[:space:]]+property="og:image"[[:space:]]+content="/) {
      match(line, /^[[:space:]]*/)
      indent = substr(line, 1, RLENGTH)
      print indent "<meta property=\"og:image\" content=\"" ogimg "\">"
      next
    }
    if (line ~ /^[[:space:]]*<meta[[:space:]]+name="twitter:image"[[:space:]]+content="/) {
      match(line, /^[[:space:]]*/)
      indent = substr(line, 1, RLENGTH)
      print indent "<meta name=\"twitter:image\" content=\"" ogimg "\">"
      next
    }
    print $0
  }
' "$INDEX_PATH" > "$TMP_INDEX"

if ! grep -Fq "content=\"$CANONICAL_URL\"" "$TMP_INDEX" || ! grep -Fq "content=\"$OG_IMAGE_URL\"" "$TMP_INDEX"; then
  echo "Error: Verification failed after updating public/index.html." >&2
  exit 1
fi
mv "$TMP_INDEX" "$INDEX_PATH"
trap - EXIT

# 6. Write wrangler.jsonc
if [ "$IS_SUBPATH" -eq 0 ]; then
  cat > "$WRANGLER_PATH" <<EOF
{
  // Cloudflare Workers Static Assets configuration for $ORG_NAME
  // Deploys ONLY ./public so handover docs and scripts are never served publicly.
  "name": "$WORKER_NAME",
  "compatibility_date": "2026-01-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": {
    "directory": "./public"
  },
  "routes": [
    {
      "pattern": "$HOST_PART",
      "custom_domain": true
    }
  ]
}
EOF
else
  cat > "$WRANGLER_PATH" <<EOF
{
  // Cloudflare Workers Static Assets configuration for $ORG_NAME
  // NOTE: Subpath deployments ($BASE_PATH) are usually uploaded to your
  // existing web server under that folder. If routing via Cloudflare Workers instead,
  // ensure $HOST_PART is active on Cloudflare DNS.
  "name": "$WORKER_NAME",
  "compatibility_date": "2026-01-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": {
    "directory": "./public"
  },
  "routes": [
    {
      "pattern": "${HOST_PART}${BASE_PATH}*",
      "zone_name": "$DNS_ZONE"
    }
  ]
}
EOF
fi

# 7. Write deploy/DNS_SETUP_SHEET.txt
SAMPLE_ENCODED="${CANONICAL_URL}?km=%E1%9E%9B%E1%9F%84%E1%9E%80%20%E1%9E%9F%E1%9E%BB%E1%9E%81%20%E1%9E%85%E1%9E%93%E1%9F%92%E1%9E%91%E1%9F%92%E1%9E%9A%E1%9E%B6&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates"
PAGES_TARGET="${PAGES_PROJECT}.pages.dev"

if [ "$IS_SUBPATH" -eq 0 ]; then
  cat > "$DNS_SHEET_PATH" <<EOF
================================================================================
  $ORG_NAME - DIGITAL ENVELOPE DNS & DEPLOYMENT SHEET
================================================================================
  Generated (UTC)  : $TIMESTAMP_UTC
  Production URL   : $CANONICAL_URL
  OG Preview Image : $OG_IMAGE_URL
  Isolated Scope   : Subdomain/Path only (Main corporate site & email DNS untouched)
  Public Web Root  : ./public/  (Upload/Publish ONLY this folder)

================================================================================
OPTION A (RECOMMENDED): CLOUDFLARE PAGES + EXTERNAL OR CLOUDFLARE DNS
================================================================================
Works even when $DNS_ZONE DNS stays on GoDaddy, Namecheap, or another
registrar. Zero impact on main website ($DNS_ZONE) or email (MX/SPF/DKIM/DMARC).

1. In the organization's Cloudflare account -> Workers & Pages -> Create -> Pages:
   - Connect the organization's Git repository (branch: org-domain-ready)
     OR drag-and-drop ONLY the 'public/' folder using Direct Upload.
   - Project name           : $PAGES_PROJECT
   - Framework preset       : None
   - Build command          : (leave empty)
   - Build output directory : public
2. Open the Pages project -> Custom domains -> Set up a custom domain:
   - Enter                  : $HOST_PART
3. Add this SINGLE DNS record in $DNS_ZONE's DNS manager:

   Type   : CNAME
   Name   : $DNS_HOST_LABEL
   Target : $PAGES_TARGET
   TTL    : Auto (or 3600)

   * Do NOT touch existing @, www, MX, TXT (SPF/DMARC), or _domainkey records.
   * Cloudflare automatically provisions a free HTTPS certificate once CNAME resolves.

================================================================================
OPTION B: CLOUDFLARE WORKERS CUSTOM DOMAIN (IF DNS IS ALREADY ON CLOUDFLARE)
================================================================================
If $DNS_ZONE nameservers are already managed inside the organization's
Cloudflare account, wrangler.jsonc is pre-configured for:
   - Custom Domain : $HOST_PART
   - Public Folder : ./public (internal docs/scripts are excluded)
   - workers.dev   : disabled (isolated strictly to the org domain)

Deploy command (from inside digital_envelope/):
   npx wrangler deploy

================================================================================
OPTION C: EXISTING WEB HOSTING / CPANEL / APACHE / NGINX
================================================================================
1. Create subdomain '$HOST_PART' in cPanel/hosting panel with HTTPS (SSL).
2. Upload ONLY the files inside 'public/' to that subdomain's document root:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Copy 'deploy/apache.htaccess' into the subdomain root and rename it to '.htaccess'
   (or apply 'deploy/nginx-snippet.conf' if using Nginx).

================================================================================
POST-DEPLOY VERIFICATION & LINK PREVIEW CACHE REFRESH
================================================================================
1. Run automated live check:
   - Mac / Linux : bash scripts/verify_live_domain.sh
   - Windows     : .\scripts\verify_live_domain.ps1

2. Refresh Telegram link preview cache (shows luxury emerald & gold envelope):
   - Open Telegram -> chat with @WebpageBot
   - Send: $CANONICAL_URL

3. Refresh Facebook / Messenger link preview cache:
   - Open https://developers.facebook.com/tools/debug/
   - Paste $CANONICAL_URL -> Click "Debug" -> "Scrape Again"

4. Sample personalized client link (copy to test on mobile):
   $SAMPLE_ENCODED
EOF
else
  cat > "$DNS_SHEET_PATH" <<EOF
================================================================================
  $ORG_NAME - DIGITAL ENVELOPE DNS & DEPLOYMENT SHEET
================================================================================
  Generated (UTC)  : $TIMESTAMP_UTC
  Production URL   : $CANONICAL_URL
  OG Preview Image : $OG_IMAGE_URL
  Isolated Scope   : Subdomain/Path only (Main corporate site & email DNS untouched)
  Public Web Root  : ./public/  (Upload/Publish ONLY this folder)

================================================================================
SUBPATH DEPLOYMENT ON EXISTING WEB SERVER ($CANONICAL_URL)
================================================================================
No new DNS records are required because this uses existing host '$HOST_PART'.

1. On the existing web server for $HOST_PART, create folder:
   $BASE_PATH
2. Upload ONLY the files inside 'public/' into that folder:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Optional Apache security headers:
   Copy 'deploy/apache.htaccess' into that folder and rename it to '.htaccess'.
   (Or include 'deploy/nginx-snippet.conf' for Nginx.)

================================================================================
POST-DEPLOY VERIFICATION & LINK PREVIEW CACHE REFRESH
================================================================================
1. Run automated live check:
   - Mac / Linux : bash scripts/verify_live_domain.sh
   - Windows     : .\scripts\verify_live_domain.ps1

2. Refresh Telegram link preview cache (shows luxury emerald & gold envelope):
   - Open Telegram -> chat with @WebpageBot
   - Send: $CANONICAL_URL

3. Refresh Facebook / Messenger link preview cache:
   - Open https://developers.facebook.com/tools/debug/
   - Paste $CANONICAL_URL -> Click "Debug" -> "Scrape Again"

4. Sample personalized client link (copy to test on mobile):
   $SAMPLE_ENCODED
EOF
fi

# 8. Write org-domain.config.json
cat > "$CONFIG_PATH" <<EOF
{
  "organization": "$ORG_NAME",
  "rootDomain": "$ORG_ROOT",
  "isolatedPreviewBranch": "$ISOLATED_BRANCH",
  "isolatedPreviewUrl": "$ISOLATED_URL",
  "activeDomain": "$HOST_PART",
  "activeBasePath": "$BASE_PATH",
  "activeUrl": "$CANONICAL_URL",
  "cloudflarePagesProject": "$PAGES_PROJECT",
  "cloudflareWorkerName": "$WORKER_NAME",
  "recommendedChoices": [
    {
      "id": 1,
      "domain": "greetings.$ORG_ROOT",
      "badge": "Recommended",
      "summary": "Reusable year-round (International New Year, Khmer New Year, Pchum Ben, client cards) with zero future DNS changes."
    },
    {
      "id": 2,
      "domain": "newyear.$ORG_ROOT",
      "badge": "Seasonal",
      "summary": "Clear New Year campaign branding for 2026-2027 holiday messages."
    },
    {
      "id": 3,
      "domain": "2027.$ORG_ROOT",
      "badge": "Campaign",
      "summary": "Short, memorable URL dedicated specifically to the 2027 New Year greeting."
    },
    {
      "id": 4,
      "domain": "card.$ORG_ROOT",
      "badge": "Compact",
      "summary": "Shortest clean link format for Telegram, WhatsApp, Messenger, and SMS."
    }
  ],
  "lastUpdatedUtc": "$TIMESTAMP_UTC"
}
EOF

# 9. Update README.md atomically (active URL + sample link)
if [ -f "$README_PATH" ]; then
  TMP_README="$(mktemp "$PROJECT_ROOT/.README.md.XXXXXX")"
  LC_ALL=C awk -v canon="$CANONICAL_URL" '
    {
      if (index($0, "**Active Organization URL:** `") > 0) {
        print "- **Active Organization URL:** `" canon "`"
        next
      }
      if ($0 ~ /^https:\/\// && index($0, "/?km=") > 0) {
        idx = index($0, "/?km=")
        print canon substr($0, idx + 1)
        next
      }
      print $0
    }
  ' "$README_PATH" > "$TMP_README"
  mv "$TMP_README" "$README_PATH"
fi

echo ""
echo "========================================================================"
echo "  ORGANIZATION DOMAIN CONFIGURED SUCCESSFULLY"
echo "========================================================================"
echo "  Production URL   : $CANONICAL_URL"
echo "  OG Preview Image : $OG_IMAGE_URL"
echo "  Public Folder    : digital_envelope/public/"
echo "  Branch Isolation : '$ISOLATED_BRANCH' ($ISOLATED_URL) remains UNTOUCHED"
echo ""
echo "Updated files:"
echo "  - public/index.html"
echo "  - wrangler.jsonc"
echo "  - deploy/DNS_SETUP_SHEET.txt"
echo "  - org-domain.config.json"
[ -f "$README_PATH" ] && echo "  - README.md"
echo ""
if [ "$IS_SUBPATH" -eq 0 ]; then
  echo "Quick DNS Record (Cloudflare Pages - Recommended):"
  echo "  Type: CNAME  |  Name: $DNS_HOST_LABEL  |  Target: $PAGES_TARGET"
else
  echo "Quick Subpath Upload:"
  echo "  Upload contents of 'public/' to ${HOST_PART}${BASE_PATH}"
fi
echo ""
echo "Full copy-paste instructions saved to: deploy/DNS_SETUP_SHEET.txt"
echo "After deploying, verify live with:     bash scripts/verify_live_domain.sh"
