-- 061: 管理员重置密码后的临时密码有效期
--
-- 背景：重置密码生成的临时密码原来没有过期时间，也没有服务端强制改密。
-- 现在：重置时写一行（user_id 主键，重复重置覆盖），登录时校验是否过期；
-- must_change_password = 1 期间接口只放行「改密码 / 登出 / 读自己的资料」。
-- 只新增表，不改既有表结构；114 插件不读这张表。
-- 幂等，可重复执行。回滚见 server/sql/down/061_password_reset_grants.down.sql。

CREATE TABLE IF NOT EXISTS password_reset_grants (
  user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by BIGINT UNSIGNED NULL,
  KEY idx_password_reset_grants_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='管理员重置密码后的临时密码有效期';
