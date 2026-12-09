---
title: 发布记录示例（不参与统计）
category: pattern
tags: [release, example]
updated: 2026-12-09T23:20:00+08:00
---

# 发布记录示例

这些是**示例/演练数据**，不是真实发版记录：

- 放在 `docs/kb/release/examples/` 下，`analyze` 默认**不读**这个目录（只读 `docs/kb/release/releases.jsonl`）。
- `node scripts/release-log.cjs analyze` 不会统计这里的记录；要单独看，用
  `node scripts/release-log.cjs analyze --file docs/kb/release/examples/example-records.jsonl --out <输出路径>`。
- 真实发版记录一律写进 `docs/kb/release/releases.jsonl`（追加式，一行一条）。
- 每条示例都带 `example: true` 标记，方便识别。
- 这批数据来自发版准备那轮的**演练**，只作基线参考，不作真实统计依据。
- `baseline-analysis.md` 是用这批示例数据跑 `analyze` 生成的**基线参考报告**，同样不进统计，只用来演示报告长什么样。

```powershell
node scripts\release-log.cjs analyze --file docs\kb\release\examples\example-records.jsonl --out docs\kb\release\examples\baseline-analysis.md
```
