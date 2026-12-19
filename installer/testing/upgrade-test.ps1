# SPDX-License-Identifier: AGPL-3.0-or-later
# Upgrade test, run in the interactive tester session by 03-upgrade-test.py (Add-AppxPackage
# refuses the SYSTEM account the guest agent runs as). Installs the old MSIX, seeds fictional
# data through the API, upgrades to the new MSIX and checks the data and the PostgreSQL data
# directory. The seed and the snapshot mirror seed-upgrade-data.sh and snapshot-data.sh, which
# the Linux upgrade test in build-installer.yml uses: keep them in step.
param(
  [Parameter(Mandatory)] [string] $OldMsix,
  [Parameter(Mandatory)] [string] $NewMsix
)
$ErrorActionPreference = 'Stop'
$dir = Split-Path $OldMsix
$log = "$dir\result.txt"
$api = 'http://127.0.0.1:14943'
$aumid = 'shell:AppsFolder\PIEManager.PIEManager_9h5hzpm8nc7w0!App'
$data = "$env:USERPROFILE\PieManager"

function L($m) { "$(Get-Date -Format HH:mm:ss) $m" | Add-Content $log }
function Post($path, $body) {
  Invoke-RestMethod -Method Post "$api$path" -ContentType 'application/json' -Body ($body | ConvertTo-Json -Compress -Depth 5)
}
function Get-Json($path) { (Invoke-WebRequest "$api$path" -UseBasicParsing).Content }
function PgMajor { Get-Content "$data\pgdata\PG_VERSION" }

function WaitHealth($tag, $sec) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt $sec) {
    try { if ((Invoke-RestMethod "$api/api/admin/health" -TimeoutSec 2).status -eq 'healthy') { L "$tag healthy after $([int]$clock.Elapsed.TotalSeconds)s"; return } } catch {}
    Start-Sleep 1
  }
  throw "$tag not healthy after ${sec}s"
}
function Launch($tag, $sec) { Start-Process $aumid; WaitHealth $tag $sec }
function CloseApp {
  Get-Process launcher-native -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  for ($i = 0; $i -lt 90; $i++) {
    if (-not (Get-Process launcher-native, postgres, python -ErrorAction SilentlyContinue)) { L "app closed after ${i}s"; return }
    Start-Sleep 1
  }
  throw "processes still running: $((Get-Process launcher-native, postgres, python -ErrorAction SilentlyContinue | Select-Object -Expand Name | Sort-Object -Unique) -join ',')"
}
function Install($msix) {
  Add-AppxPackage -Path $msix
  $v = (Get-AppxPackage PIEManager.PIEManager).Version
  L "installed $v from $(Split-Path $msix -Leaf)"
  return $v
}

function Seed {
  $day = { param($n) (Get-Date).AddDays(-$n).ToString('yyyy-MM-dd') }
  $portfolio = (Post '/api/portfolios/' @{ name = 'Upgrade test' }).id
  $broker = (Post '/api/brokers/' @{ name = 'Test broker'; portfolio_ids = @($portfolio) }).id
  Post '/api/products/' @{ ticker = 'LIQUIDITE.EURO'; name = 'Cash EUR'; category = 'Actif'; instrument_type = 'Cash'; currency = 'EUR' } | Out-Null
  Post '/api/products/' @{ ticker = 'FRAIS.COURTAGE.EUR'; name = 'Brokerage fee EUR'; category = 'Frais'; fee_type = 'Courtage'; currency = 'EUR' } | Out-Null
  Post '/api/products/' @{ ticker = 'TEST.ETF'; name = 'Test world ETF'; category = 'Actif'; instrument_type = 'ETF'; currency = 'EUR' } | Out-Null
  Post '/api/prices/' @{ ticker = 'TEST.ETF'; date = (& $day 0); price = 112.5; currency = 'EUR' } | Out-Null
  $common = @{ portfolio_id = $portfolio; account_id = $broker; type = 'Actif'; currency = 'EUR'; exchange_rate = 1.0 }
  foreach ($t in @(
      @{ date = (& $day 60); operation = 'Achat'; ticker = 'LIQUIDITE.EURO'; quantity = 5000; unit_price = 1.0 },
      @{ date = (& $day 45); operation = 'Achat'; ticker = 'TEST.ETF'; quantity = -20; unit_price = 100.25; fees = @(@{ ticker = 'FRAIS.COURTAGE.EUR'; amount = 2.5 }) },
      @{ date = (& $day 10); operation = 'Vente'; ticker = 'TEST.ETF'; quantity = 5; unit_price = 108.75; fees = @(@{ ticker = 'FRAIS.COURTAGE.EUR'; amount = 1.5 }) })) {
    Post '/api/transactions/' ($common + $t) | Out-Null
  }
  Post '/api/portfolios/demo' @{} | Out-Null
}

function Snapshot($tag) {
  $portfolios = Get-Json '/api/portfolios/'
  $parts = @("portfolios=$portfolios", "brokers=$(Get-Json '/api/brokers/')", "products=$(Get-Json '/api/products/')")
  $count = 0
  # Windows PowerShell 5.1 emits a JSON array as one object: unroll it.
  foreach ($p in (ConvertFrom-Json $portfolios | ForEach-Object { $_ })) {
    $tx = Get-Json "/api/transactions/?portfolio_id=$($p.id)"
    $parts += "transactions[$($p.id)]=$tx"
    $count += @(ConvertFrom-Json $tx | ForEach-Object { $_ }).Count
  }
  ($parts -join "`n") | Set-Content "$dir\snap-$tag.txt"
  L "$tag : $count transactions, version $((Invoke-RestMethod "$api/api/admin/version").version), PostgreSQL $(PgMajor)"
  if ($count -eq 0) { throw "no transaction in the $tag snapshot" }
}
function Same($a, $b) { (Get-Content "$dir\snap-$a.txt" -Raw) -eq (Get-Content "$dir\snap-$b.txt" -Raw) }
function Check($label, $ok) {
  L "$label : $(if ($ok) { 'ok' } else { 'FAILED' })"
  if (-not $ok) { throw "check failed: $label" }
}

try {
  L 'START'
  $old = Install $OldMsix
  # Releases up to 1.10.0 gave the backend 30s to answer, which a cold first start can exceed
  # (healthTimeout in orchestrator.go). Only the old version gets a second try: the new one
  # must start first time.
  try { Launch 'old' 300 } catch { L "old: $($_.Exception.Message), relaunching once"; CloseApp; Launch 'old' 300 }
  Seed
  Start-Sleep 5
  Snapshot 'before'
  $oldMajor = PgMajor
  CloseApp

  $new = Install $NewMsix
  if ($new -eq $old) { throw "the upgrade did not install (still $new)" }
  Launch 'new' 900
  Snapshot 'after'
  Check 'data identical after the upgrade' (Same 'before' 'after')
  $newMajor = PgMajor
  if ($newMajor -ne $oldMajor) {
    $logs = "$data\logs\pg-migration"
    Check "PostgreSQL $oldMajor -> ${newMajor}: pgdata-pg$oldMajor kept" (Test-Path "$data\pgdata-pg$oldMajor\PG_VERSION")
    Check 'no pgdata-new, marker or staged old binaries left' (-not ((Test-Path "$data\pgdata-new") -or (Test-Path "$data\pgdata-new.verified") -or (Test-Path "$data\pgsql$oldMajor")))
    Check "dump kept: $((Get-ChildItem "$data\backups" -Filter 'pre-pg*.dump' | ForEach-Object { "$($_.Name) $($_.Length)" }) -join '; ')" (@(Get-ChildItem "$data\backups" -Filter 'pre-pg*.dump').Count -gt 0)
    Check 'table fingerprints identical' ((Get-Content "$logs\pg$oldMajor\fingerprint.txt" -Raw) -eq (Get-Content "$logs\pg$newMajor\fingerprint.txt" -Raw))
  }
  Check 'PgQueuer worker running' (@(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'pgq' }).Count -gt 0)
  CloseApp

  Launch 'relaunch' 300
  Snapshot 'relaunch'
  Check 'data identical after a relaunch' (Same 'after' 'relaunch')
  CloseApp
} catch {
  L "FAILED: $($_.Exception.Message)"
}
L 'DONE'
