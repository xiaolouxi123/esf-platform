# ESF 文档入口

> 最后整理：2026-12-05  
> 目的：让接手的人或 AI 只读 3–5 份文档就能开始工作，不再全量扫描 docs。  
> 现状：docs 下 48 份当前文档（含本文件），历史文档在 [docs/archive/](archive/README.md)。

## 1. 先读这六份（约 12 分钟）

1. **[HANDOFF-2026-12-05.md](HANDOFF-2026-12-05.md)**：**最新交接报告**——今天修好了什么、线上是什么、怎么验证、有什么坑。
2. **[HANDOFF-REMAINING-2026-12-05.md](HANDOFF-REMAINING-2026-12-05.md)**：**剩余工作参考交接**——P0 发版前 → P1 设计系统收尾 → P2 其余页面 → P3 未拍板阶段，每条带落点与验收。
3. **[HANDOFF-2026-11-30.md](HANDOFF-2026-11-30.md)**：架构 / 代码地图 / 历史沿革总览（**现状以 12-05 那份为准**）。
4. **[kb/current-state.md](kb/current-state.md)**：线上版本、两台机器、数据库、发布链路、当前待办的权威快照。
5. **[kb/index.md](kb/index.md)**：按主题跳到决策/环境/模式/排障页；不要顺着它把所有页面读一遍。
6. **[CHANGELOG.md](../CHANGELOG.md)**：版本事实。交接文档与 CHANGELOG 冲突时，以代码/线上实测为准，其次 CHANGELOG。

如果这次任务是私聊/未读，再读 **[FEATURE-PRIVATE-CHAT-UNREAD.md](FEATURE-PRIVATE-CHAT-UNREAD.md)**；其他任务不要默认读它。

## 2. 按任务取用

| 你要做什么 | 读这一份 | 说明 |
| --- | --- | --- |
| 接手今天这轮修复 | [HANDOFF-2026-12-05.md](HANDOFF-2026-12-05.md) | 今天做了什么、线上现状、验证命令、坑 |
| 继续做剩余工作 | [HANDOFF-REMAINING-2026-12-05.md](HANDOFF-REMAINING-2026-12-05.md) | P0–P3 清单，含落点、验收、依赖、风险 |
| 查架构与代码地图 | [HANDOFF-2026-11-30.md](HANDOFF-2026-11-30.md) | 架构、代码地图、完成度、风险、待办、踩坑 |
| 确认线上是什么版本 | [kb/current-state.md](kb/current-state.md) | 版本、机器、端口、发布与回滚 |
| 跑验收 | [ACCEPTANCE-0.6.61.md](ACCEPTANCE-0.6.61.md)、[ACCEPTANCE-DEFERRED-2026-11-22.md](ACCEPTANCE-DEFERRED-2026-11-22.md)、[GAME-ACCEPTANCE-RUNBOOK.md](GAME-ACCEPTANCE-RUNBOOK.md) | 已通过 / 明确未通过 / 真人游戏内步骤 |
| 查性能与资源库历史结论 | [PERF-AUDIT-2026-11-19.md](PERF-AUDIT-2026-11-19.md)、[ASSET-LIBRARY-AUDIT-2026-11-21.md](ASSET-LIBRARY-AUDIT-2026-11-21.md) | 结论仍有效，但数字要按当前版本复测 |
| 改 UI | [design/ESF-UI-SPEC-v2.md](design/ESF-UI-SPEC-v2.md)、HANDOFF 第 6.5 节 | SPEC 是 0.6.53 的目标稿，落地状态看 6.5；阶段文档已归档 |
| 改插件/约战 | [AMXX_PLUGIN_DESIGN.md](AMXX_PLUGIN_DESIGN.md)、[AMXX_CHALLENGE.md](AMXX_CHALLENGE.md)、[CHALLENGE-HOSTING-OPTIONS.md](CHALLENGE-HOSTING-OPTIONS.md) | 设计、协议、容量与自建服方案 |
| 发布/运维 | [RELEASE.md](RELEASE.md)、[MONITORING.md](MONITORING.md)、[REVIEW-WORKFLOW.md](REVIEW-WORKFLOW.md) | 发布检查、监控、评审流程 |
| 多服/数据库/迁移 | [design/HANDOFF-MULTI-SERVER-AMXX.md](design/HANDOFF-MULTI-SERVER-AMXX.md)、[SERVER_MYSQL_LOGIN.md](SERVER_MYSQL_LOGIN.md) | 多服与 MySQL 登录的历史/现状 |
| 查旧决策与事故 | [docs/archive/](archive/README.md) | 只在明确要追溯时进，禁止把归档当现状 |

## 3. 文档状态

- **current**：描述当前系统，可直接作为工作依据。上表未标 archive 的都是 current。
- **archival**：历史快照，只用于追溯“当时为什么这样做”。全部在 [docs/archive/](archive/README.md)。
- **superseded**：已被新文档替代，但内容仍有参考价值；当前仓库不保留这类独立文件，结论已并入 HANDOFF/CHANGELOG/KB，原文进 archive。

历史交接（HANDOFF-2026-11-11、HANDOFF-0.6.5、HANDOFF-UI-REDESIGN）、0.5.0 的 P1–P9 阶段设计、0.6.1 计划与报告、旧评估/旧发布清单，均已归档；不要从它们开始交接。

## 4. AI 阅读协议

1. 先读本文件，再按第 1 节读四份；不要 `Get-ChildItem docs -Recurse` 后全读。
2. 只打开与当前任务相关的 1–2 份专题文档；需要某个历史决定时，用 `rg` 在 `docs/kb/` 和 `docs/archive/` 里搜关键词，再读命中文件。
3. 文档与代码冲突时，以代码和线上实测为准；修完代码后回写 HANDOFF 或 KB，不要新开一份“最终版”。
4. 归档目录默认只读；不要修改归档内容来“纠正现状”，应在 current 文档里写新结论。
5. 任何“已验收/已修复”必须有版本号、提交号、命令或截图证据；没有证据的结论写成“待验证”。

## 5. 维护规则

- **单一事实源**：版本与线上状态 → `kb/current-state.md`；版本变更 → `CHANGELOG.md`；交接总览 → `HANDOFF-2026-11-30.md`。三者互相链接，不复制大段内容。
- **不再为每个阶段新建 HANDOFF/PLAN**：阶段完成后，把结论并入 HANDOFF + CHANGELOG + current-state，过程文档移入 `docs/archive/design/`。
- **归档用 `git mv`**，保留历史；归档文件开头不要求改写，但不得再作为交接入口。
- **链接检查**：移动文档后，至少检查 `README.md`、`PRODUCT.md`、`docs/kb/index.md`、`docs/kb/log.md`、`amxx/README.md` 的引用。
- **安全**：文档不写口令、令牌、私钥、邀请码；凭据只在密码库/当面交接。
