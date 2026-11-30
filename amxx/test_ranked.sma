#include <amxmodx>
#include <amxmisc>
#include <fun>
#include <hlsdk_const>
#include <fakemeta>
#include <engine>
#include <esf>
#include <sqlx>
#include <cromchat>
#include <regex>

/**
 * FCX Battle / ESF Ranked
 * ------------------------------------------------------------------
 * 基于原 test.sma（FCX_BATTLE 0.92，作者 CLOUD）复制修改。
 * 原版战斗、菜单、音乐、击杀限制逻辑保留。
 *
 * 平台增量：
 *   - 1v1 / 2v2 人数自动检测
 *   - 2v2 队伍 HUD、队伍胜负判定
 *   - 平台排位身份识别（token）
 *   - 比赛结果写入 ranked_matches / ranked_profiles
 *   - 比赛结束 5 秒后自动 quit，回到平台
 *
 * 配置：amxx/README.md
 * 原版更新记录：amxx/test_ranked-history.md
 */

#define MAXPL       5000000
#define MAXDEATH    10
#define TASK_SERVER 1032
#define TASK_RANKED 4100
#define TASK_CHALLENGE 4500
#define TASK_CHALLENGE_RETRY 4600
#define CHALLENGE_RETRY_LIMIT 30
#define TASK_CHALLENGE_END 4700
#define TASK_CHALLENGE_STATS 4750
#define TASK_CHALLENGE_PARTIAL 4760
#define TASK_CHALLENGE_TIMEOUT 4950
#define TASK_CHALLENGE_FORFEIT 4920
#define TASK_CHALLENGE_SETTLE 4900
#define TASK_CHALLENGE_QUORUM 4930
#define TASK_CHALLENGE_SPECTATE 4940
#define TASK_AFK_TICK 4960
#define TASK_MATCH_END_COUNT 4961
#define TASK_RANKED_RETRY 4962
#define TASK_CHALLENGE_ROUND 4980
// 约战「再来一局」：投票倒计时 / 关闭菜单 / 下一局 3-2-1
#define TASK_REMATCH_TICK 4970
#define TASK_REMATCH_CLOSE 4971
#define TASK_REMATCH_COUNT 4972
#define TASK_RANKED_END 4800
#define TASK_QUIT   4300
// 平台队伍自动分配：分配 / 校验 / 开赛延后（基址避开 4940+32 等已有区间）
#define TASK_TEAM_ASSIGN 5000
#define TASK_TEAM_VERIFY 5100
#define TASK_TEAM_START_DEFER 5200
#define esf_get_advancedmelee(%1) get_pdata_int(%1, 298)

forward armChallengeQuorum();

enum _:PlayerStats {
    bool:PS_IS_REGISTERED,    // 是否已注册
    bool:PS_IS_LOGGED,        // 是否已登录
    bool:PS_IS_CHANGEINFO,    // 是否能修改信息
    PS_TOTAL_KILLS,           // 总击杀
    PS_TOTAL_DEATHS,          // 总死亡
    PS_WINS,                  // 胜场
    PS_LOSES                  // 负场
}

const TASK_ID =1324;
const TASK_LoginCountDown = 64;
const TASK_TIMEREMAIN_LARGE = 34543;

new file[]="addons\amxmodx\configs\SystemInFo.ini";

//new Float:g_fNextY = 0.3;

new g_menu;
new gVoting=0,
    GoodIndex=0,
    EvilIndex=0,
    BattleFlag=0,
    g_SpawnCount=0,
    g_autoTeamSize=0;

new bool:g_iBattle,
    bool:g_BattleState,
    bool:g_iWarrior[33],
    bool:g_bAwaitingPassword[33];

new g_Votes[4],
    g_userCount[33],
    g_powerup[33],
    g_szCachedPassword[33][64], // 临时储存密码.
    g_PlayerStats[33][PlayerStats];

/**
 * 本地 listen server 判定（三个插件各有一份，改动需同步）。
 * 只在非 dedicated server + loopback 连接上为真；生产两台 HLDS 都是 dedicated，
 * 因此线上永远不会触发，不会削弱平台模式的选队/比赛规则。
 */
stock bool:isLocalListenGuest(id) {
    if (is_dedicated_server()) return false;
    new ip[16];
    get_user_ip(id, ip, charsmax(ip), 1);
    if (equal(ip, "127.0.0.1") || equal(ip, "::1")) return true;
    return false;
}

//数据库-正则表达式
new Handle:g_sqlTuple;

// 排位平台库（独立于登录库）
new Handle:g_rankedTuple = Empty_Handle;
new g_rankedMatchId = 0;
new bool:g_arenaMatch = false;
new g_rankedKnown = 0;
new g_rankedSeenA = 0;
new g_rankedSeenB = 0;
new g_rankedTeam[33];
new g_rankedUserId[33];
new bool:g_rankedSettled = false;
new g_pendingMatchId = 0;
new g_pendingWinner[2];
new bool:g_pendingArmed = false;

// 约战（challenge）平台模式：独立于排位，不写 ELO
new g_challengeRoomId = 0;
new g_challengeKnown = 0;
new g_challengeTeam[33];
new g_challengeRetry[33];
// 擂台：直接进服时第二人可能晚到，周期重试未识别的排位票据（最多约 2 分钟）
new g_rankedRetry[33];
#define RANKED_RETRY_LIMIT 40
new g_challengeUserId[33];
new g_challengeBaseKills[33];
new g_challengeBaseDeaths[33];
new g_challengeKills[33];
new g_challengeDeaths[33];
new g_challengeLimit = 10;
new g_challengeVictory[16];
new g_challengeWinner[2];
new g_challengeScoreA = 0;
new g_challengeScoreB = 0;
new g_challengeRemaining = 0;
new Float:g_lastActivity[33];
new bool:g_afkWarned[33];
new bool:g_afkMarked[33];
new bool:g_spectateForced[33];
new bool:g_challengeAfk[33];
new g_matchEndLeft = 0;
new g_challengeSettleQuery[320];
new g_challengeStatsQuery[1100];
new g_challengeSlots = 0;
new g_challengeExpected = 0;
new g_challengeStatsTries = 0;
new g_challengeSettleTries = 0;
new bool:g_challengeStartArmed = false;
new bool:g_challengeForfeitPending = false;
new g_challengeForfeitTeam = 0;
new g_challengeForfeitReason[16];
new bool:g_challengeQuorumArmed = false;
new g_challengeName[33][32];
new bool:g_challengeActive = false;
new bool:g_challengeSettled = false;

// 三局两胜：每局上报比分，先到 2 胜结算（series）
new g_challengeRoundNo = 0;
new g_challengeBestOf = 3;
new g_challengeWinsA = 0;
new g_challengeWinsB = 0;
new g_challengeTotalKills[33];
new g_challengeTotalDeaths[33];
new bool:g_challengeRoundBusy = false;
new g_challengeRoundTries = 0;
new g_challengeRoundQuery[220];
new g_challengeRoundWinner[2];
new g_challengeRoundScoreA = 0;
new g_challengeRoundScoreB = 0;

// 平台队伍自动分配（KB known-issues #8）：把 g_rankedTeam / g_challengeTeam 写回引擎队伍
new g_platformDesiredTeam[33];
new bool:g_teamAssigning[33];
new bool:g_teamAssignFailed[33];
new g_teamAssignTries[33];
new g_teamStartDeferTries = 0;

new g_pcRankedHost, g_pcRankedUser, g_pcRankedPass, g_pcRankedDb, g_pcRankedServerKey;
new g_pcQuitEnable, g_pcQuitDelay;
new g_pcPlatformLogin;

/** 平台观战者标记（由 esf_platform_auth / esf_ranked_lock 写入 userinfo） */
bool:isPlatformSpectator(id)
{
    if(!is_user_connected(id)) return false;
    new spec[2];
    get_user_info(id, "_platform_spectator", spec, charsmax(spec));
    return (spec[0] == '1');
}

// new OrpheuHook:HandleCmd_ArgsHook;

public plugin_precache()
{
   	precache_sound("battleplug/0.wav");
	precache_sound("battleplug/1.wav");
	precache_sound("battleplug/2.wav");
	precache_sound("battleplug/3.wav");
	precache_sound("battleplug/start.wav");
	precache_sound("battleplug/error.wav");
	precache_sound("battleplug/hp.wav");
}

public client_putinserver(id)
{
    g_userCount[id]=0;
    g_rankedTeam[id]=0;
    g_challengeTeam[id]=0;
    g_platformDesiredTeam[id]=0;
    g_teamAssigning[id]=false;
    g_teamAssignFailed[id]=false;
    g_teamAssignTries[id]=0;
    g_challengeRetry[id]=0;
    g_challengeUserId[id]=0;
    g_challengeKills[id]=0;
    g_challengeDeaths[id]=0;
    g_challengeTotalKills[id]=0;
    g_challengeTotalDeaths[id]=0;
    g_challengeName[id][0]=0;
    g_spectateForced[id]=false;
    g_challengeBaseKills[id]=get_user_frags(id);
    g_challengeBaseDeaths[id]=get_user_deaths(id);
    g_lastActivity[id]=halflife_time();
    g_afkWarned[id]=false;
    g_afkMarked[id]=false;

    //清空菜单
    show_menu( id, 0, "^n", 1 );

    //重置玩家数据函数
    ResetPlayerStats(id);

    //忽略机器人
    if(Is_Bot(id)) return;

    // 平台模式下身份由 esf_platform_auth 负责，跳过旧的 amx 账号库
    if(get_pcvar_num(g_pcPlatformLogin))
    {
        g_PlayerStats[id][PS_IS_REGISTERED] = true;
        g_PlayerStats[id][PS_IS_LOGGED] = true;
        remove_task(id+TASK_LoginCountDown);
    }
    else
    {
        //检查名字注册状态
        CheckPlayerRegistration(id)

        //检查并执行玩家登录函数
        set_task(1.0,"_PlayerLoginCountDown",id+TASK_LoginCountDown,_,_,"b");
    }

    // 2 秒后识别平台排位队伍
    set_task(2.0, "taskRankedIdentify", TASK_RANKED + id);
    set_task(6.0, "taskRankedIdentify", TASK_RANKED + id);
    set_task(12.0, "taskRankedIdentify", TASK_RANKED + id);
    // 擂台第二人可能在 12 秒后才进服（平台先建票、后建房），低频重试直到识别或超时。
    g_rankedRetry[id] = 0;
    set_task(20.0, "taskRankedRetry", TASK_RANKED_RETRY + id, _, _, "b");

    set_task(2.2, "taskChallengeIdentify", TASK_CHALLENGE + id);
    set_task(6.2, "taskChallengeIdentify", TASK_CHALLENGE + id);
    set_task(12.2, "taskChallengeIdentify", TASK_CHALLENGE + id);
    // 约战房间可能在进服 12 秒后才开赛；低频重试最多约 10 分钟，避免漏识别。
    set_task(20.0, "taskChallengeRetry", TASK_CHALLENGE_RETRY + id, _, _, "b");

    // 比赛中进服的平台观战者：2 秒内确认观战标记并切到观战视角。
    if(g_challengeActive && g_iBattle)
        set_task(2.0, "taskForceSpectate", TASK_CHALLENGE_SPECTATE + id);
}

public taskChallengeRetry(taskid)
{
    new id = taskid - TASK_CHALLENGE_RETRY;
    if (!is_user_connected(id)
        || g_challengeTeam[id] != 0
        || g_challengeRetry[id] >= CHALLENGE_RETRY_LIMIT)
    {
        remove_task(taskid);
        return;
    }

    g_challengeRetry[id]++;
    taskChallengeIdentify(TASK_CHALLENGE + id);
}

// 约战比赛中锁定玩家改名：立即还原为识别时保存的名字
public client_infochanged(id)
{
    if(!g_challengeActive || g_challengeSettled) return;
    if(!is_user_connected(id)) return;
    if(g_challengeName[id][0] == 0) return;

    new newName[32];
    get_user_info(id, "name", newName, charsmax(newName));
    if(newName[0] == 0 || equal(newName, g_challengeName[id])) return;

    set_user_info(id, "name", g_challengeName[id]);
    client_print(id, print_chat, "[约战] 比赛中禁止改名");
    log_amx("[ESF-CHALLENGE] code=RENAME_BLOCKED rename_blocked id=%d user=%s", id, g_challengeName[id]);
}

// 处理玩家修改名字函数
// public client_infochanged(id)
// {
//     if(is_user_connected(id) && g_PlayerStats[id][PS_IS_CHANGEINFO] ) 
//     {
//         g_PlayerStats[id][PS_IS_CHANGEINFO] = false;
//         return PLUGIN_HANDLED;
//     }

//     new name[32],oldname[32];
//     get_user_info(id,"name",name,31);
//     get_user_name(id,oldname,31);

//     if(!equal(name,oldname))
//     {
//         set_user_info(id,"name",oldname);
//         client_print(id,print_chat,"[ Error ] 服务器禁止更改名字!!!");
//         return PLUGIN_HANDLED;
//     } 

//     return PLUGIN_CONTINUE;
// }

public client_disconnected(id)
{
    g_userCount[id]=0;

    if(g_iBattle==true && g_iWarrior[id]==false )
    {
        g_SpawnCount--;
    }

    if(g_iWarrior[id]==true)
    {
        g_iWarrior[id]=false;
    }

    if(g_iBattle)
    {
        // 约战结算必须等异步结果落库；这里不能和排位共用立即 resetAll 的分支。
        new bool:challengeEnded = checkChallengeFinish();
        if(!challengeEnded && checkRankedFinish())
        {
            resetAll();
        }
    }

    // 约战早退：某队在线参赛者归零时先进入 20 秒宽限；宽限内回来并重新识别则取消。
    // 开赛前也适用（quorum 不满足时由 armChallengeQuorum 另行兜底）。
    if(g_challengeActive && !g_challengeSettled && g_challengeRoomId > 0)
    {
        new leavingTeam = g_challengeTeam[id];
        if(leavingTeam != 0)
        {
            new teamAAlive = challengeTeamCount(1, id);
            new teamBAlive = challengeTeamCount(2, id);

            if(teamAAlive == 0 && teamBAlive == 0)
                armChallengeForfeit("all_left", 0);
            else if(leavingTeam == 1 && teamAAlive == 0)
                armChallengeForfeit("team_empty", 1);
            else if(leavingTeam == 2 && teamBAlive == 0)
                armChallengeForfeit("team_empty", 2);
        }
    }

    if(Is_Bot(id)) return;

    remove_task(id+TASK_LoginCountDown);
    remove_task(id+TASK_ID);
    remove_task(TASK_CHALLENGE_RETRY + id);
    remove_task(TASK_TEAM_ASSIGN + id);
    remove_task(TASK_TEAM_VERIFY + id);
    g_challengeRetry[id] = 0;
    g_platformDesiredTeam[id] = 0;
    g_teamAssigning[id] = false;
    g_teamAssignFailed[id] = false;
}

//阻止优化系统发来的消息
public HookSayText(msgId, msgDest, msgEnt)
{
    static szMsg[192];
    get_msg_arg_string(2, szMsg, charsmax(szMsg));

    if(containi(szMsg,"change") != -1 && containi(szMsg,"name") !=  -1)
    {
        //阻止系统发来的改名消息

        for(new i = 1 ; i <= get_maxplayers(); i++)
        {
            if(!is_user_connected(i)) continue;

            if(g_PlayerStats[i][PS_IS_CHANGEINFO])
            {
                client_print(i,print_chat,"* %s 玩家 因未注册/登录被强制更改名字!!!",pev(i,pev_netname));
            }
        }

        return PLUGIN_HANDLED;
    }

    return PLUGIN_CONTINUE;
}
//更改玩家名字函数
public debug_ChangeName(id,_name[])
{
    set_user_info(id,"name",_name);
    // client_cmd(id,"name %s",_name);
}
//初始化数据库内容函数
public SQL_Init()
{
    //从配置文件中读取数据库配置
    new host[16],user[16],pass[16],db[16];

    get_cvar_string("amx_sql_host",host,charsmax(host));
    get_cvar_string("amx_sql_user",user,charsmax(user));
    get_cvar_string("amx_sql_pass",pass,charsmax(pass));
    get_cvar_string("amx_sql_db",db,charsmax(db));

    // 不打印明文密码；仅调试等级 >=2 时确认密码已读取。
    if(get_cvar_num("amx_debug") >= 2)
        server_print("host:%s,user:%s,pass=***,db:%s",host,user,db);

    g_sqlTuple = SQL_MakeDbTuple(host,user,pass,db);

    //执行一次测试查询(异步)
    SQL_ThreadQuery(g_sqlTuple,"onConnectionCheck","SELECT 1");
    
}

//_处理初始化函数
public DelayedSQLInit()
{
    // 平台登录模式下不再连接旧的 amx 账号库，避免 ODBC/root 报错
    if(get_pcvar_num(g_pcPlatformLogin))
    {
        log_amx("[Ranked] platform login mode, legacy account SQL disabled");
        return;
    }

    // 确保sql.cfg已加载
    new configsDir[64];
    get_configsdir(configsDir, charsmax(configsDir));
    
    // 执行sql配置
    server_cmd("exec %s/sql.cfg", configsDir);
    server_exec();
    
    new text[128];
    format(text,charsmax(text),"[ MySql ]exec %s/sql.cfg",configsDir);
    server_print(text);

    // 初始化数据库
    SQL_Init();
}

// ================= 排位平台库 =================
public RankedInit() {
    new host[64], user[32], pass[64], db[32];
    get_pcvar_string(g_pcRankedHost, host, charsmax(host));
    get_pcvar_string(g_pcRankedUser, user, charsmax(user));
    get_pcvar_string(g_pcRankedPass, pass, charsmax(pass));
    get_pcvar_string(g_pcRankedDb, db, charsmax(db));

    if (host[0] == 0) {
        log_amx("[Ranked] ranked_sql_host not configured; results will not be written back");
        return;
    }

    g_rankedTuple = SQL_MakeDbTuple(host, user, pass, db, 5);
    if (g_rankedTuple == Empty_Handle) {
        log_amx("[Ranked] SQL_MakeDbTuple failed");
        return;
    }

    SQL_ThreadQuery(g_rankedTuple, "OnRankedPing", "SELECT 1");
    log_amx("[Ranked] platform db initialized (%s)", host);
}

public OnRankedPing(failstate, Handle:query, error[], errnum, data[], dataSize) {
    if (failstate != TQUERY_SUCCESS) {
        log_amx("[Ranked] platform db connection failed: %s", error);
    }
    SQL_FreeHandle(query);
}

public taskRankedRetry(taskid)
{
    new id = taskid - TASK_RANKED_RETRY;
    if (!is_user_connected(id)
        || g_rankedTeam[id] != 0
        || g_rankedRetry[id] >= RANKED_RETRY_LIMIT)
    {
        remove_task(taskid);
        return;
    }

    g_rankedRetry[id]++;
    taskRankedIdentify(TASK_RANKED + id);
}

public taskRankedIdentify(taskid) {
    new id = taskid - TASK_RANKED;
    if (!is_user_connected(id) || g_rankedTuple == Empty_Handle) {
        return;
    }
    if (g_rankedTeam[id] != 0) return;

    new token[40];
    get_user_info(id, "_platform_token", token, charsmax(token));
    if (!isValidRankedToken(token)) return;

    new serverKey[34];
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) return;

    new query[640];
    formatex(query, charsmax(query),
        "SELECT m.id, p.team, t.user_id, m.match_type \
           FROM launch_tokens t \
           JOIN ranked_match_players p ON p.user_id = t.user_id \
           JOIN ranked_matches m ON m.id = p.match_id \
          WHERE t.token = '%s' AND t.server_key = '%s' \
            AND m.server_key = '%s' AND m.status IN ('waiting','live') \
          LIMIT 1",
        token, serverKey, serverKey);

    new data[1];
    data[0] = id;
    SQL_ThreadQuery(g_rankedTuple, "OnRankedIdentify", query, data, 1);
}

// ---- 平台队伍自动分配（KB known-issues #8）----
// 平台房间登记了 g_rankedTeam / g_challengeTeam，但引擎侧一直是"未选队/同队"；
// autoPlayerStart() 只统计 Get_Team()，导致队伍不等时无法正常出生。
// 这里主动下发 jointeam，校验引擎队伍，按 ESF 的 8 秒切队冷却重试；失败留日志与提示。
platformAssignTeam(id, team) {
    if (team != 1 && team != 2) return;
    if (!is_user_connected(id)) return;

    g_platformDesiredTeam[id] = team;
    g_teamAssignFailed[id] = false;
    g_teamAssignTries[id] = 0;
    remove_task(TASK_TEAM_ASSIGN + id);
    remove_task(TASK_TEAM_VERIFY + id);

    if (Get_Team(id) == team) {
        log_amx("[ESF-TEAM] already id=%d team=%d", id, team);
        return;
    }
    set_task(0.2, "taskTeamAssign", TASK_TEAM_ASSIGN + id);
}

public taskTeamAssign(taskid) {
    new id = taskid - TASK_TEAM_ASSIGN;
    if (!is_user_connected(id) || g_platformDesiredTeam[id] == 0) return;
    if (Get_Team(id) == g_platformDesiredTeam[id]) {
        g_teamAssignFailed[id] = false;
        log_amx("[ESF-TEAM] assigned id=%d team=%d tries=%d", id,
            g_platformDesiredTeam[id], g_teamAssignTries[id]);
        return;
    }

    // 内部下发期间放行 hookJoint：平台模式 PS_IS_LOGGED 为 false，
    // 否则会被自己的登录/比赛期拦截规则挡住。
    g_teamAssigning[id] = true;
    engclient_cmd(id, "jointeam", g_platformDesiredTeam[id] == 1 ? "1" : "2");
    set_task(0.8, "taskTeamVerify", TASK_TEAM_VERIFY + id);
}

public taskTeamVerify(taskid) {
    new id = taskid - TASK_TEAM_VERIFY;
    g_teamAssigning[id] = false;
    if (!is_user_connected(id) || g_platformDesiredTeam[id] == 0) return;

    if (Get_Team(id) == g_platformDesiredTeam[id]) {
        g_teamAssignFailed[id] = false;
        log_amx("[ESF-TEAM] assigned id=%d team=%d tries=%d", id,
            g_platformDesiredTeam[id], g_teamAssignTries[id]);
        return;
    }

    if (g_teamAssignTries[id] < 2) {
        g_teamAssignTries[id]++;
        log_amx("[ESF-TEAM] retry id=%d try=%d desired=%d actual=%d", id,
            g_teamAssignTries[id], g_platformDesiredTeam[id], Get_Team(id));
        // ESF 切队有 8 秒冷却，等 8.2 秒再下发
        set_task(8.2, "taskTeamAssign", TASK_TEAM_ASSIGN + id);
        return;
    }

    g_teamAssignFailed[id] = true;
    log_amx("[ESF-TEAM] TEAM_ASSIGN_FAILED id=%d desired=%d actual=%d", id,
        g_platformDesiredTeam[id], Get_Team(id));
    client_print(id, print_chat, "[平台] 队伍分配失败，请在控制台输入 jointeam %d 后重进房间",
        g_platformDesiredTeam[id]);
}

/** 是否还有已登记平台队伍、但引擎队伍尚未匹配的玩家 */
platformTeamAssignmentPending() {
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (!is_user_connected(i) || g_platformDesiredTeam[i] == 0) continue;
        if (Get_Team(i) != g_platformDesiredTeam[i]) return true;
    }
    return false;
}

public taskTeamStartDefer() {
    if (!g_challengeActive || g_challengeSettled || g_iBattle) return;
    startChallengeBattle();
}

public OnRankedIdentify(failstate, Handle:query, error[], errnum, data[], dataSize) {
    new id = data[0];
    if (failstate != TQUERY_SUCCESS) {
        log_amx("[Ranked] identity query failed id=%d err=%s", id, error);
        return;
    }
    if (SQL_NumResults(query) == 0) return;
    if (g_rankedTeam[id] != 0) return;

    new team[2];
    SQL_ReadResult(query, 1, team, 1);
    new matchType[12];
    SQL_ReadResult(query, 3, matchType, charsmax(matchType));
    g_rankedMatchId = SQL_ReadResult(query, 0);
    g_arenaMatch = equal(matchType, "arena");
    g_rankedTeam[id] = (team[0] == 'a') ? 1 : 2;
    g_rankedUserId[id] = SQL_ReadResult(query, 2);
    g_lastActivity[id] = halflife_time();
    g_afkWarned[id] = false;
    g_afkMarked[id] = false;
    platformAssignTeam(id, g_rankedTeam[id]);
    remove_task(TASK_RANKED_RETRY + id);
    g_rankedKnown++;
    if (g_rankedTeam[id] == 1) g_rankedSeenA++;
    else g_rankedSeenB++;

    client_print(id, print_chat, "[排位] 已识别为 %s 队，比赛结果将自动回写平台",
        g_rankedTeam[id] == 1 ? "A" : "B");
}

bool:isValidRankedToken(const token[]) {
    if (strlen(token) != 32) return false;
    for (new i = 0; i < 32; i++) {
        new c = token[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

// ================= 约战：平台房间、锁服与结果回写 =================
public taskChallengeIdentify(taskid) {
    new id = taskid - TASK_CHALLENGE;
    if (!is_user_connected(id) || g_rankedTuple == Empty_Handle) return;
    if (g_challengeTeam[id] != 0 && !g_challengeSettled) return;

    // 平台观战者不参与识别/quorum/统计；比赛 live 时 2 秒内切观战视角。
    if (isPlatformSpectator(id)) {
        if (g_challengeActive && g_iBattle)
            set_task(2.0, "taskForceSpectate", TASK_CHALLENGE_SPECTATE + id);
        return;
    }

    new token[40];
    get_user_info(id, "_platform_token", token, charsmax(token));
    if (!isValidRankedToken(token)) return;

    new serverKey[34];
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if (serverKey[0] == 0) return;

    new query[1024];
    formatex(query, charsmax(query),
        "SELECT r.id, p.team, COALESCE(c.victory_type, 'kills'), COALESCE(c.victory_limit, 10), t.user_id, r.time_limit_sec, TIMESTAMPDIFF(SECOND, r.started_at, NOW()), r.mode, r.round_no, r.best_of \
           FROM launch_tokens t \
           JOIN challenge_room_players p ON p.user_id = t.user_id \
           JOIN challenge_rooms r ON r.id = p.room_id \
           LEFT JOIN challenge_configs c ON c.room_id = r.id \
          WHERE t.token = '%s' AND t.server_key = '%s' \
            AND t.purpose = 'join' AND r.status = 'live' AND r.server_key = '%s' \
          LIMIT 1",
        token, serverKey, serverKey);

    new data[1];
    data[0] = id;
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeIdentify", query, data, 1);
}

public OnChallengeIdentify(failstate, Handle:query, error[], errnum, data[], dataSize) {
    new id = data[0];
    if (failstate != TQUERY_SUCCESS) {
        log_amx("[ESF-CHALLENGE] identify_failed id=%d err=%s", id, error);
        return;
    }
    if (SQL_NumResults(query) == 0 || (g_challengeTeam[id] != 0 && !g_challengeSettled)) return;

    new roomId = SQL_ReadResult(query, 0);
    if (roomId <= 0) return;

    new team[2];
    SQL_ReadResult(query, 1, team, 1);
    new type[16];
    SQL_ReadResult(query, 2, type, charsmax(type));
    new limit = SQL_ReadResult(query, 3);
    new userId = SQL_ReadResult(query, 4);
    new mode[8];
    SQL_ReadResult(query, 7, mode, charsmax(mode));
    new roundNo = SQL_ReadResult(query, 8);
    if (roundNo > 0) g_challengeRoundNo = roundNo;
    new bestOf = SQL_ReadResult(query, 9);
    if (bestOf == 1 || bestOf == 3) g_challengeBestOf = bestOf;

    if (g_challengeRoomId != roomId) {
        g_challengeRoomId = roomId;
        g_challengeKnown = 0;
        g_challengeSettled = false;
        g_challengeActive = true;
        // 换房后旧的 8 秒兜底任务不能再作用于新房间。
        g_challengeStartArmed = false;
        remove_task(TASK_CHALLENGE_PARTIAL);
        g_challengeSlots = equal(mode, "2v2") ? 2 : 1;
        g_challengeExpected = g_challengeSlots * 2;
        g_challengeWinsA = 0;
        g_challengeWinsB = 0;
        g_challengeRoundBusy = false;
        g_challengeRoundTries = 0;
        for (new i = 1; i <= get_maxplayers(); i++) {
            g_challengeTeam[i] = 0;
            g_challengeUserId[i] = 0;
            g_challengeKills[i] = 0;
            g_challengeDeaths[i] = 0;
            g_challengeTotalKills[i] = 0;
            g_challengeTotalDeaths[i] = 0;
            g_challengeName[i][0] = 0;
            g_platformDesiredTeam[i] = 0;
            g_teamAssigning[i] = false;
            g_teamAssignFailed[i] = false;
            g_teamAssignTries[i] = 0;
            remove_task(TASK_TEAM_ASSIGN + i);
            remove_task(TASK_TEAM_VERIFY + i);
        }
        g_teamStartDeferTries = 0;
        remove_task(TASK_TEAM_START_DEFER);
    } else if (g_challengeSlots <= 0) {
        g_challengeSlots = equal(mode, "2v2") ? 2 : 1;
        g_challengeExpected = g_challengeSlots * 2;
    }

    g_challengeUserId[id] = userId;
    g_lastActivity[id] = halflife_time();
    g_afkWarned[id] = false;
    g_afkMarked[id] = false;
    g_challengeTeam[id] = (team[0] == 'a') ? 1 : 2;
    platformAssignTeam(id, g_challengeTeam[id]);
    g_challengeKills[id] = 0;
    g_challengeDeaths[id] = 0;
    g_challengeBaseKills[id] = get_user_frags(id);
    g_challengeBaseDeaths[id] = get_user_deaths(id);
    g_challengeKnown++;
    copy(g_challengeVictory, charsmax(g_challengeVictory), type);
    g_challengeLimit = (limit == 3 || limit == 5 || limit == 10) ? limit : 10;
    new limitSec = SQL_ReadResult(query, 5);
    new elapsedSec = SQL_ReadResult(query, 6);
    if (limitSec <= 0) limitSec = 900;
    g_challengeRemaining = limitSec - elapsedSec;
    if (g_challengeRemaining < 0) g_challengeRemaining = 0;
    if (task_exists(TASK_CHALLENGE_TIMEOUT)) remove_task(TASK_CHALLENGE_TIMEOUT);
    set_task(10.0, "taskChallengeTimeout", TASK_CHALLENGE_TIMEOUT, _, _, "b");
    get_user_name(id, g_challengeName[id], 31);

    new teamStr[2];
    teamStr[0] = (g_challengeTeam[id] == 1) ? 'a' : 'b';
    teamStr[1] = 0;
    log_amx("[ESF-CHALLENGE] identified room=%d mode=%s slots=%d team=%s known=%d expected=%d",
        g_challengeRoomId, g_challengeSlots > 1 ? "2v2" : "1v1", g_challengeSlots, teamStr,
        g_challengeKnown, g_challengeExpected);
    challengeCancelForfeitIfBack();

    client_print(id, print_chat,
        "[约战] 已进入平台房间 #%d（%s），%s队；胜利条件：%s %d 次，结束后自动回平台",
        g_challengeRoomId, g_challengeSlots > 1 ? "2v2" : "1v1",
        g_challengeTeam[id] == 1 ? "A" : "B",
        equal(g_challengeVictory, "deaths") ? "死亡" : "击杀", g_challengeLimit);

    // 满员立即开赛；迟迟不满员则由 8 秒兜底任务按已识别人数开赛。
    if (!g_iBattle) {
        checkChallengeReadyToStart();
        if (!g_iBattle && !g_challengeStartArmed) {
            g_challengeStartArmed = true;
            set_task(8.0, "taskChallengePartialStart", TASK_CHALLENGE_PARTIAL);
        }
        // quorum 不满足也不能无限等待：20 秒弃权宽限后按当前比分结算。
        if (!g_iBattle) armChallengeQuorum();
    }
}

/** 某队已识别且在线的人数（开赛门槛与结算门槛共用） */
challengeTeamCount(team, exclude = 0) {
    new count = 0;
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (i == exclude || !is_user_connected(i) || g_challengeTeam[i] != team) continue;
        count++;
    }
    return count;
}

/** 满员开赛：1v1 需 2 人、2v2 需 4 人，且两队都有人 */
checkChallengeReadyToStart() {
    if (!g_challengeActive || g_challengeSettled || g_challengeRoomId == 0 || g_iBattle) return;
    if (g_challengeExpected <= 0 || g_challengeKnown < g_challengeExpected) return;
    if (challengeTeamCount(1) < 1 || challengeTeamCount(2) < 1) return;

    log_amx("[ESF-CHALLENGE] start_full known=%d expected=%d", g_challengeKnown, g_challengeExpected);
    startChallengeBattle();
}

startChallengeBattle() {
    if (g_iBattle) return;

    // 平台队伍尚未落到引擎侧：最多延后 5 次（约 10 秒）再开赛，避免同队出生；
    // 超时强制开赛并留日志，不能让房间永远卡住。
    if (platformTeamAssignmentPending()) {
        g_challengeStartArmed = false;
        g_challengeQuorumArmed = false;
        remove_task(TASK_CHALLENGE_PARTIAL);
        remove_task(TASK_CHALLENGE_QUORUM);
        g_teamStartDeferTries++;
        if (g_teamStartDeferTries > 5) {
            log_amx("[ESF-TEAM] TEAM_ASSIGN_FAILED start forced after %d defers", g_teamStartDeferTries);
        } else {
            log_amx("[ESF-TEAM] start deferred %d", g_teamStartDeferTries);
            if (!task_exists(TASK_TEAM_START_DEFER))
                set_task(2.0, "taskTeamStartDefer", TASK_TEAM_START_DEFER);
            return;
        }
    }

    g_challengeStartArmed = false;
    g_challengeQuorumArmed = false;
    remove_task(TASK_CHALLENGE_PARTIAL);
    remove_task(TASK_CHALLENGE_QUORUM);
    g_autoTeamSize = (g_challengeSlots > 1) ? 2 : 1;

    // 等待识别期间可能已有击杀/死亡，开赛时清零，保证计数从 0 开始。
    for (new i = 1; i <= get_maxplayers(); i++) {
        g_challengeKills[i] = 0;
        g_challengeDeaths[i] = 0;
    }

    g_iBattle = true;
    g_BattleState = true;
    InitilizeBattleStart();

    // live 前已进服的平台观战者：2 秒内切到观战视角。
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (is_user_connected(i) && g_challengeTeam[i] == 0 && isPlatformSpectator(i))
            set_task(2.0, "taskForceSpectate", TASK_CHALLENGE_SPECTATE + i);
    }
}

/** 8 秒兜底：房间迟迟不满员时，按已识别人数提前开赛 */
public taskChallengePartialStart() {
    g_challengeStartArmed = false;
    if (!g_challengeActive || g_challengeSettled || g_challengeRoomId == 0 || g_iBattle) return;

    new bool:ready = false;
    if (g_challengeSlots > 1) {
        ready = (challengeTeamCount(1) >= 1 && challengeTeamCount(2) >= 1 && g_challengeKnown >= 2);
    } else {
        ready = (g_challengeKnown >= 1);
    }

    if (!ready) {
        // 不再无限重挂 8 秒任务：交给 20 秒 quorum 弃权宽限统一处理。
        armChallengeQuorum();
        return;
    }

    log_amx("[ESF-CHALLENGE] start_partial known=%d expected=%d", g_challengeKnown, g_challengeExpected);
    startChallengeBattle();
}

/** 第 N 局结束：上报本局比分；未到 2 胜则继续下一局 */
beginChallengeRound(const winner[], scoreA, scoreB) {
    if (g_challengeSettled || g_challengeRoundBusy) return;
    if (g_rankedTuple == Empty_Handle) return;

    g_challengeRoundBusy = true;
    g_challengeRoundTries = 0;
    copy(g_challengeRoundWinner, charsmax(g_challengeRoundWinner), winner);
    g_challengeRoundScoreA = scoreA;
    g_challengeRoundScoreB = scoreB;

    formatex(g_challengeRoundQuery, charsmax(g_challengeRoundQuery),
        "CALL report_challenge_round(%d, '%s', %d, %d)",
        g_challengeRoomId, g_challengeRoundWinner, g_challengeRoundScoreA, g_challengeRoundScoreB);

    log_amx("[ESF-ROUND] report room=%d round=%d winner=%s score=%d:%d",
        g_challengeRoomId, g_challengeRoundNo, g_challengeRoundWinner,
        g_challengeRoundScoreA, g_challengeRoundScoreB);
    client_print(0, print_chat, "[约战] 第 %d 局结束，%s队 %d:%d，正在上报比分...",
        g_challengeRoundNo, g_challengeRoundWinner[0] == 'a' ? "A" : "B",
        g_challengeRoundScoreA, g_challengeRoundScoreB);

    remove_task(TASK_CHALLENGE_ROUND);
    set_task(30.0, "taskChallengeRoundWatchdog", TASK_CHALLENGE_ROUND);
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeRoundReported", g_challengeRoundQuery);
}

public taskRetryChallengeRound() {
    if (g_challengeSettled || !g_challengeRoundBusy ||
        g_challengeRoundQuery[0] == 0 || g_rankedTuple == Empty_Handle) {
        return;
    }
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeRoundReported", g_challengeRoundQuery);
}

public taskChallengeRoundWatchdog() {
    if (g_challengeSettled || !g_challengeRoundBusy) return;
    log_amx("[ESF-ROUND] room=%d code=REPORT_TIMEOUT fallback_settle", g_challengeRoomId);
    g_challengeRoundBusy = false;
    new fallback[2];
    copy(fallback, charsmax(fallback), g_challengeRoundWinner);
    beginChallengeForfeit(fallback);
}

public OnChallengeRoundReported(failstate, Handle:query, error[], errnum, data[], dataSize) {
    if (failstate != TQUERY_SUCCESS) {
        SQL_FreeHandle(query);
        if (g_challengeRoundTries < 3) {
            g_challengeRoundTries++;
            log_amx("[ESF-ROUND] room=%d attempt=%d code=ROUND_RETRY err=%s",
                g_challengeRoomId, g_challengeRoundTries, error);
            set_task(2.0, "taskRetryChallengeRound", TASK_CHALLENGE_ROUND);
            return;
        }
        log_amx("[ESF-ROUND] room=%d attempts=4 code=ROUND_FAILED err=%s fallback_settle",
            g_challengeRoomId, error);
        remove_task(TASK_CHALLENGE_ROUND);
        g_challengeRoundBusy = false;
        new fallback[2];
        copy(fallback, charsmax(fallback), g_challengeRoundWinner);
        beginChallengeForfeit(fallback);
        return;
    }

    new finished = SQL_ReadResult(query, 0);
    new roundNo = SQL_ReadResult(query, 1);
    new winsA = SQL_ReadResult(query, 2);
    new winsB = SQL_ReadResult(query, 3);
    new finalWinner[2];
    finalWinner[0] = 0;
    if (finished) SQL_ReadResult(query, 4, finalWinner, 1);
    SQL_FreeHandle(query);

    remove_task(TASK_CHALLENGE_ROUND);

    g_challengeWinsA = winsA;
    g_challengeWinsB = winsB;
    if (roundNo > 0) g_challengeRoundNo = roundNo;

    if (finished) {
        log_amx("[ESF-ROUND] series_done room=%d winner=%s wins=%d:%d",
            g_challengeRoomId, finalWinner, winsA, winsB);
        g_challengeRoundBusy = false;
        beginChallengeFinal(finalWinner, winsA, winsB);
        return;
    }

    // 继续下一局：清零本局计数，累计 K/D 保留在插件内
    for (new i = 1; i <= get_maxplayers(); i++) {
        g_challengeKills[i] = 0;
        g_challengeDeaths[i] = 0;
    }
    g_challengeRemaining = 900;
    g_challengeRoundBusy = false;
    client_print(0, print_chat,
        "[约战] 第 %d 局结束：%s队 %d:%d；大比分 A %d:%d B，进入第 %d 局（先到 %d 胜）。",
        g_challengeRoundNo, g_challengeRoundWinner[0] == 'a' ? "A" : "B",
        g_challengeRoundScoreA, g_challengeRoundScoreB, winsA, winsB, g_challengeRoundNo + 1,
        g_challengeBestOf <= 1 ? 1 : 2);
    log_amx("[ESF-ROUND] next room=%d next_round=%d wins=%d:%d",
        g_challengeRoomId, g_challengeRoundNo + 1, winsA, winsB);
}

/** 系列结束：用累计 K/D 写个人统计，再按 series 结算 */
beginChallengeFinal(const winner[], winsA, winsB) {
    if (g_challengeSettled) return;
    if (g_rankedTuple == Empty_Handle) return;

    g_challengeSettled = true;
    g_challengeRoundBusy = false;
    copy(g_challengeWinner, charsmax(g_challengeWinner), winner);
    g_challengeScoreA = winsA;
    g_challengeScoreB = winsB;
    copy(g_challengeVictory, charsmax(g_challengeVictory), "series");
    new roundTarget = (g_challengeBestOf <= 1) ? 1 : 2;
    g_challengeLimit = roundTarget;
    g_challengeStatsTries = 0;
    g_challengeSettleTries = 0;

    formatex(g_challengeSettleQuery, charsmax(g_challengeSettleQuery),
        "CALL settle_challenge_match(%d, '%s', %d, %d, 'series', %d)",
        g_challengeRoomId, g_challengeWinner, g_challengeScoreA, g_challengeScoreB, roundTarget);

    new stats[768];
    new len = 0, count = 0;
    stats[0] = 0;
    new teamChar[2];
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (g_challengeTeam[i] == 0 || g_challengeUserId[i] == 0) continue;
        new kills = g_challengeTotalKills[i];
        new deaths = g_challengeTotalDeaths[i];
        teamChar[0] = (g_challengeTeam[i] == 1) ? 'a' : 'b';
        teamChar[1] = 0;
        if (count > 0) {
            stats[len++] = ',';
            stats[len] = 0;
        }
        len += formatex(stats[len], charsmax(stats) - len, "(%d,%d,'%s',%d,%d)",
            g_challengeRoomId, g_challengeUserId[i], teamChar, kills, deaths, g_challengeAfk[i] ? 1 : 0);
        count++;
    }

    g_challengeStatsQuery[0] = 0;
    if (count > 0) {
        formatex(g_challengeStatsQuery, charsmax(g_challengeStatsQuery),
            "INSERT INTO challenge_player_stats (room_id,user_id,team,kills,deaths,afk) VALUES %s \
             ON DUPLICATE KEY UPDATE team=VALUES(team), kills=VALUES(kills), deaths=VALUES(deaths), afk=VALUES(afk)",
            stats);
    }

    log_amx("[ESF-CHALLENGE] series_finished room=%d winner=%s score=%d:%d",
        g_challengeRoomId, g_challengeWinner, g_challengeScoreA, g_challengeScoreB);
    client_print(0, print_chat, "[约战] 三局两胜结束，%s队获胜，大比分 %d:%d，正在上传战绩...",
        g_challengeWinner[0] == 'a' ? "A" : "B", g_challengeScoreA, g_challengeScoreB);

    remove_task(TASK_CHALLENGE_END); set_task(25.0, "taskForceChallengeEnd", TASK_CHALLENGE_END);

    if (g_challengeStatsQuery[0] != 0) {
        SQL_ThreadQuery(g_rankedTuple, "OnChallengeStatsSaved", g_challengeStatsQuery);
    } else {
        settleChallengeResult();
    }
}

/** 弃权：剩余一方补到领先/2 胜后结束整个系列 */
beginChallengeForfeit(const winner[]) {
    if (g_challengeSettled) return;
    new wa = g_challengeWinsA;
    new wb = g_challengeWinsB;
    if (winner[0] == 'a') {
        if (wa <= wb) wa = wb + 1;
    } else {
        if (wb <= wa) wb = wa + 1;
    }
    beginChallengeFinal(winner, wa, wb);
}

/** 进入 20 秒弃权宽限；宽限内回来并重新识别会取消（PRD R8 AC-6） */
armChallengeForfeit(const reason[], team)
{
    if(g_challengeSettled) return;
    g_challengeForfeitPending = true;
    g_challengeForfeitTeam = team;
    copy(g_challengeForfeitReason, charsmax(g_challengeForfeitReason), reason);
    log_amx("[ESF-CHALLENGE] forfeit_arm reason=%s team=%d grace=20", reason, team);
    set_task(20.0, "taskChallengeForfeit", TASK_CHALLENGE_FORFEIT);
}

public taskChallengeForfeit()
{
    if(!g_challengeForfeitPending || g_challengeSettled) return;

    new teamAAlive = challengeTeamCount(1);
    new teamBAlive = challengeTeamCount(2);
    new bool:stillEmpty = false;
    if(g_challengeForfeitTeam == 0) stillEmpty = (teamAAlive == 0 && teamBAlive == 0);
    else if(g_challengeForfeitTeam == 1) stillEmpty = (teamAAlive == 0);
    else stillEmpty = (teamBAlive == 0);

    if(!stillEmpty)
    {
        g_challengeForfeitPending = false;
        log_amx("[ESF-CHALLENGE] forfeit_cancel team=%d reason=back", g_challengeForfeitTeam);
        return;
    }

    log_amx("[ESF-CHALLENGE] forfeit_go reason=%s team=%d", g_challengeForfeitReason, g_challengeForfeitTeam);
    g_challengeForfeitPending = false;
    settleChallengeForfeit(g_challengeForfeitReason);
}

/** 重新识别后，若宽限原因已消失则取消弃权 */
challengeCancelForfeitIfBack()
{
    if(!g_challengeForfeitPending) return;
    new teamAAlive = challengeTeamCount(1);
    new teamBAlive = challengeTeamCount(2);
    new bool:ok = false;
    if(g_challengeForfeitTeam == 0) ok = (teamAAlive > 0 || teamBAlive > 0);
    else if(g_challengeForfeitTeam == 1) ok = (teamAAlive > 0);
    else ok = (teamBAlive > 0);
    if(ok)
    {
        remove_task(TASK_CHALLENGE_FORFEIT);
        g_challengeForfeitPending = false;
        log_amx("[ESF-CHALLENGE] forfeit_cancel team=%d", g_challengeForfeitTeam);
    }
}

/** 开赛 quorum 不足时的 20 秒弃权宽限；满员/开赛/重识别会取消 */
armChallengeQuorum()
{
    if(g_challengeSettled || g_iBattle || g_challengeRoomId == 0) return;
    if(g_challengeQuorumArmed) return;
    g_challengeQuorumArmed = true;
    log_amx("[ESF-CHALLENGE] quorum_arm room=%d known=%d expected=%d grace=20",
        g_challengeRoomId, g_challengeKnown, g_challengeExpected);
    set_task(20.0, "taskChallengeQuorum", TASK_CHALLENGE_QUORUM);
}

public taskChallengeQuorum()
{
    g_challengeQuorumArmed = false;
    if(!g_challengeActive || g_challengeSettled || g_iBattle || g_challengeRoomId == 0) return;
    if(g_challengeKnown >= g_challengeExpected) return;

    log_amx("[ESF-CHALLENGE] quorum_go room=%d known=%d expected=%d",
        g_challengeRoomId, g_challengeKnown, g_challengeExpected);
    settleChallengeForfeit("quorum_unmet");
}

/** 比赛 live 后把平台观战者切到观战视角（2 秒内） */
public taskForceSpectate(taskid)
{
    new id = taskid - TASK_CHALLENGE_SPECTATE;
    if(!is_user_connected(id)) return;
    if(!g_challengeActive || g_challengeSettled || !g_iBattle) return;
    if(g_challengeTeam[id] != 0) return;
    if(!isPlatformSpectator(id)) return;
    if(g_spectateForced[id]) return;

    client_cmd(id, "spectate");
    g_spectateForced[id] = true;
    log_amx("[ESF-CHALLENGE] spectate_forced id=%d room=%d", id, g_challengeRoomId);
}

/** 约战早退：一方在线参赛者归零时进入宽限，超时后按当前比分结算 */
settleChallengeForfeit(const reason[]) {
    // 允许开赛前（quorum_unmet）与比赛中断线两类弃权；只要房间已识别即可结算。
    if (!g_challengeActive || g_challengeRoomId == 0 ||
        g_challengeSettled || g_rankedTuple == Empty_Handle) {
        return;
    }

    new scoreA = 0, scoreB = 0;
    for (new i = 1; i <= get_maxplayers(); i++) {
        // 按“已识别参赛者”汇总：已断线玩家的击杀/死亡仍属于当前比分，不能丢。
        if (g_challengeTeam[i] == 0 || g_challengeUserId[i] == 0) continue;
        new amount = equal(g_challengeVictory, "deaths") ? g_challengeDeaths[i] : g_challengeKills[i];
        if (g_challengeTeam[i] == 1) {
            scoreA += amount;
        } else {
            scoreB += amount;
        }
    }

    new winner[2];
    winner[0] = (equal(reason, "team_empty") && g_challengeForfeitTeam > 0) ? ((g_challengeForfeitTeam == 1) ? 'b' : 'a') : 0;
    if (winner[0] == 0 && equal(g_challengeVictory, "deaths")) {
        if (scoreA == scoreB) {
            winner[0] = 'a';
            log_amx("[ESF-CHALLENGE] tie_forfeit room=%d", g_challengeRoomId);
        } else {
            winner[0] = (scoreA < scoreB) ? 'a' : 'b';
        }
    } else if (winner[0] == 0) {
        if (scoreA == scoreB) {
            winner[0] = 'a';
            log_amx("[ESF-CHALLENGE] tie_forfeit room=%d", g_challengeRoomId);
        } else {
            winner[0] = (scoreA > scoreB) ? 'a' : 'b';
        }
    }
    winner[1] = 0;

    log_amx("[ESF-CHALLENGE] forfeit reason=%s winner=%s", reason, winner);
    beginChallengeForfeit(winner);
}

/** 约战结算：按击杀/死亡阈值判定，写个人统计并调用平台存储过程 */
bool:checkChallengeFinish() {
    if (!g_iBattle || !g_challengeActive || g_challengeRoomId == 0 ||
        g_challengeSettled || g_rankedTuple == Empty_Handle) {
        return false;
    }

    // 1v1 单人到阈值即结算；2v2 要求两队各有人在线且至少识别到 2 人。
    // 不能要求房间内所有人都识别成功，否则某个 token 失效时比赛永远不会结算。
    new need = (g_challengeSlots > 1) ? 2 : 1;
    if (g_challengeKnown < need) return false;
    if (g_challengeSlots > 1 && (challengeTeamCount(1) < 1 || challengeTeamCount(2) < 1)) return false;

    new scoreA = 0, scoreB = 0;
    for (new i = 1; i <= get_maxplayers(); i++) {
        // 已识别即可计入：参赛者断线后其击杀/死亡仍属于当前比分。
        if (g_challengeTeam[i] == 0 || g_challengeUserId[i] == 0) continue;
        new kills = g_challengeKills[i];
        new deaths = g_challengeDeaths[i];
        new amount = equal(g_challengeVictory, "deaths") ? deaths : kills;
        if (g_challengeTeam[i] == 1) {
            scoreA += amount;
        } else {
            scoreB += amount;
        }
    }

    new bool:reached = false;
    new winner[2];
    winner[0] = 0;

    if (equal(g_challengeVictory, "deaths")) {
        if (scoreA >= g_challengeLimit || scoreB >= g_challengeLimit) {
            reached = true;
            copy(winner, charsmax(winner), scoreA < scoreB ? "a" : "b");
        }
    } else {
        if (scoreA >= g_challengeLimit || scoreB >= g_challengeLimit) {
            reached = true;
            copy(winner, charsmax(winner), scoreA > scoreB ? "a" : "b");
        }
    }
    if (!reached) return false;

    beginChallengeRound(winner, scoreA, scoreB);
    return true;
}

/** 15 分钟限时：每 10 秒扣一次，归零后按当前比分结束 */
public taskChallengeTimeout()
{
    if (!g_iBattle || !g_challengeActive || g_challengeSettled) {
        remove_task(TASK_CHALLENGE_TIMEOUT);
        return;
    }
    g_challengeRemaining -= 10;
    if (g_challengeRemaining > 0) {
        if (g_challengeRemaining <= 300 && g_challengeRemaining % 60 == 0) {
            client_print(0, print_chat, "[约战] 本局剩余 %d 分钟", g_challengeRemaining / 60);
        }
        return;
    }
    remove_task(TASK_CHALLENGE_TIMEOUT);
    forceChallengeTimeout();
}

forceChallengeTimeout()
{
    if (!g_iBattle || !g_challengeActive || g_challengeSettled || g_challengeRoomId == 0) return;

    new scoreA = 0, scoreB = 0;
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (g_challengeTeam[i] == 0) continue;
        if (g_challengeTeam[i] == 1) scoreA += g_challengeKills[i];
        else scoreB += g_challengeKills[i];
    }

    new winner[2];
    copy(winner, charsmax(winner), scoreA >= scoreB ? "a" : "b");
    copy(g_challengeVictory, charsmax(g_challengeVictory), "kills");
    g_challengeLimit = (scoreA > scoreB ? scoreA : scoreB);
    if (g_challengeLimit < 3) g_challengeLimit = 3;

    log_amx("[ESF-CHALLENGE] timeout room=%d score=%d:%d winner=%s",
        g_challengeRoomId, scoreA, scoreB, winner);
    client_print(0, print_chat, "[约战] 第 %d 局时间到，%s队按比分 %d:%d 拿下本局...",
        g_challengeRoundNo, winner[0] == 'a' ? "A" : "B", scoreA, scoreB);
    beginChallengeRound(winner, scoreA, scoreB);
}

public taskForceChallengeEnd()
{
    if (!g_challengeSettled) return;
    if (!g_iBattle && !g_challengeActive) return;
    log_amx("[ESF-SETTLE] room=%d attempts=0 code=SETTLE_TIMEOUT force_exit", g_challengeRoomId);
    client_print(0, print_chat, "[约战] 结算超时，已结束本场比赛。");
    for(new i=1;i<=get_maxplayers();i++) if(is_user_connected(i) && !is_user_bot(i)) client_cmd(i,"disconnect"); resetAll();
}

public OnChallengeStatsSaved(failstate, Handle:query, error[], errnum, data[], dataSize) {
    SQL_FreeHandle(query);

    if (failstate != TQUERY_SUCCESS) {
        if (g_challengeStatsTries < 3) {
            g_challengeStatsTries++;
            new Float:retryDelay = 2.0;
            log_amx("[ESF-SETTLE] room=%d attempt=%d code=STATS_RETRY err=%s",
                g_challengeRoomId, g_challengeStatsTries, error);
            set_task(retryDelay, "taskRetryChallengeStats", TASK_CHALLENGE_STATS);
            return;
        }
        log_amx("[ESF-SETTLE] room=%d attempts=4 code=STATS_FAILED err=%s", g_challengeRoomId, error);
    } else {
        log_amx("[ESF-SETTLE] stats_saved room=%d", g_challengeRoomId);
        remove_task(TASK_CHALLENGE_STATS);
    }

    settleChallengeResult();
}

public taskRetryChallengeStats() {
    if (!g_challengeSettled || g_challengeStatsQuery[0] == 0 || g_rankedTuple == Empty_Handle) return;
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeStatsSaved", g_challengeStatsQuery);
}

settleChallengeResult() {
    if (g_challengeSettleQuery[0] == 0 || g_rankedTuple == Empty_Handle) return;
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeSettled", g_challengeSettleQuery);
}

public OnChallengeSettled(failstate, Handle:query, error[], errnum, data[], dataSize) {
    SQL_FreeHandle(query);

    if (failstate != TQUERY_SUCCESS) {
        if (g_challengeSettleTries < 3) {
            g_challengeSettleTries++;
            new Float:retryDelay = 2.0;
            log_amx("[ESF-SETTLE] room=%d attempt=%d code=SETTLE_RETRY err=%s",
                g_challengeRoomId, g_challengeSettleTries, error);
            set_task(retryDelay, "taskRetryChallengeSettle", TASK_CHALLENGE_SETTLE);
            return;
        }
        log_amx("[ESF-SETTLE] room=%d attempts=4 code=SETTLE_FAILED err=%s", g_challengeRoomId, error);
        client_print(0, print_chat, "[约战] 结果上报失败，稍后自动返回平台。");
        // 第 4 次仍失败：重新武装唯一的 12 秒兜底，超时后 force_exit。
        remove_task(TASK_CHALLENGE_END);
        set_task(12.0, "taskForceChallengeEnd", TASK_CHALLENGE_END);
        return;
    }

    log_amx("[ESF-SETTLE] room=%d attempt=%d code=SETTLED", g_challengeRoomId, g_challengeSettleTries + 1);
    remove_task(TASK_CHALLENGE_SETTLE);

    // 结果落库后再结束/退出，给平台留出读取 lastResult 的时间。
    remove_task(TASK_CHALLENGE_END);
    resetAll();
}

public taskRetryChallengeSettle() {
    if (!g_challengeActive || !g_challengeSettled || // quorum 弃权也要重试，不要求 g_iBattle
        g_challengeSettleQuery[0] == 0 || g_rankedTuple == Empty_Handle) {
        return;
    }
    SQL_ThreadQuery(g_rankedTuple, "OnChallengeSettled", g_challengeSettleQuery);
}

/** 一方平台队员全部出局时，自动结算 */
bool:checkRankedFinish() {
    if (g_challengeActive) return false;
    if (!g_iBattle || g_rankedMatchId == 0 || g_rankedSettled || g_rankedTuple == Empty_Handle) {
        return false;
    }

    new need = (g_autoTeamSize > 0) ? g_autoTeamSize * 2 : 2;
    if (g_rankedKnown < need || g_rankedSeenA == 0 || g_rankedSeenB == 0) return false;

    new aliveA = 0, aliveB = 0;
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (!is_user_connected(i) || g_iWarrior[i]) continue;
        if (g_rankedTeam[i] == 1) aliveA++;
        else if (g_rankedTeam[i] == 2) aliveB++;
    }

    if (aliveA > 0 && aliveB > 0) return false;

    new winner[2];
    formatex(winner, charsmax(winner), "%s", (aliveA > 0) ? "a" : "b");
    new query[128];
    g_pendingMatchId = g_rankedMatchId;
    formatex(g_pendingWinner, charsmax(g_pendingWinner), "%s", winner);
    g_pendingArmed = true;
    formatex(query, charsmax(query), "CALL settle_ranked_match(%d, '%s')", g_rankedMatchId, winner);
    SQL_ThreadQuery(g_rankedTuple, "OnRankedSettled", query);
    log_amx("[Ranked] match %d settled, winner=%s", g_rankedMatchId, winner);
    client_print(0, print_chat, "[Ranked] match finished, winner=%s, saving platform stats...", winner);

    g_rankedSettled = true;
    g_rankedMatchId = 0;
    set_task(12.0, "taskForceRankedEnd", TASK_RANKED_END);
    return true;
}

/** 排位结算等待超时兜底：即使数据库慢，也要回平台/结束本局 */
public taskForceRankedEnd() {
    if (g_iBattle && g_rankedSettled) {
        log_amx("[Ranked] settlement timeout, force ending match");
        resetAll();
    }
}

writePendingResult()
{
    if (!g_pendingArmed || g_pendingMatchId == 0) return;
    new file[128];
    formatex(file, charsmax(file), "addons/amxmodx/logs/esf_pending_result.json");
    new fp = fopen(file, "wt");
    if (!fp) {
        log_amx("[Ranked] pending file open failed");
        return;
    }
    fprintf(fp, "{^"matchId^":%d,^"winner^":^"%s^",^"players^":[", g_pendingMatchId, g_pendingWinner);
    new bool:first = true;
    for (new i = 1; i <= get_maxplayers(); i++) {
        if (g_rankedUserId[i] == 0) continue;
        if (!first) fprintf(fp, ",");
        first = false;
        fprintf(fp, "{^"userId^":%d,^"team^":^"%s^",^"afk^":%d}", g_rankedUserId[i], (g_rankedTeam[i] == 1) ? "a" : "b", g_afkMarked[i] ? 1 : 0);
    }
    fprintf(fp, "]}");
    fclose(fp);
    log_amx("[Ranked] pending result written match=%d", g_pendingMatchId);
}

public OnRankedSettled(failstate, Handle:query, error[], errnum, data[], dataSize) {
    if (failstate != TQUERY_SUCCESS) {
        log_amx("[Ranked] result write failed: %s", error);
        writePendingResult();
    } else {
        log_amx("[Ranked] result written");
        arenaAutoQueueWinner();
    }
    SQL_FreeHandle(query);

    // 给平台留出读取 lastResult 的时间，再结束本局；平台收到结果后会关闭游戏。
    g_pendingArmed = false;
    remove_task(TASK_RANKED_END);
    resetAll();
}

//检测玩家名字注册状态函数,添加sql查询语句
public CheckPlayerRegistration(id)
{
    //功能实现:检查玩家在数据库中的注册状态,并根据结果执行相应操作

    //根据数据库中存储的名字查询玩家是否已经注册

    new name[32];
    get_user_name(id,name,31);

    SQL_QuoteString(Empty_Handle, name, charsmax(name), name);

    //构建查询语句 tb_user中结构体Acc_name
    new query[256];
    // format(query,charsmax(query),"SELECT * FROM `tb_user` WHERE `Acc_name` = '%s'",name);
    format(query, charsmax(query), "SELECT `Acc_ip` FROM `tb_user` WHERE `Acc_name` = '%s'", name);

    //存储id和name
    new data[65];
    data[0] = id;
    copy(data[1],64,name);

    server_print("[ Debug ] query player name:%s",name);
    server_print("[ Debug ] query player name:%s",data);

    //执行异步查询,并指定回调函数onPlayerRegistrationCheck进行处理结果
    SQL_ThreadQuery(g_sqlTuple,"onPlayerRegistrationCheck",query,data,sizeof(data));
}

//回调处理玩家注册函数
public onPlayerRegistrationCheck(FailState,Handle:query,error[],errNum,data[],dataSize)
{
    //接收数据
    new id = data[0];

    static time[64],name[64];
    copy(name,64,data[1]);

    get_time("%m/%d/%Y - %H:%M:%S",time,63);

    // 获取玩家当前IP
    new current_ip[16];
    get_user_ip(id, current_ip, 15, 1); //不包含端口号

    // 检查数据库是否正常运行/未连接/查询失败
    if(FailState != TQUERY_SUCCESS)
    {
        server_print("[ MySql ] query failed:%s code(%d)",error,errNum);
        log_amx("time:%s -- plugin[ fcx_battle.amxx] -> [ MySql ] query failed:%s code(%d)",time,error,errNum);
    }

    //检查函数传来的query命令中的数据是否存在 -> 已经存在的情况
    if(SQL_NumResults(query) > 0 )
    {
        //添加自动登录功能,查找验证,凭证数据库ip地址对比(无需密码)
        new db_ip[16];
        SQL_ReadResult(query, 0, db_ip, 15); // 读取 Acc_ip 字段

        if(equal(current_ip, db_ip))
        {
            // IP 地址匹配，自动登录成功
            g_PlayerStats[id][PS_IS_REGISTERED] = true;
            g_PlayerStats[id][PS_IS_LOGGED] = true;

            client_print(id, print_chat, "[系统] 玩家%s ,自动登录成功(Ip验证通过)",name);
            server_print("[ MySql ] player %s auto login ok (IP verified)", name);

        }
        else
        {
            // IP 地址不匹配，自动登录失败,为防止名字重复,修改玩家的名字
            g_PlayerStats[id][PS_IS_REGISTERED] = true;
            g_PlayerStats[id][PS_IS_CHANGEINFO] = true;

            // debug_ChangeName(id,"Un-Login");

            client_print(0, print_chat, "[ MySql ] 该名称'%s'已经注册过,请登录账号!!!忘记账号密码请联系管理员!", name);
            server_print("[ MySql ] player %s tried to use a registered name", name);
        }
    }
    else
    {
        //强制玩家注册账号,弹出注册界面{账号,密码,确认密码} 账号即是游戏名字唯一性
        // 如果名字不存在，插入添加新玩家数据语句 tb_user结构体{Acc_id,Acc_name,Acc_password}
        g_PlayerStats[id][PS_IS_REGISTERED] = false;
        g_PlayerStats[id][PS_IS_CHANGEINFO] = true;

        // debug_ChangeName(id,"Un-Enroll");

        client_print(0, print_chat, "[ MySql ] 该名称'%s'尚未注册,请注册账号!!!", name);
        server_print("[ MySql ] player %s name not registered", name);
    }

    SQL_FreeHandle(query);

    return PLUGIN_CONTINUE;
}

// 异步插入名字到数据库后的回调结果函数      
public HandleInsertNewPlayerData(FailState, Handle:query, error[], errNum, data[], dataSize)
{
    if (!data[0])
        return;
        
    new Client = data[0];
    if (!is_user_connected(Client))
        return;
        
    static name[64];
    copy(name, 64, data[1]);
    
    static time[64];
    get_time("%m/%d/%Y - %H:%M:%S", time, 63);
    
    if (FailState != TQUERY_SUCCESS)
    {
        log_amx("time:%s -- [ MySql ] error - insert failed:%s code(%d)", time, error, errNum);
        client_print(Client, print_chat, "[ MySql ] 数据保存失败，%s请联系管理员!",name);
        return;
    }
    
    client_print(0, print_chat, "[ MySql ] 账号'%s'已成功注册!", name);
    server_print("[ MySql ] new player %s data saved", name);

    g_PlayerStats[Client][PS_IS_REGISTERED] = true;
    g_PlayerStats[Client][PS_IS_LOGGED] = true;

    SQL_FreeHandle(query);
}



// 服务器验证数据库连接状态函数
public onConnectionCheck(FailState,Handle:query,error[],errNum,data[],dataSize)
{
    static time[64];

    get_time("%m/%d/%Y - %H:%M:%S",time,63);

    //错误状态查询
    switch(FailState) 
    {
        case TQUERY_SUCCESS:
        {
            //成功接收到结果(即使查询无实际数据也说明连接正常)
            server_print("[ MySql ] connection state : connected to database!");
            log_amx("time:%s -- plugin[fcxbattle.amxx] -> [ MySql ] connection state : connected to database!",time);

            //可选:验证数据结果有效性(确保查询执行成功)
            if(SQL_NumResults(query)>0)
            {
                server_print("[ MySql ] test query verified");
                log_amx("time:%s -- plugin[fcxbattle.amxx] -> [ MySql ] test query verified!",time);
            }
        }
        case TQUERY_CONNECT_FAILED:
        {
            server_print("[ MySql ] connection failed:%s code(%d)",error,errNum);
            log_amx("time:%s -- plugin[fcxbattle.amxx] -> [ MySql ] connection failed:%s code(%d)",time,error,errNum);
        }
        case TQUERY_QUERY_FAILED:
        {
            server_print("[ MySql ] query failed:%s code(%d)",error,errNum);
            log_amx("time:%s -- plugin[fcxbattle.amxx] -> [ My Sql ] query failed:%s code(%d)",time,error,errNum);
        }
    }

    //释放内存
    SQL_FreeHandle(query);
}

public onPlayerHookSay(id,msg[],len,flag)
{

}

//彩色打印玩家IO内容
/* public hook_say(id)
{
    new name[32],szMsg[128],szNmsg[128];
    read_argv(1,szMsg,sizeof(szMsg));
    
    new Random_RGB[3];
    Random_RGB[0]=random_num(50,255);
    Random_RGB[1]=random_num(50,255);
    Random_RGB[2]=random_num(50,255);
    
    pev(id,pev_netname,name,31);
    
    format(szNmsg,127,"*DEAD* %s : %s",name,szMsg);

    CC_SendMessage(id,"%s",szMsg);
    
    if(!is_user_alive(id))
	{
        g_fNextY += 0.025;
        set_hudmessage( Random_RGB[0],Random_RGB[1],Random_RGB[2], 0.05, g_fNextY, 0, 0.0, 5.0, 0.0, 1.5, 110 );
        show_dhudmessage( 0, szNmsg);
        
        if(g_fNextY>=0.7)
			g_fNextY=0.3;
            
        return PLUGIN_HANDLED;
	}
    
    return PLUGIN_CONTINUE;
}
*/

/*
public blockCommand(id)
{
    if(!is_user_alive(id) || !is_user_connected(id))return FMRES_HANDLED;

    static sz_agv[20];
    read_argv(0,sz_agv,sizeof(sz_agv));

    // static szags[20];
    // read_argv(0,szags,sizeof(szags));

    // client_print(id,print_chat,"name:%s",szags);

    if(equal(sz_agv,"spectate")&& g_iBattle==true && g_iWarrior[id]==false )
    {
        new szMsg[50]="[Battle Start] You Cant Be Spectator"
        
        Message(id,{2550,0,0},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return FMRES_SUPERCEDE;
    }

    // client_print(id,print_chat,"%s ",sz_agv);
    return FMRES_IGNORED;
}*/

public client_command(id)
{
    //忽略机器人
    if(Is_Bot(id)) return PLUGIN_CONTINUE;

    static sz_agv[20] , szMsg[64];

    read_argv(0,sz_agv,sizeof(sz_agv));

    // 非平台玩家（没走平台登录）在非比赛状态下允许正常选人/选队；
    // 旧版强制登录才能选人，平台服上会把人锁死在观战席。
    if(g_PlayerStats[id][PS_IS_LOGGED] == false && g_iBattle)
    {
        if(equal(sz_agv,"change_class"))
        {
            szMsg = "[ Server ] Only Login Player Use!";

            Message(id,{200,50,100},szMsg,3.0);

            PlaySound(id,"battleplug/error.wav");

            return PLUGIN_HANDLED;
        }
        else if(equal(sz_agv,"change_team")) 
        {
            szMsg = "[ Server ] Only Login Player Use!";

            Message(id,{200,50,100},szMsg,3.0);

            PlaySound(id,"battleplug/error.wav");

            return PLUGIN_HANDLED;            
        }
    }

    if(equal(sz_agv,"change_class") && g_iBattle==true && g_iWarrior[id]==false )
    {
        szMsg = "[ Battle Start ]You Cant't Class Change!";

        Message(id,{255,130,71},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return PLUGIN_HANDLED_MAIN;
    }
    else if(equal(sz_agv,"spectate") && g_iBattle == true && g_iWarrior[id]==false && !isPlatformSpectator(id) )
    {
        szMsg = "[ Battle Start] You Cant Be Spectator"
        
        Message(id,{255,0,0},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return PLUGIN_HANDLED_MAIN;
    }
    else if(equal(sz_agv,"change_team") && g_iBattle == true && g_iWarrior[id] == false)
    {
        // 比赛进行中，后来的人不能插进当前对局分队；等本场结束自动开下一场。
        szMsg = "[ Battle Start ] 比赛进行中，不能中途加入"

        Message(id,{255,130,71},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return PLUGIN_HANDLED_MAIN;
    }
    else if(equal(sz_agv,"change_team") && g_iBattle == true && g_iWarrior[id] == true)
    {
        szMsg = "[ Battle Start ] You Can't Joint The Current Game "
        
        Message(id,{255,255,255},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return PLUGIN_HANDLED_MAIN;
    }

    return PLUGIN_CONTINUE;
}

public hookcmd(id)
{
    new szMsg[50]="You Cant't Use That Bitch!";

    Message(id,{55,130,71},szMsg,3.0);
    
    PlaySound(id,"battleplug/error.wav");

    return PLUGIN_HANDLED;
}

public Power_up_start(id)
{
    if(!is_user_alive(id))return;

    g_powerup[id]=1;

    if(IS_PL(id))
    {
        SetclientPL(id,2000000);
        PlaySound(id,"battleplug/hp.wav")
    }

}

public Power_up_end(id)
{
    g_powerup[id]=0;

    remove_task(id+TASK_ID);
}

public CheckSwitch(id)
{
    if(is_user_alive(id) && g_powerup[id] == 1)
    {
        g_powerup[id]=2;

        set_task(0.1,"Task_powerup",id+TASK_ID, .flags="b")
    }
}

public Task_powerup(id)
{
    id -= TASK_ID;

    SetclientPL(id,get_pdata_int(id,460)+1000);
}

public Write_SystemData(id,frags,deaths)
{
    new name[64],writedata[128];

    pev(id, pev_netname, name, 63);

    new openF = fopen(file, "a+");

    if (openF)
    {  
        if(!Is_SameData(frags,deaths,name))
        {
            format(writedata, 127, "%s & %d & %d^n", name,frags,deaths);
            fputs(openF,writedata);
            fclose(openF);
        }
        else
        {
            fclose(openF);
        }
    }

    return 0;
}

public Reset_SystemData(Index)
{

    new writedata[128];
    new openF = fopen(file, "w+");

    if (openF)
    {  
        format(writedata, 127, "");
        fputs(openF,writedata);
        fclose(openF);
    }

    return 0;
}

public DisplayMenu(id)
{
	new sz_Mbody[256];
	new keys;

	new nLen =format(sz_Mbody,255,"杀我是猪^n^n");

	nLen += format(sz_Mbody[nLen],255-nLen,"^n1:Winer Kill 1^n");
	nLen += format(sz_Mbody[nLen],255-nLen,"^n2:Winer Kill 5^n");
	nLen += format(sz_Mbody[nLen],255-nLen,"^n3:Winer Kill 10^n");

	nLen += format(sz_Mbody[nLen],255-nLen,"^n0:Exit");

	keys = (1<<0 | 1<<1 | 1<<2 | 1<<3 | 1<<4 | 1<<5 | 1<<6 | 1<<7 | 1<<8 | 1<<9);

	show_menu(id,keys,sz_Mbody,8);

	client_print(id,print_chat,"上一次设置:%d个人头1局.",get_cvar_num("BattleLimt"));
}

public CheckMenuCmd(id,key,menu)
{
    new name[32];
    pev(id,pev_netname,name,31);

    switch(key)
	{
		case 0:
                {
                    set_cvar_num("BattleLimt",1);
                    client_print(0,print_chat,"%s 更改了比赛规则:1个头快速比赛 .",name);
                } 
		case 1:
                {
                    set_cvar_num("BattleLimt",5);
                    client_print(0,print_chat,"%s 更改了比赛规则:5个头友谊比赛 .",name);
                } 
		case 2:
                {
                    set_cvar_num("BattleLimt",10);
                    client_print(0,print_chat,"%s 更改比赛规则: 10个头正式比赛 .",name);
                } 
	}

    if(key>=1 || key<=3)
        PlaySound(0,"battleplug/start.wav");
}

//处理玩家登录倒计时
public _PlayerLoginCountDown(id)
{
    id -= TASK_LoginCountDown;

    if(g_PlayerStats[id][PS_IS_LOGGED]) 
    {
        remove_task(id+TASK_LoginCountDown);
        return;
    }

    new Float:time = get_gametime();

    new Count = TASK_LoginCountDown;

    Count -= time;

    if( Count <= 0 )
    {
        remove_task(id+TASK_LoginCountDown);
        client_print(id,print_chat,"[ 系统 ] 登录超时!!!");
        return;    
    }

    client_print(id,print_chat,"[ 系统 ] 请登录账号,剩余时间:%.f秒",Count);
}   

//处理玩家登录/注册菜单
public functionMainLoginMenu(id)
{
    if(g_PlayerStats[id][PS_IS_LOGGED]) return client_print(id,print_chat,"[ 系统 ] 你已经登录过了!!!");

    new text[64] = "Account Name: UN-LOGIN ^n";
    new loginMenu = menu_create("[ Login-Menu ]","LoginMenu_handle");
    
    menu_additem(loginMenu,text,"1",ADMIN_ADMIN);
    menu_additem(loginMenu,"Login^n","2",ADMIN_ALL);
    menu_addblank2(g_menu);
    menu_additem(loginMenu,"Register^n","3",ADMIN_ALL);
    menu_setprop(loginMenu,MPROP_EXIT,MEXIT_ALL);

    menu_display(id,loginMenu,0);

    return PLUGIN_CONTINUE;
}

//回调处理菜单选项结果
public LoginMenu_handle(id,menu,item)
{
    if(item == MENU_EXIT)
    {
        menu_destroy(menu);
        return PLUGIN_HANDLED;
    }

    new cmd[3];
    new access,callback;

    menu_item_getinfo(menu,item,access,cmd,2,_,_,callback);

    new ichoice = str_to_num(cmd);

    switch(ichoice) 
    {
        case 2: // 登录选项
        {
            //处理已经注册过的玩家
            if(g_PlayerStats[id][PS_IS_REGISTERED]) 
            {
                client_print(id, print_chat, "[系统] 请输入密码登录!!!");
                client_cmd(id, "messagemode login_password");
                g_bAwaitingPassword[id] = true;
            }
            else if(!g_PlayerStats[id][PS_IS_REGISTERED]) 
            {
                //处理尚未注册但选择登录的玩家
                client_print(id,print_chat,"[系统] 账号未注册,请先注册!!!");
                return PLUGIN_HANDLED;
            }
        }
        case 3: // 注册选项
        {
            if(g_PlayerStats[id][PS_IS_REGISTERED])
            {
                //玩家正在使用别人的注册账号
                client_print(id, print_chat, "[系统] 该名字已经注册过，请登录账号!!!");
                return PLUGIN_HANDLED;
            }

            client_print(id, print_chat, "[系统] 请输入注册密码");
            client_cmd(id, "messagemode register_password");
            g_bAwaitingPassword[id] = true;
        }
    }

    menu_destroy(menu);

    return PLUGIN_HANDLED;
}

// 增强密码验证--第一次
public HandleRegisterPassword(id)
{
    if(!g_bAwaitingPassword[id]) return PLUGIN_HANDLED;

    new szPassword[64];
    read_args(szPassword, charsmax(szPassword));
    remove_quotes(szPassword);
    trim(szPassword);

    // 密码复杂度验证
    if(!is_valid_password(szPassword)) 
    {
        client_print(id, print_chat, "[错误] 密码需要6-16位且包含字母和数字 debug:%s",szPassword);
        return PLUGIN_HANDLED;
    }

    copy(g_szCachedPassword[id], 63, szPassword);
    client_print(id, print_chat, "[系统] 请再次输入密码确认");
    client_cmd(id, "messagemode confirm_password");

    return PLUGIN_CONTINUE;
}

//密码验证--第二次
public HandleConfirmPassword(id)
{
    new szConfirmPassword[64];
    read_args(szConfirmPassword, charsmax(szConfirmPassword));
    remove_quotes(szConfirmPassword);
    trim(szConfirmPassword);

    // 密码复杂度验证
    if(!equal(g_szCachedPassword[id], szConfirmPassword)) 
    {
        client_print(id, print_chat, "[错误] 两次密码不一致，请重新验证");
        return PLUGIN_HANDLED;
    }

    // 验证成功，储存玩家数据到数据库
    new fname[64],ip[16];
    pev(id,pev_netname,fname,63);
    get_user_ip(id,ip,15,1);
    client_print(id, print_chat, "[ MySql ] %s 注册验证成功,等待服务器结果!",fname);

    upDataPlayerSQL(id,fname,szConfirmPassword,ip);

    return PLUGIN_CONTINUE;
}

//处理玩家注册上传的数据到mysql
public upDataPlayerSQL(index, _name[], _password[], _ip[]) 
{
    //更新储存玩家的密码到数据库
    new Query[256];
    format(Query, sizeof(Query), "INSERT INTO tb_user (Acc_name, Acc_password,register_time,Acc_ip) VALUES ('%s','%s',NOW(),'%s')", _name,_password,_ip);

    // 传递玩家数据到注册表回调函数
    new userData[64];
    userData[0] = index;
    copy(userData[1], 63, _name);

    SQL_ThreadQuery(g_sqlTuple, "HandleInsertNewPlayerData", Query, userData, sizeof(userData));

    //查询统计表是否有玩家数据，加载玩家数据
    format(Query,sizeof(Query), "SELECT Kills, Deaths, Wins, Losses FROM tb_stats WHERE Acc_id = (SELECT Acc_id FROM tb_user WHERE Acc_name='%s')",_name);
    SQL_ThreadQuery(g_sqlTuple, "LoadPlayerStats", Query, userData, sizeof(userData));

}

//加载玩家数据库数据
public LoadPlayerStats(FailState, Handle:query, error[], errNum, data[], dataSize)
{
    if(FailState != TQUERY_SUCCESS)
    {
        server_print("[ MySql ] query failed:%s code(%d)", error, errNum);
        return;
    }

    new id = data[0];
    new name[64];
    copy(name,63,data[1]);

    if(SQL_NumResults(query) > 0)
    {
        g_PlayerStats[id][PS_TOTAL_KILLS] = SQL_ReadResult(query, 0);
        g_PlayerStats[id][PS_TOTAL_DEATHS] = SQL_ReadResult(query, 1);
        g_PlayerStats[id][PS_WINS] = SQL_ReadResult(query, 2);
        g_PlayerStats[id][PS_LOSES] = SQL_ReadResult(query, 3);

        client_print(id, print_chat, "[ MySql ] 玩家%s 数据加载成功!",name);

        //debug
        server_print("[ MySql ] player %s kills:%d deaths:%d wins:%d losses:%d"
        ,name,
        g_PlayerStats[id][PS_TOTAL_KILLS],
        g_PlayerStats[id][PS_TOTAL_DEATHS],
        g_PlayerStats[id][PS_WINS],
        g_PlayerStats[id][PS_LOSES]);
    }

    SQL_FreeHandle(query);
}

public SQLOnIpUpdate(FailState, Handle:query, error[], errNum, data[], dataSize)
{
    new id = data[0];

    new name[64];
    pev(id,pev_netname,name,63);

    if (FailState != TQUERY_SUCCESS)
    {
        server_print("[ MySql ] update IP failed:%s code(%d)", error, errNum);
    }

    client_print(id, print_chat, "[ MySql ] 账号'%s'更新IP数据!", name);
    server_print("[ MySql ] player %s IP data saved", name);

    g_PlayerStats[id][PS_IS_REGISTERED] = true;
    g_PlayerStats[id][PS_IS_LOGGED] = true;

    //释放内存
    SQL_FreeHandle(query);
    
}

//*验证登录账号密码
public HandleLoginPassword(id)
{
    new szPassword[64];
    read_args(szPassword, charsmax(szPassword));
    remove_quotes(szPassword);
    trim(szPassword);

    // 缓存密码用于后续验证
    copy(g_szCachedPassword[id], 63, szPassword);

    // 获取玩家名字
    new name[64];
    get_user_name(id, name, 63);

    // 构建查询语句，检查密码是否匹配
    new query[256];
    format(query, sizeof(query), "SELECT Acc_password FROM tb_user WHERE Acc_name = '%s'", name);

    // 存储id和密码
    new data[65];
    data[0] = id;
    copy(data[1], 64, szPassword);

    // 执行异步查询
    SQL_ThreadQuery(g_sqlTuple, "onPasswordCheck", query, data, sizeof(data));
}

// 回调处理登录密码验证
public onPasswordCheck(FailState, Handle:query, error[], errNum, data[], dataSize)
{
    new id = data[0];
    new inputPassword[64];
    copy(inputPassword, 64, data[1]);

    new tempdata[65];
    tempdata[0] = id;
    copy(tempdata,64,data[1]);

    new name[64];
    pev(id,pev_netname,name,63);

    if (FailState != TQUERY_SUCCESS)
    {
        server_print("[ MySql ] query failed:%s code(%d)", error, errNum);
        client_print(id, print_chat, "[ MySql ] 查询失败，请稍后再试。");
        return;
    }

    if (SQL_NumResults(query) > 0)
    {
        new dbPassword[64];
        SQL_ReadResult(query, 0, dbPassword, sizeof(dbPassword));

        if (equal(inputPassword, dbPassword))
        {
            g_PlayerStats[id][PS_IS_LOGGED] = true;

            client_print(id, print_chat, "[ MySql ] 登录成功，欢迎回来！");
            server_print("[ MySql ] player %s login ok", name);

            new ip[16];
            get_user_ip(id, ip, 15, 1);

            // 更新IP
            new update_query[128];
            format(update_query, charsmax(update_query),"UPDATE `tb_user` SET `Acc_ip` = '%s' WHERE `Acc_name` = '%s'",ip, name);
            SQL_ThreadQuery(g_sqlTuple, "SQLOnIpUpdate", update_query,tempdata,sizeof(tempdata));

            // 加载玩家数据
            format(update_query, charsmax(update_query), "SELECT Kills, Deaths, Wins, Losses FROM tb_stats WHERE Acc_id = (SELECT Acc_id FROM tb_user WHERE Acc_name='%s')", name);
            SQL_ThreadQuery(g_sqlTuple, "LoadPlayerStats", update_query, tempdata, sizeof(tempdata));
        }
        else
        {
            client_print(id, print_chat, "[ MySql ] 密码错误，请重试。");
            server_print("[ MySql ] player %s tried to login, wrong password", pev(id,pev_netname));
        }
    }
    else
    {
        client_print(id, print_chat, "[ MySql ] 未找到用户数据，请注册。");
        server_print("[ MySql ] player %s tried to login, no user data", pev(id,pev_netname));
    }
}

public functionMainVoteMenu(id)
{
    if  ( gVoting ) 
    { 
        client_print ( id, print_chat, "[ 系统 ] 已经开始投票,或者投过票了,请稍等片刻。"  ) ;
        return PLUGIN_HANDLED;
    }

    arrayset( g_Votes, 0, sizeof g_Votes );

    g_menu = menu_create("[     1 v 1  Menu-Rule-Vote   ]","voteMenu_handle");

    menu_additem(g_menu," Rule : Kill : 1^n","1",ADMIN_ALL);
    menu_additem(g_menu," Rule : Kill : 5^n","2",ADMIN_ALL);
    menu_additem(g_menu," Rule : Kill : 10^n","3",ADMIN_ALL);
    menu_setprop(g_menu,MPROP_EXIT,MEXIT_ALL);

    //如果已经有一个投票，不要启动另一个投票

    for(new i = 1 ; i <= get_maxplayers() ; i++)
    {
        if(!is_user_connected(i))continue;

        menu_display(i,g_menu,0);

        gVoting++;
    }

    set_task ( 10.0 , "EndVote"  ) 

    client_print ( id, print_chat,"[ 服务器通告 ] 十秒钟后显示投票结果!"  ) ;

    return PLUGIN_HANDLED;

}

public voteMenu_handle(id,menu,item)
{
    if(item == MENU_EXIT  || !gVoting) 
    {
        client_print(0,print_chat,"[ 投票系统 ] %d号玩家弃权!",id);
        return PLUGIN_HANDLED;
    }

    new cmd[3];
    new access,callback;

    menu_item_getinfo(menu,item,access,cmd,2,_,_,callback);

    new ichoice = str_to_num(cmd);

    g_Votes[ ichoice ] ++;

    client_print(0,print_chat,"[ 投票系统 ] 玩家:%d , 选择了第:%s个选项 , 目前选项:%d的总票数: %d ",id,cmd,ichoice,g_Votes[ichoice]);

    return PLUGIN_HANDLED;
}

 public EndVote (id) 
 { 
    menu_destroy ( g_menu ) ;

    show_menu( id, 0, "^n", 1 );

    if  ( g_Votes [ 1 ] > g_Votes [ 2 ] && g_Votes[ 1 ] > g_Votes [ 3 ]) 
    {
        client_print ( 0 , print_chat, "第一个选项获得最多票数 (总票:%d )" , g_Votes [ 1 ]  ) ;

        set_cvar_num("BattleLimt",1);

        client_print(0,print_chat,"[ 通告 ] 投票通过-> 更改比赛规则:1个头快速比赛 .");

        PlaySound(0,"battleplug/start.wav");

    }
    else  if  ( g_Votes [ 1 ] < g_Votes [ 2 ] && g_Votes[ 2 ] > g_Votes[ 3 ] )
    {
        client_print ( 0 , print_chat, "第二个选项获得最多票数 (总票:%d )" , g_Votes [ 2 ]  ) ;

        set_cvar_num("BattleLimt",5);

        client_print(0,print_chat,"[ 通告 ] 投票通过-> 更改比赛规则:5个头友谊比赛 .");

        PlaySound(0,"battleplug/start.wav");

    }
    else  if (g_Votes [ 1 ] < g_Votes [ 3 ] && g_Votes[ 3 ] > g_Votes[ 2 ])
    {
        client_print ( 0 , print_chat, "第三个选项获得最多票数 (总票:%d )" , g_Votes [ 3 ]  ) ;

        set_cvar_num("BattleLimt",10);

        client_print(0,print_chat,"[ 通告 ] 投票通过--> 更改比赛规则:10个头正式比赛 .");

        PlaySound(0,"battleplug/start.wav");

    }
    else
        client_print ( 0 , print_chat, "[ 通告 ] 投票打平,未通过呢!"  ) ;

    //重置没有玩家投票
    gVoting =  0 ;

    new i = 0 ;

    while (i < 4 )
    {
        g_Votes[ i ] = 0;

        i++;
    }

}

//检测处理玩家加入比赛函数
public hookJoint(id)
{
    // 本地 listen server 开房且没有进行中的平台比赛：玩家没有平台/legacy 账号，
    // PS_IS_LOGGED 恒为 false，放行手动选队，否则本地开房连队伍都选不了。
    // 生产 dedicated server 不触发；有比赛时平台规则照常生效。
    if (!g_iBattle && !g_challengeActive && isLocalListenGuest(id)) return PLUGIN_CONTINUE;

    // 平台内部下发 jointeam 时放行，避免被下面的登录/比赛期规则误拦
    if (g_teamAssigning[id]) return PLUGIN_CONTINUE;

    new agi  = read_argv_int(id);
    
    if( g_PlayerStats[id][PS_IS_LOGGED] == false)
    {
        PlaySound(id,"battleplug/error.wav");

        client_print(id,print_chat,"[ 系统 ] 未登录账号,禁止加入比赛!!!");
        
        return PLUGIN_HANDLED;
    }

    if( g_iBattle==true && g_iWarrior[id]==true)
    {
        PlaySound(id,"battleplug/error.wav");

        client_print(id,print_chat,"江湖规矩 1v1 少侠切勿得了心魔.");
        
        return PLUGIN_HANDLED;
    }

    // 2v2 开赛后禁止再加入队伍，保持 2v2 人数和结果判定稳定
    if( g_iBattle==true && g_autoTeamSize==2 )
    {
        PlaySound(id,"battleplug/error.wav");
        client_print(id,print_chat,"[ 排位 ] 2v2 比赛已经开始，不能再更换队伍.");
        return PLUGIN_HANDLED;
    }

    if( agi == 5  )
    {
        PlaySound(id,"battleplug/error.wav");

        client_print(id,print_chat,"又被你发现bug了,可惜已经修复了!");
        
        return PLUGIN_HANDLED_MAIN;      
    }

    return PLUGIN_CONTINUE;
}

// public hookClass(id)
// {
//     static szMsg[50]="[Battle Start]You Cant't Class Change!";

//     Message(id,{255,130,71},szMsg,3.0);

//     PlaySound(id,"battleplug/error.wav");

//     return PLUGIN_HANDLED_MAIN;
// }

//Orpheu
// public hookChange_Class(id)
// {
//     HandleCmd_ArgsHook = OrpheuRegisterHook(OrpheuGetEngineFunction("pfnCmd_Args", "ReadArgs"), "pfnCmd_Args")

//     return PLUGIN_HANDLED;
// }

// public OrpheuHookReturn:pfnCmd_Args()
// {
//     OrpheuSetReturn("change_team")
//     OrpheuUnregisterHook(HandleCmd_ArgsHook)
//     return OrpheuOverride
// } 

public checkJoint(id)
{
    static agv[20];
    
    read_argv(0,agv,sizeof(agv));

    if(equal(agv,"change_team") && g_iBattle==true && g_iWarrior[id]==true)
    {
        client_cmd(id,"slot7");

        new szMsg[50]="[Battle Start] You Can't Joint The Current Game "
        
        Message(id,{212,137,135},szMsg,3.0);

        PlaySound(id,"battleplug/error.wav");

        return PLUGIN_HANDLED;
    }

    return PLUGIN_CONTINUE;
}

public PlayerPostThink(id)
{
    if(!is_user_alive(id) && ! is_user_connected(id))return FMRES_HANDLED;

    if(g_userCount[id]==2)
    {
        KickPlayer(id, "LEGACY_ABUSE");
        client_print(0,print_chat,"这位少侠跟着他的梦想被放逐到另外的世界了..");
    }

    if(get_pdata_int(id,230) && pev(id,pev_button) & IN_USE && entity_get_int( id, EV_INT_flags ) & FL_ONGROUND)
    {
        if(!is_user_alive(id))return FMRES_HANDLED;

        new Name[32],Ip[16];

        pev(id,pev_netname,Name,63);
        get_user_ip(id,Ip,15,0);
        
        user_silentkill(id);
        message_begin(MSG_ALL,get_user_msgid("DeathMsg"));
        write_byte(id);
        write_byte(id);
        write_string("服务器不可按B");
        message_end();

        g_userCount[id]++;

        switch(g_userCount[id])
        {
            case 1:
                {
                    client_print(0,print_chat,"警告玩家[ %s ] , IP:%s , 第%d次按b。",Name,Ip,g_userCount[id]);
                }
        }

        return FMRES_SUPERCEDE;
    }
    
/*              
                2024.12.18
    [  fix ] block clcmd_jump function 
*/

    if(!g_iBattle)return FMRES_HANDLED;

    if(get_pdata_int(id,230))
    {
        if( entity_get_int( id, EV_INT_flags ) & FL_ONGROUND && pev(id, pev_button) & IN_JUMP )
        {
            client_cmd(id,"-jump;wait;-jump;wait;-jump");
        }
    }
    
    //待修正应使用正确的Handsandwich
    // DisplayDmg(id);

    return FMRES_IGNORED;
}

//自动检测1v1玩家准备状态
public PlayerPreThink(id)
{
    if(g_BattleState == false ) return FMRES_IGNORED;

    new Float:afkVel[3];
    pev(id, pev_velocity, afkVel);
    if (get_user_button(id) != 0 || vector_length(afkVel) > 30.0) g_lastActivity[id] = halflife_time();

    // 约战优先：按击杀/死亡阈值结算；排位则按队伍全灭结算
    // 约战必须先等异步战绩/结果落库，不能立即 resetAll 排 5 秒 quit，
    // 否则数据库慢时客户端已经退出，平台拿不到结果。
    if(checkChallengeFinish())
    {
        return FMRES_HANDLED;
    }

    if(checkRankedFinish())
    {
        // 等 OnRankedSettled 落库后再 resetAll，避免平台还来不及读结果。
        return FMRES_HANDLED;
    }

    // 平台比赛（约战/已识别的排位）只走上面的异步结算，禁止 legacy 胜负判定提前 resetAll。
    // 排位若人数不齐（混合局：平台玩家 + 非平台玩家），回落到 legacy 结算，只是不把结果写回平台。
    new rankedNeed = (g_autoTeamSize > 0) ? g_autoTeamSize * 2 : 2;
    if(g_challengeActive || (g_rankedMatchId != 0 && g_rankedKnown >= rankedNeed))
    {
        if(g_SpawnCount > 1 && g_iBattle == true) UpData();
        return FMRES_IGNORED;
    }

    if(checkTeamWinner())
    {
        resetAll();
        return FMRES_HANDLED;
    }

    //检测已经分出胜负情况
    if(g_SpawnCount <=1 && g_iBattle == true)
    {
        checkWinner();
        resetAll();
        return FMRES_HANDLED;
    }
    else if(g_SpawnCount > 1 && g_iBattle== true)/* 检测人数足够,开始比赛的局面 */
    {
        UpData();//lock
        // checkJoint(id)
    }

    return FMRES_IGNORED;
}

//玩家复活函数
public playerSpawn(id)
{
    if(BattleFlag == 0)
        autoPlayerStart();
    
    if(!g_iBattle)return;

    if(!g_iWarrior[id])return;

    if(!is_user_alive(id))return;

    if(Is_Bot(id))
    {
        KickBot(id);
    }

    //client_print(id,print_chat,"少侠,手速快才是真的快。");

    //client_cmd(id,"spectate");

    //forceSpectator(id);
    
    //PlaySound(id, "battleplug/error.wav");
}

// 观战者主动返回平台：不等待比赛结束，随时可以回大厅准备下一场。
public CommandNextMatch(id)
{
    if(!is_user_connected(id) || Is_Bot(id)) return PLUGIN_HANDLED;

    if(!isPlatformSpectator(id))
    {
        client_print(id, print_chat, "[平台] 只有观战者可以用 /next 返回大厅。");
        return PLUGIN_HANDLED;
    }

    client_print(id, print_chat, "[平台] 正在返回大厅，可以准备下一场了。");
    client_cmd(id, "disconnect");
    return PLUGIN_HANDLED;
}

// 擂台赛后自动排队：胜者直接进入 ready 队列，平台下一场建房时优先选他
arenaAutoQueueWinner()
{
    if(!g_arenaMatch || g_pendingWinner[0] == 0) return;

    new winnerTeam = equal(g_pendingWinner, "a") ? 1 : 2;
    new token[64], serverKey[48];
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if(serverKey[0] == 0) return;

    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(!is_user_connected(i) || Is_Bot(i) || g_rankedTeam[i] != winnerTeam) continue;
        token[0] = 0;
        get_user_info(i, "_platform_token", token, charsmax(token));
        if(token[0] == 0) continue;

        new query[420], data[1];
        data[0] = i;
        formatex(query, charsmax(query),
            "UPDATE arena_tickets SET state='queued', ready=1 WHERE token='%s' AND server_key='%s'",
            token, serverKey);
        SQL_ThreadQuery(g_rankedTuple, "OnArenaAutoQueued", query, data, 1);
    }

    client_print(0, print_chat, "[擂台] 胜者已自动排入下一场，新对手进服即可开打；败者可输入 /q 继续挑战。");
}

public OnArenaAutoQueued(failstate, handle, error[], errnum, data[], size)
{
    if(failstate != TQUERY_SUCCESS) log_amx("[Arena] auto queue failed: %s", error);
    return PLUGIN_HANDLED;
}

// 擂台排队：比赛中或观战中的玩家可以登记下一场
public CommandArenaQueue(id)
{
    if(!is_user_connected(id) || Is_Bot(id)) return PLUGIN_HANDLED;

    if(g_rankedTeam[id] > 0)
    {
        client_print(id, print_chat, "[擂台] 比赛进行中，结束后平台会自动安排下一场。");
        return PLUGIN_HANDLED;
    }

    new token[64], serverKey[48];
    get_user_info(id, "_platform_token", token, charsmax(token));
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if(token[0] == 0 || serverKey[0] == 0)
    {
        client_print(id, print_chat, "[擂台] 还没有完成平台身份校验，请从平台重新进入服务器。");
        return PLUGIN_HANDLED;
    }

    new query[420], data[1];
    data[0] = id;
    formatex(query, charsmax(query),
        "UPDATE arena_tickets SET state='queued', ready=1 WHERE token='%s' AND server_key='%s' AND state IN ('spectating','queued','waiting','in_server','matched')",
        token, serverKey);
    SQL_ThreadQuery(g_rankedTuple, "OnArenaQueueUpdated", query, data, 1);
    client_print(id, print_chat, "[擂台] 正在登记排队，比赛结束后按顺序上场。");
    return PLUGIN_HANDLED;
}

public OnArenaQueueUpdated(failstate, handle, error[], errnum, data[], size)
{
    new id = data[0];
    if(failstate != TQUERY_SUCCESS)
    {
        if(is_user_connected(id)) client_print(id, print_chat, "[擂台] 排队登记失败，请稍后再试。");
        return PLUGIN_HANDLED;
    }
    if(is_user_connected(id))
    {
        if(SQL_AffectedRows(handle) == 0) client_print(id, print_chat, "[擂台] 你已经在排队名单里了。");
        else client_print(id, print_chat, "[擂台] 已加入排队，等待当前比赛结束。");
    }
    return PLUGIN_HANDLED;
}

// 擂台准备：排队玩家确认已准备好，平台按 ready 顺序补位
public CommandArenaReady(id)
{
    if(!is_user_connected(id) || Is_Bot(id)) return PLUGIN_HANDLED;
    if(g_rankedTeam[id] > 0)
    {
        client_print(id, print_chat, "[擂台] 你正在比赛，不需要再准备。");
        return PLUGIN_HANDLED;
    }

    new token[64], serverKey[48];
    get_user_info(id, "_platform_token", token, charsmax(token));
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if(token[0] == 0 || serverKey[0] == 0)
    {
        client_print(id, print_chat, "[擂台] 还没有完成平台身份校验，请从平台重新进入服务器。");
        return PLUGIN_HANDLED;
    }

    new query[420], data[1];
    data[0] = id;
    formatex(query, charsmax(query),
        "UPDATE arena_tickets SET ready=1, state='queued' WHERE token='%s' AND server_key='%s' AND state IN ('queued','spectating','matched')",
        token, serverKey);
    SQL_ThreadQuery(g_rankedTuple, "OnArenaReadyUpdated", query, data, 1);
    client_print(id, print_chat, "[擂台] 已确认准备，排到你时平台会提示进场。");
    return PLUGIN_HANDLED;
}

public OnArenaReadyUpdated(failstate, handle, error[], errnum, data[], size)
{
    new id = data[0];
    if(failstate != TQUERY_SUCCESS && is_user_connected(id))
        client_print(id, print_chat, "[擂台] 准备状态提交失败，请稍后再试。");
    return PLUGIN_HANDLED;
}

// 擂台离开：观战/排队玩家回大厅，参赛者比赛中不能直接离开
public CommandArenaLeave(id)
{
    if(!is_user_connected(id) || Is_Bot(id)) return PLUGIN_HANDLED;

    if(g_rankedTeam[id] > 0)
    {
        client_print(id, print_chat, "[擂台] 比赛进行中不能离开，按 Esc 退出会被判负结算。");
        return PLUGIN_HANDLED;
    }

    new token[64], serverKey[48];
    get_user_info(id, "_platform_token", token, charsmax(token));
    get_pcvar_string(g_pcRankedServerKey, serverKey, charsmax(serverKey));
    if(token[0] != 0 && serverKey[0] != 0)
    {
        new query[380], data[1];
        data[0] = id;
        formatex(query, charsmax(query),
            "UPDATE arena_tickets SET state='closed' WHERE token='%s' AND server_key='%s' ",
            token, serverKey);
        SQL_ThreadQuery(g_rankedTuple, "OnArenaLeaveUpdated", query, data, 1);
    }

    client_print(id, print_chat, "[擂台] 正在返回大厅，随时可以再从平台进入。");
    client_cmd(id, "disconnect");
    return PLUGIN_HANDLED;
}

public OnArenaLeaveUpdated(failstate, handle, error[], errnum, data[], size)
{
    return PLUGIN_HANDLED;
}

//处理玩家投降函数
public ezSpectate(id)
{
    if(!g_iBattle || g_iWarrior[id] )return;

    forceSpectator(id);

    resetAll();
}

//强制处理玩家为观战模式函数
public forceSpectator(id)
{
    if(!is_user_connected(id))return;

    new team = entity_get_int(id,EV_INT_team);

    if(Is_Bot(id))
    {
        KickBot(id);
    }

    if(team>0)
    {
        
        client_cmd(id,"spectate");

        set_task(1.0,"forceSpectator",id);
    }

    ResetScored(id,0,0);
}

public event_deathmsg()
{   
    new attack=read_data(1);
    new victim=read_data(2);

    // 约战独立计数器：部分 ESF 模式不会把击杀写入引擎 frags，不能依赖 get_user_frags。
    if(g_challengeActive && !g_challengeSettled)
    {
        if(victim > 0 && victim <= get_maxplayers() && g_challengeTeam[victim] != 0)
        {
            g_challengeDeaths[victim]++;
            g_challengeTotalDeaths[victim]++;
        }
        if(attack > 0 && attack != victim && attack <= get_maxplayers() && g_challengeTeam[attack] != 0)
        {
            g_challengeKills[attack]++;
            g_challengeTotalKills[attack]++;
        }
        if(g_challengeKnown > 0)
            checkChallengeFinish();
    }

    // 约战不进 legacy 的 BattleLimt 强制观战/减员逻辑，否则会污染约战结算人数。
    // 排位仍沿用 legacy 淘汰（g_iWarrior）作为 checkRankedFinish 的胜负依据。
    if(g_challengeActive) return;

    // g_iWarrior[victim]=false;

    if(g_iWarrior[victim] && g_iBattle)return;

    // client_print(victim,print_chat,"g_iWarrior=%d",g_iWarrior[victim]);

    new Efrags=get_user_frags(victim);
    new Gfrags=get_user_frags(attack);
    new death=get_user_deaths(victim);

    if(!attack || attack==victim)
    {
        new name[32];
        pev(victim,pev_netname,name,31);
        ResetScored(victim,++Efrags,++death);
        client_print(0,print_chat,"惩罚通告 : [ %s ] 玩家自杀，死亡数 +1 !",name);
    }

    death++;

    if(Gfrags >=get_cvar_num("BattleLimt") || death>=get_cvar_num("BattleLimt"))
    {
        // Write_SystemData(victim,frags,death);
        g_iWarrior[victim]=true;
        forceSpectator(victim);

        --g_SpawnCount;
        PlayLoser(victim);

        client_print(0,print_chat,"[ 服务器通告 ] : 目前规则为杀:%d人,玩家需要更改可输入/vote投票",get_cvar_num("BattleLimt"));
        //set_task(10.0,"Reset_SystemData",victim);
    }

    set_task(0.5,"MyFunctionSpawn",victim,_,_,"a",2);
}

/*************自用功能函数******************/

public DisPlayBattle(id)
{
    if(g_iBattle==false)return;

    new iMusic = random_num( 0, 9 );

    PlaySound(0,"battleplug/0.wav");

    new szMusic[68];
    format(szMusic,67,"battleplug/music%d.mp3",iMusic);

    PlayMusic( 0, szMusic );

    MessageCenter(0,{255,255,0},"Battle Start",5.0)
}

// public DisplayDmg(victim)
// {
// 	new attacker=get_user_attacker(victim);

// 	if(!attacker)return;

// 	new Damage
// 	Damage = pev( attacker, pev_dmg_take )

// 	if(Damage > 0 && !esf_get_advancedmelee(attacker))
// 	{
// 		showDmg(attacker,Damage);
// 	}
// }

// public showDmg(id,Dmg)
// {
// 	message_begin(MSG_ONE_UNRELIABLE,121,_,id);
// 	write_byte(3);
// 	write_byte(Dmg);
// 	message_end();
// }

public SetSpawn(id)
{
    if (!is_user_connected(id) || is_user_alive(id) || get_user_team(id)==3)
        return;
    
    // 给予玩家死亡等待复活状态并且思考
    set_pev(id, pev_deadflag, DEAD_RESPAWNABLE)
    dllfunc(DLLFunc_Think, id)
    
    //检测玩家是否给予等待复活的状态.
    if (pev(id, pev_deadflag) == DEAD_RESPAWNABLE)
    {
        dllfunc(DLLFunc_Spawn, id);
    }
}

public MyFunctionSpawn(id)
{
    if(is_user_alive(id))return;

    client_cmd(id, "+attack2;wait;-attack2");
}

public ResetScored(id,frags,deaths)
{
    // 75 = ScoreInfo
    message_begin(MSG_ALL,75);
    write_byte(id);
    write_short(frags);
    write_short(deaths);
    write_short(0);//ping
    write_short(0);//class
    write_short(Get_Team(id));
    message_end();

    set_user_frags(id,frags);
    set_pdata_int(id,604,deaths);
}

public ResetS(id)
{
    set_pev(id,pev_frags,0);
    set_pdata_int(id,604,0);

    message_begin(MSG_ALL,75);
    write_byte(id);
    write_short(0);
    write_short(0);
    write_short(0);
    write_short(0);
    write_short(Get_Team(id));
    message_end();
}

// public ResetScreenFade(Duration,HoldTime,Flags,ColorR,ColorG,ColorB,Alpha)
// {
// 	message_begin(MSG_ALL,get_user_msgid("ScreenFade"));
// 	write_short(0);
// 	write_short(0);
// 	write_short(0x0000);
// 	write_byte(1);
// 	write_byte(2);
// 	write_byte(3);
// 	write_byte(0);
// 	message_end();

// 	return	PLUGIN_CONTINUE;
// }

public set_kill(id)
{
    user_silentkill(id);
}

public KickBot(id)
{
    if(!is_user_connected(id))return;

    server_cmd("kick #%d",get_user_userid(id));
}

public resetall(id)
{
    g_iBattle=false;
    
    for(new j=1;j<=get_maxplayers();j++)
    {
        g_iWarrior[j]=false;
    }

    client_print(id,print_chat,"重置");
}

//debug
public seekstatus(id)
{
    client_print(id,print_chat,"g_ibattle的状态:%d",g_iBattle);
    client_print(id,print_chat,"g_iWarrior的状态:%d",g_iWarrior[id]);
    client_print(id,print_chat,"g_goodIndex的索引号:%d",GoodIndex);
    client_print(id,print_chat,"g_EvilIndex的索引号:%d",EvilIndex);
}

//debug
public seekData(id)
{
    // UTIL_SetMaxHealth(id,1);

    message_begin(MSG_ALL,75);
    write_byte(id);
    write_short(4);
    write_short(6);
    write_short(0);
    write_short(0);
    write_short(Get_Team(id));
    message_end();

    // entity_set_int( id, EV_FL_frags, 3);
    set_pdata_int(id,356,4);
    set_pdata_int(id,604,6);

    new a,b;
    a = get_user_frags(id)
    b = get_user_deaths(id);

    client_print(id,print_chat,"kill:%d  | death : %d",a,b);

}

public Three()
	PlaySound( 0, "battleplug/3.wav" );

public Two()
	PlaySound( 0, "battleplug/2.wav" );

public One()
	PlaySound( 0, "battleplug/1.wav" );


stock KickPlayer(Index, const code[] = "LEGACY_ABUSE")
{
    if(!is_user_connected(Index))return ;
    log_amx("[ESF-CHALLENGE] kick code=%s id=%d reason=legacy_abuse", code, Index);
    // 踢人原因统一带错误码，便于平台/日志定位；默认沿用 legacy 滥用码。
    server_cmd("kick #%d ^"%s: 违反服务器规则^"", get_user_userid(Index), code);
}

stock Get_Team(Index)
{
    new szTeamName[2];
    
    get_user_team(Index,szTeamName,1);

    switch(szTeamName[0])
    {
        case 'G':return 1;//good
        case 'E':return 2;//evil
    }

    return 0;
}

stock Is_Bot(Index)
{
    return (entity_get_int(Index,EV_INT_flags)  &  FL_FAKECLIENT ) ?   true  :  false;
}

stock IS_PL(Index)
{
    return (get_pdata_int(Index,460) >= MAXPL) ? true : false;
}

stock PlayLoser(Index)
{
    new iMusic = random_num(1,4),szMusic[68];
    format(szMusic,67,"battleplug/lose%d.mp3",iMusic);
    PlayMusic(Index,szMusic);
}

stock MessageCenter( id, Color[ 3 ], const Message[], Float:Duration = 2.0 )
{
	set_hudmessage( Color[ 0 ], Color[ 1 ], Color[ 2 ], -1.0, 0.35, 0, 0.0, Duration, 0.0, 1.0, -1 );
	show_hudmessage( id, Message );
}

stock Message( id, Color[ 3 ], const Message[], Float:Duration = 3.0 )
{
	set_hudmessage( Color[ 0 ], Color[ 1 ], Color[ 2 ], 0.15, 0.65, 1, 6.0, Duration, 0.5, 2.0, 114 );
	show_hudmessage( id, Message );
}

stock PlayMusic(id, const sound[] )
{
    client_cmd( id, "mp3 play sound/%s", sound);
}

stock StopMusic(id)
{
    client_cmd(id, "mp3 stop");
}

stock PlaySound(id,const sound[])
{
    client_cmd(id,"spk sound/%s",sound);
}

stock UTIL_SetMaxHealth( id, health )
{
	set_pev( id, pev_health, float( health ) );
	
	message_begin( MSG_ONE_UNRELIABLE, 67, _, id );
	write_byte( health );
	message_end( );
}

stock SetclientPL(id,powerLevel)
{
    set_pdata_int( id, 460,  powerLevel, 5 );
    set_pdata_int( id, 461,  powerLevel, 5 );
}

/** 2v2 无平台身份时的兜底胜负：一方全灭即结束 */
bool:checkTeamWinner()
{
    if(g_autoTeamSize != 2 || !g_iBattle) return false;

    new goodAlive = 0, evilAlive = 0;
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(!is_user_connected(i) || g_iWarrior[i]) continue;
        new team = Get_Team(i);
        if(team == 1) goodAlive++;
        else if(team == 2) evilAlive++;
    }

    if(goodAlive > 0 && evilAlive > 0) return false;
    if(goodAlive == 0 && evilAlive == 0) return false;

    new winnerName[8];
    copy(winnerName, charsmax(winnerName), (goodAlive > 0) ? "Good" : "Evil");
    new msg[64];
    formatex(msg, charsmax(msg), "[ 2v2 结束 ] 获胜方: %s", winnerName);
    MessageCenter(0, {0,255,0}, msg, 8.0);
    client_print(0, print_chat, "[ 2v2 ] 比赛结束，%s 队获胜", winnerName);
    return true;
}

stock checkWinner()
{
    new playerCount = 0;    new iWinner = 0 ;
    new i = 1;


    while( i <= get_maxplayers())
    {
        if(!is_user_connected( i ) )continue;
		
        if(Get_Team( i ) > 0 && g_iWarrior[ i ] == false)
        {
            iWinner = i;
            playerCount++; 
        }

    	if( playerCount > 0 )
			break;
        i++;
    }

    if(iWinner != 0 )
    {
        new szName[50];
        get_user_name(iWinner,szName,49);
        
        new szmsg[150];
        format(szmsg,149,"[ WINNER : %s ]",szName);

        PlayMusic(iWinner,"battleplug/win.mp3");

        MessageCenter(0,{0,255,0},szmsg,10.0);

        ResetScored(iWinner,0,0);
    }
}

stock SetPlayerFrozen(const id, status )
{
	new UserFlags = entity_get_int( id, EV_INT_flags );

	set_pdata_int( id , 301, status, -89 );
	set_pdata_int( id, 218, status, 4);

	entity_set_int(id, EV_INT_flags, status? (UserFlags | FL_FROZEN):(UserFlags & ~FL_FROZEN));
}

//修正ip地址,去掉端口号
stock GetIpCh(index,Ip[],const size, flag)
{
    if(strlen(Ip)==0) {flag=1;return Ip;}

    new line = 0;
    new End[16];

    while(line<size && Ip[line]!=':' )
    {
        End[line]=Ip[line];

        line++;
    }

    copy(Ip,line,End);

    return Ip;
}

//检测注册状态有效密码
stock bool:is_valid_password(const password[])
{

/*    new len = strlen(password);
    if(len < 6 || len > 16) return false;

    new has_alpha, has_digit;
    for(new i=0; i<len; i++) 
    {
        if(isalpha(password[i])) has_alpha = 1;
        if(isdigit(password[i])) has_digit = 1;
    }
    
    return (has_alpha && has_digit);
*/

    // 正则表达式规则：
    // 1. 必须包含至少一个字母（大小写均可）
    // 2. 必须包含至少一个特殊符号（!@#$%^&*）
    // 3. 总长度6-16位
    new pattern[] = "[A-Za-z0-9]{6,15}";
    
    // 使用 regex_match_simple 直接匹配
    new result = regex_match_simple(
        password,       // 待检查的密码
        pattern,        // 正则表达式模式
        PCRE_CASELESS,  // 忽略大小写（可选）
        _,              // 错误消息缓冲区（不需要）
        0,              // 缓冲区长度
        _               // 错误码（不需要）
    );
    
    return (result > 0) ? true : false;

}

build_menu()
{
    menu_additem(g_menu,"yes","1");
    menu_additem(g_menu,"no","2");
    menu_setprop(g_menu,MPROP_PERPAGE,0);
}

//监控比赛开始的状态
UpData()
{
    // 约战不在这里提前判定/强制观战，胜负与淘汰由约战结算路径处理；排位保持原逻辑。
    if(g_challengeActive) return;

    new GoodPlayerCount=0,
        EvilPlayerCount=0;

    // 2v2：双方各保留前两名参战，其余全部观战
    if(g_autoTeamSize == 2)
    {
        GoodIndex = 0;
        EvilIndex = 0;
        for(new k = 1 ; k <= get_maxplayers() ; k++)
        {
            if(!is_user_connected(k)) continue;
            new team = Get_Team(k);
            if(team == 1 && GoodPlayerCount < 2)
            {
                GoodPlayerCount++;
                g_iWarrior[k] = false;
                if(GoodIndex == 0) GoodIndex = k;
            }
            else if(team == 2 && EvilPlayerCount < 2)
            {
                EvilPlayerCount++;
                g_iWarrior[k] = false;
                if(EvilIndex == 0) EvilIndex = k;
            }
            else
            {
                g_iWarrior[k] = true;
            }
        }
        return;
    }

    for(new k = 1 ; k <= get_maxplayers() ; k++)
    {
        if(!is_user_alive(k) && !is_user_connected(k))continue;

        if(GoodIndex!=0 && EvilIndex!=0 || GoodPlayerCount>1 || EvilPlayerCount>1 )break;
        
        if(Get_Team(k)==1)
        {
            if(GoodPlayerCount==0)
                {
                    GoodIndex=k;
                    GoodPlayerCount++
                }
            else
                {
                    EvilIndex=k;
                    EvilPlayerCount++;
                }
        }
        else if(Get_Team(k)==2)
        {
            if(EvilPlayerCount==0)
                {
                    EvilIndex=k;
                    EvilPlayerCount++
                }
            else
                {
                    GoodIndex=k;
                    GoodPlayerCount++;
                }
        }
    }

    if(get_user_deaths(GoodIndex)>= get_cvar_num("BattleLimt") || get_user_deaths(EvilIndex)>= get_cvar_num("BattleLimt") || 
       get_user_frags(GoodIndex) >= get_cvar_num("BattleLimt") || get_user_frags(EvilIndex) >= get_cvar_num("BattleLimt"))return;

    if(GoodPlayerCount==1 && EvilPlayerCount==1)
    {
        g_iWarrior[GoodIndex]=false;
        g_iWarrior[EvilIndex]=false;
    }
    
    for (new h = 1; h <= get_maxplayers(); h++)
    {
        if (h != GoodIndex && h != EvilIndex )
        {
            g_iWarrior[h] = true;
        }
    }
}

InitilizeBattleStart()
{
    BattleFlag=1;

    for(new i =1 ; i <= get_maxplayers() ; i++)
    {   
        if( !is_user_connected( i ))continue;

        if( g_iWarrior[ i ] == true)continue;

        ResetScored(i,0,0);
        StopMusic(i);
        g_lastActivity[i] = halflife_time();
        g_afkWarned[i] = false;
        g_afkMarked[i] = false;
    }
  
    set_task(1.5,"Three",TASK_SERVER);
    set_task(2.5,"Two",TASK_SERVER);
    set_task(3.5,"One",  TASK_SERVER);
    set_task(4.5,"DisPlayBattle",TASK_SERVER);

    client_print(0,print_chat,"[ 认输 ] 公屏敲出ez即可!"); 

    client_print(0,print_chat,"比赛正式开始!"); 

    // 重新识别平台排位队伍（支持连续开下一场）
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(is_user_connected(i))
            set_task(2.0, "taskRankedIdentify", TASK_RANKED + i);
    }
}

Is_SameData(frags,deaths,name[])
{
    new DataFrags,DataDeaths;
    new parseData[128],parseName[64],parseFrags[8],parseDeaths[8],txtlen;

    new Fname[64];
    format(Fname,63,"%s",name);

    new fsize=file_size(file,1);

    new line=0;

    while(line<=fsize)
    {
        read_file(file,line,parseData,127,txtlen);
        parse(parseData,parseName,63);
        if(equal(Fname,parseName))
        {
            DataFrags =str_to_num(parseFrags);
            DataDeaths=str_to_num(parseDeaths);
            
            if(frags==DataFrags && deaths==DataDeaths)
            {
                return 1;
            }
        }
        line++;
    }

    return 0;
}

resetAll()
{
    // 开赛前 quorum 弃权也可能需要 reset（此时 BattleFlag 仍为 0）。
    if(BattleFlag==0 && !g_challengeActive)return;

    new bool:wasChallenge = g_challengeActive;
    new bool:wasArena = g_arenaMatch;
    // 平台参与（约战/擂台/人数齐的排位/开赛前弃权）才需要回平台；
    // 混合局（排位人数不齐）与纯非平台对局都留在服务器继续打。
    new rankedNeed = (g_autoTeamSize > 0) ? g_autoTeamSize * 2 : 2;
    new bool:wasRanked = (g_rankedMatchId != 0 && g_rankedKnown >= rankedNeed);
    new bool:wasPlatform = (wasChallenge || wasRanked || g_challengeRoomId != 0);

    GoodIndex=0;
    EvilIndex=0;
    BattleFlag=0;
    g_autoTeamSize=0;
    g_rankedMatchId=0;
    g_arenaMatch=false;
    g_rankedKnown=0;
    g_rankedSeenA=0;
    g_rankedSeenB=0;
    g_rankedSettled=false;
    for(new i = 1; i <= get_maxplayers(); i++) {
        g_rankedTeam[i]=0;
        g_rankedUserId[i]=0;
        g_platformDesiredTeam[i]=0;
        g_teamAssignFailed[i]=false;
        remove_task(TASK_TEAM_ASSIGN + i);
        remove_task(TASK_TEAM_VERIFY + i);
    }
    g_teamStartDeferTries = 0;
    remove_task(TASK_TEAM_START_DEFER);

    remove_task(TASK_CHALLENGE_TIMEOUT);
    g_challengeRemaining = 0;
    g_challengeActive = false;
    g_challengeRoomId = 0;
    g_challengeKnown = 0;
    g_challengeSettled = false;
    g_challengeSlots = 0;
    g_challengeExpected = 0;
    g_challengeStartArmed = false;
    g_challengeForfeitPending = false;
    g_challengeForfeitTeam = 0;
    g_challengeForfeitReason[0] = 0;
    g_challengeQuorumArmed = false;
    g_challengeStatsTries = 0;
    g_challengeSettleTries = 0;
    g_challengeStatsQuery[0] = 0;
    g_challengeSettleQuery[0] = 0;
    g_challengeRoundNo = 0;
    g_challengeBestOf = 3;
    g_challengeWinsA = 0;
    g_challengeWinsB = 0;
    g_challengeRoundBusy = false;
    g_challengeRoundTries = 0;
    g_challengeRoundQuery[0] = 0;
    remove_task(TASK_CHALLENGE_ROUND);
    remove_task(TASK_CHALLENGE_PARTIAL);
    remove_task(TASK_CHALLENGE_FORFEIT);
    remove_task(TASK_CHALLENGE_QUORUM);
    remove_task(TASK_CHALLENGE_STATS);
    remove_task(TASK_CHALLENGE_SETTLE);
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        g_challengeTeam[i] = 0;
        g_challengeUserId[i] = 0;
        g_challengeBaseKills[i] = 0;
        g_challengeBaseDeaths[i] = 0;
        g_challengeKills[i] = 0;
        g_challengeDeaths[i] = 0;
        g_challengeTotalKills[i] = 0;
        g_challengeTotalDeaths[i] = 0;
        g_challengeName[i][0] = 0;
        g_platformDesiredTeam[i] = 0;
        g_teamAssigning[i] = false;
        g_teamAssignFailed[i] = false;
        g_teamAssignTries[i] = 0;
        remove_task(TASK_TEAM_ASSIGN + i);
        remove_task(TASK_TEAM_VERIFY + i);
        remove_task(TASK_CHALLENGE_SPECTATE + i);
        remove_task(TASK_RANKED_RETRY + i);
        g_rankedRetry[i] = 0;
    }
    remove_task(TASK_TEAM_START_DEFER);

    g_iBattle     = false;
    g_BattleState = false;

    for(new i=1;i<=get_maxplayers();i++)
    {
        g_iWarrior[i]=false;
        g_afkWarned[i]=false;
        g_afkMarked[i]=false;
        g_lastActivity[i]=halflife_time();
        // StopMusic(i);
    }

    client_print(0,print_chat,"比赛结束!");

    // 只有平台参与的对局才回平台（约战必回，其余看 battle_quit_enable）；
    // 纯非平台对局留在服务器，玩家可以重新选人继续下一场。
    if(!wasArena && wasPlatform && (get_pcvar_num(g_pcQuitEnable) || wasChallenge))
    {
        set_task(get_pcvar_float(g_pcQuitDelay), "taskQuitToPlatform", TASK_QUIT);
    }
    else if(!wasArena && !wasPlatform)
    {
        client_print(0, print_chat, "[比赛] 本场结束，可重新选择人物继续下一场。");
    }
    else if(wasArena)
    {
        // 擂台不断线：给仍在服务器里的玩家重新挂上识别任务，平台下一次建房后自动进场。
        for(new i = 1; i <= get_maxplayers(); i++)
        {
            if(!is_user_connected(i) || Is_Bot(i)) continue;
            g_rankedRetry[i] = 0;
            set_task(20.0, "taskRankedRetry", TASK_RANKED_RETRY + i, _, _, "b");
        }
        client_print(0, print_chat, "[擂台] 本场结束；胜者已自动排队，败者输入 /q 继续挑战，Esc 可回大厅。");
    }

    // 约战/投票改过的人头数在这里还原：下一场回到默认 1v1、10 头。
    set_cvar_num("BattleLimt", 10);
}

public taskQuitToPlatform()
{
    new kicked = 0;
    new kept = 0;
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(!is_user_connected(i) || Is_Bot(i)) continue;

        // 观战者不是参赛者：比赛结束后留在服务器，自己决定何时按 Esc 回平台。
        // 这样观战不会被强制踢出，也能在赛后马上准备下一场。
        if(isPlatformSpectator(i))
        {
            kept++;
            client_print(i, print_chat, "[平台] 比赛结束，观战可继续；按 Esc 退出游戏即可回平台准备下一场。");
            continue;
        }

        client_cmd(i, "disconnect");
        kicked++;
    }
    log_amx("[Ranked] disconnect game after match end (players=%d spectators_kept=%d)", kicked, kept);
}

autoPlayerStart()
{
    // 平台约战房间由识别/满员逻辑开赛，禁止 legacy 自动凑人提前开。
    if (g_challengeRoomId) return;

    g_SpawnCount = 0;

    new goodCount = 0, evilCount = 0;
    for(new i = 1 ; i <= get_maxplayers() ; i++)
    {
        if(!is_user_connected(i)) continue;
        new team = Get_Team(i);
        if(team == 1) goodCount++;
        else if(team == 2) evilCount++;
        if(team > 0) g_SpawnCount++;
    }

    // 自动检测：双方人数相等且各 1-2 人时开赛；1 人=单排，2 人=2v2
    if(BattleFlag == 0 && goodCount == evilCount && goodCount >= 1 && goodCount <= 2)
    {
        g_autoTeamSize = goodCount;
        g_iBattle = true;
        g_BattleState = true;
        InitilizeBattleStart();
        for(new i = 1; i <= get_maxplayers(); i++)
        {
            if(is_user_connected(i) && !Is_Bot(i))
                set_task(1.5, "taskChallengeIdentify", TASK_CHALLENGE + i);
        }
    }
}

// 平台约战 HUD：单条 DHUD（channel 4，x=-1.0 居中），两行：比分 + ASCII 规则
public showIconDisplay(id)
{
    if(g_challengeActive && !g_challengeSettled && g_challengeRoomId > 0)
    {
        new slots = (g_challengeSlots > 1) ? 2 : 1;
        new nameA[2][32], nameB[2][32];
        new countA = 0, countB = 0, scoreA = 0, scoreB = 0;
        for(new i = 1; i <= get_maxplayers(); i++)
        {
            if(!is_user_connected(i) || g_challengeTeam[i] == 0) continue;
            new amount = equal(g_challengeVictory, "deaths") ? g_challengeDeaths[i] : g_challengeKills[i];
            if(g_challengeTeam[i] == 1)
            {
                scoreA += amount;
                if(countA < slots) { copy(nameA[countA], 31, g_challengeName[i]); countA++; }
            }
            else
            {
                scoreB += amount;
                if(countB < slots) { copy(nameB[countB], 31, g_challengeName[i]); countB++; }
            }
        }

        new line[512], rule[8];
        copy(rule, charsmax(rule), equal(g_challengeVictory, "deaths") ? "DEATHS" : "KILLS");
        if(slots > 1)
            format(line, charsmax(line), "%s + %s    %d : %d    %s + %s^nFIRST TO %d %s",
                countA > 0 ? nameA[0] : "-", countA > 1 ? nameA[1] : "-",
                scoreA, scoreB,
                countB > 0 ? nameB[0] : "-", countB > 1 ? nameB[1] : "-",
                g_challengeLimit, rule);
        else
            format(line, charsmax(line), "%s    %d : %d    %s^nFIRST TO %d %s",
                countA > 0 ? nameA[0] : "-", scoreA, scoreB,
                countB > 0 ? nameB[0] : "-", g_challengeLimit, rule);

        // channel 4 + x=-1.0：单条居中，避免三条 DHUD 相互覆盖/错位；观战者不显示。
        for(new i = 1; i <= get_maxplayers(); i++)
        {
            if(!is_user_connected(i) || g_challengeTeam[i] == 0 || g_iWarrior[i]) continue;
            set_hudmessage(133, 166, 255, -1.0, 0.02, 0, 0.0, 5.0, 0.0, 0.0, 4);
            show_dhudmessage(i, "%s", line);
        }
        return;
    }

    showLegacyIconDisplay();
}

// legacy（非约战）比分 HUD：保持原战斗显示，单行居中，不做空格补位
stock showLegacyIconDisplay()
{
    if(!g_iBattle || GoodIndex == 0 || EvilIndex == 0) return;

    new goodNames[128], evilNames[128], gScore = 0, eScore = 0, name[32], line[512];
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(!is_user_connected(i) || g_iWarrior[i]) continue;
        get_user_name(i, name, charsmax(name));
        if(Get_Team(i) == 1)
        {
            gScore += get_user_frags(i);
            if(goodNames[0] != 0) add(goodNames, charsmax(goodNames), " + ");
            add(goodNames, charsmax(goodNames), name);
        }
        else if(Get_Team(i) == 2)
        {
            eScore += get_user_frags(i);
            if(evilNames[0] != 0) add(evilNames, charsmax(evilNames), " + ");
            add(evilNames, charsmax(evilNames), name);
        }
    }
    if(goodNames[0] == 0 || evilNames[0] == 0) return;

    format(line, charsmax(line), "[ %s ]  %d : %d  [ %s ]", goodNames, gScore, eScore, evilNames);
    for(new i = 1; i <= get_maxplayers(); i++)
    {
        if(!is_user_connected(i)) continue;
        set_hudmessage(133, 166, 255, -1.0, 0.02, 0, 0.0, 3.0, 0.0, 0.0, 4);
        show_dhudmessage(i, "%s", line);
    }
}

stock ResetPlayerStats(id)
{
    // 重置注册和登录状态
    g_PlayerStats[id][PS_IS_REGISTERED] = false;
    g_PlayerStats[id][PS_IS_LOGGED] = false;
    g_PlayerStats[id][PS_IS_CHANGEINFO] = false;
    
    // 重置战斗数据
    g_PlayerStats[id][PS_TOTAL_KILLS] = 0;
    g_PlayerStats[id][PS_TOTAL_DEATHS] = 0;
    g_PlayerStats[id][PS_WINS] = 0;
    g_PlayerStats[id][PS_LOSES] = 0;
}

public plugin_end()
{
    remove_task(TASK_TIMEREMAIN_LARGE);
    remove_task(TASK_SERVER);

    //释放数据库连接配置
    if(g_sqlTuple != Empty_Handle)
        SQL_FreeHandle(g_sqlTuple);
}


// ===== AFK detection (0.50) =====
stock bool:afkMatchActive()
{
    if (g_challengeActive && !g_challengeSettled) return true;
    if (g_rankedMatchId != 0 && !g_rankedSettled && g_rankedKnown > 0) return true;
    return false;
}

stock writeMatchEndFlag(const reason[])
{
    new fp = fopen("addons/amxmodx/logs/esf_match_end.flag", "wt");
    if (!fp) return;
    fprintf(fp, "reason=%s%stime=%d%s", reason, "^n", get_systime(), "^n");
    fclose(fp);
}

public taskMatchEndTick()
{
    if (g_matchEndLeft <= 0)
    {
        client_print(0, print_chat, "[平台] 正在退出游戏…");
        return;
    }
    client_print(0, print_chat, "[平台] 比赛已结束，%d 秒后自动退出游戏", g_matchEndLeft);
    g_matchEndLeft--;
    set_task(1.0, "taskMatchEndTick", TASK_MATCH_END_COUNT);
}

stock startMatchEndCountdown()
{
    if (g_matchEndLeft > 0) return;
    g_matchEndLeft = 10;
    set_task(1.0, "taskMatchEndTick", TASK_MATCH_END_COUNT);
}

public taskAfkTick()
{
    if (!afkMatchActive())
    {
        for (new i = 1; i <= get_maxplayers(); i++)
        {
            g_afkWarned[i] = false;
            g_afkMarked[i] = false;
            g_lastActivity[i] = halflife_time();
        }
        return;
    }
    new warnSec = get_cvar_num("esf_afk_warn");
    new limitSec = get_cvar_num("esf_afk_limit");
    new Float:now = halflife_time();
    for (new i = 1; i <= get_maxplayers(); i++)
    {
        if (!is_user_connected(i) || is_user_bot(i)) continue;
        if (g_challengeActive && g_challengeTeam[i] == 0) continue;
        if (!g_challengeActive && g_rankedTeam[i] == 0) continue;
        new Float:idle = now - g_lastActivity[i];
        if (idle >= float(limitSec))
        {
            markAfk(i);
        }
        else if (idle >= float(warnSec) && !g_afkWarned[i])
        {
            g_afkWarned[i] = true;
            new name[32];
            get_user_name(i, name, charsmax(name));
            client_print(0, print_chat, "[AFK] %s 已挂机 %d 秒，%d 秒后判负", name, warnSec, limitSec - warnSec);
            log_amx("[AFK] warn id=%d idle=%d", i, warnSec);
        }
    }
}

markAfk(id)
{
    if (g_afkMarked[id]) return;
    g_afkMarked[id] = true;

    new name[32];
    get_user_name(id, name, charsmax(name));
    log_amx("[AFK] marked id=%d name=%s", id, name);
    client_print(0, print_chat, "[AFK] %s 挂机超过限制，本局判对手获胜", name);
    writeMatchEndFlag("afk");

    if (g_rankedMatchId != 0 && g_rankedTeam[id] != 0 && !g_rankedSettled)
    {
        new winner = (g_rankedTeam[id] == 1) ? 'b' : 'a';
        new query[320];
        formatex(query, charsmax(query),
            "UPDATE ranked_match_players SET afk=1 WHERE match_id=%d AND user_id=%d",
            g_rankedMatchId, g_rankedUserId[id]);
        SQL_ThreadQuery(g_rankedTuple, "OnAfkMarked", query);
        g_pendingMatchId = g_rankedMatchId;
        formatex(g_pendingWinner, charsmax(g_pendingWinner), "%c", winner);
        g_pendingArmed = true;
        formatex(query, charsmax(query), "CALL settle_ranked_match(%d, '%c')", g_rankedMatchId, winner);
        SQL_ThreadQuery(g_rankedTuple, "OnRankedSettled", query);
        g_rankedSettled = true;
        log_amx("[AFK] ranked match=%d winner=%c", g_rankedMatchId, winner);
    }
    else if (g_challengeActive && !g_challengeSettled && g_challengeTeam[id] != 0)
    {
        g_challengeAfk[id] = true;
        new w[2];
        w[0] = (g_challengeTeam[id] == 1) ? 'b' : 'a';
        w[1] = 0;
        beginChallengeForfeit(w);
        log_amx("[AFK] challenge room=%d winner=%c", g_challengeRoomId, w[0]);
    }
    startMatchEndCountdown();
}

public plugin_init()
{
    register_plugin("FCX_BATTLE", "1.2.0-r16", "CLOUD / ESF Platform");

//--------------------START_PRE--------------------
    // 自动检测模式：沿用启动器/地图的 mp_gamemode（0=混战，2=组队），不再强制覆盖
//--------------------Event---------------------
    register_event("DeathMsg", "event_deathmsg", "a");
    register_event("ResetHUD","playerSpawn","be");

//---------------------FM-----------------------
    // register_forward(FM_ClientCommand,"blockCommand"); 
    register_forward(FM_PlayerPreThink,"PlayerPreThink");
    register_forward(FM_PlayerPostThink,"PlayerPostThink")

//---------------------MSG---------------------

    register_message(get_user_msgid("SayText"), "HookSayText");// 拦截系统 SayText 消息

//----------------Register_Cvar-----------------
    register_cvar("BattleLimt","10");
    register_cvar("esf_afk_warn","180");
    register_cvar("esf_afk_limit","300");
    set_task(5.0, "taskAfkTick", TASK_AFK_TICK, _, _, "b");

    g_pcRankedHost      = register_cvar("ranked_sql_host", "");
    g_pcRankedUser      = register_cvar("ranked_sql_user", "esf_amxx");
    g_pcRankedPass      = register_cvar("ranked_sql_pass", "");
    g_pcRankedDb        = register_cvar("ranked_sql_db", "esf_platform");
    g_pcRankedServerKey = register_cvar("ranked_server_key", "");
    g_pcQuitEnable      = register_cvar("battle_quit_enable", "1");
    g_pcQuitDelay       = register_cvar("battle_quit_delay", "5.0");
    g_pcPlatformLogin   = register_cvar("battle_platform_login", "1");
    set_task(2.0, "RankedInit");

//--------------------Menu----------------------
    register_menucmd(register_menuid("杀我是猪"),1023,"CheckMenuCmd");

    g_menu = menu_create("voteMenu","voteMenu_handle");

    register_clcmd("say /menu","DisplayMenu",ADMIN_CFG,"DICK");
    register_clcmd("say /vote ","functionMainVoteMenu",ADMIN_ALL,"Yun");
    register_clcmd("say /login ","functionMainLoginMenu",ADMIN_ALL,"Yun");

    register_clcmd("login_password", "HandleLoginPassword");
    register_clcmd("register_password", "HandleRegisterPassword");
    register_clcmd("confirm_password","HandleConfirmPassword");

    build_menu();
//----------------Clcmd function----------------
    register_clcmd("+powerup","Power_up_start");
    register_clcmd("-powerup","Power_up_end");
    register_clcmd("jointeam 1","hookJoint");
    register_clcmd("jointeam 2","hookJoint");
    register_clcmd("jointeam 5","hookJoint");

    register_clcmd("turbo","CheckSwitch")
    //register_clcmd("say","hook_say");
    register_clcmd("say ez","ezSpectate");
    register_clcmd("say /next","CommandNextMatch");
    register_clcmd("say /leave","CommandArenaLeave");
    register_clcmd("say /q","CommandArenaQueue");
    register_clcmd("say /ready","CommandArenaReady");
    //勾住say命令，防止玩家在比赛中使用say命令
    register_clcmd("say","onPlayerHookSay");

//--------------------Debug---------------------
    register_clcmd("say kill","set_kill");
    register_clcmd("say reset","resetall");
    register_clcmd("say stats","seekstatus");
    register_clcmd("say data","seekData");
    register_clcmd("say scoard","ResetS")

//----------------------------------------------
    // spec_mode NOT blocked: platform spectators need it to switch camera modes
    // register_concmd("change_class","hookClass");

    set_task(1.0,"showIconDisplay",TASK_TIMEREMAIN_LARGE,"",0,"b");

//---------------------SQL----------------------
    set_task(1.0, "DelayedSQLInit");
}

