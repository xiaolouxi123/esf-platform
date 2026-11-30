# Start three launcher instances for local multi-client acceptance testing.
#
# Each instance gets its own userData (esf-launcher-test-a|b|c), its own client
# port (27021/27022/27023) and its own game folder (A: original, B: dual_b, C: dual_c).
# Accounts must be different, otherwise the platform sees the same user twice.
#
# Usage: scripts\dev-3client.cmd [-ApiBase http://127.0.0.1:3000] [-NoVite]

param(
  [string]$Source = '',
  [string]$ApiBase = 'http://127.0.0.1:3000',
  [int[]]$Ports = @(9331, 9332, 9333),
  [switch]$NoVite
)

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'esf-launcher'
if (-not (Test-Path (Join-Path $app 'package.json'))) { $app = $repo }
$electron = Join-Path $app 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) { throw "electron not found: $electron (run npm install first)" }

if (-not $Source) {
  $candidate = Get-ChildItem 'G:\FCX1' -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'FCX*' } | Select-Object -First 1
  if (-not $candidate) { throw 'game folder not found, pass -Source <path>' }
  $Source = $candidate.FullName
}

$game = @{
  a = @{ hl = Join-Path $Source 'hl.exe'; esf = Join-Path $Source 'esf' }
  b = @{ hl = Join-Path $Source 'dual_b\hl.exe'; esf = Join-Path $Source 'esf_b' }
  c = @{ hl = Join-Path $Source 'dual_c\hl.exe'; esf = Join-Path $Source 'esf_c' }
}

foreach ($slot in 'a', 'b', 'c') {
  if (-not (Test-Path -LiteralPath $game[$slot].hl)) {
    throw "missing client $slot exe: $($game[$slot].hl) (run scripts\setup-multi-client.ps1)"
  }
  if (-not (Test-Path -LiteralPath $game[$slot].esf)) {
    throw "missing client $slot mod dir: $($game[$slot].esf)"
  }
}

if (-not $NoVite) {
  $viteUp = $false
  try {
    Invoke-WebRequest 'http://localhost:5173' -UseBasicParsing -TimeoutSec 2 | Out-Null
    $viteUp = $true
  } catch { }
  if (-not $viteUp) {
    Write-Host '[vite] starting on 5173 ...'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npx vite' -WorkingDirectory $app -WindowStyle Minimized
    for ($i = 0; $i -lt 40; $i++) {
      Start-Sleep -Milliseconds 750
      try {
        Invoke-WebRequest 'http://localhost:5173' -UseBasicParsing -TimeoutSec 2 | Out-Null
        $viteUp = $true
        break
      } catch { }
    }
  }
  if (-not $viteUp) { throw 'vite did not start on 5173' }
}

Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$i = 0
foreach ($slot in 'a', 'b', 'c') {
  $launchArgs = @(
    "--remote-debugging-port=$($Ports[$i])",
    '.',
    '--test-profile',
    "--instance=$slot",
    "--game-root=$Source",
    "--api-base=$ApiBase"
  )
  Start-Process -FilePath $electron -ArgumentList $launchArgs -WorkingDirectory $app | Out-Null
  Write-Host "[start] instance=$slot devtools=$($Ports[$i]) hl=$($game[$slot].hl)"
  $i += 1
  Start-Sleep -Milliseconds 1200
}

Write-Host ''
Write-Host 'three launchers started. log in with three DIFFERENT accounts.'
Write-Host 'game ports: A 27021 / B 27022 / C 27023 (assigned automatically).'
