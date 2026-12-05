/* 页面：频道 / 私聊（ChatPanel.jsx、DmPage.jsx）与登录 / 注册（LoginPage.jsx、RegisterPage.jsx） */

PAGES.channel = function () {
  const info =
    '<aside class="chat-info">' +
      '<div style="font-size:var(--fs-base);font-weight:600"># 大厅频道</div>' +
      '<div class="sub" style="font-size:var(--fs-sm);color:var(--ink-3);margin-bottom:12px">全服玩家实时聊天</div>' +
      kvList(CHANNEL_INFO) +
      '<h3>快捷指令</h3>' +
      '<div class="stack">' + CHANNEL_CMDS.map(function (c) {
        return '<div style="display:flex;gap:8px;font-size:var(--fs-sm)"><code style="color:var(--amber)">' + c[0] +
          '</code><span style="color:var(--ink-2)">' + c[1] + '</span></div>';
      }).join('') + '</div>' +
      '<div class="sub" style="margin-top:16px;font-size:var(--fs-micro);color:var(--ink-3)">私聊请点右侧成员头像 →「发私聊」</div>' +
    '</aside>';
  const welcome =
    '<div class="chat-welcome"><b># 欢迎来到大厅频道</b>' +
    '<p>全服玩家实时聊天。组队、约战、反馈问题都可以在这里发，进服遇到问题优先带截图。</p>' +
    bullets(['保持友好', '禁止广告', '组队可发 IP']) + '</div>';

  return '<div class="chat-wrap is-info">' +
    '<div class="chat">' +
      '<div class="chat-tags">' + tag('全部', 'is-amber') +
        '<span class="note">公开频道只有一条，标签留给后续扩展</span></div>' +
      '<div class="chat-body">' + welcome + MSGS.map(chatMsg).join('') + '</div>' +
      '<div class="chat-input"><input class="field" placeholder="说点什么…">' +
        btn(icon('play', 12), 'btn--primary is-sm', 'data-tour="chat-send" aria-label="发送"') + '</div>' +
    '</div>' + info + '</div>';
};

PAGES.dm = function () {
  const side = '<aside class="chat-side"><h3>会话 · 3</h3>' + DM.map(function (d, i) {
    return '<div class="conv' + (i === 0 ? ' is-active' : '') + '"' + (i === 0 ? ' data-tour="dm-conv"' : '') + '>' +
      avatar(d.a, 'is-sm') + '<div class="t"><b>' + d.who + '</b><span>' + d.body + '</span></div>' +
      (d.unread ? '<span class="rail-badge num" style="position:static">' + d.unread + '</span>' : '') + '</div>';
  }).join('') + '</aside>';

  return '<div class="chat-wrap">' + side +
    '<div class="chat">' +
      '<div class="chat-head">' + avatar('🥋') + '<b>yun</b>' + tag('管理员') + tag('私密') +
        '<span class="sub" style="font-size:var(--fs-sm);color:var(--ink-3)">只有你和对方能看到</span>' +
        '<span class="spacer"></span>' + btn('返回大厅', 'btn--quiet is-sm', 'data-nav="lobby"') +
        iconBtn('more', '更多', false) + '</div>' +
      '<div class="chat-body">' + DM_MSGS.map(chatMsg).join('') + '</div>' +
      '<div class="typing">对方正在输入…</div>' +
      '<div class="chat-input"><input class="field" placeholder="输入消息，Enter 发送，Shift+Enter 换行">' +
        btn('发送', 'btn--primary', '') + '</div>' +
    '</div></div>';
};

/* ---------------- 登录 / 注册：无外壳，满版舞台 ---------------- */
const AUTH = {};

AUTH.login = function () {
  return '<div class="login">' +
    '<div class="login-copy">' +
      '<div class="kicker">DRAGON BALL · ESF</div>' +
      '<h1>把对局<br>变成一段<em>旅程</em></h1>' +
      '<p>账号、服务器、连服凭证全部打通。<br>从平台启动，游戏里自动认领身份。</p>' +
      '<div class="login-points">' +
        '<span><i></i>一次性连服凭证，进服自动校验</span>' +
        '<span><i></i>实时服务器状态与延迟</span>' +
        '<span><i></i>在线时长与对局记录</span>' +
      '</div>' +
      '<div class="auth-caption"><span>POWERED BY ESF PLATFORM</span><i class="auth-caption-dot"></i>' +
      '<span>v' + APP_VERSION + '</span></div>' +
    '</div>' +
    '<div class="login-card">' +
      '<h2>登录平台</h2>' +
      '<p class="sub">使用你的 ESF 账号进入大厅</p>' +
      '<div class="form-row">' + field({ label: '账号', ph: '3~20 位字母 / 数字 / 下划线', value: 'tester' }) + '</div>' +
      '<div class="form-row"><label class="field-label">密码</label>' +
        '<div class="pw"><input class="field" type="password" placeholder="输入密码" value="··········">' +
        iconBtn('eye', '显示密码', false) + '</div></div>' +
      btn('进入大厅', 'btn--primary is-lg is-block', 'data-tour="auth-submit" data-nav="lobby"') +
      '<div style="margin-top:10px">' + btn('不登录，直接进游戏', 'btn--quiet is-block', '') + '</div>' +
      '<div class="foot">还没有账号？<a href="#" data-nav="register">立即注册</a> · <a href="#">忘记密码</a></div>' +
      '<div class="foot" style="margin-top:8px"><i class="dot"></i>平台服务在线</div>' +
    '</div>' +
  '</div>';
};

AUTH.register = function () {
  return '<div class="login">' +
    '<div class="login-copy">' +
      '<div class="kicker">JOIN THE PLATFORM</div>' +
      '<h1>三十秒<br>开<em>一局</em></h1>' +
      '<p>注册后即可查看在线房间、一键连服，<br>游戏内自动带上平台身份。</p>' +
      '<div class="login-points">' +
        '<span><i></i>昵称支持中文，游戏内显示</span>' +
        '<span><i></i>密码 bcrypt 加密存储</span>' +
        '<span><i></i>房间列表实时刷新</span>' +
      '</div>' +
      '<div class="auth-caption">POWERED BY ESF PLATFORM · DRAGON BALL · ONLINE</div>' +
    '</div>' +
    '<div class="login-card">' +
      '<h2>创建账号</h2>' +
      '<p class="sub">账号用于登录，昵称用于游戏内显示</p>' +
      '<div class="form-grid"><div>' + field({ label: '账号', ph: 'wo_shi_5' }) + '</div>' +
        '<div>' + field({ label: '游戏昵称', ph: '留空则用账号' }) + '</div></div>' +
      '<div class="sub" style="font-size:var(--fs-micro);color:var(--ink-3);margin:8px 0 14px">账号注册后不可修改；游戏昵称不能与已有玩家重复，每天可修改 1 次。</div>' +
      '<div class="form-grid"><div>' + field({ label: '密码', type: 'password', ph: '至少 10 位' }) + '</div>' +
        '<div>' + field({ label: '确认密码', type: 'password', ph: '再输一次' }) + '</div></div>' +
      '<div class="form-row">' + field({ label: '邀请码', ph: '本平台当前需要邀请码' }) + '</div>' +
      '<div class="sub" style="font-size:var(--fs-micro);color:var(--ink-3);margin-bottom:14px">密码至少 10 位，且包含小写字母、大写字母、数字、符号中的三类；不能包含账号名。</div>' +
      btn('创建账号', 'btn--primary is-lg is-block', 'data-tour="auth-submit" data-nav="lobby"') +
      '<div class="foot">已经有账号了？<a href="#" data-nav="login">返回登录</a></div>' +
    '</div>' +
  '</div>';
};
