#!/usr/bin/env python3
"""
Ann & Associates Digital Envelope — Security Threat, Anomaly & Network Lag Monitor.

Works out-of-the-box with Python 3.10+ standard library (zero external packages required
for HTTP/TLS/security/latency/image checks). Optional Neon PostgreSQL anomaly checks
activate automatically when DATABASE_URL is set and `psycopg` is installed.

Usage:
  python scripts/envelope_monitor.py
  python scripts/envelope_monitor.py --url https://ann-associates-new-year-wishing-card.vercel.app --rounds 3
  python scripts/envelope_monitor.py --audit-images
  python scripts/envelope_monitor.py --json
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import socket
import ssl
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_BASE_URL = os.getenv(
    "ENVELOPE_URL",
    "https://ann-associates-new-year-wishing-card.vercel.app",
).rstrip("/")

MONITORED_PATHS = [
    ("/", "html", 120),
    ("/api/health", "api", 10),
    ("/api/config", "api", 10),
    ("/images/founder-portrait.webp", "image", 60),
    ("/images/corner-ornament.webp", "image", 85),
    ("/images/guest-frame.webp", "image", 100),
    ("/paper-pattern.webp", "image", 30),
    ("/fonts/MiSansKhmer-Medium.ttf", "font", 250),
]

REQUIRED_ROOT_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "deny",
    "content-security-policy": "default-src 'self'",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=()",
}

PRIVATE_ROUTE_HEADERS = {
    "x-robots-tag": "noindex",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
}


def http_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    timeout: float = 12.0,
) -> dict:
    """Executes an HTTP request using stdlib urllib and measures TTFB + total latency."""
    req_headers = {
        "User-Agent": "AnnEnvelopeMonitor/1.0",
        "Accept-Encoding": "gzip",
    }
    if headers:
        req_headers.update(headers)

    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ttfb_ms = (time.perf_counter() - t0) * 1000.0
            raw = resp.read()
            total_ms = (time.perf_counter() - t0) * 1000.0
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            status = resp.status
    except urllib.error.HTTPError as err:
        ttfb_ms = (time.perf_counter() - t0) * 1000.0
        raw = err.read()
        total_ms = (time.perf_counter() - t0) * 1000.0
        resp_headers = {k.lower(): v for k, v in err.headers.items()}
        status = err.code

    encoding = resp_headers.get("content-encoding", "none").lower()
    decoded = raw
    if encoding == "gzip" and raw:
        try:
            decoded = gzip.decompress(raw)
        except OSError:
            decoded = raw

    return {
        "status": status,
        "headers": resp_headers,
        "wire_bytes": len(raw),
        "decoded_bytes": len(decoded),
        "body": decoded,
        "encoding": encoding,
        "ttfb_ms": ttfb_ms,
        "total_ms": total_ms,
    }


def check_dns_and_tls(base_url: str) -> tuple[dict, list[str]]:
    """Checks DNS resolution speed and TLS certificate expiration."""
    alerts: list[str] = []
    parsed = urllib.parse.urlparse(base_url)
    host = parsed.hostname or ""
    port = parsed.port or (443 if parsed.scheme == "https" else 80)

    t0 = time.perf_counter()
    addrs = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    dns_ms = (time.perf_counter() - t0) * 1000.0
    ips = sorted({a[4][0] for a in addrs})

    if dns_ms > 250:
        alerts.append(f"[LAG] Slow DNS lookup for {host}: {dns_ms:.1f}ms")

    tls_days_left = None
    if parsed.scheme == "https":
        ctx = ssl.create_default_context()
        with socket.create_connection((host, port), timeout=10) as sock:
            with ctx.wrap_socket(sock, server_hostname=host) as ssock:
                cert = ssock.getpeercert()
                not_after = cert.get("notAfter")
                if not_after:
                    expires = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(
                        tzinfo=timezone.utc
                    )
                    tls_days_left = (expires - datetime.now(timezone.utc)).days
                    if tls_days_left < 14:
                        alerts.append(
                            f"[SECURITY] TLS certificate for {host} expires in {tls_days_left} days"
                        )

    return {
        "host": host,
        "ips": ips,
        "dns_ms": round(dns_ms, 1),
        "tls_days_left": tls_days_left,
    }, alerts


def check_network_and_assets(base_url: str, rounds: int = 3) -> tuple[list[dict], list[str]]:
    """Measures TTFB, total latency, jitter, compression, caching, and payload budget."""
    results: list[dict] = []
    alerts: list[str] = []

    for path, kind, budget_kb in MONITORED_PATHS:
        url = f"{base_url}{path}"
        ttfbs: list[float] = []
        totals: list[float] = []
        last: dict | None = None

        for _ in range(max(1, rounds)):
            try:
                last = http_request(url)
                ttfbs.append(last["ttfb_ms"])
                totals.append(last["total_ms"])
            except Exception as exc:  # noqa: BLE001
                alerts.append(f"[ERROR] Failed fetching {path}: {exc}")
                last = None
                break

        if not last:
            continue

        med_ttfb = statistics.median(ttfbs)
        med_total = statistics.median(totals)
        jitter_ms = (max(totals) - min(totals)) if len(totals) > 1 else 0.0
        wire_kb = last["wire_bytes"] / 1024.0
        cache = last["headers"].get("cache-control", "NONE")

        results.append(
            {
                "path": path,
                "status": last["status"],
                "ttfb_ms": round(med_ttfb, 1),
                "total_ms": round(med_total, 1),
                "jitter_ms": round(jitter_ms, 1),
                "wire_kb": round(wire_kb, 1),
                "encoding": last["encoding"],
                "cache_control": cache,
            }
        )

        if last["status"] >= 400:
            alerts.append(f"[ERROR] {path} returned HTTP {last['status']}")
        if med_ttfb > 800:
            alerts.append(f"[LAG] High TTFB on {path}: {med_ttfb:.0f}ms (cold start or DB latency)")
        if med_total > 1500:
            alerts.append(f"[LAG] Slow total load on {path}: {med_total:.0f}ms")
        if jitter_ms > 900:
            alerts.append(f"[LAG] Unstable latency jitter on {path}: {jitter_ms:.0f}ms spread")
        if wire_kb > budget_kb:
            alerts.append(f"[ASSET] {path} wire size {wire_kb:.1f} KB exceeds {budget_kb} KB budget")
        if kind == "html" and last["encoding"] == "none":
            alerts.append(f"[PERF] {path} served without gzip/br compression")
        if kind in ("image", "font") and "max-age" not in cache.lower():
            alerts.append(f"[PERF] Static asset {path} missing Cache-Control max-age ({cache})")
        if path == "/api/health" and last["status"] == 200:
            try:
                health = json.loads(last["body"].decode("utf-8"))
                if not health.get("ok"):
                    alerts.append(f"[ERROR] /api/health reported unhealthy: {health}")
            except Exception as exc:  # noqa: BLE001
                alerts.append(f"[ERROR] Invalid JSON from /api/health: {exc}")

    return results, alerts


def check_security_posture(base_url: str) -> tuple[dict, list[str]]:
    """Runs safe non-destructive security probes against headers, private routes, and API validation."""
    alerts: list[str] = []
    checks: dict[str, bool] = {}

    # 1. Hardened security headers on root page
    root = http_request(f"{base_url}/")
    headers_ok = True
    for header, expected in REQUIRED_ROOT_HEADERS.items():
        actual = root["headers"].get(header, "").lower()
        if expected not in actual:
            headers_ok = False
            alerts.append(f"[SECURITY] Missing or weak header '{header}': got '{actual}'")
    checks["root_security_headers"] = headers_ok

    # 2. Invalid /to/ short-link returns 404 + noindex + no-referrer + no-store
    bad_to = http_request(f"{base_url}/to/invalid-probe")
    private_ok = bad_to["status"] == 404
    if bad_to["status"] != 404:
        alerts.append(f"[SECURITY] Expected HTTP 404 on /to/invalid-probe, got {bad_to['status']}")
    for header, expected in PRIVATE_ROUTE_HEADERS.items():
        actual = bad_to["headers"].get(header, "").lower()
        if expected not in actual:
            private_ok = False
            alerts.append(f"[SECURITY] Private route missing '{header}' ({expected}): got '{actual}'")
    checks["private_invite_isolation"] = private_ok

    # 3. Invalid API token returns 400 JSON
    bad_api = http_request(f"{base_url}/api/envelopes/bad")
    bad_token_ok = bad_api["status"] == 400
    if not bad_token_ok:
        alerts.append(f"[SECURITY] Expected HTTP 400 on /api/envelopes/bad, got {bad_api['status']}")
    checks["invalid_token_rejected"] = bad_token_ok

    # 4. Spoofed Cloudflare Access headers must be ignored on Vercel
    spoof = http_request(
        f"{base_url}/api/config",
        headers={
            "Cf-Access-Authenticated-User-Email": "attacker@evil.com",
            "Cf-Access-Jwt-Assertion": "forged.jwt.token",
        },
    )
    spoof_blocked = True
    if spoof["status"] == 200:
        try:
            cfg = json.loads(spoof["body"].decode("utf-8"))
            if cfg.get("cfAccessAuthenticated") is True:
                spoof_blocked = False
                alerts.append("[CRITICAL] Spoofed Cf-Access headers were accepted!")
        except Exception:  # noqa: BLE001
            spoof_blocked = False
            alerts.append("[ERROR] /api/config did not return valid JSON")
    checks["cf_access_spoof_blocked"] = spoof_blocked

    # 5. Unsafe javascript: image URI must be rejected by POST /api/envelopes
    xss_payload = json.dumps(
        {
            "pageType": "founder",
            "km": "Security Probe",
            "guestImg": "javascript:alert(1)",
        }
    ).encode("utf-8")
    xss_resp = http_request(
        f"{base_url}/api/envelopes",
        method="POST",
        headers={"Content-Type": "application/json"},
        body=xss_payload,
    )
    xss_blocked = xss_resp["status"] in (400, 401, 429)
    if not xss_blocked:
        alerts.append(
            f"[CRITICAL] Unsafe javascript: guestImg was not rejected (HTTP {xss_resp['status']})"
        )
    checks["unsafe_image_uri_blocked"] = xss_blocked

    return checks, alerts


def check_database_anomalies(database_url: str) -> tuple[dict, list[str]]:
    """Inspects Neon PostgreSQL for brute-force failures, bot bursts, and heavy rows."""
    if not database_url:
        return {"enabled": False, "reason": "DATABASE_URL not set"}, []

    try:
        import psycopg  # type: ignore[import-not-found]
    except ImportError:
        return {
            "enabled": False,
            "reason": "Install psycopg[binary] (`pip install psycopg[binary]`) to enable DB checks",
        }, []

    alerts: list[str] = []
    stats: dict = {"enabled": True}

    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT bucket_key, SUM(hit_count) AS total_hits
            FROM rate_limits
            WHERE bucket_key LIKE 'auth-fail:%'
              AND window_start > NOW() - INTERVAL '24 hours'
            GROUP BY bucket_key
            HAVING SUM(hit_count) >= 5
            ORDER BY total_hits DESC
            LIMIT 10;
            """
        )
        auth_fails = cur.fetchall()
        stats["auth_fail_buckets_24h"] = len(auth_fails)
        for bucket, hits in auth_fails:
            alerts.append(f"[THREAT] Repeated passcode failures on {bucket}: {hits} hits in 24h")

        cur.execute(
            """
            SELECT creator_ip_hash, COUNT(*) AS created
            FROM envelopes
            WHERE created_at > NOW() - INTERVAL '1 hour'
            GROUP BY creator_ip_hash
            HAVING COUNT(*) >= 20
            ORDER BY created DESC
            LIMIT 10;
            """
        )
        bursts = cur.fetchall()
        stats["creation_bursts_1h"] = len(bursts)
        for ip_hash, count in bursts:
            alerts.append(
                f"[ANOMALY] Creation burst: IP hash {ip_hash[:12]}... created {count} envelopes in 1h"
            )

        cur.execute(
            """
            SELECT token, recipient_km, open_count
            FROM envelopes
            WHERE open_count >= 100
            ORDER BY open_count DESC
            LIMIT 5;
            """
        )
        high_opens = cur.fetchall()
        stats["high_open_links"] = len(high_opens)
        for token, name, opens in high_opens:
            alerts.append(f"[ANOMALY] High open_count ({opens}) on token {token} ({name})")

        cur.execute(
            """
            SELECT token, LENGTH(guest_img) + LENGTH(sender_photo) AS total_img_bytes
            FROM envelopes
            WHERE LENGTH(guest_img) + LENGTH(sender_photo) > 95000
            ORDER BY total_img_bytes DESC
            LIMIT 5;
            """
        )
        heavy_rows = cur.fetchall()
        stats["heavy_image_rows"] = len(heavy_rows)
        for token, size in heavy_rows:
            alerts.append(f"[PERF] Heavy inline image payload ({size / 1024:.1f} KB) on token {token}")

        cur.execute("SELECT COUNT(*) FROM envelopes WHERE expires_at <= NOW();")
        stats["expired_envelopes"] = int(cur.fetchone()[0])

    return stats, alerts


def audit_local_images(repo_root: Path) -> tuple[list[dict], list[str]]:
    """Checks local static assets for WebP coverage and sensible size budgets."""
    alerts: list[str] = []
    report: list[dict] = []
    expected_pairs = [
        ("public/images/founder-portrait.jpg", "public/images/founder-portrait.webp"),
        ("public/images/corner-ornament.png", "public/images/corner-ornament.webp"),
        ("public/images/guest-frame.png", "public/images/guest-frame.webp"),
        ("public/images/logo-coltd-web.png", "public/images/logo-coltd-web.webp"),
        ("public/images/logo-law-firm.png", "public/images/logo-law-firm.webp"),
        ("public/images/logo-academy.png", "public/images/logo-academy.webp"),
        ("public/paper-pattern.png", "public/paper-pattern.webp"),
    ]

    for orig_rel, webp_rel in expected_pairs:
        orig = repo_root / orig_rel
        webp = repo_root / webp_rel
        if not orig.exists():
            alerts.append(f"[ASSET] Missing fallback asset: {orig_rel}")
            continue
        orig_kb = orig.stat().st_size / 1024.0
        webp_kb = webp.stat().st_size / 1024.0 if webp.exists() else None
        saved_pct = ((1.0 - webp_kb / orig_kb) * 100.0) if webp_kb is not None else None
        report.append(
            {
                "fallback": orig_rel,
                "fallback_kb": round(orig_kb, 1),
                "webp": webp_rel if webp.exists() else None,
                "webp_kb": round(webp_kb, 1) if webp_kb is not None else None,
                "saved_pct": round(saved_pct, 1) if saved_pct is not None else None,
            }
        )
        if webp_kb is None:
            alerts.append(f"[ASSET] Missing WebP counterpart for {orig_rel}")
        elif webp_kb >= orig_kb:
            alerts.append(f"[ASSET] WebP {webp_rel} ({webp_kb:.1f} KB) is not smaller than fallback ({orig_kb:.1f} KB)")

    return report, alerts


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check Digital Envelope security threats, DB anomalies, and network latency."
    )
    parser.add_argument("--url", default=DEFAULT_BASE_URL, help="Target deployment base URL")
    parser.add_argument("--rounds", type=int, default=3, help="Timing rounds per endpoint (default: 3)")
    parser.add_argument("--audit-images", action="store_true", help="Also audit local public/ WebP assets")
    parser.add_argument("--skip-network", action="store_true", help="Skip live HTTP checks (local audit only)")
    parser.add_argument("--json", action="store_true", help="Output structured JSON report")
    args = parser.parse_args()

    base_url = args.url.rstrip("/")
    database_url = os.getenv("DATABASE_URL", "")
    repo_root = Path(__file__).resolve().parent.parent

    summary: dict = {"url": base_url, "alerts": []}

    if not args.skip_network:
        dns_tls, a1 = check_dns_and_tls(base_url)
        net_results, a2 = check_network_and_assets(base_url, rounds=args.rounds)
        sec_checks, a3 = check_security_posture(base_url)
        db_stats, a4 = check_database_anomalies(database_url)
        summary.update(
            {
                "dns_tls": dns_tls,
                "network": net_results,
                "security": sec_checks,
                "database": db_stats,
            }
        )
        summary["alerts"].extend(a1 + a2 + a3 + a4)

    if args.audit_images:
        img_report, a5 = audit_local_images(repo_root)
        summary["images"] = img_report
        summary["alerts"].extend(a5)

    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        if "dns_tls" in summary:
            dt = summary["dns_tls"]
            print(
                f"=== DNS & TLS ({dt['host']}) ===\n"
                f"DNS: {dt['dns_ms']}ms | IPs: {', '.join(dt['ips'])} | "
                f"TLS expires in: {dt['tls_days_left']} days"
            )
        if "network" in summary:
            print("\n=== NETWORK LATENCY & ASSETS ===")
            for row in summary["network"]:
                print(
                    f"{row['path']:32s} | HTTP {row['status']} | "
                    f"TTFB {row['ttfb_ms']:6.1f}ms | Total {row['total_ms']:6.1f}ms | "
                    f"Jitter {row['jitter_ms']:5.1f}ms | {row['wire_kb']:6.1f} KB | "
                    f"enc={row['encoding']} | cache={row['cache_control']}"
                )
        if "security" in summary:
            print("\n=== SECURITY PROBES ===")
            for name, ok in summary["security"].items():
                print(f"  [{'PASS' if ok else 'FAIL'}] {name}")
        if "database" in summary:
            print(f"\n=== DATABASE ANOMALIES ===\n  {summary['database']}")
        if "images" in summary:
            print("\n=== LOCAL IMAGE AUDIT ===")
            for item in summary["images"]:
                print(
                    f"  {item['fallback']:36s} {item['fallback_kb']:5.1f} KB -> "
                    f"{str(item['webp_kb']):>5s} KB ({item['saved_pct']}% saved)"
                )
        print("\n=== ALERTS ===")
        if not summary["alerts"]:
            print("  OK: No threats, anomalies, or network lag detected.")
        else:
            for alert in summary["alerts"]:
                print("  -", alert)

    return 1 if summary["alerts"] else 0


if __name__ == "__main__":
    sys.exit(main())
