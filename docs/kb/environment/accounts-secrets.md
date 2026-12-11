---
title: 账号与凭据（只记位置，不记明文）
category: environment
tags: [accounts, secrets, rotation]
updated: 2026-12-11T20:20:00+08:00
---

# 账号与凭据

> 本页**永不写明文密码**。只记录"哪个账号、做什么、密码放在哪、何时该换"。

## 数据库（新机 MySQL 8.0.29）

| 账号 | 用途 | 授权范围 |
|---|---|---|
| `root` | 管理/迁移 | 本机 |
| `esf_app` | 平台 API | `esf_platform.*`，来自 @127.0.0.1 与 @119.91.99.176 |
| `esf_amxx` | 游戏服插件 | 按表/视图枚举授权（新增表要单独 GRANT）；@114.132.84.150 与 @127.0.0.1 |
| `esf_backup` | 备份 | 只读导出 |

- 密码存放（按账号，现行值所在地）：
  - `esf_app` → 新机 `C:\esf\server\.env` 的 DB_PASSWORD
  - `esf_backup` → 新机 `C:\esf\backup\backup.cnf`
  - `esf_amxx` → 两台游戏服 `esf\addons\amxmodx\configs\amxx.cfg`
  - `root` → 见下方 CREDENTIALS.txt 说明（轮换后需更新）
- `C:\esf\CREDENTIALS.txt` 不是现行值来源（2026-12-09 实测）：文件顶部更新时间为 2026-11-07，早于 2026-11-09 的密码轮换；其中 esf_backup 的值登录被拒（ERROR 1045，using password: YES），**已失效**；其中 root 的值仍可登录，**仍可用**；文件中其余账号的值未逐个验证，使用前需实测。
- 本地运维临时文件 `%TEMP%\esf-newbox.pwd`、`%TEMP%\esf-jump\esfops.pwd` 需随轮换更新并在收尾时清理。
- 会话中曾出现过的明文密码已通过 KB 规则禁止再记录；如需使用，按上表到对应文件读取，不要从本文档或聊天记录取。

## 系统账号

| 机器 | 账号 | 说明 |
|---|---|---|
| 新机 119.29.82.217 | `administrator` | WinRM/RDP 运维账号 |
| 老机 119.91.99.176 | `Administrator` / `esfops` | `esfops` 是迁移期临时管理员，**收尾必须删除** |
| 114.132.84.150 | `Administrator` | RDP 自动登录；密码在 `%TEMP%\esf-114-fs.rdp` 的保存凭据里（cmdkey） |

## 217 部署凭据（2026-12-11 起：Windows 凭据管理器）

- 操作侧部署脚本 `deploy/deploy-server-bundle.ps1`（仓库跟踪，2026-12-11 新增）**只从 Windows 凭据管理器读凭据**：普通凭据（generic），目标名默认 `esf-deploy-217`，账号 `administrator`（217 的 WinRM 运维账号）。
- 录入由用户本人在交互式终端执行（口令只在该终端输入，不进仓库、不进日志、不进对话）：
  `cmdkey /add:esf-deploy-217 /user:administrator /pass`
  图形界面等价路径：控制面板 → 凭据管理器 → Windows 凭据 → 添加普通凭据（网络地址填 `esf-deploy-217`，用户名填 `administrator`）。
- 脚本**不再**读 `$env:ESF_ADMIN_PASSWORD`，也**不再**读 `%TEMP%\esf-newbox.pwd`；凭据未录入时直接报错并 exit 2，不提示、不卡住等输入。
- 口令轮换后需重新录入：先 `cmdkey /delete:esf-deploy-217`，再按上面命令重新 add。
- **2026-12-11 实测（本机）**：`cmdkey /list` 里 `esf-deploy-217` 是 **Domain Password** 类型（`Domain:target=esf-deploy-217`，user `administrator`，persist=3）。`CredRead` 能读到条目，但**口令块为空（`CredentialBlobSize=0`）**；本机所有 Domain Password 凭据（含能正常 RDP 自动登录的 `TERMSRV/114.132.84.150`）都是 0，只有 Generic 类型（如 MySQL secret store 那条）才返回口令块。结论：**域凭据无法用来给脚本构造 PSCredential**；脚本现在两种类型都试，命中但读不到口令时以 `win32=-1 / empty password blob` 报错退出，不提示、不连 217。
- 遗留：老的全流程脚本 `scripts/release.ps1` 仍从 `%TEMP%\esf-newbox.pwd` 读口令，**本轮未改**；它不是 2026-12-11 实际执行部署的脚本。
- **2026-12-12 补充实测（本机）**：凭据管理器里 `esf-deploy-217` **同时存在 Generic 与 Domain 两条**，**Generic 条目（目标名 `esf-deploy-217`，type=1）口令块可读**（`CredentialBlobSize=44`，user `administrator`），Domain 条目仍是 0 字节 → 用 Generic 那条就能构造 PSCredential 连 217 的 WinRM。本次用它跑通了 217 的只读核对、插件包上传、`.env` 期望值改 0.71 与 API 重启。

## 密钥与令牌

- 服务端 `.env`：`JWT_SECRET` 沿用迁移前生产值（不写在此处）；`C:\esf\server\.env` 与老机同款。
- 启动器与服务器之间的更新 feed 不需要鉴权（公开静态文件）。
- 游戏侧 `launch_tokens` 由平台签发，10 分钟内有效、单次使用（见 [[ranked-challenge]]）。

## 轮换/清理清单（迁移收尾）

0. **administrator 口令轮换（2026-11-11，P0）**：`ESF_MP_ARCHIVE.md` 曾在公开仓库泄露两台服务器
   administrator 明文口令（11-11 已从文档移除，但 git 历史仍在）。
   - 新机 119.29.82.217：**已完成**，用 `deploy/security/rotate-admin-password.ps1` 轮换并复连验证，
     新值写回 `%TEMP%\esf-newbox.pwd`。
   - 114 游戏服：**已完成**（2026-11-11，RDP 登录后在管理员 cmd 执行 `net user administrator *`，
     回显「命令成功完成」）；使用与新机**不同**的口令。
   - 剩余收尾：本机 RDP 保存凭据需删除后重新保存；确认 114 自动登录未使用旧口令；复核游戏服端口与心跳。
   - 本机 RDP 保存凭据：`cmdkey /delete:TERMSRV/119.29.82.217`、`cmdkey /delete:TERMSRV/114.132.84.150`
     及 `cmdkey /delete:LegacyGeneric:target=TERMSRV/114.132.84.150`，删除后重新连接并记住新口令。
   - 相关计划任务均为 SYSTEM，改密不影响运行；但改完要确认 114 没有依赖旧口令的自动登录。
   - 轮换完成后 git 历史中的旧值**即作废**；不做历史重写（需 force push，会波及未合并分支，收益低于风险）。
1. 删除老机 `esfops`，复位 `LocalAccountTokenFilterPolicy`（设回 0 或删除）。
2. 删除老机 RDP 保存凭据（`cmdkey /delete:...`）与 `%TEMP%` 下的密码文件。
3. 轮换 `esf_app` / `esf_amxx` / `esf_backup` 密码，并同步 `.env` 与 `amxx.cfg`。（2026-11-09 已执行一轮，见 log）
4. 确认 `C:\esf\CREDENTIALS.txt` 的 ACL 只给 Administrators。
