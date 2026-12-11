---
title: ESF 平台知识库索引
category: index
tags: [index, rules]
updated: 2026-12-09T19:21:00+08:00
---

# ESF 平台知识库

本目录是 ESF 平台（启动器 / 服务端 / AMXX 插件 / 线上环境）的**唯一权威背景库**。
它记录：做过的决定与理由、改过的关键数字、踩过的坑、当前线上事实。

## 使用规则（给人和 agent）

1. **回答任何项目背景、历史决定、线上现状前，先读本文件，再进对应页面。**
   不确定就查，不要凭记忆回答；记忆与 KB 冲突时以 KB 为准，并顺手更新 KB。
2. **新决定落地时同步写回**：优先改已有页面，别造近似重复页；改完更新 `log.md`。
3. **作废的内容直接删掉**（不是标注"已废弃"堆着）；被新决定取代的数值必须改掉。
   历史过程留在 git 历史里，不在页面里维护过期数字。
4. 页面用 YAML frontmatter（title/category/tags/updated），页面间用 `[[slug]]` 引用。

## 目录

| 页面 | 内容 |
|---|---|
| [[current-state]] | 线上现状：版本、主机、域名、插件构建、待办（最先看这页） |
| [[migration]] | 老服务器 → 新服务器迁移的决定与结果 |
| [[launcher-updater]] | 启动器更新链路：electron-updater、blockmap、差量、发布三件套 |
| [[account-security]] | 登录锁定、忘记密码、QQ 邮箱绑定、管理台重置 |
| [[maintenance-channel]] | 114 免 RDP 维护通道：ops_jobs 命令队列与 pull agent |
| [[ranked-challenge]] | 排位/约战业务规则：战绩历史、结算弹窗、按天房号、guest 与排位锁 |
| [[rank-medal]] | 天梯段位徽章：实时 3D 金属勋章（three/WebGL）、10 张立绘、5 处调用点 |
| [[challenge-limits]] | 约战限制（0.5.23）：只开单挑 1、单局 15 分钟、到点按比分结算 |
| [[anti-occupy-06]] | 0.6 反占服与成员面板：AFK 判负、观战 4 人、锁服排队、可收缩面板、占用看板 |
| [[amxx-plugins]] | AMXX 插件：UTF-8 构建、日志语言、构建心跳、自动更新管线 |
| [[lobby-presence-sound]] | 成员状态行与界面音效：status_text 字段、自动活动、7 音效与开关 |
| [[engine-mode]] | 新引擎（ESF Engine 1.0）：无 hl.exe，参数写 `engine.cfg` 的 `Launcher=` 行 |
| [[launch-compat]] | 启动兼容包（0.5.1）：重试、无窗口检测与 no_hl 回退、兼容模式、诊断包 |
| [[design-language-2026-12]] | 设计语言收口（方向 A）：令牌接管、行动色唯一、浮层三原语、逐页纯色舞台、空态统一、聚焦态 |
| [[hero-visuals-2026-12]] | 新背景与主视觉（深色舞台 + 琥珀微光）：登录/注册/大厅 hero 各一套独立素材、占位素材盘点 |
| [[emblem-super-2026-12]] | 徽标重设计（龙珠超元素）：三版候选与拍板、mark-super.webp、顶栏底座改深色 |
| [[brand-dragon-2026-12]] | 顶栏神龙动画：brand-dragon.mp4、无缝循环、宽度自适应、不压导航 |
| [[handover-review-2026-12]] | 设计四轮成果 · 审核版交接清单：改动/素材/截图/审核版位置/缺失项/待拍板 |
| [[review-acceptance-2026-12]] | 审核版逐页验收对照表（2026-12-09 第二轮）：顶栏神龙、设置宫格弹层（默认连本地那两天，已被下一轮取代） |
| [[review-build-0.6.68-2026-12]] | 审核版 0.6.68（2026-12-11）：默认连生产 + 顶栏审核标识 + 一次性视觉交付截图 + 生产只读核对 |
| [[review-hero-gif-2026-12]] | 大厅对局 hero 卡换成神龙循环动画（2026-12-11）：Steam workshop preview.gif 帧序倒放 + 首尾接缝溶解 + 镜像无缝平铺铺满 |
| [[tokens-tag-error-2026-12]] | 令牌归并（族·色调·透明度）+ 大厅/服务器列表标签与加入按钮对齐 + 错误文案收口（2026-12-10） |
| [[kb-policy]] | 本知识库自身的位置与维护规则 |
| [[servers]] | 三台服务器清单：角色、路径、服务、任务、端口 |
| [[accounts-secrets]] | 账号、凭据存放位置、授权与轮换待办（不写明文密码） |
| [[toolchain]] | 构建/发布工具链：Node、MySQL、Caddy、amxxpc、GitHub Actions |
| [[release-launcher]] | 启动器发布手册（一步步照做） |
| [[release-amxx]] | 插件包发布手册（一条命令 + 自动生效） |
| [[remote-ops]] | 远程运维手法与 PowerShell 陷阱（114 只能 RDP+队列代理） |
| [[known-issues]] | 已解决的问题与根因（乱码、误踢、差量失效、乱码名字等） |

## 交接入口

- [docs/README.md](../README.md)：文档总入口，按“必读 / 按需 / 归档”三档给出阅读路径。
- [docs/HANDOFF-2026-12-05.md](../HANDOFF-2026-12-05.md)：**最新交接报告**（2026-12-05）——今天修好的问题、线上现状、验证命令、坑。
- [docs/HANDOFF-REMAINING-2026-12-05.md](../HANDOFF-REMAINING-2026-12-05.md)：**剩余工作参考交接**（P0 发版前 → P1 设计系统收尾 → P2 其余页面 → P3 未拍板阶段）。
- [docs/HANDOFF-2026-11-30.md](../HANDOFF-2026-11-30.md)：项目交接总览（架构、代码地图、环境与凭据位置、版本发布机制、当前线上快照、完成度/风险、待办与 UI 进度）。**新接手的人先读这份**，再按上面的索引进对应页面。
- [docs/archive/](../archive/README.md)：历史交接、0.5.0 UI 阶段文档、旧评估/旧发布清单；只用于追溯，不作为现状。
- 注意：交接文档是「入口地图 + 某时刻快照」，具体数字以本 KB 与线上现场为准。

## 权威边界

- **代码与配置是最终事实**：本 KB 若与仓库代码/线上文件冲突，以现场为准并回写 KB。
- 密码/密钥**不写进本目录**（会进 git）；只写"在哪里"（见 [[accounts-secrets]]）。
- `PROJECT_STATUS.md` 已并入本库，原文件改为指针，不再维护旧数字。
