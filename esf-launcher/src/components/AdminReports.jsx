import { useCallback, useEffect, useState } from 'react';
import Icon from './Icon';
import { Sheet } from './Overlay';
import { formatRelative, roleLabel } from '../lib/format';
import { errorText } from '../lib/errorText';

const FILTERS = [
  { value: 'open', label: '待处理' },
  { value: 'resolved', label: '已处罚' },
  { value: 'dismissed', label: '已驳回' },
];

const KIND_LABELS = { chat: '频道', dm: '私聊' };

const ACTIONS = [
  { key: 'warn', label: '警告', hint: '通知对方，不禁止发言' },
  { key: 'mute', label: '禁言', hint: '一段时间内不能发频道/私聊' },
  { key: 'ban', label: '封禁', hint: '禁止登录；不选时长即永久' },
];

const DAY_OPTIONS = [
  { value: 1, label: '1 天' },
  { value: 3, label: '3 天' },
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
  { value: 0, label: '永久' },
];

/**
 * 举报处理：只看被举报那一条的快照，不读私聊上下文。
 */
export default function AdminReports({ toast, user, caps, onChanged }) {
  const [filter, setFilter] = useState('open');
  const [data, setData] = useState({ reports: [], totals: { open: 0, resolved: 0, dismissed: 0 } });
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [action, setAction] = useState('mute');
  const [days, setDays] = useState(7);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // 能不能处置这条工单：服务端按「能力 + 被举报人角色」判断，界面用同一份规则决定要不要显示按钮。
  // caps 为空说明连的是老服务端（没有能力矩阵接口），按原来的样子都显示，点了才 403。
  const canActOn = (targetRole) => {
    if (!targetRole || targetRole === 'owner') return false;
    if (!caps) return true;
    if (!caps.capabilities?.includes('reports.action')) return false;
    if (user?.role === 'ops') return Boolean(caps.limits?.opsTargetRoles?.includes(targetRole));
    return true;
  };
  const canRevoke = caps ? Boolean(caps.capabilities?.includes('sanctions.revoke')) : ['admin', 'owner'].includes(user?.role);

  const load = useCallback(
    async (status = 'open') => {
      setLoading(true);
      try {
        const result = await window.electronAPI.admin.reports({ status, limit: 50 });
        setData(result);
      } catch (err) {
        toast(errorText(err, '操作没成功，请稍后再试'), 'error');
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const result = await window.electronAPI.admin.reports({ status: filter, limit: 50 });
        if (alive) setData(result);
      } catch (err) {
        if (alive) toast(errorText(err, '操作没成功，请稍后再试'), 'error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [filter, toast]);

  const openDetail = async (report) => {
    setActive(report);
    setDetail(null);
    setDetailLoading(true);
    setAction(report.status === 'open' ? 'mute' : report.action || 'warn');
    setDays(7);
    setNote('');
    try {
      const result = await window.electronAPI.admin.report(report.id);
      setDetail(result);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setActive(null);
    setDetail(null);
  };

  const submit = async (kind) => {
    if (!active || busy) return;
    setBusy(true);
    try {
      await window.electronAPI.admin.reportAction(active.id, kind, kind === 'warn' ? 0 : days, note.trim());
      toast(kind === 'dismiss' ? '已驳回' : '已处理', 'ok');
      closeDetail();
      await load(filter);
      if (onChanged) onChanged();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (sanctionId) => {
    try {
      await window.electronAPI.admin.revokeSanction(sanctionId);
      toast('已撤销处罚', 'ok');
      if (detail) {
        const fresh = await window.electronAPI.admin.report(active.id);
        setDetail(fresh);
      }
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const totals = data.totals || { open: 0, resolved: 0, dismissed: 0 };

  return (
    <div className="admin-reports">
      <div className="admin-reports-bar">
        <div className="admin-report-tabs">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`admin-report-tab${filter === item.value ? ' is-active' : ''}`}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
              {totals[item.value] ? <span>{totals[item.value]}</span> : null}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm" onClick={() => load(filter)} disabled={loading}>
          <Icon name="refresh" size={13} /> 刷新
        </button>
      </div>

      {loading && !data.reports.length ? <p className="admin-empty">正在加载举报…</p> : null}

      {!loading && !data.reports.length ? (
        <p className="admin-empty">{filter === 'open' ? '没有待处理的举报。' : '这个分类下暂时没有记录。'}</p>
      ) : null}

      <div className="admin-report-list">
        {data.reports.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`admin-report-row${item.status !== 'open' ? ' is-done' : ''}`}
            onClick={() => openDetail(item)}
          >
            <span className={`admin-report-kind is-${item.kind}`}>{KIND_LABELS[item.kind] || item.kind}</span>
            <span className="admin-report-main">
              <b>{item.target.name}</b>
              <span className="admin-report-snapshot">“{item.body}”</span>
            </span>
            <span className="admin-report-meta">
              <span>{formatRelative(item.createdAt)}</span>
              {item.status === 'resolved' && item.action ? (
                <span className={`admin-report-verdict is-${item.action}`}>
                  {ACTIONS.find((a) => a.key === item.action)?.label || item.action}
                </span>
              ) : null}
              {item.status === 'dismissed' ? <span className="admin-report-verdict">驳回</span> : null}
            </span>
          </button>
        ))}
      </div>

      {active ? (
        <Sheet
          open
          size="md"
          className="admin-report-card"
          eyebrow={
            <>
              <span className={`admin-report-kind is-${active.kind}`}>
                {KIND_LABELS[active.kind] || active.kind}
              </span>
              <span className="admin-report-role">{roleLabel(active.target.role)}</span>
            </>
          }
          title={active.target.name}
          subtitle={`举报人 ${active.reporter.name} · ${formatRelative(active.createdAt)} · 原因「${active.reason || '未填写'}」`}
          onClose={closeDetail}
          actions={
            <>
              <button type="button" className="btn" onClick={closeDetail}>
                关闭
              </button>
              {active.status === 'open' && canActOn(active.target?.role) ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(action)}>
                  {busy
                    ? '提交中…'
                    : action === 'dismiss'
                      ? '确认驳回'
                      : `确认${ACTIONS.find((a) => a.key === action)?.label || ''}`}
                </button>
              ) : null}
            </>
          }
        >
          <div className="admin-report-body">
              <blockquote className="admin-report-quote">{active.body}</blockquote>
              {active.kind === 'dm' ? (
                <p className="admin-report-hint">只展示被举报的这一条，管理员不能查看完整私聊。</p>
              ) : null}

              {detailLoading ? <p className="admin-empty">加载中…</p> : null}

              {detail && detail.history?.length ? (
                <div className="admin-report-history">
                  <span>该玩家最近处罚</span>
                  <ul>
                    {detail.history.slice(0, 5).map((item) => (
                      <li key={item.id}>
                        <b>{item.kind === 'ban' ? '封禁' : item.kind === 'mute' ? '禁言' : '警告'}</b>
                        <span>{item.reason || '未填写原因'}</span>
                        <em>{item.revokedAt ? '已撤销' : item.active ? '生效中' : '已过期'}</em>
                        {item.active && canRevoke ? (
                          <button type="button" className="link-btn" onClick={() => revoke(item.id)}>
                            撤销
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {active.status === 'open' && !canActOn(active.target?.role) ? (
                <p className="admin-report-hint">
                  {active.target?.role === 'owner'
                    ? '被举报人是所有者，这份工单不能在这里处置。'
                    : user?.role === 'ops'
                      ? `被举报人是${roleLabel(active.target?.role)}，运营只能处理玩家或作者被举报的工单，请转给管理员。`
                      : '当前账号没有处理举报的能力。'}
                </p>
              ) : active.status === 'open' ? (
                <>
                  <div className="admin-report-actions">
                    {ACTIONS.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        className={`admin-report-action${action === item.key ? ' is-active' : ''}`}
                        onClick={() => setAction(item.key)}
                      >
                        <b>{item.label}</b>
                        <span>{item.hint}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`admin-report-action is-dismiss${action === 'dismiss' ? ' is-active' : ''}`}
                      onClick={() => setAction('dismiss')}
                    >
                      <b>驳回</b>
                      <span>不构成违规</span>
                    </button>
                  </div>

                  {action !== 'dismiss' ? (
                    <div className="admin-report-fields">
                      {action !== 'warn' ? (
                        <label>
                          时长
                          <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
                            {DAY_OPTIONS.map((item) => (
                              <option key={item.value} value={item.value}>
                                {item.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      <label className="is-grow">
                        备注（会写进审计）
                        <input
                          type="text"
                          value={note}
                          maxLength={200}
                          placeholder="例如：多次辱骂，禁言七天"
                          onChange={(event) => setNote(event.target.value)}
                        />
                      </label>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="admin-report-done">
                  已{active.status === 'dismissed' ? '驳回' : '处理'}
                  {active.action
                    ? `：${ACTIONS.find((a) => a.key === active.action)?.label || active.action}`
                    : ''}
                  {active.note ? ` · ${active.note}` : ''}
                </p>
              )}
            </div>
        </Sheet>
      ) : null}
    </div>
  );
}
