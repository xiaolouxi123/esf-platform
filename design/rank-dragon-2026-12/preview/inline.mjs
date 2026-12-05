import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = path.join(here, 'dist');
let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');

html = html.replace(/<link[^>]+rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (match, href) => {
  if (/^https?:/.test(href)) return match;
  const css = fs.readFileSync(path.join(dist, href.replace(/^\.\//, '')), 'utf8');
  return '<style>\n' + css + '\n</style>';
});

html = html.replace(/<script[^>]+type="module"[^>]+src="([^"]+)"[^>]*><\/script>/g, (match, src) => {
  const js = fs.readFileSync(path.join(dist, src.replace(/^\.\//, '')), 'utf8').replace(/<\/script/g, '<\\/script');
  return '<script type="module">\n' + js + '\n</script>';
});

const out = path.join(here, '..', 'preview.html');
fs.writeFileSync(out, html, 'utf8');
console.log('written', out, html.length);
