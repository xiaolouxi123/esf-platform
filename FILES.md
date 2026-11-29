# 目录与文件说明

GitHub 文件列表显示的是每个文件**最后一次提交信息**，不是用途说明。本文件按目录解释各部分的职责，只在"单个文件承担关键职责"时才逐个列出。

> 维护约定：新增目录或关键文件请同步本表；只做功能微调不必逐文件登记，避免表格随版本漂移。
> 文档该读哪一份见 [docs/README.md](docs/README.md)，当前状态见 [docs/kb/current-state.md](docs/kb/current-state.md)。

## 根目录（文档）

| 文件 | 说明 |
|---|---|
| `README.md` | 项目总览、架构、本地开发、测试、运维与安全入口 |
| `CHANGELOG.md` | 版本变更记录（发版必须追加） |
| `PROJECT_STATUS.md` | 纯指针：指向 `docs/kb/index.md` 与 `current-state.md` |
| `DESIGN.md` / `PRODUCT.md` | 设计原则与产品定位 |
| `CONTRIBUTING.md` / `SECURITY.md` | 协作规范、漏洞报告与部署安全建议 |
| `AGENTS.md` | 给 AI/新接手的工程约束（编码、测试、发布流程） |
| `FILES.md` | 本文件 |
| `PROJECT_REPORT.md` | 已作废的历史报告，仅作参考 |

## `.github/workflows`

| 文件 | 说明 |
|---|---|
| `ci.yml` | 启动器 lint/test/build + 后端 MySQL 测试 |
| `release.yml` | 打 tag 后构建安装包、发 GitHub Release、写 `latest.yml` |
| `pages.yml` | 官网 GitHub Pages 部署 |
| `uptime.yml` | 公网 API / 官网 / 更新源 / 备份心跳探测 |
| `repair-blockmaps.yml` | 修复 Release 附件 blockmap 的补救流程 |

## `esf-launcher`（Electron 客户端）

| 路径 | 说明 |
|---|---|
| `main.cjs` | 主进程：窗口/托盘、游戏启动与结束、自动更新、IPC |
| `preload.js` | 暴露给渲染层的安全 IPC API |
| `api.cjs` | 后端 HTTP 客户端与统一错误处理 |
| `store.cjs` | 本地设置与登录态（safeStorage）、默认地址与迁移 |
| `launcher-core.cjs` | 纯 Node 逻辑：`launcher.cfg`、启动参数、目录识别、更新脚本生成 |
| `archive.cjs` | 本地演示录像/存档相关逻辑 |
| `config.json` | 打包期注入的构建配置 |
| `src/` | React 界面：`App.jsx` 入口，`components/` 页面与面板（大厅、排位、比赛、管理台、成员/频道等），`lib/` 纯前端工具（格式化、地图、排位缓存、音效），`styles/` 样式 |
| `build/installer.nsh` | NSIS 安装脚本定制（安装前结束进程等） |
| `build/update-fix/` | 更新链路修复用的辅助产物 |
| `scripts/` | 开发工具：截图/回归（`shot.cjs`、`cdp-shot.cjs`）、mock API、审核版构建（`build-review.mjs`）、字体与死 CSS 审计 |
| `tests/` | `node --test` 用例：核心逻辑、IPC/主进程、比赛流程、存档 |

## `server`（后端）

| 路径 | 说明 |
|---|---|
| `src/app.js` / `src/server.js` | Express 应用（路由挂载、Range 更新下载）与启动入口 |
| `src/env.js` / `src/db.js` | 环境变量校验、MySQL 连接池 |
| `src/routes/` | 全部 API：`auth`、`me`、`servers`、`launch`、`members`、`presence`、`titles`、`economy`、`ranked`、`ranks`、`challenges`、`assets`、`admin`、`ops`、`plugins`、`chat`、`favorites`、`config`、`health` |
| `src/services/` | 业务核心：`tokenService`、`ranked`、`challenges`、`arena`、`economy`、`platform`、`sessions`、`invites`、`mail`、`totp`、`audit`、`serverPoller` |
| `src/middleware/` | `auth`、`roles`、`rateLimit`、`securityHeaders`、`errorHandler` |
| `src/lib/` | 密码、错误类型、查询防注入等基础件 |
| `scripts/` | 迁移（`migrate.js`）、本地 MySQL（`dev-db.cjs`）、冒烟（`smoke.cjs`、`smoke-updates.cjs`）、验收模拟、运维小工具 |
| `sql/` | 初始 schema、种子与增量迁移 SQL（编号顺序执行） |
| `test/` | 后端 API / 排位 / 比赛 / 资源 / 更新测试 |
| `updates/` | 更新产物目录（git 忽略），由发布流程写入 |

## `amxx` / `deploy`（游戏服）

| 路径 | 说明 |
|---|---|
| `amxx/*.sma` | 插件源码：平台鉴权、排位锁服、比赛逻辑（`test_ranked.sma`）、gamemode 兜底 |
| `amxx/tools/` | 编译、安装、ASCII 日志映射等脚本 |
| `deploy/deploy-esf-server.ps1` | Windows 服务器一键部署（Node/MySQL/服务/防火墙） |
| `deploy/backup/` | 每日 `mysqldump` + SHA-256 + 保留策略、恢复演练脚本与说明 |
| `deploy/ops-agent/` | 服务器端 ops agent 安装与实现 |
| `deploy/security/` | 管理员口令轮换等安全脚本 |
| `deploy/amxx/`（gitignore） | 含数据库密码的 AMXX 安装包，仅私下分发 |

隧道与本地测试辅助（`start-tunnel.ps1`、`tunnel-watch.ps1`、`启动本地测试服.bat` 等）也在 `deploy/`。

## `scripts`（仓库级发布/工具）

| 文件 | 说明 |
|---|---|
| `release.ps1` | 统一发版入口：版本同步 → 校验 → 构建 → 发布 |
| `check-versions.cjs` | 12 项版本一致性校验，发版前必须全 PASS |
| `sync-versions.cjs` | 跨端版本号同步 |
| `build-server-bundle.cjs` / `.py` | 生成服务器部署包 |
| `update-releases.js` / `announce-release.cjs` | 更新源与公告相关脚本 |
| `publish-amxx.ps1` | AMXX 构建产物发布 |

## `docs`

| 路径 | 说明 |
|---|---|
| `README.md` | **文档入口与阅读顺序**（先读它） |
| `HANDOFF-2026-11-30.md` | 最近一次交接总览：现状、约束、P0 清单、下一步 |
| `kb/` | 知识库：`current-state.md`（当前版本与线上状态）、`index.md`、`log.md`、`decision/`、`pattern/`、`environment/`、`debugging/` |
| `design/` | 设计稿与规格：`ESF-UI-SPEC-v2.md`、各页面 HTML/PNG/PDF、`mockups/` 视觉参考 |
| `archive/` | 已归档历史文档（只读，不要"纠正"归档内容） |
| 其余 `*.md` | 专题文档：验收（`ACCEPTANCE-*`）、监控、发布流程、评审流程、性能/资源审计、比赛方案等 |

## `website`

| 文件 | 说明 |
|---|---|
| `index.html` / `privacy.html` | 官网单页与隐私页 |
| `assets/` | 官网品牌图与界面展示图 |
| `version.json` | 官网展示的版本信息 |
| `sitemap.xml` / `robots.txt` | 搜索引擎相关 |
