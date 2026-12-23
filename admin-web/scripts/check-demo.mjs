// 构建审核版前核对：演示用的能力矩阵必须和服务端那份逐项一致。
// 演示版里「运营看得到什么、点什么会 403」全靠这份表；对不上的话审核版会骗人。
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const server = require(join(here, '..', '..', 'server', 'src', 'services', 'permissions.js'));
const demo = await import(pathToFileURL(join(here, '..', 'src', 'lib', 'demo', 'permissions.js')).href);

const problems = [];

// 对象按键排序后再比：顺序不同不算不一致
const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
};

const compare = (name, left, right) => {
  const a = JSON.stringify(stable(left));
  const b = JSON.stringify(stable(right));
  if (a !== b) problems.push(name + ' 不一致\n  服务端: ' + a + '\n  演示版: ' + b);
};

compare('CAPABILITIES', server.CAPABILITIES, demo.CAPABILITIES);
compare('CAPABILITY_LABELS', server.CAPABILITY_LABELS, demo.CAPABILITY_LABELS);
compare('STAFF_ROLES', server.STAFF_ROLES, demo.STAFF_ROLES);
compare('ADMIN_ROLES', server.ADMIN_ROLES, demo.ADMIN_ROLES);
compare('OPS_TARGET_ROLES', server.OPS_TARGET_ROLES, demo.OPS_TARGET_ROLES);
for (const role of ['ops', 'admin', 'owner', 'creator', 'user']) {
  compare('capabilitiesFor(' + role + ')', server.capabilitiesFor(role), demo.capabilitiesFor(role));
  for (const target of ['ops', 'admin', 'owner', 'creator', 'user']) {
    compare('canActOnRole(' + role + ', ' + target + ')', server.canActOnRole(role, target), demo.canActOnRole(role, target));
  }
}

if (problems.length) {
  console.error('[check-demo] 演示版权限矩阵与服务端不一致：\n' + problems.join('\n'));
  process.exit(1);
}
console.log('[check-demo] 权限矩阵与服务端一致（' + Object.keys(server.CAPABILITIES).length + ' 项能力）');
