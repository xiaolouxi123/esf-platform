---
title: 账号安全（登录锁定 / 忘记密码 / 邮箱绑定）
slug: account-security
status: active
updated: 2026-12-10T12:00:00+08:00
tags: [security, auth, email, release]
---

# 账号安全（0.4.15）

## 一句话结论

密码重置走邮箱验证码（QQ 邮箱 SMTP），账号级锁定 10 次/15 分钟；管理台保留"临时密码 + 强制改密"兜底，邮件没配也能救号。

> 2026-12-12 补：**界面级**的找回密码流程此前是走不通的（客户端表单嵌套导致点「发送验证码」整页刷新），已在 [[forgot-password-flow-2026-12]] 修好并实跑走通；线上 0.6.68 仍有此卡点。本页记的是服务端口径（接口本身正常）。
> 同日第二轮：**玩家自助绑定邮箱**已做（登录页底部「绑定邮箱」入口；服务端接口本来就有，没另起一套），
> 实跑验证「绑定 → 找回密码 → 改密 → 登录」整条走通；详见 [[forgot-password-flow-2026-12]] 第 8 节。
> 同日第三轮（用户拍板）：**引导不在登录页做**，登录页只保留底部入口、卡片文案回到原样；
> 提示改到设置 → 账号安全，**只有没绑邮箱时**显示一行「绑定邮箱后可以自助找回密码」；详见同页第 11 节。

## 决策

- **验证码走邮件，不走短信**：成本为零、可自助；QQ 邮箱是玩家的主要联系方式。
- **验证码只存 sha256(code + ':' + jwtSecret)，不存明文**，5 次尝试上限，15 分钟过期。
- **重置成功后 `token_version + 1`**：所有旧会话立即失效（与改密/封禁同一条撤销路径）。
- **忘记密码接口防枚举**：账号不存在也返回 200 + 统一文案；未绑定邮箱才返回 409 `EMAIL_NOT_BOUND`，提示联系管理员。
- **账号锁定是本地的**（`users.failed_login_count` / `locked_until`），不是 IP 限流；IP 限流（5 次/分钟）仍保留，两者互补。
- **锁定期间密码正确也不放行**，必须等 15 分钟或走「忘记密码」/管理台重置。
- **管理台重置生成一次性临时密码**（`ESF-` + 8 位 base64url），`must_change_password=1`，登录后强制改密，改完自动登出。
- **邮件服务未配置时**：接口返回 503「邮件服务尚未配置，请联系管理员重置密码」，不阻塞注册/登录/管理台重置。

## 数据模型

- `users` 新增：`email VARCHAR(190)`（唯一索引 `uk_email`）、`email_verified_at`、`must_change_password`、`failed_login_count`、`locked_until`。
- `email_codes`：`user_id, email, code_hash, purpose(bind|reset), attempts, expires_at, used_at`。
- `password_reset_tokens`：`user_id, token_hash, expires_at, used_at`。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/forgot/send` | 发重置码（防枚举；未绑邮箱 409） |
| POST | `/api/auth/forgot/verify` | 6 位码换 64 hex resetToken（15 分钟） |
| POST | `/api/auth/forgot/reset` | 新密码 + token_version+1 + 清锁定 |
| POST | `/api/auth/email/code` | 登录态下发绑定码 |
| POST | `/api/auth/email/bind` | 校验并绑定邮箱 |
| POST | `/api/admin/users/:id/reset-password` | 管理台重置（临时密码，一次返回） |

## 配置

两台 API 机 `.env` 需要：

```
SMTP_HOST=smtp.qq.com
SMTP_PORT=465
SMTP_SECURE=1
SMTP_USER=<QQ 邮箱地址>
SMTP_PASS=<SMTP 授权码，不是 QQ 密码>
SMTP_FROM=ESF 平台 <QQ 邮箱地址>
LOGIN_MAX_FAILURES=10
LOGIN_LOCK_MINUTES=15
RESET_CODE_TTL_MINUTES=15
```

QQ 邮箱授权码获取：QQ 邮箱网页 → 设置 → 账户 → POP3/IMAP/SMTP 服务 → 开启并生成授权码。

## 线上配置（2026-11-09）

- 两台 API 机 `.env` 已配：`SMTP_USER=503982138@qq.com`，`SMTP_FROM=ESF 平台 <503982138@qq.com>`，授权码只存在 `.env`（不入 git）。
- `nodemailer.verify()` 通过，测试邮件返回 250 queued。
- 「忘记密码」全链路已实测：发码 200（maskedEmail `50*******@qq.com`）→ 校验换 token 200 → 重置 200 → 新密码登录 200、旧密码 401。

## 已知边界

- 邮件发送依赖腾讯 SMTP，失败会返回 503；未做重试队列。
- 锁定计数按账号累计，攻击者可用大量账号刷锁（成本低但影响面有限）。

## 密钥轮换（2026-11-09）

- esf_app（API 连库）：已轮换；现行值以两台机 C:\esf\server\.env 的 DB_PASSWORD 为准（该文件 ACL 只留 SYSTEM/Administrators）；新机 C:\esf\CREDENTIALS.txt 里的副本已于 2026-11-09 轮换后过期，见下条。
- esf_backup（备份账号）：已轮换；同步改写 C:\esf\backup\backup.cnf，手动跑 \backup-db.ps1 通过（size=184982，sha256=9fc58449…）。
- esf_amxx（两服插件连库）：已轮换；两服 esf\addons\amxmodx\configs\amxx.cfg 的 platform_sql_pass/
anked_sql_pass 已替换（备份 \amxx.cfg.bak-rotate-20261109），杀 rehlds 后 HLSM 重启，\amxx_builds 心跳 21:26:18 恢复、两服 A2S 在线。
- 轮换后验证：两机 /api/health db=up；登录接口错误码正常（401）；server_status 两服 online=1。
- 密码不再出现在聊天/文档/KB。
- **查当前值以各机现行配置文件为准，不要以 CREDENTIALS.txt 为准**：esf_app 看新机 C:\esf\server\.env 的 DB_PASSWORD；esf_backup 看新机 C:\esf\backup\backup.cnf；esf_amxx 看两台游戏服 esf\addons\amxmodx\configs\amxx.cfg。
- C:\esf\CREDENTIALS.txt 已过期（2026-12-09 实测）：文件顶部更新时间为 2026-11-07，早于 2026-11-09 的密码轮换；其中 esf_backup 的值登录被拒（ERROR 1045，using password: YES），**已失效**；其中 root 的值仍可登录，**仍可用**；文件中其余账号的值未逐个验证，使用前必须实测。该文件在下次轮换时应一并更新（见 accounts-secrets 的轮换/清理清单）。

## 0.4.16：两步验证、设备会话、密码强度、安全头

- TOTP（`server/src/services/totp.js`）：SHA1 / 6 位 / 30 秒，`verify` 容窗口 ±1；开启后可下载 10 个 `XXXX-XXXX` 备用码，**只存 sha256、用后即删**，密码登录通过后由 `/auth/2fa/verify` 校验。
- 会话表 `user_sessions`：登录创建 jti（16 字节 hex），JWT 带 `jti` + `scope=access`；中间件逐请求校验会话未撤销；登出只撤当前会话，改密/封禁/重置仍 bump `token_version` 踢全部会话。`GET /auth/sessions` 列出 90 天内设备（UA/IP/最后活跃），可单个撤销或 `revoke-others`。
- 密码策略 `server/src/lib/password.js`：≥10 位、≥3 类字符、拒绝常见弱口令、不能含账号名/邮箱名；注册、重置、改密、管理台临时密码统一走它。
- 安全响应头（`middleware/securityHeaders.js`）：nosniff、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Permissions-Policy`、COOP；HTTPS 下 HSTS 一年；`/api/*` 加 CSP `default-src 'none'` 与 `Cache-Control: no-store`。
- 登录 2FA 响应：密码正确但账号开了 2FA 时返回 `{ twoFactorRequired: true, challengeToken }`（5 分钟、scope=2fa），前端弹动态码/备用码面板。
- 端到端验证（2026-11-09）：开启 → 登录要求 2FA → TOTP 通过 → 会话列表含当前设备 → 备用码登录成功且二次使用 401 → 关闭成功；弱密码注册 400。
- 已知边界：未做 2FA 重置（丢手机只能靠管理员改库/重置密码流程再关闭）；未做设备指纹，UA 可能被伪造；限流仍按 IP。
- 注意：备用码是 9 字符（`XXXX-XXXX`），校验正则必须是 `{8,}` 而不是 `{10,}`（0.4.16 修复的一条实际 bug）。

## 注销账号（0.5.2）

- 仅**所有者**可调用：`DELETE /api/admin/users/:id`（`requireRole('owner')`），不能注销自己，不能注销其他 owner。
- 语义是**软删除**，不物理删行：`status='banned'`、`role='user'`、`title_id=NULL`、`username=CONCAT('deleted_',id,'_',随机)`、`game_name=CONCAT('已注销账号_',id,'_',随机)`、清空 `email/email_verified_at/status_text`、`token_version+1`；同时删 `user_sessions`/`email_codes`/`password_reset_tokens`。
- **`game_name` 必须是每条唯一**（发 3 修）：`users.game_name` 上有唯一索引 `uk_game_name`，注销时写常量 `'已注销账号'` 会让第二个注销账号撞 `ER_DUP_ENTRY` → 409「数据已存在」，管理台注销对第二个及以后的账号直接不可用。现在照抄同一条 UPDATE 里 `username` 的做法：`id + 随机后缀`（带随机后缀是因为同一个账号允许被重复注销，纯 id 会让第二次注销写出同样的昵称）。见 [[known-issues]] 第 15 条。
- 历史对局与 `ranked_matches`/`ranked_match_players` 保留（外键与统计需要），因此注销后仍能在旧战绩里看到原用户名历史；如果以后要匿名化，需要单独迁移。
- 管理台行为：用户行「注销」按钮 `confirm` 后调用，成功后刷新列表；不可撤销，只能重新注册。
- 边界：软删除后 `username` 仍占唯一索引（改成 `deleted_<id>_<随机>` 释放原用户名）；同一账号再次登录会被 `status != active` 拒绝。

## 邀请注册（0.6.2）

- 开关：platform_settings.invite_required（1/0），管理台「注册与邀请」仅所有者可改，即时生效。
- 邀请码表 invite_codes：code 主键、created_by、used_count、last_used_at、disabled、created_at；可重复使用、永久有效，关闭邀请制后保留。
- 注册校验：开启时必须命中未停用的码并 used_count+1；关闭时任何人可注册。旧 .env INVITE_CODE 停用。
- 接口：GET/POST /api/admin/invites、POST /api/admin/invites/toggle、POST /api/admin/invites/disable；GET /api/config 暴露 inviteRequired。
- 验证（2026-11-17）：开启后无码 403、错码 403、有效码 201 且 used_count=1；关闭后无码注册 201。

## 游戏昵称唯一约束（发 3）

- **问题**：注册（`POST /api/auth/register`）与改昵称（`PATCH /api/me`）都是「先 SELECT 查重，再 INSERT/UPDATE」。
  两个并发请求可以同时通过检查，写出两个同名玩家（大厅里出现两个同名的人）。
  应用层检查挡不住并发，只能由数据库的唯一索引兜底。
- **做法**：新增迁移 `server/sql/054_users_game_name_unique.sql`，给 `users.game_name` 加
  `UNIQUE KEY uk_game_name (game_name)`（`ALGORITHM=INPLACE, LOCK=NONE` 在线加，允许并发 DML）。
  应用层查重**保留**：它负责友好提示，还管着「昵称不能与别人的**账号名**相同」这条规则（索引管不了这个）。
- **迁移必须先查重**：migrate.js 执行 054 之前先查 `users.game_name` 的重复值，
  有重复就**报错中止**并列出清单（昵称 + id/username/created_at），既不静默跳过也不登记迁移；
  手工执行 054 时，有重复值会让 ALTER 直接失败（ERROR 1062）。两种情况都不会留下半完成状态。
- **重复键 → 友好文案**：写库时抛 `ER_DUP_ENTRY`，由 `lib/errors.js` 的 `duplicateConflict()`
  按唯一键名翻译成与应用层一致的文案（昵称冲突 →「游戏昵称已被使用，请换一个」）。
  全局 `errorHandler.js` 的 `ER_DUP_ENTRY → 409 数据已存在` 兜底**保留不动**
  （它还兜着 `uk_username`、`uk_email` 等其它唯一键）。
- **键名匹配必须精确**（发 3 修）：MySQL 报错里的键名形如 `users.uk_game_name`（带表名前缀）。
  原来用 `key.includes(name)` 子串匹配，将来出现 `uk_game_name_history` 这种以 `uk_game_name`
  开头的索引名会被误翻译成「昵称已被使用」——文案说谎，还把本该走全局兜底的其它唯一键
  错误报成昵称冲突。现在判定改为「键名 == 目标名」或「键名以 `.` + 目标名 结尾」。
- **去重策略（尚未拍板）**：生产库若查出重复昵称，需要用户决定怎么处理。
  倾向方案是「保留最早注册的那个，其余改成 `原名_2` / `原名_3`」，
  但这会改动真实玩家的游戏内昵称（插件会把 `game_name` 同步到游戏里），
  **必须由用户拍板后再执行**。发 3 **不改任何历史数据、不做去重**。
- **生产接口实点（2026-12-10，发 3 上线后，三项全部符合）**：在生产 119.29.82.217
  用接口调用实点，逐条请求/返回见 `docs/kb/evidence/verify-nickname-api-2026-12-10.md`。
  ① 同昵称注册 → 409「游戏昵称已被使用，请换一个」；并发同昵称最终只建成 1 个账号（另一个 409）。
  ② 改昵称撞名（`PATCH /api/me`）→ 409 同文案。
  ③ 连续注销两个账号（`DELETE /api/admin/users/:id`）→ 两次都是 200；注销昵称写成
     `已注销账号_<id>_<随机>`（本次实测 `已注销账号_116_b432` / `已注销账号_117_9719`），
     互不撞 `uk_game_name`，发 3 前的「第二个注销账号 409 数据已存在」没有复现。
  测试账号只有任务自己新建的 `esfvt3*_8787f06c`（3 个建成、2 个被拒），已全部注销清理，
  无遗留活跃测试账号；未停服、未改库结构、未碰任何真实玩家账号。
