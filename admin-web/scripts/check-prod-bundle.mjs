// 正式构建产物的门禁（评审方案 §3.2）：
//   - 产物里不能有演示数据、模拟接口、视角切换；
//   - 不能有调试令牌、硬编码账号、口令；
//   - index.html 不能有内联 <script> / <style>（CSP 只放行 'self'）。
// 用法：node scripts/check-prod-bundle.mjs [dist 目录]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(process.argv[2] || join(here, '..', 'dist'));

const FORBIDDEN = [
  ['演示数据', '演示数据标注'],
  ['demo-bar', '演示条样式'],
  ['切换视角', '视角切换'],
  ['createFixtures', '演示数据工厂'],
  ['demoRequest', '模拟接口'],
  ['demoUpload', '模拟上传'],
  ['demoDownloadAudit', '模拟导出'],
  ['esf:demo-change', '演示事件'],
  ['devduty_', '联调账号'],
  ['test-jwt', '调试令牌'],
  ['demo-token', '调试令牌'],
  ['?demo=1', '地址栏切演示'],
  ['?live=1', '地址栏切数据源'],
  ['__DEMO__', '未替换的编译期常量'],
];

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const problems = [];
const files = walk(dist);
if (!files.some((file) => file.endsWith('index.html'))) problems.push('产物里没有 index.html：' + dist);

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [needle, label] of FORBIDDEN) {
    if (text.includes(needle)) problems.push(file + ' 里出现「' + label + '」（' + needle + '）');
  }
  if (file.endsWith('.html')) {
    if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(text)) problems.push(file + ' 有内联 <script>，CSP script-src \'self\' 会拦');
    if (/<style[^>]*>[\s\S]*?\S[\s\S]*?<\/style>/i.test(text)) problems.push(file + ' 有内联 <style>，CSP style-src \'self\' 会拦');
  }
}

if (problems.length) {
  console.error('[check-prod-bundle] 正式产物不合格：\n' + problems.map((item) => '  - ' + item).join('\n'));
  process.exit(1);
}
console.log('[check-prod-bundle] 正式产物干净（' + files.length + ' 个文件，无演示数据 / 调试入口 / 内联脚本）');
