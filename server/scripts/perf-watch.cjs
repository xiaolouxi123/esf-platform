'use strict';
/**
 * ESF perf-watch: 5s samples while players are online, 60s when idle.
 * Logs per-server players/FPS plus host CPU/free memory/NIC throughput.
 *
 * Output is split per day so the file never grows without bound:
 *   C:\esf\logs\perf-watch-YYYY-MM-DD.csv
 * Env overrides:
 *   ESF_PERF_DIR        output directory (default C:/esf/logs)
 *   ESF_PERF_LOG        pin to one fixed file (disables day splitting)
 *   ESF_PERF_MAX_BYTES  per-file cap in bytes (default 8 MiB, then .1/.2 ...)
 *   ESF_PERF_MAX_KBPS   sanity ceiling per sample (default 1000000 kbps)
 *   ESF_PERF_PID_FILE   pid file location (default C:/esf/logs/perf-watch.pid)
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

let Query;
try { ({ Query } = require('goldsrc-query')); }
catch { ({ Query } = require('C:/esf/server/node_modules/goldsrc-query')); }

const OUT_DIR = process.env.ESF_PERF_DIR || 'C:/esf/logs';
const OUT_FIXED = process.env.ESF_PERF_LOG || '';
const MAX_BYTES = Number(process.env.ESF_PERF_MAX_BYTES || 8 * 1024 * 1024);
// Sanity ceiling for a single sample; anything above this is a counter jump,
// not traffic. 1 Gbps is far above anything this host has ever shown.
const MAX_KBPS = Number(process.env.ESF_PERF_MAX_KBPS || 1000000);
const HEADER = 'time,total_players,evm27015_players,evm27016_players,fcx27017_players,evm27015_fps,evm27016_fps,fcx27017_fps,cpu_pct,free_mb,tx_kbps,rx_kbps\n';
const SERVERS = [
  { key: 'evm-27015', port: 27015 },
  { key: 'evm-27016', port: 27016 },
  { key: 'fcx-27017', port: 27017 },
];
const RCON = 'moo';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function cpuTimes() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

// netstat -e prints a fixed table whose labels are localised (on a Chinese
// Windows the label bytes are GBK and decode as mojibake):
//
//   <label>  <received>  <sent>   <- row 0: byte totals
//   <label>  <received>  <sent>   <- row 1: unicast packets
//   <label>  <received>  <sent>   <- row 2: non-unicast packets
//   ...
//
// The old regex (/^\s*\S+\s+(\d{4,})\s+(\d{4,})\s*$/) matched the byte row
// AND both packet rows - the localised labels carry no space, so every one of
// them looked like "<one token> <n> <n>" - and the code then relied on "first
// match wins". Parse by position instead and cross-check the byte row against
// the unicast-packet row: byte totals can never be smaller than the packet
// count, so a swapped, truncated or otherwise broken table is rejected.
function netBytes() {
  try {
    const text = execFileSync('netstat', ['-e'], { encoding: 'utf8', windowsHide: true });
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(\D[^\d]*?)\s+([\d,]+)\s+([\d,]+)\s*$/.exec(line);
      if (!m) continue;
      const rx = Number(m[2].replace(/,/g, ''));
      const tx = Number(m[3].replace(/,/g, ''));
      if (!Number.isSafeInteger(rx) || !Number.isSafeInteger(tx)) continue;
      rows.push({ rx, tx });
    }
    if (rows.length < 2) return null;
    const bytes = rows[0];
    const packets = rows[1];
    if (bytes.rx < packets.rx || bytes.tx < packets.tx) return null;
    return bytes;
  } catch { /* ignore */ }
  return null;
}

// Turn two counter samples into kbps.
// sane=false when a counter went backwards (adapter reset / link flap) or the
// derived rate is beyond MAX_KBPS - the caller then leaves the cell empty and
// re-baselines instead of writing a negative or absurd rate.
function netRates(prev, cur, sec) {
  const rxKbpsNum = ((cur.rx - prev.rx) * 8) / sec / 1000;
  const txKbpsNum = ((cur.tx - prev.tx) * 8) / sec / 1000;
  const sane = cur.rx >= prev.rx && cur.tx >= prev.tx
    && rxKbpsNum <= MAX_KBPS && txKbpsNum <= MAX_KBPS;
  return { sane, tx: txKbpsNum.toFixed(1), rx: rxKbpsNum.toFixed(1) };
}

const PID_FILE = process.env.ESF_PERF_PID_FILE || 'C:/esf/logs/perf-watch.pid';

function alreadyRunning() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    if (!pid || pid === process.pid) return false;
    process.kill(pid, 0);
    return true;
  } catch { return false; }
}

// Resolve the output file for one sample. One file per day; when a single day
// file passes MAX_BYTES the sample rolls over to perf-watch-<day>.1.csv, .2 ...
function resolveOut(stamp) {
  if (OUT_FIXED) return OUT_FIXED;
  const day = stamp.slice(0, 10);
  const base = path.join(OUT_DIR, `perf-watch-${day}.csv`);
  const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  if (!fs.existsSync(base) || sizeOf(base) <= MAX_BYTES) return base;
  for (let i = 1; i <= 99; i += 1) {
    const cand = path.join(OUT_DIR, `perf-watch-${day}.${i}.csv`);
    if (!fs.existsSync(cand) || sizeOf(cand) <= MAX_BYTES) return cand;
  }
  return base;
}

function ensureHeader(file) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, HEADER);
}

async function queryServer(server) {
  const q = new Query('127.0.0.1', server.port, 1200);
  try {
    q.connect();
    const info = await q.serverInfo();
    let fps = null;
    try {
      await q.connectRcon(RCON);
      // One stats sample is jittery (40-80 right after a map change); take the
      // median of 3 so normal movement is not logged as a fault.
      const samples = [];
      for (let i = 0; i < 3; i += 1) {
        const r = await q.sendRcon('stats');
        const m = /\s([\d.]+)\s+(\d+)\s*$/.exec(String(r.data || '').replace(/\0/g, '').trim());
        if (m) samples.push(Number(m[1]));
        await sleep(300);
      }
      if (samples.length) {
        samples.sort((a, b) => a - b);
        fps = samples[Math.floor(samples.length / 2)];
      }
    } catch { /* rcon optional */ }
    return { players: Number(info.players) || 0, fps };
  } catch {
    return { players: 0, fps: null };
  } finally {
    try { q.close(); } catch { /* ignore */ }
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (alreadyRunning()) { console.log('perf-watch already running'); process.exit(0); }
  fs.writeFileSync(PID_FILE, String(process.pid));
  process.on('exit', () => {
    try {
      if (Number(fs.readFileSync(PID_FILE, 'utf8').trim()) === process.pid) fs.unlinkSync(PID_FILE);
    } catch { /* ignore */ }
  });
  let prevCpu = cpuTimes();
  let prevNet = netBytes();
  let prevNetAt = Date.now();
  // Set when the interface counters moved backwards; the following sample is
  // dropped as well, because the counter can jump back up on re-register.
  let netResync = false;
  let lastLog = 0;

  for (;;) {
    const started = Date.now();
    const results = await Promise.all(SERVERS.map(queryServer));
    const total = results.reduce((a, r) => a + r.players, 0);

    const now = Date.now();
    const cpu = cpuTimes();
    const dtTotal = Math.max(1, cpu.total - prevCpu.total);
    const dtIdle = Math.max(0, cpu.idle - prevCpu.idle);
    const cpuPct = Math.max(0, Math.min(100, (1 - dtIdle / dtTotal) * 100));
    prevCpu = cpu;

    const net = netBytes();
    let txKbps = '', rxKbps = '';
    if (net && prevNet) {
      const sec = Math.max(1, (now - prevNetAt) / 1000);
      const r = netRates(prevNet, net, sec);
      if (r.sane && !netResync) {
        txKbps = r.tx;
        rxKbps = r.rx;
      }
      netResync = !r.sane;
      prevNet = net;
      prevNetAt = now;
    } else {
      prevNet = net;
      prevNetAt = now;
    }

    // Log every sample while someone is playing; idle heartbeat every 60s.
    if (total > 0 || now - lastLog >= 60000) {
      const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
      const row = [
        stamp,
        total,
        results[0].players,
        results[1].players,
        results[2].players,
        results[0].fps ?? '',
        results[1].fps ?? '',
        results[2].fps ?? '',
        cpuPct.toFixed(1),
        (os.freemem() / 1048576).toFixed(0),
        txKbps,
        rxKbps,
      ].join(',');
      const file = resolveOut(stamp);
      ensureHeader(file);
      fs.appendFileSync(file, row + '\n');
      lastLog = now;
    }

    const elapsed = Date.now() - started;
    await sleep(total > 0 ? Math.max(1000, 5000 - elapsed) : Math.max(1000, 60000 - elapsed));
  }
}

main().catch((err) => {
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const file = resolveOut(stamp);
    ensureHeader(file);
    fs.appendFileSync(file, '# fatal ' + new Date().toISOString() + ' ' + err.stack + '\n');
  } catch { /* ignore */ }
  process.exit(1);
});
