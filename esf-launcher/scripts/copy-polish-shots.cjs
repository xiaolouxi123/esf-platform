/** 把打磨轮的改前/改后截图拷到审核版目录旁边，方便复核时一起看。 */
const fs = require('node:fs');
const path = require('node:path');

const src = path.resolve(__dirname, '..', 'shots', 'ui-polish');
const dst = process.argv[2];
if (!dst) {
  console.error('need <target dir>');
  process.exit(2);
}

function copyInto(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) copyInto(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.mkdirSync(dst, { recursive: true });
copyInto(path.join(src, 'before'), path.join(dst, 'before'));
copyInto(path.join(src, 'after'), path.join(dst, 'after'));
copyInto(path.join(src, 'pkg'), path.join(dst, '打包审核版实拍'));

let count = 0;
for (const dir of ['before', 'after', '打包审核版实拍']) {
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else count += 1;
    }
  };
  walk(path.join(dst, dir));
}
console.log('copied ' + count + ' files to ' + dst);
