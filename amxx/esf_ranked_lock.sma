/**
 * ESF Ranked Lock（AMXX 1.10）
 *
 * 作用：
 *   比赛服务器上，如果数据库里存在 waiting/live 的排位赛或 live 约战，
 *   只允许本场参赛玩家进入，其他玩家延迟 1 秒后踢出。
 *
 * 依赖：
 *   - 平台身份插件已把 _platform_token 写进 userinfo
 *   - launch_tokens / ranked_matches / ranked_match_players 表
 *
 * 配置（amxx.cfg）：
 *   ranked_lock "1"
 *   ranked_sql_host "127.0.0.1:3306"
 *   ranked_sql_user "esf_amxx"
 *   ranked_sql_pass "***"
 *   ranked_sql_db "esf_platform"
 *   ranked_server_key "fcx-1v1-1"
 *   ranked_fail_open "1"
 */

#include <amxmodx>
#include <sqlx>

#define PLUGIN  "ESF Ranked Lock"
#define VERSION "1.4.0"
#define BUILD "0.72"
#define AUTHOR  "ESF Platform"

#define TASK_CHECK 3100
#define TASK_KICK  3200
#define MAX_PLAYERS_ARRAY 33

// AMXX sqlx 的 SQL_ThreadQuery(tuple, ...) 每次查询都会新建并关闭连接；
// 这里用 SQL_Connect 建立一条持久连接，查询同步复用它。
// g_dbTuple 只缓存连接参数，g_db 是真正的持久连接句柄。
new Handle:g_dbTuple = Empty_Handle;
new Handle:g_db = Empty_Handle;
new bool:g_dbReady = false;
new bool:g_inEnsure = false;
new bool:g_checked[MAX_PLAYERS_ARRAY];
new g_rejectReason[MAX_PLAYERS_ARRAY][64];
new g_kickReason[MAX_PLAYERS_ARRAY][128];

new g_pcHost, g_pcUser, g_pcPass, g_pcDb;
new g_pcServerKey, g_pcLock, g_pcFailOpen;
new g_pcHeartbeatSec;

/**
 * 本地 listen server 判定（esf_platform_auth.sma 有一份同样的实现，改动需同步）。
 *
 * 只在「非 dedicated server」+ loopback 连接上为真：生产两台 HLDS 都是 dedicated，
 * 因此这段逻辑在线上永远不触发，锁服强度不变；从公网连入 listen server 的玩家
 * IP 不是 loopback，仍走完整校验。带有效 token 的本地客户端也走完整校验。
 */
stock bool:isLocalListenGuest(id) {
    if (is_dedicated_server()) return false;
    new ip[16];
    get_user_ip(id, ip, charsmax(ip), 1);
    if (equal(ip, "127.0.0.1") || equal(ip, "::1")) return true;
    return false;
}

public plugin_init() {
    register_plugin(PLUGIN, VERSION, AUTHOR);

    g_pcHost      = register_cvar("ranked_sql_host", "");
    g_pcUser      = register_cvar("ranked_sql_user", "esf_amxx");
    g_pcPass      = register_cvar("ranked_sql_pass", "");
    g_pcDb        = register_cvar("ranked_sql_db", "esf_platform");
    g_pcServerKey = register_cvar("ranked_server_key", "");
    g_pcLock      = register_cvar("ranked_lock", "1");
    g_pcFailOpen  = register_cvar("ranked_fail_open", "1");
    g_pcHeartbeatSec = register_cvar("ranked_heartbeat_sec", "60");   // 心跳周期（秒）：插件定时刷新 amxx_builds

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
 * 间隔取 ranked_heartbeat_sec，下限 10 秒，避免配置写错时把库打爆。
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
    if (ensureDatabase()) {
        recordBuildHeartbeat();
    }
}

bool:ensureDatabase() {
    if (g_dbReady && g_db != Empty_Handle) return true;
    if (g_inEnsure) return false;

    new host[64], user[32], pass[64], db[32];
    get_pcvar_string(g_pcHost, host, charsmax(host));
    get_pcvar_string(g_pcUser, user, charsmax(user));
    get_pcvar_string(g_pcPass, pass, charsmax(pass));
    get_pcvar_string(g_pcDb, db, charsmax(db));

    if (host[0] == 0) {
        log_amx("[ranked] ranked_sql_host not configured");
        return false;
    }

    if (g_dbTuple == Empty_Handle) {
        g_dbTuple = SQL_MakeDbTuple(host, user, pass, db, 5);
        if (g_dbTuple == Empty_Handle) {
            log_amx("[ranked] SQL_MakeDbTuple failed");
            return false;
        }
    }

    g_inEnsure = true;

    // 字符集设在 tuple 上，SQL_Connect 建立的连接会沿用。
    SQL_SetCharset(g_dbTuple, "utf8mb4");

    new errcode = 0, error[128];
    g_db = SQL_Connect(g_dbTuple, errcode, error, charsmax(error));
    if (g_db == Empty_Handle) {
        log_amx("[ranked] database connection failed code=%d msg=%s", errcode, error);
        g_inEnsure = false;
        return false;
    }

    SQL_SetCharset(g_db, "utf8mb4");
    g_dbReady = true;
    log_amx("[ranked] database connected");
    recordBuildHeartbeat();
    g_inEnsure = false;

    if (!g_dbReady || g_db == Empty_Handle) return false;
    return true;
}

/**
 * 丢弃当前持久连接；下次查询经 ensureDatabase() 重新 SQL_Connect。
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
 * 连接失效（MySQL wait_timeout / 网络闪断）时丢弃旧连接并重连重试一次。
 */
stock Handle:dbQuery(const sql[], error[], errLen) {
    for (new attempt = 0; attempt < 2; attempt++) {
        if (!ensureDatabase()) {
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
 * 把当前插件构建写进 amxx_builds 表（与 platform_auth 同一张表），
 * 用于在 RDP 不可达时从数据库确认线上插件版本。
 */
recordBuildHeartbeat() {
    new serverKey[34], query[256], error[128];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) return;
    sanitizeKey(serverKey);
    formatex(query, charsmax(query),
        "REPLACE INTO amxx_builds (server_key, plugin, build) VALUES ('%s', 'ranked_lock', '%s')",
        serverKey, BUILD);
    if (!dbExecute(query, error, charsmax(error))) {
        log_amx("[ranked] build heartbeat failed err=%s", error);
    }
}

public client_putinserver(id) {
    g_checked[id] = false;
    if (is_user_bot(id)) return;
    if (!get_pcvar_num(g_pcLock)) return;

    set_task(1.5, "taskCheckPlayer", TASK_CHECK + id);
}

public taskCheckPlayer(taskid) {
    new id = taskid - TASK_CHECK;
    if (!is_user_connected(id) || g_checked[id]) return;
    g_checked[id] = true;

    if (get_pcvar_num(g_pcLock) == 0) return;

    new token[40];
    get_user_info(id, "_platform_token", token, charsmax(token));
    if (!isValidToken(token)) {
        // 本地 listen server 不是平台注册服：无凭证的 loopback 连接直接跳过锁服校验。
        // 否则本地开房会拿生产库里的 live 比赛把自己判成 RANKED_LOCKED / CHALLENGE_LOCKED，
        // 而房主又踢不掉，只会反复弹提示、刷日志。带 token 的本地验收链路不受影响。
        if (isLocalListenGuest(id)) {
            log_amx("[ESF-LOCK] local_listen_guest=1 id=%d skip lock check", id);
            return;
        }
        // 无平台 token 的 guest 在排位赛期间也必须拒绝，否则排位永远无法结算。
        checkGuestLock(id);
        return;
    }

    new serverKey[34];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) {
        log_amx("[ranked] ranked_server_key not configured, skip");
        return;
    }
    sanitizeKey(serverKey);

    if (!ensureDatabase()) {
        if (get_pcvar_num(g_pcFailOpen)) {
            log_amx("[ESF-LOCK] verify_timeout=1 id=%d code=LOCK_DB_UNAVAILABLE reason=db_unavailable", id);
        } else {
            rejectPlayer(id, "排位赛校验服务不可用，请稍后再试", "LOCK_DB_UNAVAILABLE");
        }
        return;
    }

    // 完整 SQL 约 1067 字节；缓冲区过小会截断 FROM launch_tokens t，
    // 导致子查询报 Unknown column 't.user_id'
    new query[1536];
    formatex(query, charsmax(query),
        "SELECT \
           (SELECT COUNT(*) FROM ranked_matches m \
             WHERE m.server_key = '%s' AND m.status IN ('waiting','live')) AS has_match, \
           (SELECT COUNT(*) FROM ranked_matches m \
             JOIN ranked_match_players p ON p.match_id = m.id \
             WHERE m.server_key = '%s' AND m.status IN ('waiting','live') \
               AND p.user_id = t.user_id) AS is_player, \
           (SELECT COUNT(*) FROM challenge_rooms r \
             WHERE r.server_key = '%s' AND r.status = 'live') AS has_challenge, \
           (SELECT COUNT(*) FROM challenge_rooms r \
             JOIN challenge_room_players p ON p.room_id = r.id \
             WHERE r.server_key = '%s' AND r.status = 'live' \
               AND p.user_id = t.user_id) AS is_challenge_player, \
           t.purpose \
         FROM launch_tokens t \
         WHERE t.token = '%s' AND t.server_key = '%s' \
         LIMIT 1",
        serverKey, serverKey, serverKey, serverKey, token, serverKey);

    // 在持久连接上同步查询（不再每次 SQL_ThreadQuery 新建连接）。
    new error[128];
    new Handle:hQuery = dbQuery(query, error, charsmax(error));
    if (hQuery == Empty_Handle) {
        log_amx("[ranked] query failed id=%d err=%s", id, error);
        if (get_pcvar_num(g_pcFailOpen)) {
            log_amx("[ESF-LOCK] verify_timeout=1 id=%d code=LOCK_DB_UNAVAILABLE", id);
        } else {
            rejectPlayer(id, "排位赛校验服务异常，请稍后再试", "LOCK_DB_UNAVAILABLE");
        }
        return;
    }

    if (!is_user_connected(id)) {
        SQL_FreeHandle(hQuery);
        return;
    }
    if (SQL_NumResults(hQuery) == 0) {
        SQL_FreeHandle(hQuery);
        return; // token 无效由身份插件处理
    }

    new hasMatch = SQL_ReadResult(hQuery, 0);
    new isPlayer = SQL_ReadResult(hQuery, 1);
    new hasChallenge = SQL_ReadResult(hQuery, 2);
    new isChallengePlayer = SQL_ReadResult(hQuery, 3);
    new purpose[16];
    SQL_ReadResult(hQuery, 4, purpose, charsmax(purpose));
    SQL_FreeHandle(hQuery);

    if (hasChallenge > 0 && isChallengePlayer == 0) {
        if (equal(purpose, "spectate")) {
            set_user_info(id, "_platform_spectator", "1");
            client_cmd(id, "spectate");
            client_print(id, print_chat, "[约战] 你正在观战本场约战");
            return;
        }
        rejectPlayer(id, "本服务器正在进行约战，只有参赛玩家和观战者可以进入", "CHALLENGE_LOCKED");
        return;
    }

    if (hasMatch > 0 && isPlayer == 0) {
        // 与约战分支对称：持 spectate 令牌的人放行并切到观战。
        // 过去这里无条件踢人，而上面的 has_match 子查询又不区分 match_type
        // （擂台局同样写在 ranked_matches 里），于是擂台与排位的观战者
        // 进服约 1.5 秒后必然被 RANKED_LOCKED 踢掉。
        if (equal(purpose, "spectate")) {
            set_user_info(id, "_platform_spectator", "1");
            client_cmd(id, "spectate");
            client_print(id, print_chat, "[排位] 你正在观战本场排位赛");
            return;
        }
        rejectPlayer(id, "本服务器正在进行排位赛，只有本场参赛玩家可以进入", "RANKED_LOCKED");
    }
}

/**
 * 无平台 token 的 guest：排位赛或约战期间都不允许进入。
 *
 * 约战必须先判：live 约战期间观众也得有平台 token 才能按 spectate 放行，
 * 无 token 的 guest 连观战资格都没有，直接拒绝（CHALLENGE_LOCKED）。
 */
checkGuestLock(id) {
    new serverKey[34];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) return;
    sanitizeKey(serverKey);

    if (!ensureDatabase()) {
        if (!get_pcvar_num(g_pcFailOpen)) rejectPlayer(id, "排位赛校验服务不可用，请稍后再试", "LOCK_DB_UNAVAILABLE");
        else log_amx("[ESF-LOCK] verify_timeout=1 id=%d code=LOCK_DB_UNAVAILABLE", id);
        return;
    }

    new query[512];
    formatex(query, charsmax(query),
        "SELECT \
           (SELECT COUNT(*) FROM ranked_matches \
             WHERE server_key = '%s' AND status IN ('waiting','live')) AS has_match, \
           (SELECT COUNT(*) FROM challenge_rooms \
             WHERE server_key = '%s' AND status = 'live') AS has_challenge",
        serverKey, serverKey);

    new error[128];
    new Handle:hQuery = dbQuery(query, error, charsmax(error));
    if (hQuery == Empty_Handle) {
        log_amx("[ranked] guest check failed id=%d err=%s", id, error);
        if (!get_pcvar_num(g_pcFailOpen)) rejectPlayer(id, "排位赛校验服务异常，请稍后再试", "LOCK_DB_UNAVAILABLE");
        else log_amx("[ESF-LOCK] verify_timeout=1 id=%d code=LOCK_DB_UNAVAILABLE", id);
        return;
    }
    if (!is_user_connected(id)) {
        SQL_FreeHandle(hQuery);
        return;
    }

    new hasMatch = SQL_ReadResult(hQuery, 0);
    new hasChallenge = SQL_ReadResult(hQuery, 1);
    SQL_FreeHandle(hQuery);

    if (hasChallenge > 0) {
        rejectPlayer(id, "本服务器正在进行约战，只有本场参赛平台玩家和观战者可以进入", "CHALLENGE_LOCKED");
        return;
    }
    if (hasMatch > 0) {
        // 参赛玩家可能因为旧版启动器没把 token 带进 userinfo 而变成 guest：
        // 用「玩家名 + 本服 10 分钟内的未使用 token」兜底放行，避免误踢。
        checkGuestMatchBind(id);
    }
}

/**
 * guest 兜底：数据库里存在与玩家名一致的参赛记录，且本服有 10 分钟内
 * 签发、尚未使用的 token，则视为参赛玩家放行（token 证明来自平台启动，
 * 玩家名限定到本人，避免随便拿别人的 token）。
 */
checkGuestMatchBind(id) {
    new serverKey[34], name[32], safeName[64];
    get_pcvar_string(g_pcServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) {
        rejectPlayer(id, "排位赛进行中，只有本场参赛平台玩家可以进入", "RANKED_LOCKED");
        return;
    }
    sanitizeKey(serverKey);

    get_user_name(id, name, charsmax(name));
    sqlEscape(name, safeName, charsmax(safeName));

    new query[1024];
    formatex(query, charsmax(query),
        "SELECT COUNT(*) FROM ranked_match_players p \
           JOIN users u ON u.id = p.user_id \
           JOIN ranked_matches m ON m.id = p.match_id \
           JOIN launch_tokens t ON t.user_id = p.user_id \
         WHERE m.server_key = '%s' AND m.status IN ('waiting','live') \
           AND u.username = '%s' AND t.server_key = '%s' \
           AND t.used_at IS NULL AND t.created_at > DATE_SUB(NOW(), INTERVAL 10 MINUTE)",
        serverKey, safeName, serverKey);

    new error[128];
    new Handle:hQuery = dbQuery(query, error, charsmax(error));
    if (hQuery == Empty_Handle) {
        log_amx("[ranked] guest bind query failed id=%d err=%s", id, error);
        if (!get_pcvar_num(g_pcFailOpen)) {
            rejectPlayer(id, "排位赛校验服务异常，请稍后再试", "LOCK_DB_UNAVAILABLE");
        }
        return;
    }
    if (!is_user_connected(id)) {
        SQL_FreeHandle(hQuery);
        return;
    }

    new hits = SQL_ReadResult(hQuery, 0);
    SQL_FreeHandle(hQuery);
    if (hits > 0) {
        get_user_name(id, name, charsmax(name));
        log_amx("[ESF-LOCK] guest bound by fresh token id=%d name=%s", id, name);
        client_print(id, print_chat, "[排位赛] 已按本场参赛玩家放行");
        return;
    }

    rejectPlayer(id, "排位赛进行中，只有本场参赛平台玩家可以进入", "RANKED_LOCKED");
}

/**
 * 插件卸载/换图时释放持久连接与 tuple。
 */
public plugin_end() {
    dropDatabaseConnection();
    if (g_dbTuple != Empty_Handle) {
        SQL_FreeHandle(g_dbTuple);
        g_dbTuple = Empty_Handle;
    }
}

/**
 * 统一拒绝入口。
 *
 * code 是稳定错误码，reason 是玩家可见中文短句；踢人原因固定为
 * "<CODE>: <短句>"，并统一打 [ESF-REJECT] 日志便于平台侧对账。
 */
rejectPlayer(id, const reason[], const code[] = "RANKED_LOCKED") {
    new name[32], ip[16];
    get_user_name(id, name, charsmax(name));
    get_user_ip(id, ip, charsmax(ip), 1);
    log_amx("[ESF-LOCK] code=%s id=%d name=%s ip=%s reason=%s", code, id, name, ip, reason);

    // 兜底：异步回调（DB 异常等）也可能走到这里。本地 listen server 的房主踢不掉，
    // 直接按 guest 放行，不再提示"请从平台进入比赛"，也不写拒绝状态。
    // 生产 dedicated server 不触发这段逻辑。
    if (isLocalListenGuest(id)) {
        log_amx("[ESF-LOCK] local_listen_guest=1 id=%d code=%s skip kick", id, code);
        return;
    }

    copy(g_rejectReason[id], 63, reason);
    formatex(g_kickReason[id], 127, "%s: %s", code, reason);
    client_print(id, print_chat, "[排位赛] %s", reason);

    set_task(1.0, "taskKick", TASK_KICK + id);
}

public taskKick(taskid) {
    new id = taskid - TASK_KICK;
    if (is_user_connected(id)) {
        log_amx("[ESF-LOCK] kick id=%d reason=%s", id, g_kickReason[id]);
        server_cmd("kick #%d ^"%s^"", get_user_userid(id), g_kickReason[id]);
    }
}

bool:isValidToken(const token[]) {
    if (strlen(token) != 32) return false;
    for (new i = 0; i < 32; i++) {
        new c = token[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

sanitizeKey(key[]) {
    for (new i = 0; key[i] != 0; i++) {
        new c = key[i];
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              (c >= '0' && c <= '9') || c == '-' || c == '_')) {
            key[i] = '_';
        }
    }
}

/**
 * SQL 单引号/反斜杠转义（玩家名可能含引号）。
 */
sqlEscape(const input[], output[], len) {
    new j = 0;
    for (new i = 0; input[i] != EOS && j < len - 2; i++) {
        new c = input[i];
        // 39 = '  34 = "  92 = backslash
        if (c == 39 || c == 34 || c == 92) {
            output[j++] = 92;
        }
        output[j++] = c;
    }
    output[j] = EOS;
}
