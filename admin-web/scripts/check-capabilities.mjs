// 构建前核对：src/lib/capabilities.generated.js 里的指纹必须和服务端当前的一致。
// 服务端改了能力矩阵而没重新生成 → 构建失败（提醒先跑 node scripts/gen-capabilities.mjs）。
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const server = require(join(here, '..', '..', 'server', 'src', 'services', 'permissions.js'));
const generated = await import(pathToFileURL(join(here, '..', 'src', 'lib', 'capabilities.generated.js')).href);

const problems = [];
if (generated.CAPABILITIES_VERSION !== server.CAPABILITIES_VERSION) {
  problems.push('版本不一致：产物 ' + generated.CAPABILITIES_VERSION + '，服务端 ' + server.CAPABILITIES_VERSION);
}
if (generated.CAPABILITIES_DIGEST !== server.capabilitiesDigest()) {
  problems.push('指纹不一致：产物 ' + generated.CAPABILITIES_DIGEST + '，服务端 ' + server.capabilitiesDigest());
}

if (problems.length) {
  console.error('[check-capabilities] 能力指纹过期：\n' + problems.join('\n') + '\n先跑：node scripts/gen-capabilities.mjs');
  process.exit(1);
}
console.log('[check-capabilities] 能力指纹与服务端一致（version=' + server.CAPABILITIES_VERSION + '，digest=' + server.capabilitiesDigest() + '）');
