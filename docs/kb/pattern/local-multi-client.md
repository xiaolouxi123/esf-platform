---
title: 本机三开客户端
category: pattern
tags: [dev, launcher, multi-client, acceptance]
updated: 2026-11-30T22:20:00+08:00
---

# 本机三开客户端

验收人手不足时，用一台电脑开三个客户端自测。服务器看到的是三个普通客户端，不是"假人"。

## 组成

| 角色 | 启动器 | 游戏目录 | 端口 |
| --- | --- | --- | --- |
| A | `--instance=a` | `G:\FCX1\FCX7.02融合版`（原版） | 27021 |
| B | `--instance=b` | `dual_b\hl.exe` + `esf_b\` | 27022 |
| C | `--instance=c` | `dual_c\hl.exe` + `esf_c\` | 27023 |

- 每个实例独立 userData（`esf-launcher-test-<slot>`）、独立配置、独立窗口位置。
- `esf_<slot>` 是真目录：子目录 junction 到原 `esf`，顶层文件各复制一份，`logs`/`downloads` 独立。
- 游戏单实例由两处互斥量控制，都必须各改一个字母：
  - `hl.exe`（shim）：UTF-16 `TurboLauncherMutex` → `TurboXauncherMutex` / `TurboYauncherMutex`
  - `no_hl.exe`（真正的 GoldSrc 启动器）：ASCII `ValveHalfLifeLauncherMutex` → `ValveHalfLifeXauncherMutex` / `ValveHalfLifeYauncherMutex`
- `no_hl.exe` 必须先断硬链接再复制，否则会改到原文件。

## 用法

```
scripts\setup-multi-client.ps1 -Slots b -Source "G:\FCX1\FCX7.02融合版"
scripts\setup-multi-client.ps1 -Slots c -Source "G:\FCX1\FCX7.02融合版"
scripts\dev-3client.cmd          # 起 vite + 三个 --test-profile 实例（9331/9332/9333）
```

三个账号登录后：

- 纯游戏验证：A 开「本地对局」（主图用 `pkwlz_6`，`pkwlz_9` 只存在于线上服），B/C 用「加入服务器 → 自定义地址」连 `127.0.0.1:27021`。
- 平台流程验证（排队/观战/排位）：需要三个真实账号，并且目标服务器可容纳；同机多实例都用 `localServerKey=fcx-1v1-1`，同时「本地对局」会被平台判成同一场比赛而互斥。

## 注意

- Defender 会把改过互斥量的 `hl.exe` 误报为 `Trojan:Win32/Casdet!rfn`。需把 `dual_b`/`dual_c` 加排除项，或从隔离区恢复。
- 重跑 setup 脚本要先把 `esf_<slot>` 的 junction 用 `cmd /c rmdir` 解除，别直接递归删除。
