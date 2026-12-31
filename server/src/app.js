'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const env = require('./env');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const securityHeaders = require('./middleware/securityHeaders');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(securityHeaders);

// 请求 ID：贯穿 API、Service、审计与错误响应。前端报错时把它带上，运维能直接定位到那一笔。
// 调用方可以自己带 X-Request-Id（8~64 位字母数字与 . _ -），否则服务端生成。
app.use((req, res, next) => {
  const incoming = String(req.get('x-request-id') || '').trim();
  const id = /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
});

app.use(express.json({ limit: '32kb' }));

// 平台接口大多是 JSON，成员名单/状态每秒轮询；gzip 能把 12KB 的名单压到 6.8KB，
// 2KB 的在线状态压到 249B。弱网和 12Mbps 小带宽机器上这比加机器更直接。
function gzipJson(req, res, next) {
  const accept = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/.test(accept) || req.method === 'HEAD') return next();

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.headersSent) return originalJson(body);
    let raw;
    try {
      raw = Buffer.from(JSON.stringify(body));
    } catch {
      return originalJson(body);
    }
    if (raw.length < 1024) {
      res.setHeader('Content-Length', raw.length);
      return originalJson(body);
    }
    zlib.gzip(raw, (err, compressed) => {
      if (err) return originalJson(body);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', compressed.length);
      res.end(compressed);
    });
    return res;
  };
  next();
}
app.use(gzipJson);

app.use('/api', require('./routes/health'));
app.use('/api', require('./routes/config'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/me'));
app.use('/api', require('./routes/launch'));
app.use('/api', require('./routes/launchReport'));
app.use('/api', require('./routes/servers'));
app.use('/api', require('./routes/plugins'));
app.use('/api', require('./routes/assets'));
app.use('/api', require('./routes/assetsAdmin'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/presence'));
app.use('/api', require('./routes/members'));
app.use('/api', require('./routes/chat'));
app.use('/api/dm', require('./routes/dm'));
app.use('/api', require('./routes/titles'));
app.use('/api', require('./routes/economy'));
app.use('/api', require('./routes/ranked'));
app.use('/api', require('./routes/challenges'));
app.use('/api', require('./routes/favorites'));
app.use('/api/ranks', require('./routes/ranks'));
app.use('/api', require('./routes/ops'));
app.use('/api', require('./routes/pullEvents'));

// electron-updater 的差量更新会发多段 Range（bytes=a-b,c-d），
// Express 自带的 static 只支持单段，会回 200 整包导致退化成全量下载。
// 这里补一个 multipart/byteranges 响应，让 0.2.x 更新只下变化的那 1MB。
function multiRangeUpdates(req, res, next) {
  const header = req.headers.range;
  if (!header || !/^bytes=/i.test(header)) return next();

  const specs = header
    .replace(/^bytes=/i, '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (specs.length < 2 || specs.length > 64) return next();

  const name = path.basename(decodeURIComponent(req.path));
  const root = path.resolve(env.updateDir);
  const file = path.resolve(root, name);
  if (!file.startsWith(root + path.sep)) return next();

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return next();

    const ranges = [];
    for (const spec of specs) {
      const match = /^(\d*)-(\d*)$/.exec(spec);
      if (!match) return next();
      let start = match[1] === '' ? null : Number(match[1]);
      let end = match[2] === '' ? null : Number(match[2]);
      if (start === null) {
        if (end === null || end <= 0) return next();
        start = Math.max(0, stat.size - end);
        end = stat.size - 1;
      } else if (end === null || end >= stat.size) {
        end = stat.size - 1;
      }
      if (start < 0 || start > end || start >= stat.size) return next();
      ranges.push([start, end]);
    }

    const boundary = `ESF_RANGE_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;
    res.status(206);
    res.setHeader('Content-Type', `multipart/byteranges; boundary=${boundary}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');

    (async () => {
      try {
        for (const [start, end] of ranges) {
          res.write(
            `--${boundary}\r\n` +
              'Content-Type: application/octet-stream\r\n' +
              `Content-Range: bytes ${start}-${end}/${stat.size}\r\n` +
              `Content-Length: ${end - start + 1}\r\n\r\n`
          );
          await new Promise((resolve, reject) => {
            const stream = fs.createReadStream(file, { start, end });
            stream.on('error', reject);
            stream.on('end', resolve);
            stream.pipe(res, { end: false });
          });
          res.write('\r\n');
        }
        res.end(`--${boundary}--\r\n`);
      } catch (streamErr) {
        res.destroy(streamErr);
      }
    })();
  });
}

// 启动器自动更新源：把 latest.yml / 安装包 / blockmap 放进 UPDATE_DIR
app.use(
  '/updates',
  multiRangeUpdates,
  express.static(env.updateDir, {
    fallthrough: true,
    maxAge: '1h',
    setHeaders(res, filePath) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      // latest.yml 必须实时：缓存住会导致客户端看不到新版本（updates 目录走 CDN/反代时尤其明显）
      if (/latest\.yml$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

// 官网（与 API / updates 同源，避免额外域名和证书配置）
const websiteDir = path.join(__dirname, '..', '..', 'website');
app.use(
  express.static(websiteDir, {
    index: 'index.html',
    maxAge: '10m',
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

// 管理台（值班台）：与 API 同源的静态单页应用。
// 页面本身不含任何数据，鉴权全靠 Bearer JWT（前端不带 Cookie），接口各自按能力守卫。
const adminConsole = require('./lib/adminConsole');
if (adminConsole.isAvailable()) {
  const adminDir = adminConsole.adminWebDir();
  // 只给「没有结尾斜杠」的那个地址补斜杠。Express 默认不区分结尾斜杠，
  // 写成 '/admin' 会把 '/admin/' 也接走，结果页面自己跳自己（ERR_TOO_MANY_REDIRECTS）。
  app.get(/^\/admin$/, (req, res) => res.redirect('/admin/'));
  app.use(
    '/admin',
    express.static(adminDir, {
      index: false,
      maxAge: '5m',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.get('/admin/*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(adminDir, 'index.html'));
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
