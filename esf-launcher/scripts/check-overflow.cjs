/**
 * 窄窗横向溢出守门：1366×768 / 1180×780 / 1100×760 三档 × 八个页面。
 * 只断言横向（页面不应出现横向滚动条）；纵向允许滚动。
 * 用法：node scripts/check-overflow.cjs   （需要 dev 实例带 --remote-debugging-port，默认 9331）
 */
const http = require('http');

const PORT = process.env.CDP_PORT || 9331;
const SIZES = [
  { w: 1366, h: 768 },
  { w: 1180, h: 780 },
  { w: 1100, h: 760 },
];
const PAGES = [
  { label: '大厅', kind: 'nav' },
  { label: '排位', kind: 'nav' },
  { label: '约战', kind: 'nav' },
  { label: '服务器', kind: 'nav' },
  { label: '资源库', kind: 'nav' },
  { label: '管理台', kind: 'nav' },
  { label: '频道', kind: 'tile' },
  { label: '私聊', kind: 'tile' },
];
const DECOR = '.hero-art, .hero-glow, .hero-sweep, .dragon-backdrop, .dragon-backdrop *';

function get(path) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path }, (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve(JSON.parse(body)));
      })
      .on('error', reject);
  });
}

async function main() {
  const targets = await get('/json');
  const page = targets.find((item) => item.type === 'page');
  if (!page) throw new Error('没有找到 page target');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const messageId = ++id;
      pending.set(messageId, resolve);
      ws.send(JSON.stringify({ id: messageId, method, params }));
    });
  const evaluate = async (expression) => {
    const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return out.result?.result?.value;
  };

  const clickFor = (label, kind) =>
    kind === 'nav'
      ? `(()=>{const t=[...document.querySelectorAll('.nav-item')].find(el=>el.textContent.trim().includes(${JSON.stringify(label)}));t?.click();return !!t})()`
      : `(()=>{const t=[...document.querySelectorAll('.game-tile--tool')].find(el=>(el.querySelector('small')?.textContent||'').trim()===${JSON.stringify(label)});t?.click();return !!t})()`;

  const measure = (label) =>
    evaluate(`(()=>{
      const overflowX = document.documentElement.scrollWidth - innerWidth;
      const bad = [];
      for (const el of document.querySelectorAll('.workspace *, .center *')) {
        if (el.matches(${JSON.stringify(DECOR)})) continue;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (box.right > innerWidth + 1) bad.push({ cls: String(el.className).slice(0, 48), right: Math.round(box.right) });
      }
      return { page: ${JSON.stringify(label)}, w: innerWidth, overflowX, bad: bad.slice(0, 4) };
    })()`);

  const failures = [];
  for (const size of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: size.w,
      height: size.h,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    for (const item of PAGES) {
      await evaluate(clickFor(item.label, item.kind));
      await new Promise((resolve) => setTimeout(resolve, 700));
      const result = await measure(item.label);
      if (result.overflowX > 0 || result.bad.length) failures.push({ size: `${size.w}x${size.h}`, ...result });
    }
  }

  await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  ws.close();

  if (failures.length === 0) {
    console.log(`横向溢出守门通过：${SIZES.map((s) => `${s.w}x${s.h}`).join('、')} × ${PAGES.length} 页`);
    return;
  }
  console.error(`横向溢出守门失败：${failures.length} 处`);
  for (const item of failures) console.error(' -', JSON.stringify(item));
  process.exitCode = 1;
}

main().catch((error) => {
  console.error('check-overflow 执行失败：', error.message);
  process.exitCode = 1;
});
