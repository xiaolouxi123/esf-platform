---
title: 服务器迁移（老 119 → 新 119.29.82.217）
category: decision
tags: [migration, infrastructure, mysql, https]
updated: 2026-12-11T18:50:00+08:00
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

## 发 1 / 发 2 / 发 3 上线结果（2026-12-10 00:03）

三批一次上线，用**服务端 bundle 部署**（本地打包 → WinRM 上传 sha256 校验 → 备份 → 解压覆盖
`C:\esf\server` → `npm install` → `migrate`），**当时未推 origin、未打 tag**（2026-12-11 已随 main 推送 origin 并打 tag `v0.6.67`），`migrate` **退出码 0**。
跑后核对全部通过：6 行 Execute（3 过程 × 2 host）、`uk_game_name` non_unique=0、
053/054 登记共 **36 条**、`idx_rmp_user` 与三个过程 last_altered 均为 00:03:18、基表 **57 张**、
昵称查重空集。备份留档：`C:\esf\backups\esf_platform-pre-release-20261210-000213.sql`、
`server-src-pre-release-20261210-000213.zip`、
`C:\esf\server-bundles\esf-server-bundle-settle-20260910-000133.zip`。
发布记录见 `docs/kb/release/releases.jsonl`（`r-20261210-012157-0.6.67-skq`，operator `bunny`）。

**钱包基线（发 2 上线时）**：**57 个钱包 / `sum(total_earned)` = 12197**
（口径 `SELECT COUNT(*) AS wallets, SUM(total_earned) AS sum_total_earned FROM esf_platform.wallets;`）。
发 2 起管理员结算的场次**不再累计 `total_earned`**（过程只加 `coins`），这是**已知并接受的差异**，
按用户决定**不改存储过程**，只在发版说明与 KB 写明。

### 跑 migrate 前必读：迁移文件写死库名，`DB_NAME` 覆盖无效

`server/.env` 的 `DB_NAME` **拦不住**迁移跑错库：13 个迁移文件（`001`–`009`、`044`–`047`）
在 SQL 里写死了 `USE esf_platform;`，会把 `migrate.js` 按 `env.db.name` 选中的库又切回去。
2026-12-09 发版准备演练踩过这个坑（一次迁移误跑进本机开发库，已逐行还原并复核）。
完整机制、文件清单与规避办法见 [[known-issues]] 第 16 条。

## 发 1 上线前：生产库只读核查（2026-12-08 写；**2026-12-10 已执行并发版**）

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

## 发 2 上线前：生产库只读核查（2026-12-08 写；**2026-12-10 已执行并发版**）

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

## 发 3 上线前：生产库只读核查（2026-12-09 写；**2026-12-10 已执行并发版**）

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

-- 4) 【重要】历史注销账号：老注销流程把 game_name 写成常量 '已注销账号'，
--    库里只要有 2 条这样的历史记录，054 的前置查重就会当成重复昵称 → migrate 中止 → 发 3 上不了线。
--    这批行不是「两个真人同名」，处理方式是改历史行（带 id 后缀），不是让真人改名。
SELECT id, username, game_name, created_at, deleted_at
  FROM esf_platform.users
 WHERE game_name = '已注销账号'
    OR deleted_at IS NOT NULL
 ORDER BY id;

-- 5) MySQL 版本（生产是 8.0.29，本地是 8.0.40；见下面「加唯一索引会不会锁表」）
SELECT VERSION() AS version;
```

判定：

- 第 1 条**返回空** → 没有真人重名，可以继续。
- 第 1 条**有结果** → 停下，按 [[account-security]] 里的口径由用户拍板去重策略
  （倾向保留最早注册、其余加序号），再决定是否继续。发 3 本身不改任何历史数据，也不做去重。
- 第 4 条**有 ≥2 行 `game_name = '已注销账号'`** → 同样是「停下」：这是历史注销行，
  需要用户拍板怎么改（建议 `UPDATE users SET game_name = CONCAT('已注销账号_', id)
  WHERE game_name = '已注销账号'` —— 只动已注销的行，不碰真实玩家昵称）。
  本次**不代用户执行**，语句写在这里供用户自己跑。
  执行前先确认新昵称没被真人占用（真人昵称最长 16 字符，理论上可以取到 `已注销账号_5` 这种）：
  `SELECT id, username, game_name FROM esf_platform.users WHERE game_name IN (SELECT CONCAT('已注销账号_', id) FROM esf_platform.users WHERE game_name = '已注销账号');`
  有结果就换成别的后缀，别把真人昵称顶掉。

### 加唯一索引会不会锁表（DDL 结论）

054 用的是 `ALTER TABLE users ADD UNIQUE KEY uk_game_name (game_name), ALGORITHM=INPLACE, LOCK=NONE`。
官方依据（MySQL 8.0 Reference Manual；下面每条都是**浏览器实际打开页面逐字摘录**，
可以直接按 URL + 章节号核对）：

- **§15.1.9 ALTER TABLE Statement** —— https://dev.mysql.com/doc/refman/8.0/en/alter-table.html
  LOCK 子句四种取值的原文（页内 "The parameters for the LOCK clause are:" 下面）：
  - `LOCK = DEFAULT` —— "Maximum level of concurrency for the given ALGORITHM clause (if any) and
    ALTER TABLE operation: Permit concurrent reads and writes if supported. If not, permit concurrent
    reads if supported. If not, enforce exclusive access."
  - `LOCK = NONE` —— "If supported, permit concurrent reads and writes. **Otherwise, an error occurs.**"
  - `LOCK = SHARED` —— "If supported, permit concurrent reads but block writes. ..."
  - `LOCK = EXCLUSIVE` —— "Enforce exclusive access. ..."
  → **LOCK=NONE 不被支持时是直接报错，不是静默降级**成更强的锁（不会偷偷锁表）。

- **§17.12.1 Online DDL Operations** —— Index Operations
  https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-operations.html
  表号与原文行（**Table 17.16 Online DDL Support for Index Operations**，整张表）：

  | Operation | Instant | In Place | Rebuilds Table | Permits Concurrent DML | Only Modifies Metadata |
  |---|---|---|---|---|---|
  | Creating or adding a secondary index | No | Yes | No | **Yes** | No |
  | Dropping an index | No | Yes | No | Yes | Yes |
  | Renaming an index | No | Yes | No | Yes | Yes |
  | Adding a FULLTEXT index | No | Yes* | No* | No | No |
  | Adding a SPATIAL index | No | Yes | No | No | No |
  | Changing the index type | Yes | Yes | No | Yes | Yes |

  同节 Syntax and Usage Notes 原文：
  "The table remains available for read and write operations while the index is being created."
  → 加唯一索引属于 "adding a secondary index"：**In Place=Yes、Permits Concurrent DML=Yes**，
  建索引期间表仍可读写。

- **§17.12.8 Online DDL Limitations** —— https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-limitations.html
  原文："...it is possible to encounter a duplicate key entry error (ERROR 1062 (23000): Duplicate entry),
  even if the duplicate entry is only temporary and would be reverted by a later entry in the online log."
  → in-place DDL 期间回放并发 DML 时可能撞 1062，即使那个重复值随后会被撤销；
  这正是 054 必须先查重的原因。

> 取证说明：这三条在**纯文本抽取**里拿不到（官方页面的表格被抽取器丢掉、正文被截断在约 13.9KB），
> 是用浏览器渲染该页后逐字读表格与段落得到的；核对时请在浏览器里打开上面三个 URL，
> §17.12.1 的表格在小节 "Index Operations" 下的 **Table 17.16**。
>
> 三处原文的**官方页面截图**已存档在 `docs/kb/evidence/`，对应关系与复核办法见
> `docs/kb/evidence/README-mysql-online-ddl.md`：
>
> - `mysql-17.12.1-table-17.16-index-operations.png` —— §17.12.1 的 **Table 17.16 整表**
>   （表头含 "Permits Concurrent DML" 列，第一行 "Creating or adding a secondary index"）。
> - `mysql-17.12.1-concurrent-dml-note.png` —— §17.12.1 Syntax and Usage Notes 的
>   "The table remains available for read and write operations while the index is being created."
> - `mysql-15.1.9-lock-clause.png` —— §15.1.9 的 LOCK 子句原文，含 `LOCK = NONE` 那条。

结论：`ALGORITHM=INPLACE, LOCK=NONE` 加唯一索引允许并发 DML，官方文档覆盖整个 8.0 系列，
生产 8.0.29 与本地 8.0.40 在这一点上没有差异。本地 8.0.40 实测该语句被接受（migrate 建索引成功）。

**但仍要在生产同版本上手工验证一次**（版本差异不必担心，DDL 行为才是要验的）：

```sql
-- 在 217 的 esf_platform 上手工执行（生产同版本 8.0.29），确认不锁表、语句被接受：
ALTER TABLE `esf_platform`.`users`
  ADD UNIQUE KEY `uk_game_name` (`game_name`),
  ALGORITHM=INPLACE, LOCK=NONE;
```

- 成功 → 表在 ALTER 期间仍可读写，直接跑 `node scripts/migrate.js` 即可；
  054 检测到 `uk_game_name` 已存在会**跳过**（幂等），不会重复建。
- 报 `ER_DUP_ENTRY (1062)` → 库里还有重复昵称（见上面第 1、4 条），先处理数据。
- 报其它错 → 把报错原文带回来，不要硬跑 migrate。

手工执行前请先确认第 1 条查重已通过：**手工 ALTER 失败会留下明确的错误，不会留下半成品**；
但如果库里真有重复值，ALTER 报错的信息不如 migrate 的清单友好。


## 迁移可逆约定（C2 确立，2026-12-10 落地）

发版回滚原来只还原源码 zip（`scripts/release.ps1` 的回滚分支），**不回滚数据库**：
存储过程每次 migrate 都 DROP + CREATE，回滚后旧代码跑新过程；新迁移也没有反向脚本。
A 批的迁移（055）必须先有这套约定，否则 A 批上线后回滚仍然不安全。

### 约定（权威副本在 `server/sql/down/README.md`）

1. **编号顺延、不复用**：`schema_migrations.filename` 是主键，复用编号会让迁移记录错乱。
   已占用 001–054；**055 = `ranked_profiles` 索引（A3）**，下一个可用编号 **056**。
2. **幂等**：每个迁移重复执行不报错、中断后重跑能补齐。
   MySQL 8 没有 `ADD INDEX IF NOT EXISTS`，统一写法是先查 `information_schema` 再决定要不要执行
   （见 `053` / `055`）。
3. **down 脚本**：每个迁移配 `server/sql/down/<同名>.down.sql`，
   默认**只回滚结构、不删数据**；确实要删数据的，文件头必须写 `-- DESTRUCTIVE:` 并人工确认。
4. **执行**：`node server/scripts/migrate-down.js 055_ranked_profiles_indexes`
   （与 `migrate.js` 用同一套 root 连接参数；不改 `schema_migrations`，
   回滚后再跑一次 `migrate.js` 就能把结构补回来）。
5. **存储过程与授权**：`DROP PROCEDURE` 会**连带删掉**过程上的 `GRANT EXECUTE`。
   所以 migrate 的**授权签发已前移到过程重建之前**（步骤 1.4，签表/视图级授权），
   过程重建之后立刻补签过程级 EXECUTE 授权（步骤 1.6），
   结构演进之后还有一次兜底补签（步骤 2.5，给全新库内联建出来的表补授权）。

### 已落地的迁移

| 编号 | 文件 | 内容 | down 脚本 |
|---|---|---|---|
| 055 | `server/sql/055_ranked_profiles_indexes.sql` | `ranked_profiles` 加 `idx_rp_rank (rating, wins)` 与 `idx_rp_matches (matches)`，服务名次统计与排行榜 | `server/sql/down/055_ranked_profiles_indexes.down.sql` |

> `ranked_profiles` 的建表 DDL 唯一来源在 `server/scripts/migrate.js`（不在 `sql/` 目录），
> 两处都必须有同样的索引，否则「全新建库」与「存量库升级」的结构对不上 —— 055 与 migrate.js 已同步。

> 发版脚本的「回滚含数据库」分支（发版前 mysqldump 备份、回滚时按 down 脚本回滚或从备份恢复）
> 属于 C 批，尚未实现；在此之前 down 脚本是人工执行的兜底手段。

## 风险与遗留

- 迁移期间数据库是单点，没有主从；新机挂了只能回切老机（老机 MySQL 仍在，但数据是迁移时点）。
- 老机的本地管理员 `esfops` 与 `LocalAccountTokenFilterPolicy=1` 是为远程运维临时开的，**收尾时必须清理**。
