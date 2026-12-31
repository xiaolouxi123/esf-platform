import { useEffect } from 'react';
import { useApp } from '../app/context';
import { api } from '../lib/client';
import { useResource } from '../lib/hooks';
import { Banner, Card, CardBody, CardHead, Empty, Icon, Kpi, Skeleton, Tag, cx } from '../ui';
import { fmtDateTime, fmtNumber } from '../lib/format';

const LEVEL_LABEL = { bad: '有异常', warn: '需要注意', ok: '正常' };

export default function Overview() {
  const { overview: data, can, navigate, refreshToken, setBadge } = useApp();
  const canRooms = can('rooms.view');
  const rooms = useResource(() => (canRooms ? api.rooms() : Promise.resolve(null)), [canRooms, refreshToken]);

  useEffect(() => {
    if (rooms.data) setBadge('rooms', rooms.data.totals.withIssues);
  }, [rooms.data, setBadge]);

  if (!data) return <Skeleton rows={8} />;

  const trouble = rooms.data
    ? rooms.data.servers.filter((server) => server.verdict.level !== 'ok')
    : [];

  const todo = [
    {
      key: 'assets',
      label: '待审资源',
      count: data.assets.pending,
      text: '玩家投稿还没人看',
      go: () => navigate('assets', { tab: 'queue' }),
    },
    {
      key: 'versions',
      label: '新版本待审',
      count: data.assets.pendingVersions,
      text: '已上架资源的更新包',
      go: () => navigate('assets', { tab: 'versions' }),
    },
    {
      key: 'reports',
      label: '待处理举报',
      count: data.reports.open,
      text: '聊天与私信举报',
      go: () => navigate('users', { tab: 'reports' }),
    },
    {
      key: 'stale',
      label: '滞留票据',
      count: data.rooms.staleTickets,
      text: '不在服、也没跟着对局的票',
      go: () => navigate('rooms'),
    },
    {
      key: 'waiting',
      label: '等太久的对局',
      count: data.rooms.staleWaitingMatches,
      text: '一直不开赛',
      go: () => navigate('rooms'),
    },
  ].filter((item) => item.count > 0);

  return (
    <div className="stack-24">
      <div className="kpi-grid">
        <Kpi
          label="在线服务器"
          icon="rooms"
          value={data.servers.online}
          unit={'/ ' + data.servers.total}
          foot={'已上架 ' + data.servers.enabled + ' 台'}
          onClick={canRooms ? () => navigate('rooms') : undefined}
        />
        <Kpi
          label="对局"
          icon="swords"
          value={data.rooms.liveMatches}
          unit="场进行中"
          foot={'等待开赛 ' + data.rooms.waitingMatches + ' 场'}
          tone={data.rooms.staleWaitingMatches ? 'warn' : undefined}
          onClick={canRooms ? () => navigate('rooms') : undefined}
        />
        <Kpi
          label="有效票据"
          icon="ticket"
          value={data.rooms.activeTickets}
          unit="张"
          foot={data.rooms.staleTickets ? data.rooms.staleTickets + ' 张滞留' : '没有滞留'}
          tone={data.rooms.staleTickets ? 'warn' : undefined}
          onClick={canRooms ? () => navigate('rooms') : undefined}
        />
        <Kpi
          label="待审资源"
          icon="assets"
          value={data.assets.pending}
          unit="个"
          foot={'新版本 ' + data.assets.pendingVersions + ' 个'}
          tone={data.assets.pending ? 'warn' : undefined}
          onClick={can('assets.review') ? () => navigate('assets', { tab: 'queue' }) : undefined}
        />
        <Kpi
          label="待处理举报"
          icon="flag"
          value={data.reports.open}
          unit="条"
          foot="聊天与私信"
          tone={data.reports.open ? 'warn' : undefined}
          onClick={can('reports.view') ? () => navigate('users', { tab: 'reports' }) : undefined}
        />
        <Kpi label="今日进服" icon="play" value={data.sessions.today} unit="人次" foot={'累计 ' + fmtNumber(data.sessions.total) + ' 次'} />
        <Kpi label="今日凭证" icon="key" value={data.tokens.today} unit="张" foot="签发的进服凭证" />
        <Kpi
          label="账号"
          icon="users"
          value={fmtNumber(data.users.total)}
          unit="个"
          foot={'封禁 ' + data.users.banned + ' · 作者 ' + data.users.creators + ' · 运营 ' + data.users.ops}
          onClick={can('users.view') ? () => navigate('users') : undefined}
        />
      </div>

      <div className="split-2">
        {canRooms ? (
          <Card>
            <CardHead
              title="需要处理的房间"
              sub={trouble.length ? trouble.length + ' 间房对不上账' : '平台记的和服务器上的一致'}
              icon="alert"
            />
            <CardBody>
              {rooms.loading && !rooms.data ? <Skeleton rows={4} /> : null}
              {rooms.error ? <Banner tone="bad">{(rooms.error && rooms.error.message) || '房态加载失败'}</Banner> : null}
              {rooms.data && !trouble.length ? (
                <Empty title="没有要处理的房间" text="所有服务器的平台状态都和实际对得上。" icon="check" />
              ) : null}
              {trouble.map((server) => (
                <button
                  key={server.serverKey}
                  type="button"
                  className="list-row"
                  onClick={() => navigate('rooms', { serverKey: server.serverKey })}
                >
                  <span className={cx('dot', 'is-' + server.verdict.level)} />
                  <div className="grow">
                    <div className="main-text">
                      {server.name}　<span className="mono dim">{server.serverKey}</span>
                    </div>
                    <div className="sub-text">
                      {server.verdict.issues[0].text}
                      {server.verdict.issues.length > 1 ? '　还有 ' + (server.verdict.issues.length - 1) + ' 项' : ''}
                    </div>
                  </div>
                  <Tag tone={server.verdict.level}>{LEVEL_LABEL[server.verdict.level]}</Tag>
                  <Icon name="chevron-right" size={15} />
                </button>
              ))}
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <CardHead title="待办" sub={todo.length ? '点一下直接去处理' : '今天清完了'} icon="inbox" />
          <CardBody>
            {todo.length ? (
              todo.map((item) => (
                <button key={item.key} type="button" className="list-row" onClick={item.go}>
                  <span className="kpi-value" style={{ fontSize: 20, minWidth: 34, textAlign: 'right' }}>
                    {item.count}
                  </span>
                  <div className="grow">
                    <div className="main-text">{item.label}</div>
                    <div className="sub-text">{item.text}</div>
                  </div>
                  <Icon name="chevron-right" size={15} />
                </button>
              ))
            ) : (
              <Empty title="没有待办" text="待审资源、举报、滞留票据都清完了。" icon="check" />
            )}
          </CardBody>
        </Card>
      </div>

      {rooms.data ? (
        <Banner tone="info" icon="sliders">
          房态对账的判定标准：等开赛超过 {rooms.data.thresholds.waitingStaleMin} 分钟算「等太久」；擂台局开出来后等准备超过{' '}
          {rooms.data.thresholds.arenaNoticeSec} 秒才提醒；平台记为进行中、服务器却 0 人超过{' '}
          {rooms.data.thresholds.liveEmptyMin} 分钟算异常；票据滞留超过 {rooms.data.thresholds.ticketStaleMin} 分钟才提醒；服务器状态超过{' '}
          {rooms.data.thresholds.a2sStaleSec} 秒没更新就当作过期。数据时间 {fmtDateTime(rooms.data.generatedAt)}。
        </Banner>
      ) : null}

      <div className="inline-note">
        值班台只显示你有权限看到的部分；看不到的模块说明当前角色没有对应能力。
      </div>
    </div>
  );
}
