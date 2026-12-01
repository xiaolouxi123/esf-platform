# ESF 平台架构与接口清单

> 单一事实源：代码为准。本文配合 `docs/esf-platform-architecture.html` 阅读（source-backed 架构图，锁定 commit `5054556`）。

## 1. 架构总览

三层隔离，各层边界明确：

- **玩家端**：ESF 启动器（Electron，唯一入口：登录 / 大厅 / 资源库 / 约战 / 排位 / 私聊 / 管理台），拉起游戏客户端（hl.exe / FCX）。
- **平台服务端**（119.29.82.217）：Caddy 终结 TLS 并反代 `127.0.0.1:3000`，Express 提供 API，MySQL 是唯一持久化。
- **游戏服**（114.132.84.150）：HLDS 内加载 4 个 AMXX 插件，插件经 `esf_amxx` 账号直连 MySQL（消费 token、回写在线、约战/排位结算），平台通过 A2S 轮询在线与人数。

关键链路：启动器 `POST /api/launch-token` 拿 token → 写进游戏配置 → 拉起 hl.exe `+connect` → 插件校验 token 并识别身份 → 约战/排位结算走 MySQL 存储过程。

## 2. 接口清单（按域，挂载于 `/api`）

| 域 | 路由文件 | 关键端点 | 权限 |
|---|---|---|---|
| 账号 | `auth.js` | `/register` `/login` `/2fa/*` `/sessions` `/email/*` `/forgot/*` | 公开 + 登录 |
| 我的 | `me.js` | `GET /me` `GET /me/stats` `PATCH /me` | 登录 |
| 成员 | `members.js` | `/members` `/members/:id` `/members/presence` `/members/me/status` | 登录 |
| 在线 | `presence.js` | `GET/POST /presence` | 登录 |
| 大厅频道 | `chat.js` | `/chat` `/chat/state` `/chat/read` `/chat/messages/:id/report` | 登录 |
| 私聊 | `dm.js` | `/summary` `/conversations` `/conversations/:id/messages` `/read` `/typing` `/block` `/report` | 登录 |
| 约战 | `challenges.js` | `/challenges`（建/join/leave/ready/start/result/spectate/rounds/rematch）`/queue` | 登录 |
| 排位 | `ranked.js` | `/ranked/state` `/queue` `/ready` `/bet` `/spectate` `/finish` `/settle` `/leaderboard` `/history` | 登录 |
| 段位 | `ranks.js` | `GET /ranks` | 公开 |
| 头衔 | `titles.js` | `GET /titles`（写操作 ops/admin） | 登录 + 管理 |
| 服务器 | `servers.js` | `/servers` `/lookup` `/detail` `/claim` `/claim/verify` `/mine` `/mine/:key/settings` `/claim/:key/revoke` | 登录（revoke ops） |
| 启动凭证 | `launch.js` | `POST /launch-token` | 登录 |
| 资源库 | `assets.js` | `/assets` `/tags` `/collections` `/mine` `/assets/:id`（download/visibility/rating/comments/reports）`/admin/assets` `versions` | 公开 + 登录 + staff |
| 收藏 | `favorites.js` | `GET/PUT /favorites` `POST/DELETE /favorites/:serverKey` | 登录 |
| 经济 | `economy.js` | `GET /economy/summary` | 登录 |
| 配置 | `config.js` | `GET /config`（客户端版本 / 更新源） | 公开 |
| 健康 | `health.js` | `GET /health` | 公开 |
| 插件 | `plugins.js` | `GET /plugins/observability` | 登录 |
| 运营 | `ops.js` | `/ops/claim` `/ops/:id/result`（agent key）`/ops`（admin） | agent/admin |
| PR 通知 | `pullEvents.js` | `POST /ops/pull-events`（x-esf-secret）`GET /admin/pull-events` | secret/staff |
| 管理台 | `admin.js` | `/admin/overview` `/servers` `/ranks` `/users` `/invites` `/platform` `/audit` `/occupancy` `/reports` `/sanctions` | staff 分级 |

## 3. 插件 ↔ 平台 API 映射

| 插件 | 对接方式 | 对应平台能力 | 关键职责 |
|---|---|---|---|
| `esf_platform_auth.sma` | MySQL `launch_tokens` + `amxx_builds` | `POST /launch-token`、`GET /plugins/observability` | 进服 token 校验、身份识别、版本上报 |
| `esf_ranked_lock.sma` | MySQL `ranked_matches` / `server_status` | `POST /ranked/*` | 排位锁服：只放有 token 的参赛者进，`ranked_fail_open` 兜底 |
| `esf_gamemode.sma` | MySQL `server_status` 心跳 | `GET /servers`（A2S） | 模式切换、在线人数上报 |
| `test_ranked.sma` | MySQL 存储过程 `settle_challenge_match` / `settle_ranked_match` | `POST /challenges/*`、`POST /ranked/settle` | 约战/排位战斗流程、结算、观战、身份绑定 |

> 注意：插件**不**走 HTTP，全部经 `esf_amxx` 只读/最小权限账号直连 MySQL；平台侧 A2S 只读在线信息，约战结果由插件写存储过程结算，不回传平台 HTTP。

## 4. 核心能力强化清单（按优先级）

1. **迁移可重放性**（已修）：`migrate.js` 有 `schema_migrations` 记录表 + `--baseline/--force`；全仓仅 `002_seed.sql` 一处覆盖式 UPSERT，已改为「存在则不覆盖」；`005/007/010/045/048` 本就幂等；`036/037/039/042` 是 `ALTER` + `DROP/CREATE PROCEDURE`，重放只重置过程定义、不改数据。
2. **约战结算防白给**（已修）：`settle_challenge_match` 已加 0:0 作废守卫；排位结算已幂等（`039`）。回归点：插件侧「开赛后才进服不参与结算」需重编译 `.amxx`。
3. **单文件过大**（评估）：`amxx/test_ranked.sma` ~3900 行，平台/排位/约战/观战逻辑耦合；AMXX 是 PAWN 单文件编译，拆文件需评估成本。
4. **运行时版本**（低）：生产 Node 18.20.8 与 `engines >=20` 不符，历史遗留，升级需回归。
5. **A2S 轮询**（观察）：`serverPoller` 轮询三台 HLDS；玩家反馈「卡」时优先排查此处与首页轮询合并。

6. **社区服约战闸门**（已修）：`createRoom`/`joinQueue` 统一走 `assertChallengeServer()`——社区服必须 `claim_status='verified'` 且 `allow_challenge=1`、在 `open_schedule` 时段内；开房还受 `max_concurrent_rooms` 限制。排位选服池只收 `host_type='platform'`（`ranked.js` 两处），社区服即使开了 `allow_ranked` 也不进排位。

## 5. 协作与发版红线

- 协作者分支规范见 `docs/COLLABORATION.md`；PR/push 经 `notify-pull.yml` → `/api/ops/pull-events` → 管理台「协作者动态」。
- **未获用户对审核版功能的明确确认，不得发版**；发版前 `check-versions` 12 PASS、测试全绿、桌面审核版交用户实点。
