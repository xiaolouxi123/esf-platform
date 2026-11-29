# 私聊未读状态与菜单徽标交互需求

> 文档状态：需求定义完成，待评审；代码未开始  
> 关联交接：docs/HANDOFF-2026-11-30.md 第 11 节  
> 适用端：ESF 启动器（Electron + React）与 server（Express + MySQL）  
> 核心约束：状态点与徽标绑定服务端真实未读数；数字变化滚动切换；确认已读后缩小退出；入口位置不因徽标变化而移动。

---

## 0. 结论先行

1. 当前产品没有私聊。server/src/routes/chat.js:3-6 明确写“大厅频道，定位不是 IM，只保留最近 300 条”。
2. 当前“频道未读”是客户端猜测：Lobby.jsx:69-70、244-282 用 localStorage + 最近一页 + 10 秒轮询；换设备、清缓存、超过一页都会失真。
3. 因此本需求不是“给现有私聊加未读”，而是“新增私聊 + 从第一版就用服务端真实未读”。
4. 推荐新增固定“私聊”入口，放在左侧 rail 的固定槽位；现有“频道”入口位置、尺寸、顺序不变。徽标绝对定位，出现/消失不推挤任何入口。
5. 未读数只有一个真相：服务端 dm_members.last_read_message_id 与 dm_messages 的差值。客户端不把 localStorage、当前页消息数、本地减法当真相。
6. 上线前必须同时具备 HTTPS、举报/屏蔽、管理员审计与保留策略；否则不做公测。

---

## 1. 背景与问题

### 1.1 现状

- 公开频道：全服可见，6 秒轮询，最多保留 80 条；没有收件人、会话、已读回执。
- 未读徽标：左侧“频道”tile 的 span.game-badge，绝对定位；数字来自客户端对“最近一页消息”的猜测。
- 没有私聊入口、没有会话列表、没有消息表。
- 现有成员面板/在线状态/头像/角色/段位等组件可以复用，但消息域要新建。

### 1.2 用户问题

- 想私下约战、沟通，不想在公开频道刷屏。
- 想知道“谁给我发了消息、有几条没看”，而不是只看公开频道。
- 徽标数字必须可信；不能点进去之前是 3，点进去发现只有 1，或者换台电脑变成 0。
- 已读后徽标要“收掉”，但入口不能跳、不能把下面的按钮顶来顶去。

### 1.3 为什么不能复用公开频道

- 公开频道没有收件人，无法计算“我的未读”。
- 公开频道只保留 300 条，私聊需要长期会话。
- 公开频道 10 条/分钟限流、200 字上限，不适合私聊。
- 公开频道的内容是全服可见，私聊必须有权限边界。

---

## 2. 目标与非目标

### 2.1 目标

- 1v1 私聊：从成员资料/成员列表/私聊入口发起。
- 会话列表：按最后消息时间排序，显示对方、最后一条摘要、时间、未读数。
- 真实未读：服务端按“最后已读消息 id”计算；多端最终一致。
- 入口徽标 + 状态点：数字逐位滚动；已读后缩小退出；入口不位移。
- 可恢复：断网、401、轮询乱序、已读与新消息竞态都不产生假清零/假未读。
- 可运营：举报、屏蔽、管理员审计、保留策略。

### 2.2 非目标（本期不做）

- 群聊/多人会话。
- 图片/文件/语音/视频消息。
- 端到端加密。
- 消息撤回的复杂仲裁（可先做软删除 + 提示）。
- 已读回执给对方看（“对方已读”不作为本期必须）。
- WebSocket/SSE 实时推送（本期轮询；后续可替换）。
- 跨平台移动端。

---

## 3. 术语

| 术语 | 含义 |
|---|---|
| 会话 conversation | 两个用户之间唯一的 1v1 线程 |
| 成员 member | 会话中的一方，保存 last_read_message_id |
| 未读 unread | 该会话中 id > last_read_message_id 且 sender != 我 且未删除的消息数 |
| 总未读 totalUnread | 所有未归档会话的 unread 之和 |
| 状态点 dot | 入口/会话行上的 6px 橙色圆点，表示“有未读” |
| 徽标 badge | 入口/会话行上的数字胶囊，显示 1–99 或 99+ |
| 已读确认 ack | 客户端上报 lastReadMessageId，服务端返回权威 unread |
| 滚动切换 roll | 数字变化时逐位上下滚动，而不是整块跳变 |
| 缩小退出 shrink-out | totalUnread 变为 0 后，徽标/点缩放淡出并隐藏 |

---

## 4. 信息架构与入口

### 4.1 入口位置（推荐方案 A）

- 左侧 game-rail 新增一个固定“私聊”tile，位于“频道”tile 下方、 “插件”tile 上方。
- 现有“频道”tile 的位置、尺寸、顺序、文案不变。
- 新增 tile 与现有 tile 同宽高（44×42）、同圆角、同 hover/active 规则。
- 徽标绝对定位在 tile 右上角，不参与布局；状态点绝对定位在 tile 左上角，不参与布局。
- 如果 1366×768 或 1180×780 下 rail 高度不足，优先压缩 tile 间距/上下 padding，不允许把入口挪到顶栏或折叠菜单。

### 4.2 备选方案 B

复用“频道”入口，在频道页内加“公开/私聊”两个 tab：

- 优点：不新增 rail 槽位，入口绝对不增加。
- 缺点：公开频道与私聊是两种信息架构，混在一起会让“频道”语义变宽；未读徽标仍要区分公开/私聊。
- 若用户选 B，徽标仍放在原“频道”tile 右上角，数字为私聊总未读；公开频道未读不再单独显示，避免两个数字打架。

**需要用户确认 A/B；本文其余交互按 A 写，B 只影响入口承载，不影响数据/未读/动画。**

### 4.3 入口结构

    私聊 tile
    ├─ 图标（复用现有消息/气泡图标；没有就新增）
    ├─ 文案（小字：私聊）
    ├─ 状态点（左上，6px，橙色）
    └─ 徽标（右上，16px 高，数字/99+）

### 4.4 入口不位移的验收定义

以 tile 的 getBoundingClientRect() 为准：

- 未读 0、未读 3、未读 99+ 三种状态下，tile 的 x/y/width/height 完全一致。
- 徽标出现/消失/数字变化时，tile 的布局位置不变。
- 页面滚动、窗口 resize 后，tile 仍在同一 rail 槽位。
- 不能通过“给 tile 加 padding”或“把徽标放进 flex 流”实现。

---

## 5. 状态模型

### 5.1 唯一真相

    totalUnread = Σ unread(conversation)
    unread(conversation) = COUNT(
      dm_messages m
      WHERE m.conversation_id = conversation.id
        AND m.id > member.last_read_message_id
        AND m.sender_id != me
        AND m.deleted_at IS NULL
    )

### 5.2 展示映射

| totalUnread | 状态点 | 徽标 | 入口 aria-label |
|---:|---|---|---|
| 0 | 隐藏 | 隐藏 | 私聊 |
| 1–9 | 显示 | 显示 1–9 | 私聊，N 条未读 |
| 10–99 | 显示 | 显示 10–99 | 私聊，N 条未读 |
| ≥100 | 显示 | 显示 99+ | 私聊，99 条以上未读（完整数字用 title） |

- 状态点与徽标必须同源；不允许“点有了、数字没有”或反过来。
- 圆点颜色用品牌橙（与平台主 CTA 一致），不要用在线状态的绿色；在线绿只表示 presence。
- 圆点 6px，2px 深色描边，保证在深色 tile 上可辨。
- 徽标 16px 高，圆角 999px，橙色底、深色字；最小宽度 18px，2 位数最小 24px，99+ 最小 28px。
- 数字用 tabular-nums，避免 1 和 8 宽度跳动。

### 5.3 颜色/尺寸 token（建议）

| Token | 值 | 用途 |
|---|---|---|
| --dm-accent | #ff9e45 | 点/徽标底色 |
| --dm-accent-ink | #1a1208 | 徽标文字 |
| --dm-dot-size | 6px | 状态点 |
| --dm-badge-height | 16px | 徽标高度 |
| --dm-badge-radius | 999px | 胶囊 |
| --dm-badge-gap | 3px | 徽标距 tile 边 |
| --dm-roll-dur | 180ms | 单码滚动 |
| --dm-roll-ease | cubic-bezier(.22,1,.36,1) | 滚动缓动 |
| --dm-exit-dur | 160ms | 缩小退出 |
| --dm-exit-ease | cubic-bezier(.4,0,1,1) | 退出缓动 |

颜色最终以 tokens.css 现有品牌色为准；不要新增一套不协调的红/蓝。

---

## 6. 交互规格

### 6.1 首次加载

1. 登录成功后，DmProvider 立即请求 GET /api/dm/unread。
2. 返回前：入口不显示徽标/点，不显示“0”；不阻塞大厅渲染。
3. 返回后：按 totalUnread 渲染；如果请求失败，保持“无徽标”并标记 isStale，不猜测数字。
4. 未登录：不请求、不显示。

### 6.2 收到新消息

- 轮询/打开会话拉到新消息后，更新 totalUnread。
- 如果当前正在该会话、窗口可见且滚动在底部：立即上报已读；否则保留未读并显示徽标。
- 自己的消息不增加未读；服务端必须排除 sender_id = me。
- 新消息到达时，若 totalUnread 从 0→N：徽标 scale .8→1 + opacity 0→1，140ms；点 120ms 淡入。不要弹跳超过 1.05。

### 6.3 打开会话/确认已读

1. 用户点击会话行/入口，进入私聊页。
2. 消息列表渲染完成后，取“当前可见的最后一条消息 id”（通常是列表底部）。
3. 调用 POST /api/dm/conversations/:id/read，body: { lastReadMessageId }。
4. 服务端校验消息属于该会话，并做 GREATEST(last_read_message_id, ?) 更新；返回权威 unread + totalUnread。
5. 客户端用返回值更新；不要本地先减。
6. 如果返回 unread=0：该会话行徽标缩小退出；如果 totalUnread=0：入口徽标/点缩小退出。
7. 如果返回 unread>0：说明读确认后又有新消息，保留徽标并滚动到新数字。

### 6.4 数字变化滚动

- 只对发生变化的数位做滚动；未变化的数位不动。
- 例：8→9，个位 8 向上滚出、9 从下滚入；十位不动。
- 例：9→10，个位 9→0 先动，十位 0→1 延迟 20ms 进入；容器宽度可瞬间变为 2 位，但徽标绝对定位，不影响入口。
- 例：10→9，十位 1 向上淡出，个位 0→9 滚动；整体宽度可瞬间变窄。
- 例：99→100，直接切换为 99+，不做三位数字滚动；用 120ms 交叉淡入 + 1px 脉冲，避免“100”撑爆。
- 例：100→99，从 99+ 切回 99，交叉淡入；不做数字滚动。
- 动画只改 transform/opacity，不改 width/height/margin，避免布局抖动。
- 单码滚动 180ms；多位错峰 20ms；总时长不超过 240ms。
- 连续快速变化（轮询 1 秒内多次）合并为最后一次目标值；不要排队播放动画。

### 6.5 已读后缩小退出

- 条件：服务端确认 totalUnread=0（或该会话 unread=0）。
- 徽标：scale 1→0.6，opacity 1→0，160ms ease-in；结束后 visibility:hidden，保留 DOM 占位。
- 状态点：scale 1→0.8，opacity 1→0，120ms；结束后隐藏。
- 入口 tile 的 x/y/width/height 不变；徽标容器不脱离绝对定位。
- 如果 totalUnread 从 3→2（只读了一个会话）：不做退出，只滚动到 2；不要闪一下再出现。
- 如果 totalUnread 从 1→0 后 200ms 内又来新消息：取消退出，徽标从当前 scale/opacity 回到 1；不要先完全消失再弹出。

### 6.6 99+ 与完整数字

- 徽标最多显示 99+；title 与 aria-label 保留完整数字。
- 服务端返回 totalUnread 可以是 100、1000；客户端只负责展示封顶。
- 不要为了显示完整数字把徽标拉宽到遮挡图标。

### 6.7 会话列表行

- 每行：头像、昵称、最后一条摘要（最多 1 行，省略号）、相对时间、未读徽标/点。
- 行高 56–64px；未读行可加轻微背景高亮，但不要整行闪烁。
- 未读徽标在行右侧固定槽位（宽 28px），出现/消失不推挤昵称和时间。
- 当前打开会话：行背景 active；未读仍显示，直到 ack 成功。
- 空会话：显示“还没有消息，打个招呼吧”，不显示未读。

### 6.8 空态/错误态

| 场景 | 表现 |
|---|---|
| 没有会话 | 插画/图标 + “还没有私聊” + “从成员资料发起” |
| 加载中 | 骨架行，不显示假数字 |
| 网络失败 | 保留上次列表，顶部细条“连接不稳定，正在重试”；徽标保留最后已知值并标记 stale |
| 401 | 交给全局登录态处理；不要清空服务端未读 |
| 会话不存在/无权限 | 404/403 提示，返回列表；不要泄露对方是否存在 |
| 发送失败 | 输入框保留草稿；消息气泡显示“发送失败，重试”；不要假成功 |

### 6.9 键盘/焦点

- Tab 可聚焦私聊 tile；Enter/Space 打开；Esc 返回大厅/关闭会话。
- 关闭会话后焦点回到私聊 tile。
- 徽标/点不可聚焦；数字变化不抢焦点。
- 会话列表支持上下键移动、Enter 打开；当前项 aria-selected=true。
- 消息输入框 Ctrl+Enter 发送（或 Enter 发送、Shift+Enter 换行，二选一，需统一）。

### 6.10 减少动效

- 系统 prefers-reduced-motion 或设置里“减少动效”开启时：
  - 数字变化改为 80ms 交叉淡入，不做位移滚动。
  - 缩小退出改为 80ms 淡出，不做 scale。
  - 新消息不脉冲。
- 不能完全禁用反馈；至少保留颜色/透明度变化。

---

## 7. 数据模型

### 7.1 表

    -- 1v1 会话：user_low_id < user_high_id，保证一对用户只有一条
    CREATE TABLE dm_conversations (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_low_id BIGINT UNSIGNED NOT NULL,
      user_high_id BIGINT UNSIGNED NOT NULL,
      last_message_id BIGINT UNSIGNED NULL,
      last_message_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      UNIQUE KEY uk_dm_pair (user_low_id, user_high_id),
      KEY idx_dm_last (last_message_at, id),
      CONSTRAINT fk_dm_conv_low FOREIGN KEY (user_low_id) REFERENCES users(id),
      CONSTRAINT fk_dm_conv_high FOREIGN KEY (user_high_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

    -- 会话成员：已读游标是唯一真相
    CREATE TABLE dm_members (
      conversation_id BIGINT UNSIGNED NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      last_read_message_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
      last_read_at DATETIME(3) NULL,
      muted TINYINT(1) NOT NULL DEFAULT 0,
      archived TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (conversation_id, user_id),
      KEY idx_dm_member_user (user_id, archived, conversation_id),
      CONSTRAINT fk_dm_member_conv FOREIGN KEY (conversation_id) REFERENCES dm_conversations(id) ON DELETE CASCADE,
      CONSTRAINT fk_dm_member_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

    -- 消息
    CREATE TABLE dm_messages (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      conversation_id BIGINT UNSIGNED NOT NULL,
      sender_id BIGINT UNSIGNED NOT NULL,
      body VARCHAR(1000) NOT NULL,
      client_msg_id CHAR(36) NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      deleted_at DATETIME(3) NULL,
      KEY idx_dm_msg_conv (conversation_id, id),
      KEY idx_dm_msg_sender (sender_id, id),
      UNIQUE KEY uk_dm_client (sender_id, client_msg_id),
      CONSTRAINT fk_dm_msg_conv FOREIGN KEY (conversation_id) REFERENCES dm_conversations(id) ON DELETE CASCADE,
      CONSTRAINT fk_dm_msg_sender FOREIGN KEY (sender_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

    -- 屏蔽
    CREATE TABLE dm_blocks (
      blocker_id BIGINT UNSIGNED NOT NULL,
      blocked_id BIGINT UNSIGNED NOT NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (blocker_id, blocked_id),
      KEY idx_dm_blocked (blocked_id),
      CONSTRAINT fk_dm_block_blocker FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_dm_block_blocked FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

    -- 举报（可复用现有举报表，但私聊需要消息快照）
    CREATE TABLE dm_reports (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      reporter_id BIGINT UNSIGNED NOT NULL,
      reported_user_id BIGINT UNSIGNED NOT NULL,
      conversation_id BIGINT UNSIGNED NOT NULL,
      message_id BIGINT UNSIGNED NOT NULL,
      reason VARCHAR(32) NOT NULL,
      note VARCHAR(500) NULL,
      snapshot_body VARCHAR(1000) NOT NULL,
      status ENUM('pending','handled','rejected') NOT NULL DEFAULT 'pending',
      handled_by BIGINT UNSIGNED NULL,
      handled_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      KEY idx_dm_report_status (status, created_at),
      CONSTRAINT fk_dm_report_reporter FOREIGN KEY (reporter_id) REFERENCES users(id),
      CONSTRAINT fk_dm_report_user FOREIGN KEY (reported_user_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

### 7.2 关键约束

- 同一对用户只能有一条会话：服务端按 min(userA,userB)/max 写入，唯一键兜底。
- 不能和自己建会话。
- 发送前检查双方没有 block 关系；被屏蔽方不能新建/发送；已有会话只读或提示“对方已屏蔽你”（不要泄露太多）。
- last_read_message_id 只能单调递增；服务端用 GREATEST，禁止回退。
- 已读消息必须属于该会话；不能拿别的会话 id 来“已读”。
- 删除消息用 deleted_at 软删除；未读统计排除。
- 会话 last_message_id 在消息插入事务内更新；删除最后一条时回退到上一条或 NULL。
- 消息 body 只存纯文本；渲染层按文本渲染，禁止 HTML。

### 7.3 查询

总未读（轻量，每 10s）：

    SELECT COUNT(*) AS total
    FROM dm_messages m
    JOIN dm_members me
      ON me.conversation_id = m.conversation_id
     AND me.user_id = ?
    WHERE m.id > me.last_read_message_id
      AND m.sender_id <> ?
      AND m.deleted_at IS NULL;

会话列表（30 条）：

    SELECT c.id,
           c.last_message_at,
           m.id AS last_message_id,
           m.body AS last_body,
           m.sender_id AS last_sender_id,
           m.created_at AS last_created_at,
           me.last_read_message_id,
           (SELECT COUNT(*)
              FROM dm_messages x
             WHERE x.conversation_id = c.id
               AND x.id > me.last_read_message_id
               AND x.sender_id <> ?
               AND x.deleted_at IS NULL) AS unread
    FROM dm_conversations c
    JOIN dm_members me
      ON me.conversation_id = c.id
     AND me.user_id = ?
    LEFT JOIN dm_messages m
      ON m.id = c.last_message_id
    WHERE me.archived = 0
    ORDER BY c.last_message_at DESC, c.id DESC
    LIMIT ?;

如果单会话未读子查询在数据量大时变慢，再加 dm_members.unread_count 计数器（事务内增减 + 定时对账）；本期先用上面的索引查询。

---

## 8. API 契约

统一前缀：/api/dm。全部 requireAuth。错误格式沿用 { ok:false, code, message }。

### 8.1 GET /api/dm/unread

响应：

    {
      "ok": true,
      "data": {
        "total": 3,
        "conversations": [
          { "id": 12, "unread": 2 },
          { "id": 18, "unread": 1 }
        ],
        "serverTime": "2026-11-30T06:30:00.000Z"
      }
    }

- 只返回未读 > 0 的会话，减少 payload。
- total 是权威值；conversations 用于行徽标。
- 不缓存；响应头 Cache-Control: no-store。

### 8.2 GET /api/dm/conversations?limit=30&cursor=

响应：

    {
      "ok": true,
      "data": {
        "items": [
          {
            "id": 12,
            "peer": { "id": 7, "username": "yun", "gameName": "yun", "avatar": "", "avatarUrl": "" },
            "lastMessage": { "id": 901, "body": "今晚 8 点？", "senderId": 7, "createdAt": "..." },
            "unread": 2,
            "lastMessageAt": "...",
            "muted": false
          }
        ],
        "nextCursor": null
      }
    }

- 按 last_message_at DESC, id DESC。
- cursor 用 last_message_at + id 的复合游标，避免 offset 漂移。
- 摘要最多 80 字符，服务端截断；不要在列表里传完整长消息。

### 8.3 POST /api/dm/conversations

请求：{ "userId": 7 }

响应：

    { "ok": true, "data": { "id": 12, "created": true } }

- 已存在则 created=false，返回同一条。
- 不能自己；不能对 blocked 关系建；对方不存在返回 404。
- 并发创建用唯一键 + ON DUPLICATE KEY 或捕获 duplicate 后查询。

### 8.4 GET /api/dm/conversations/:id/messages?before=&after=&limit=30

响应：

    {
      "ok": true,
      "data": {
        "items": [
          { "id": 901, "senderId": 7, "body": "今晚 8 点？", "createdAt": "...", "deleted": false }
        ],
        "hasMore": true
      }
    }

- before 用于向上翻历史；after 用于轮询新消息。
- limit 默认 30，最大 50。
- 必须先校验 membership；不是成员返回 404（不暴露会话存在）。

### 8.5 POST /api/dm/conversations/:id/messages

请求：

    { "body": "今晚 8 点？", "clientMsgId": "uuid-v4" }

响应：

    { "ok": true, "data": { "message": { ... }, "conversation": { ... } } }

- body 1–1000 字符，trim；空/纯空白 400。
- 频率限制：20 条/分钟/用户；200 条/天/用户；超限 429。
- clientMsgId 幂等：同一 sender + clientMsgId 重复提交返回已存在消息，不重复插入。
- 事务：INSERT message → UPDATE conversation last_message_id/at → 返回。
- 发送者自己的未读不增加；接收者的 unread 由查询自然增加。

### 8.6 POST /api/dm/conversations/:id/read

请求：{ "lastReadMessageId": 901 }

响应：

    {
      "ok": true,
      "data": {
        "conversationId": 12,
        "lastReadMessageId": 901,
        "unread": 0,
        "total": 1
      }
    }

- 校验 901 属于会话 12；否则 400。
- UPDATE dm_members SET last_read_message_id = GREATEST(last_read_message_id, ?), last_read_at = NOW(3)。
- 返回该会话 unread 与全局 total；客户端以此为准。
- 幂等：重复上报同一 id 返回相同结果。

### 8.7 POST /api/dm/users/:id/block 与 DELETE

- block：写入 dm_blocks；返回 ok。
- unblock：删除；返回 ok。
- 不能 block 自己；重复 block 幂等。

### 8.8 POST /api/dm/messages/:id/report

请求：{ "reason": "harassment|spam|other", "note": "..." }

- 校验消息可见且属于当前用户所在会话。
- 写 dm_reports 快照；返回 report id。
- 管理台有处理入口与审计；本期至少能记录与查询。

---

## 9. 客户端状态与轮询

### 9.1 DmProvider

放在应用根（登录后）：

    {
      totalUnread: 0,
      byConversation: {},
      status: "idle" | "syncing" | "error",
      stale: false,
      lastSyncAt: 0,
      requestSeq: 0
    }

- 不使用 localStorage 作为未读真相。
- 登录成功立即拉一次；登出清空。
- 页面 focus/visibilitychange 立即拉一次。
- 每 10 秒拉 /api/dm/unread（可见时）；隐藏时 30 秒。
- 失败指数退避 10s→20s→40s→60s，成功复位。
- 每次请求带 seq；返回时 seq 小于当前已应用 seq 则丢弃，避免旧轮询覆盖新已读。
- 收到 401 交给全局登录态；不要清空未读后假装 0。

### 9.2 会话页

- 打开会话：先拉最近 30 条；滚动到最底部。
- 每 5 秒拉 after=lastMessageId；窗口 focus 立即拉。
- 只有“窗口可见 + 会话 active + 滚动在底部”才自动已读；否则保留未读。
- 发送后：把服务端返回的消息合并；不本地增加未读；滚动到底部。
- 发送失败：保留草稿，气泡显示失败；不要假成功。

### 9.3 多窗口/多端

- 同一账号另一台设备已读：本端最多 10 秒后通过 /unread 同步。
- 本端已读：立即更新本端；其他端轮询后更新。
- 如果要更快，可在 Electron 内用 BroadcastChannel 同步多个窗口；跨设备仍靠轮询。
- 不要用“本地已读时间”覆盖服务端更大的 last_read_message_id。

### 9.4 竞态

| 场景 | 处理 |
|---|---|
| 已读请求发出后，新消息到达 | 服务端已读只到 901，新消息 902 仍是未读；返回 unread=1；客户端保留徽标 |
| 轮询旧响应晚于已读响应 | seq 丢弃旧响应；或用 serverTime + lastRead 比较 |
| 两个设备同时已读 | GREATEST 单调递增；都返回最终值 |
| 发送与已读同时 | 发送事务先/后都不影响：自己的消息不算未读 |
| 会话被删除/屏蔽 | 403/404；客户端移除列表并提示 |

---

## 10. 动画与视觉实现

### 10.1 数字滚动组件

建议实现 RollingCount：

- props: value, max=99, reducedMotion。
- 归一化：value > max ? "99+" : String(value)。
- 逐位渲染；每个数位一个 1em 高的 viewport，内部 absolute 两个 span（out/in）。
- 变化时给 out 加 dm-roll-out（translateY(-100%) opacity 0），in 加 dm-roll-in（translateY(100%)→0 opacity 1）。
- 只有变化的位执行；未变化位保持静止。
- 位宽用 ch + tabular-nums；容器 min-width 固定，避免数字宽度变化导致抖动。
- 连续变化时取消上一个动画，直接落到最新值。

### 10.2 CSS 关键帧（建议）

    @keyframes dm-roll-in {
      from { transform: translateY(100%); opacity: 0; }
      to   { transform: translateY(0); opacity: 1; }
    }
    @keyframes dm-roll-out {
      from { transform: translateY(0); opacity: 1; }
      to   { transform: translateY(-100%); opacity: 0; }
    }
    @keyframes dm-badge-in {
      from { transform: scale(.8); opacity: 0; }
      to   { transform: scale(1); opacity: 1; }
    }
    @keyframes dm-badge-out {
      from { transform: scale(1); opacity: 1; }
      to   { transform: scale(.6); opacity: 0; }
    }

### 10.3 无障碍与动画

- 动画元素 aria-hidden=true；数字由外层 aria-label 提供。
- 不在动画期间改变 tabindex/focus。
- prefers-reduced-motion 时把 dm-roll-* 换成 80ms fade；dm-badge-out 换成 fade。
- 数字变化用 aria-live=polite 的 visually-hidden 区域播报，500ms 去抖，避免每 10 秒都读。

---

## 11. 边界与异常

| 场景 | 期望 |
|---|---|
| 未登录 | 不显示私聊入口/徽标；不发请求 |
| 0 条未读 | 点/徽标隐藏；入口仍可点 |
| 99+ | 显示 99+；title/aria-label 完整数字 |
| 消息 1000 字 | 服务端接受；列表摘要 80 字；详情完整显示，长文换行 |
| 纯空白/控制字符 | 400；不插入 |
| 重复 clientMsgId | 返回已存在消息，不重复 |
| 发送太频繁 | 429；输入框保留；提示“发送太快” |
| 对方屏蔽我 | 发送 403；已有会话可读但提示；不暴露对方在线状态 |
| 我屏蔽对方 | 会话只读/隐藏输入框；可解除 |
| 会话为空 | 显示空态；不显示未读 |
| 消息被删除 | 未读排除；详情显示“消息已删除”或移除 |
| 账号注销 | 会话/消息按保留策略处理；不能留下可识别隐私 |
| 服务端 500 | 保留最后已知未读，标记 stale；不假清零 |
| 断网 | 同上；恢复后立即同步 |
| 时钟偏差 | 排序以服务端 last_message_at 为准；客户端只做相对时间展示 |
| 轮询乱序 | seq 丢弃旧响应 |
| 已读后 200ms 新消息 | 取消退出，显示新数字 |
| 1180×780 | 入口不溢出；会话列表可滚动；输入框可见 |
| 1366×768 | 同上 |

---

## 12. 安全与隐私

- 必须 HTTPS；P0-C 未解决前不开放私聊公测。
- 每个接口校验 membership；不能靠 id 猜测读别人会话。
- 不在访问日志/错误日志里记录消息正文。
- 举报快照只给有权限的 admin/ops；查看行为写审计。
- 默认管理员不能随意读私聊；只有举报处理/法律要求时按流程，且审计。
- 保留策略需产品确认：建议 180 天热数据，之后归档/删除；账号注销走删除/匿名化。
- 频率限制、重复消息抑制、屏蔽、举报、禁言。
- 前端纯文本渲染；禁止 dangerouslySetInnerHTML；链接自动识别要谨慎（防钓鱼）。
- 反垃圾：新账号限制、同 IP 多账号、举报阈值；先人工，后自动。

---

## 13. 性能预算

| 项 | 预算 |
|---|---|
| GET /unread p95 | < 80ms（社区规模） |
| GET /unread payload | < 2KB（30 个有未读会话） |
| GET /conversations p95 | < 120ms |
| 发送消息 p95 | < 150ms |
| 轮询频率 | 可见 10s，隐藏 30s；打开会话 5s |
| 动画 | 单次 ≤240ms；不触发 layout |
| 列表 | 首屏 30 条；向上翻页 30 条；不一次拉全量 |

如果 /unread 查询超过预算：加 dm_members.unread_count 计数器，事务内更新，定时对账；不要用客户端猜测替代。

---

## 14. 验收标准

### 14.1 数据真实性

1. A 给 B 发 3 条，B 的 totalUnread=3，A 的 totalUnread=0。
2. C 看不到 A/B 的会话与未读。
3. B 打开会话并 ack 到最后一条，服务端返回 unread=0、total 减少 3。
4. B 在另一台设备登录，10 秒内看到相同 total。
5. 清空 localStorage/重装客户端后，未读仍以服务端为准。
6. 超过 100 条时显示 99+，title/aria-label 是完整数字。
7. 已读后新消息到达，未读保留，不被旧轮询覆盖。

### 14.2 入口与动画

8. 未读 0/3/99+ 三种状态，tile 的 boundingRect 完全一致。
9. 8→9、9→10、10→9 逐位滚动；未变化位不抖。
10. 99→100 切到 99+，不出现三位数溢出。
11. totalUnread→0 时徽标 160ms 缩小淡出，点 120ms 淡出；入口不位移。
12. 1→0 后 200ms 新消息到达，徽标取消退出并显示 1，不闪烁。
13. prefers-reduced-motion 下无位移滚动，只有 80ms 淡入淡出。

### 14.3 异常与无障碍

14. 断网时保留最后未读并标 stale；恢复后同步，不假清零。
15. 已读请求失败时徽标不清零，提示重试。
16. 401 交给登录态；不显示 0。
17. Tab/Enter/Space/Esc 可完成打开/关闭；焦点回到入口。
18. 读屏播报“私聊 N 条未读”，数字变化 500ms 去抖。
19. 1180×780 与 1366×768 无溢出、无遮挡、输入框可见。
20. 控制台无 React key/act 警告与未捕获异常。

### 14.4 安全

21. 非成员访问会话返回 404，不泄露存在。
22. 伪造 lastReadMessageId 到别的会话返回 400。
23. 被屏蔽后发送返回 403；举报写入成功并可后台处理。
24. 消息正文按文本渲染，注入 HTML 不执行。
25. 20 条/分钟限流生效，429 可读提示。

---

## 15. 测试计划

### 15.1 服务端

新增 server/test/dm.test.js：

- 建会话幂等、不能和自己、block 拦截。
- 发送/分页/after 轮询/clientMsgId 幂等。
- unread 排除自己/已删除；last_read 单调；跨会话 total。
- 非成员 404、伪造已读 400、限流 429。
- 举报快照与权限。

### 15.2 启动器

新增 tests/dm-unread.test.cjs（纯函数）：

- normalizeUnread(0/9/10/99/100/1000)。
- digitsFor(value) 的逐位差异。
- read ack reducer 的单调合并。
- 旧响应 seq 丢弃。

组件测试（若现有测试栈不支持，至少做构建期静态检查 + 手工验收）：

- badge 0/3/99+ 的 DOM。
- aria-label/title。
- reduced motion class。

### 15.3 手工/E2E

- 两个真实账号、两台机器/两个 Electron profile。
- 覆盖 14 节 25 条。
- 1180×780、1366×768 截图对比。
- 断网/恢复、401、429、重复发送。
- 多端已读竞态。

### 15.4 回归

- 公开频道不受影响：仍 6s 轮询、80 条、10 条/分钟。
- 成员面板/资料卡/右键菜单不因新增入口错位。
- 大厅 2×2 房间卡、排位/约战页仍可正常滚动。
- 打包后 preload/IPC 白名单包含新通道。

---

## 16. 发布与估算

### 16.1 分阶段

| 阶段 | 内容 | 出口 |
|---|---|---|
| P1 数据/API | 表、迁移、unread/conversations/messages/read | 服务端测试通过；Postman/脚本可跑 |
| P2 前端 | DmProvider、入口、会话列表、消息页 | 双账号可聊；未读准确 |
| P3 动画/无障碍 | 滚动、缩小退出、reduced motion、aria | 14.2/14.3 通过 |
| P4 安全/运营 | 举报、屏蔽、审计、保留策略 | 14.4 通过；公测门禁 |

### 16.2 估算

- 后端 2.5 人日（表/迁移/5 个接口/测试）。
- 前端 2.5 人日（Provider/入口/列表/会话/错误态）。
- 动画与无障碍 1 人日。
- 测试与真人验收 1.5 人日。
- buffer 1 人日。
- 合计 7–9 人日；不含举报后台完整 UI（可先做最小处理页）。

### 16.3 发布门禁

- HTTPS 已生效，默认 API 不再走明文。
- 举报/屏蔽/审计/保留策略已定。
- 服务端测试、启动器测试、构建、check-versions 通过。
- 两账号真人验收 + 1180/1366 截图。
- 交接文档第 11 节状态更新为“已上线/已验收”。

---

## 17. 待确认问题

1. 入口 A（新增 rail 槽位）还是 B（频道内 tab）？
2. 私聊保留多久？180 天是否可接受？
3. 管理员是否可读私聊？只在举报后读快照，还是完全不可读？
4. 是否需要“对方正在输入/对方已读”？本期建议不做。
5. 消息长度 1000 字是否合适？是否需要换行？
6. 是否允许发送链接/IP？社区约战可能需要 IP，但要有反钓鱼提示。
7. 举报处理人是谁？owner/admin/ops 的权限边界？
8. 账号注销时私聊如何处理：删除、匿名化、保留 180 天？
9. 是否接受本期用轮询（10s/5s），后续再上 SSE/WebSocket？
10. 是否需要“全部已读”？本期建议只做单会话已读，避免误清。

---

## 18. 代码落点建议（不改变现有入口）

### 18.1 服务端

- server/src/routes/dm.js：5 个主接口 + block/report。
- server/src/services/dm.js：会话创建、未读查询、发送事务、已读更新。
- server/sql/046_dm.sql：4 张表 + 索引。
- server/src/app.js：挂载 /api/dm。
- server/src/middleware/rateLimit.js：dmLimiter。
- server/test/dm.test.js。

### 18.2 启动器

- esf-launcher/src/components/DmPage.jsx：会话列表 + 消息区。
- esf-launcher/src/components/DmBadge.jsx：RollingCount + 状态点。
- esf-launcher/src/lib/dm.js：unread reducer、seq、格式化。
- esf-launcher/src/state/DmProvider.jsx（或现有 state 目录）：全局未读。
- Lobby.jsx：在固定 rail 槽位加入口；现有频道入口不动。
- App.css：dm-* 样式；不改 .game-tile 布局。
- preload.js / main.cjs：dm:* IPC 白名单。
- tests/dm-unread.test.cjs。

### 18.3 不要做

- 不要把未读存 localStorage 当真相。
- 不要把徽标放进 flex 流。
- 不要用公开频道的 300 条表改造成私聊。
- 不要让客户端本地减未读后不回服务端。
- 不要在未做 HTTPS/举报/屏蔽前开放公测。

（完）

---

## 19. 入口实施方案（2026-11-30 定稿）

本节把 §4（入口）、§5（未读）、§18（落点）收敛成可直接施工的方案。此前 §17 问题清单里的第 1 条（A 还是 B）在此关闭：**采用方案 A，新增独立 rail 槽位**，理由是频道不是 IM、语义不该变宽；且方案 B 会让「频道」徽标同时背两个数字，失败模式比 A 多。

### 19.1 入口位置与几何（不改动任何现有入口）

- 顺序：龙珠 → 地图 → 频道 → **私聊** → 插件 → 弹性空隙 → 雷达/设置。私聊插在 频道 与 插件 之间，`esf-launcher/src/components/Lobby.jsx` 里位于频道按钮（约 1050 行）之后、插件按钮（约 1062 行）之前。
- 尺寸：直接复用 `.game-tile game-tile--tool`（`src/App.css:7177` 44×42），不新增尺寸变量、不改 `.game-rail` 的 gap/padding。
- 内容：`<Icon name="chat" size={18} />` + `<small>私聊</small>`；进入私聊页后 small 改成「返回」，与频道/插件现有写法一致。
- 徽标：复用 `.game-badge`（`src/App.css:4649`，`position:absolute; top:1px; right:1px`），因此出现/消失**不参与布局**；三种状态（无徽标 / 1 位数字 / 99+）下 `getBoundingClientRect()` 宽高与 x/y 必须完全一致。
- 配色：沿用现有 `.game-badge` 的红 `#ff4d5e`，不引入 §5.3 的橙色 `--dm-accent`。橙色在这个界面里已经被段位/头衔占用，再加一个橙色点会和「在线」语义打架（现有在线点已是绿色）。若后续确定要橙色，必须同时改 `--accent` 体系，不能只给私聊开小灶。
- 未登录：整个 tile 不渲染（不留空槽），已登录但零会话：tile 显示、无徽标。

### 19.2 私聊页结构（activePage === 'dm'）

沿用现有 workspace 三栏：左 rail 不变、右侧成员栏常驻（产品约束），中间内容区改为两栏。

- 会话列表 288px，独立滚动：
  - 行高 56px，含 32px 头像、游戏名（角色色）、最后一条预览（单行省略）、相对时间、右侧未读圆点+数字；
  - 排序：最近消息时间倒序；无消息的新会话按创建时间倒序；
  - 空态：「还没有私聊」+ 说明「在右侧成员列表点头像，进资料卡后选『发私聊』」，不放按钮跳走以免打断。
- 会话区：
  - 头部 44px：头像、游戏名、在线点、角色 label、「…」菜单（屏蔽 / 举报 / 拉黑后仍显示历史）；
  - 消息区：自己气泡右对齐、对方左对齐，左侧 2px 角色色边条（与成员卡身份色同源）；每条显示时间只在间隔 >5 分钟时出现；发送中显示灰点、失败显示红色重试；
  - 输入区：多行 textarea，Enter 发送、Shift+Enter 换行（与频道一致），2000 字上限 + 剩余字数在 >1800 时才显示；
  - 未选中会话时显示右侧空白态插画，不显示输入框。

### 19.3 发起私聊的三个入口

1. 成员资料卡底部「发私聊」主按钮（`src/components/MemberSidebar.jsx:895-1010` 的 modal 内），点后关闭 modal 并 `setPage('dm')` + 打开/创建会话；
2. 右侧成员列表行悬停出现的小气泡按钮（可选，P2；先不做，避免成员栏拥挤）；
3. 私聊页空态文案引导（见上），不额外放跳转按钮。

其他位置（约战房间、排行榜）本期不加入口，避免入口爆炸。

### 19.4 未读模型（服务端真实，客户端不做真相）

- 表（`server/sql/046_dm.sql`）：
  - `dm_conversations(id PK, user_low_id, user_high_id, created_at, last_message_at, last_message_id, UNIQUE(user_low_id,user_high_id))` —— 用规范化 id 对保证两人只有一条会话；
  - `dm_participants(conversation_id, user_id, last_read_message_id, blocked_at, muted_until, PRIMARY KEY(conversation_id,user_id))`；
  - `dm_messages(id PK AUTO_INCREMENT, conversation_id, sender_id, body, created_at, deleted_at, INDEX(conversation_id,id))`。
- 未读定义：`SELECT COUNT(*) FROM dm_messages m JOIN dm_participants p ON p.conversation_id=m.conversation_id AND p.user_id=? WHERE m.conversation_id=? AND m.id > p.last_read_message_id AND m.sender_id<>? AND m.deleted_at IS NULL`。
- 徽标数字：所有会话未读之和；`>99` 显示 `99+`，`title`/`aria-label` 用完整数字。
- 已读上报：进入会话即 `POST /dm/conversations/:id/read {lastMessageId}`；页面可见且停留时收到新消息也立即上报（避免「看着消息还挂着未读」）；页面隐藏时不报。
- 客户端禁止本地减未读后不回服务端（§18.3）：徽标只信 `/api/dm/summary` 的返回值，本地只做乐观 +1 并 3 秒后以服务端为准回滚。
- 轮询：页面可见时 30s 拉一次 summary；会话打开时 4s 增量拉消息（复用现有 6s 频道的写法，但私聊更频繁一档）；页面隐藏全部暂停（现有 `document.visibilityState` 写法可复用）。
- 兼容：频道未读也按同一套 read 表改造（`chat_read_states`），否则会出现「频道未读靠 localStorage、私聊靠服务端」两套语义。

### 19.5 API 契约（`server/src/routes/dm.js`）

| 方法 | 路径 | 说明 | 主要错误 |
| --- | --- | --- | --- |
| GET | `/api/dm/summary` | `{totalUnread, conversations:[{id,peer,unread,last}]}` 供徽标与列表 | 401 |
| POST | `/api/dm/conversations` | `{userId}`，get-or-create，返回 `{id, peer}` | 400 SELF_DM / 404 USER_NOT_FOUND / 403 BLOCKED |
| GET | `/api/dm/conversations/:id/messages` | `?before=&limit=50`，返回 `{messages, hasMore}` | 403 NOT_MEMBER |
| POST | `/api/dm/conversations/:id/messages` | `{body}`，事务内插入 + 更新 last_message_* | 429 DM_RATE_LIMIT / 403 BLOCKED_BY_PEER / 400 EMPTY |
| POST | `/api/dm/conversations/:id/read` | `{lastMessageId}` | 403 NOT_MEMBER |
| POST | `/api/dm/conversations/:id/block` | `{blocked:true/false}` | 400 SELF |
| POST | `/api/dm/messages/:id/report` | `{reason}`，落 audit + 消息快照 | 404 |

限流：30 条/分钟/会话、100 条/小时/用户；文本转义，禁止 HTML；长度 2000；禁止空/全空白。

### 19.6 分期与验收

- 第 1 期（服务端，1.5 人日）：4 张表 + dm.js service + 路由 + 审计 + 单测（未读/权限/幂等/限流）。
- 第 2 期（客户端入口与列表，1 人日）：rail tile + 徽标 + 会话列表 + 空态 + summary 轮询；成员卡「发私聊」。
- 第 3 期（会话页，1.5 人日）：消息区、发送、已读上报、失败重试、键盘与滚动。
- 第 4 期（安全，1 人日）：屏蔽/举报/限流回显 + 管理台只读快照。
- 验收清单：
  1. 1366×768 与 1180×780 下三种徽标状态 tile 的 bbox 完全一致；
  2. 两个账号互发 20 条后重启启动器，未读数字与最后已读位置不变；
  3. 未登录看不到入口、不发请求；
  4. 被屏蔽方发送返回 403 且界面有明确提示；
  5. 举报后台能看到消息快照（不是只存 id）；
  6. 频道未读改造后，清缓存/换设备数字不跳变。

### 19.7 与频道三栏的关系

频道三栏（`ChatPanel.jsx:1-100` 仍是单频道 + 6s 轮询）与私聊共用「会话列表 + 消息区 + 服务端 read 状态」，因此**先做频道三栏的服务端未读，再做私聊**，可以少写一遍列表与 read 逻辑；两边不要并行开工，否则 CSS 与状态管理会打架。