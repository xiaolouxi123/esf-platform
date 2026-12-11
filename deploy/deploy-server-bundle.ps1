#requires -Version 5.1
<#
  Server bundle deploy to 119.29.82.217 (operator side; runs on the release box, NOT on 217).
  ASCII only on purpose (PS 5.1 reads UTF-8 as ANSI).

  This is the repo-tracked copy and the single source of truth for the 217 deploy.
  The gitignored .run\deploy-server-bundle.ps1 must not carry logic of its own:
  replace it with a forwarder that calls this file (see docs/kb/pattern/remote-ops.md).

  Flow: PRECHECK -> BACKUP -> STOP -> MIGRATE -> START -> VERIFY

  Credential: Windows Credential Manager (generic OR domain-password entry), default target
  "esf-deploy-217", read through CredRead (advapi32). The script NEVER prompts for a
  password and never reads a plaintext password file or an environment variable.
  When the credential is not registered it prints an explicit error and exits with 2.
  The password is never written to the log, the console or any file.

  Register the credential yourself (the password is typed by the operator and is not
  stored in this repo):
    cmdkey /add:esf-deploy-217 /user:administrator /pass

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-server-bundle.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-server-bundle.ps1 -SelfCheck

  -SelfCheck runs the local checks only (credential, bundle, manifest, local hashes).
  It opens no WinRM session and sends nothing to 217.

  Log: <repo>\logs\deploy-server-bundle-<stamp>.log
  Note: $ErrorActionPreference stays Continue on purpose. PS 5.1 turns native stderr into a
        terminating error under Stop, so every native call merges stderr (2>&1) and is checked
        through $LASTEXITCODE; critical cmdlets use -ErrorAction Stop.
#>
param(
  [string]$CredentialTarget = 'esf-deploy-217',
  [switch]$SelfCheck
)

$ErrorActionPreference = 'Continue'

$Repo = Split-Path -Parent $PSScriptRoot
$Bundle = Join-Path $Repo 'deploy\esf-server-bundle.zip'
$ManifestPath = Join-Path $Repo 'deploy\esf-server-bundle.manifest.json'
$RunDir = Join-Path $Repo '.run'
$LogDir = Join-Path $Repo 'logs'
$Computer = '119.29.82.217'

$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Force -Path $LogDir -ErrorAction Stop | Out-Null
New-Item -ItemType Directory -Force -Path $RunDir -ErrorAction Stop | Out-Null
$LogFile = Join-Path $LogDir "deploy-server-bundle-$Stamp.log"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Now-Iso { return (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') }
function Log([string]$Message) {
  $line = '[' + (Now-Iso) + '] ' + $Message
  [System.IO.File]::AppendAllText($LogFile, $line + "`r`n", $Utf8NoBom)
  Write-Host $line
}
function Stage-Start([string]$Name) { Log ("STAGE {0} START {1}" -f $Name, (Now-Iso)) }
function Stage-End([string]$Name) { Log ("STAGE {0} END {1}" -f $Name, (Now-Iso)) }

Log "deploy start stamp=$Stamp host=$Computer target=$CredentialTarget selfcheck=$([bool]$SelfCheck)"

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

# ---------------------------------------------------------------- local bundle
if (-not (Test-Path $Bundle)) { throw "bundle missing: $Bundle" }
$bundleSha = (Get-FileHash $Bundle -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
$bundleSize = (Get-Item $Bundle -ErrorAction Stop).Length
$manifest = Get-Content $ManifestPath -Raw -ErrorAction Stop | ConvertFrom-Json
if ($manifest.sha256 -ne $bundleSha) { throw 'local bundle sha256 does not match manifest' }
Log "local bundle sha256=$bundleSha size=$bundleSize files=$($manifest.fileCount) sql=$($manifest.sqlCount) routes=$($manifest.routeCount)"

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($Bundle)
$entries = @($zip.Entries | Where-Object { $_.FullName -notmatch '/$' } | ForEach-Object { $_.FullName })
$zip.Dispose()
$localHashes = @{}
foreach ($e in $entries) {
  $p = Join-Path $Repo ('server\' + ($e -replace '/', '\'))
  if (Test-Path $p) { $localHashes[$e] = (Get-FileHash $p -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower() } else { $localHashes[$e] = 'MISSING' }
}

if ($SelfCheck) {
  Log 'SELFCHECK mode: no WinRM session, no remote command, nothing sent to 217'
  Log ("SELFCHECK credential target={0} type={1} user={2}" -f $credName, $credType, $cred.UserName)
  Log ("SELFCHECK bundle={0} sha256={1} size={2} entries={3}" -f $Bundle, $bundleSha, $bundleSize, $entries.Count)
  $missingLocal = @($entries | Where-Object { $localHashes[$_] -eq 'MISSING' })
  Log ("SELFCHECK local files missing under server: {0}" -f $missingLocal.Count)
  Log 'SELFCHECK OK'
  exit 0
}

# ---------------------------------------------------------------- remote db check script (ASCII, read only)
$CheckJs = @'
'use strict';
const path = require('path');
const SERVER = 'C:\\esf\\server';
require(path.join(SERVER, 'node_modules', 'dotenv')).config({ path: path.join(SERVER, '.env') });
const mysql = require(path.join(SERVER, 'node_modules', 'mysql2', 'promise'));
const phase = process.argv[2] || 'check';
function ascii(value) {
  return JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
  });
  const out = { phase };
  const [[a]] = await conn.query('SELECT NOW() AS db_now');
  out.dbNow = a.db_now;
  const [[b]] = await conn.query('SELECT COUNT(*) AS n FROM schema_migrations');
  out.migrations = b.n;
  const [[c]] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'esf_platform' AND table_type = 'BASE TABLE'");
  out.tables = c.n;
  const [d] = await conn.query("SELECT routine_name, last_altered FROM information_schema.routines WHERE routine_schema = 'esf_platform' AND routine_type = 'PROCEDURE' ORDER BY routine_name");
  out.procedures = d;
  const [e] = await conn.query("SHOW INDEX FROM users WHERE Key_name = 'uk_game_name'");
  out.ukGameName = e.map((r) => ({ key: r.Key_name, nonUnique: r.Non_unique, column: r.Column_name }));
  const [f] = await conn.query("SHOW INDEX FROM ranked_match_players WHERE Key_name = 'idx_rmp_user'");
  out.idxRmpUser = f.map((r) => ({ key: r.Key_name, nonUnique: r.Non_unique, column: r.Column_name, seq: r.Seq_in_index }));
  const [[g]] = await conn.query('SELECT COUNT(*) AS n FROM (SELECT game_name FROM users GROUP BY game_name HAVING COUNT(*) > 1) t');
  out.dupNicknames = g.n;
  const [[h]] = await conn.query('SELECT COUNT(*) AS wallets, COALESCE(SUM(total_earned), 0) AS sum_total_earned FROM wallets');
  out.wallets = h;
  const [[i]] = await conn.query("SELECT COUNT(*) AS n FROM ranked_matches m WHERE m.status = 'finished' AND EXISTS (SELECT 1 FROM ranked_bets b WHERE b.match_id = m.id AND b.settled = 0)");
  out.unfinishedBets = i.n;
  const [[j]] = await conn.query("SELECT COUNT(*) AS n FROM challenge_rooms WHERE status = 'live' AND started_at IS NOT NULL AND started_at < DATE_SUB(NOW(), INTERVAL time_limit_sec + 180 SECOND)");
  out.staleLiveRooms = j.n;
  const [[k]] = await conn.query("SELECT COUNT(*) AS n FROM play_sessions WHERE ended_at IS NULL AND started_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE)");
  out.playSessions30m = k.n;
  const [l] = await conn.query("SELECT filename, applied_at FROM schema_migrations WHERE filename IN ('053_ranked_match_players_user_index.sql', '054_users_game_name_unique.sql') ORDER BY filename");
  out.mig053054 = l;
  await conn.end();
  process.stdout.write(ascii(out) + '\n');
})().catch((err) => {
  process.stdout.write(ascii({ phase, error: String((err && err.message) || err) }) + '\n');
  process.exit(1);
});
'@
$LocalCheckJs = Join-Path $RunDir "release-check-$Stamp.js"
[System.IO.File]::WriteAllText($LocalCheckJs, $CheckJs, $Utf8NoBom)

$RemoteBundle = "C:\esf\server-bundles\esf-server-bundle-$Stamp.zip"
$RemoteCheckJs = "C:\esf\server-bundles\release-check-$Stamp.js"
$RemoteSrcZip = ''
$RemoteDbDump = ''
$WatchDisabled = $false
$Stopped = $false
$DowntimeStart = ''
$DowntimeEnd = ''
$exitCode = 0
$s = $null

function Invoke-Remote {
  param([scriptblock]$Script, [object[]]$ArgumentList = @(), [string]$Label = '')
  $params = @{ Session = $s; ScriptBlock = $Script; ErrorVariable = 'ev'; ErrorAction = 'Continue' }
  if ($ArgumentList -and $ArgumentList.Count -gt 0) { $params['ArgumentList'] = $ArgumentList }
  $ev = $null
  $result = Invoke-Command @params
  if ($ev) {
    foreach ($e in $ev) { Log ("remote-error[{0}] {1}" -f $Label, $e.Exception.Message) }
  }
  return $result
}

function Invoke-DbCheck([string]$Phase) {
  $r = Invoke-Remote -Label "dbcheck-$Phase" -ArgumentList @($RemoteCheckJs, $Phase) -Script {
    param($js, $ph)
    $out = (& 'C:\esf\node\node.exe' $js $ph 2>&1 | Out-String).Trim()
    [pscustomobject]@{ code = $LASTEXITCODE; out = $out }
  }
  Log "dbcheck $Phase code=$($r.code) out=$($r.out)"
  return $r
}

function Invoke-Rollback([string]$Reason) {
  Log "ROLLBACK start reason=$Reason"
  try {
    $rb = Invoke-Remote -Label 'rollback' -ArgumentList @($RemoteSrcZip) -Script {
      param($zip)
      Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
      Start-Sleep -Seconds 1
      Expand-Archive -Path $zip -DestinationPath 'C:\esf\server' -Force -ErrorAction Stop
      & schtasks.exe /run /tn ESFAPI 2>&1 | Out-Null
      $ok = $false
      for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        try { $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5; if ($h.ok) { $ok = $true; break } } catch { }
      }
      [pscustomobject]@{ restored = $zip; apiOk = $ok }
    }
    Log "ROLLBACK result restored=$($rb.restored) apiOk=$($rb.apiOk)"
  } catch {
    Log "ROLLBACK FAILED: $($_.Exception.Message)"
  }
}

$winrmSvc = Get-Service -Name WinRM -ErrorAction SilentlyContinue
if ($winrmSvc -and $winrmSvc.Status -ne 'Running') {
  Log 'starting local WinRM service (needed for the outbound session)'
  Start-Service -Name WinRM -ErrorAction Stop
}
Log ('local winrm service status=' + (Get-Service -Name WinRM).Status)

try {
  try {
    $s = New-PSSession -ComputerName $Computer -Credential $cred -Authentication Negotiate -SessionOption (New-PSSessionOption -OperationTimeout 900000 -IdleTimeout 900000 -OpenTimeout 120000) -ErrorAction Stop
  } catch {
    $tcp = $false
    try { $tcp = Test-NetConnection -ComputerName $Computer -Port 5985 -InformationLevel Quiet -WarningAction SilentlyContinue } catch { }
    Log "winrm session failed: $($_.Exception.Message)"
    Log "tcp 5985 reachable=$tcp"
    Log 'access denied usually means the password for the stored account on 217 is not the current one (rotated 2026-11-11) or the account is locked or disabled; do not retry blindly'
    throw 'winrm session failed'
  }
  if (-not $s) { throw 'winrm session is null' }
  Log 'winrm session established'

  # ============================================================== PRECHECK
  Stage-Start 'PRECHECK'
  $info = Invoke-Remote -Label 'precheck' -Script {
    $res = [ordered]@{}
    $res.remoteTime = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    if (Test-Path 'C:\esf\node\node.exe') { $res.node = ((& 'C:\esf\node\node.exe' -v 2>&1 | Out-String).Trim()) } else { $res.node = 'MISSING' }
    $conn = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    $res.apiListening = [bool]$conn
    if ($conn) {
      $p = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
      if ($p) { $res.apiPid = $p.Id; $res.apiStart = $p.StartTime.ToString('yyyy-MM-ddTHH:mm:sszzz') }
    }
    try { $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5; $res.health = [ordered]@{ ok = $h.ok; db = $h.data.db; version = $h.data.version } } catch { $res.health = 'ERR ' + $_.Exception.Message }
    $tasks = @()
    foreach ($t in @('ESFAPI', 'ESFAPIWatch', 'ESFMySQL', 'ESFCaddy')) {
      & schtasks.exe /query /tn $t /fo LIST 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { $tasks += ($t + '=present') } else { $tasks += ($t + '=missing') }
    }
    $res.tasks = ($tasks -join ' ')
    $res.bundleDir = (Test-Path 'C:\esf\server-bundles')
    $res.backupDir = (Test-Path 'C:\esf\backups')
    $res.backupCnf = (Test-Path 'C:\esf\backup\backup.cnf')
    $res.mysqldump = (Test-Path 'C:\esf\mysql\bin\mysqldump.exe')
    $res.migrateJsSha = (Get-FileHash 'C:\esf\server\scripts\migrate.js' -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    $res | ConvertTo-Json -Depth 5 -Compress
  }
  Log "remote info $info"
  if ($info -notmatch '"backupCnf":true') { throw 'C:\esf\backup\backup.cnf missing on host; refusing to deploy without a DB backup' }
  if ($info -notmatch '"mysqldump":true') { throw 'mysqldump missing on host; refusing to deploy without a DB backup' }

  Invoke-Remote -Label 'mkdir' -ArgumentList @('C:\esf\server-bundles') -Script {
    param($dir)
    New-Item -ItemType Directory -Force -Path $dir -ErrorAction Stop | Out-Null
  }
  Copy-Item -ToSession $s -Path $Bundle -Destination $RemoteBundle -Force -ErrorAction Stop
  Copy-Item -ToSession $s -Path $LocalCheckJs -Destination $RemoteCheckJs -Force -ErrorAction Stop
  $up = Invoke-Remote -Label 'upload' -ArgumentList @($RemoteBundle, $bundleSha, $bundleSize) -Script {
    param($p, $sha, $size)
    $a = (Get-FileHash $p -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    $sz = (Get-Item $p -ErrorAction Stop).Length
    [pscustomobject]@{ sha = $a; size = $sz; shaOk = ($a -eq $sha); sizeOk = ($sz -eq [int64]$size) }
  }
  Log "upload remote=$RemoteBundle sha256=$($up.sha) shaOk=$($up.shaOk) size=$($up.size) sizeOk=$($up.sizeOk)"
  if (-not $up.shaOk -or -not $up.sizeOk) { throw 'uploaded bundle does not match local bundle' }

  $remoteHashesJson = Invoke-Remote -Label 'delta' -ArgumentList @($entries) -Script {
    param($list)
    $res = @{}
    foreach ($e in $list) {
      $p = Join-Path 'C:\esf\server' ($e -replace '/', '\')
      if (Test-Path $p) { $res[$e] = (Get-FileHash $p -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower() } else { $res[$e] = 'MISSING' }
    }
    $res | ConvertTo-Json -Compress
  }
  $rh = $remoteHashesJson | ConvertFrom-Json
  $changed = @()
  $missing = @()
  foreach ($e in $entries) {
    $rv = $rh.PSObject.Properties[$e].Value
    if ($rv -eq 'MISSING') { $missing += $e } elseif ($rv -ne $localHashes[$e]) { $changed += $e }
  }
  Log "delta changed=[$($changed -join ', ')] missing=[$($missing -join ', ')]"
  $extra = Invoke-Remote -Label 'extra' -ArgumentList @($entries) -Script {
    param($list)
    $set = @{}
    foreach ($e in $list) { $set[$e.ToLower()] = $true }
    $found = @()
    foreach ($d in @('src', 'sql', 'scripts')) {
      $base = Join-Path 'C:\esf\server' $d
      if (Test-Path $base) {
        Get-ChildItem -Path $base -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
          $rel = $_.FullName.Substring('C:\esf\server\'.Length).Replace('\', '/')
          if (-not $set.ContainsKey($rel.ToLower())) { $found += $rel }
        }
      }
    }
    ($found -join ', ')
  }
  Log "remote-only files under src/sql/scripts: [$extra]"
  Invoke-DbCheck 'pre-deploy' | Out-Null
  Stage-End 'PRECHECK'

  # ============================================================== BACKUP
  Stage-Start 'BACKUP'
  $bk = Invoke-Remote -Label 'backup' -ArgumentList @($Stamp) -Script {
    param($stamp)
    $serverDir = 'C:\esf\server'
    $backups = 'C:\esf\backups'
    New-Item -ItemType Directory -Force -Path $backups -ErrorAction Stop | Out-Null
    $res = [ordered]@{}
    $sqlPath = Join-Path $backups "esf_platform-pre-release-$stamp.sql"
    $dumpOut = (& 'C:\esf\mysql\bin\mysqldump.exe' '--defaults-extra-file=C:\esf\backup\backup.cnf' --single-transaction --quick --routines --triggers --events --hex-blob --no-tablespaces --set-gtid-purged=OFF --default-character-set=utf8mb4 "--result-file=$sqlPath" esf_platform 2>&1 | Out-String).Trim()
    $res.dumpCode = $LASTEXITCODE
    $res.dumpOut = $dumpOut
    if ($res.dumpCode -ne 0) { throw "mysqldump exited with $($res.dumpCode)" }
    $f = Get-Item -LiteralPath $sqlPath -ErrorAction Stop
    if ($f.Length -lt 1024) { throw "dump suspiciously small: $($f.Length) bytes" }
    $tail = (Get-Content -LiteralPath $sqlPath -Tail 20 -ErrorAction Stop | Out-String)
    if ($tail -notmatch 'Dump completed') { throw 'dump is incomplete: missing completion marker' }
    if (-not (Select-String -LiteralPath $sqlPath -Pattern 'settle_ranked_match' -SimpleMatch -Quiet -ErrorAction Stop)) { throw 'dump is missing settle_ranked_match routine' }
    $sha = (Get-FileHash -LiteralPath $sqlPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    Set-Content -LiteralPath "$sqlPath.sha256" -Value ("$sha  " + (Split-Path -Leaf $sqlPath)) -Encoding ASCII -ErrorAction Stop
    $res.dbDump = $sqlPath
    $res.dbDumpSize = $f.Length
    $res.dbDumpSha = $sha
    $zipPath = Join-Path $backups "server-src-pre-release-$stamp.zip"
    $items = @()
    foreach ($n in @('package.json', 'package-lock.json', '.env.example', 'README.md', 'src', 'sql', 'scripts')) {
      $p = Join-Path $serverDir $n
      if (Test-Path $p) { $items += $p }
    }
    Compress-Archive -Path $items -DestinationPath $zipPath -Force -ErrorAction Stop
    $res.srcZip = $zipPath
    $res.srcZipSize = (Get-Item -LiteralPath $zipPath -ErrorAction Stop).Length
    $res.srcZipSha = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    $envPath = Join-Path $serverDir '.env'
    if (Test-Path $envPath) {
      $envBak = Join-Path $backups "env-$stamp.bak"
      Copy-Item -LiteralPath $envPath -Destination $envBak -Force -ErrorAction Stop
      $res.envBak = $envBak
      $res.envBakSize = (Get-Item -LiteralPath $envBak -ErrorAction Stop).Length
    }
    $res | ConvertTo-Json -Depth 4 -Compress
  }
  $bkObj = $bk | ConvertFrom-Json
  $RemoteSrcZip = $bkObj.srcZip
  $RemoteDbDump = $bkObj.dbDump
  Log "backup db=$($bkObj.dbDump) size=$($bkObj.dbDumpSize) sha256=$($bkObj.dbDumpSha) dumpCode=$($bkObj.dumpCode) dumpOut=$($bkObj.dumpOut)"
  Log "backup src=$($bkObj.srcZip) size=$($bkObj.srcZipSize) sha256=$($bkObj.srcZipSha)"
  Log "backup env=$($bkObj.envBak) size=$($bkObj.envBakSize)"
  Stage-End 'BACKUP'

  # ============================================================== STOP
  Stage-Start 'STOP'
  $watch = Invoke-Remote -Label 'watcher-disable' -Script {
    $res = [ordered]@{}
    & schtasks.exe /query /tn 'ESFAPIWatch' /fo LIST 2>&1 | Out-Null
    $res.watchExists = ($LASTEXITCODE -eq 0)
    if ($res.watchExists) {
      & schtasks.exe /change /tn 'ESFAPIWatch' /disable 2>&1 | Out-Null
      $res.watchDisabled = ($LASTEXITCODE -eq 0)
    } else {
      $res.watchDisabled = $false
    }
    $res | ConvertTo-Json -Compress
  }
  $watchObj = $watch | ConvertFrom-Json
  Log "watcher exists=$($watchObj.watchExists) disabled=$($watchObj.watchDisabled)"
  if ($watchObj.watchExists -and -not $watchObj.watchDisabled) { throw 'cannot disable ESFAPIWatch; refusing to stop the API' }
  $WatchDisabled = [bool]$watchObj.watchDisabled
  $stop = Invoke-Remote -Label 'stop' -Script {
    $res = [ordered]@{}
    $res.stoppedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    for ($i = 0; $i -lt 5; $i++) {
      $conns = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
      if (-not $conns) { break }
      $conns | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
      Start-Sleep -Seconds 1
    }
    $res.listening = [bool](Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
    $res | ConvertTo-Json -Compress
  }
  $stopObj = $stop | ConvertFrom-Json
  $DowntimeStart = $stopObj.stoppedAt
  Log "stop stoppedAt=$($stopObj.stoppedAt) stillListening=$($stopObj.listening)"
  if ($stopObj.listening) { throw 'API is still listening on port 3000 after stop' }
  $Stopped = $true
  Stage-End 'STOP'

  # ============================================================== MIGRATE
  Stage-Start 'MIGRATE'
  $mig = Invoke-Remote -Label 'migrate' -ArgumentList @($RemoteBundle, $RemoteCheckJs, $localHashes['scripts/migrate.js']) -Script {
    param($bundle, $checkJs, $expectedMigrateSha)
    $serverDir = 'C:\esf\server'
    $nodeExe = 'C:\esf\node\node.exe'
    $npmCmd = 'C:\esf\node\npm.cmd'
    $env:Path = "C:\esf\node;$env:Path"
    $res = [ordered]@{}
    Expand-Archive -Path $bundle -DestinationPath $serverDir -Force -ErrorAction Stop
    $res.extracted = $true
    $res.migrateJsSha = (Get-FileHash (Join-Path $serverDir 'scripts\migrate.js') -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    if ($res.migrateJsSha -ne $expectedMigrateSha) { throw 'extracted migrate.js does not match the bundle' }
    New-Item -ItemType Directory -Force -Path 'C:\esf\logs' -ErrorAction Stop | Out-Null
    Push-Location $serverDir
    try {
      $npmLog = 'C:\esf\logs\server-bundle-npm.log'
      & $npmCmd install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com 2>&1 | Out-File -FilePath $npmLog -Encoding utf8
      $res.npmCode = $LASTEXITCODE
      $res.npmTail = ((Get-Content $npmLog -Tail 6 -ErrorAction SilentlyContinue) -join ' | ')
      if ($res.npmCode -ne 0) { throw "npm install failed with exit $($res.npmCode)" }
      $res.pre = ((& $nodeExe $checkJs 'pre-migrate' 2>&1 | Out-String).Trim())
      & $nodeExe 'scripts\migrate.js' 2>&1 | Out-Null
      $res.migrateCode = $LASTEXITCODE
      $res.post = ((& $nodeExe $checkJs 'post-migrate' 2>&1 | Out-String).Trim())
      if ($res.migrateCode -ne 0) { throw "migrate failed with exit $($res.migrateCode)" }
      $logPath = 'C:\esf\logs\migrate.log'
      $res.migrateLogExists = (Test-Path $logPath)
      if ($res.migrateLogExists) {
        $bytes = [System.IO.File]::ReadAllBytes($logPath)
        $res.migrateLogSize = $bytes.Length
        $res.migrateLogB64 = [Convert]::ToBase64String($bytes)
      }
    } finally {
      Pop-Location
    }
    $res | ConvertTo-Json -Depth 4 -Compress
  }
  $migObj = $mig | ConvertFrom-Json
  Log "migrate npmCode=$($migObj.npmCode) npmTail=$($migObj.npmTail)"
  Log "migrate pre=$($migObj.pre)"
  Log "migrate code=$($migObj.migrateCode)"
  Log "migrate post=$($migObj.post)"
  Log "migrate remote migrate.js sha256=$($migObj.migrateJsSha) local=$($localHashes['scripts/migrate.js'])"
  if ($migObj.migrateLogExists) {
    $migText = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($migObj.migrateLogB64))
    $migLocal = Join-Path $LogDir "migrate-remote-$Stamp.log"
    [System.IO.File]::WriteAllText($migLocal, $migText, $Utf8NoBom)
    Log "migrate utf8 log saved $migLocal size=$($migObj.migrateLogSize)"
    foreach ($ln in ($migText -split "`r?`n" | Select-Object -Last 12)) { Log "migrate.log| $ln" }
  } else {
    Log 'migrate utf8 log NOT found on host (C:\esf\logs\migrate.log)'
  }
  Stage-End 'MIGRATE'

  # ============================================================== START
  Stage-Start 'START'
  $start = Invoke-Remote -Label 'start' -Script {
    $res = [ordered]@{}
    $res.runCode = -1
    for ($i = 0; $i -lt 3; $i++) {
      & schtasks.exe /run /tn ESFAPI 2>&1 | Out-Null
      $res.runCode = $LASTEXITCODE
      if ($LASTEXITCODE -eq 0) { break }
      Start-Sleep -Seconds 3
    }
    $ok = $false
    for ($i = 0; $i -lt 30; $i++) {
      Start-Sleep -Seconds 2
      try { $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5; if ($h.ok) { $ok = $true; $res.health = [ordered]@{ ok = $h.ok; db = $h.data.db; version = $h.data.version }; break } } catch { }
    }
    $res.ok = $ok
    $res.upAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    $conn = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
      $p = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
      if ($p) { $res.pid = $p.Id; $res.started = $p.StartTime.ToString('yyyy-MM-ddTHH:mm:sszzz') }
    }
    $res | ConvertTo-Json -Depth 5 -Compress
  }
  $startObj = $start | ConvertFrom-Json
  $DowntimeEnd = $startObj.upAt
  Log "start runCode=$($startObj.runCode) ok=$($startObj.ok) upAt=$($startObj.upAt) pid=$($startObj.pid) apiStarted=$($startObj.started)"
  if (-not $startObj.ok) { throw 'API did not come back healthy after start' }
  Stage-End 'START'

  # ============================================================== VERIFY
  Stage-Start 'VERIFY'
  $ver = Invoke-Remote -Label 'verify' -ArgumentList @($RemoteCheckJs) -Script {
    param($checkJs)
    $res = [ordered]@{}
    $res.checkedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    try { $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5; $res.health = [ordered]@{ ok = $h.ok; db = $h.data.db; version = $h.data.version; uptimeSec = $h.data.uptimeSec } } catch { $res.health = 'ERR ' + $_.Exception.Message }
    try {
      $c = Invoke-RestMethod 'http://127.0.0.1:3000/api/config' -TimeoutSec 5
      $res.config = [ordered]@{ ok = $c.ok; version = $c.data.version; latestVersion = $c.data.latestVersion; updateFeedUrl = $c.data.updateFeedUrl; db = $c.data.db; maintenance = $c.data.maintenance; minLauncherVersion = $c.data.minLauncherVersion; noticeSource = $c.data.noticeSource }
    } catch { $res.config = 'ERR ' + $_.Exception.Message }
    $res.db = ((& 'C:\esf\node\node.exe' $checkJs 'post-deploy' 2>&1 | Out-String).Trim())
    $res.migrateJsSha = (Get-FileHash 'C:\esf\server\scripts\migrate.js' -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    $res | ConvertTo-Json -Depth 6 -Compress
  }
  Log "verify $ver"
  Stage-End 'VERIFY'
  Log 'RESULT SUCCESS'
} catch {
  Log "ERROR $($_.Exception.Message)"
  if ($Stopped -and $RemoteSrcZip) { Invoke-Rollback $_.Exception.Message }
  Log 'RESULT FAILED'
  $exitCode = 1
} finally {
  if ($s) {
    if ($WatchDisabled) {
      try {
        $re = Invoke-Remote -Label 'watcher-enable' -Script {
          & schtasks.exe /change /tn 'ESFAPIWatch' /enable 2>&1 | Out-Null
          $LASTEXITCODE
        }
        Log "watcher re-enabled code=$re"
      } catch { Log "watcher re-enable FAILED: $($_.Exception.Message)" }
    }
    Remove-PSSession $s -ErrorAction SilentlyContinue
  }
  Log "downtime start=$DowntimeStart end=$DowntimeEnd"
  Log "remote bundle=$RemoteBundle"
  Log "backup src=$RemoteSrcZip"
  Log "backup db=$RemoteDbDump"
  Log 'ROLLBACK MANUAL: kill port 3000 -> Expand-Archive <backup src zip> -DestinationPath C:\esf\server -Force -> schtasks /run /tn ESFAPI'
  Log 'ROLLBACK DB (only if a migration was applied; none expected): restore <backup db sql> with a root account (esf_backup is read only)'
  Log "deploy end exit=$exitCode log=$LogFile"
}
exit $exitCode
