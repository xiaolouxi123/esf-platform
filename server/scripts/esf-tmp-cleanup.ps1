<#
.SYNOPSIS
  Remove stale files from the ESF scratch directories.

.DESCRIPTION
  The ESFTmpCleanup scheduled task used to run a script that no longer exists
  (C:\esf\tmp\bl-retry.cjs) and it could only run in an interactive session, so
  it had been failing since 2026-12-10. This script replaces it.

  It only ever touches the two scratch directories below and only files that
  have not been touched for MaxAgeDays. Nothing under C:\esf\server, C:\esf\src,
  C:\esf\mysql-data, C:\esf\backups, C:\esf\updates or C:\esf\tools is read
  or deleted.

.PARAMETER MaxAgeDays
  Files older than this are removed. Default 7.

.PARAMETER Roots
  Directories to clean. Default C:\esf\tmp and C:\esf\_tmp.

.PARAMETER LogPath
  Where the run summary is appended. Default C:\esf\logs\tmp-cleanup.log.
#>
[CmdletBinding()]
param(
  [int]$MaxAgeDays = 7,
  [string[]]$Roots = @('C:\esf\tmp', 'C:\esf\_tmp'),
  [string]$LogPath = 'C:\esf\logs\tmp-cleanup.log'
)

if ($MaxAgeDays -lt 1) { throw 'MaxAgeDays must be >= 1' }

$ErrorActionPreference = 'SilentlyContinue'
$cutoff = (Get-Date).AddDays(-$MaxAgeDays)
$removed = 0
$bytes = [int64]0
$failed = 0

foreach ($root in $Roots) {
  if (-not (Test-Path -LiteralPath $root)) { continue }
  $files = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue)
  foreach ($f in $files) {
    if ($f.LastWriteTime -ge $cutoff) { continue }
    $len = $f.Length
    try {
      Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
      $removed++
      $bytes += $len
    } catch {
      $failed++
    }
  }
}

$summary = '[{0}] removed={1} failed={2} bytes={3} maxAgeDays={4}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $removed, $failed, $bytes, $MaxAgeDays
try {
  Add-Content -LiteralPath $LogPath -Value $summary -Encoding ASCII
} catch {
  # logging must never fail the task
}
Write-Output $summary
exit 0
