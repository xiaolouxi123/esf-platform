/**
 * ESF 平台身份校验插件（AMXX 1.10）
 *
 * 流程：
 *   1. 启动器拿到后端签发的一次性 token，写进 launcher.cfg 的
 *      setinfo "_platform_token" / "_platform_user"，然后拉起 hl.exe
 *   2. 玩家连入 → 本插件读取 userinfo 里的 token
 *   3. 先做格式白名单（32 位 hex），再异步查库：
 *        launch_tokens.token = ? AND server_key = ? AND used_at IS NULL
 *        AND expires_at > NOW() AND 账号 status='active'
 *   4. 查到 → 消费 token（used_at）、记在线时长、显示欢迎
 *      查不到 → 提示原因并踢人
 *
 * 安全要点：
 *   - token 来自客户端 userinfo，是攻击者完全可控的字符串。
 *     这里必须先用 isValidToken() 卡成 [0-9a-f]{32} 才能拼进 SQL，
 *     否则就是标准的 SQL 注入入口。
 *   - 插件只拿到 v_platform_users 视图（没有 password_hash）。
 */

#include <amxmodx>
#include <sqlx>

#define PLUGIN  "ESF Platform Auth"
#define VERSION "1.2.0"
#define BUILD "0.71"
#define AUTHOR  "ESF Platform"

#define TASK_VERIFY 1000
#define TASK_KICK   2000
#define MAX_PLAYERS_ARRAY 33

// HL/AMXX 的 userinfo name 字段上限 31 字节（不含结尾 NUL）。
#define NAME_MAX_BYTES   31
// token 是凭证，日志里最多出现前 6 个字符。
#define TOKEN_LOG_PREFIX 6

// AMXX sqlx 的 SQL_ThreadQuery(tuple, ...) 每次查询都会新建并关闭一条连接
// （见 sqlx.inc：a new connection/disconnection is made for each query）。
// 改为 SQL_Connect 建立一条持久连接，所有查询同步复用它；
// g_dbTuple 只缓存连接参数，g_db 是真正的持久连接句柄。
new Handle:g_dbTuple = Empty_Handle;
new Handle:g_db = Empty_Handle;
new bool:g_dbReady = false;
new bool:g_inEnsure = false;
new bool:g_warnedNoConfig = false;

// 数据库状态：区分"没配置"和"连不上"，前者绝不能容灾放行
enum DbStatus {
    DbReady,
    DbNotConfigured,
    DbUnavailable
}

new g_pcHost, g_pcUser, g_pcPass, g_pcDb;
new g_pcServerKey, g_pcEnforce, g_pcFailOpen, g_pcDebug, g_pcRequireName, g_pcAllowGuest, g_pcSyncName;
new g_pcHeartbeatSec;

new bool:g_authed[MAX_PLAYERS_ARRAY];
new g_userId[MAX_PLAYERS_ARRAY];
new g_tokenId[MAX_PLAYERS_ARRAY];
new g_startedAt[MAX_PLAYERS_ARRAY];
new g_verifyAttempts[MAX_PLAYERS_ARRAY];
new g_rejectReason[MAX_PLAYERS_ARRAY][64];
new g_kickReason[MAX_PLAYERS_ARRAY][128];
new bool:g_localGuestNoticed[MAX_PLAYERS_ARRAY];

public plugin_init() {
    register_plugin(PLUGIN, VERSION, AUTHOR);

    g_pcHost      = register_cvar("platform_sql_host", "");           // 例 127.0.0.1:3307
    g_pcUser      = register_cvar("platform_sql_user", "esf_amxx");
    g_pcPass      = register_cvar("platform_sql_pass", "");
    g_pcDb        = register_cvar("platform_sql_db", "esf_platform");
    g_pcServerKey = register_cvar("platform_server_key", "");         // 必须和数据库 servers.server_key 一致
    g_pcEnforce   = register_cvar("platform_enforce", "1");           // 1=不通过就踢
    g_pcAllowGuest = register_cvar("platform_allow_guest", "0");       // 1=测试期放行非平台玩家（不进平台会话/统计）
    g_pcSyncName  = register_cvar("platform_sync_name", "1");         // 1=进服自动把游戏名改成平台 game_name
    g_pcFailOpen  = register_cvar("platform_fail_open", "1");         // 1=数据库挂了放行，避免锁死服务器
    g_pcDebug     = register_cvar("platform_debug", "0");
    g_pcRequireName = register_cvar("platform_require_name", "0");
    g_pcHeartbeatSec = register_cvar("platform_heartbeat_sec", "60");   // 心跳周期（秒）：插件定时刷新 amxx_builds
}

public plugin_cfg() {
    // amxx.cfg 可能在本回调之后才执行完，直接连库会误报“未配置”。
    // 延迟 5 秒再预热，此时 cvars 一定已经加载。
    set_task(5.0, "taskWarmDatabase");
}

public taskWarmDatabase() {
    ensureDatabase();
    // 心跳改成周期任务：以前只在插件初始化时写一次 amxx_builds，
    // 平台侧把 updated_at 当存活信号，超过阈值（默认 15 分钟）就报 stale，
    // 于是每次重启之后必然误报「心跳停摆」。现在由这里定时刷新。
    scheduleHeartbeat();
}

/**
 * 心跳调度：AMXX 的循环任务靠函数内部重新 set_task 实现。
 * 间隔取 platform_heartbeat_sec，下限 10 秒，避免配置写错时把库打爆。
 */
stock scheduleHeartbeat() {
    new interval = get_pcvar_num(g_pcHeartbeatSec);
    if (interval < 10) interval = 60;
    // set_task 的时间参数是 Float:，直接传 int 不会做数值转换（编译器只报
    // warning 213 tag mismatch），60 的整数位模式会被当成 ~8e-44 秒，
    // 心跳退化成按服务器帧频触发——0.71 线上每秒 40 次重连+REPLACE 就来自这里。
    set_task(float(interval), "taskHeartbeat");
}

public taskHeartbeat() {
    scheduleHeartbeat();
    if (ensureDatabase() == DbReady) {
        recordBuildHeartbeat();
    }
}

/**
 * 懒连接 + 状态区分。
 *
 * 为什么要懒连接：AMXX 的 plugin_cfg 可能在 amxx.cfg 之前被调用，
 * 那时 cvar 还是空的。如果把"尚未配置"当成"数据库故障"并 fail_open，
 * 抢先连入的玩家就能绕过校验 —— 这是一个真实存在的绕过口子。
 */
DbStatus:ensureDatabase() {
    if (g_dbReady && g_db != Empty_Handle) return DbReady;
    if (g_inEnsure) return DbUnavailable;

    new host[64], user[32], pass[64], db[32];
    get_pcvar_string(g_pcHost, host, charsmax(host));
    get_pcvar_string(g_pcUser, user, charsmax(user));
    get_pcvar_string(g_pcPass, pass, charsmax(pass));
    get_pcvar_string(g_pcDb, db, charsmax(db));

    if (host[0] == 0) {
        if (!g_warnedNoConfig) {
            log_amx("[Platform] platform_sql_host not configured; identity check disabled (set it in amxx.cfg)");
            g_warnedNoConfig = true;
        }
        return DbNotConfigured;
    }

    if (g_dbTuple == Empty_Handle) {
        g_dbTuple = SQL_MakeDbTuple(host, user, pass, db, 5);
        if (g_dbTuple == Empty_Handle) {
            log_amx("[Platform] SQL_MakeDbTuple failed (invalid params)");
            return DbUnavailable;
        }
    }

    g_inEnsure = true;

    // 中文昵称必须 utf8mb4，否则读出来是乱码。
    // 文档要求：对 tuple 设置字符集要放在 SQL_Connect 之前，连接会沿用该设置。
    SQL_SetCharset(g_dbTuple, "utf8mb4");

    new errcode = 0, error[128];
    g_db = SQL_Connect(g_dbTuple, errcode, error, charsmax(error));
    if (g_db == Empty_Handle) {
        log_amx("[Platform] database connection failed code=%d msg=%s", errcode, error);
        g_inEnsure = false;
        return DbUnavailable;
    }

    SQL_SetCharset(g_db, "utf8mb4");
    g_dbReady = true;
    log_amx("[Platform] database connected (%s) build %s", host, BUILD);
    recordBuildHeartbeat();
    g_inEnsure = false;

    if (!g_dbReady || g_db == Empty_Handle) return DbUnavailable;
    return DbReady;
}

/**
 * 丢弃当前持久连接；下次查询会经 ensureDatabase() 重新 SQL_Connect。
 * 用于 MySQL 空闲断线或连接失效后的自动重连。
 */
stock dropDatabaseConnection() {
    if (g_db != Empty_Handle) {
        SQL_FreeHandle(g_db);
        g_db = Empty_Handle;
    }
    g_dbReady = false;
}

/**
 * 在持久连接上同步执行一条查询；成功返回已执行完的 query handle（调用方负责
 * SQL_FreeHandle），失败返回 Empty_Handle 并把错误写进 error。
 *
 * 连接失效（MySQL wait_timeout / 网络闪断）时丢弃旧连接并重连重试一次。
 * 注意：这是阻塞调用，只在主线程执行；单条索引查询的往返延迟通常在几十毫秒内。
 */
stock Handle:dbQuery(const sql[], error[], errLen) {
    for (new attempt = 0; attempt < 2; attempt++) {
        if (ensureDatabase() != DbReady) {
            if (error[0] == 0) copy(error, errLen, "database unavailable");
            return Empty_Handle;
        }

        new Handle:q = SQL_PrepareQuery(g_db, "%s", sql);
        if (q == Empty_Handle) {
            copy(error, errLen, "SQL_PrepareQuery failed");
            dropDatabaseConnection();
            continue;
        }

        if (!SQL_Execute(q)) {
            SQL_QueryError(q, error, errLen);
            SQL_FreeHandle(q);
            dropDatabaseConnection();
            continue;
        }
        return q;
    }
    return Empty_Handle;
}

stock bool:dbExecute(const sql[], error[], errLen) {
    new Handle:q = dbQuery(sql, error, errLen);
    if (q == Empty_Handle) return false;
    SQL_FreeHandle(q);
    return true;
}

/**
 * 把当前插件构建写进 amxx_builds 表，便于平台侧确认线上到底跑的是哪一版
 * （尤其 RDP 不通时，数据库就是唯一可信的观测通道）。
 */
recordBuildHeartbeat() {
    new serverKey[34], query[256], error[128];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) return;
    formatex(query, charsmax(query),
        "REPLACE INTO amxx_builds (server_key, plugin, build) VALUES ('%s', 'platform_auth', '%s')",
        serverKey, BUILD);
    if (!dbExecute(query, error, charsmax(error))) {
        log_amx("[Platform] build heartbeat failed err=%s", error);
    }
}

// ---------------------------------------------------------------------
// 玩家连入
// ---------------------------------------------------------------------
public client_putinserver(id) {
    g_authed[id] = false;
    g_userId[id] = 0;
    g_tokenId[id] = 0;
    g_startedAt[id] = 0;
    g_verifyAttempts[id] = 0;
    g_localGuestNoticed[id] = false;

    if (is_user_bot(id)) return;

    // 等 userinfo 稳定（连服瞬间可能还没同步完）
    set_task(1.0, "taskVerify", TASK_VERIFY + id);
}

/**
 * 测试期放行非平台玩家。
 *
 * 只做进服放行，不伪造平台身份：
 *   - 不写 g_userId/g_tokenId，不插入 play_sessions；
 *   - 不参与排位/约战识别和战绩回写；
 *   - 默认关闭，必须显式在 amxx.cfg 里设 platform_allow_guest 1。
 */
stock allowGuestEntry(id, const reason[]) {
    new name[32];
    get_user_name(id, name, charsmax(name));
    log_amx("[Platform] guest allowed id=%d user=%s reason=%s", id, name, reason);

    set_hudmessage(255, 210, 80, -1.0, 0.35, 0, 0.0, 5.0, 0.1, 0.2, -1);
    show_hudmessage(id, "测试模式：非平台玩家已放行");
    client_print(id, print_chat, "[平台] 测试模式：%s，本次允许进入（不计平台战绩）", reason);
}

/**
 * 本地 listen server 判定（esf_ranked_lock.sma 有一份同样的实现，改动需同步）。
 *
 * 只在「非 dedicated server」+ loopback 连接上为真：
 *   - 生产两台 HLDS 都是 dedicated，因此这段逻辑在线上永远不会触发，
 *     platform_enforce / 锁服校验的强度不变；
 *   - 从公网连入 listen server 的玩家 IP 不是 loopback，仍走完整校验。
 * 带有效平台 token 的本地客户端不受影响：正常走完校验，
 * local-verify.cjs 与双开验收的 token 消费链路保持可验证。
 */
stock bool:isLocalListenGuest(id) {
    if (is_dedicated_server()) return false;
    new ip[16];
    get_user_ip(id, ip, charsmax(ip), 1);
    if (equal(ip, "127.0.0.1") || equal(ip, "::1")) return true;
    return false;
}

/**
 * 本地开房按 guest 放行：不踢、不写平台会话/战绩、只提示一次。
 * 根因：listen server 房主无法被引擎 kick，硬踢只会反复刷拒绝日志并弹提示。
 */
stock allowLocalListenGuest(id, const code[]) {
    new name[32];
    get_user_name(id, name, charsmax(name));
    log_amx("[Platform] local_listen_guest=1 id=%d user=%s code=%s (guest: no session, no stats)",
        id, name, code);
    if (g_localGuestNoticed[id]) return;
    g_localGuestNoticed[id] = true;
    set_hudmessage(255, 210, 80, -1.0, 0.35, 0, 0.0, 4.0, 0.1, 0.2, -1);
    show_hudmessage(id, "本地开房：已按测试模式放行");
    client_print(id, print_chat, "[平台] 本地开房已放行（不计平台战绩）");
}

public taskVerify(taskid) {
    new id = taskid - TASK_VERIFY;
    if (!is_user_connected(id)) return;

    new token[40], name[32];
    get_user_info(id, "_platform_token", token, charsmax(token));
    get_user_info(id, "_platform_user", name, charsmax(name));

    if (token[0] == 0) {
        if (get_pcvar_num(g_pcAllowGuest)) {
            allowGuestEntry(id, "未使用平台启动");
            return;
        }
        rejectPlayer(id, "未检测到平台凭证，请从 ESF 平台启动游戏", "PLATFORM_TOKEN_MISSING");
        return;
    }

    // 关键：先卡格式，再拼 SQL
    if (!isValidToken(token)) {
        if (get_pcvar_num(g_pcAllowGuest)) {
            allowGuestEntry(id, "平台凭证无效");
            return;
        }
        rejectPlayer(id, "平台凭证格式不正确", "PLATFORM_TOKEN_INVALID");
        return;
    }

    // 区分「没配置」和「连不上」：
    //   - 没配置 → 拒绝（否则早进服的人就能绕过校验）
    //   - 连不上 → 按 platform_fail_open 决定是否容灾放行
    new DbStatus:dbStatus = ensureDatabase();
    if (dbStatus == DbNotConfigured) {
        // amxx.cfg 有可能比首个玩家更晚执行（尤其 listen server 房主秒进），
        // 给 5 秒重试窗口，之后仍然没配置才判定为配置错误并拒绝。
        g_verifyAttempts[id]++;
        if (g_verifyAttempts[id] <= 5) {
            set_task(1.0, "taskVerify", TASK_VERIFY + id);
            return;
        }
        log_amx("[Platform] rejected id=%d: platform not configured, cannot authorize", id);
        rejectPlayer(id, "平台身份校验未配置，请联系管理员", "PLATFORM_DB_UNAVAILABLE");
        return;
    }
    if (dbStatus == DbUnavailable) {
        handlePlatformDown(id, "数据库连接失败", "PLATFORM_DB_UNAVAILABLE");
        return;
    }

    new serverKey[34];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) {
        // 配了数据库却没配服务器标识，同样属于配置错误，不能放行
        log_amx("[Platform] rejected id=%d: platform_server_key not configured", id);
        rejectPlayer(id, "平台配置不完整，请联系管理员", "PLATFORM_DB_UNAVAILABLE");
        return;
    }

    // 账号状态放到应用层判定：SQL 仍然只认 active，但把「账号被停用」
    // 和「token 过期/已用」区分成两个可对账的错误码。
    new sql[704];
    formatex(sql, charsmax(sql),
        "SELECT t.id, u.id, u.game_name, u.role, t.purpose, u.status, u.username \
           FROM launch_tokens t \
           JOIN v_platform_users u ON u.id = t.user_id \
          WHERE t.token = '%s' AND t.server_key = '%s' \
            AND ( (t.used_at IS NULL AND t.expires_at > NOW()) \
                  OR t.authorized_until > NOW() ) \
          LIMIT 1",
        token, serverKey);

    if (get_pcvar_num(g_pcDebug)) {
        new prefix[8];
        tokenPrefix(token, prefix, charsmax(prefix));
        log_amx("[Platform] verifying id=%d user=%s token_prefix=%s...", id, name, prefix);
    }

    // 在持久连接上同步查询（不再每次 SQL_ThreadQuery 新建一条连接）。
    new error[128];
    new Handle:query = dbQuery(sql, error, charsmax(error));
    if (query == Empty_Handle) {
        log_amx("[Platform] query failed failstate=%d err=%s", TQUERY_QUERY_FAILED, error);
        handlePlatformDown(id, "平台数据库暂时不可用", "PLATFORM_DB_UNAVAILABLE");
        return;
    }

    // 阻塞查询期间玩家可能已经断开。
    if (!is_user_connected(id)) {
        SQL_FreeHandle(query);
        return;
    }

    if (SQL_NumResults(query) == 0) {
        SQL_FreeHandle(query);
        // 测试期放行：旧 token / 过期 token 不让玩家卡在门外，
        // 但同样不写平台会话或战绩。
        if (get_pcvar_num(g_pcAllowGuest)) {
            allowGuestEntry(id, "平台凭证无效或已过期");
            return;
        }
        rejectPlayer(id, "平台凭证无效、已过期或已被使用，请重新从平台启动", "PLATFORM_TOKEN_EXPIRED");
        return;
    }

    new tokenId = SQL_ReadResult(query, 0);
    new userId  = SQL_ReadResult(query, 1);
    new gameName[128], role[16], purpose[16], status[16], username[128];
    SQL_ReadResult(query, 2, gameName, charsmax(gameName));
    SQL_ReadResult(query, 3, role, charsmax(role));
    SQL_ReadResult(query, 4, purpose, charsmax(purpose));
    SQL_ReadResult(query, 5, status, charsmax(status));
    SQL_ReadResult(query, 6, username, charsmax(username));
    SQL_FreeHandle(query);

    // 账号被停用：SQL 不再用 status 过滤（否则和"token 过期"无法区分），
    // 改为这里判定。放行/拒绝结果不变，只是错误码和文案更准确。
    if (!equal(status, "active")) {
        if (get_pcvar_num(g_pcAllowGuest)) {
            allowGuestEntry(id, "平台账号状态异常");
            return;
        }
        rejectPlayer(id, "平台账号已被停用，请联系管理员", "PLATFORM_ACCOUNT_INACTIVE");
        return;
    }

    // 仅观战者写入该 userinfo；普通进服不额外占用客户端 info string，
    // 否则接近上限时会触发 "Info string length exceeded"。
    if (equal(purpose, "spectate")) {
        set_user_info(id, "_platform_spectator", "1");
        client_print(id, print_chat, "[平台] 观战中：输入 /next 可提前回大厅准备下一场。");
    }

    // 进服自动使用平台游戏昵称；平台已限制同名，避免游戏内出现重名玩家。
    // 空 game_name 回退 username；HL 的 name 字段上限 31 字节，
    // 截断必须落在 UTF-8 字符边界上，否则客户端会显示半个汉字。
    new displayName[128], safeName[32];
    if (gameName[0] == 0) {
        copy(displayName, charsmax(displayName), username);
    } else {
        copy(displayName, charsmax(displayName), gameName);
    }
    utf8SafeCopy(safeName, charsmax(safeName), displayName, NAME_MAX_BYTES);

    if (get_pcvar_num(g_pcSyncName) && safeName[0] != 0) {
        set_user_info(id, "name", safeName);
        log_amx("[Platform] synced game nickname id=%d name=%s", id, safeName);
    }

    // 可选：强制游戏昵称与平台 game_name 一致（默认关闭，避免彩色名字/改名误伤）
    if (!get_pcvar_num(g_pcSyncName) && get_pcvar_num(g_pcRequireName)) {
        new clientName[32];
        get_user_name(id, clientName, charsmax(clientName));
        if (!equal(clientName, safeName)) {
            rejectPlayer(id, "游戏昵称必须与平台昵称一致，请改名后重新进入", "PLATFORM_NAME_MISMATCH");
            return;
        }
    }

    g_authed[id]    = true;
    g_userId[id]    = userId;
    g_tokenId[id]   = tokenId;
    g_startedAt[id] = get_systime();

    // 消费 token 并开启复用窗口：
    //   used_at        —— 首次使用时间，之后不能再当"未使用"的凭证
    //   authorized_until —— 换图/重连时客户端会重发同一份 userinfo，
    //                       在这个窗口内视为同一会话，不再重复要新 token
    new consume[256];
    formatex(consume, charsmax(consume),
        "UPDATE launch_tokens \
            SET used_at = IFNULL(used_at, NOW()), \
                authorized_until = NOW() + INTERVAL 12 HOUR \
          WHERE id = %d", tokenId);
    if (!dbExecute(consume, error, charsmax(error))) {
        log_amx("[Platform] extra write failed failstate=%d err=%s", TQUERY_QUERY_FAILED, error);
    }

    // 记一条在线时长
    new session[256];
    formatex(session, charsmax(session),
        "INSERT INTO play_sessions (user_id, server_key, token_id, started_at) \
         VALUES (%d, '%s', %d, NOW())", userId, serverKey, tokenId);
    if (!dbExecute(session, error, charsmax(error))) {
        log_amx("[Platform] extra write failed failstate=%d err=%s", TQUERY_QUERY_FAILED, error);
    }

    log_amx("[Platform] verified id=%d user=%s role=%s", id, safeName, role);

    set_hudmessage(0, 255, 128, -1.0, 0.35, 0, 0.0, 5.0, 0.1, 0.2, -1);
    show_hudmessage(id, "平台验证成功^n欢迎你，%s", safeName);
    client_print(id, print_chat, "[平台] 身份验证成功：%s", safeName);
}
/**
 * 插件卸载/换图时释放持久连接与 tuple；AMXX 也会回收，但显式释放更干净。
 */
public plugin_end() {
    dropDatabaseConnection();
    if (g_dbTuple != Empty_Handle) {
        SQL_FreeHandle(g_dbTuple);
        g_dbTuple = Empty_Handle;
    }
}

public client_disconnected(id, bool:drop) {
    if (g_userId[id] > 0 && g_dbTuple != Empty_Handle) {
        new serverKey[34];
        get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));

        new query[256], error[128];
        formatex(query, charsmax(query),
            "UPDATE play_sessions \
                SET ended_at = NOW(), \
                    duration_sec = TIMESTAMPDIFF(SECOND, started_at, NOW()) \
              WHERE user_id = %d AND server_key = '%s' AND ended_at IS NULL \
              ORDER BY id DESC LIMIT 1",
            g_userId[id], serverKey);
        if (!dbExecute(query, error, charsmax(error))) {
            log_amx("[Platform] extra write failed failstate=%d err=%s", TQUERY_QUERY_FAILED, error);
        }
    }

    g_authed[id] = false;
    g_userId[id] = 0;
    g_tokenId[id] = 0;
    g_startedAt[id] = 0;
    g_verifyAttempts[id] = 0;

    remove_task(TASK_VERIFY + id);
    remove_task(TASK_KICK + id);
}

// ---------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------
bool:isValidToken(const token[]) {
    if (strlen(token) != 32) return false;

    for (new i = 0; i < 32; i++) {
        new c = token[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

/**
 * 只取 token 的日志前缀（默认 6 字符）。
 *
 * token 是凭证，完整值绝不能进日志：一条日志就会把它泄给所有能读
 * amxx 日志的人。这里手工按字符拷贝，不依赖 format 的精度语法。
 */
stock tokenPrefix(const token[], out[], outLen) {
    new len = strlen(token);
    if (len > TOKEN_LOG_PREFIX) len = TOKEN_LOG_PREFIX;
    if (len > outLen - 1) len = outLen - 1;
    for (new i = 0; i < len; i++) out[i] = token[i];
    out[len] = 0;
}

/**
 * UTF-8 字节安全拷贝：最多复制 maxBytes 字节，且绝不切断多字节字符。
 *
 * 中文昵称在 utf8mb4 下一个汉字 3 字节，按 31 字节硬截会切出半个字符，
 * 客户端显示成乱码/问号。切点落在 10xxxxxx（续字节）上时回退到该字符
 * 的首字节，把整个字符一起丢掉。
 */
stock utf8SafeCopy(dest[], destLen, const src[], maxBytes) {
    new len = strlen(src);
    new cut = (len < maxBytes) ? len : maxBytes;
    if (cut > destLen - 1) cut = destLen - 1;
    while (cut > 0 && (src[cut] & 0xC0) == 0x80) cut--;
    for (new i = 0; i < cut; i++) dest[i] = src[i];
    dest[cut] = 0;
}

/**
 * 统一拒绝入口。
 *
 * code 是给平台/日志对账用的稳定错误码，reason 是给玩家看的中文短句；
 * 踢人原因固定为 "<CODE>: <短句>"，服务端控制台与平台侧日志才能对上。
 */
rejectPlayer(id, const reason[], const code[] = "PLATFORM_TOKEN_INVALID") {
    new name[32], serverKey[34], ip[16];
    get_user_name(id, name, charsmax(name));
    get_user_ip(id, ip, charsmax(ip), 1);
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    log_amx("[ESF-REJECT] code=%s id=%d name=%s ip=%s reason=%s server=%s",
        code, id, name, ip, reason, serverKey);

    // 本地 listen server 的 loopback 房主踢不掉，硬踢只会反复刷拒绝日志和提示。
    // 按 guest 放行：不写平台会话、不参与战绩；生产 dedicated server 不触发。
    if (isLocalListenGuest(id)) {
        allowLocalListenGuest(id, code);
        return;
    }

    copy(g_rejectReason[id], 63, reason);
    formatex(g_kickReason[id], 127, "%s: %s", code, reason);
    client_print(id, print_chat, "[平台] %s", reason);

    if (get_pcvar_num(g_pcEnforce)) {
        // 延迟一点踢，否则提示还没显示就被断开了
        set_task(1.5, "taskKick", TASK_KICK + id);
    }
}

public taskKick(taskid) {
    new id = taskid - TASK_KICK;
    if (is_user_connected(id)) {
        log_amx("[ESF-REJECT] kick id=%d reason=%s", id, g_kickReason[id]);
        server_cmd("kick #%d ^"%s^"", get_user_userid(id), g_kickReason[id]);
    }
}

handlePlatformDown(id, const reason[], const code[] = "PLATFORM_DB_UNAVAILABLE") {
    if (get_pcvar_num(g_pcFailOpen)) {
        g_authed[id] = true;
        log_amx("[Platform] verify_timeout=1 id=%d code=%s reason=%s", id, code, reason);
        client_print(id, print_chat, "[平台] 验证服务暂时不可用，本次已按容灾策略放行");
    } else {
        rejectPlayer(id, "平台验证服务不可用，请稍后再试", code);
    }
}
