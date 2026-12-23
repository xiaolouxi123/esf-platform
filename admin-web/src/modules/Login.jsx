import { useState } from 'react';
import { useApp } from '../app/context';
import { Banner, Button, Field, Icon, Input } from '../ui';
import { IS_DEMO } from '../lib/client';

const DEMO_USERS = [
  { username: 'zhiban', label: '运营', note: '值班小周：清票、复位、审核资源、处理举报；不能改权限、作废进行中的对局' },
  { username: 'laoban', label: '管理员', note: '老板：加上改权限、重置密码、发布版本' },
  { username: 'xinyu', label: '所有者', note: '心雨：加上注销账号与邀请码；开了两步验证' },
];

export default function Login() {
  const { signIn, verify2fa } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function attempt(action) {
    setPending(true);
    setError('');
    try {
      const data = await action();
      if (data && data.twoFactorRequired) {
        setChallenge(data.challengeToken);
        setCode('');
      }
    } catch (err) {
      setError((err && err.message) || '登录失败');
    } finally {
      setPending(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (challenge) {
      attempt(() => verify2fa(challenge, code.trim()));
    } else {
      attempt(() => signIn(username.trim(), password));
    }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="row" style={{ gap: 12 }}>
          <div className="brand-mark">
            <i />
          </div>
          <div>
            <div className="login-title">ESF 值班台</div>
            <div className="login-sub">只有运营、管理员和所有者可以进入</div>
          </div>
        </div>

        {challenge ? (
          <>
            <Banner tone="info">账号开了两步验证。打开验证器，输入 6 位动态码。</Banner>
            <Field label="动态验证码">
              <Input
                value={code}
                onChange={setCode}
                placeholder="6 位数字"
                className="mono"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
              />
            </Field>
          </>
        ) : (
          <>
            <Field label="账号">
              <Input value={username} onChange={setUsername} placeholder="用户名" autoComplete="username" autoFocus />
            </Field>
            <Field label="密码">
              <Input
                type="password"
                value={password}
                onChange={setPassword}
                placeholder="密码"
                autoComplete="current-password"
              />
            </Field>
          </>
        )}

        {error ? <Banner tone="bad">{error}</Banner> : null}

        <div className="row">
          {challenge ? (
            <Button variant="ghost" onClick={() => setChallenge(null)} disabled={pending}>
              返回
            </Button>
          ) : null}
          <Button type="submit" variant="primary" block loading={pending} disabled={challenge ? code.trim().length !== 6 : !username.trim() || !password}>
            {challenge ? '验证并进入' : '登录'}
          </Button>
        </div>

        {IS_DEMO && !challenge ? (
          <div className="col" style={{ gap: 8 }}>
            <div className="section-title">演示版：点一下直接进</div>
            {DEMO_USERS.map((demo) => (
              <button
                key={demo.username}
                type="button"
                className="list-row"
                disabled={pending}
                onClick={() => attempt(() => signIn(demo.username, 'demo'))}
              >
                <Icon name="users" size={16} />
                <div className="grow">
                  <div className="main-text">
                    {demo.label}　<span className="mono dim">@{demo.username}</span>
                  </div>
                  <div className="sub-text">{demo.note}</div>
                </div>
                <Icon name="chevron-right" size={15} />
              </button>
            ))}
            <div className="inline-note">演示版没有后端：演示账号的密码随意，所有者的动态码是任意 6 位数字（000000 会演示报错）。</div>
          </div>
        ) : null}
      </form>
    </div>
  );
}
