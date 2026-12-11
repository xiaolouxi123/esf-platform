---
title: 找回密码端到端验收记录（2026-12-12）
category: evidence
tags: [evidence, forgot-password, mail, e2e]
updated: 2026-12-12T00:55:00+08:00
---

# 找回密码端到端验收记录（2026-12-12）

配套说明页：[[forgot-password-flow-2026-12]]。本页只放**实跑记录**：截图、接口响应、邮件、服务端记录。

## 0. 环境

| 项 | 值 |
|---|---|
| 客户端 | 已打包桌面审核版（Electron 45 + React 19），工作树 `feat-auto-20261212-35646dea` |
| 审核版路径（本任务专用） | 统一收在 `C:\Users\Administrator\ESF审核版\` 下按提交号-时间建子目录（第一轮 `ESF平台-审核版-找回密码-20261212-0045`、第二轮 `ESF平台-审核版-邮箱绑定-20261212-0115`、第三轮 `ESF平台-审核版-2b4cfd6-2026-12-12-0140`）；**不写桌面、不建桌面快捷方式** |
| 后端 | 生产 `https://119.29.82.217`（审核版默认连生产；抓接口响应用本机 3100 端口转发到生产的记录代理，不改后端配置） |
| 驱动方式 | 真 Electron + CDP（`Input.dispatchMouseEvent` 真实鼠标事件，不是脚本点击） |
| 测试账号 | 生产库专门建 `esf_pwreset_1213`（id=122，绑定一次性收信信箱），**没动任何真实玩家账号** |

## 1. 修复前（线上 0.6.68 的行为）：卡在第 1 步

截图目录：`esf-launcher/shots/forgot-flow-2026-12-12/before/`

| 截图 | 看到什么 |
|---|---|
| `01-login.png` | 登录页 |
| `02-forgot-step1.png` | 点「忘记密码」后弹层打开（第 1 步「确认账号」）——**这一步是好的** |
| `03-account-typed.png` | 填好账号 `esf_pwreset_1213` |
| `04-code-page.png` | 点「发送验证码」之后：**整页刷新**，弹层没了、回到登录页、URL 变成 `index.html?` ——**没有验证码页** |

接口层证据：

- 生产库 `email_codes` 表**没有** purpose=`reset` 的记录（修复前最新记录仍是 2026-11-30 那条 `bind`）→ 请求根本没到服务端；
- 页面上 `location.href` 末尾多出 `?` = 原生 GET 表单提交；DOM 结构 `FORM.auth-forgot-card → DIV.auth-forgot → FORM.auth-card` = 表单套表单。

**结论：客户不能正常进下一步；没有验证码页，验证码页也不能提交。**

## 2. 修复后：逐步截图 + 真实接口响应

截图目录：`esf-launcher/shots/forgot-flow-2026-12-12/after/`

| 截图 | 步骤 |
|---|---|
| `a0-login.png` / `b0-login.png` | 登录页 |
| `a1-step1.png` | 第 1 步「确认账号」 |
| `a2-code-page.png` / `b1-code-page.png` | 第 2 步「输入验证码」：绿色条「验证码已发送到 aj******@guerrillamailblock.com」+「没收到？N 秒后可重新发送」 |
| `a3-new-password.png` / `b2-new-password.png` | 第 3 步「设置新密码」 |
| `a4-reset-done.png` / `b3-reset-done.png` | 改密成功：提示「密码已重置，请用新密码登录」、账号已回填、密码框已聚焦 |
| `a5-login-with-new-password.png` / `b4-lobby.png` | 用新密码登录成功 → 进大厅（顶栏显示 `esf_pwreset_1213`） |

客户端真实请求（记录代理抓包，`b` 系列那次）：

```
POST /api/auth/forgot/send    -> 200 (712ms)
  REQ {"account":"esf_pwreset_1213"}
  RES {"ok":true,"data":{"sent":true,"ttlMinutes":15,"maskedEmail":"aj******@guerrillamailblock.com"}}

POST /api/auth/forgot/verify  -> 200 (37ms)
  REQ {"account":"esf_pwreset_1213","code":"296992"}
  RES {"ok":true,"data":{"resetToken":"<64 hex>","expiresInMinutes":15}}

POST /api/auth/forgot/reset   -> 200 (135ms)
  REQ {"token":"<64 hex>","password":"<测试口令，已脱敏>"}
  RES {"ok":true,"data":{"reset":true}}

POST /api/auth/login          -> 200 (146ms)   # 用新密码登录，随后进大厅
```

## 3. 邮件：真发真收

- 服务端：生产 `C:\esf\server\.env`（**只读**）→ `SMTP_HOST=smtp.qq.com`、`SMTP_PORT=465`、`SMTP_SECURE=1`、
  `SMTP_USER=503982138@qq.com`、`SMTP_FROM=ESF 平台 <503982138@qq.com>`、授权码已配（明文不入库不入文档）；
- SMTP 响应（用同一份 `.env` 在 217 上跑 nodemailer 探针）：`verify()` 通过，`sendMail()` 返回
  **`250 OK: queued as.`**、`accepted=[收件人]`、`messageId=<…@qq.com>`；
- 收件箱（一次性信箱）：收到两封产品链路的验证码邮件，
  发件人 `503982138@qq.com`，标题「【ESF 平台】重置密码验证码：<6 位码>」；
- **信里那一位就是服务端签发的那一位**：在 217 上用生产 `JWT_SECRET` 计算 `sha256(code + ":" + JWT_SECRET)`，
  与生产库 `email_codes.code_hash` **逐字符相同**。

## 4. 服务端记录（生产库，只读查询）

```
email_codes            id=5  user_id=122  purpose=reset  created 00:25:27  expires 00:40:27  used
password_reset_tokens  id=2  user_id=122                  created 00:25:56  expires 00:40:56  used
users                  id=122 esf_pwreset_1213  email=ajmvkjsi@guerrillamailblock.com
                       email_verified=yes  must_change_password=0  token_version=2  failed_login_count=0  status=active
```

（`token_version` 1→2 是重置密码时的强制失效动作：改完密码后所有旧会话立即作废。）

## 5. 生产库现状（顺带核到）

- 账号总数 107，**只有 3 个绑了邮箱**：`yun`→`503982138@qq.com`（平台自己的发信信箱）、
  `2301936443`→`2301936443@qq.com`、`qq2335464187`→`2335464187@qq.com`；
- 其余账号点「忘记密码」→ 服务端返回 `409 EMAIL_NOT_BOUND`「该账号还没有绑定邮箱，请联系管理员重置密码」，
  **修复后界面会原样显示这句**（修复前被通用文案表换成「和当前状态冲突了，刷新后再试」）。

## 6. 交付审核版（最终那次实跑，`c` 系列）

交付包：`C:\Users\Administrator\ESF审核版\ESF平台-审核版-找回密码-20261212-0045`
（按桌面整理约定收在 `ESF审核版\` 下；桌面快捷方式已按约定不再新建）。
**这一版默认连生产**（不带 `--api-base`），截图 `c0-login.png` 顶栏徽标是「审核版 · 生产数据」、
登录页写明「当前连接 https://119.29.82.217」、右下角 `v0.6.68 · 审核版`（版本号未动）。

| 截图 | 步骤 |
|---|---|
| `c0-login.png` | 登录页（生产徽标 + 生产公告） |
| `c1-code-page.png` | 第 2 步「输入验证码」 |
| `c2-new-password.png` | 第 3 步「设置新密码」 |
| `c3-reset-done.png` | 改密成功（账号回填 + 密码框聚焦） |
| `c4-lobby.png` | 用新密码登录进大厅 |

这一轮的服务端记录与校验：

```
email_codes            id=7  user_id=122  purpose=reset  created 00:49:08  expires 01:04:08  used   # 码 697951
email_codes            id=6  user_id=122  purpose=reset  created 00:39:49  expires 00:54:49  used   # 码 296992（b 系列那轮）
password_reset_tokens  id=4  user_id=122                  created 00:49:35  expires 01:04:35  used
password_reset_tokens  id=3  user_id=122                  created 00:40:18  expires 00:55:18  used
users                  id=122 esf_pwreset_1213  token_version=4  failed_login_count=0  last_login_at 2026-12-12 00:49:46
```

- 最终那轮的验证码「697951」在 217 上重算 `sha256(code + ":" + JWT_SECRET)` 与库里的 `code_hash` **完全相同**（`99b3a3a6…85c6`）→ **FINAL_CODE_MATCH YES**；
- 两次独立实跑（`b` 系列经记录代理、`c` 系列直连生产默认入口）结果一致；
- 测试账号 `esf_pwreset_1213`（id=122）与早期那个 `esf_pwreset_1212`（id=121，邮箱已失效）**已按用户 2026-12-12 的规矩在验收后删净**：
  两者名下 8 张表的记录（`email_codes` / `password_reset_tokens` / `login_logs` / `user_sessions` / `wallets` /
  `coin_transactions` / `presence` / `ranked_profiles`）按外键顺序在同一个事务里先删子表再删 `users`，
  复核为 users 0 行、8 张子表均 0 行、全库文本列搜账号名 0 命中、登录接口 401。
  生产库里**没有留下本任务的测试账号**；后续几轮（`esf_bind_1212`、`esf_set_1213`）同样用完即删。

## 7. 验收自查

| 完成标准 | 结果 |
|---|---|
| 找回密码每一步都有实跑截图与接口响应记录 | ✅ 截图 16 张（before 6 / after 10），接口响应见第 2 节 |
| 明确回答「能不能进下一步」「有没有验证码页、能不能提交」 | ✅ 修复前：不能进、没有验证码页；修复后：都能 |
| 走不通的已补齐并实跑走通（测试账号完成改密） | ✅ 两个文件改动 + 三次实跑走通 |
| 真实发出一封测试邮件并给出服务端证据 | ✅ `250 OK: queued as.` + 收件箱实收 + `email_codes` 记录 + 码值哈希一致 |
| 桌面审核版与路径 | ✅ 见第 6 节；按 2026-12-12 桌面整理约定，审核版统一收在 `C:\Users\Administrator\ESF审核版\` 下按提交号-时间建子目录（最新 `ESF平台-审核版-779cd2e-2026-12-12-0145`），不再写桌面、不建桌面快捷方式 |
| 未改版本号 / 未合并 main / 未推送 / 未发版 | ✅ 仍 0.6.68；只在本工作树分支本地提交 `85f37ff`（未推送） |