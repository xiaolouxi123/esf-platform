import { useState } from 'react';
import Icon from './Icon';
import stageRegister from '../assets/stage-register.webp';
import coreMark from '../assets/mark-super.webp';
import { errorText } from '../lib/errorText';

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
/** 与 server/src/lib/password.js 的策略保持一致，避免提交后才被后端打回。 */
const PASSWORD_MIN = 10;
const passwordClasses = (value) =>
  [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;

export default function RegisterPage({ onRegister, onGoLogin, inviteRequired }) {
  const [form, setForm] = useState({
    username: '',
    gameName: '',
    password: '',
    confirm: '',
    inviteCode: '',
  });
  const [touched, setTouched] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const update = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));
  const blur = (key) => () => setTouched((prev) => ({ ...prev, [key]: true }));

  /** 字段级校验：返回每个字段的第一条问题，供输入框即时提示。 */
  const fieldErrors = (() => {
    const username = form.username.trim();
    const gameName = form.gameName.trim();
    const issues = {};
    if (username && !USERNAME_RE.test(username)) issues.username = '3~20 位字母、数字或下划线';
    if (form.password && form.password.length < PASSWORD_MIN) issues.password = `至少 ${PASSWORD_MIN} 位`;
    else if (form.password && passwordClasses(form.password) < 3) issues.password = '需含大小写、数字、符号中至少三类';
    else if (form.password && username && form.password.toLowerCase().includes(username.toLowerCase()))
      issues.password = '不能包含账号名';
    if (form.confirm && form.confirm !== form.password) issues.confirm = '两次输入不一致';
    if (gameName.length > 16) issues.gameName = '最多 16 个字';
    return issues;
  })();

  const canSubmit =
    !busy &&
    Boolean(form.username.trim()) &&
    Boolean(form.password) &&
    Boolean(form.confirm) &&
    Object.keys(fieldErrors).length === 0;

  const fieldState = (key) => ({
    invalid: Boolean(fieldErrors[key]) && touched[key],
    hint: fieldErrors[key] && touched[key] ? fieldErrors[key] : '',
  });

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;

    const username = form.username.trim();
    const gameName = form.gameName.trim();

    setTouched({ username: true, gameName: true, password: true, confirm: true });

    if (Object.keys(fieldErrors).length) return;
    if (!USERNAME_RE.test(username)) return setError('账号需 3~20 位字母 / 数字 / 下划线');
    if (form.password.length < PASSWORD_MIN) return setError(`密码至少 ${PASSWORD_MIN} 位`);

    setBusy(true);
    setError('');
    try {
      await onRegister({
        username,
        password: form.password,
        gameName: gameName || undefined,
        inviteCode: form.inviteCode.trim() || undefined,
      });
    } catch (err) {
      setError(errorText(err, '注册没成功，请稍后再试'));
    } finally {
      setBusy(false);
    }
  };

  const uState = fieldState('username');
  const nState = fieldState('gameName');
  const pState = fieldState('password');
  const cState = fieldState('confirm');

  return (
    <div className="auth auth--cinematic auth--register">
      {/* 2026-12-09 新素材：注册页专用舞台（对称光柱 + 低处核心），与登录页、大厅 hero 各一套独立构图 */}
      <div
        className="auth-bg"
        style={{
          backgroundImage: `url(${stageRegister})`,
          backgroundPosition: 'center center',
        }}
        aria-hidden="true"
      />
      <div className="auth-veil" aria-hidden="true" />

      <div className="auth-visual">
        <div className="auth-visual-inner">
          <span className="eyebrow auth-eyebrow">
            <span className="eyebrow-line" />
            JOIN THE PLATFORM
          </span>
          <h1>
            三十秒
            <br />
            开<em>一局</em>
          </h1>
          <p>
            注册后即可查看在线房间、一键连服，
            <br />
            游戏内自动带上平台身份。
          </p>

          <ul className="auth-points">
            <li>
              <Icon name="users" size={15} />
              <span>昵称支持中文，游戏内显示</span>
            </li>
            <li>
              <Icon name="shield" size={15} />
              <span>密码 bcrypt 加密存储</span>
            </li>
            <li>
              <Icon name="server" size={15} />
              <span>房间列表实时刷新</span>
            </li>
          </ul>

          <div className="auth-caption">
            <span>POWERED BY ESF PLATFORM</span>
            <span className="auth-caption-dot" />
            <span>DRAGON BALL · ONLINE</span>
          </div>
        </div>
      </div>

      <div className="auth-panel">
        <form className="auth-card auth-card--cinematic" onSubmit={submit}>
          <div className="auth-emblem">
            <img src={coreMark} alt="" />
          </div>

          <header className="auth-card-head">
            <h2>创建账号</h2>
            <p>账号用于登录，昵称用于游戏内显示</p>
          </header>

          <div className="field-row">
            <label className={'field' + (uState.invalid ? ' is-invalid' : '')}>
              <span className="field-label">账号</span>
              <div className="field-input">
                <Icon name="user" size={16} />
                <input
                  type="text"
                  value={form.username}
                  autoFocus
                  autoComplete="username"
                  maxLength={20}
                  placeholder="wo_shi_5"
                  aria-invalid={uState.invalid || undefined}
                  aria-describedby={uState.hint ? 'reg-username-hint' : undefined}
                  onChange={update('username')}
                  onBlur={blur('username')}
                />
              </div>
              {uState.hint ? (
                <span className="field-hint is-error" id="reg-username-hint">
                  {uState.hint}
                </span>
              ) : null}
            </label>

            <label className={'field' + (nState.invalid ? ' is-invalid' : '')}>
              <span className="field-label">游戏昵称</span>
              <div className="field-input">
                <input
                  type="text"
                  value={form.gameName}
                  maxLength={16}
                  placeholder="留空则用账号"
                  aria-invalid={nState.invalid || undefined}
                  aria-describedby={nState.hint ? 'reg-name-hint' : undefined}
                  onChange={update('gameName')}
                  onBlur={blur('gameName')}
                />
              </div>
              {nState.hint ? (
                <span className="field-hint is-error" id="reg-name-hint">
                  {nState.hint}
                </span>
              ) : null}
            </label>
          </div>
          <p className="auth-note">账号注册后不可修改；游戏昵称不能与已有玩家重复，每天可修改 1 次。</p>

          <div className="field-row">
            <label className={'field' + (pState.invalid ? ' is-invalid' : '')}>
              <span className="field-label">密码</span>
              <div className="field-input">
                <input
                  type="password"
                  value={form.password}
                  autoComplete="new-password"
                  placeholder="至少 10 位"
                  aria-invalid={pState.invalid || undefined}
                  aria-describedby={pState.hint ? 'reg-password-hint' : undefined}
                  onChange={update('password')}
                  onBlur={blur('password')}
                />
              </div>
              {pState.hint ? (
                <span className="field-hint is-error" id="reg-password-hint">
                  {pState.hint}
                </span>
              ) : null}
            </label>

            <label className={'field' + (cState.invalid ? ' is-invalid' : '')}>
              <span className="field-label">确认密码</span>
              <div className="field-input">
                <input
                  type="password"
                  value={form.confirm}
                  autoComplete="new-password"
                  placeholder="再输一次"
                  aria-invalid={cState.invalid || undefined}
                  aria-describedby={cState.hint ? 'reg-confirm-hint' : undefined}
                  onChange={update('confirm')}
                  onBlur={blur('confirm')}
                />
              </div>
              {cState.hint ? (
                <span className="field-hint is-error" id="reg-confirm-hint">
                  {cState.hint}
                </span>
              ) : null}
            </label>
          </div>
          <p className="auth-note">
            密码至少 10 位，且包含小写字母、大写字母、数字、符号中的三类；不能包含账号名。
          </p>

          {inviteRequired ? (
            <label className="field">
              <span className="field-label">邀请码</span>
              <div className="field-input">
                <Icon name="gift" size={16} />
                <input
                  type="text"
                  value={form.inviteCode}
                  placeholder="本平台当前需要邀请码"
                  onChange={update('inviteCode')}
                />
              </div>
            </label>
          ) : null}

          {error ? (
            <p className="form-error">
              <Icon name="alert" size={14} /> {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit}>
            {busy ? <span className="spinner" /> : <Icon name="plus" size={15} />}
            {busy ? '创建中…' : '创建账号'}
          </button>

          <p className="auth-switch">
            已经有账号了？
            <button type="button" className="link" onClick={onGoLogin}>
              返回登录
            </button>
          </p>
        </form>
      </div>
    </div>
  );
}
