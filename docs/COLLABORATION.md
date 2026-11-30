# 协作约定

面向协作者（含 AI 助手）的分支、审查与部署规则。

## 分支

| 前缀 | 用途 |
| --- | --- |
| `feat/` | 新功能 |
| `fix/` | 缺陷修复 |
| `docs/` | 文档 |
| `chore/` | 构建、脚本、依赖 |

- 不直接推 `main`；每个改动开一个分支，从最新 `main` 切出。
- 一个分支只做一件事，PR 标题写清「改了什么」。
- 未经确认不改 `main` 上的历史提交，不强推。

## PR 流程

1. 推送分支 → 开 PR（模板见 `.github/PULL_REQUEST_TEMPLATE.md`）。
2. 平台会在 5 分钟内收到通知，管理台「协作者动态」可见（需要仓库配置 secret，见下）。
3. owner 审查；涉及线上数据、发版、插件的改动必须由 owner 合并。
4. 合并后删除分支。

## 边界

- 不提交密钥、`.env`、`release/` 产物。
- 不碰 `main` 上的发布提交（`release: vX.Y.Z`）与 tag。
- 改动服务端路由/迁移时，PR 里写明是否需要 `deploy-server.ps1` 与 `migrate`。
- 发版只由 owner 执行 `scripts/release.ps1 -Approved`。

## 通知配置（一次性）

1. 生产 `C:\esf\server\.env` 增加 `PULL_WEBHOOK_SECRET=<随机值>` 并重启 `ESFAPI`。
2. GitHub 仓库 Settings → Secrets and variables → Actions 新增 `ESF_PULL_SECRET`，值相同。
3. `.github/workflows/notify-pull.yml` 会在 PR 与推送到 `main` 时推送事件到 `/api/ops/pull-events`。
