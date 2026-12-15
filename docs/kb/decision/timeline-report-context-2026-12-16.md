---
title: Timeline 报告上下文超限修复（2026-12-16）
category: decision
tags: [timeline, context, fix]
updated: 2026-12-16T00:27:30+08:00
---

# Timeline 报告上下文超限修复

## 现象
- 当前会话累计 `plugin:timeline/failure` 119 次、`plugin:timeline/report` 0 份；最后失败 00:13:20，payload 约 4.90M tokens，有效窗口 1,044,480。
- 不是模型凭据或网络。Timeline 的一级报告会复用最近主请求的 message 前缀（最后一次 prefixLength=5660、contextSeq≈29672），在长会话上把整段历史带入 side request。

## 处理
- 已临时关闭 desktop profile 的 `timeline-experimental.reportsEnabled` 止血（16:14:16Z 写入后不再新增失败）。
- 根因修复（本地 profile 插件）：`C:\Users\Administrator\.dsh\profiles\desktop\node_modules\@deepseek-ai\dsh-timeline\lib\index.js`；备份 `.bak-context-20261216`。
  - 新增 `TIMELINE_REPORT_CONTEXT_CHARS = 360000` 和 `boundTimelineReportMessages(messages, limit)`：从最新消息向前取能放进预算的完整消息，从头对齐到 user 消息；小上下文原样返回同一引用。
  - 在 `llm/stream` 快照处使用裁剪后的 messages；发生裁剪时把 `prefixLength=0`，避免宿主再次接回过大的 Session 前缀。
- 验证：用 5660 条合成消息调用 helper，输出 372 条/359,167 chars，首条为 user；语法 `node --check` 通过。重新开启 reports 后：request prefixLength=0、messages=73、request JSON 219,962 chars；00:26:42/47/52 生成 level 0/1/2 报告 3 份；至 00:27:24 failure 仍为 119（历史记录，没有新增），request 122、report 3。
- 代价/边界：首次报告只带最近预算内的上下文，不再覆盖整段历史；上层报告只汇总下层报告。npm registry 没有比 0.3.0-rc.2 更新的可用版本；DSH 升级可能覆盖此本地补丁，升级后要复查。

## 当前状态
- `reportsEnabled` 已恢复 true；Timeline 任务树状态不受影响。重复检查时间与计数：00:27:24。
