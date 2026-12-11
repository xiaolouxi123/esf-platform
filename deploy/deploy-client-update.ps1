#requires -Version 5.1
<#
  Client update deploy to 119.29.82.217 (operator side; runs on the release box, NOT on 217).
  ASCII only on purpose (PS 5.1 reads UTF-8 as ANSI).

  Scope: CLIENT ONLY.
    - copies the three release assets (installer, .blockmap, latest.yml) into C:\esf\updates and
      keeps every older file that is already there (the old blockmaps are what makes a
      differential update possible for players who are still on an older build)
    - updates LATEST_VERSION / DOWNLOAD_URL / RELEASE_NOTES in C:\esf\server\.env
    - writes the four platform_settings rows that /api/config serves
      (release_latest_version, release_notes, release_download_url, notice)
    - restarts the API (ESFAPIWatch is disabled for the stop and re-enabled afterwards)
    - verifies from the public side (latest.yml bytes, no-cache, HEAD 200, Range 206, /api/config)
  It does NOT rebuild, upload or migrate the server bundle, and touches nothing under
  C:\esf\server except .env.

  Flow: PRECHECK -> BACKUP -> ASSETS -> ENV -> SETTINGS -> STOP -> START -> VERIFY

  Credential: same mechanism as deploy\deploy-server-bundle.ps1 - Windows Credential Manager
  entry "esf-deploy-217" read through CredRead (advapi32), generic or domain-password type.
  The script never prompts, never reads a plaintext password file or an environment variable,
  and never writes the password to the log, the console or any file.
  Missing credential -> explicit error, exit 2.

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-client-update.ps1 -Version 0.6.68 -NotesFile notes.txt -SelfCheck
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-client-update.ps1 -Version 0.6.68 -NotesFile notes.txt

  -SelfCheck runs the local checks only (credential, assets, latest.yml, sha512, notes).
  It opens no WinRM session and sends nothing to the host.

  NotesFile: UTF-8 text with the player-facing release notes. The whole text goes to
  platform_settings.release_notes and platform_settings.notice; the .env fallback gets the same
  text flattened to a single line so dotenv parsing cannot break.

  Log: <repo>\logs\deploy-client-update-<stamp>.log
  Note: $ErrorActionPreference stays Continue on purpose. PS 5.1 turns native stderr into a
        terminating error under Stop, so native calls merge stderr (2>&1) and are checked
        through $LASTEXITCODE; critical cmdlets use -ErrorAction Stop.
#>
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$AssetDir = '',
  [string]$NotesFile = '',
  [string]$CredentialTarget = 'esf-deploy-217',
  [string]$Computer = '119.29.82.217',
  [string]$PublicBase = 'https://119.29.82.217',
  [switch]$SelfCheck,
  [switch]$SkipRestart
)

$ErrorActionPreference = 'Continue'

if ($Version -notmatch '^[0-9]+[.][0-9]+[.][0-9]+$') { throw "-Version must be semver x.y.z, got: $Version" }

$Repo = Split-Path -Parent $PSScriptRoot
if (-not $AssetDir) { $AssetDir = Join-Path 'C:\esf-release' $Version }
$RunDir = Join-Path $Repo '.run'
$LogDir = Join-Path $Repo 'logs'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Force -Path $LogDir -ErrorAction Stop | Out-Null
New-Item -ItemType Directory -Force -Path $RunDir -ErrorAction Stop | Out-Null
$LogFile = Join-Path $LogDir "deploy-client-update-$Stamp.log"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Now-Iso { return (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') }
function Log([string]$Message) {
  $line = '[' + (Now-Iso) + '] ' + $Message
  [System.IO.File]::AppendAllText($LogFile, $line + "`r`n", $Utf8NoBom)
  Write-Host $line
}
function Stage-Start([string]$Name) { Log ("STAGE {0} START {1}" -f $Name, (Now-Iso)) }
function Stage-End([string]$Name) { Log ("STAGE {0} END {1}" -f $Name, (Now-Iso)) }

Log "client update deploy start stamp=$Stamp host=$Computer version=$Version assetDir=$AssetDir selfcheck=$([bool]$SelfCheck) skipRestart=$([bool]$SkipRestart)"

# ---------------------------------------------------------------- credential
$CredSource = @'
using System;
using System.Runtime.InteropServices;

namespace EsfDeploy {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags;
    public int Type;
    public string TargetName;
    public string Comment;
    public long LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  public static class Native {
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "CredReadW")]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern void CredFree(IntPtr cred);
  }
}
'@

function Get-DeployCredential {
  param([string]$Target, [int]$Type = 1)
  if (-not ('EsfDeploy.Native' -as [type])) { Add-Type -TypeDefinition $CredSource -Language CSharp }
  $ptr = [IntPtr]::Zero
  $found = $false
  $code = 0
  $user = ''
  $psCred = $null
  $detail = ''
  try {
    $found = [EsfDeploy.Native]::CredRead($Target, $Type, 0, [ref]$ptr)
    if (-not $found) {
      $code = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    } else {
      $c = [System.Runtime.InteropServices.Marshal]::PtrToStructure($ptr, [Type][EsfDeploy.CREDENTIAL])
      $user = $c.UserName
      if ($c.CredentialBlobSize -le 0) {
        $found = $false; $code = -1; $detail = 'the stored credential has an empty password blob'
      } elseif ($c.CredentialBlobSize % 2 -ne 0) {
        $found = $false; $code = -2; $detail = 'the stored password blob is not UTF-16; re-register it with cmdkey'
      } elseif (-not $user) {
        $found = $false; $code = -3; $detail = 'the stored credential has no user name; re-register it with /user:administrator'
      } else {
        $sec = New-Object System.Security.SecureString
        $n = [int]($c.CredentialBlobSize / 2)
        while ($n -gt 0 -and [System.Runtime.InteropServices.Marshal]::ReadInt16($c.CredentialBlob, ($n - 1) * 2) -eq 0) { $n -= 1 }
        for ($i = 0; $i -lt $n; $i++) {
          $sec.AppendChar([char][System.Runtime.InteropServices.Marshal]::ReadInt16($c.CredentialBlob, $i * 2))
        }
        $sec.MakeReadOnly()
        $psCred = New-Object System.Management.Automation.PSCredential($user, $sec)
      }
    }
  } catch {
    $found = $false; $code = -9; $detail = $_.Exception.Message
  } finally {
    if ($ptr -ne [IntPtr]::Zero) { [EsfDeploy.Native]::CredFree($ptr) }
  }
  return [pscustomobject]@{ Found = $found; ErrorCode = $code; UserName = $user; Credential = $psCred; Detail = $detail }
}

# Try both credential types and both name forms (cmdkey stores generic credentials under the
# plain or the legacy prefixed name, and domain credentials under 'Domain:target=<name>'):
#   CRED_TYPE_GENERIC (1)          : <target>, LegacyGeneric:target=<target>
#   CRED_TYPE_DOMAIN_PASSWORD (2)  : <target>, Domain:target=<target>
$credInfo = $null
$credName = $CredentialTarget
$credType = 0
foreach ($cand in @(
  @{ Name = $CredentialTarget; Type = 1 },
  @{ Name = ('LegacyGeneric:target=' + $CredentialTarget); Type = 1 },
  @{ Name = $CredentialTarget; Type = 2 },
  @{ Name = ('Domain:target=' + $CredentialTarget); Type = 2 }
)) {
  $try = Get-DeployCredential -Target $cand.Name -Type $cand.Type
  if ($try.Found) { $credInfo = $try; $credName = $cand.Name; $credType = $cand.Type; break }
  $credInfo = $try
}
if (-not $credInfo.Found -or -not $credInfo.Credential) {
  Log ("ERROR credential target={0} win32={1} detail={2}" -f $CredentialTarget, $credInfo.ErrorCode, $credInfo.Detail)
  Write-Host ''
  Write-Host ("[ERROR] No usable Windows Credential Manager entry for '{0}'." -f $CredentialTarget) -ForegroundColor Red
  Write-Host '        Tried 4 lookups: CRED_TYPE_GENERIC and CRED_TYPE_DOMAIN_PASSWORD, each under the plain name' -ForegroundColor Red
  Write-Host '        and under its prefixed form (LegacyGeneric:target= / Domain:target=).' -ForegroundColor Red
  Write-Host ("        last win32 error code: {0}" -f $credInfo.ErrorCode) -ForegroundColor Red
  if ($credInfo.Detail) { Write-Host ("        detail: {0}" -f $credInfo.Detail) -ForegroundColor Red }
  if ($credInfo.ErrorCode -eq 1168) {
    Write-Host '        win32 1168 = ERROR_NOT_FOUND: nothing is stored under that name and type.' -ForegroundColor Red
  }
  Write-Host '        This script never prompts for a password and does nothing remote. Report the code and detail' -ForegroundColor Yellow
  Write-Host '        above; do not re-register the credential blindly.' -ForegroundColor Yellow
  Write-Host ''
  exit 2
}
$cred = $credInfo.Credential
Log ("credential target={0} type={1} user={2} (password never logged)" -f $credName, $credType, $cred.UserName)

# ---------------------------------------------------------------- local assets
$ExeName = "ESF-Platform-Setup-$Version.exe"
$BlockMapName = $ExeName + '.blockmap'
$ExePath = Join-Path $AssetDir $ExeName
$BlockMapPath = Join-Path $AssetDir $BlockMapName
$LatestYmlPath = Join-Path $AssetDir 'latest.yml'
foreach ($p in @($ExePath, $BlockMapPath, $LatestYmlPath)) {
  if (-not (Test-Path $p)) { throw "asset missing: $p" }
}
$ymlBytes = [System.IO.File]::ReadAllBytes($LatestYmlPath)
$ymlText = [System.Text.Encoding]::UTF8.GetString($ymlBytes)
$ymlVersion = ([regex]::Match($ymlText, '(?m)^version:\s*(\S+)')).Groups[1].Value
$ymlSha512 = ([regex]::Match($ymlText, '(?m)^\s*sha512:\s*(\S+)')).Groups[1].Value
$ymlSize = [int64]([regex]::Match($ymlText, '(?m)^\s*size:\s*(\d+)')).Groups[1].Value
if ($ymlVersion -ne $Version) { throw "latest.yml version '$ymlVersion' does not match -Version '$Version'" }
$exeLen = (Get-Item $ExePath -ErrorAction Stop).Length
if ($exeLen -ne $ymlSize) { throw "installer size $exeLen does not match latest.yml size $ymlSize" }
$exeHashBytes = [System.Security.Cryptography.SHA512]::Create().ComputeHash([System.IO.File]::ReadAllBytes($ExePath))
$exeSha512B64 = [Convert]::ToBase64String($exeHashBytes)
$exeSha512Hex = ([System.BitConverter]::ToString($exeHashBytes)).Replace('-', '').ToLower()
if ($exeSha512B64 -ne $ymlSha512) { throw 'installer sha512 does not match latest.yml' }
$bmBytes = [System.IO.File]::ReadAllBytes($BlockMapPath)
if (-not (($bmBytes.Length -gt 2) -and ($bmBytes[0] -eq 0x1f) -and ($bmBytes[1] -eq 0x8b))) { throw 'blockmap is not gzip' }
$bmSha256 = (Get-FileHash $BlockMapPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
$ymlSha256 = (Get-FileHash $LatestYmlPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
Log ("local assets ok installer={0} size={1} sha512={2}" -f $ExeName, $exeLen, $exeSha512B64)
Log ("local assets ok blockmap={0} size={1} sha256={2}" -f $BlockMapName, $bmBytes.Length, $bmSha256)
Log ("local assets ok latest.yml version={0} bytes={1} sha256={2}" -f $ymlVersion, $ymlBytes.Length, $ymlSha256)

# ---------------------------------------------------------------- notes
$notesText = ''
$notesB64 = ''
$notesEnvLine = ''
if ($NotesFile) {
  if (-not (Test-Path $NotesFile)) { throw "notes file missing: $NotesFile" }
  $notesText = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($NotesFile)).TrimStart([char]0xFEFF).Trim()
  if ($notesText.Length -eq 0) { throw 'notes file is empty' }
  $notesB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($notesText))
  $notesEnvLine = (@($notesText -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })) -join '; '
  Log ("notes chars={0} envLineChars={1}" -f $notesText.Length, $notesEnvLine.Length)
} elseif (-not $SelfCheck) {
  throw 'NotesFile is required for a real deploy'
}

$DownloadUrl = "$PublicBase/updates/$ExeName"

if ($SelfCheck) {
  Log 'SELFCHECK mode: no WinRM session, no remote command, nothing sent to the host'
  Log ("SELFCHECK credential target={0} type={1} user={2}" -f $credName, $credType, $cred.UserName)
  Log ("SELFCHECK assetDir={0}" -f $AssetDir)
  Log ("SELFCHECK installer={0} size={1} sha512={2}" -f $ExeName, $exeLen, $exeSha512B64)
  Log ("SELFCHECK latest.yml version={0} bytes={1} sha256={2}" -f $ymlVersion, $ymlBytes.Length, $ymlSha256)
  Log ("SELFCHECK blockmap={0} size={1} sha256={2} gzip=true" -f $BlockMapName, $bmBytes.Length, $bmSha256)
  Log ("SELFCHECK notes chars={0} envLineChars={1}" -f $notesText.Length, $notesEnvLine.Length)
  Log ("SELFCHECK downloadUrl={0}" -f $DownloadUrl)
  Log 'SELFCHECK OK'
  exit 0
}

# ---------------------------------------------------------------- public helper
function Invoke-Public {
  param([string]$Url, [string]$Method = 'GET', [int]$RangeFrom = -1, [int]$RangeTo = -1)
  $req = [System.Net.HttpWebRequest]::Create($Url)
  $req.Method = $Method
  $req.Timeout = 30000
  $req.ReadWriteTimeout = 60000
  $req.UserAgent = 'esf-release-verify'
  $req.Headers.Add('Cache-Control', 'no-cache')
  $req.Headers.Add('Pragma', 'no-cache')
  if ($RangeFrom -ge 0) { $req.AddRange($RangeFrom, $RangeTo) }
  $resp = $req.GetResponse()
  try {
    $res = [ordered]@{}
    $res.Status = [int]$resp.StatusCode
    $res.CacheControl = $resp.Headers['Cache-Control']
    $res.ContentLength = $resp.ContentLength
    $res.AcceptRanges = $resp.Headers['Accept-Ranges']
    $res.ContentRange = $resp.Headers['Content-Range']
    if ($Method -eq 'GET') {
      $ms = New-Object System.IO.MemoryStream
      $resp.GetResponseStream().CopyTo($ms)
      $res.Bytes = $ms.ToArray()
      $res.Length = $res.Bytes.Length
    } else {
      $res.Bytes = @()
      $res.Length = 0
    }
    return $res
  } finally {
    $resp.Close()
  }
}

# ---------------------------------------------------------------- remote
$so = New-PSSessionOption -OperationTimeout 900000 -IdleTimeout 900000 -OpenTimeout 120000
$s = New-PSSession -ComputerName $Computer -Credential $cred -Authentication Negotiate -SessionOption $so
$watchDisabledByUs = $false
$settingsBackupPath = ''
$envBackupPath = ''
try {
  # ============================================================ PRECHECK
  Stage-Start 'PRECHECK'
  $pre = Invoke-Command -Session $s -ScriptBlock {
    param($ver, $exeName)
    $res = [ordered]@{}
    $res.remoteTemp = $env:TEMP
    $res.updatesDir = (Test-Path 'C:\esf\updates')
    if ($res.updatesDir) {
      $files = @(Get-ChildItem 'C:\esf\updates' -File -ErrorAction SilentlyContinue | Sort-Object Name)
      $res.updatesFileCount = $files.Count
      $res.updatesFiles = (@($files | ForEach-Object { $_.Name + ':' + $_.Length })) -join ' '
      $res.newExeAlreadyThere = (Test-Path (Join-Path 'C:\esf\updates' $exeName))
    }
    $envPath = 'C:\esf\server\.env'
    $res.envExists = (Test-Path $envPath)
    if ($res.envExists) {
      $lines = [System.IO.File]::ReadAllText($envPath, (New-Object System.Text.UTF8Encoding($false))) -split "`r?`n"
      $res.envLatestVersion = (@($lines | Where-Object { $_ -like 'LATEST_VERSION=*' })) -join '|'
      $res.envDownloadUrl = (@($lines | Where-Object { $_ -like 'DOWNLOAD_URL=*' })) -join '|'
      $res.envNotesChars = (($lines | Where-Object { $_ -like 'RELEASE_NOTES=*' }) -join '').Length
    }
    $res.nodeExe = (Test-Path 'C:\esf\node\node.exe')
    $res.backupsDir = (Test-Path 'C:\esf\backups')
    foreach ($t in @('ESFAPI', 'ESFAPIWatch')) {
      $null = & schtasks.exe /query /tn $t /fo LIST 2>&1
      $res['task_' + $t] = ($LASTEXITCODE -eq 0)
    }
    try {
      $cfg = Invoke-RestMethod 'http://127.0.0.1:3000/api/config' -TimeoutSec 10
      $res.cfgLatestVersion = $cfg.data.latestVersion
      $res.cfgDownloadUrl = $cfg.data.downloadUrl
      $res.cfgNoticeSource = $cfg.data.noticeSource
      $res.cfgNotesChars = ('' + $cfg.data.releaseNotes).Length
      $res.cfgFeedUrl = $cfg.data.updateFeedUrl
    } catch {
      $res.cfgError = $_.Exception.Message
    }
    $res
  } -ArgumentList $Version, $ExeName
  Log ("precheck updatesDir={0} files={1} newExeAlreadyThere={2}" -f $pre.updatesDir, $pre.updatesFileCount, $pre.newExeAlreadyThere)
  Log ("precheck updatesFiles={0}" -f $pre.updatesFiles)
  Log ("precheck env latest={0} download={1} notesChars={2}" -f $pre.envLatestVersion, $pre.envDownloadUrl, $pre.envNotesChars)
  Log ("precheck cfg latest={0} download={1} noticeSource={2} notesChars={3} feed={4}" -f $pre.cfgLatestVersion, $pre.cfgDownloadUrl, $pre.cfgNoticeSource, $pre.cfgNotesChars, $pre.cfgFeedUrl)
  Log ("precheck node={0} backupsDir={1} taskESFAPI={2} taskWatch={3} remoteTemp={4}" -f $pre.nodeExe, $pre.backupsDir, $pre.task_ESFAPI, $pre.task_ESFAPIWatch, $pre.remoteTemp)
  if (-not $pre.updatesDir) { throw 'C:\esf\updates missing on host' }
  if (-not $pre.envExists) { throw 'C:\esf\server\.env missing on host' }
  if (-not $pre.task_ESFAPI) { throw 'scheduled task ESFAPI missing on host' }
  Stage-End 'PRECHECK'

  # ============================================================ BACKUP
  Stage-Start 'BACKUP'
  $bk = Invoke-Command -Session $s -ScriptBlock {
    param($stamp)
    $backups = 'C:\esf\backups'
    New-Item -ItemType Directory -Force -Path $backups -ErrorAction Stop | Out-Null
    $envBak = Join-Path $backups ('env-' + $stamp + '.bak')
    Copy-Item 'C:\esf\server\.env' $envBak -Force -ErrorAction Stop
    $res = [ordered]@{}
    $res.envBak = $envBak
    $res.envBakSize = (Get-Item $envBak).Length
    $res
  } -ArgumentList $Stamp
  $envBackupPath = $bk.envBak
  Log ("backup env={0} size={1}" -f $bk.envBak, $bk.envBakSize)
  Stage-End 'BACKUP'

  # ============================================================ ASSETS
  Stage-Start 'ASSETS'
  foreach ($name in @($ExeName, $BlockMapName, 'latest.yml')) {
    $src = Join-Path $AssetDir $name
    Copy-Item -ToSession $s -Path $src -Destination ('C:\esf\updates\' + $name) -Force -ErrorAction Stop
    Log ("copied {0} bytes={1}" -f $name, (Get-Item $src).Length)
  }
  $assetCheck = Invoke-Command -Session $s -ScriptBlock {
    param($exeName, $bmName, $exeSha512Hex, $exeLen, $bmSha256, $ymlSha256)
    $dir = 'C:\esf\updates'
    $res = [ordered]@{}
    $exePath = Join-Path $dir $exeName
    $res.exeSize = (Get-Item $exePath).Length
    $res.exeSizeOk = ($res.exeSize -eq $exeLen)
    $res.exeSha512Ok = ((Get-FileHash $exePath -Algorithm SHA512).Hash.ToLower() -eq $exeSha512Hex)
    $res.bmSha256Ok = ((Get-FileHash (Join-Path $dir $bmName) -Algorithm SHA256).Hash.ToLower() -eq $bmSha256)
    $res.ymlSha256Ok = ((Get-FileHash (Join-Path $dir 'latest.yml') -Algorithm SHA256).Hash.ToLower() -eq $ymlSha256)
    $res.oldFilesStillThere = @(Get-ChildItem $dir -File | Where-Object { $_.Name -notlike ('*' + $exeName) -and $_.Name -ne 'latest.yml' }).Count
    $res
  } -ArgumentList $ExeName, $BlockMapName, $exeSha512Hex, $exeLen, $bmSha256, $ymlSha256
  Log ("assets remote exeSizeOk={0} exeSha512Ok={1} blockmapOk={2} latestYmlOk={3} olderFilesKept={4}" -f $assetCheck.exeSizeOk, $assetCheck.exeSha512Ok, $assetCheck.bmSha256Ok, $assetCheck.ymlSha256Ok, $assetCheck.oldFilesStillThere)
  if (-not ($assetCheck.exeSizeOk -and $assetCheck.exeSha512Ok -and $assetCheck.bmSha256Ok -and $assetCheck.ymlSha256Ok)) {
    throw 'remote asset verification failed'
  }
  Stage-End 'ASSETS'

  # ============================================================ ENV
  Stage-Start 'ENV'
  $envRes = Invoke-Command -Session $s -ScriptBlock {
    param($ver, $notesB64, $downloadUrl)
    $envPath = 'C:\esf\server\.env'
    $enc = New-Object System.Text.UTF8Encoding($false)
    $lines = [System.IO.File]::ReadAllText($envPath, $enc) -split "`r?`n"
    $notes = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($notesB64))
    $flat = (@($notes -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })) -join '; '
    $res = [ordered]@{}
    $found = 0
    for ($i = 0; $i -lt $lines.Length; $i++) {
      $line = $lines[$i]
      if ($line -like 'LATEST_VERSION=*') { $res.oldLatest = $line; $lines[$i] = 'LATEST_VERSION=' + $ver; $found++ }
      elseif ($line -like 'DOWNLOAD_URL=*') { $res.oldDownload = $line; $lines[$i] = 'DOWNLOAD_URL=' + $downloadUrl; $found++ }
      elseif ($line -like 'RELEASE_NOTES=*') { $res.oldNotesChars = $line.Length; $lines[$i] = 'RELEASE_NOTES=' + $flat; $found++ }
    }
    if ($found -ne 3) { throw ('expected 3 release keys in .env, found ' + $found) }
    [System.IO.File]::WriteAllText($envPath, ($lines -join "`r`n"), $enc)
    $res.newNotesChars = $flat.Length
    $res.envBytes = (Get-Item $envPath).Length
    $res
  } -ArgumentList $Version, $notesB64, $DownloadUrl
  Log ("env old latest={0} download={1} notesChars={2}" -f $envRes.oldLatest, $envRes.oldDownload, $envRes.oldNotesChars)
  Log ("env new latest={0} download={1} notesChars={2} envBytes={3}" -f $Version, $DownloadUrl, $envRes.newNotesChars, $envRes.envBytes)
  Stage-End 'ENV'

  # ============================================================ SETTINGS
  Stage-Start 'SETTINGS'
  $settingsJs = @'
const dotenv = require('C:\\esf\\server\\node_modules\\dotenv');
dotenv.config({ path: 'C:\\esf\\server\\.env' });
const mysql = require('C:\\esf\\server\\node_modules\\mysql2\\promise');
const fs = require('fs');
(async () => {
  const [version, notesB64, downloadUrl, backupPath] = process.argv.slice(2);
  const notes = Buffer.from(notesB64, 'base64').toString('utf8');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
  });
  const keys = ['release_latest_version', 'release_notes', 'release_download_url', 'notice'];
  const [before] = await conn.query('SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN (?)', [keys]);
  fs.writeFileSync(backupPath, JSON.stringify(before, null, 2), 'utf8');
  const rows = [
    ['release_latest_version', version],
    ['release_notes', notes],
    ['release_download_url', downloadUrl],
    ['notice', notes],
  ];
  for (const [key, value] of rows) {
    await conn.execute(
      'INSERT INTO platform_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
      [key, value]
    );
  }
  const [after] = await conn.query('SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN (?)', [keys]);
  await conn.end();
  const out = {
    backupPath,
    beforeCount: before.length,
    after: after.map((r) => ({ key: r.setting_key, chars: String(r.setting_value || '').length })),
  };
  console.log('SETTINGS_JSON ' + JSON.stringify(out));
})().catch((err) => { console.error('SETTINGS_ERROR ' + err.message); process.exit(1); });
'@
  $localJs = Join-Path $RunDir ("release-settings-$Stamp.js")
  [System.IO.File]::WriteAllText($localJs, $settingsJs, $Utf8NoBom)
  $remoteJs = Join-Path $pre.remoteTemp ("esf-release-settings-$Stamp.js")
  $settingsBackupPath = "C:\esf\backups\platform_settings-$Stamp.json"
  Copy-Item -ToSession $s -Path $localJs -Destination $remoteJs -Force -ErrorAction Stop
  $setRes = Invoke-Command -Session $s -ScriptBlock {
    param($jsPath, $ver, $notesB64, $downloadUrl, $backupPath)
    $nodeExe = 'C:\esf\node\node.exe'
    if (-not (Test-Path $nodeExe)) { $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source }
    $out = & $nodeExe $jsPath $ver $notesB64 $downloadUrl $backupPath 2>&1
    $code = $LASTEXITCODE
    try { Remove-Item $jsPath -Force -ErrorAction SilentlyContinue } catch { }
    $res = [ordered]@{}
    $res.exitCode = $code
    $res.output = ($out | Out-String).Trim()
    $res
  } -ArgumentList $remoteJs, $Version, $notesB64, $DownloadUrl, $settingsBackupPath
  Log ("settings node exit={0} output={1}" -f $setRes.exitCode, $setRes.output)
  if ($setRes.exitCode -ne 0) { throw 'platform_settings write failed' }
  $jsonLine = @($setRes.output -split "`r?`n" | Where-Object { $_ -like 'SETTINGS_JSON *' }) | Select-Object -First 1
  if (-not $jsonLine) { throw 'platform_settings writer produced no SETTINGS_JSON line' }
  $settings = ($jsonLine -replace '^SETTINGS_JSON\s*', '') | ConvertFrom-Json
  foreach ($row in $settings.after) {
    Log ("settings row {0} chars={1}" -f $row.key, $row.chars)
  }
  $notesRow = @($settings.after | Where-Object { $_.key -eq 'release_notes' })
  $noticeRow = @($settings.after | Where-Object { $_.key -eq 'notice' })
  if ($notesRow.Count -ne 1 -or $notesRow[0].chars -ne $notesText.Length) { throw 'release_notes row does not match the notes text' }
  if ($noticeRow.Count -ne 1 -or $noticeRow[0].chars -ne $notesText.Length) { throw 'notice row does not match the notes text' }
  Log ("settings backup={0} rowsBefore={1}" -f $settings.backupPath, $settings.beforeCount)
  Stage-End 'SETTINGS'

  # ============================================================ STOP / START
  if (-not $SkipRestart) {
    Stage-Start 'STOP'
    $stopRes = Invoke-Command -Session $s -ScriptBlock {
      $res = [ordered]@{}
      $null = & schtasks.exe /query /tn 'ESFAPIWatch' /fo LIST 2>&1
      $res.watchExists = ($LASTEXITCODE -eq 0)
      if ($res.watchExists) {
        $null = & schtasks.exe /change /tn 'ESFAPIWatch' /disable 2>&1
        $res.watchDisabled = ($LASTEXITCODE -eq 0)
      }
      $pids = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
      $res.listeners = $pids.Count
      foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
      for ($i = 0; $i -lt 30; $i++) {
        $still = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
        if ($still.Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
      }
      $res.listenersAfter = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count
      $res
    }
    Log ("stop watchExists={0} watchDisabled={1} listeners={2} listenersAfter={3}" -f $stopRes.watchExists, $stopRes.watchDisabled, $stopRes.listeners, $stopRes.listenersAfter)
    if ($stopRes.watchExists -and -not $stopRes.watchDisabled) { throw 'cannot disable ESFAPIWatch; refusing to stop the API' }
    if ($stopRes.watchExists) { $watchDisabledByUs = $true }
    if ($stopRes.listenersAfter -ne 0) { throw 'port 3000 is still listening after the stop' }
    Stage-End 'STOP'

    Stage-Start 'START'
    $startRes = Invoke-Command -Session $s -ScriptBlock {
      $res = [ordered]@{}
      $null = & schtasks.exe /run /tn ESFAPI 2>&1
      $res.schtasksRun = $LASTEXITCODE
      $res.healthy = $false
      for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Seconds 2
        try {
          $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5
          if ($h.ok) { $res.health = ('ok=' + $h.ok + ' db=' + $h.data.db + ' up=' + $h.data.uptimeSec); $res.healthy = $true; break }
        } catch { }
      }
      $null = & schtasks.exe /query /tn 'ESFAPIWatch' /fo LIST 2>&1
      if ($LASTEXITCODE -eq 0) {
        $null = & schtasks.exe /change /tn 'ESFAPIWatch' /enable 2>&1
        $res.watchReenabled = ($LASTEXITCODE -eq 0)
      }
      $res
    }
    Log ("start schtasksRun={0} healthy={1} health={2} watchReenabled={3}" -f $startRes.schtasksRun, $startRes.healthy, $startRes.health, $startRes.watchReenabled)
    if (-not $startRes.healthy) { throw 'API did not become healthy' }
    $watchDisabledByUs = $false
    Stage-End 'START'
  } else {
    Log 'restart skipped (-SkipRestart): DB rows are authoritative for /api/config'
  }

  # ============================================================ VERIFY (remote)
  Stage-Start 'VERIFY'
  $verRes = Invoke-Command -Session $s -ScriptBlock {
    param($exeName)
    $res = [ordered]@{}
    $cfg = Invoke-RestMethod 'http://127.0.0.1:3000/api/config' -TimeoutSec 10
    $res.latestVersion = $cfg.data.latestVersion
    $res.downloadUrl = $cfg.data.downloadUrl
    $res.noticeSource = $cfg.data.noticeSource
    $res.notesChars = ('' + $cfg.data.releaseNotes).Length
    $res.noticeChars = ('' + $cfg.data.notice).Length
    $res.feedUrl = $cfg.data.updateFeedUrl
    $res.exePresent = (Test-Path (Join-Path 'C:\esf\updates' $exeName))
    $res.ymlVersion = ([regex]::Match([System.IO.File]::ReadAllText('C:\esf\updates\latest.yml'), 'version:\s*(\S+)')).Groups[1].Value
    $res
  } -ArgumentList $ExeName
  Log ("verify remote latest={0} download={1} noticeSource={2} notesChars={3} noticeChars={4} feed={5} yml={6}" -f $verRes.latestVersion, $verRes.downloadUrl, $verRes.noticeSource, $verRes.notesChars, $verRes.noticeChars, $verRes.feedUrl, $verRes.ymlVersion)
  if ($verRes.latestVersion -ne $Version) { throw 'remote /api/config latestVersion is not the new version' }
  if ($verRes.downloadUrl -ne $DownloadUrl) { throw 'remote /api/config downloadUrl is not the new URL' }
  if ($verRes.ymlVersion -ne $Version) { throw 'remote latest.yml version is not the new version' }

  # ============================================================ VERIFY (public)
  $bust = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $pubYml = Invoke-Public -Url ("$PublicBase/updates/latest.yml?t=$bust")
  $pubYmlText = [System.Text.Encoding]::UTF8.GetString($pubYml.Bytes)
  $pubYmlVersion = ([regex]::Match($pubYmlText, '(?m)^version:\s*(\S+)')).Groups[1].Value
  $pubYmlSha256 = ([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($pubYml.Bytes))).Replace('-', '').ToLower()
  $pubYmlIdentical = ($pubYmlSha256 -eq $ymlSha256)
  Log ("public latest.yml status={0} version={1} bytes={2} cache-control={3} identicalToLocal={4}" -f $pubYml.Status, $pubYmlVersion, $pubYml.Length, $pubYml.CacheControl, $pubYmlIdentical)
  $pubHead = Invoke-Public -Url "$PublicBase/updates/$ExeName" -Method HEAD
  Log ("public exe HEAD status={0} content-length={1} accept-ranges={2} cache-control={3}" -f $pubHead.Status, $pubHead.ContentLength, $pubHead.AcceptRanges, $pubHead.CacheControl)
  $pubRange = Invoke-Public -Url "$PublicBase/updates/$ExeName" -RangeFrom 0 -RangeTo 99
  Log ("public exe Range 0-99 status={0} bytes={1} content-range={2}" -f $pubRange.Status, $pubRange.Length, $pubRange.ContentRange)
  $pubCfg = Invoke-RestMethod "$PublicBase/api/config" -TimeoutSec 20
  Log ("public /api/config latest={0} download={1} noticeSource={2} notesChars={3} feed={4}" -f $pubCfg.data.latestVersion, $pubCfg.data.downloadUrl, $pubCfg.data.noticeSource, ('' + $pubCfg.data.releaseNotes).Length, $pubCfg.data.updateFeedUrl)
  if ($pubYml.Status -ne 200) { throw 'public latest.yml is not 200' }
  if ($pubYmlVersion -ne $Version) { throw 'public latest.yml version is not the new version' }
  if (-not $pubYmlIdentical) { throw 'public latest.yml is not byte-identical to the local file' }
  if (-not ($pubYml.CacheControl -match 'no-cache')) { throw 'public latest.yml is missing Cache-Control: no-cache' }
  if ($pubHead.Status -ne 200) { throw 'public exe HEAD is not 200' }
  if ([int64]$pubHead.ContentLength -ne $exeLen) { throw 'public exe content-length does not match the local installer' }
  if ($pubRange.Status -ne 206) { throw 'public exe Range request is not 206' }
  if ($pubRange.Length -ne 100) { throw 'public exe Range request did not return 100 bytes' }
  if ($pubCfg.data.latestVersion -ne $Version) { throw 'public /api/config latestVersion is not the new version' }
  Stage-End 'VERIFY'

  Log '=== SUMMARY ==='
  Log ("version={0} installer={1} size={2} sha512={3}" -f $Version, $ExeName, $exeLen, $exeSha512B64)
  Log ("latest.yml public status={0} version={1} cache-control={2} identical={3}" -f $pubYml.Status, $pubYmlVersion, $pubYml.CacheControl, $pubYmlIdentical)
  Log ("exe HEAD={0} len={1} ranges={2} rangeStatus={3} rangeBytes={4}" -f $pubHead.Status, $pubHead.ContentLength, $pubHead.AcceptRanges, $pubRange.Status, $pubRange.Length)
  Log ("api/config latest={0} download={1} noticeSource={2} notesChars={3}" -f $pubCfg.data.latestVersion, $pubCfg.data.downloadUrl, $pubCfg.data.noticeSource, ('' + $pubCfg.data.releaseNotes).Length)
  Log ("rollback env={0} settings={1}" -f $envBackupPath, $settingsBackupPath)
  Log 'ROLLBACK MANUAL: copy the env backup over C:\esf\server\.env, restore the four platform_settings rows from the settings backup JSON, delete the three new files in C:\esf\updates, then kill port 3000 and run schtasks /run /tn ESFAPI'
  Log 'CLIENT UPDATE DEPLOY OK'
} finally {
  if ($s) {
    if ($watchDisabledByUs) {
      try {
        Invoke-Command -Session $s -ScriptBlock { $null = & schtasks.exe /change /tn 'ESFAPIWatch' /enable 2>&1 } -ErrorAction SilentlyContinue | Out-Null
        Log 'watchdog re-enabled in finally'
      } catch { }
    }
    $s | Remove-PSSession
  }
}
exit 0