# Prepare extra game clients for local three-client acceptance testing.
#
# Layout (matches the dual_b client created earlier):
#   <game>\hl.exe                 client A (original engine mutex)
#   <game>\dual_b\hl.exe          client B (mutex letter X)
#   <game>\dual_c\hl.exe          client C (mutex letter Y)
#   <game>\esf_b, <game>\esf_c    junctions to <game>\esf (-game esf_b / esf_c)
#
# dual_<slot> gets: junctions for every sub folder, hardlinks for every file,
# and its own hl.exe copy with 1 letter of the UTF-16 engine mutex changed.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-multi-client.ps1
#        [-Source <game folder>] [-Slots b,c]

param(
  [string]$Source = '',
  [string[]]$Slots = @('b', 'c')
)

$ErrorActionPreference = 'Stop'

if (-not $Source) {
  $candidate = Get-ChildItem 'G:\FCX1' -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'FCX*' } | Select-Object -First 1
  if (-not $candidate) { throw 'game folder not found, pass -Source <path>' }
  $Source = $candidate.FullName
}
if (-not (Test-Path -LiteralPath $Source)) { throw "source game folder not found: $Source" }
$Source = (Resolve-Path -LiteralPath $Source).Path
$mutex = 'TurboLauncherMutex'
$latin1 = [Text.Encoding]::GetEncoding(28591)

function Find-Bytes([byte[]]$data, [byte[]]$needle) {
  $dataText = $latin1.GetString($data)
  $needleText = [string]::Join('', [char[]]$needle)
  return $dataText.IndexOf($needleText, [StringComparison]::Ordinal)
}

function Set-MutexName([string]$exePath, [string]$newName, [string]$oldName = '', [switch]$Ascii) {
  if (-not $oldName) { $oldName = $mutex }
  $bytes = [IO.File]::ReadAllBytes($exePath)
  if ($Ascii) {
    $oldBytes = $latin1.GetBytes($oldName)
    $newBytes = $latin1.GetBytes($newName)
  } else {
    $oldBytes = [Text.Encoding]::Unicode.GetBytes($oldName)
    $newBytes = [Text.Encoding]::Unicode.GetBytes($newName)
  }
  $idx = Find-Bytes $bytes $oldBytes
  if ($idx -lt 0) {
    if ((Find-Bytes $bytes $newBytes) -ge 0) { return 'already-patched' }
    throw "mutex string not found: $exePath ($oldName)"
  }
  if ($newBytes.Length -ne $oldBytes.Length) { throw 'mutex names must be equal length' }
  for ($i = 0; $i -lt $newBytes.Length; $i++) { $bytes[$idx + $i] = $newBytes[$i] }
  [IO.File]::WriteAllBytes($exePath, $bytes)
  return "patched@$idx"
}

$Slots = @($Slots | ForEach-Object { $_ -split ',' } | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim().ToLower() })

foreach ($slot in $Slots) {
  $esfDir = Join-Path $Source 'esf'
  $esfLink = Join-Path $Source ('esf_' + $slot)
  $target = Join-Path $Source ('dual_' + $slot)

  if (Test-Path -LiteralPath $esfLink) {
    $item = Get-Item -LiteralPath $esfLink -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      cmd /c rmdir "$esfLink" | Out-Null
      Write-Host "[unlink] esf_$slot was a junction"
    }
  }
  if (-not (Test-Path -LiteralPath $esfLink)) {
    # real mod dir: share big folders by junction, keep config files private to this slot
    New-Item -ItemType Directory -Path $esfLink | Out-Null
    Write-Host "[create] esf_$slot"
  }
  Get-ChildItem -LiteralPath $esfDir -Directory -Force | Where-Object { $_.Name -notin @('logs', 'downloads') } | ForEach-Object {
    $link = Join-Path $esfLink $_.Name
    if (-not (Test-Path -LiteralPath $link)) {
      New-Item -ItemType Junction -Path $link -Target $_.FullName | Out-Null
    }
  }
  Get-ChildItem -LiteralPath $esfDir -File -Force | ForEach-Object {
    $dest = Join-Path $esfLink $_.Name
    if (-not (Test-Path -LiteralPath $dest)) { Copy-Item -LiteralPath $_.FullName -Destination $dest }
  }
  foreach ($privateDir in @('logs', 'downloads')) {
    $dest = Join-Path $esfLink $privateDir
    if (-not (Test-Path -LiteralPath $dest)) { New-Item -ItemType Directory -Path $dest | Out-Null }
  }
  if (-not (Test-Path -LiteralPath $target)) {
    New-Item -ItemType Directory -Path $target | Out-Null
    Write-Host "[create] dual_$slot"
  }

  Get-ChildItem -LiteralPath $Source -Directory -Force | Where-Object {
    $_.Name -notlike 'dual_*' -and $_.Name -notlike 'esf_*' -and $_.Name -ne 'esf'
  } | ForEach-Object {
    $link = Join-Path $target $_.Name
    if (-not (Test-Path -LiteralPath $link)) {
      New-Item -ItemType Junction -Path $link -Target $_.FullName | Out-Null
      Write-Host "  [junction] $($_.Name)"
    }
  }

  Get-ChildItem -LiteralPath $Source -File -Force | Where-Object { $_.Name -notin @('hl.exe', 'no_hl.exe') } | ForEach-Object {
    $dest = Join-Path $target $_.Name
    if (-not (Test-Path -LiteralPath $dest)) {
      New-Item -ItemType HardLink -Path $dest -Target $_.FullName | Out-Null
    }
  }

  # -game esf_<slot> is resolved relative to hl.exe, so keep the mod junction inside dual_<slot> too
  $innerEsf = Join-Path $target ('esf_' + $slot)
  if (Test-Path -LiteralPath $innerEsf) {
    $inner = Get-Item -LiteralPath $innerEsf -Force
    if ($inner.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      cmd /c rmdir "$innerEsf" | Out-Null
      Write-Host "  [unlink] esf_$slot (inner)"
    }
  }
  if (-not (Test-Path -LiteralPath $innerEsf)) {
    New-Item -ItemType Junction -Path $innerEsf -Target $esfLink | Out-Null
    Write-Host "  [junction] esf_$slot (inner)"
  }

  $hlSrc = Join-Path $Source 'hl.exe'
  $hlDst = Join-Path $target 'hl.exe'
  if (-not (Test-Path -LiteralPath $hlDst)) { Copy-Item -LiteralPath $hlSrc -Destination $hlDst }
  $mutexLetter = @{ 'b' = 'X'; 'c' = 'Y' }[$slot]
  if (-not $mutexLetter) { $mutexLetter = $slot.Substring(0, 1).ToUpper() }
  $patched = Set-MutexName $hlDst ('Turbo' + $mutexLetter + 'auncherMutex')
  Write-Host "  [mutex] $slot -> $patched"

  # no_hl.exe is the real GoldSrc launcher and owns ValveHalfLifeLauncherMutex
  $noHlSrc = Join-Path $Source 'no_hl.exe'
  $noHlDst = Join-Path $target 'no_hl.exe'
  if (Test-Path -LiteralPath $noHlSrc) {
    $destItem = Get-Item -LiteralPath $noHlDst -Force -ErrorAction SilentlyContinue
    if ($destItem -and ($destItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0 -and
        (fsutil hardlink list "$noHlDst" | Measure-Object).Count -gt 1) {
      Remove-Item -LiteralPath $noHlDst -Force
      $destItem = $null
    }
    if (-not $destItem) { Copy-Item -LiteralPath $noHlSrc -Destination $noHlDst -Force }
    try {
      $patchedNoHl = Set-MutexName $noHlDst ('ValveHalfLife' + $mutexLetter + 'auncherMutex') 'ValveHalfLifeLauncherMutex' -Ascii
    } catch {
      $patchedNoHl = 'skip: ' + $_.Exception.Message
    }
    Write-Host "  [mutex-no_hl] $slot -> $patchedNoHl"
  }

  try {
    Add-MpPreference -ExclusionPath $target -ErrorAction Stop
    Write-Host "  [defender] excluded $target"
  } catch {
    Write-Host "  [defender] skip exclusion (run elevated to add): $target"
  }
}

Write-Host ''
Write-Host 'client folders ready. next: scripts\dev-3client.cmd'
