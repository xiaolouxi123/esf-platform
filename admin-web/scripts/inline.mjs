// 把 dist-review 里的 JS / CSS 内联进 index.html，产出单个可双击打开的审核版。
// 不引第三方插件：产物结构固定（一个入口 JS、一个 CSS），正则替换就够。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist-review');
const indexPath = join(dist, 'index.html');
let html = readFileSync(indexPath, 'utf8');

let scripts = 0;
let styles = 0;

html = html.replace(/<script type="module"(?: crossorigin)? src="([^"]+)"><\/script>/g, (match, src) => {
  scripts += 1;
  const code = readFileSync(join(dist, src), 'utf8')
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\!--');
  return '<script type="module">' + code + '</script>';
});

html = html.replace(/<link rel="stylesheet"(?: crossorigin)? href="([^"]+)">/g, (match, href) => {
  styles += 1;
  const css = readFileSync(join(dist, href), 'utf8');
  return '<style>' + css + '</style>';
});

html = html.replace(/<link rel="modulepreload"[^>]*>\s*/g, '');

if (scripts !== 1 || styles !== 1) {
  throw new Error('预期 1 个入口脚本和 1 个样式表，实际 ' + scripts + ' / ' + styles + '；检查 vite 配置');
}
// data: 开头的内联图标不算外链，单独放行
if (/<script[^>]+ src=|<link[^>]+ href="(?!data:)/.test(html)) {
  throw new Error('审核版里还残留外链资源');
}

writeFileSync(indexPath, html);
console.log('[inline] 已生成单文件审核版: ' + indexPath + ' (' + Math.round(html.length / 1024) + ' KB)');
