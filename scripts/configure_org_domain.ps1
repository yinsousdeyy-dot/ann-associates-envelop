<#
.SYNOPSIS
    Quickly substitutes the real organization domain across the Ann & Associates
    Digital Envelope production files (org-domain-ready handover package).

.DESCRIPTION
    - Offers 4 pre-prepared recommended isolated subdomains plus custom input.
    - Enforces Git 'main' branch isolation (protects the personal workers.dev preview).
    - Warns if an apex or www main corporate domain is entered without a subpath.
    - Idempotently updates public/index.html, wrangler.jsonc, deploy/DNS_SETUP_SHEET.txt,
      org-domain.config.json, and README.md using lossless UTF-8 (preserving Khmer text).

.EXAMPLE
    .\scripts\configure_org_domain.ps1
    Launches the interactive domain picker with prepared recommendations.

.EXAMPLE
    .\scripts\configure_org_domain.ps1 -Domain greetings.ann-associates.com

.EXAMPLE
    .\scripts\configure_org_domain.ps1 -Domain newyear.ann-associates.com -DryRun
#>
[CmdletBinding()]
param(
    [string]$Domain = "",
    [string]$PagesProject = "",
    [switch]$DryRun,
    [switch]$AllowMain,
    [switch]$ForceMainDomain
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ConfigPath = Join-Path $ProjectRoot "org-domain.config.json"
$IndexPath = Join-Path $ProjectRoot "public\index.html"
$WranglerPath = Join-Path $ProjectRoot "wrangler.jsonc"
$DnsSheetPath = Join-Path $ProjectRoot "deploy\DNS_SETUP_SHEET.txt"
$ReadmePath = Join-Path $ProjectRoot "README.md"

function Read-Utf8Text([string]$Path) {
    return [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
}

function Write-Utf8Text([string]$Path, [string]$Content) {
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    [System.IO.File]::WriteAllText($Path, $Content, $Utf8NoBom)
}

function Assert-BranchIsolation([string]$RootDir, [string]$IsolatedBranch, [string]$IsolatedUrl) {
    $gitDir = Join-Path $RootDir ".git"
    if (-not (Test-Path $gitDir)) {
        return
    }
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if (-not $gitCmd) {
        return
    }
    try {
        $branch = (& git -C $RootDir rev-parse --abbrev-ref HEAD 2>$null).Trim()
    } catch {
        return
    }
    if ($branch -eq $IsolatedBranch -and -not $AllowMain) {
        Write-Host ""
        Write-Host "[BLOCKED] Git branch '$IsolatedBranch' is isolated for the personal preview domain:" -ForegroundColor Red
        Write-Host "          $IsolatedUrl" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "To keep '$IsolatedBranch' completely untouched, run this script on branch 'org-domain-ready':" -ForegroundColor Cyan
        Write-Host "    git checkout org-domain-ready" -ForegroundColor White
        Write-Host ""
        Write-Host "Only pass -AllowMain AFTER copying/importing this project into the organization's own repository." -ForegroundColor DarkGray
        exit 1
    }
}

function Parse-TargetDomain([string]$RawInput, [string]$OrgRootDomain) {
    $cleaned = $RawInput.Trim()
    if ([string]::IsNullOrWhiteSpace($cleaned)) {
        throw "Domain input cannot be empty."
    }
    if ($cleaned -match '\s') {
        throw "Domain input cannot contain spaces: '$cleaned'"
    }

    $normalized = $cleaned -replace '^https?://', ''
    $normalized = $normalized.TrimEnd('/')

    if ($normalized -match '[\?#]') {
        throw "Provide only the domain (and optional subpath), without query parameters or #hash: '$cleaned'"
    }

    $slashIndex = $normalized.IndexOf('/')
    if ($slashIndex -ge 0) {
        $hostPart = $normalized.Substring(0, $slashIndex).ToLowerInvariant()
        $pathPart = $normalized.Substring($slashIndex)
        $pathPart = ($pathPart -replace '/{2,}', '/').TrimEnd('/') + '/'
    } else {
        $hostPart = $normalized.ToLowerInvariant()
        $pathPart = '/'
    }

    if ($hostPart -notmatch '^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$') {
        throw "Invalid domain hostname: '$hostPart'. Example: greetings.$OrgRootDomain"
    }

    if ($hostPart -match '\.workers\.dev$' -or $hostPart -match '\.pages\.dev$') {
        throw "Please enter the real organization domain (e.g., greetings.$OrgRootDomain), not a temporary workers.dev/pages.dev preview host."
    }

    $canonicalUrl = "https://$hostPart$pathPart"
    $ogImageUrl = "${canonicalUrl}envelope-preview.jpg"

    $labels = $hostPart.Split('.')
    $isApexOrWww = ($hostPart -eq $OrgRootDomain) -or ($hostPart -eq "www.$OrgRootDomain") -or ($labels.Count -le 2)

    $dnsZone = $OrgRootDomain
    $dnsHostLabel = "@"
    if ($hostPart -eq $OrgRootDomain) {
        $dnsHostLabel = "@"
    } elseif ($hostPart.EndsWith(".$OrgRootDomain")) {
        $dnsHostLabel = $hostPart.Substring(0, $hostPart.Length - $OrgRootDomain.Length - 1)
    } elseif ($labels.Count -ge 3) {
        $dnsHostLabel = ($labels[0..($labels.Count - 3)] -join '.')
        $dnsZone = ($labels[($labels.Count - 2)..($labels.Count - 1)] -join '.')
    } else {
        $dnsZone = $hostPart
        $dnsHostLabel = "@"
    }

    return [PSCustomObject]@{
        HostName     = $hostPart
        BasePath     = $pathPart
        CanonicalUrl = $canonicalUrl
        OgImageUrl   = $ogImageUrl
        IsSubpath    = ($pathPart -ne '/')
        IsApexOrWww  = $isApexOrWww
        DnsHostLabel = $dnsHostLabel
        DnsZone      = $dnsZone
    }
}

function Build-WranglerJsonc([PSCustomObject]$Target, [string]$WorkerName) {
    if (-not $Target.IsSubpath) {
        return @"
{
  // Cloudflare Workers Static Assets configuration for Ann & Associates
  // Deploys ONLY ./public so handover docs and scripts are never served publicly.
  "name": "$WorkerName",
  "compatibility_date": "2026-01-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": {
    "directory": "./public"
  },
  "routes": [
    {
      "pattern": "$($Target.HostName)",
      "custom_domain": true
    }
  ]
}
"@
    } else {
        $routePattern = "$($Target.HostName)$($Target.BasePath)*"
        return @"
{
  // Cloudflare Workers Static Assets configuration for Ann & Associates
  // NOTE: Subpath deployments ($($Target.BasePath)) are usually uploaded to your
  // existing web server under that folder. If routing via Cloudflare Workers instead,
  // ensure $($Target.HostName) is active on Cloudflare DNS.
  "name": "$WorkerName",
  "compatibility_date": "2026-01-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": {
    "directory": "./public"
  },
  "routes": [
    {
      "pattern": "$routePattern",
      "zone_name": "$($Target.DnsZone)"
    }
  ]
}
"@
    }
}

function Build-DnsSetupSheet([PSCustomObject]$Target, [string]$OrgName, [string]$PagesProj, [string]$UpdatedUtc) {
    $sampleEncoded = "$($Target.CanonicalUrl)?km=%E1%9E%9B%E1%9F%84%E1%9E%80%20%E1%9E%9F%E1%9E%BB%E1%9E%81%20%E1%9E%85%E1%9E%93%E1%9F%92%E1%9E%91%E1%9F%92%E1%9E%9A%E1%9E%B6&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates"
    $pagesTarget = "$PagesProj.pages.dev"

    if (-not $Target.IsSubpath) {
        $dnsBlock = @"
================================================================================
OPTION A (RECOMMENDED): CLOUDFLARE PAGES + EXTERNAL OR CLOUDFLARE DNS
================================================================================
Works even when $($Target.DnsZone) DNS stays on GoDaddy, Namecheap, or another
registrar. Zero impact on main website ($($Target.DnsZone)) or email (MX/SPF/DKIM/DMARC).

1. In the organization's Cloudflare account -> Workers & Pages -> Create -> Pages:
   - Connect the organization's Git repository (branch: org-domain-ready)
     OR drag-and-drop ONLY the 'public/' folder using Direct Upload.
   - Project name           : $PagesProj
   - Framework preset       : None
   - Build command          : (leave empty)
   - Build output directory : public
2. Open the Pages project -> Custom domains -> Set up a custom domain:
   - Enter                  : $($Target.HostName)
3. Add this SINGLE DNS record in $($Target.DnsZone)'s DNS manager:

   Type   : CNAME
   Name   : $($Target.DnsHostLabel)
   Target : $pagesTarget
   TTL    : Auto (or 3600)

   * Do NOT touch existing @, www, MX, TXT (SPF/DMARC), or _domainkey records.
   * Cloudflare automatically provisions a free HTTPS certificate once CNAME resolves.

================================================================================
OPTION B: CLOUDFLARE WORKERS CUSTOM DOMAIN (IF DNS IS ALREADY ON CLOUDFLARE)
================================================================================
If $($Target.DnsZone) nameservers are already managed inside the organization's
Cloudflare account, wrangler.jsonc is pre-configured for:
   - Custom Domain : $($Target.HostName)
   - Public Folder : ./public (internal docs/scripts are excluded)
   - workers.dev   : disabled (isolated strictly to the org domain)

Deploy command (from inside digital_envelope/):
   npx wrangler deploy

================================================================================
OPTION C: EXISTING WEB HOSTING / CPANEL / APACHE / NGINX
================================================================================
1. Create subdomain '$($Target.HostName)' in cPanel/hosting panel with HTTPS (SSL).
2. Upload ONLY the files inside 'public/' to that subdomain's document root:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Copy 'deploy/apache.htaccess' into the subdomain root and rename it to '.htaccess'
   (or apply 'deploy/nginx-snippet.conf' if using Nginx).
"@
    } else {
        $dnsBlock = @"
================================================================================
SUBPATH DEPLOYMENT ON EXISTING WEB SERVER ($($Target.CanonicalUrl))
================================================================================
No new DNS records are required because this uses existing host '$($Target.HostName)'.

1. On the existing web server for $($Target.HostName), create folder:
   $($Target.BasePath)
2. Upload ONLY the files inside 'public/' into that folder:
   - index.html
   - annlogo.png
   - envelope-preview.jpg
   - robots.txt
3. Optional Apache security headers:
   Copy 'deploy/apache.htaccess' into that folder and rename it to '.htaccess'.
   (Or include 'deploy/nginx-snippet.conf' for Nginx.)
"@
    }

    return @"
================================================================================
  $OrgName - DIGITAL ENVELOPE DNS & DEPLOYMENT SHEET
================================================================================
  Generated (UTC)  : $UpdatedUtc
  Production URL   : $($Target.CanonicalUrl)
  OG Preview Image : $($Target.OgImageUrl)
  Isolated Scope   : Subdomain/Path only (Main corporate site & email DNS untouched)
  Public Web Root  : ./public/  (Upload/Publish ONLY this folder)

$dnsBlock

================================================================================
POST-DEPLOY VERIFICATION & LINK PREVIEW CACHE REFRESH
================================================================================
1. Run automated live check:
   - Mac / Linux : bash scripts/verify_live_domain.sh
   - Windows     : .\scripts\verify_live_domain.ps1

2. Refresh Telegram link preview cache (shows luxury emerald & gold envelope):
   - Open Telegram -> chat with @WebpageBot
   - Send: $($Target.CanonicalUrl)

3. Refresh Facebook / Messenger link preview cache:
   - Open https://developers.facebook.com/tools/debug/
   - Paste $($Target.CanonicalUrl) -> Click "Debug" -> "Scrape Again"

4. Sample personalized client link (copy to test on mobile):
   $sampleEncoded
"@
}

# --- Main Flow ---
if (-not (Test-Path $ConfigPath)) {
    throw "Missing config file: $ConfigPath"
}
if (-not (Test-Path $IndexPath)) {
    throw "Missing public/index.html: $IndexPath"
}

$config = Read-Utf8Text $ConfigPath | ConvertFrom-Json
Assert-BranchIsolation -RootDir $ProjectRoot -IsolatedBranch $config.isolatedPreviewBranch -IsolatedUrl $config.isolatedPreviewUrl

$orgRoot = [string]$config.rootDomain
$pagesProject = if (-not [string]::IsNullOrWhiteSpace($PagesProject)) { $PagesProject.Trim() } else { [string]$config.cloudflarePagesProject }
$workerName = [string]$config.cloudflareWorkerName
$interactive = [string]::IsNullOrWhiteSpace($Domain)

if ($interactive) {
    Write-Host ""
    Write-Host "Current configured URL : $($config.activeUrl)" -ForegroundColor Cyan
    Write-Host "Isolated preview (main): $($config.isolatedPreviewUrl)  [UNTOUCHED]" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "Choose the organization domain to apply (prepared recommendations):" -ForegroundColor White
    Write-Host ""
    foreach ($choice in $config.recommendedChoices) {
        $badgeText = "[$($choice.badge)]"
        $color = if ($choice.badge -eq "Recommended") { "Green" } else { "Yellow" }
        Write-Host ("  [{0}] {1,-32} {2}" -f $choice.id, $choice.domain, $badgeText) -ForegroundColor $color
        Write-Host ("      {0}" -f $choice.summary) -ForegroundColor Gray
    }
    Write-Host "  [5] Custom domain or subpath         [Custom]" -ForegroundColor Cyan
    Write-Host "      e.g. wish.$orgRoot  OR  $orgRoot/newyear2027" -ForegroundColor Gray
    Write-Host ""

    while ([string]::IsNullOrWhiteSpace($Domain)) {
        $selection = (Read-Host "Enter choice (1-5) [default: 1]").Trim()
        if ([string]::IsNullOrWhiteSpace($selection)) {
            $selection = "1"
        }
        $matched = $config.recommendedChoices | Where-Object { "$($_.id)" -eq $selection } | Select-Object -First 1
        if ($matched) {
            $Domain = [string]$matched.domain
        } elseif ($selection -eq "5") {
            $custom = (Read-Host "Enter organization domain or subpath (e.g. greetings.$orgRoot)").Trim()
            if (-not [string]::IsNullOrWhiteSpace($custom)) {
                $Domain = $custom
            }
        } else {
            Write-Host "Please enter 1, 2, 3, 4, or 5." -ForegroundColor Yellow
        }
    }
}

$target = Parse-TargetDomain -RawInput $Domain -OrgRootDomain $orgRoot

if ($target.IsApexOrWww -and -not $target.IsSubpath -and -not $ForceMainDomain) {
    Write-Host ""
    Write-Host "[WARNING] MAIN DOMAIN ISOLATION CHECK" -ForegroundColor Yellow
    Write-Host "You entered '$($target.HostName)' without a subpath." -ForegroundColor Yellow
    Write-Host "Pointing the main corporate domain directly to the digital envelope can disrupt" -ForegroundColor Yellow
    Write-Host "the firm's main website or email DNS records (MX/SPF/DKIM/DMARC)." -ForegroundColor Yellow
    Write-Host "Recommended isolated alternative: greetings.$orgRoot  OR  $orgRoot/newyear2027" -ForegroundColor Green
    Write-Host ""
    if ($interactive) {
        $confirm = (Read-Host "Type YES to continue with '$($target.HostName)', or press Enter to abort").Trim()
        if ($confirm -ne "YES") {
            Write-Host "Aborted safely. Re-run and choose an isolated subdomain." -ForegroundColor Cyan
            exit 2
        }
    } else {
        Write-Host "Aborted safely. Use an isolated subdomain (e.g. greetings.$orgRoot) or pass -ForceMainDomain." -ForegroundColor Red
        exit 2
    }
}

$timestampUtc = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

# 1. Update public/index.html
$htmlBefore = Read-Utf8Text $IndexPath
$htmlAfter = $htmlBefore
$htmlAfter = [regex]::Replace($htmlAfter, '(<link\s+rel="canonical"\s+href=")[^"]*(")', "`${1}$($target.CanonicalUrl)`${2}")
$htmlAfter = [regex]::Replace($htmlAfter, '(<meta\s+property="og:url"\s+content=")[^"]*(")', "`${1}$($target.CanonicalUrl)`${2}")
$htmlAfter = [regex]::Replace($htmlAfter, '(<meta\s+property="og:image"\s+content=")[^"]*(")', "`${1}$($target.OgImageUrl)`${2}")
$htmlAfter = [regex]::Replace($htmlAfter, '(<meta\s+name="twitter:image"\s+content=")[^"]*(")', "`${1}$($target.OgImageUrl)`${2}")

foreach ($expected in @($target.CanonicalUrl, $target.OgImageUrl)) {
    if (-not $htmlAfter.Contains($expected)) {
        throw "Verification failed: expected '$expected' in public/index.html after substitution."
    }
}

# 2. Build wrangler.jsonc
$wranglerAfter = Build-WranglerJsonc -Target $target -WorkerName $workerName

# 3. Build deploy/DNS_SETUP_SHEET.txt
$dnsSheetAfter = Build-DnsSetupSheet -Target $target -OrgName $config.organization -PagesProj $pagesProject -UpdatedUtc $timestampUtc

# 4. Update org-domain.config.json
$config.activeDomain = $target.HostName
$config.activeBasePath = $target.BasePath
$config.activeUrl = $target.CanonicalUrl
$config.cloudflarePagesProject = $pagesProject
$config.lastUpdatedUtc = $timestampUtc
$configAfter = (($config | ConvertTo-Json -Depth 10) -replace '\\u0026', '&') + "`n"

# 5. Update README.md (active configured URL + example link only)
$readmeAfter = $null
if (Test-Path $ReadmePath) {
    $readmeBefore = Read-Utf8Text $ReadmePath
    $readmeAfter = [regex]::Replace($readmeBefore, '(\*\*Active Organization URL:\*\*\s*`)[^`]*(`)', "`${1}$($target.CanonicalUrl)`${2}")
    $readmeAfter = [regex]::Replace($readmeAfter, 'https://[^\s`"]+/\?km=', "$($target.CanonicalUrl)?km=")
}

if ($DryRun) {
    Write-Host ""
    Write-Host "[DRY RUN] No files were modified. Planned configuration:" -ForegroundColor Yellow
    Write-Host "  Production URL   : $($target.CanonicalUrl)"
    Write-Host "  OG Preview Image : $($target.OgImageUrl)"
    Write-Host "  DNS Record       : CNAME $($target.DnsHostLabel) -> $pagesProject.pages.dev"
    Write-Host "  Files to update  : public/index.html, wrangler.jsonc, deploy/DNS_SETUP_SHEET.txt, org-domain.config.json, README.md"
    exit 0
}

Write-Utf8Text $IndexPath $htmlAfter
Write-Utf8Text $WranglerPath $wranglerAfter
Write-Utf8Text $DnsSheetPath $dnsSheetAfter
Write-Utf8Text $ConfigPath $configAfter
if ($null -ne $readmeAfter) {
    Write-Utf8Text $ReadmePath $readmeAfter
}

Write-Host ""
Write-Host "========================================================================" -ForegroundColor Green
Write-Host "  ORGANIZATION DOMAIN CONFIGURED SUCCESSFULLY" -ForegroundColor Green
Write-Host "========================================================================" -ForegroundColor Green
Write-Host "  Production URL   : $($target.CanonicalUrl)" -ForegroundColor White
Write-Host "  OG Preview Image : $($target.OgImageUrl)" -ForegroundColor White
Write-Host "  Public Folder    : digital_envelope\public\" -ForegroundColor White
Write-Host "  Branch Isolation : 'main' ($($config.isolatedPreviewUrl)) remains UNTOUCHED" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Updated files:" -ForegroundColor Cyan
Write-Host "  - public/index.html"
Write-Host "  - wrangler.jsonc"
Write-Host "  - deploy/DNS_SETUP_SHEET.txt"
Write-Host "  - org-domain.config.json"
if ($null -ne $readmeAfter) {
    Write-Host "  - README.md"
}
Write-Host ""
if (-not $target.IsSubpath) {
    Write-Host "Quick DNS Record (Cloudflare Pages - Recommended):" -ForegroundColor Yellow
    Write-Host "  Type: CNAME  |  Name: $($target.DnsHostLabel)  |  Target: $pagesProject.pages.dev" -ForegroundColor White
} else {
    Write-Host "Quick Subpath Upload:" -ForegroundColor Yellow
    Write-Host "  Upload contents of 'public/' to $($target.HostName)$($target.BasePath)" -ForegroundColor White
}
Write-Host ""
Write-Host "Full copy-paste instructions saved to: deploy\DNS_SETUP_SHEET.txt" -ForegroundColor Cyan
Write-Host "After deploying, verify live with:     .\scripts\verify_live_domain.ps1" -ForegroundColor Cyan
