---
title: 发布流程记录与发布时间优化
category: decision
tags: [release, timing, analysis, process]
updated: 2026-12-11T20:20:00+08:00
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
  ],
  "updateTier": "large",
  "tierBasis": "定档依据：新增 053/054 迁移 + 重建 3 个存储过程",
  "note": "本次发布的口径说明",
  "coordinationSec": 109781,
  "coordinationSource": "manual",
  "coordinationNote": "协调侧耗时的依据",
  "attempts": 3,
  "attemptsNote": "尝试次数的依据"
}
```

- `status`：success / partial / failed。
- `severity`：blocker / high / low。
- `onlineAtStart`：开始发布时是否有玩家在线（true / false / null）。这是「避开玩家高峰」的硬约束依据；没有真实数据时报告用默认假设（工作日凌晨 03:00–06:00）并写明。
- `scale`（可选）：`{ "migrationFiles": 12, "rebuildProcedures": true }`，用于规模因素分析；没有就跳过该维度。
- `updateTier`（可选）：更新难度 / 运维档位，`small` / `medium` / `large`；没写就是「无法分档」，不是错误。
- `tierBasis`（可选）：定档依据（为什么算这一档），报告里逐条列出。
- `note`（可选）：这次发布的口径说明（例如停服与停服窗口口径不同），报告与记录里都带。
- 阶段上的 `timeSource=explicit`：补录历史发布时补录者直接给了真实起止时刻，`finish` 不再改写它。
- `coordinationSec` / `coordinationSource` / `coordinationNote`（可选）：协调侧耗时、来源与依据，见下节。
- `attempts` / `attemptsNote`（可选）：尝试次数与依据，见下节。

## 更新难度分档（small / medium / large）

- 记录里用 `updateTier` 标档位，`tierBasis` 写定档依据，`note` 写口径说明，发布人在 `start` 时一起给：

  ```powershell
  node scripts\release-log.cjs start --version 0.6.67 --content "..." --update-tier large --tier-basis "新增 053/054 迁移 + 重建 3 个存储过程" --note "停服口径说明"
  ```

- **工具不自动推断档位**：没写 `updateTier` 的记录不算错，只是**无法分档**，不参与任何一档的统计；analyze 在报告第 10.4 节逐条列出「无法分档」的记录。
- 档位写错会被守门拦下：`updateTier` 只接受 small / medium / large，`start` 传非法值直接报错退出，格式守门也会拒收非法档位的记录。
- 各档看的维度（报告第 10 节）：

  - **小更新（small）**：耗时（总时长 / 停服时长 / 成功率）、痛点 Top 与代价、发布前必做清单。
  - **中更新（medium）**：小更新全部维度，外加阶段耗时分布与占比、停服窗口（downtimeSec 与占比）、核对耗时占比。
  - **大更新（large）**：中更新全部维度，外加迁移文件数与是否重建存储过程、回滚准备次数、核对成本、失败恢复耗时（失败原因 Top / 恢复耗时中位与 P90 / 失败条数）。

- 分档不放松样本口径：**任一档样本少于 5 条时，该档只给描述统计，不给具体窗口推荐。**
- 三档由**同一条记录**驱动：一条记录定一档，统计与报告都从这一条记录出发，不另开台账。

## 协调侧耗时与尝试次数（2026-12-11 用户拍板新增）

口径：

- `coordinationSec` = 从用户口令到本次发布收尾的端到端墙钟 − 部署脚本执行时长（协调侧：派发 / 等待 / 重派 / 收尾）。
- `coordinationSource` = `auto` / `manual`，**给了 `coordinationSec` 就必须给来源**（与阶段耗时同一约定，统计时分开看）。
- `coordinationNote` = 依据说明（例如下面这次写的是复盘文档的时间账）。
- `attempts` = 本次发布对生产执行部署脚本的尝试次数（含失败重跑），必须是不小于 1 的整数。
- `attemptsNote` = 依据说明。

写法（`start` / `finish` 都能给；已写进 `releases.jsonl` 的记录用 `patch` 就地补录）：

```powershell
node scripts\release-log.cjs start --version 0.6.68 --content "..." --coordination-sec 109781 --coordination-source manual --coordination-note "<依据>" --attempts 3 --attempts-note "<依据>"
node scripts\release-log.cjs finish <id> --status success --downtime-sec 9
node scripts\release-log.cjs patch <id> --coordination-sec 109781 --coordination-source manual --coordination-note "<依据>" --attempts 3 --attempts-note "<依据>"
```

- `patch` 只改目标那一行，仍是**一行一条**，不新增记录、不重排其余行；补录后先过 schema 校验，不合法就不写回。
- **缺字段不算错**（旧记录没有这两个字段），但缺的记录**不参与统计**：analyze 的报告第 11 节会写明「无法分析」并列出缺字段的记录 id，工具不编造、不用 0 顶替。
- 有数据时报告第 11 节给：协调侧耗时的 n / 平均 / 中位 / P90 / 最大（auto 与 manual 分开计数）、逐条记录的值与依据；尝试次数的 n / 平均 / 中位 / P90 / 最大、分布与一次成功率、逐条记录的值与依据。带该字段的记录少于 5 条时标注「样本不足，仅描述统计」。
- 守门：`coordinationSec` 必须是非负数字且带合法来源；`attempts` 必须是 >= 1 的整数；两个 note 必须是字符串。

## 补录历史发布：时间戳口径

- 正常发版用 `stage <id> <阶段>` 开始、`--end` 结束，时间戳是自动打点的实测时刻。
- 补录历史发布、且能确认真实起止时刻时，用 `stage <id> <阶段> --duration-sec <秒> --started-at <时刻> --ended-at <时刻>`：
  两个时刻必须同时给，该阶段标 `timeSource=explicit`，**`finish` 不再把它的时刻归位到发布窗内**，记录里留的就是补录者给的真实时刻。
- 只记得耗时时用 `stage --duration-sec <秒>` 即可：时间戳落在「本次发布开始 → 现在」之间，`finish` 时归位到发布窗内，耗数值不变。
  守门脚本会拦下「结束早于开始」和「结束落在未来」的阶段记录。
- **停服 ≠ 停服窗口**（两个口径，不能互相替代，也不相加）：

  - `stages[].durationSec` 里「停服」= 停服命令本身的耗时；
  - `downtimeSec` = API 从停止到重新监听的窗口（跨停服 / 迁移 / 起服）。

  报告第 1 节会写明这条，`--downtime-sec` 可以显式给真实窗口长度。

## 统计指标

- 总体：次数、成功率 / 部分完成率 / 失败率、总时长与停服时长的平均 / 中位 / P90。
- 阶段分布：每阶段 n、平均、中位、P90、占比、auto / manual 计数；标出最耗时与最不稳定（P90÷中位）阶段。
- 痛点：按 code 次数与占比、平均与累计代价、blocker 数、未解决清单。
- 失败：原因分类计数、平均恢复耗时、重跑次数。
- 时间因素：按时段（3 小时粒度）的工作日 / 周末平均总时长与失败率；按规模（迁移文件数、是否重建存储过程）的总时长；意外代价占比 =（实际总时长 − 各阶段基线中位之和）÷ 实际总时长；停服时长占比。
- **意外代价占比取值口径**：结果**下限钳制在 -100%**（表示实际总时长比阶段基线快 100% 以上）。人工补填的阶段耗时可能大于记录墙钟时长，原始比值会是无意义的大幅负值（如 -5980%），钳制后只表达方向；报告里会写明有几条记录触发了钳制。
- 报告的「数据来源」按实际读取的文件输出（默认 `docs/kb/release/releases.jsonl`；用 `--file` 时显示该文件并注明是指定文件），不写死默认路径。
- `stage --duration-sec` 的时间戳口径：人工补填的阶段**不追加重复记录**（已有该阶段时就地更新耗数值），起止时间一律落在「本次发布开始」到「现在」之间，不落到未来；`finish` 时会把人工补填阶段的时间戳归位到本次发布的时间窗内，耗数值本身不变。守门脚本会拦下结束时间落在未来、或结束早于开始的阶段记录。
- 报告里的耗时按**秒级**显示（`4 分 25 秒`、`18 秒`），不再只按分钟取整——这类发布常常只有几十秒到几分钟，只按分钟显示会把 7 秒显示成「0 分钟」。
- 报告第 10 节是**按更新难度分档**的报告（small / medium / large），三档由同一条记录里的 `updateTier` 驱动，维度与判定规则见上节。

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
