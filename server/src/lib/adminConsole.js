'use strict';

/**
 * 管理台（值班台）静态包的定位。
 *
 * 默认读仓库里的 admin-web/dist（本地开发与打包好的 bundle 都在这）；
 * 线上可以用 ADMIN_WEB_DIR 指到 bundle 之外的目录。
 * 目录里没有 index.html 就不对外提供，也不告诉客户端「有管理台」。
 */

const fs = require('fs');
const path = require('path');
const env = require('../env');

function adminWebDir() {
  return path.resolve(env.adminWebDir);
}

function isAvailable() {
  try {
    return fs.existsSync(path.join(adminWebDir(), 'index.html'));
  } catch {
    return false;
  }
}

module.exports = { adminWebDir, isAvailable };
