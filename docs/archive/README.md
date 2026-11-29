# 文档归档

> 建立：2026-11-30  
> 这里放历史快照，**不是当前事实**，不要作为交接起点。当前入口见 [docs/README.md](../README.md)。

## 为什么归档

仓库曾累积六十多份 md，交接时容易被旧版本、旧 UI 阶段、旧评估误导，也会让 AI 每次全量阅读。处理原则是：**先归档、保留 git 历史，再确认无引用后删除**；本轮只归档，不删除。

## 归档内容（23 份）

### design/（16 份）

- 0.5.0 UI 重做的阶段文档：P1-SHELL、P2.1-TAGS-RELEASES、P2-LOBBY、P3-RANKED、P4-CHALLENGE、P5-SERVERS、P6-ASSETS-ADMIN、P7-SETTINGS-LOGIN、P8-CLEANUP、P9-CHANNEL。
- 已冻结的 UI 交接与审计：HANDOFF-ui-redesign（0.5.0）、HANDOFF-0.5.21、ESF-UI-AUDIT。
- 已完成的计划/报告：PLAN-0.6-anti-occupy、PLAN-0.6.1-challenge-polish、REPORT-0.6.1。

### handoff/（3 份）

- HANDOFF-2026-11-11、HANDOFF-0.6.5、HANDOFF-UI-REDESIGN。均已被 HANDOFF-2026-11-30 取代；其中 HANDOFF-UI-REDESIGN 是 2026-11-18 的排版修复轮次，不是 UI 总进度。

### release/（2 份）

- RELEASE-2026-11-11、release-0.4.0。版本事实以 CHANGELOG 和 kb/current-state 为准。

### assessment/（2 份）

- ASSESSMENT-2026-11-11、ACCEPTANCE-SIM-2026-11-11。旧评估/模拟验收，部分问题已修复；不要直接当现状。

## 使用规则

1. 只有明确要追溯“当时怎么决定/当时什么状态”时才进来。
2. 优先按文件名和关键词定位单份，不要整目录阅读。
3. 归档内的相对链接可能已随移动失效；需要现行路径时回 [docs/README.md](../README.md) 查。
4. 归档内容不再更新；新结论写到 HANDOFF、CHANGELOG 或 `docs/kb/`。
