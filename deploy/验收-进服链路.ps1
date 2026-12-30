# ESF 进服链路验收（V3 真机）
#
# 双击 验收-进服链路.bat 就会跑这个脚本，做四件事：
#   ① 真进程命令行里有没有 +connect（参数有没有真的送到真正的游戏进程）
#   ② 引擎控制台日志里有没有出现 Connection accepted（到底连上没有）
#   ③ 本地库里这张票有没有被消费（服务端认不认这个凭证）
#   ④ presence 上报的状态（平台侧看到的玩家状态对不对）
#
# 全程在本机跑：MySQL(3307) + 后端(3000) + 一个本机 listen server + 一个真客户端。
# 不碰 217 / 114，不连公网服。
#
# 用法：
#   验收-进服链路.bat              （默认用 fcx-1v1-1 / 127.0.0.1:27016）
#   验收-进服链路.bat -ServerKey fcx-1v1-2 -Port 27017

param(
  [string]$Root = 'C:\Users\Administrator\Desktop\esf-launcher',
  [string]$ServerKey = 'fcx-1v1-1',
  [int]$Port = 27016,
  [string]$Map = 'esf_cell',
  [string]$User = 'demo',
  [string]$Pass = 'demo12345'
)

$ErrorActionPreference = 'Continue'
$Run = Join-Path $Root '.run'
$Server = Join-Path $Root 'server'
New-Item -ItemType Directory -Force -Path $Run | Out-Null

function Test-Tcp([string]$targetHost, [int]$port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect($targetHost, $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(1200) -and $client.Connected
    $client.Close()
    return $ok
  } catch { return $false }
}

function Find-GameDir {
  $candidates = @(
    (Join-Path $env:APPDATA 'esf-launcher\settings.json'),
    (Join-Path $env:APPDATA 'esf-launcher-review\settings.json'),
    (Join-Path $env:APPDATA 'esf-launcher-test\settings.json'),
    (Join-Path $Root 'esf-launcher\config.json')
  )
  foreach ($file in $candidates) {
    if (-not (Test-Path -LiteralPath $file)) { continue }
    try {
      $cfg = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($cfg.hlPath -and $cfg.esfModDir -and (Test-Path -LiteralPath $cfg.hlPath)) {
        return [pscustomobject]@{ hlPath = $cfg.hlPath; modDir = $cfg.esfModDir }
      }
    } catch { }
  }
  return $null
}

Write-Host ''
Write-Host '==================================================' -ForegroundColor Cyan
Write-Host ' ESF 进服链路验收（V3）' -ForegroundColor Cyan
Write-Host '==================================================' -ForegroundColor Cyan
Write-Host ''

# ---------- 1/4 本地数据库 ----------
Write-Host '[1/4] 本地数据库（3307）…' -ForegroundColor Cyan
if (-not (Test-Tcp '127.0.0.1' 3307)) {
  Push-Location $Server
  try { & node.exe scripts\dev-db.cjs start } finally { Pop-Location }
  Start-Sleep -Seconds 4
}
if (Test-Tcp '127.0.0.1' 3307) { Write-Host '  MySQL OK' -ForegroundColor Green }
else { Write-Host '  MySQL 没起来，看 .run\mysqld.err' -ForegroundColor Red; Read-Host '回车退出'; exit 1 }

# ---------- 2/4 后端 API ----------
Write-Host '[2/4] 后端 API（3000）…' -ForegroundColor Cyan
$apiOk = $false
try {
  $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 3
  if ($h.ok -eq $true) { $apiOk = $true }
} catch { }
if (-not $apiOk) {
  $p = Start-Process -FilePath 'node' -ArgumentList 'src/server.js' -WorkingDirectory $Server `
    -RedirectStandardOutput (Join-Path $Run 'api.out.log') `
    -RedirectStandardError (Join-Path $Run 'api.err.log') `
    -PassThru -WindowStyle Hidden
  $p.Id | Set-Content (Join-Path $Run 'api.pid')
  Start-Sleep -Seconds 5
  try {
    $h = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 3
    if ($h.ok -eq $true) { $apiOk = $true }
  } catch { }
}
if ($apiOk) { Write-Host '  API OK' -ForegroundColor Green }
else { Write-Host '  API 启动失败，看 .run\api.err.log' -ForegroundColor Red; Read-Host '回车退出'; exit 1 }

# ---------- 3/4 本机 listen server ----------
$game = Find-GameDir
if (-not $game) {
  Write-Host '  找不到游戏目录：先把启动器的游戏目录选好（或填 esf-launcher\config.json）' -ForegroundColor Red
  Read-Host '回车退出'; exit 1
}
Write-Host '[3/4] 本机 listen server…' -ForegroundColor Cyan
Write-Host ('  游戏主程序：' + $game.hlPath)
Write-Host ('  模组目录：' + $game.modDir)

$modName = Split-Path -Leaf $game.modDir
$listenArgs = @('-game', $modName, '-window', '-w', '1024', '-h', '640', '-port', "$Port", '+map', $Map, '+sv_lan', '1', '+maxplayers', '4')
$listen = Start-Process -FilePath $game.hlPath -ArgumentList $listenArgs -WorkingDirectory (Split-Path -Parent $game.hlPath) -PassThru
$listen.Id | Set-Content (Join-Path $Run 'listen.pid')
Write-Host ('  listen server pid=' + $listen.Id + ' 端口=' + $Port + ' 地图=' + $Map)

$up = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Tcp '127.0.0.1' $Port) { $up = $true; break }
}
if ($up) { Write-Host '  listen server 端口已就绪' -ForegroundColor Green }
else { Write-Host '  listen server 端口没起来，继续跑（结果里会体现）' -ForegroundColor Yellow }

# ---------- 4/4 进服链路核对 ----------
Write-Host '[4/4] 进服链路核对…' -ForegroundColor Cyan
Write-Host '  （会真的拉起一个客户端，验完可以手动关掉）'
Write-Host ''

$worker = Join-Path $PSScriptRoot 'verify-launch-chain.cjs'
$outFile = Join-Path $Run 'verify-launch-chain.out.log'
$nodeArgs = @(
  $worker,
  '--root', $Root,
  '--hl', $game.hlPath,
  '--mod', $game.modDir,
  '--address', ('127.0.0.1:' + $Port),
  '--server-key', $ServerKey,
  '--user', $User,
  '--pass', $Pass,
  '--api', 'http://127.0.0.1:3000'
)
& node.exe @nodeArgs 2>&1 | Tee-Object -FilePath $outFile

Write-Host ''
Write-Host '==================================================' -ForegroundColor Cyan
Write-Host ' 验收结果' -ForegroundColor Cyan
Write-Host '==================================================' -ForegroundColor Cyan

$json = $null
foreach ($line in (Get-Content -LiteralPath $outFile -ErrorAction SilentlyContinue)) {
  if ($line -like '*##RESULT##*') { $json = $line.Substring($line.IndexOf('##RESULT##') + 10) }
}
if (-not $json) {
  Write-Host ' 没拿到结果，详见 .run\verify-launch-chain.out.log' -ForegroundColor Red
  Read-Host '回车退出'; exit 1
}
$r = $json | ConvertFrom-Json

if ($r.argsDelivered) { Write-Host ' ① 参数送达真进程：PASS（+connect 已在真进程命令行里）' -ForegroundColor Green }
else { Write-Host (' ① 参数送达真进程：FAIL（缺 ' + ($r.missingArgs -join ', ') + '）') -ForegroundColor Red }

if ($r.engineState -eq 'connected') { Write-Host ' ② 引擎日志确认连接：PASS（Connection accepted）' -ForegroundColor Green }
elseif ($r.engineState -eq 'failed') { Write-Host (' ② 引擎日志确认连接：FAIL（' + $r.engineDetail + '）') -ForegroundColor Red }
else { Write-Host ' ② 引擎日志确认连接：FAIL（90 秒内没有出现连接成功记录）' -ForegroundColor Red }

if ($r.tokenUsed -and $r.tokenUsed -ne 'not-used' -and $r.tokenUsed -ne 'not-found') { Write-Host (' ③ 凭证被服务端消费：PASS（' + $r.tokenUsed + '）') -ForegroundColor Green }
else { Write-Host (' ③ 凭证被服务端消费：待确认（' + $r.tokenUsed + '，本地服没装 platform_auth 插件时会这样）') -ForegroundColor Yellow }

if ($r.presenceState) { Write-Host (' ④ presence 上报状态：' + $r.presenceState) -ForegroundColor Cyan }
else { Write-Host ' ④ presence 上报状态：（库里还没有这条记录，平台客户端同时开着才会有）' -ForegroundColor Yellow }

Write-Host ''
Write-Host (' 票绑定地址：' + $r.ticketAddress + '    本次实测地址：' + $r.address)
Write-Host (' 日志：' + (Join-Path $Run 'verify-launch-chain.out.log'))
Write-Host ' 详细日志：' + (Join-Path $game.modDir 'esf_launcher.log')
Write-Host ''
Write-Host ' 本机 MySQL / 后端 / listen server 都还开着；要停就关掉这个窗口后执行 deploy\启动本地测试服.bat 里的停服步骤。'
Read-Host '按回车关闭'
