---
title: ESF 平台知识库索引
category: index
tags: [index, rules]
updated: 2027-01-01T04:52:54+08:00
---

# ESF 平台知识库

本目录是 ESF 平台（启动器 / 服务端 / AMXX 插件 / 线上环境）的**唯一权威背景库**。
## 最近
- [[release/ops-20261222-114-072|AMXX 0.72 上线 114：SQL 连接复用 + 60 秒心跳（2026-12-22）]] — 04:49:02 更新器应用 0.72（停服约 15 秒）；217 60 秒窗口 Connections 0/s、Com_replace 0.067/s、Queries 0.72/s（部署前约 39.5/s）；amxx_builds 四行 0.72 每分钟推进；回滚点 20261222-044902 与 `.env`/manifest 备份。根因与本地验证见 [[decision/amxx-sql-connection-reuse-2026-12-21]]。
- [[decision/arena-room-state-fix-2026-12-21|房间状态异常修复：擂台/排位隔离、票据与过期回收（2026-12-21）]] — participant 只认权威名单、观战 4 人事务上限、擂台 waiting 确认无人 60s / 有人进服 15 分钟兜底、180s 弃权默认关闭、217 无人残留清理、本地验证审核版。
- [[decision/admin-console-2026-12-21|值班台：管理台重做（2026-12-21 定稿 / 2026-12-22 生产化整改，未上线）]] — 独立 Web 值班台、能力矩阵 43 项、房间运维五个操作、版本记录落库、迁移 060/061/062；整改后仍 NO-GO，卡生产凭据、更新包签名、监控告警与最小权限签字。
- [[decision/release-0-6-73-asset-library-2026-12-20|0.6.73 发布：资源库封面与详情补全、hidden 过滤（2026-12-20）]] — 发布证据、正式版验真、差量与备份容错首次验证。
- [[decision/wrap-up-0-6-69-2026-12-20|0.6.69 与四条线收口归档（2026-12-20）]] — 线上 0.6.72；0.6.69 已被取代不再发；四条线与架构线均已并入 main；审核版归档位置。
- [[decision/release-0-6-72-match-flow-2026-12-17|0.6.72 发布：匹配自动入场、059 结算、错误反馈]] — 发布证据、安装包/接口核验、备份锁文件告警。
- [[decision/match-flow-recovery-2026-12-17|匹配卡局修复与自动进入收敛]] — 共享自动入场、059 collation、错误分类/状态码、p4关闭热区。
- [[decision/dialog-focus-accessibility-2026-12-16|对话框键盘焦点与错误播报]] — Sheet/Drawer/Modal 焦点陷阱、inert、Esc 还焦点、form-error live region。
- [资源库 · 格斗技巧图鉴视觉方向](../design/asset-technique-atlas-2026-12-16.md) — 图集+解说+视频外链，四级索引/两栏主舞台。
- [[decision/timeline-report-context-2026-12-16|Timeline 报告上下文超限修复]] — 360k chars 预算 + prefixLength=0；连续生成三份报告。
- [[decision/release-0-6-71-probe-hotfix-2026-12|0.6.70 漏文件事故 → 0.6.71 紧急上线]] — 发布白名单/必需跟踪校验，安装包 app.asar 核验。
- [[decision/presence-revert-fix-2026-12|状态回退修复与服务端热修]] — 旧服务端缺字段兼容、focus/dnd 压过旧 statusText、057/058 已部署。
- [[decision/presence-sync-2026-12|状态跨端同步与显示优先级]] — presenceMode 心跳同步、显示优先级与仅 focus/dnd 着色。
- [[decision/acceptance-invariants-2026-12|验收反馈不变量与属性测试]] — 浮层 open、雷达详情、p3/p5、Steam 文案、2v2 迁移的性质测试与痛点。