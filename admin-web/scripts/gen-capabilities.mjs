// 从服务端的能力矩阵生成指纹，写进 src/lib/capabilities.generated.js。
// 值班台构建时把指纹编进产物；运行时与 /api/admin/capabilities 返回的指纹比对，
// 不一致说明服务端能力矩阵变了而前端没跟着发版，页面整页拒绝，不默认放行。
//
// 用法：node scripts/gen-capabilities.mjs
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const server = require(join(here, '..', '..', 'server', 'src', 'services', 'permissions.js'));
const target = join(here, '..', 'src', 'lib', 'capabilities.generated.js');

const content =
  '// 由 scripts/gen-capabilities.mjs 从 server/src/services/permissions.js 生成，不要手改。\n' +
  '// 值班台构建时把它编进产物；运行时与 /api/admin/capabilities 返回的指纹比对，\n' +
  '// 不一致就整页拒绝（见 app/context.jsx）。\n' +
  'export const CAPABILITIES_VERSION = ' + server.CAPABILITIES_VERSION + ';\n' +
  "export const CAPABILITIES_DIGEST = '" + server.capabilitiesDigest() + "';\n";

let previous = '';
try {
  previous = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
} catch {
  previous = ''; // 第一次生成
}
if (previous === content) {
  console.log('[gen-capabilities] 指纹没变：' + server.capabilitiesDigest());
} else {
  writeFileSync(target, content);
  console.log('[gen-capabilities] 已更新：version=' + server.CAPABILITIES_VERSION + ' digest=' + server.capabilitiesDigest());
}
