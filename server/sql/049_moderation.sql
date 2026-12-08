-- 049: 举报工单与处罚记录（治理闭环）
-- 私聊与频道共用一张工单表；管理员只看被举报那一条的快照，不读会话正文。

CREATE TABLE IF NOT EXISTS moderation_reports (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind            ENUM('dm','chat') NOT NULL,
  target_user_id  BIGINT UNSIGNED NOT NULL,
  reporter_id     BIGINT UNSIGNED NOT NULL,
  message_id      BIGINT UNSIGNED NULL,
  conversation_id BIGINT UNSIGNED NULL,
  reason          VARCHAR(200)  NOT NULL DEFAULT '',
  body_snapshot   VARCHAR(2000) NOT NULL DEFAULT '',
  status          ENUM('open','resolved','dismissed') NOT NULL DEFAULT 'open',
  action          ENUM('warn','mute','ban') NULL,
  note            VARCHAR(500) NULL,
  handled_by      BIGINT UNSIGNED NULL,
  handled_at      DATETIME NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_mr_status_created (status, created_at),
  KEY idx_mr_target (target_user_id, created_at),
  CONSTRAINT fk_mr_target FOREIGN KEY (target_user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_mr_reporter FOREIGN KEY (reporter_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_mr_handled FOREIGN KEY (handled_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS moderation_sanctions (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  kind        ENUM('warn','mute','ban') NOT NULL,
  reason      VARCHAR(500) NOT NULL DEFAULT '',
  report_id   BIGINT UNSIGNED NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at  DATETIME NULL,
  revoked_at  DATETIME NULL,
  revoked_by  BIGINT UNSIGNED NULL,
  KEY idx_ms_user (user_id, created_at),
  KEY idx_ms_active (user_id, kind, expires_at),
  CONSTRAINT fk_ms_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_ms_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_ms_report FOREIGN KEY (report_id) REFERENCES moderation_reports (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
