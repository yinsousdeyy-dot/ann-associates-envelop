<#
.SYNOPSIS
    Verifies the live Ann & Associates Digital Envelope deployment after DNS cutover.

.DESCRIPTION
    Checks DNS resolution, HTTPS reachability, security headers, Open Graph preview URLs,
    envelope-preview.jpg, annlogo.png, robots.txt, and confirms internal handover docs
    are NOT exposed publicly.

.EXAMPLE
    .\scripts\verify_live_domain.ps1
    Reads activeUrl from org-domain.config.json and verifies it live.

.EXAMPLE
    .\scripts\verify_live_domain.ps1 -Url https://greetings.ann-associates.com/
#>
[CmdletBinding()]
param(
    [string]$Url = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ConfigPath = Join-Path $ProjectRoot "org-domain.config.json"

if ([string]::IsNullOrWhiteSpace($Url)) {
    if (-not (Test-Path $ConfigPath)) {
        throw "Provide -Url or ensure org-domain.config.json exists."
    }
    $cfg = [System.IO.File]::ReadAllText($ConfigPath, $Utf8NoBom) | ConvertFrom-Json
    $Url = [string]$cfg.activeUrl
}

if (-not $Url.EndsWith("/")) { $Url = "$Url/" }
$uri = [System.Uri]$Url
$failures = 0

function Report-Check([bool]$Ok, [string]$Label, [string]$Detail) {
    if ($Ok) {
        Write-Host ("  [PASS] {0,-32} {1}" -f $Label, $Detail) -ForegroundColor Green
    } else {
        $script:failures++
        Write-Host ("  [FAIL] {0,-32} {1}" -f $Label, $Detail) -ForegroundColor Red
    }
}

Write-Host ""
Write-Host "=== LIVE DEPLOYMENT VERIFICATION: $Url ===" -ForegroundColor Cyan

# 1. DNS Resolution
try {
    $dns = Resolve-DnsName -Name $uri.Host -ErrorAction Stop
    $records = ($dns | ForEach-Object { if ($_.NameHost) { $_.NameHost } elseif ($_.IPAddress) { $_.IPAddress } }) -join ", "
    Report-Check $true "DNS Resolution ($($uri.Host))" $records
} catch {
    Report-Check $false "DNS Resolution ($($uri.Host))" $_.Exception.Message
}

# 2. Main Page + Headers + OG Tags
try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -MaximumRedirection 5 -TimeoutSec 15
    Report-Check ($resp.StatusCode -eq 200) "HTTPS Landing Page" "HTTP $($resp.StatusCode)"

    $headers = $resp.Headers
    foreach ($h in @("Strict-Transport-Security", "Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "X-Robots-Tag")) {
        $val = $headers[$h]
        Report-Check (-not [string]::IsNullOrWhiteSpace($val)) "Header: $h" $(if ($val) { "$val".Substring(0, [Math]::Min(64, "$val".Length)) } else { "MISSING" })
    }

    $html = [string]$resp.Content
    $expectedOgImage = "${Url}envelope-preview.jpg"
    Report-Check ($html.Contains("property=`"og:url`" content=`"$Url`"")) "OG Tag: og:url" $Url
    Report-Check ($html.Contains("property=`"og:image`" content=`"$expectedOgImage`"")) "OG Tag: og:image" $expectedOgImage
    Report-Check ($html.Contains("name=`"robots`" content=`"noindex, nofollow`"")) "Meta: noindex, nofollow" "Present"
} catch {
    Report-Check $false "HTTPS Landing Page" $_.Exception.Message
}

# 3. Static Assets
foreach ($asset in @("envelope-preview.jpg", "annlogo.png", "robots.txt")) {
    try {
        $assetResp = Invoke-WebRequest -Uri "$Url$asset" -UseBasicParsing -TimeoutSec 15
        $ctype = $assetResp.Headers["Content-Type"]
        Report-Check ($assetResp.StatusCode -eq 200) "Asset: $asset" "HTTP $($assetResp.StatusCode) ($ctype)"
    } catch {
        Report-Check $false "Asset: $asset" $_.Exception.Message
    }
}

# 4. Private Handover File Isolation (must NOT be publicly accessible)
foreach ($privateFile in @("SUPERVISOR_HANDOVER_GUIDE.md", "org-domain.config.json", "scripts/configure_org_domain.ps1")) {
    try {
        $privResp = Invoke-WebRequest -Uri "$Url$privateFile" -UseBasicParsing -TimeoutSec 10
        $isHtmlFallback = ($privResp.Headers["Content-Type"] -match "text/html")
        if ($privResp.StatusCode -eq 200 -and -not $isHtmlFallback) {
            Report-Check $false "Private Isolation: $privateFile" "EXPOSED! Ensure only 'public/' is deployed."
        } else {
            Report-Check $true "Private Isolation: $privateFile" "Not served directly (safe fallback)"
        }
    } catch {
        Report-Check $true "Private Isolation: $privateFile" "Blocked / 404 (not exposed)"
    }
}

Write-Host ""
if ($failures -eq 0) {
    Write-Host "RESULT: ALL CHECKS PASSED - Ready to share with Ann & Associates clients!" -ForegroundColor Green
    exit 0
} else {
    Write-Host "RESULT: $failures CHECK(S) FAILED - Review items above before sharing links." -ForegroundColor Red
    exit 1
}
