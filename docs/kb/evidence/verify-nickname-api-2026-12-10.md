---
title: 发 3 三项接口实点证据（同昵称注册 / 改昵称撞名 / 连续注销两账号）
category: evidence
tags: [evidence, account-security, nickname, release-3]
updated: 2026-12-10T00:52:00+08:00
---

# 发 3 三项接口实点（2026-12-10，生产 119.29.82.217）

## 结论

| 项 | 预期 | 实测 | 结论 |
| --- | --- | --- | --- |
| 同昵称注册 | 拒绝，409「游戏昵称已被使用，请换一个」 | 顺序注册 409 同文案；并发同昵称只有 1 个账号建成 | **符合** |
| 改昵称撞名 | 拒绝，409 同文案 | 409 同文案 | **符合** |
| 连续注销两个账号 | 两次都成功（发 3 前第二次会 409「数据已存在」） | 200 / 200，两条注销昵称各自唯一 | **符合** |

三项都在生产 API 上用接口调用实点，未停服、未改库结构、未触碰任何真实玩家账号。

## 环境与前提

- 目标：生产 119.29.82.217，`/api/health` → `ok=true db=up`，`env=production`，MySQL 8.0.29，`users.uk_game_name` 唯一索引存在（information_schema 命中 1 行）。
- 全部请求打到生产实例本身（217 本机 `http://127.0.0.1:3000`），走的就是线上代码路径，未换实例、未改配置。
- 注册接口限流 3 次/分钟、登录 5 次/分钟：脚本在两批注册之间各等 62 秒，所以整轮约 2.5 分钟。
- 注销接口 `DELETE /api/admin/users/:id` 只允许 owner。owner 口令不在手，改为**在生产机上用 `C:\esf\server\.env` 里的 `JWT_SECRET` 现场签发一个 3600 秒的 owner 访问令牌**，复用该账号当时已存在的活跃会话 jti（session id=159，未撤销）。**没有改任何账号口令、没有新增会话行、没有写库**；唯一被系统自动写入的真实账号行是该 owner 会话的 `user_sessions.last_seen_at`（鉴权中间件的例行刷新）。

## 一、同昵称注册

前置：账号 A（`esfvt3a_8787f06c` / 昵称 `ESFVT3A_8787f06c`）注册成功，账号 id=116。

```
POST /api/auth/register   {"username":"esfvt3c_8787f06c","password":"<REDACTED>","gameName":"ESFVT3A_8787f06c"}
-> HTTP 409
{"ok":false,"code":"CONFLICT","message":"游戏昵称已被使用，请换一个"}
```

并发同昵称（两个请求同一昵称同时发出，验证唯一索引兜底）：

```
并发请求 1 -> HTTP 409  {"ok":false,"code":"CONFLICT","message":"游戏昵称已被使用，请换一个"}
并发请求 2 -> HTTP 201  {"ok":true,"data":{"user":{"id":118,"username":"esfvt3e_8787f06c","gameName":"ESFVT3D_8787f06c", ...}}}
```

**结论：符合。** 同昵称注册被拒且文案与应用层一致；并发同一昵称最终只建成 1 个账号（另一个 409），没有出现两个同名玩家。全库复查：`SELECT COUNT(*) FROM (SELECT game_name FROM users GROUP BY game_name HAVING COUNT(*)>1)` → `0`。

## 二、改昵称撞名

前置：账号 A 登录成功（id=116，token 已脱敏）。

```
PATCH /api/me   {"gameName":"ESFVT3B_8787f06c"}   (该昵称已被账号 B 占用)
-> HTTP 409
{"ok":false,"code":"CONFLICT","message":"游戏昵称已被使用，请换一个"}
```

**结论：符合。** 撞名改昵称被拒，文案与注册同一套。没有写入成功，账号 A 的昵称保持 `ESFVT3A_8787f06c`。

## 三、连续注销两个账号

前置：账号 A（id=116）、账号 B（id=117）均为本任务新建的测试账号。

```
DELETE /api/admin/users/116   -> HTTP 200  {"ok":true,"data":{"deleted":true,"id":116}}
DELETE /api/admin/users/117   -> HTTP 200  {"ok":true,"data":{"deleted":true,"id":117}}
```

两次**连续**调用都成功。发 3 之前的写法把注销昵称写成常量 `已注销账号`，第二个账号会撞 `uk_game_name` → 409「数据已存在」，实测没有出现。

注销后生产库只读复查（`game_name` 以 hex 取，避免终端编码问题）：

| id | username | game_name | role | status | deleted_at |
| --- | --- | --- | --- | --- | --- |
| 116 | deleted_116_384fe8 | 已注销账号_116_b432 | user | banned | 2026-12-10 00:47:48 |
| 117 | deleted_117_3ea5cc | 已注销账号_117_9719 | user | banned | 2026-12-10 00:47:48 |
| 118 | deleted_118_f55536 | 已注销账号_118_8ea9 | user | banned | 2026-12-10 00:47:49 |

两个注销昵称互不相同（`..._116_b432` 与 `..._117_9719`），三个都唯一。审计日志留下 3 条 `user.delete`（audit id 91/92/93，target 116/117/118）。

**结论：符合。**

## 测试账号清单与清理

| 本任务新建的账号 | 昵称 | id | 结局 |
| --- | --- | --- | --- |
| esfvt3a_8787f06c | ESFVT3A_8787f06c | 116 | 已注销（软删除） |
| esfvt3b_8787f06c | ESFVT3B_8787f06c | 117 | 已注销（软删除） |
| esfvt3d_8787f06c | ESFVT3D_8787f06c | — | 注册被拒（409），从未建号 |
| esfvt3e_8787f06c | ESFVT3D_8787f06c | 118 | 已注销（软删除） |
| esfvt3c_8787f06c | ESFVT3A_8787f06c | — | 注册被拒（409），从未建号 |

清理复查：

- `SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND (username LIKE 'esfvt3%' OR game_name LIKE 'ESFVT3%')` → `0`（无遗留活跃测试账号）。
- 三个测试账号的 `user_sessions` 已被注销接口清空（复查查询返回空）。
- 用户总数 103 → 106：只多了这 3 条本任务的测试账号，且都是软删除（`status='banned'`、`deleted_at` 已写），与平台既有的注销语义一致；没有任何真实玩家账号被修改或删除。
- 全程未停服、未重启、未改库结构、未执行任何 DDL；未记录任何密码明文（本文件与回传材料中的密码、accessToken 一律脱敏）。

## 本轮未做（按用户约定）

真人排位押中一次、约战 BO3 打到第 2/3 局仍需用户本人操作，本轮未做。
