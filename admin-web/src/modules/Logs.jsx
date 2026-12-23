import { useState } from 'react';
import { useApp } from '../app/context';
import { api, downloadAudit } from '../lib/client';
import { useDebounced, useResource } from '../lib/hooks';
import {
  Banner,
  Button,
  Card,
  CardBody,
  CardHead,
  Empty,
  Field,
  Input,
  Json,
  LoadError,
  Modal,
  Pagination,
  Seg,
  Select,
  Skeleton,
  Tag,
  Tabs,
  cx,
} from '../ui';
import {
  CATEGORY_LABELS,
  EVENT_NAMES,
  EVENT_TYPES,
  MATCH_STATUS,
  TICKET_PURPOSE,
  TICKET_STATES,
  actionLabel,
  fmtDate,
  fmtDateTime,
  fmtNumber,
  fmtRelative,
  fmtTime,
} from '../lib/format';

const TARGET_TYPES = ['user', 'asset', 'server', 'match', 'ticket', 'platform', 'release', 'update', 'audit'];
const TARGET_LABELS = {
  user: '账号',
  asset: '资源',
  server: '服务器',
  match: '对局',
  ticket: '票据',
  platform: '平台设置',
  release: '版本记录',
  update: '更新源',
  audit: '日志',
};

export default function Logs() {
  const { can } = useApp();
  const [tab, setTab] = useState('audit');

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'audit', label: '操作审计', icon: 'logs' },
          can('events.view') ? { value: 'events', label: '房间与对局事件', icon: 'clock' } : null,
        ]}
      />
      {tab === 'audit' ? <AuditTab /> : <EventsTab />}
    </div>
  );
}

/* ================= 操作审计 ================= */

function AuditTab() {
  const { can, refreshToken, toast, toastError } = useApp();
  const canExport = can('logs.export');
  const [category, setCategory] = useState('');
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [q, setQ] = useState('');
  const [targetType, setTargetType] = useState('');
  const [targetId, setTargetId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState(null);
  const [exporting, setExporting] = useState('');
  const limit = 50;
  const keyword = useDebounced(q, 300);

  const facets = useResource(() => api.auditFacets(), [refreshToken]);
  const filters = {};
  if (category) filters.category = category;
  if (action) filters.action = action;
  if (actor) filters.actor = actor;
  if (keyword) filters.q = keyword;
  if (targetType) filters.targetType = targetType;
  if (targetId) filters.targetId = targetId;
  if (from) filters.from = from;
  if (to) filters.to = to + 'T23:59:59';

  const list = useResource(() => api.audit({ ...filters, limit, offset }), [
    category, action, actor, keyword, targetType, targetId, from, to, offset, refreshToken,
  ]);

  const actionOptions = [{ value: '', label: '全部动作' }].concat(
    (facets.data ? facets.data.actions : []).map((item) => ({
      value: item.action,
      label: actionLabel(item.action) + '（' + item.count + '）',
    }))
  );
  const categoryOptions = [{ value: '', label: '全部分类' }].concat(
    Object.keys(CATEGORY_LABELS).map((key) => ({ value: key, label: CATEGORY_LABELS[key] }))
  );
  const rows = list.data ? list.data.logs : [];

  function reset() {
    setCategory('');
    setAction('');
    setActor('');
    setQ('');
    setTargetType('');
    setTargetId('');
    setFrom('');
    setTo('');
    setOffset(0);
  }

  async function exportAs(format) {
    setExporting(format);
    try {
      await downloadAudit({ ...filters, limit: 5000 }, format);
      toast({ tone: 'ok', title: '已导出 ' + format.toUpperCase(), text: '按当前筛选导出，最多 5000 条。' });
    } catch (error) {
      toastError(error, '导出失败');
    } finally {
      setExporting('');
    }
  }

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="form-grid">
            <Field label="分类">
              <Select value={category} onChange={(value) => { setCategory(value); setOffset(0); }} options={categoryOptions} />
            </Field>
            <Field label="动作">
              <Select value={action} onChange={(value) => { setAction(value); setOffset(0); }} options={actionOptions} />
            </Field>
            <Field label="操作人">
              <Input value={actor} onChange={(value) => { setActor(value); setOffset(0); }} placeholder="用户名" />
            </Field>
            <Field label="关键词">
              <Input value={q} onChange={(value) => { setQ(value); setOffset(0); }} placeholder="资源名、原因、备注" />
            </Field>
            <Field label="对象类型">
              <Select
                value={targetType}
                onChange={(value) => { setTargetType(value); setOffset(0); }}
                options={[{ value: '', label: '全部' }].concat(TARGET_TYPES.map((key) => ({ value: key, label: TARGET_LABELS[key] })))}
              />
            </Field>
            <Field label="对象 ID">
              <Input value={targetId} onChange={(value) => { setTargetId(value); setOffset(0); }} className="mono" placeholder="例如 22" />
            </Field>
            <Field label="从">
              <Input type="date" value={from} onChange={(value) => { setFrom(value); setOffset(0); }} />
            </Field>
            <Field label="到">
              <Input type="date" value={to} onChange={(value) => { setTo(value); setOffset(0); }} />
            </Field>
          </div>
          <div className="row-wrap" style={{ marginTop: 12 }}>
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
            <Button size="sm" variant="ghost" onClick={reset}>
              清空筛选
            </Button>
            <span className="grow" />
            {canExport ? (
              <>
                <Button size="sm" variant="ghost" icon="download" loading={exporting === 'csv'} onClick={() => exportAs('csv')}>
                  导出 CSV
                </Button>
                <Button size="sm" variant="ghost" icon="download" loading={exporting === 'json'} onClick={() => exportAs('json')}>
                  导出 JSON
                </Button>
              </>
            ) : null}
          </div>
        </CardBody>

        {list.loading && !list.data ? <Skeleton rows={10} /> : null}
        {list.error && !list.data ? (
          <CardBody>
            <LoadError error={list.error} onRetry={list.reload} />
          </CardBody>
        ) : null}

        {list.data ? (
          rows.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>操作人</th>
                    <th>动作</th>
                    <th>分类</th>
                    <th>对象</th>
                    <th>详情</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="nowrap">{fmtDateTime(row.createdAt)}</td>
                      <td>{row.actorName || '系统'}</td>
                      <td>
                        <div>{actionLabel(row.action)}</div>
                        <div className="mono dim">{row.action}</div>
                      </td>
                      <td>
                        <Tag tone="outline">{CATEGORY_LABELS[row.category] || row.category}</Tag>
                      </td>
                      <td className="nowrap">
                        {row.targetType ? (TARGET_LABELS[row.targetType] || row.targetType) : '—'}
                        {row.targetId ? <span className="mono"> #{row.targetId}</span> : null}
                      </td>
                      <td className="is-wrap">
                        {row.detail ? (
                          <div className="row" style={{ alignItems: 'flex-start' }}>
                            <div className="grow" style={{ minWidth: 0 }}>
                              <Json value={row.detail} compact />
                            </div>
                            <Button size="sm" variant="quiet" onClick={() => setDetail(row)}>
                              展开
                            </Button>
                          </div>
                        ) : (
                          <span className="dim">—</span>
                        )}
                      </td>
                      <td className="mono">{row.ip || <span className="dim">已隐藏</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="没有符合条件的日志" text="把筛选放宽，或者换个时间范围。" icon="logs" />
          )
        ) : null}

        {list.data ? (
          <Pagination total={list.data.total} limit={limit} offset={offset} onOffset={setOffset} disabled={list.loading} />
        ) : null}
      </Card>

      {detail ? (
        <Modal
          wide
          title={actionLabel(detail.action)}
          sub={fmtDateTime(detail.createdAt) + ' · ' + (detail.actorName || '系统')}
          onClose={() => setDetail(null)}
          footer={
            <>
              <span className="spacer" />
              <Button variant="primary" onClick={() => setDetail(null)}>
                关闭
              </Button>
            </>
          }
        >
          <Json value={detail.detail} />
        </Modal>
      ) : null}
    </div>
  );
}

/* ================= 房间与对局事件 ================= */

function stateLabel(event) {
  const state = event.state;
  if (!state) return '';
  if (event.type === 'match') return MATCH_STATUS[state] || state;
  if (event.type === 'ticket') return TICKET_STATES[state] || state;
  if (event.type === 'room') return state === 'live' ? '进行中' : state === 'waiting' ? '等待中' : state === 'closed' ? '已关闭' : state;
  if (event.type === 'token') return TICKET_PURPOSE[state] || state;
  if (event.type === 'admin') return actionLabel(state);
  return state;
}

function EventsTab() {
  const { can, refreshToken } = useApp();
  const canRooms = can('rooms.view');
  const [type, setType] = useState('all');
  const [days, setDays] = useState('7');
  const [serverKey, setServerKey] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const rooms = useResource(() => (canRooms ? api.rooms() : Promise.resolve(null)), [canRooms, refreshToken]);
  const query = { type, days: Number(days), limit, offset };
  if (serverKey) query.serverKey = serverKey;
  const list = useResource(() => api.events(query), [type, days, serverKey, offset, refreshToken]);

  const events = list.data ? list.data.events : [];
  const groups = [];
  for (const event of events) {
    const day = fmtDate(event.at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(event);
    else groups.push({ day, items: [event] });
  }

  const serverOptions = [{ value: '', label: '全部服务器' }].concat(
    (rooms.data ? rooms.data.servers : []).map((server) => ({ value: server.serverKey, label: server.name + '（' + server.serverKey + '）' }))
  );

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="toolbar">
            <Seg
              value={type}
              onChange={(value) => { setType(value); setOffset(0); }}
              options={[{ value: 'all', label: '全部' }].concat(Object.keys(EVENT_TYPES).map((key) => ({ value: key, label: EVENT_TYPES[key] })))}
            />
            <Select
              value={days}
              onChange={(value) => { setDays(value); setOffset(0); }}
              options={[
                { value: '1', label: '最近 1 天' },
                { value: '3', label: '最近 3 天' },
                { value: '7', label: '最近 7 天' },
                { value: '30', label: '最近 30 天' },
              ]}
              className="is-sm"
              style={{ width: 120 }}
            />
            {canRooms ? (
              <Select
                value={serverKey}
                onChange={(value) => { setServerKey(value); setOffset(0); }}
                options={serverOptions}
                className="is-sm"
                style={{ width: 220 }}
              />
            ) : null}
            <span className="spacer" />
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
          </div>
        </CardBody>

        {list.loading && !list.data ? <Skeleton rows={10} /> : null}
        {list.error && !list.data ? (
          <CardBody>
            <LoadError error={list.error} onRetry={list.reload} />
          </CardBody>
        ) : null}

        {list.data ? (
          events.length ? (
            <CardBody>
              {groups.map((group) => (
                <div key={group.day} style={{ marginBottom: 18 }}>
                  <div className="section-title">{group.day}</div>
                  <div className="timeline">
                    {group.items.map((event, index) => (
                      <div className="tl-item" key={event.type + ':' + event.refId + ':' + event.event + ':' + event.at + ':' + index}>
                        <div className="tl-time">{fmtTime(event.at)}</div>
                        <div className="tl-axis">
                          <span className={cx('tl-dot', 'is-' + event.type)} />
                        </div>
                        <div className="tl-body">
                          <div className="tl-title">{event.title}</div>
                          <div className="tl-meta">
                            <span>{EVENT_TYPES[event.type] || event.type}</span>
                            {EVENT_NAMES[event.event] ? <span>{EVENT_NAMES[event.event]}</span> : null}
                            {stateLabel(event) ? <span>{stateLabel(event)}</span> : null}
                            {event.serverKey ? <span className="mono">{event.serverKey}</span> : null}
                            {event.refId ? <span className="mono">#{event.refId}</span> : null}
                            <span>{fmtRelative(event.at)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </CardBody>
          ) : (
            <Empty title="这个范围内没有事件" text="把天数放宽，或者换个类型。" icon="clock" />
          )
        ) : null}

        {list.data ? (
          <Pagination total={list.data.total} limit={limit} offset={offset} onOffset={setOffset} disabled={list.loading} />
        ) : null}
      </Card>

      {list.data && list.data.note ? (
        <Banner tone="info" icon="info">
          {list.data.note}
          {list.data.total >= limit ? '　当前范围共 ' + fmtNumber(list.data.total) + ' 条。' : ''}
        </Banner>
      ) : null}
    </div>
  );
}
