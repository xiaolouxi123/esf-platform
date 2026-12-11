import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import GameDirCallout from './GameDirCallout';
import stageLogin from '../assets/stage-login.webp';
import coreMark from '../assets/mark-super.webp';
import { errorText } from '../lib/errorText';

/**
 * 找回密码 / 登录失败时，后端给的是业务事实（例如「该账号还没有绑定邮箱」、
 * 「验证码不正确」）。通用错误文案表会按状态码把它们换成「和当前状态冲突了」
 * 这类没有下一步的句子，玩家看完不知道该干嘛，所以这里优先保留中文业务文案，
 * 拿不到中文业务文案再退回通用文案。
 */
const businessText = (err, fallback = '操作没成功，请稍后再试') => {
  const raw = String(err?.message || '').trim();
  return /[\u4e00-\u9fa5]/.test(raw) && raw.length <= 60 ? raw : errorText(err, fallback);
};

/** 与 server/src/lib/password.js 一致：至少 10 位、至少三类字符。 */
const passwordClasses = (value) =>
  [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;

export default function LoginPage({ onLogin, onGoRegister, onGuest, backend, appInfo, notice }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [forgot, setForgot] = useState(null);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotInfo, setForgotInfo] = useState('');
  // 绑定邮箱（登录页自助）：账号+密码换临时 token，再复用服务端同一套发码/绑定接口
  const [bind, setBind] = useState(null);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState('');
  const [bindInfo, setBindInfo] = useState('');
  const [bindResendIn, setBindResendIn] = useState(0);
  // 重发冷却：发一次验证码后 60 秒内不能再点，避免把邮箱刷爆
  const [resendIn, setResendIn] = useState(0);
  const [two, setTwo] = useState(null);
  const passwordRef = useRef(null);
  const noticeLong = String(notice || '').length > 46;

  const openForgot = () => {
    setForgot({
      step: 1,
      account: username.trim(),
      code: '',
      token: '',
      password: '',
      confirm: '',
      mail: '',
    });
    setForgotError('');
    setForgotInfo('');
    setResendIn(0);
  };

  // 倒计时跑完就允许再发一次
  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  /** 验证码页上的「重新发送」：走同一个发码接口，不换流程 */
  const resendCode = async () => {
    if (forgotBusy || !forgot || resendIn > 0) return;
    const api = window.electronAPI?.auth;
    setForgotBusy(true);
    setForgotError('');
    try {
      const res = await api.forgotSend(String(forgot.account || '').trim());
      const data = res?.data || res || {};
      const mail = data.maskedEmail
        ? `验证码已发送到 ${data.maskedEmail}`
        : '如果该账号已绑定邮箱，验证码会在 1 分钟内送达';
      setForgot({ ...forgot, mail });
      setResendIn(60);
    } catch (err) {
      setForgotError(businessText(err, '验证码没发出去，请稍后再试'));
    } finally {
      setForgotBusy(false);
    }
  };

  // ---- 绑定邮箱（登录页自助）----
  const openBind = () => {
    setBind({
      step: 1,
      account: username.trim(),
      password: '',
      email: '',
      code: '',
      mail: '',
    });
    setBindError('');
    setBindInfo('');
    setBindResendIn(0);
    setForgot(null);
  };

  const runBind = async (event) => {
    event.preventDefault();
    if (bindBusy || !bind) return;
    const api = window.electronAPI?.auth;
    setBindBusy(true);
    setBindError('');
    try {
      if (bind.step === 1) {
        if (!String(bind.account || '').trim()) throw new Error('请输入账号');
        if (!bind.password) throw new Error('请输入密码');
        setBind({ ...bind, step: 2 });
      } else if (bind.step === 2) {
        const email = String(bind.email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('邮箱格式不正确');
        await api.bindEmailCodeWithPassword(
          String(bind.account || '').trim(),
          bind.password,
          email
        );
        setBind({ ...bind, step: 3, mail: `验证码已发送到 ${email}` });
        setBindResendIn(60);
      } else {
        const code = String(bind.code || '').trim();
        if (!/^\d{6}$/.test(code)) throw new Error('请输入 6 位数字验证码');
        await api.bindEmailWithPassword(
          String(bind.account || '').trim(),
          bind.password,
          String(bind.email || '').trim(),
          code
        );
        setBind(null);
        setUsername(String(bind.account || '').trim());
        setPassword('');
        setBindInfo('邮箱已绑定，现在可以用「忘记密码」自助重置了');
      }
    } catch (err) {
      setBindError(businessText(err, '绑定没成功，请稍后再试'));
    } finally {
      setBindBusy(false);
    }
  };

  const resendBindCode = async () => {
    if (bindBusy || !bind || bindResendIn > 0) return;
    const api = window.electronAPI?.auth;
    setBindBusy(true);
    setBindError('');
    try {
      await api.bindEmailCodeWithPassword(
        String(bind.account || '').trim(),
        bind.password,
        String(bind.email || '').trim()
      );
      setBindResendIn(60);
    } catch (err) {
      setBindError(businessText(err, '验证码没发出去，请稍后再试'));
    } finally {
      setBindBusy(false);
    }
  };

  useEffect(() => {
    if (bindResendIn <= 0) return undefined;
    const timer = setTimeout(() => setBindResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [bindResendIn]);

  const runForgot = async (event) => {
    event.preventDefault();
    if (forgotBusy || !forgot) return;
    const api = window.electronAPI?.auth;
    setForgotBusy(true);
    setForgotError('');
    try {
      if (forgot.step === 1) {
        const account = String(forgot.account || '').trim();
        if (!account) throw new Error('请输入账号或邮箱');
        const res = await api.forgotSend(account);
        const data = res?.data || res || {};
        const mail = data.maskedEmail
          ? `验证码已发送到 ${data.maskedEmail}`
          : '如果该账号已绑定邮箱，验证码会在 1 分钟内送达';
        setForgotInfo(mail);
        setForgot({ ...forgot, step: 2, mail });
        setResendIn(60);
      } else if (forgot.step === 2) {
        if (!/^\d{6}$/.test(forgot.code)) throw new Error('请输入 6 位数字验证码');
        const res = await api.forgotVerify(forgot.account.trim(), forgot.code);
        const data = res?.data || res || {};
        if (!data.resetToken) throw new Error('验证失败，请重新获取验证码');
        setForgot({ ...forgot, step: 3, token: data.resetToken });
        setForgotInfo('验证通过，请设置新密码');
      } else {
        if (forgot.password.length < 10) throw new Error('新密码至少 10 位');
        if (passwordClasses(forgot.password) < 3)
          throw new Error('新密码需包含小写字母、大写字母、数字、符号中的至少三类');
        if (
          forgot.account &&
          forgot.password.toLowerCase().includes(forgot.account.trim().toLowerCase())
        )
          throw new Error('新密码不能包含账号名');
        if (forgot.password !== forgot.confirm) throw new Error('两次输入的密码不一致');
        await api.forgotReset(forgot.token, forgot.password);
        // 改密成功后把账号回填到登录框并聚焦密码框：玩家不用再输一遍账号
        setForgot(null);
        setUsername(String(forgot.account || '').trim());
        setPassword('');
        setError('');
        setForgotInfo('密码已重置，请用新密码登录');
        setTimeout(() => passwordRef?.current?.focus(), 60);
      }
    } catch (err) {
      setForgotError(businessText(err, '操作没成功，请稍后再试'));
    } finally {
      setForgotBusy(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;

    const name = username.trim();
    if (!name || !password) {
      setError('请输入账号和密码');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const result = await onLogin({ username: name, password });
      if (result?.twoFactorRequired) {
        setTwo({ challengeToken: result.challengeToken, code: '', busy: false, error: '' });
      }
    } catch (err) {
      setError(businessText(err, '登录没成功，请稍后再试'));
    } finally {
      setBusy(false);
    }
  };

  const submitTwo = async (event) => {
    event.preventDefault();
    if (!two || two.busy) return;
    if (!/^\d{6}$/.test(two.code) && !/^[A-Za-z0-9-]{8,}$/.test(two.code)) {
      setTwo({ ...two, error: '请输入 6 位动态码或备用码' });
      return;
    }
    setTwo({ ...two, busy: true, error: '' });
    try {
      await onLogin({ challengeToken: two.challengeToken, code: two.code });
      setTwo(null);
    } catch (err) {
      setTwo({ ...two, busy: false, error: errorText(err, '验证没通过，请重新试一次') });
    }
  };

  return (
    <div className="auth auth--cinematic auth--login">
      {/* 2026-12-09 新素材：登录页专用舞台（体积光 + 能量核心），与注册页、大厅 hero 各一套独立构图 */}
      <div
        className="auth-bg"
        style={{ backgroundImage: `url(${stageLogin})`, backgroundPosition: 'center 46%' }}
        aria-hidden="true"
      />
      <div className="auth-veil" aria-hidden="true" />

      <div className="auth-visual">
        <div className="auth-visual-inner">
          <span className="eyebrow auth-eyebrow">
            <span className="eyebrow-line" />
            DRAGON BALL · ESF
          </span>
          <h1>
            把对局
            <br />
            变成一段<em>旅程</em>
          </h1>
          <p>
            账号、服务器、连服凭证全部打通。
            <br />
            从平台启动，游戏里自动认领身份。
          </p>

          <ul className="auth-points">
            <li>
              <Icon name="shield" size={15} />
              <span>一次性连服凭证，进服自动校验</span>
            </li>
            <li>
              <Icon name="signal" size={15} />
              <span>实时服务器状态与延迟</span>
            </li>
            <li>
              <Icon name="clock" size={15} />
              <span>在线时长与对局记录</span>
            </li>
          </ul>

          <div className="auth-caption">
            <span>POWERED BY ESF PLATFORM</span>
            <span className="auth-caption-dot" />
            <span>v{appInfo?.version || '0.0.0'}{appInfo?.review ? ' · 审核版' : ''}</span>
          </div>
        </div>
      </div>

      <div className="auth-panel">
        <form className="auth-card auth-card--cinematic" onSubmit={submit}>
          <div className="auth-emblem">
            <img src={coreMark} alt="" />
          </div>

          <header className="auth-card-head">
            <h2>登录平台</h2>
            <p>使用你的 ESF 账号进入大厅</p>
          </header>

          {appInfo?.review ? (
            <p className="auth-review-note">
              审核版：当前连接 <b>{appInfo.apiBaseUrl || '生产服务器'}</b>，
              {String(appInfo.apiBaseUrl || '').includes('119.29.82.217')
                ? '看到的是线上真实数据。复核请只做只读操作（看页面、读列表），不要创建对局、下注或改设置。'
                : '这是本机开发库。要看线上真实效果，请用不带 --api-base 的默认方式启动。'}
            </p>
          ) : null}

          {notice ? (
            <div className={`notice-strip${noticeOpen ? ' is-open' : ''}`}>
              <Icon name="bell" size={14} />
              <span>{notice}</span>
              {noticeLong ? (
                <button type="button" className="notice-more" onClick={() => setNoticeOpen((v) => !v)}>
                  {noticeOpen ? '收起' : '展开'}
                </button>
              ) : null}
            </div>
          ) : null}

          <label className="field">
            <span className="field-label">账号</span>
            <div className="field-input">
              <Icon name="user" size={16} />
              <input
                type="text"
                value={username}
                autoFocus
                autoComplete="username"
                placeholder="3~20 位字母 / 数字 / 下划线"
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
          </label>

          <label className="field">
            <span className="field-label">密码</span>
            <div className="field-input">
              <Icon name="shield" size={16} />
              <input
                ref={passwordRef}
                type={showPassword ? 'text' : 'password'}
                value={password}
                autoComplete="current-password"
                placeholder="输入密码"
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                className="field-action"
                onClick={() => setShowPassword((value) => !value)}
                title={showPassword ? '隐藏密码' : '显示密码'}
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={15} />
              </button>
            </div>
          </label>

          {error ? (
            <p className="form-error">
              <Icon name="alert" size={14} /> {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="play" size={15} />}
            {busy ? '登录中…' : '进入大厅'}
          </button>

          <GameDirCallout />

          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={onGuest}
            disabled={busy}
          >
            <Icon name="play" size={15} /> 不登录，直接进游戏
          </button>

          <p className="auth-switch">
            还没有账号？
            <button type="button" className="link" onClick={onGoRegister}>
              立即注册
            </button>
            <span className="auth-switch-sep">·</span>
            <button type="button" className="link" onClick={openForgot}>
              忘记密码
            </button>
            <span className="auth-switch-sep">·</span>
            <button type="button" className="link" onClick={openBind}>
              绑定邮箱
            </button>
          </p>

          {forgotInfo ? (
            <p className="form-hint">
              <Icon name="check" size={14} /> {forgotInfo}
            </p>
          ) : null}

          {bindInfo ? (
            <p className="form-hint">
              <Icon name="check" size={14} /> {bindInfo}
            </p>
          ) : null}

          <footer className="auth-foot">
            <span className={`dot dot--${backend?.ok ? 'on' : 'off'}`} />
            {backend?.ok
              ? backend.maintenance
                ? '平台维护中，部分功能暂不可用'
                : '平台服务在线'
              : backend?.message || '平台服务未连接'}
          </footer>
        </form>

        {two ? (
          <div className="auth-forgot">
            <form className="auth-forgot-card" onSubmit={submitTwo}>
              <header className="auth-forgot-head">
                <span className="eyebrow">两步验证</span>
                <h3>输入动态码</h3>
                <p>打开验证器 App，输入当前 6 位数字；也可以用备用码</p>
              </header>
              <label className="field">
                <span className="field-label">动态码 / 备用码</span>
                <div className="field-input">
                  <Icon name="shield" size={16} />
                  <input
                    type="text"
                    value={two.code}
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="6 位数字，或 XXXX-XXXX"
                    onChange={(event) => setTwo({ ...two, code: event.target.value.trim() })}
                  />
                </div>
              </label>
              {two.error ? (
                <p className="form-error">
                  <Icon name="alert" size={14} /> {two.error}
                </p>
              ) : null}
              <button type="submit" className="btn btn-primary btn-block" disabled={two.busy}>
                {two.busy ? <span className="spinner" /> : null}
                {two.busy ? '验证中…' : '完成登录'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => setTwo(null)}
                disabled={two.busy}
              >
                返回账号密码登录
              </button>
            </form>
          </div>
        ) : null}

        {forgot ? (
          <div className="auth-forgot">
            <form className="auth-forgot-card" onSubmit={runForgot}>
              <header className="auth-forgot-head">
                <span className="eyebrow">找回密码</span>
                <h3>
                  {forgot.step === 1 ? '确认账号' : forgot.step === 2 ? '输入验证码' : '设置新密码'}
                </h3>
                <p>第 {forgot.step} / 3 步</p>
              </header>

              {forgot.step === 1 ? (
                <>
                  <label className="field">
                    <span className="field-label">账号或已绑定邮箱</span>
                    <div className="field-input">
                      <Icon name="user" size={16} />
                      <input
                        type="text"
                        value={forgot.account}
                        autoFocus
                        placeholder="例如 yun 或 you@qq.com"
                        onChange={(e) => setForgot({ ...forgot, account: e.target.value })}
                      />
                    </div>
                  </label>
                  <p className="auth-forgot-note">
                    还没绑定邮箱？
                    <button type="button" className="link" onClick={openBind}>
                      先绑定邮箱
                    </button>
                    ，绑完就能自己重置密码。
                  </p>
                </>
              ) : null}

              {forgot.step === 2 ? (
                <>
                  <p className="auth-forgot-mail">
                    <Icon name="check" size={14} />
                    {forgot.mail || '如果该账号已绑定邮箱，验证码会在 1 分钟内送达'}
                  </p>
                  <label className="field">
                    <span className="field-label">6 位验证码</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={forgot.code}
                        autoFocus
                        placeholder="123456"
                        onChange={(e) =>
                          setForgot({ ...forgot, code: e.target.value.replace(/\D/g, '').slice(0, 6) })
                        }
                      />
                    </div>
                  </label>
                  <p className="auth-forgot-note">验证码 15 分钟内有效，只能用一次。</p>
                </>
              ) : null}

              {forgot.step === 3 ? (
                <>
                  <label className="field">
                    <span className="field-label">新密码</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="password"
                        value={forgot.password}
                        autoFocus
                        placeholder="至少 10 位，含大小写 / 数字 / 符号"
                        onChange={(e) => setForgot({ ...forgot, password: e.target.value })}
                      />
                    </div>
                  </label>
                  <label className="field">
                    <span className="field-label">再输一次</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="password"
                        value={forgot.confirm}
                        placeholder="确认新密码"
                        onChange={(e) => setForgot({ ...forgot, confirm: e.target.value })}
                      />
                    </div>
                  </label>
                </>
              ) : null}

              {forgotError ? (
                <p className="form-error">
                  <Icon name="alert" size={14} /> {forgotError}
                </p>
              ) : null}

              <button type="submit" className="btn btn-primary btn-block" disabled={forgotBusy}>
                {forgotBusy ? <span className="spinner" /> : null}
                {forgotBusy
                  ? '处理中…'
                  : forgot.step === 1
                    ? '发送验证码'
                    : forgot.step === 2
                      ? '验证'
                      : '重置密码'}
              </button>
              {forgot.step === 2 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-block"
                  onClick={resendCode}
                  disabled={forgotBusy || resendIn > 0}
                >
                  {resendIn > 0 ? `没收到？${resendIn} 秒后可重新发送` : '没收到验证码？重新发送'}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => setForgot(null)}
                disabled={forgotBusy}
              >
                返回登录
              </button>
            </form>
          </div>
        ) : null}

        {bind ? (
          <div className="auth-forgot">
            <form className="auth-forgot-card" onSubmit={runBind}>
              <header className="auth-forgot-head">
                <span className="eyebrow">绑定邮箱</span>
                <h3>
                  {bind.step === 1 ? '确认账号' : bind.step === 2 ? '填写邮箱' : '输入验证码'}
                </h3>
                <p>第 {bind.step} / 3 步</p>
              </header>

              {bind.step === 1 ? (
                <>
                  <label className="field">
                    <span className="field-label">账号</span>
                    <div className="field-input">
                      <Icon name="user" size={16} />
                      <input
                        type="text"
                        value={bind.account}
                        autoFocus
                        autoComplete="username"
                        placeholder="你的账号"
                        onChange={(e) => setBind({ ...bind, account: e.target.value })}
                      />
                    </div>
                  </label>
                  <label className="field">
                    <span className="field-label">密码</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="password"
                        value={bind.password}
                        autoComplete="current-password"
                        placeholder="输入密码"
                        onChange={(e) => setBind({ ...bind, password: e.target.value })}
                      />
                    </div>
                  </label>
                  <p className="auth-forgot-note">用账号和密码确认身份，绑定后就能自助重置密码。</p>
                </>
              ) : null}

              {bind.step === 2 ? (
                <>
                  <label className="field">
                    <span className="field-label">要绑定的邮箱</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="email"
                        value={bind.email}
                        autoFocus
                        autoComplete="email"
                        placeholder="you@qq.com"
                        onChange={(e) => setBind({ ...bind, email: e.target.value })}
                      />
                    </div>
                  </label>
                  <p className="auth-forgot-note">
                    验证码会发到这个邮箱；以后忘记密码就用它自己重置。
                  </p>
                </>
              ) : null}

              {bind.step === 3 ? (
                <>
                  <p className="auth-forgot-mail">
                    <Icon name="check" size={14} />
                    {bind.mail || '验证码已发送'}
                  </p>
                  <label className="field">
                    <span className="field-label">6 位验证码</span>
                    <div className="field-input">
                      <Icon name="shield" size={16} />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={bind.code}
                        autoFocus
                        placeholder="123456"
                        onChange={(e) =>
                          setBind({ ...bind, code: e.target.value.replace(/\D/g, '').slice(0, 6) })
                        }
                      />
                    </div>
                  </label>
                  <p className="auth-forgot-note">验证码 15 分钟内有效，只能用一次。</p>
                </>
              ) : null}

              {bindError ? (
                <p className="form-error">
                  <Icon name="alert" size={14} /> {bindError}
                </p>
              ) : null}

              <button type="submit" className="btn btn-primary btn-block" disabled={bindBusy}>
                {bindBusy ? <span className="spinner" /> : null}
                {bindBusy
                  ? '处理中…'
                  : bind.step === 1
                    ? '下一步'
                    : bind.step === 2
                      ? '发送验证码'
                      : '绑定邮箱'}
              </button>
              {bind.step === 3 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-block"
                  onClick={resendBindCode}
                  disabled={bindBusy || bindResendIn > 0}
                >
                  {bindResendIn > 0
                    ? `没收到？${bindResendIn} 秒后可重新发送`
                    : '没收到验证码？重新发送'}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => setBind(null)}
                disabled={bindBusy}
              >
                返回登录
              </button>
            </form>
          </div>
        ) : null}

      </div>
    </div>
  );
}
