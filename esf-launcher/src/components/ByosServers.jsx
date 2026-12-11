import { useCallback, useEffect, useState } from 'react';

import Icon from './Icon';
import { errorText } from '../lib/errorText';

const STATUS = {
  pending: { label: '待验证', tone: 'warn' },
  verified: { label: '已验证', tone: 'ok' },
  revoked: { label: '已撤销', tone: 'muted' },
  unclaimed: { label: '未认领', tone: 'muted' },
};

const EMPTY_DRAFT = { allowChallenge: false, allowRanked: false, maxConcurrentRooms: 1, openSchedule: '' };

/**
 * 社区服（BYOS）：玩家把自己的服登记到平台，验证后进约战池。
 * 与本机「自建服务器」不同——这些服走平台登记、带平台身份。
 */
export default function ByosServers({ toast }) {
  const bridge = window.electronAPI?.servers;
  const [mine, setMine] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ip: '', port: '27015', name: '' });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);

  const refresh = useCallback(async () => {
    if (!bridge?.mine) return;
    try {
      const data = await bridge.mine();
      setMine(Array.isArray(data?.servers) ? data.servers : []);
      setError('');
    } catch (err) {
      setError(errorText(err, '加载失败，请稍后再试'));
    } finally {
      setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!bridge?.mine) return;
      try {
        const data = await bridge.mine();
        if (!alive) return;
        setMine(Array.isArray(data?.servers) ? data.servers : []);
        setError('');
      } catch (err) {
        if (alive) setError(errorText(err, '加载失败，请稍后再试'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [bridge]);

  async function submitClaim(event) {
    event.preventDefault();
    if (!form.ip.trim()) return;
    setBusy(true);
    setError('');
    try {
      const data = await bridge.claim({
        ip: form.ip.trim(),
        port: Number(form.port) || 27015,
        name: form.name.trim() || undefined,
      });
      setIssued({ serverKey: data.serverKey, code: data.code });
      setForm({ ip: '', port: '27015', name: '' });
      setOpen(false);
      await refresh();
    } catch (err) {
      setError(errorText(err, '登记失败，请稍后再试'));
    } finally {
      setBusy(false);
    }
  }

  async function verify(serverKey) {
    if (!issued?.code) {
      toast?.('请先生成认领码', 'error');
      return;
    }
    setBusy(true);
    try {
      const data = await bridge.claimVerify({ serverKey, code: issued.code });
      if (data?.server?.claimStatus === 'verified' || data?.verified) {
        toast?.('已验证，可以开放约战了', 'ok');
        setIssued(null);
      } else {
        toast?.('服务器还没联机，开好服再点验证', 'error');
      }
      await refresh();
    } catch (err) {
      toast?.(errorText(err, '验证没通过，请重新试一次'), 'error');
    } finally {
      setBusy(false);
    }
  }

  function startEdit(server) {
    setEditing(server.serverKey);
    setDraft({
      allowChallenge: Boolean(server.allowChallenge),
      allowRanked: Boolean(server.allowRanked),
      maxConcurrentRooms: Number(server.maxConcurrentRooms) || 1,
      openSchedule: server.openSchedule || '',
    });
  }

  async function saveEdit(serverKey) {
    setBusy(true);
    try {
      await bridge.mineSettings({ serverKey, ...draft });
      setEditing(null);
      toast?.('已保存', 'ok');
      await refresh();
    } catch (err) {
      toast?.(errorText(err, '保存失败，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!bridge?.mine) return null;

  return (
    <section className="byos">
      <div className="section-head">
        <h2>
          平台登记 <span className="pill">{mine.length}</span>
        </h2>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen((value) => !value)}>
          <Icon name={open ? 'close' : 'plus'} size={14} />
          {open ? '收起' : '登记服务器'}
        </button>
      </div>

      {open && (
        <form className="byos-form" onSubmit={submitClaim}>
          <input
            type="text"
            value={form.ip}
            placeholder="服务器 IP"
            onChange={(event) => setForm((prev) => ({ ...prev, ip: event.target.value }))}
          />
          <input
            type="number"
            min="1"
            max="65535"
            value={form.port}
            onChange={(event) => setForm((prev) => ({ ...prev, port: event.target.value }))}
          />
          <input
            type="text"
            value={form.name}
            placeholder="名称（可选）"
            onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !form.ip.trim()}>
            {busy ? <span className="spinner" /> : '登记'}
          </button>
        </form>
      )}

      {issued && (
        <div className="byos-issued">
          <span className="byos-code">{issued.code}</span>
          <div className="byos-issued-copy">
            <b>认领码只显示这一次</b>
            <small>开好服务器后点「完成验证」，平台会检查它在不在线</small>
          </div>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => verify(issued.serverKey)}>
            完成验证
          </button>
        </div>
      )}

      {error && <p className="byos-error">{error}</p>}

      {loading ? (
        <p className="byos-empty">加载中…</p>
      ) : mine.length === 0 ? (
        <p className="byos-empty">还没有登记服务器</p>
      ) : (
        <div className="byos-list">
          {mine.map((server) => {
            const status = STATUS[server.claimStatus] || STATUS.unclaimed;
            return (
              <div className="byos-row" key={server.serverKey}>
                <div className="byos-meta">
                  <b>{server.name}</b>
                  <small>
                    {server.ip}:{server.port}
                  </small>
                </div>
                <span className={`byos-status is-${status.tone}`}>{status.label}</span>
                {server.players != null && server.online && (
                  <span className="byos-online">
                    {server.players}/{server.maxPlayers || '—'}
                  </span>
                )}
                {server.claimStatus === 'pending' && (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => verify(server.serverKey)}>
                    验证
                  </button>
                )}
                {server.claimStatus === 'verified' && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => startEdit(server)}>
                    设置
                  </button>
                )}

                {editing === server.serverKey && (
                  <div className="byos-settings">
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.allowChallenge}
                        onChange={(event) => setDraft((prev) => ({ ...prev, allowChallenge: event.target.checked }))}
                      />
                      开放约战
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.allowRanked}
                        onChange={(event) => setDraft((prev) => ({ ...prev, allowRanked: event.target.checked }))}
                      />
                      开放排位
                    </label>
                    <label>
                      并发房间
                      <input
                        type="number"
                        min="1"
                        max="8"
                        value={draft.maxConcurrentRooms}
                        onChange={(event) =>
                          setDraft((prev) => ({ ...prev, maxConcurrentRooms: Number(event.target.value) || 1 }))
                        }
                      />
                    </label>
                    <label>
                      开放时段
                      <input
                        type="text"
                        value={draft.openSchedule}
                        placeholder="20:00-23:00"
                        onChange={(event) => setDraft((prev) => ({ ...prev, openSchedule: event.target.value }))}
                      />
                    </label>
                    <div className="byos-settings-actions">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() => saveEdit(server.serverKey)}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
