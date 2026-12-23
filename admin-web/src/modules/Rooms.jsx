import { useEffect, useMemo, useState } from 'react';
import { useApp, useNavParams } from '../app/context';
import { api } from '../lib/client';
import { usePolling, useResource } from '../lib/hooks';
import {
  ActionDialog,
  Banner,
  Button,
  Card,
  CardBody,
  CardHead,
  Checkbox,
  Empty,
  Field,
  Icon,
  Input,
  LoadError,
  Modal,
  Seg,
  Select,
  Skeleton,
  Stat,
  Switch,
  Tag,
  Tabs,
  cx,
} from '../ui';
import {
  ISSUE_HINTS,
  MATCH_STATUS,
  MATCH_TYPE,
  TICKET_PURPOSE,
  TICKET_STATES,
  fmtAgeSec,
  fmtDateTime,
  fmtNumber,
  fmtTime,
} from '../lib/format';

const LEVEL_LABEL = { bad: '有异常', warn: '需要注意', ok: '正常' };
const LEVEL_ORDER = { bad: 0, warn: 1, ok: 2 };
const TICKET_TONES = { waiting: 'warn', in_server: 'ok', queued: 'info', matched: 'amber', spectating: '' };
const TICKET_KEYS = ['waiting', 'in_server', 'queued', 'matched', 'spectating'];

const describeCancel = (r) =>
  '不计分。' +
  (r.betsRefunded ? '退回竞猜 ' + r.betsRefunded + ' 笔（共 ' + fmtNumber(r.refundAmount) + ' 金币）；' : '') +
  (r.ticketsClosed ? '关闭票据 ' + r.ticketsClosed + ' 张。' : '没有关联票据。');
const describeClose = (r) => (r.closed ? '关掉了 ' + r.closed + ' 张票据。' : '没有符合条件的票据，什么都没动。');
const describeKick = (r) =>
  '关闭票据 ' + r.ticketsClosed + ' 张，作废进服凭证 ' + r.tokensRevoked + ' 张。已经在游戏里的玩家不会被强制断开连接。';

/** 复位确认框里的影响摘要：先把要动什么算清楚，再让人输服务器标识。 */
function describeResetPreview(preview) {
  if (!preview || !preview.impact) return '正在核算这次复位会影响什么…';
  const impact = preview.impact;
  const parts = [];
  if (impact.matches) {
    parts.push('作废 ' + impact.matches + ' 场对局' + (impact.liveMatches ? '（其中 ' + impact.liveMatches + ' 场进行中）' : ''));
  }
  if (impact.unsettledBets) parts.push('退回未结算竞猜 ' + impact.unsettledBets + ' 笔（共 ' + fmtNumber(impact.refundAmount) + ' 金币）');
  if (impact.tickets) parts.push('关闭 ' + impact.tickets + ' 张票据');
  if (impact.challengeRooms) parts.push('关闭 ' + impact.challengeRooms + ' 间约战房');
  if (impact.challengeQueue) parts.push('清退 ' + impact.challengeQueue + ' 条约战排队');
  if (!parts.length) return '这间房在平台侧没有需要清理的东西。服务器进程不受影响。';
  return '将' + parts.join('、') + '。只动平台侧记录：服务器进程不受影响，不会重启或换图。不可撤销。';
}
const describeReset = (r) =>
  '取消对局 ' + r.matchesCancelled + ' 场，关闭票据 ' + r.ticketsClosed + ' 张，关闭约战房 ' +
  r.challengeRoomsClosed + ' 个，清掉约战排队 ' + r.challengeQueueCleared + ' 人。';

function whoText(user) {
  return (user && (user.gameName || user.username)) || '—';
}

export default function Rooms() {
  const { can, refreshToken, refresh, autoRefresh, toast, setBadge } = useApp();
  const nav = useNavParams('rooms');
  const navSeq = nav ? nav.seq : 0;
  const navKey = nav ? nav.params.serverKey : '';

  const [tab, setTab] = useState('rooms');
  const [selectedKey, setSelectedKey] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [ticketState, setTicketState] = useState('all');
  const [picked, setPicked] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [resetPreview, setResetPreview] = useState(null);
  const [resetPreviewError, setResetPreviewError] = useState('');

  const canClose = can('rooms.tickets.close');
  const canKick = can('rooms.kick');
  const canReset = can('rooms.reset');
  const canVoid = can('rooms.match.void_live');
  const canCancelWaiting = can('rooms.match.cancel_waiting');
  const canServers = can('servers.manage');

  const rooms = useResource(() => api.rooms(), [refreshToken]);
  const serversRes = useResource(() => (canServers ? api.servers() : Promise.resolve(null)), [canServers, refreshToken]);
  // 15 秒轮询：页面不可见时暂停、切回来立刻补一次；上一轮没结束不发起下一轮；失败退避 + 抖动。
  usePolling(() => (rooms.loading ? null : rooms.reload()), autoRefresh && tab === 'rooms' ? 15000 : 0, Boolean(rooms.error));

  const servers = rooms.data ? rooms.data.servers : [];
  const thresholds = rooms.data ? rooms.data.thresholds : null;
  const current = servers.find((server) => server.serverKey === selectedKey) || servers[0] || null;

  useEffect(() => {
    if (rooms.data) setBadge('rooms', rooms.data.totals.withIssues);
  }, [rooms.data, setBadge]);

  // 打开复位确认框时先向服务端要影响摘要（dryRun，不写任何东西）。
  const dialogType = dialog ? dialog.type : '';
  const currentKey = current ? current.serverKey : '';
  useEffect(() => {
    if (dialogType !== 'reset' || !currentKey) {
      setResetPreview(null);
      setResetPreviewError('');
      return undefined;
    }
    let on = true;
    setResetPreview(null);
    setResetPreviewError('');
    api.resetRoom(currentKey, { dryRun: true }).then(
      (data) => {
        if (on) setResetPreview(data);
      },
      (error) => {
        if (on) setResetPreviewError((error && error.message) || '核算影响失败');
      }
    );
    return () => {
      on = false;
    };
  }, [dialogType, currentKey]);

  useEffect(() => {
    if (navKey) setSelectedKey(navKey);
  }, [navSeq, navKey]);

  useEffect(() => {
    if (current && current.serverKey !== selectedKey) setSelectedKey(current.serverKey);
  }, [current, selectedKey]);

  useEffect(() => {
    setPicked([]);
    setTicketState('all');
  }, [selectedKey]);

  const list = useMemo(() => {
    const rows = onlyIssues ? servers.filter((server) => server.verdict.level !== 'ok') : servers.slice();
    return rows.sort((a, b) => LEVEL_ORDER[a.verdict.level] - LEVEL_ORDER[b.verdict.level]);
  }, [rooms.data, onlyIssues]);

  function openDialog(next) {
    setDialogError('');
    setDialog(next);
  }

  async function run(action, title, describe) {
    setPending(true);
    setDialogError('');
    try {
      const result = await action();
      setDialog(null);
      setPicked([]);
      const text = describe ? describe(result) : '';
      toast({ tone: result && result.closed === 0 ? 'info' : 'ok', title, text });
      rooms.reload();
      refresh();
    } catch (error) {
      setDialogError((error && error.message) || '操作失败');
    } finally {
      setPending(false);
    }
  }

  if (rooms.loading && !rooms.data) return <Skeleton rows={10} />;
  if (rooms.error && !rooms.data) return <LoadError error={rooms.error} onRetry={rooms.reload} />;

  const tickets = current ? current.platform.tickets : null;
  const visibleTickets = tickets
    ? tickets.list.filter((ticket) => ticketState === 'all' || ticket.state === ticketState)
    : [];
  const allPicked = visibleTickets.length > 0 && visibleTickets.every((ticket) => picked.includes(ticket.id));
  const resetBlocked = Boolean(current && current.actions.resetNeedsAdmin && !canVoid);

  function toggleTicket(id, on) {
    setPicked((prev) => (on ? (prev.includes(id) ? prev : prev.concat(id)) : prev.filter((item) => item !== id)));
  }

  function closeDialog(body, title, description, confirmLabel) {
    openDialog({ type: 'close', body, title, description, confirmLabel });
  }

  function issueAction(issue, server) {
    const match = issue.matchId ? server.platform.matches.find((item) => item.id === issue.matchId) : null;
    const key = server.serverKey;
    switch (issue.code) {
      case 'WAITING_TOO_LONG':
      case 'ARENA_WAITING':
        return match && canCancelWaiting ? (
          <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'cancel', match })}>
            取消对局
          </Button>
        ) : null;
      case 'LIVE_BUT_EMPTY':
        if (!match) return null;
        return canVoid ? (
          <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'cancel', match })}>
            作废对局
          </Button>
        ) : (
          <span className="inline-note">需要管理员</span>
        );
      case 'OFFLINE_WITH_STATE':
      case 'CHALLENGE_LIVE_BUT_EMPTY':
        if (!canReset || !server.actions.canReset) return null;
        return resetBlocked ? (
          <span className="inline-note">需要管理员</span>
        ) : (
          <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'reset' })}>
            复位房间
          </Button>
        );
      case 'TICKETS_TOO_OLD':
        return canClose && server.platform.tickets.staleCount ? (
          <Button
            size="sm"
            onClick={() =>
              closeDialog(
                { serverKey: key, staleOnly: true },
                '清理滞留票据',
                '只关掉滞留的票据（不在服、也没跟着进行中的对局）。正在对局和已在服的不碰。',
                '清理滞留票据'
              )
            }
          >
            清理滞留票据
          </Button>
        ) : null;
      case 'SPECTATORS_OVER_LIMIT':
        return canClose ? (
          <Button
            size="sm"
            onClick={() =>
              closeDialog(
                { serverKey: key, states: ['spectating'] },
                '清理观战票据',
                '关掉这间房所有观战票据。正在进行的对局不受影响，观战的人需要重新取票。',
                '清理观战票据'
              )
            }
          >
            清理观战票据
          </Button>
        ) : null;
      case 'QUEUE_OVER_LIMIT':
        return canClose ? (
          <Button
            size="sm"
            onClick={() =>
              closeDialog(
                { serverKey: key, states: ['queued'] },
                '清理排队票据',
                '关掉这间房所有排队票据。排位队列里已经配对的人不受影响。',
                '清理排队票据'
              )
            }
          >
            清理排队票据
          </Button>
        ) : null;
      default:
        return null;
    }
  }

  function renderMatch(match) {
    const live = match.status === 'live';
    const liveSec = match.startedAt ? Math.max(0, Math.round((Date.now() - new Date(match.startedAt).getTime()) / 1000)) : match.ageSec;
    const allowed = live ? canVoid : canCancelWaiting;
    return (
      <div className="match" key={match.id}>
        <div className="match-head">
          <span className="mono">#{match.id}</span>
          <Tag tone={match.matchType === 'arena' ? 'amber' : 'info'}>{MATCH_TYPE[match.matchType] || match.matchType}</Tag>
          <Tag tone={live ? 'ok' : 'warn'} dot>
            {MATCH_STATUS[match.status] || match.status}
          </Tag>
          <span className="muted">
            {match.mode} · {match.map || '地图未定'}
          </span>
          <span className="grow" />
          <span className="muted num">{live ? '已开打 ' + fmtAgeSec(liveSec) : '已等 ' + fmtAgeSec(match.ageSec)}</span>
        </div>
        <div className="seat-row">
          {match.players.map((player) => (
            <span
              key={player.id}
              className={cx('seat', player.ready && 'is-ready', player.team === 'b' && 'is-team-b')}
              title={(player.ready ? '已准备' : '未准备') + ' · @' + player.username}
            >
              <span className="mini">{player.team === 'b' ? 'B' : 'A'}</span>
              {whoText(player)}
              {player.ready ? <Icon name="check" size={12} /> : <span className="dim">未准备</span>}
            </span>
          ))}
        </div>
        <div className="spread">
          <div className="row-wrap muted" style={{ fontSize: 12.5 }}>
            <span>
              准备 {match.readyCount}/{match.players.length}
            </span>
            <span>
              竞猜 {match.betCount} 笔{match.betUnsettled ? '（' + match.betUnsettled + ' 笔未结算）' : ''}
            </span>
            <span>奖池 {fmtNumber(match.poolTotal)}</span>
            <span>观战 {match.spectatorCount}</span>
          </div>
          {allowed ? (
            <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'cancel', match })}>
              {live ? '作废对局' : '取消对局'}
            </Button>
          ) : (
            <span className="inline-note">{live ? '进行中的对局只有管理员可以作废' : ''}</span>
          )}
        </div>
      </div>
    );
  }

  function renderDetail(server) {
    const platform = server.platform;
    const a2s = server.a2s;
    const a2sStale = thresholds && (a2s.ageSec === null || a2s.ageSec > thresholds.a2sStaleSec);
    const queueTotal = platform.challengeQueue.length + platform.rankedQueue.length;

    return (
      <div className="col" style={{ gap: 16 }}>
        <Card>
          <CardBody>
            <div className="spread">
              <div>
                <div className="row-wrap">
                  <span style={{ fontSize: 17, fontWeight: 650 }}>{server.name}</span>
                  <Tag tone={server.verdict.level} dot>
                    {LEVEL_LABEL[server.verdict.level]}
                  </Tag>
                  <Tag tone="outline">{server.mode}</Tag>
                  <Tag tone="outline">{server.isMatch ? '比赛服' : '混战服'}</Tag>
                  {server.enabled ? null : <Tag tone="warn">已下架</Tag>}
                </div>
                <div className="muted mono" style={{ marginTop: 4 }}>
                  {server.serverKey} · {server.ip}:{server.port}
                </div>
              </div>
              <span className="inline-note">数据时间 {fmtTime(rooms.data.generatedAt)}</span>
            </div>

            <div className="col" style={{ gap: 8, marginTop: 14 }}>
              {server.verdict.issues.length ? (
                server.verdict.issues.map((issue, index) => (
                  <div key={issue.code + ':' + (issue.matchId || index)} className={cx('issue', 'is-' + issue.level)}>
                    <Icon name={issue.level === 'bad' ? 'alert' : 'info'} size={16} />
                    <div className="issue-text">
                      <div>{issue.text}</div>
                      {ISSUE_HINTS[issue.code] ? <div className="inline-note">{ISSUE_HINTS[issue.code]}</div> : null}
                    </div>
                    <div className="issue-action">{issueAction(issue, server)}</div>
                  </div>
                ))
              ) : (
                <Banner tone="ok">平台记的和服务器上的一致，这间房不用处理。</Banner>
              )}
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead title="对账" sub="左边是平台数据库里记的，右边是服务器自己报的" icon="sliders" />
          <CardBody>
            <div className="compare">
              <div className="compare-col">
                <div className="compare-title">
                  <Icon name="layers" size={14} />
                  平台侧
                </div>
                <div className="stat-row">
                  <Stat label="对局" value={platform.matches.length} />
                  <Stat label="票据" value={platform.tickets.total} />
                  <Stat label="约战房" value={platform.challengeRooms.length} />
                  <Stat label="排队" value={queueTotal} />
                  <Stat label="有效凭证" value={platform.activeTokens} />
                </div>
                <div className="chip-list" style={{ marginTop: 10 }}>
                  {TICKET_KEYS.filter((state) => platform.tickets.counts[state] > 0).map((state) => (
                    <Tag key={state} tone={TICKET_TONES[state] || undefined}>
                      {TICKET_STATES[state]} {platform.tickets.counts[state]}
                    </Tag>
                  ))}
                  {platform.tickets.staleCount ? <Tag tone="warn">滞留 {platform.tickets.staleCount}</Tag> : null}
                  {platform.tickets.orphaned ? <Tag tone="warn">孤儿 {platform.tickets.orphaned}</Tag> : null}
                  {platform.tickets.total === 0 ? <span className="inline-note">没有票据</span> : null}
                </div>
              </div>
              <div className="compare-col">
                <div className="compare-title">
                  <Icon name="rooms" size={14} />
                  服务器侧
                </div>
                <div className="stat-row">
                  <Stat label="状态" value={a2s.online ? '在线' : '离线'} />
                  <Stat label="玩家" value={a2s.players + ' / ' + a2s.maxPlayers} />
                  <Stat label="地图" value={a2s.map || '—'} />
                  <Stat label="延迟" value={a2s.pingMs ? a2s.pingMs + ' ms' : '—'} />
                </div>
                <div className="inline-note" style={{ marginTop: 10 }}>
                  状态更新于 {a2s.ageSec === null ? '—' : fmtAgeSec(a2s.ageSec) + '前'}
                  {a2sStale ? ' · 已过期，服务器可能没在跑或探测没通' : ''}
                </div>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead
            title="对局"
            sub="等待开赛和进行中的"
            icon="swords"
            actions={<Tag tone="outline">{platform.matches.length} 场</Tag>}
          />
          <CardBody>
            {platform.matches.length ? (
              <div className="col" style={{ gap: 10 }}>
                {platform.matches.map(renderMatch)}
              </div>
            ) : (
              <Empty title="这间房没有对局" text="平台侧没有等待开赛或进行中的对局。" icon="swords" />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHead
            title="票据"
            sub="进服、排队、观战都算"
            icon="ticket"
            actions={<Tag tone="outline">{platform.tickets.total} 张</Tag>}
          />
          <CardBody flush>
            <div className="toolbar" style={{ padding: '10px 16px' }}>
              <Seg
                value={ticketState}
                onChange={(value) => {
                  setTicketState(value);
                  setPicked([]);
                }}
                options={[{ value: 'all', label: '全部', count: platform.tickets.total }].concat(
                  TICKET_KEYS.map((state) => ({ value: state, label: TICKET_STATES[state], count: platform.tickets.counts[state] }))
                )}
              />
              <span className="spacer" />
              {canClose ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="filter"
                  disabled={!platform.tickets.staleCount}
                  onClick={() =>
                    closeDialog(
                      { serverKey: server.serverKey, staleOnly: true },
                      '清理滞留票据',
                      '只关掉滞留的票据（不在服、也没跟着进行中的对局）。正在对局和已在服的不碰。',
                      '清理滞留票据'
                    )
                  }
                >
                  清理滞留{platform.tickets.staleCount ? '（' + platform.tickets.staleCount + '）' : ''}
                </Button>
              ) : null}
            </div>

            {picked.length ? (
              <div className="bulkbar">
                <span>
                  已选 <span className="count">{picked.length}</span> 张
                </span>
                <span className="grow" />
                <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
                  取消选择
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon="ban"
                  onClick={() =>
                    closeDialog(
                      { ticketIds: picked },
                      '关闭选中的票据',
                      '选中的 ' + picked.length + ' 张票据会被关闭。持票人下次进服要重新取票。',
                      '关闭票据'
                    )
                  }
                >
                  关闭选中的票据
                </Button>
              </div>
            ) : null}

            {visibleTickets.length ? (
              <div className="table-wrap">
                <table className="table is-compact">
                  <thead>
                    <tr>
                      <th className="is-tight">
                        <Checkbox
                          checked={allPicked}
                          indeterminate={picked.length > 0}
                          disabled={!canClose}
                          label="全选"
                          onChange={(on) => setPicked(on ? visibleTickets.map((ticket) => ticket.id) : [])}
                        />
                      </th>
                      <th>票据</th>
                      <th>玩家</th>
                      <th>用途</th>
                      <th>状态</th>
                      <th>关联对局</th>
                      <th className="is-num">已挂</th>
                      <th className="is-actions">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTickets.map((ticket) => (
                      <tr key={ticket.id} className={cx(picked.includes(ticket.id) && 'is-selected')}>
                        <td className="is-tight">
                          <Checkbox
                            checked={picked.includes(ticket.id)}
                            disabled={!canClose}
                            label={'选择票据 ' + ticket.id}
                            onChange={(on) => toggleTicket(ticket.id, on)}
                          />
                        </td>
                        <td className="mono">#{ticket.id}</td>
                        <td>
                          <div className="who-tag">
                            <span className="avatar">{whoText(ticket).slice(0, 1)}</span>
                            <div>
                              <div>{whoText(ticket)}</div>
                              <div className="mono dim">@{ticket.username}</div>
                            </div>
                          </div>
                        </td>
                        <td className="nowrap">{TICKET_PURPOSE[ticket.purpose] || ticket.purpose}</td>
                        <td className="nowrap">
                          <Tag tone={TICKET_TONES[ticket.state] || undefined}>{TICKET_STATES[ticket.state] || ticket.state}</Tag>
                        </td>
                        <td className="mono nowrap">{ticket.matchId ? '#' + ticket.matchId : '—'}</td>
                        <td className="is-num nowrap">{fmtAgeSec(ticket.ageSec)}</td>
                        <td className="is-actions">
                          <Button
                            size="sm"
                            variant="quiet"
                            icon="ban"
                            disabled={!canClose}
                            onClick={() =>
                              closeDialog(
                                { ticketIds: [ticket.id] },
                                '关闭票据 #' + ticket.id,
                                '关掉 ' + whoText(ticket) + ' 的这张票。他下次进服要重新取票。',
                                '关闭票据'
                              )
                            }
                          >
                            关闭
                          </Button>
                          <Button
                            size="sm"
                            variant="quiet"
                            icon="kick"
                            disabled={!canKick}
                            onClick={() => openDialog({ type: 'kick', ticket })}
                          >
                            撤销准入
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty
                title={platform.tickets.total ? '这个状态下没有票据' : '这间房没有票据'}
                text={platform.tickets.total ? '换个状态筛选看看。' : '平台侧没有有效票据。'}
                icon="ticket"
              />
            )}

            {platform.tickets.listTruncated ? (
              <div className="inline-note" style={{ padding: '8px 16px' }}>
                票据太多，这里只显示一部分；按服务器或状态批量清理不受显示条数影响。
              </div>
            ) : null}
          </CardBody>
        </Card>

        <div className="split-2">
          <Card>
            <CardHead title="约战房" sub="随「复位房间」一起关闭" icon="users" />
            <CardBody>
              {platform.challengeRooms.length ? (
                platform.challengeRooms.map((room) => (
                  <div className="list-row" key={room.id}>
                    <div className="grow">
                      <div className="main-text">
                        {room.title}　<span className="mono dim">#{room.id}</span>
                      </div>
                      <div className="sub-text">
                        {room.mode} · {room.map || '地图未定'} · 房主 {room.host || '—'} · {room.players}/{room.maxPlayers} 人（{room.ready} 已准备）·
                        观战 {room.spectators} · 限时 {Math.round(room.timeLimitSec / 60)} 分钟
                      </div>
                    </div>
                    <Tag tone={room.status === 'live' ? 'ok' : 'warn'} dot>
                      {room.status === 'live' ? '进行中' : '等待中'}
                    </Tag>
                  </div>
                ))
              ) : (
                <Empty title="没有约战房" text="这间房现在没有等待或进行中的约战。" icon="users" />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHead title="排队" sub="约战排队，和已配到本服对局的排位队列" icon="clock" />
            <CardBody>
              {queueTotal ? (
                <div className="col" style={{ gap: 8 }}>
                  {platform.challengeQueue.map((row) => (
                    <div className="list-row" key={'c' + row.id}>
                      <div className="grow">
                        <div className="main-text">{whoText(row)}</div>
                        <div className="sub-text">约战排队 · 已等 {fmtAgeSec(row.ageSec)}</div>
                      </div>
                      <Tag tone="info">约战</Tag>
                    </div>
                  ))}
                  {platform.rankedQueue.map((row) => (
                    <div className="list-row" key={'r' + row.userId}>
                      <div className="grow">
                        <div className="main-text">{whoText(row)}</div>
                        <div className="sub-text">
                          排位 {row.mode} · 已等 {fmtAgeSec(row.elapsedSec)}
                          {row.matchedMatchId ? ' · 已配到 #' + row.matchedMatchId : ''}
                        </div>
                      </div>
                      <Tag tone="amber">排位</Tag>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty title="没人排队" text="这间房没有排队的人。" icon="clock" />
              )}
            </CardBody>
          </Card>
        </div>

        <div className="danger-zone">
          <div className="spread">
            <div>
              <div style={{ fontWeight: 650 }}>复位房间</div>
              <div className="inline-note">
                把平台侧的对局、票据、约战房和排队全部归零，服务器进程不受影响。不可撤销。
              </div>
            </div>
            <Button
              variant="danger"
              icon="reset"
              disabled={!canReset || !server.actions.canReset || resetBlocked}
              onClick={() => openDialog({ type: 'reset' })}
            >
              复位房间
            </Button>
          </div>
          {resetBlocked ? (
            <div className="inline-note" style={{ marginTop: 8 }}>
              这间房有进行中的对局或约战，运营不能复位；请管理员处理。
            </div>
          ) : null}
          {!server.actions.canReset ? (
            <div className="inline-note" style={{ marginTop: 8 }}>
              这间房在平台侧没有对局、票据或排队，不需要复位。
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'rooms', label: '房间对账', icon: 'rooms' },
          canServers ? { value: 'servers', label: '服务器登记', icon: 'sliders' } : null,
        ]}
      />

      {tab === 'rooms' ? (
        <div className="rooms">
          <div className="col" style={{ gap: 10 }}>
            <Seg
              value={onlyIssues ? 'issues' : 'all'}
              onChange={(value) => setOnlyIssues(value === 'issues')}
              options={[
                { value: 'all', label: '全部', count: servers.length },
                { value: 'issues', label: '要处理', count: rooms.data.totals.withIssues },
              ]}
            />
            <div className="room-list">
              {list.map((server) => (
                <button
                  key={server.serverKey}
                  type="button"
                  className={cx(
                    'room-card',
                    current && current.serverKey === server.serverKey && 'is-active',
                    server.verdict.level !== 'ok' && 'is-' + server.verdict.level
                  )}
                  onClick={() => setSelectedKey(server.serverKey)}
                >
                  <div className="spread">
                    <span className="room-name">{server.name}</span>
                    <Tag tone={server.verdict.level}>{LEVEL_LABEL[server.verdict.level]}</Tag>
                  </div>
                  <div className="room-meta">
                    <span className="row" style={{ gap: 5 }}>
                      <span className={cx('dot', server.a2s.online ? 'is-ok' : 'is-off')} />
                      {server.a2s.online ? '在线' : '离线'} · {server.a2s.players}/{server.a2s.maxPlayers}
                    </span>
                    <span>对局 {server.platform.matches.length}</span>
                    <span>票据 {server.platform.tickets.total}</span>
                    {server.platform.tickets.staleCount ? (
                      <span className="tag is-warn">滞留 {server.platform.tickets.staleCount}</span>
                    ) : null}
                  </div>
                  {server.enabled ? null : <div className="inline-note">已下架</div>}
                </button>
              ))}
              {list.length === 0 ? <Empty title="没有要处理的房间" icon="check" /> : null}
            </div>
            <div className="inline-note">每 15 秒自动刷新一次；右上角可以关掉自动刷新。</div>
          </div>

          <div>{current ? renderDetail(current) : <Empty title="没有服务器" text="先在「服务器登记」里添加服务器。" icon="rooms" />}</div>
        </div>
      ) : (
        <ServersTab resource={serversRes} onChanged={() => { serversRes.reload(); rooms.reload(); refresh(); }} />
      )}

      {dialog && dialog.type === 'cancel' && current ? (
        <ActionDialog
          open
          title={(dialog.match.status === 'live' ? '作废进行中的对局 #' : '取消对局 #') + dialog.match.id}
          description="对局作废、不计分；未结算的竞猜原路退回，排队和观战清空，关联票据关闭。"
          confirmLabel={dialog.match.status === 'live' ? '作废对局' : '取消对局'}
          tone="danger"
          requireText={dialog.match.status === 'live' ? String(dialog.match.id) : undefined}
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) =>
            run(() => api.cancelMatch(dialog.match.id, { reason }), '对局 #' + dialog.match.id + ' 已作废', describeCancel)
          }
        />
      ) : null}

      {dialog && dialog.type === 'close' ? (
        <ActionDialog
          open
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirmLabel}
          tone="danger"
          reason={{ required: false }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) => run(() => api.closeTickets({ ...dialog.body, reason }), dialog.title + '已执行', describeClose)}
        />
      ) : null}

      {dialog && dialog.type === 'kick' && current ? (
        <ActionDialog
          open
          title={'撤销 ' + whoText(dialog.ticket) + ' 在 ' + current.name + ' 的房间准入'}
          description="关闭他在这间房的票据，并作废这间房的进服凭证（含复用窗口）。已经在游戏里的玩家不会被强制断开连接——他下次进服要重新取票。"
          confirmLabel="撤销房间准入"
          tone="danger"
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) =>
            run(() => api.kickFromRoom(current.serverKey, { userId: dialog.ticket.userId, reason }), '已撤销房间准入', describeKick)
          }
        />
      ) : null}

      {dialog && dialog.type === 'reset' && current ? (
        <ActionDialog
          open
          title={'复位 ' + current.name}
          description={
            resetPreviewError
              ? '核算影响失败：' + resetPreviewError + '。仍可按服务器标识确认后复位。'
              : describeResetPreview(resetPreview)
          }
          confirmLabel="复位房间"
          tone="danger"
          requireText={current.serverKey}
          requireLabel={'输入服务器标识 ' + current.serverKey + ' 确认'}
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) =>
            run(() => api.resetRoom(current.serverKey, { confirm: current.serverKey, reason }), '房间已复位', describeReset)
          }
        />
      ) : null}
    </div>
  );
}

/* ---------- 服务器登记 ---------- */

function ServersTab({ resource, onChanged }) {
  const { toast, toastError } = useApp();
  const [editing, setEditing] = useState(null); // null | { server } | { server: null }
  const [busyKey, setBusyKey] = useState('');

  const rows = resource.data ? resource.data.servers : [];

  async function toggleEnabled(server, enabled) {
    setBusyKey(server.serverKey);
    try {
      await api.patchServer(server.serverKey, { enabled });
      toast({ tone: 'ok', title: enabled ? '已上架' : '已下架', text: server.name });
      onChanged();
    } catch (error) {
      toastError(error, '改不了服务器状态');
    } finally {
      setBusyKey('');
    }
  }

  if (resource.loading && !resource.data) return <Skeleton rows={6} />;
  if (resource.error && !resource.data) return <LoadError error={resource.error} onRetry={resource.reload} />;

  return (
    <Card>
      <CardHead
        title="服务器登记"
        sub="下架的服务器不会出现在玩家启动器的服务器列表里"
        icon="sliders"
        actions={
          <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing({ server: null })}>
            登记服务器
          </Button>
        }
      />
      <CardBody flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>名称</th>
                <th>地址</th>
                <th>模式</th>
                <th className="is-num">排序</th>
                <th>服务器状态</th>
                <th>上架</th>
                <th className="is-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((server) => (
                <tr key={server.serverKey}>
                  <td>
                    <div>{server.name}</div>
                    <div className="mono dim">{server.serverKey}</div>
                  </td>
                  <td className="mono">
                    {server.ip}:{server.port}
                  </td>
                  <td>
                    <Tag tone="outline">{server.mode}</Tag>
                  </td>
                  <td className="is-num">{server.sort}</td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={cx('dot', server.online ? 'is-ok' : 'is-off')} />
                      {server.online ? '在线' : '离线'} · {server.players}/{server.maxPlayers}
                      {server.map ? ' · ' + server.map : ''}
                    </span>
                    <div className="inline-note">更新于 {fmtDateTime(server.updatedAt)}</div>
                  </td>
                  <td>
                    <Switch
                      checked={server.enabled}
                      disabled={busyKey === server.serverKey}
                      label={'上架 ' + server.name}
                      onChange={(next) => toggleEnabled(server, next)}
                    />
                  </td>
                  <td className="is-actions">
                    <Button size="sm" variant="quiet" icon="edit" onClick={() => setEditing({ server })}>
                      修改
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 ? <Empty title="还没有登记服务器" text="点右上角登记第一台。" icon="rooms" /> : null}
      </CardBody>

      {editing ? (
        <ServerForm
          server={editing.server}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      ) : null}
    </Card>
  );
}

function ServerForm({ server, onClose, onSaved }) {
  const { toast, toastError } = useApp();
  const isNew = !server;
  const [form, setForm] = useState({
    serverKey: isNew ? '' : server.serverKey,
    name: isNew ? '' : server.name,
    ip: isNew ? '' : server.ip,
    port: isNew ? 27015 : server.port,
    mode: isNew ? '单挑' : server.mode,
    sort: isNew ? 10 : server.sort,
    enabled: isNew ? true : server.enabled,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  async function save() {
    setPending(true);
    setError('');
    try {
      const body = {
        name: form.name.trim(),
        ip: form.ip.trim(),
        port: Number(form.port),
        mode: form.mode.trim(),
        sort: Number(form.sort) || 0,
        enabled: Boolean(form.enabled),
      };
      if (isNew) {
        await api.addServer({ ...body, serverKey: form.serverKey.trim() });
        toast({ tone: 'ok', title: '服务器已登记', text: body.name });
      } else {
        await api.patchServer(server.serverKey, body);
        toast({ tone: 'ok', title: '服务器已修改', text: body.name });
      }
      onSaved();
    } catch (err) {
      const message = (err && err.message) || '保存失败';
      setError(message);
      toastError(err, '服务器没保存上');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={isNew ? '登记服务器' : '修改 ' + server.name}
      sub={isNew ? '标识登记后不能改' : server.serverKey}
      onClose={pending ? () => {} : onClose}
      footer={
        <>
          <span className="spacer" />
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button variant="primary" loading={pending} onClick={save}>
            保存
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <div className="form-grid">
          <Field label="服务器标识" hint={isNew ? '小写字母、数字、_ 或 -' : '登记后不能改'}>
            <Input value={form.serverKey} onChange={set('serverKey')} className="mono" disabled={!isNew} placeholder="fcx-1v1-9" />
          </Field>
          <Field label="名称">
            <Input value={form.name} onChange={set('name')} placeholder="五区 · 单挑" />
          </Field>
          <Field label="IP / 域名">
            <Input value={form.ip} onChange={set('ip')} className="mono" placeholder="114.215.42.18" />
          </Field>
          <Field label="端口">
            <Input type="number" value={form.port} onChange={set('port')} className="mono" />
          </Field>
          <Field label="模式">
            <Input value={form.mode} onChange={set('mode')} placeholder="单挑 / 2v2 / 混战" />
          </Field>
          <Field label="排序" hint="数字越小越靠前">
            <Input type="number" value={form.sort} onChange={set('sort')} className="mono" />
          </Field>
        </div>
        <span className="row">
          <Switch checked={form.enabled} onChange={set('enabled')} label="上架" />
          <span>上架（玩家能在启动器里看到）</span>
        </span>
        {error ? <Banner tone="bad">{error}</Banner> : null}
      </div>
    </Modal>
  );
}
