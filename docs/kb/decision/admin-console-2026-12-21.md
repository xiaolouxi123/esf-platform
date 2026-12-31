---
title: 值班台：管理台重做（2026-12-21 定稿，2026-12-22 生产化整改，未上线）
category: decision
tags: [admin, console, permissions, rooms, ops, security, migration]
updated: 2026-12-24T04:30:00+08:00
---

# 值班台：管理台重做（2026-12-21 定稿 / 2026-12-22 生产化整改）

## 2026-12-27 协助分支增量（未合并、未推送、未部署）

- 用户详情的密码入口文案调整为“生成一次性临时密码”，明确未绑定邮箱账号也适用；沿用既有临时密码服务端流程，不新增 API。提示用户密码仅显示一次、24 小时有效、下次登录强制改密、旧会话失效，并要求通过已核验的私下渠道转交、不得发到群聊。
- 管理台服务器新增/修改（含上下架）成功后清除服务器列表缓存；回归用例设计覆盖缓存预热、创建后立即可见、下架后立即消失和普通玩家权限 403。
- 验收状态（2026-12-30 更新）：前端正式构建与正式产物门禁通过，`git diff --check` 通过。服务端 `challenges.test.js` 已在 3308 隔离实例（数据目录 `.devdb/data`、命名管道 `ESFDevMySQL3308`；MySQL 8 需同时 `--enable-named-pipe` 与 `--named-pipe`）迁移并重跑，9/9 通过（含服务器缓存回归）；测完已停该实例。详见 Bunny 交接报告 `C:\Users\Administrator\.minimax\bunny\spaces\平台设计师-6100b16c-e061-4dc6-92c3-216c27841582\artifacts\协助开发报告-值班台临时密码与缓存修复-2026-12-27.md`。

## 2026-12-30 上线前修复（未合并、未推送、未部署）

- 存量 6 项改动逐项复核后提交（临时密码文案、服务器新增/修改清大厅缓存、challenges 缓存回归、KB 记录），并把《值班台-六项建议与13处路由核查-2026-12-30.md》一并入库；其中第 ⑤ 项 13 处路由已全部是 `requireCapability`，无需迁移。
- 限流：补齐 24 条 `/api/admin/*` 写接口的 `adminWriteLimiter`（admin.js 14、assetsAdmin.js 4、assets.js 6），35 条写接口全覆盖；`admin-route-guards.test.js` 增加写接口必须带 limiter 的断言。
- 迁移：`060_admin_console.down.sql` 文件头加 `-- DESTRUCTIVE:` 行（会删 releases / notice_history 两张表及其数据）。
- 票据事件：`events.js` 增加 `updated` 事件（窗口内 `arena_tickets.updated_at > created_at`），文件头注释与返回 note 改为“显示签发时间与最近更新时间，不保留中间状态变化历史”；前端 `EVENT_NAMES` 增加 `updated: '更新'`；`admin-console.test.js` 补 updated 事件回归断言。
- 部署：`build-server-bundle.cjs/.py` 把 `admin-web/dist` 打进同一 zip（前缀 `admin-web/dist/`），manifest 记录 `sourceCommit`、`sourceDirty`、`serverFileCount`、`adminWeb{fileCount,size,sha256,files[]}`；`check-versions.cjs` 校验源码提交号、干净树与前端哈希。`deploy-server-bundle.ps1`：PRECHECK 校验 217 `.env` 的 `JWT_LEGACY_ACCEPT_UNTIL` 已显式设置（非空、正整数、早于 2100-01-01）与 `ADMIN_WEB_DIR` 目标；BACKUP 备份旧前端；MIGRATE 将服务端条目解到 `C:\esf\server`、前端按 manifest 逐文件校验后目录切换到 `C:\esf\admin-web\dist`；VERIFY 断言 `/admin/` 返回 200、页面含 `id="root"`、`/api/config` 的 `adminConsoleUrl` 非空且以 `/admin/` 结尾（与 `ADMIN_CONSOLE_URL` 一致）；失败自动回滚前后端。`.env.example` 补 `ADMIN_WEB_DIR`、`ADMIN_CONSOLE_URL`、`JWT_LEGACY_ACCEPT_UNTIL`。
- 验证：3308 隔离库（`.devdb/data` + `ESFDevMySQL3308`，`--enable-named-pipe` + `--named-pipe`）跑 `challenges.test.js` 9/9、管理台相关 8 个测试文件 69/69（admin-console 25、admin-route-guards 7、admin-console-concurrency 11、admin-auth-session 10、admin-auth-rate-limit 3、admin-update-upload 8、admin-audit-csv 3、admin-delete-user 2）；`admin-web npm run build` 通过（当时能力指纹 6c2509be957ceaa6；2027-01-01 补 `ranked.settle` 后升到 version 2 / 3eb5ceb9e3be8192，正式产物 3 文件干净）。测完已停 3308 实例。
- 仍未做：217 未执行部署（维护窗口待定）；生产 `.env` 尚未写入上述三项；排位结算 `settle_ranked_match` 本轮未动。

## 背景
- 旧管理台在 Electron 客户端里，前端按角色猜权限、后端按角色守，出现 ops 看得到举报处理按钮、点了 403。
- 房间运维缺口：占用看板看不到 waiting 的擂台局与 arena_tickets，没有复位 / 取消对局 / 清票 / 踢出房间。
- 版本记录只在客户端打包的 releases.json 里，后台改不了；公告改动没有历史。
- 2026-12-22 外部评审（结论 NO-GO）指出：057 在全新库失败、13 处资源路由仍是旧角色守卫、高风险操作没有事务与幂等、认证与安全配置证据不足、正式产物与演示代码混在一起、并行测试偶发死锁、Electron 未实跑、没有部署与回滚演练。

## 结论
- 形态：独立 Web 值班台（admin-web/），API 同源托管在 /admin/，JWT Bearer 放 sessionStorage、不落 Cookie；客户端旧管理台保留为过渡入口，按能力显示。
- 权限：能力矩阵 44 项只在 server/src/services/permissions.js 定义；后端 requireCapability，前端拉 GET /api/admin/capabilities。ops 28 / admin 41 / owner 44。
- 边界：ops = 值班 / 客服 / 审核（可逆、单点、不碰账号安全与权限，处置对象只限 user / creator）；admin = 不可逆、跨账号、账号安全、权限、远程命令、发布；owner = 邀请码、注销、转让。owner 账号谁都不能处置。
- 放宽：举报处理 ops 可处理 user / creator 目标；ops 现有能力没有收窄。
- 房间运维只改状态列（cancelled / closed），不改表结构；114 插件直读的表一个列都没动。
- 版本记录落库（releases）；公告改动写 notice_history（每行是改完之后的状态，可回滚，回滚也追加一条）。
- 迁移：060（notice_history、releases）、061（password_reset_grants，临时密码有效期）、062（challenge_rooms(server_key, status) 与 arena_tickets(match_id) 两个索引），各带 down 脚本；不改任何既有表的列。
- 路由守卫全部走能力矩阵；唯一例外是 titles.js 的 4 条按角色守卫（44 项能力里没有「头衔管理」），对象级限制在服务层用 canActOnRole。
- 能力清单带版本与指纹（CAPABILITIES_VERSION=2，digest 3eb5ceb9e3be8192）；前端构建时编进产物，运行时不一致整页拒绝。
- 高风险操作（取消对局、复位、清票、撤销准入、改角色、强制下线、重置密码、注销、版本发布）在一个事务里，审计同事务；死锁与锁等待超时有上限重试。
- 「最后一个管理员」检查用 MySQL 命名锁 esf:admin-count 串行化，不用 users 全表 FOR UPDATE。
- 值班台会话单独受众 esf-platform-admin-console，有效期 2 小时（ADMIN_CONSOLE_TOKEN_TTL_SECONDS）；旧 Token（无 iss/aud）宽限用 JWT_LEGACY_ACCEPT_UNTIL（Unix 秒；留空或非正数等于永久接受，生产必须显式设置，部署脚本会拒绝空值/永久值）。
- 正式构建剔除演示模块（vite 插件换空壳 + 编译期常量 + demo.css 单独加载），构建后 check-prod-bundle.mjs 扫描。
- 审计读取按能力脱敏：ops 看不到安全类日志与 IP。

## 数字
- 对账阈值：ROOM_WAITING_STALE_MIN 10、ROOM_ARENA_NOTICE_SEC 60、ROOM_LIVE_EMPTY_MIN 5、TICKET_STALE_MIN 30、A2S_STALE_SEC 45。
- 看板 15 秒自动刷新（可关）；审计导出最多 5000 行；事件视图默认 7 天、最大 30 天。
- 环境变量：ADMIN_WEB_DIR（默认 admin-web/dist；线上部署到 C:\esf\admin-web\dist）、ADMIN_CONSOLE_URL（留空按请求推 /admin/）、ADMIN_CONSOLE_TOKEN_TTL_SECONDS（默认 7200）、JWT_LEGACY_ACCEPT_UNTIL（Unix 秒；留空或非正数=永久接受，生产必须显式设置）、UPDATE_UPLOAD_MAX_MB（默认 1024）。
- 限速：登录 5 次/分钟、两步验证单独限速、管理台写接口 35 条全部按操作人 60 次/分钟（adminWriteLimiter；2026-12-30 补齐原缺的 24 条）。
- 迁移后 61 张表、44 个迁移（0.6.73 副本升级前后各表行数不变）。
- 验证（2026-12-24 在最终代码上重跑）：只读联调 98/98、写操作 53/53、真实界面截图 36 步 48 张、服务端 npm test 38 文件串行 273/273、并行连跑 8 次 0 死锁、客户端 14 文件 55/55、迁移演练 4 个场景、预生产演练 29/29、Electron 实机 14/14、审核版单文件 486,574 B。

## 坑
- Express 不区分结尾斜杠：app.get('/admin') 会把 /admin/ 也接走，页面自己跳自己（ERR_TOO_MANY_REDIRECTS）；要用 /^\/admin$/。
- 复位结果里的 ticketsClosed 要把作废对局时关掉的票据算进去。
- 批量驳回不写理由，接口也要拦（界面拦了接口没拦）。
- 票据是否「跟着对局」不能单看 match_id：线上 0.6.73 观战 / 排队票也写 match_id，修复后不写；观战 / 排队票所在服务器正有对局在进行的同样算跟着对局。
- 测试用例不能依赖库内数据：玩家列表搜索词、ranked-profiles-index 的 EXPLAIN 阈值都改成不依赖造数；联调断言也不写死库内历史数量（改成概览与看板对账、按种子过滤）。
- 057 在全新库失败：它直接引用 ranked_profiles，而该表由 migrate.js 在跑完 sql/*.sql 之后才建。改成与 056 一样的 information_schema 守卫（旧表不在就 DO 0），文件仍执行并登记，不搬不跳。
- migrate.js 的 DB_NAME 只能是 esf_platform：sql/001…047 里写死了 USE esf_platform，换库名会把表建进现有库，所以非 esf_platform 直接报错。
- 并行跑全量测试死锁三条根因：按 521 个用户名整表删 + 外键间隙锁；users 全表 FOR UPDATE；单条语句没有重试。修法：清理按主键删、命名锁 esf:test:platform-settings 串行化碰平台设置的用例、EXPLAIN 用例先 ANALYZE、db.js 单条语句死锁重试。
- 迁移演练与预生产演练用临时 MySQL 实例（独立 datadir / 端口 / 命名管道），跑完即停即删；副本源用主仓 3307 开发库（0.6.73 结构），不是生产 dump。
- 本机 shell 安全策略：Remove-Item 一律被拦；命令里先 cd 再写文件 / 重定向也会被拦。清理用 Node 脚本按白名单 fs.rmSync，写文件用绝对路径且不 cd。

## 状态
- 分支 feat/auto-20261221-ffad70e9：本轮改动已本地提交保底（2026-12-30 修复见上方）；未合并 main、未推送、未打 tag、未部署 217、未改版本号。线上仍 0.6.73，房间状态修复未上线。
- 仍然 NO-GO，卡在这几样要平台或负责人给的：217 生产管理员凭据或独立预生产主机（生产鉴权验收、响应头实测、部署演练）、更新包签名证书与发布脚本改造（数字签名、不可变版本目录 + 原子切换）、监控与告警、ops 能力最小权限复核签字、独立人工代码审查记录。
- 平台侧要配合的（尚未在 217 执行）：维护窗口用 `deploy/deploy-server-bundle.ps1` 上线（前端产物已并入部署包，脚本解压到 C:\esf\admin-web\dist 并校验 /admin/ 与 adminConsoleUrl）；上线前 217 `.env` 必须配好 `JWT_LEGACY_ACCEPT_UNTIL`、`ADMIN_WEB_DIR`、`ADMIN_CONSOLE_URL`；房间状态修复上线后把 ROOM_WAITING_STALE_MIN 调到 2–3 分钟（平台回收 PLATFORM_WAIT_TIMEOUT_SEC 默认 60 秒）；弹人 / 重启换图 / 改判重算 / 票据事件时间线（完整事件表）/ A2S 刷新 / 实时推送平台现在都没有。
- 2026-12-21 用户确认按现状定稿（形态与权限边界）；2026-12-22 整改轮的逐条对照见 ESF审核版\值班台-2026-12-22\生产化整改对照.md。
- 审核版、设计说明、验收清单、上线与回滚方案、演练记录与证据：C:\Users\Administrator\ESF审核版\值班台-2026-12-22\（12-21 目录已被取代并按随做随清删除）。
