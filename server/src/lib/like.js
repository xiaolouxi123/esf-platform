'use strict';

/**
 * LIKE 模糊匹配用的转义。
 *
 * 用户输入里的 % 和 _ 在 LIKE 里是通配符：搜「c_ops」会把「cXops」也搜出来，
 * 搜「100%」会匹配所有行。这里给 \ % _ 前面加反斜杠，配合 ESCAPE '\\' 使用。
 */

function escapeLike(text) {
  return String(text == null ? '' : text).replace(/[\\%_]/g, (ch) => '\\' + ch);
}

function likeContains(text) {
  return '%' + escapeLike(text) + '%';
}

function likePrefix(text) {
  return escapeLike(text) + '%';
}

module.exports = { escapeLike, likeContains, likePrefix };
