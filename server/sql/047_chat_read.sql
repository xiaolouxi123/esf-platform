-- =====================================================================
-- 大厅频道服务端已读：未读以服务端 read 指针为准，换设备/清缓存不跳变
-- 幂等：可重复执行
-- =====================================================================

USE esf_platform;

CREATE TABLE IF NOT EXISTS chat_read_states (
  user_id BIGINT UNSIGNED NOT NULL,
  last_read_message_id BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_chat_read_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
