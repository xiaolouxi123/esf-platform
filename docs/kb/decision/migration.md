---
title: 服务器迁移（老 119 → 新 119.29.82.217）
category: decision
tags: [migration, infrastructure, mysql, https]
updated: 2026-12-09T11:55:00+08:00
---

# 服务器迁移

## 背景

原生产全部压在一台 2012 R2（119.91.99.176，主机名 `172_16_0_9`）：MySQL + Node API + 更新 feed。
需求：迁到新机 119.29.82.217（Windows Server 2022，4C/4G，主机名 `10_1_0_13`），
游戏服 114.132.84.150（Server 2016）保持不变，只改它连的数据库地址。

## 决定

| 决定 | 理由 |
|---|---|
| MySQL 8.0.29 + Node 18.20.8 装在新机 `C:\esf\` 下 | 不污染系统目录，卸载/迁移都是一次目录拷贝 |
| 数据库名保持 `esf_platform`、保留原 `JWT_SECRET` | 老会话/令牌不失效，前端不用改 |
| 老机 `.env` 的 `DB_HOST` 直接指向新机 | 迁移期最小改动，先切库再切机；切完仍可随时切回（已备份 `server.env.pre-dbswitch`） |
| 用 Caddy 2.11.8 做 HTTPS 反代，Let's Encrypt 签发 **IP 证书**（shortlived，6 天自动续期） | 没有域名，又必须要 HTTPS 给更新源用（electron-updater 走 https） |
| 防火墙只放 3389/5985/3000；3306 只放 114 与老 119 | 数据库不对公网开放 |
| 备份用 `mysqldump --single-transaction --routines --triggers --events --set-gtid-purged=OFF --default-character-set=utf8mb4`，gzip+base64 传输 | 纯文本传输会把 UTF-8 转坏（出现过 ERROR 1064 乱码），二进制才安全 |

## 迁移后的事实

- 新机：#MySQL 服务 `ESFMySQL`、API `ESFAPI`、Caddy `ESFCaddy`，全部 SYSTEM/开机自启，失败重试。
- 数据库账号：`esf_app`（API，@127.0.0.1 与 @老 119）、`esf_amxx`（游戏服 @114）、`esf_backup`。
- `node scripts/migrate.js` 建表 39 张（含后续新增列/唯一键），数据恢复 30 张表、users 7 行。
- 老机仍可访问（保留回滚能力），但已指向新库；两台 API 都健康（`/health` → `db=up`）。
- 更新源统一为 `https://119.29.82.217/updates/`；客户端旧默认地址会在启动时自动迁移。

## 发 1 上线前：生产库只读核查（2026-12-08，**未执行**）

发 1（baseline 核对式 + `053_ranked_match_players_user_index.sql`）会让 `migrate.js` 第一次
真正去核对库里的对象，**上线前必须先确认线上库的对象都在**，否则 migrate 会直接报错中止。
下面全是只读语句，在 217 的 `esf_platform` 上执行即可（凭据见 [[accounts-secrets]]）：

```sql
-- 1) 迁移记录：线上登记了哪些文件（2026-12-05 时是 34 条，发 1 上线后应变成 35 条）
SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename;

-- 2) 排位成员表现有索引（发 1 要补 idx_rmp_user (user_id, match_id)）
SHOW INDEX FROM ranked_match_players;

-- 3) 成员栏相关子查询的执行计划（发 1 前跑一次、发 1 后再跑一次，对比 key）
EXPLAIN SELECT (SELECT rm.mode FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_mode
  FROM users u;

-- 4) 排序规则是否一致：混用会让 /api/servers 500（见 [[known-issues]] 第 10 条）
SELECT table_name, column_name, collation_name
  FROM information_schema.columns
 WHERE table_schema = DATABASE()
   AND column_name = 'server_key'
 ORDER BY table_name;

-- 5) baseline 会核对的私聊相关表（046）
SELECT table_name FROM information_schema.tables
 WHERE table_schema = DATABASE()
   AND table_name IN ('dm_conversations', 'dm_participants', 'dm_messages', 'dm_reports');

-- 6) 存储过程（036/037/039/042 建的）
SELECT routine_name FROM information_schema.routines
 WHERE routine_schema = DATABASE() AND routine_type = 'PROCEDURE'
 ORDER BY routine_name;
```

## 发 2 上线前：生产库只读核查（2026-12-08，**未执行**）

发 2（排位结算统一 + 约战回合统一）上线前要在 217 上核对线上三个存储过程的实际定义，
并查有没有「结算到一半」的排位场次。完整语句与判断分支见 `docs/FA2-ACCEPTANCE-RUNBOOK.md` 第 1 节，
这里是最少必须执行的三条（**全部只读**）：

```sql
SHOW CREATE PROCEDURE esf_platform.settle_ranked_match;
SHOW CREATE PROCEDURE esf_platform.settle_challenge_match;
SHOW CREATE PROCEDURE esf_platform.report_challenge_round;
```

逐字比对仓库 `server/sql/procedures/*.sql`。重点看 `settle_ranked_match` 里写 `ranked_win` 流水那条
INSERT 有没有多余的表别名 `b.`（线上若是错版，说明「有人押中就结算失败」这个缺陷在线上真实存在，
见 [[known-issues]] 第 12 条）；线上若与仓库有别的差异，**以线上为准**，先抄回仓库再发。

## 发 3 上线前：生产库只读核查（2026-12-09，**未执行**）

发 3（`users.game_name` 唯一索引）上线前必须先查生产库有没有重复昵称：
**有重复时 migrate 会报错中止**（这是刻意设计，不是故障），要先处理重复再发。
下面全是只读语句，在 217 的 `esf_platform` 库执行：

```sql
-- 1) 查重（关键）：有结果就不能直接发 3，要先定去重策略
SELECT game_name, COUNT(*) AS n,
       GROUP_CONCAT(CONCAT(id, ':', username, ':', DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s'))
                    ORDER BY id SEPARATOR ' | ') AS detail
  FROM esf_platform.users
 WHERE game_name IS NOT NULL
 GROUP BY game_name
HAVING COUNT(*) > 1
 ORDER BY n DESC, game_name;

-- 2) 索引现状（发 3 前应没有 uk_game_name，发 3 后要有且 NON_UNIQUE=0）
SHOW INDEX FROM esf_platform.users
 WHERE Key_name IN ('uk_username', 'uk_game_name', 'uk_email');

-- 3) 迁移记录（发 3 后应多出 054_users_game_name_unique.sql）
SELECT filename, applied_at FROM esf_platform.schema_migrations
 WHERE filename LIKE '05%' ORDER BY filename;
```

判定：第 1 条**返回空** → 可以直接发 3；**有结果** → 停下，按 [[account-security]] 里的口径
由用户拍板去重策略（倾向保留最早注册、其余加序号），再决定是否继续。
发 3 本身不改任何历史数据，也不做去重。

## 风险与遗留

- 迁移期间数据库是单点，没有主从；新机挂了只能回切老机（老机 MySQL 仍在，但数据是迁移时点）。
- 老机的本地管理员 `esfops` 与 `LocalAccountTokenFilterPolicy=1` 是为远程运维临时开的，**收尾时必须清理**。
