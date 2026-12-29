import { useEffect, useState } from 'react';
import { useApp, useNavParams } from '../app/context';
import { api } from '../lib/client';
import { useDebounced, useResource } from '../lib/hooks';
import {
  ActionDialog,
  Banner,
  Button,
  Card,
  CardBody,
  CardHead,
  Checkbox,
  CopyButton,
  Drawer,
  Empty,
  Field,
  Icon,
  Input,
  KV,
  LoadError,
  MiniTable,
  Modal,
  Pagination,
  Search,
  Seg,
  Select,
  Skeleton,
  Stat,
  Tag,
  Tabs,
  cx,
} from '../ui';
import {
  ASSET_KINDS,
  ASSET_STATUS,
  MATCH_STATUS,
  MATCH_TYPE,
  ROLE_LABELS,
  ROLE_TONES,
  SANCTION_KINDS,
  TICKET_PURPOSE,
  TICKET_STATES,
  USER_STATUS,
  actionLabel,
  fmtAgeSec,
  fmtDate,
  fmtDateTime,
  fmtDuration,
  fmtNumber,
  fmtRelative,
} from '../lib/format';

const REPORT_STATUS = { open: '待处理', resolved: '已处理', dismissed: '已驳回' };
const REPORT_KIND = { chat: '聊天', dm: '私信' };
const RESULT_LABELS = { win: '胜', loss: '负', draw: '平' };

const BATCH_ONE = { warn: '警告', mute: '禁言', ban: '封禁账号', unban: '解封账号', kick: '强制下线', role: '调整角色' };
const BATCH_MANY = { warn: '批量警告', mute: '批量禁言', ban: '批量封禁', unban: '批量解封', kick: '批量强制下线', role: '批量改角色' };
const BATCH_HINTS = {
  warn: '给对方发一条警告，不限制账号。',
  mute: '禁言期间不能发聊天和私信。',
  ban: '封禁后账号不能登录。选「永久」会一直封着，直到有人解封。',
  unban: '解封会同时撤销还生效的封禁处罚。',
  kick: '让对方当前的登录立刻失效，需要重新登录。',
  role: '角色决定对方能在平台里做什么。改完立刻生效，对方需要重新登录。',
};
const MUTE_DAYS = [
  { value: '1', label: '1 天' },
  { value: '3', label: '3 天' },
  { value: '7', label: '7 天' },
  { value: '30', label: '30 天' },
];
const BAN_DAYS = MUTE_DAYS.concat([{ value: '0', label: '永久（直到解封）' }]);

function displayName(user) {
  return (user && (user.gameName || user.username)) || '—';
}

const describeBatch = (r) =>
  '成功 ' + r.ok + ' 个，失败 ' + r.failed + ' 个' +
  (r.failed ? '：' + r.results.filter((item) => !item.ok).slice(0, 3).map((item) => (item.username || '#' + item.id) + ' ' + item.error).join('；') : '');

export default function Users() {
  const { can } = useApp();
  const nav = useNavParams('users');
  const navSeq = nav ? nav.seq : 0;
  const navTab = nav ? nav.params.tab : '';
  const [tab, setTab] = useState('players');

  useEffect(() => {
    if (navTab) setTab(navTab);
  }, [navSeq, navTab]);

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'players', label: '玩家与账号', icon: 'users' },
          can('reports.view') ? { value: 'reports', label: '举报与处罚', icon: 'flag' } : null,
        ]}
      />
      {tab === 'players' ? <PlayersTab /> : <ReportsTab />}
    </div>
  );
}

/* ================= 玩家与账号 ================= */

function SortTh({ label, field, sort, order, onSort, numeric }) {
  const active = sort === field;
  return (
    <th className={cx(numeric && 'is-num')}>
      <button type="button" className={cx('sort-btn', active && 'is-active')} onClick={() => onSort(field)}>
        {label}
        {active ? <Icon name={order === 'asc' ? 'arrow-up' : 'arrow-down'} size={13} /> : null}
      </button>
    </th>
  );
}

function PlayersTab() {
  const { can, canActOn, caps, user: me, refreshToken, refresh, toast, toastError } = useApp();
  const [q, setQ] = useState('');
  const keyword = useDebounced(q, 300);
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('lastLoginAt');
  const [order, setOrder] = useState('desc');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [days, setDays] = useState('1');
  const [nextRole, setNextRole] = useState('');
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [temp, setTemp] = useState(null);

  const query = { page, pageSize, sort, order };
  if (keyword) query.q = keyword;
  if (role) query.role = role;
  if (status) query.status = status;
  const list = useResource(() => api.users(query), [keyword, role, status, sort, order, page, pageSize, refreshToken]);

  const rows = list.data ? list.data.users : [];
  const total = list.data ? list.data.total : 0;
  const allPicked = rows.length > 0 && rows.every((user) => picked.includes(user.id));

  const assignable = caps && caps.limits ? caps.limits.assignableRoles.map((item) => ({ value: item, label: ROLE_LABELS[item] || item })) : [];
  const canBatch = can('users.batch');

  function onSort(field) {
    if (sort === field) {
      setOrder(order === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(field);
      setOrder(field === 'id' || field === 'role' ? 'asc' : 'desc');
    }
    setPage(1);
  }

  function togglePick(id, on) {
    setPicked((prev) => (on ? (prev.includes(id) ? prev : prev.concat(id)) : prev.filter((item) => item !== id)));
  }

  function openDialog(next) {
    setDialogError('');
    setNextRole(next.user ? next.user.role : '');
    setDays(next.action === 'ban' ? '7' : '1');
    setDialog(next);
  }

  async function run(action, title, describe, after) {
    setPending(true);
    setDialogError('');
    try {
      const result = await action();
      setDialog(null);
      setPicked([]);
      toast({ tone: result && result.failed ? 'warn' : 'ok', title, text: describe ? describe(result) : '' });
      list.reload();
      refresh();
      if (after) after(result);
    } catch (error) {
      setDialogError((error && error.message) || '操作失败');
    } finally {
      setPending(false);
    }
  }

  function batchDialog() {
    if (!dialog || dialog.type !== 'batch') return null;
    const many = dialog.ids.length > 1;
    const title = (many ? BATCH_MANY : BATCH_ONE)[dialog.action];
    const needsDays = dialog.action === 'mute' || dialog.action === 'ban';
    return (
      <ActionDialog
        open
        title={title + (many ? '（' + dialog.ids.length + ' 个账号）' : '')}
        description={BATCH_HINTS[dialog.action]}
        confirmLabel={title}
        tone={dialog.action === 'ban' ? 'danger' : 'primary'}
        reason={{ required: true }}
        pending={pending}
        error={dialogError}
        disabled={dialog.action === 'role' && (!nextRole || nextRole === (dialog.user && dialog.user.role))}
        onClose={() => setDialog(null)}
        onConfirm={({ reason }) => {
          const body = { userIds: dialog.ids, action: dialog.action, reason };
          if (needsDays) body.days = Number(days);
          if (dialog.action === 'role') body.role = nextRole;
          return run(() => api.batchUsers(body), title + '已执行', describeBatch);
        }}
      >
        {needsDays ? (
          <Field label="时长">
            <Select value={days} onChange={setDays} options={dialog.action === 'ban' ? BAN_DAYS : MUTE_DAYS} />
          </Field>
        ) : null}
        {dialog.action === 'role' ? (
          <Field label="改成什么角色">
            <Select value={nextRole} onChange={setNextRole} options={assignable} placeholder="请选择" />
          </Field>
        ) : null}
      </ActionDialog>
    );
  }

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="toolbar">
            <Search value={q} onChange={(value) => { setQ(value); setPage(1); }} placeholder="搜昵称、用户名或 ID" />
            <Select
              value={role}
              onChange={(value) => { setRole(value); setPage(1); }}
              options={Object.keys(ROLE_LABELS).map((key) => ({ value: key, label: ROLE_LABELS[key] }))}
              placeholder="全部角色"
              className="is-sm"
              style={{ width: 120 }}
            />
            <Select
              value={status}
              onChange={(value) => { setStatus(value); setPage(1); }}
              options={Object.keys(USER_STATUS).map((key) => ({ value: key, label: USER_STATUS[key] }))}
              placeholder="全部状态"
              className="is-sm"
              style={{ width: 120 }}
            />
            <span className="spacer" />
            {q || role || status ? (
              <Button size="sm" variant="ghost" onClick={() => { setQ(''); setRole(''); setStatus(''); setPage(1); }}>
                清空筛选
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
          </div>
        </CardBody>

        {picked.length && canBatch ? (
          <div className="bulkbar">
            <span>
              已选 <span className="count">{picked.length}</span> 个账号
            </span>
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
              取消选择
            </Button>
            {can('users.sanction') ? (
              <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'batch', action: 'warn', ids: picked })}>
                警告
              </Button>
            ) : null}
            {can('users.sanction') ? (
              <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'batch', action: 'mute', ids: picked })}>
                禁言
              </Button>
            ) : null}
            {can('users.ban') ? (
              <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'batch', action: 'ban', ids: picked })}>
                封禁
              </Button>
            ) : null}
            {can('users.unban') ? (
              <Button size="sm" variant="ok" onClick={() => openDialog({ type: 'batch', action: 'unban', ids: picked })}>
                解封
              </Button>
            ) : null}
            {can('users.kick') ? (
              <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'batch', action: 'kick', ids: picked })}>
                强制下线
              </Button>
            ) : null}
            {can('users.role') ? (
              <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'batch', action: 'role', ids: picked })}>
                改角色
              </Button>
            ) : null}
          </div>
        ) : null}

        {list.error && !list.data ? (
          <CardBody>
            <LoadError error={list.error} onRetry={list.reload} />
          </CardBody>
        ) : null}

        {list.loading && !list.data ? <Skeleton rows={8} /> : null}

        {list.data ? (
          rows.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="is-tight">
                      <Checkbox
                        checked={allPicked}
                        indeterminate={picked.length > 0}
                        disabled={!canBatch}
                        label="全选本页"
                        onChange={(on) => setPicked(on ? rows.map((user) => user.id) : [])}
                      />
                    </th>
                    <SortTh label="ID" field="id" sort={sort} order={order} onSort={onSort} />
                    <th>玩家</th>
                    <SortTh label="角色" field="role" sort={sort} order={order} onSort={onSort} />
                    <th>状态</th>
                    <SortTh label="场次" field="sessions" sort={sort} order={order} onSort={onSort} numeric />
                    <SortTh label="在服时长" field="totalSeconds" sort={sort} order={order} onSort={onSort} numeric />
                    <SortTh label="注册" field="createdAt" sort={sort} order={order} onSort={onSort} />
                    <SortTh label="最近登录" field="lastLoginAt" sort={sort} order={order} onSort={onSort} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((user) => (
                    <tr
                      key={user.id}
                      className={cx('is-clickable', picked.includes(user.id) && 'is-selected')}
                      onClick={() => setSelectedId(user.id)}
                    >
                      <td className="is-tight" onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={picked.includes(user.id)}
                          disabled={!canBatch}
                          label={'选择 ' + displayName(user)}
                          onChange={(on) => togglePick(user.id, on)}
                        />
                      </td>
                      <td className="mono num">{user.id}</td>
                      <td>
                        <div className="who-tag">
                          <span className="avatar">{displayName(user).slice(0, 1)}</span>
                          <div>
                            <div>{displayName(user)}</div>
                            <div className="mono dim">@{user.username}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Tag tone={ROLE_TONES[user.role] || undefined}>{ROLE_LABELS[user.role] || user.role}</Tag>
                      </td>
                      <td>
                        <Tag tone={user.status === 'active' ? 'ok' : 'bad'} dot>
                          {USER_STATUS[user.status] || user.status}
                        </Tag>
                      </td>
                      <td className="is-num">{fmtNumber(user.sessions)}</td>
                      <td className="is-num">{fmtDuration(user.totalSeconds)}</td>
                      <td className="num nowrap">{fmtDate(user.createdAt)}</td>
                      <td className="nowrap">{fmtRelative(user.lastLoginAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="没有符合条件的账号" text="换个关键词或把筛选清空。" icon="users" />
          )
        ) : null}

        {list.data ? (
          <Pagination
            total={total}
            limit={pageSize}
            offset={(page - 1) * pageSize}
            onOffset={(offset) => setPage(Math.floor(offset / pageSize) + 1)}
            onLimit={(size) => { setPageSize(size); setPage(1); }}
            sizes={[20, 50, 100]}
            disabled={list.loading}
          />
        ) : null}
      </Card>

      {selectedId ? (
        <UserDrawer
          userId={selectedId}
          onClose={() => setSelectedId(null)}
          onAction={openDialog}
          onError={toastError}
        />
      ) : null}

      {batchDialog()}

      {dialog && dialog.type === 'role' ? (
        <ActionDialog
          open
          title={'调整 ' + displayName(dialog.user) + ' 的角色'}
          description={BATCH_HINTS.role}
          confirmLabel="保存角色"
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          disabled={!nextRole || nextRole === dialog.user.role}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) =>
            run(
              () => api.patchUser(dialog.user.id, { role: nextRole, reason }),
              '角色已调整',
              (r) => displayName(r.user) + ' 现在是「' + (ROLE_LABELS[r.user.role] || r.user.role) + '」'
            )
          }
        >
          <Field label="角色">
            <Select value={nextRole} onChange={setNextRole} options={assignable} />
          </Field>
        </ActionDialog>
      ) : null}

      {dialog && dialog.type === 'status' ? (
        <ActionDialog
          open
          title={(dialog.status === 'banned' ? '封禁 ' : '解封 ') + displayName(dialog.user)}
          description={
            dialog.status === 'banned'
              ? '封禁后账号不能登录，对方当前的登录会立刻失效。'
              : '解封后账号恢复正常，同时撤销还生效的封禁处罚。'
          }
          confirmLabel={dialog.status === 'banned' ? '封禁账号' : '解封账号'}
          tone={dialog.status === 'banned' ? 'danger' : 'primary'}
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) =>
            run(
              () => api.patchUser(dialog.user.id, { status: dialog.status, reason }),
              dialog.status === 'banned' ? '账号已封禁' : '账号已解封',
              () => displayName(dialog.user)
            )
          }
        />
      ) : null}

      {dialog && dialog.type === 'kick' ? (
        <ActionDialog
          open
          title={'强制 ' + displayName(dialog.user) + ' 下线'}
          description={BATCH_HINTS.kick}
          confirmLabel="强制下线"
          reason={{ required: true }}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={({ reason }) => run(() => api.kickUser(dialog.user.id, { reason }), '已强制下线', () => displayName(dialog.user))}
        />
      ) : null}

      {dialog && dialog.type === 'reset' ? (
        <ActionDialog
          open
          title={'生成 ' + displayName(dialog.user) + ' 的一次性临时密码'}
          description="未绑定邮箱的账号也可以使用此功能。会生成一个 24 小时内有效的临时密码，对方下次登录必须改密码；对方当前的登录会立刻失效。"
          confirmLabel="生成临时密码"
          tone="danger"
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            run(() => api.resetPassword(dialog.user.id), '密码已重置', null, (result) =>
              setTemp({ username: dialog.user.username, password: result.tempPassword })
            )
          }
        />
      ) : null}

      {dialog && dialog.type === 'delete' ? (
        <ActionDialog
          open
          title={'注销 ' + displayName(dialog.user)}
          description="账号会被注销：用户名和昵称被替换、邮箱清空、账号封禁。历史对局记录保留。不可撤销。"
          confirmLabel="注销账号"
          tone="danger"
          requireText={dialog.user.username}
          requireLabel={'输入用户名 ' + dialog.user.username + ' 确认'}
          pending={pending}
          error={dialogError}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            run(() => api.deleteUser(dialog.user.id), '账号已注销', () => dialog.user.username, () => setSelectedId(null))
          }
        />
      ) : null}

      {temp ? (
        <Modal
          title="临时密码"
          sub={'@' + temp.username}
          onClose={() => setTemp(null)}
          footer={
            <>
              <span className="spacer" />
              <Button variant="primary" onClick={() => setTemp(null)}>
                知道了
              </Button>
            </>
          }
        >
          <div className="col" style={{ gap: 14 }}>
            <Banner tone="warn">这个密码只显示这一次。关掉后看不到，请先复制，再通过已核验的私下渠道发给对方；不要发到群聊。</Banner>
            <div className="row" style={{ gap: 10 }}>
              <span className="mono" style={{ fontSize: 18 }}>
                {temp.password}
              </span>
              <CopyButton text={temp.password} />
            </div>
            <div className="inline-note">对方下次登录会被要求修改密码。</div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/* ---------- 账号详情抽屉 ---------- */

function UserDrawer({ userId, onClose, onAction }) {
  const { can, canActOn, user: me, refreshToken, refresh, toast, toastError } = useApp();
  const detail = useResource(() => api.userDetail(userId), [userId, refreshToken]);
  const [revoking, setRevoking] = useState(0);

  const data = detail.data;
  const u = data ? data.user : null;
  const self = Boolean(me && u && me.id === u.id);
  const targetable = Boolean(u && !self && canActOn(u.role));

  async function revoke(id) {
    setRevoking(id);
    try {
      await api.revokeSanction(id);
      toast({ tone: 'ok', title: '处罚已撤销' });
      detail.reload();
      refresh();
    } catch (error) {
      toastError(error, '撤销失败');
    } finally {
      setRevoking(0);
    }
  }

  const info = u
    ? [
        ['用户 ID', <span className="mono">{u.id}</span>],
        ['注册时间', fmtDateTime(u.createdAt)],
        ['最近登录', u.lastLoginAt ? fmtDateTime(u.lastLoginAt) + '（' + fmtRelative(u.lastLoginAt) + '）' : '从未登录'],
        ['邮箱', u.email ? u.email + (u.emailVerified ? '（已验证）' : '（未验证）') : '未绑定'],
        ['两步验证', u.totpEnabled ? '已开启' : '未开启'],
        u.deletedAt ? ['注销时间', fmtDateTime(u.deletedAt)] : null,
        data.viewerCanSeeSecurity
          ? [
              '账号安全',
              <span>
                失败登录 {u.failedLoginCount || 0} 次 · 令牌版本 {u.tokenVersion || 0}
                {u.lockedUntil ? ' · 锁定到 ' + fmtDateTime(u.lockedUntil) : ''}
              </span>,
            ]
          : null,
      ]
    : [];

  return (
    <Drawer
      title={u ? displayName(u) : '账号详情'}
      sub={u ? '@' + u.username + ' · #' + u.id : '加载中…'}
      onClose={onClose}
    >
      {detail.loading && !data ? <Skeleton rows={10} /> : null}
      {detail.error && !data ? <LoadError error={detail.error} onRetry={detail.reload} /> : null}

      {data ? (
        <div className="stack-24">
          <div className="row-wrap">
            <Tag tone={ROLE_TONES[u.role] || undefined}>{ROLE_LABELS[u.role] || u.role}</Tag>
            <Tag tone={u.status === 'active' ? 'ok' : 'bad'} dot>
              {USER_STATUS[u.status] || u.status}
            </Tag>
            {u.deletedAt ? <Tag tone="warn">已注销</Tag> : null}
            {u.mustChangePassword ? <Tag tone="warn">下次登录要改密码</Tag> : null}
            {u.totpEnabled ? <Tag tone="info">两步验证</Tag> : null}
          </div>

          {self ? <Banner tone="info">这是你自己的账号，不能对自己做处置。</Banner> : null}
          {!self && u.role === 'owner' ? <Banner tone="info">所有者账号不能在这里处置。</Banner> : null}
          {!self && u.role !== 'owner' && !canActOn(u.role) ? (
            <Banner tone="warn">运营只能处置玩家和作者账号。</Banner>
          ) : null}

          {targetable ? (
            <div className="row-wrap">
              {can('users.sanction') ? (
                <Button size="sm" variant="ghost" icon="flag" onClick={() => onAction({ type: 'batch', action: 'warn', ids: [u.id], user: u })}>
                  警告
                </Button>
              ) : null}
              {can('users.sanction') ? (
                <Button size="sm" variant="ghost" icon="flag" onClick={() => onAction({ type: 'batch', action: 'mute', ids: [u.id], user: u })}>
                  禁言
                </Button>
              ) : null}
              {u.status === 'active'
                ? can('users.ban') && (
                    <Button size="sm" variant="danger" icon="ban" onClick={() => onAction({ type: 'status', status: 'banned', user: u })}>
                      封禁
                    </Button>
                  )
                : can('users.unban') && (
                    <Button size="sm" variant="ok" icon="unlock" onClick={() => onAction({ type: 'status', status: 'active', user: u })}>
                      解封
                    </Button>
                  )}
              {can('users.kick') ? (
                <Button size="sm" variant="ghost" icon="power" onClick={() => onAction({ type: 'kick', user: u })}>
                  强制下线
                </Button>
              ) : null}
              {can('users.role') ? (
                <Button size="sm" variant="ghost" icon="shield" onClick={() => onAction({ type: 'role', user: u })}>
                  改角色
                </Button>
              ) : null}
              {can('users.reset_password') ? (
                <Button size="sm" variant="ghost" icon="key" onClick={() => onAction({ type: 'reset', user: u })}>
                  重置密码
                </Button>
              ) : null}
              {can('users.delete') ? (
                <Button size="sm" variant="danger" icon="trash" onClick={() => onAction({ type: 'delete', user: u })}>
                  注销账号
                </Button>
              ) : null}
            </div>
          ) : null}

          <div>
            <div className="section-title">账号信息</div>
            <KV items={info} />
          </div>

          <div>
            <div className="section-title">战绩与资产</div>
            <div className="stat-row">
              <Stat label="进服场次" value={fmtNumber(data.stats.sessions)} />
              <Stat label="在服时长" value={fmtDuration(data.stats.totalSeconds)} />
              <Stat label="金币" value={fmtNumber(data.stats.coins)} />
              <Stat label="投稿" value={fmtNumber(data.stats.assets)} />
              <Stat label="待处理举报" value={fmtNumber(data.stats.openReports)} />
            </div>
            <div className="stat-row" style={{ marginTop: 10 }}>
              {Object.keys(data.stats.ranked || {}).length ? (
                Object.keys(data.stats.ranked).map((mode) => {
                  const row = data.stats.ranked[mode];
                  return <Stat key={mode} label={'排位 ' + mode + ' 积分'} value={row.rating + '（' + row.wins + ' 胜 ' + row.losses + ' 负）'} />;
                })
              ) : (
                <Stat label="排位" value="还没打过" />
              )}
            </div>
          </div>

          <div>
            <div className="section-title">处罚</div>
            <MiniTable
              head={['类型', '原因', '状态', '时间', '']}
              empty="没有处罚记录"
              rows={data.sanctions.active.map((item) => [
                <Tag key="k" tone={item.kind === 'ban' ? 'bad' : item.kind === 'mute' ? 'warn' : 'info'}>
                  {SANCTION_KINDS[item.kind] || item.kind}
                </Tag>,
                item.reason || '—',
                item.expiresAt ? '到 ' + fmtDateTime(item.expiresAt) : '永久',
                fmtDateTime(item.createdAt) + ' · ' + (item.createdBy || '—'),
                can('sanctions.revoke') ? (
                  <Button key="r" size="sm" variant="quiet" loading={revoking === item.id} onClick={() => revoke(item.id)}>
                    撤销
                  </Button>
                ) : (
                  ''
                ),
              ])}
            />
            {data.sanctions.history.length > data.sanctions.active.length ? (
              <div className="inline-note" style={{ marginTop: 6 }}>
                另有 {data.sanctions.history.length - data.sanctions.active.length} 条已失效的历史处罚。
              </div>
            ) : null}
          </div>

          <div>
            <div className="section-title">最近对局</div>
            <MiniTable
              head={['对局', '模式', '状态', '结果', '服务器', '时间']}
              empty="没有对局记录"
              rows={data.matches.map((match) => [
                <span className="mono" key="id">#{match.id}</span>,
                (MATCH_TYPE[match.matchType] || match.matchType) + ' ' + match.mode,
                <Tag key="s" tone={match.status === 'live' ? 'ok' : match.status === 'waiting' ? 'warn' : undefined}>
                  {MATCH_STATUS[match.status] || match.status}
                </Tag>,
                (match.myTeam ? match.myTeam.toUpperCase() + ' 队 ' : '') + (RESULT_LABELS[match.result] || match.result || '—'),
                <span className="mono" key="k">{match.serverKey}</span>,
                fmtDateTime(match.finishedAt || match.startedAt),
              ])}
            />
          </div>

          <div>
            <div className="section-title">票据</div>
            <MiniTable
              head={['票据', '服务器', '用途', '状态', '关联对局', '签发']}
              empty="没有票据"
              rows={data.tickets.map((ticket) => [
                <span className="mono" key="id">#{ticket.id}</span>,
                <span className="mono" key="k">{ticket.serverKey}</span>,
                TICKET_PURPOSE[ticket.purpose] || ticket.purpose,
                TICKET_STATES[ticket.state] || ticket.state,
                ticket.matchId ? '#' + ticket.matchId : '—',
                fmtDateTime(ticket.createdAt),
              ])}
            />
          </div>

          <div className="split-2">
            <div>
              <div className="section-title">在服记录</div>
              <MiniTable
                head={['服务器', '开始', '时长']}
                empty="没有进服记录"
                rows={data.sessions.map((session) => [
                  <span className="mono" key="k">{session.serverKey}</span>,
                  fmtDateTime(session.startedAt),
                  session.durationSec === null ? '还在服' : fmtDuration(session.durationSec),
                ])}
              />
            </div>
            <div>
              <div className="section-title">进服凭证</div>
              <MiniTable
                head={['服务器', '签发', '使用']}
                empty="没有凭证"
                rows={data.tokens.map((token) => [
                  <span className="mono" key="k">{token.serverKey}</span>,
                  fmtDateTime(token.createdAt),
                  token.usedAt ? fmtDateTime(token.usedAt) : '未使用',
                ])}
              />
            </div>
          </div>

          <div>
            <div className="section-title">投稿资源</div>
            <MiniTable
              head={['资源', '类型', '版本', '状态', '下载', '提交']}
              empty="没有投稿"
              rows={data.assets.map((asset) => [
                asset.name,
                ASSET_KINDS[asset.kind] || asset.kind,
                asset.version,
                <Tag key="s" tone={asset.status === 'approved' ? 'ok' : asset.status === 'rejected' ? 'bad' : 'warn'}>
                  {ASSET_STATUS[asset.status] || asset.status}
                </Tag>,
                fmtNumber(asset.downloads),
                fmtDate(asset.createdAt),
              ])}
            />
          </div>

          <div>
            <div className="section-title">被举报</div>
            <MiniTable
              head={['时间', '类型', '原因', '状态', '处理']}
              empty="没被举报过"
              rows={data.reports.map((report) => [
                fmtDateTime(report.createdAt),
                REPORT_KIND[report.kind] || report.kind,
                report.reason || '—',
                REPORT_STATUS[report.status] || report.status,
                report.action ? actionLabel('moderation.' + report.action) : '—',
              ])}
            />
          </div>

          {data.audit.length ? (
            <div>
              <div className="section-title">对这个账号的操作记录</div>
              <MiniTable
                head={['时间', '操作人', '动作']}
                rows={data.audit.map((row) => [fmtDateTime(row.createdAt), row.actorName || '系统', actionLabel(row.action)])}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}

/* ================= 举报与处罚 ================= */

function ReportsTab() {
  const { can, canActOn, refreshToken, refresh, toast } = useApp();
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [dialog, setDialog] = useState(null);
  const [days, setDays] = useState('1');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const query = { status };
  if (kind) query.kind = kind;
  const list = useResource(() => api.reports(query), [status, kind, refreshToken]);
  const rows = list.data ? list.data.reports : [];
  const totals = list.data ? list.data.totals : { open: 0, resolved: 0, dismissed: 0 };

  function openDialog(report, action) {
    setError('');
    setDays(action === 'ban' ? '7' : '1');
    setDialog({ report, action });
  }

  async function submit({ reason }) {
    setPending(true);
    setError('');
    try {
      const body = { action: dialog.action, note: reason };
      if (dialog.action === 'mute' || dialog.action === 'ban') body.days = Number(days);
      await api.reportAction(dialog.report.id, body);
      setDialog(null);
      toast({ tone: 'ok', title: '举报已处理', text: displayName(dialog.report.target) + ' · ' + BATCH_ONE[dialog.action] });
      list.reload();
      refresh();
    } catch (err) {
      setError((err && err.message) || '处理失败');
    } finally {
      setPending(false);
    }
  }

  const needsDays = dialog && (dialog.action === 'mute' || dialog.action === 'ban');

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="toolbar">
            <Seg
              value={status}
              onChange={setStatus}
              options={[
                { value: 'open', label: '待处理', count: totals.open },
                { value: 'resolved', label: '已处理', count: totals.resolved },
                { value: 'dismissed', label: '已驳回', count: totals.dismissed },
                { value: 'all', label: '全部' },
              ]}
            />
            <Select
              value={kind}
              onChange={setKind}
              options={[
                { value: 'chat', label: '聊天' },
                { value: 'dm', label: '私信' },
              ]}
              placeholder="全部类型"
              className="is-sm"
              style={{ width: 120 }}
            />
            <span className="spacer" />
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
          </div>
        </CardBody>
      </Card>

      {list.loading && !list.data ? <Skeleton rows={6} /> : null}
      {list.error && !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : null}

      {list.data && !rows.length ? <Empty title="这里没有举报" text="换个状态或类型看看。" icon="flag" /> : null}

      {rows.map((report) => {
        const target = report.target || {};
        const open = report.status === 'open';
        const canHandle = open && can('reports.action') && canActOn(target.role);
        return (
          <Card key={report.id}>
            <CardBody>
              <div className="spread">
                <div className="row-wrap">
                  <Tag tone="outline">{REPORT_KIND[report.kind] || report.kind}</Tag>
                  <span>
                    被举报：<b>{displayName(target)}</b>{' '}
                    <span className="mono dim">
                      @{target.username} · #{target.id}
                    </span>
                  </span>
                  <Tag tone={ROLE_TONES[target.role] || undefined}>{ROLE_LABELS[target.role] || target.role}</Tag>
                </div>
                <span className="inline-note">
                  {fmtRelative(report.createdAt)} · {fmtDateTime(report.createdAt)}
                </span>
              </div>

              <div style={{ marginTop: 8 }}>
                <span className="muted">原因：</span>
                {report.reason || '—'}
              </div>
              {report.body ? <div className="banner" style={{ marginTop: 8 }}>{report.body}</div> : null}

              <div className="spread" style={{ marginTop: 10 }}>
                <span className="inline-note">
                  举报人：{displayName(report.reporter)}
                  {report.reporter ? '（@' + report.reporter.username + '）' : ''}
                </span>
                {open ? (
                  canHandle ? (
                    <div className="row-wrap">
                      <Button size="sm" variant="ghost" onClick={() => openDialog(report, 'warn')}>
                        警告
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => openDialog(report, 'mute')}>
                        禁言
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => openDialog(report, 'ban')}>
                        封禁
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => openDialog(report, 'dismiss')}>
                        驳回
                      </Button>
                    </div>
                  ) : (
                    <span className="inline-note">{can('reports.action') ? '这个账号不在你的处置范围内' : '你没有处理举报的权限'}</span>
                  )
                ) : (
                  <span className="muted">
                    {REPORT_STATUS[report.status]} · {report.action ? actionLabel('moderation.' + report.action) : ''}
                    {report.handler ? ' · ' + displayName(report.handler) : ''}
                    {report.handledAt ? ' · ' + fmtDateTime(report.handledAt) : ''}
                    {report.note ? ' · 备注：' + report.note : ''}
                  </span>
                )}
              </div>
            </CardBody>
          </Card>
        );
      })}

      {dialog ? (
        <ActionDialog
          open
          title={(dialog.action === 'dismiss' ? '驳回举报' : BATCH_ONE[dialog.action] + ' ' + displayName(dialog.report.target)) + '（#' + dialog.report.id + '）'}
          description={
            dialog.action === 'dismiss'
              ? '驳回后这条举报归档，不对被举报人做任何处罚。'
              : BATCH_HINTS[dialog.action]
          }
          confirmLabel={dialog.action === 'dismiss' ? '驳回举报' : BATCH_ONE[dialog.action]}
          tone={dialog.action === 'ban' ? 'danger' : 'primary'}
          reason={{ required: true, label: '处理备注（写进日志）', placeholder: '例如：核实属实 / 证据不足' }}
          pending={pending}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={submit}
        >
          {needsDays ? (
            <Field label="时长">
              <Select value={days} onChange={setDays} options={dialog.action === 'ban' ? BAN_DAYS : MUTE_DAYS} />
            </Field>
          ) : null}
        </ActionDialog>
      ) : null}
    </div>
  );
}
