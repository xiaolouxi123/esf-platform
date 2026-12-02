// 焦点可视守门：键盘用户必须能看见焦点在哪。
// 判定：元素命中 :focus-visible 时，必须同时有可见 outline 或 box-shadow。
// 说明：Chromium 只在“最近一次交互是键盘”时让 :focus-visible 命中程序化 focus，
// 所以脚本先真实按一次 Tab 预热，否则会把所有元素误报成“没有焦点环”。
const http = require('http');

const PORT = process.env.CDP_PORT || 9331;

function get(path) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve(JSON.parse(body)));
      })
      .on('error', reject);
  });
}

(async () => {
  const target = (await get('/json')).find((item) => item.type === 'page');
  if (!target) throw new Error('没有找到页面 target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { ws.onopen = resolve; });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return result?.result?.value;
  };

  await send('Page.bringToFront');
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const pages = ['大厅', '排位', '约战', '服务器', '资源库', '管理台', '频道', '私聊'];
  const bad = [];

  for (const label of pages) {
    await evaluate(`(() => {
      const nav = [...document.querySelectorAll('.nav-item')].find((el) => el.textContent.trim() === ${JSON.stringify(label)});
      if (nav) { nav.click(); return; }
      const tile = [...document.querySelectorAll('.game-tile--tool')].find((el) => (el.querySelector('small')?.textContent || '').trim() === ${JSON.stringify(label)});
      if (tile) tile.click();
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 1200));

    const rows = await evaluate(`(() => {
      const selector = 'a[href],button,input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';
      const out = [];
      for (const el of document.querySelectorAll(selector)) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        if (rect.bottom < 0 || rect.top > innerHeight) continue;
        if (rect.right < 0 || rect.left > innerWidth) continue;
        const snap = () => {
          const style = getComputedStyle(el);
          return {
            outline: style.outlineStyle + '|' + style.outlineWidth + '|' + style.outlineColor,
            shadow: style.boxShadow,
            border: style.borderTopColor,
            bg: style.backgroundColor,
            image: style.backgroundImage,
            color: style.color,
          };
        };
        el.blur();
        const before = snap();
        el.focus();
        if (!el.matches(':focus-visible')) continue;
        const after = snap();
        const changed = before.outline !== after.outline
          || before.shadow !== after.shadow
          || before.border !== after.border
          || before.bg !== after.bg
          || before.image !== after.image
          || before.color !== after.color;
        if (changed) continue;
        out.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || '').slice(0, 48),
          text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').slice(0, 24),
        });
      }
      return out;
    })()`);

    for (const item of rows || []) bad.push({ page: label, ...item });
  }

  await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  ws.close();

  if (bad.length) {
    console.error(`焦点可视守门失败：${bad.length} 个元素聚焦后没有任何视觉指示`);
    for (const item of bad.slice(0, 10)) {
      console.error(`  [${item.page}] ${item.tag}.${item.cls} | ${item.text}`);
    }
    process.exit(1);
  }
  console.log(`焦点可视守门通过：${pages.length} 个页面，所有可聚焦元素都有焦点指示`);
})().catch((error) => {
  console.error(`焦点可视守门执行失败：${error.message}`);
  process.exit(1);
});
