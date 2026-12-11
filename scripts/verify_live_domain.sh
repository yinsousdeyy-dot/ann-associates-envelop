#!/usr/bin/env bash
# ==============================================================================
# Ann & Associates - Live Deployment Verification (macOS / Linux)
# Zero external dependencies: uses built-in macOS/Linux dig (or nslookup) + curl.
#
# Usage:
#   bash scripts/verify_live_domain.sh
#   bash scripts/verify_live_domain.sh https://greetings.ann-associates.com/
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG_PATH="$PROJECT_ROOT/org-domain.config.json"

URL="${1:-}"
if [ -z "$URL" ]; then
  if [ ! -f "$CONFIG_PATH" ]; then
    echo "Error: Provide a URL argument or ensure org-domain.config.json exists." >&2
    exit 1
  fi
  URL="$(awk '
    index($0, "\"activeUrl\"") {
      sub(/^[^:]*:[[:space:]]*"/, "")
      sub(/"[[:space:]]*,?[[:space:]]*$/, "")
      print
      exit
    }
  ' "$CONFIG_PATH")"
fi

case "$URL" in
  */) ;;
  *) URL="${URL}/" ;;
esac

HOST="$(printf "%s" "$URL" | sed -E 's#^[Hh][Tt][Tt][Pp][Ss]?://##; s#/.*$##')"
FAILURES=0

report_check() {
  ok="$1"
  label="$2"
  detail="$3"
  if [ "$ok" -eq 1 ]; then
    printf "  [PASS] %-34s %s\n" "$label" "$detail"
  else
    FAILURES=$((FAILURES + 1))
    printf "  [FAIL] %-34s %s\n" "$label" "$detail"
  fi
}

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo ""
echo "=== LIVE DEPLOYMENT VERIFICATION: $URL ==="

# 1. DNS Resolution
DNS_OUT=""
if command -v dig >/dev/null 2>&1; then
  DNS_OUT="$(dig +short "$HOST" 2>/dev/null | tr '\n' ', ' | sed 's/, $//')"
elif command -v nslookup >/dev/null 2>&1; then
  DNS_OUT="$(nslookup "$HOST" 2>/dev/null | awk '/Address:/ && !/#/ {print $2}' | tr '\n' ', ' | sed 's/, $//')"
fi

if [ -n "$DNS_OUT" ]; then
  report_check 1 "DNS Resolution ($HOST)" "$DNS_OUT"
else
  report_check 0 "DNS Resolution ($HOST)" "No DNS record found yet"
fi

# 2. HTTPS Landing Page + Headers + Open Graph Tags
HDR_FILE="$TMP_DIR/headers.txt"
BODY_FILE="$TMP_DIR/body.html"
HTTP_CODE="$(curl -sS -L --max-time 15 -D "$HDR_FILE" -o "$BODY_FILE" -w "%{http_code}" "$URL" 2>/dev/null || echo "000")"

if [ "$HTTP_CODE" = "200" ]; then
  report_check 1 "HTTPS Landing Page" "HTTP 200"

  for h in "Strict-Transport-Security" "Content-Security-Policy" "X-Frame-Options" "X-Content-Type-Options" "X-Robots-Tag"; do
    VAL="$(grep -iE "^${h}:" "$HDR_FILE" | tail -n 1 | sed -E 's/^[^:]+:[[:space:]]*//' | tr -d '\r' | cut -c1-64 || true)"
    if [ -n "$VAL" ]; then
      report_check 1 "Header: $h" "$VAL"
    else
      report_check 0 "Header: $h" "MISSING"
    fi
  done

  EXPECTED_OG_IMG="${URL}envelope-preview.jpg"
  if grep -Fq "property=\"og:url\" content=\"$URL\"" "$BODY_FILE"; then
    report_check 1 "OG Tag: og:url" "$URL"
  else
    report_check 0 "OG Tag: og:url" "Expected $URL"
  fi

  if grep -Fq "property=\"og:image\" content=\"$EXPECTED_OG_IMG\"" "$BODY_FILE"; then
    report_check 1 "OG Tag: og:image" "$EXPECTED_OG_IMG"
  else
    report_check 0 "OG Tag: og:image" "Expected $EXPECTED_OG_IMG"
  fi

  if grep -Fq 'name="robots" content="noindex, nofollow"' "$BODY_FILE"; then
    report_check 1 "Meta: noindex, nofollow" "Present"
  else
    report_check 0 "Meta: noindex, nofollow" "MISSING"
  fi
else
  report_check 0 "HTTPS Landing Page" "HTTP $HTTP_CODE (check DNS/SSL propagation)"
fi

# 3. Static Assets
for asset in "envelope-preview.jpg" "annlogo.png" "robots.txt"; do
  ASSET_INFO="$(curl -sS -L --max-time 15 -o /dev/null -w "%{http_code} %{content_type}" "${URL}${asset}" 2>/dev/null || echo "000 unknown")"
  ASSET_CODE="${ASSET_INFO%% *}"
  ASSET_TYPE="${ASSET_INFO#* }"
  if [ "$ASSET_CODE" = "200" ]; then
    report_check 1 "Asset: $asset" "HTTP 200 ($ASSET_TYPE)"
  else
    report_check 0 "Asset: $asset" "HTTP $ASSET_CODE"
  fi
done

# 4. Private Handover File Isolation (must NOT be exposed)
for priv in "SUPERVISOR_HANDOVER_GUIDE.md" "org-domain.config.json" "scripts/configure_org_domain.sh"; do
  PRIV_INFO="$(curl -sS --max-time 10 -o /dev/null -w "%{http_code} %{content_type}" "${URL}${priv}" 2>/dev/null || echo "000 none")"
  PRIV_CODE="${PRIV_INFO%% *}"
  PRIV_TYPE="${PRIV_INFO#* }"
  if [ "$PRIV_CODE" = "200" ] && ! printf "%s" "$PRIV_TYPE" | grep -qi "text/html"; then
    report_check 0 "Private Isolation: $priv" "EXPOSED! Deploy ONLY the 'public/' folder."
  else
    report_check 1 "Private Isolation: $priv" "Blocked / not served directly (HTTP $PRIV_CODE)"
  fi
done

echo ""
if [ "$FAILURES" -eq 0 ]; then
  echo "RESULT: ALL CHECKS PASSED - Ready to share with Ann & Associates clients!"
  exit 0
else
  echo "RESULT: $FAILURES CHECK(S) FAILED - Review items above before sharing links."
  exit 1
fi
