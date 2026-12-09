---
title: 发布流程记录与发布时间优化
category: decision
tags: [release, timing, analysis, process]
updated: 2026-12-09T23:40:00+08:00
---

# 发布流程记录与发布时间优化

## 结论

- 形态：**仓库内命令行工具 + 结构化记录文件 + 分析报告**，不进平台界面。
- 工具：`scripts/release-log.cjs`（记录与统计）、`scripts/check-release-log.cjs`（格式守门）。
- 记录：`docs/kb/release/releases.jsonl`，追加式 JSON Lines，一行一条发布记录。
- 痛点词表：`docs/kb/release/pain-points.json`，受控 code；词表外只能 `custom` + 分类。
- 示例：`docs/kb/release/examples/`，**不参与统计**（analyze 只读 releases.jsonl）。
- 分析报告：`docs/kb/decision/release-time-analysis.md`，由 `analyze` 生成。

## 为什么这样做

- 阶段耗时**以自动打点为主，取不到再人工填**：`run` 包住真实命令自动计时，`stage --end` 收口，人工补填用 `--duration-sec`。
- 每段耗时标 `source`（auto / manual），统计时分开计数——自动打点越多的阶段结论越可信，人工估算只作参考。
- 痛点必须走受控词表，否则自由文本无法统计高频。

## 固定阶段名

预检 / 备份 / 停服 / 迁移 / 起服 / 核对 / 实点（实点可选）。

不在列表内的阶段名一律报错。

## 记录数据结构

```json
{
  "id": "r-20261209-231950-0.6.60-oap",
  "version": "0.6.60",
  "content": ["本次发布内容"],
  "env": "prod",
  "operator": "心雨",
  "startedAt": "2026-12-09T02:00:00+08:00",
  "endedAt": "2026-12-09T02:40:00+08:00",
  "status": "success",
  "stages": [
    { "name": "预检", "startedAt": "...", "endedAt": "...", "durationSec": 360, "source": "auto" }
  ],
  "downtimeSec": 120,
  "onlineAtStart": false,
  "painPoints": [
    { "code": "db_migration_failed", "stage": "迁移", "title": "迁移脚本报错", "severity": "high", "costSec": 300, "resolution": "改脚本重跑", "resolved": true }
  ],
  "failures": [
    { "stage": "起服", "reason": "服务启动失败", "error": "...", "handling": "重启服务", "result": "已恢复", "costSec": 120 }
  ]
}
```

- `status`：success / partial / failed。
- `severity`：blocker / high / low。
- `onlineAtStart`：开始发布时是否有玩家在线（true / false / null）。这是「避开玩家高峰」的硬约束依据；没有真实数据时报告用默认假设（工作日凌晨 03:00–06:00）并写明。
- `scale`（可选）：`{ "migrationFiles": 12, "rebuildProcedures": true }`，用于规模因素分析；没有就跳过该维度。

## 统计指标

- 总体：次数、成功率 / 部分完成率 / 失败率、总时长与停服时长的平均 / 中位 / P90。
- 阶段分布：每阶段 n、平均、中位、P90、占比、auto / manual 计数；标出最耗时与最不稳定（P90÷中位）阶段。
- 痛点：按 code 次数与占比、平均与累计代价、blocker 数、未解决清单。
- 失败：原因分类计数、平均恢复耗时、重跑次数。
- 时间因素：按时段（3 小时粒度）的工作日 / 周末平均总时长与失败率；按规模（迁移文件数、是否重建存储过程）的总时长；意外代价占比 =（实际总时长 − 各阶段基线中位）÷ 总时长；停服时长占比。

## 推荐规则

1. 硬约束避开玩家在线高峰：有 `onlineAtStart` 用真实数据，否则默认工作日凌晨 03:00–06:00 并写明是默认假设。
2. 排除历史慢窗口：平均总时长 ≥ 全局中位 ×1.3，或失败率 ≥ 全局失败率 + 20 个百分点（该时段样本 ≥ 3 才生效）。
3. 剩余时段按「成功率高 → 总时长短 → 停服短」排序，给 Top 2–3 个窗口与预计时长区间（P50–P90）。
4. 阶段级省时建议（提前做 / 并行做）。
5. 发布前必做清单：高频未解决痛点按累计代价排序。
6. 风险提示：最近 3 次有 blocker 或失败则建议先补演练。

**样本少于 5 条时只给描述统计与默认建议**，时段类结论一律标注「样本不足」，不输出具体窗口推荐。

## 格式守门

```powershell
cd esf-launcher
npm run check:release-log
```

校验每行 JSON 合法、必填字段齐全、阶段名在固定列表内、痛点 code 在词表内（custom 必须带分类）。任何一条不合格就 exit 1。

## 与其他文档的关系

- [[release-launcher]]：发布手册，第 8 节讲怎么在发布时记录。
- [[release-time-analysis]]：由工具生成的分析报告（时效随记录变化，不要手改）。
- 示例记录在 `docs/kb/release/examples/`，只作基线参考，不进统计。
