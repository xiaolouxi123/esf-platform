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
  Drawer,
  Empty,
  Field,
  Icon,
  Input,
  Json,
  KV,
  LoadError,
  MiniTable,
  Modal,
  Pagination,
  Search,
  Seg,
  Select,
  Skeleton,
  Switch,
  Tag,
  Tabs,
  Textarea,
  cx,
} from '../ui';
import {
  ASSET_KINDS,
  ASSET_STATUS,
  VERSION_STATUS,
  actionLabel,
  fmtBytes,
  fmtDateTime,
  fmtNumber,
  fmtRelative,
} from '../lib/format';

const KIND_OPTIONS = Object.keys(ASSET_KINDS).map((key) => ({ value: key, label: ASSET_KINDS[key] }));
const KIND_SELECT = [{ value: '', label: '全部类型' }].concat(KIND_OPTIONS);
const STATUS_TONE = { pending: 'warn', approved: 'ok', rejected: 'bad', hidden: 'warn' };
const REPORT_STATUS = { open: '待处理', resolved: '已处理', dismissed: '已驳回' };

const describeBatch = (r) =>
  '成功 ' + r.ok + ' 个，失败 ' + r.failed + ' 个' +
  (r.failed
    ? '：' + r.results.filter((item) => !item.ok).slice(0, 3).map((item) => (item.name || '#' + (item.id || item.assetId)) + ' ' + item.error).join('；')
    : '');

function kindTag(kind) {
  return <Tag tone="outline">{ASSET_KINDS[kind] || kind}</Tag>;
}

function statusTag(status) {
  return <Tag tone={STATUS_TONE[status] || undefined}>{ASSET_STATUS[status] || status}</Tag>;
}

export default function Assets() {
  const { can, overview } = useApp();
  const nav = useNavParams('assets');
  const navSeq = nav ? nav.seq : 0;
  const navTab = nav ? nav.params.tab : '';
  const [tab, setTab] = useState('queue');

  useEffect(() => {
    if (navTab) setTab(navTab);
  }, [navSeq, navTab]);

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'queue', label: '待审队列', icon: 'inbox', count: overview ? overview.assets.pending : null },
          { value: 'versions', label: '新版本', icon: 'layers', count: overview ? overview.assets.pendingVersions : null },
          { value: 'library', label: '资源库', icon: 'search' },
          can('assets.reviews.view') ? { value: 'reviews', label: '审核记录', icon: 'history' } : null,
          can('assets.collections') ? { value: 'collections', label: '合集', icon: 'folder' } : null,
          { value: 'reports', label: '资源举报', icon: 'flag' },
        ]}
      />
      {tab === 'queue' ? <QueueTab /> : null}
      {tab === 'versions' ? <VersionsTab /> : null}
      {tab === 'library' ? <LibraryTab /> : null}
      {tab === 'reviews' ? <ReviewsTab /> : null}
      {tab === 'collections' ? <CollectionsTab /> : null}
      {tab === 'reports' ? <AssetReportsTab /> : null}
    </div>
  );
}

/* ================= 待审队列 ================= */

function QueueTab() {
  const { can, refreshToken, refresh, toast } = useApp();
  const [status, setStatus] = useState('pending');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const keyword = useDebounced(q, 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [picked, setPicked] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const query = { status, page, pageSize };
  if (kind) query.kind = kind;
  if (keyword) query.q = keyword;
  const list = useResource(() => api.assetQueue(query), [status, kind, keyword, page, pageSize, refreshToken]);

  const rows = list.data ? list.data.assets : [];
  const counts = list.data ? list.data.counts : {};
  const canBatch = can('assets.batch_review');
  const allPicked = rows.length > 0 && rows.every((asset) => picked.includes(asset.id));

  function openDialog(nextStatus, ids) {
    setError('');
    setDialog({ status: nextStatus, ids });
  }

  async function submit({ reason }) {
    setPending(true);
    setError('');
    try {
      const result = await api.batchReviewAssets({ assetIds: dialog.ids, status: dialog.status, note: reason || undefined });
      setDialog(null);
      setPicked([]);
      toast({ tone: result.failed ? 'warn' : 'ok', title: dialog.status === 'approved' ? '审核通过' : '已驳回', text: describeBatch(result) });
      list.reload();
      refresh();
    } catch (err) {
      setError((err && err.message) || '审核失败');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="toolbar">
            <Seg
              value={status}
              onChange={(value) => { setStatus(value); setPage(1); setPicked([]); }}
              options={[
                { value: 'pending', label: '待审', count: counts.pending },
                { value: 'approved', label: '已通过', count: counts.approved },
                { value: 'rejected', label: '已驳回', count: counts.rejected },
                { value: 'all', label: '全部' },
              ]}
            />
            <Select value={kind} onChange={(value) => { setKind(value); setPage(1); }} options={KIND_SELECT} className="is-sm" style={{ width: 120 }} />
            <Search value={q} onChange={(value) => { setQ(value); setPage(1); }} placeholder="搜资源名、标识或作者" />
            <span className="spacer" />
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
          </div>
        </CardBody>

        {picked.length && canBatch ? (
          <div className="bulkbar">
            <span>
              已选 <span className="count">{picked.length}</span> 个资源
            </span>
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
              取消选择
            </Button>
            <Button size="sm" variant="ok" icon="check" onClick={() => openDialog('approved', picked)}>
              通过
            </Button>
            <Button size="sm" variant="danger" icon="ban" onClick={() => openDialog('rejected', picked)}>
              驳回
            </Button>
          </div>
        ) : null}

        {list.loading && !list.data ? <Skeleton rows={8} /> : null}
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
                    <th className="is-tight">
                      <Checkbox
                        checked={allPicked}
                        indeterminate={picked.length > 0}
                        disabled={!canBatch}
                        label="全选本页"
                        onChange={(on) => setPicked(on ? rows.map((asset) => asset.id) : [])}
                      />
                    </th>
                    <th>ID</th>
                    <th>资源</th>
                    <th>类型</th>
                    <th>版本</th>
                    <th>作者</th>
                    <th className="is-num">大小</th>
                    <th>提交</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((asset) => (
                    <tr
                      key={asset.id}
                      className={cx('is-clickable', picked.includes(asset.id) && 'is-selected')}
                      onClick={() => setSelectedId(asset.id)}
                    >
                      <td className="is-tight" onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={picked.includes(asset.id)}
                          disabled={!canBatch}
                          label={'选择 ' + asset.name}
                          onChange={(on) =>
                            setPicked((prev) => (on ? prev.concat(asset.id) : prev.filter((item) => item !== asset.id)))
                          }
                        />
                      </td>
                      <td className="mono num">{asset.id}</td>
                      <td>
                        <div>{asset.name}</div>
                        <div className="mono dim">{asset.slug}</div>
                      </td>
                      <td>{kindTag(asset.kind)}</td>
                      <td className="mono">{asset.version}</td>
                      <td>{asset.author ? asset.author.gameName || asset.author.username : '—'}</td>
                      <td className="is-num nowrap">
                        {fmtBytes(asset.fileSize)}
                        <span className="dim"> · {asset.fileCount} 个文件</span>
                      </td>
                      <td className="nowrap">{fmtRelative(asset.createdAt)}</td>
                      <td>
                        {statusTag(asset.status)}
                        {asset.hiddenAt ? <Tag tone="warn">已下架</Tag> : null}
                        {asset.featured ? <Tag tone="amber">精选</Tag> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={status === 'pending' && !kind && !keyword ? '没有待审的资源' : '没有符合条件的资源'} text="换个状态或关键词看看。" icon="assets" />
          )
        ) : null}

        {list.data ? (
          <Pagination
            total={list.data.total}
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
        <AssetDrawer
          assetId={selectedId}
          onClose={() => setSelectedId(null)}
          onReview={(nextStatus) => openDialog(nextStatus, [selectedId])}
        />
      ) : null}

      {dialog ? (
        <ActionDialog
          open
          title={(dialog.status === 'approved' ? '通过 ' : '驳回 ') + dialog.ids.length + ' 个资源'}
          description={
            dialog.status === 'approved'
              ? '通过后资源会上架，玩家可以下载。'
              : '驳回后资源不会上架，作者能看到驳回理由。'
          }
          confirmLabel={dialog.status === 'approved' ? '通过' : '驳回'}
          tone={dialog.status === 'approved' ? 'primary' : 'danger'}
          reason={{
            required: dialog.status === 'rejected',
            label: '审核备注（作者能看到）',
            placeholder: dialog.status === 'approved' ? '可不填' : '说明为什么驳回',
          }}
          pending={pending}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={submit}
        />
      ) : null}
    </div>
  );
}

function AssetDrawer({ assetId, onClose, onReview }) {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const detail = useResource(() => api.assetDetail(assetId), [assetId, refreshToken]);
  const [busy, setBusy] = useState('');

  const data = detail.data;
  const asset = data ? data.asset : null;

  async function toggle(kind, value) {
    setBusy(kind);
    try {
      if (kind === 'featured') await api.batchFeatured({ assetIds: [assetId], value });
      else await api.batchVisibility({ assetIds: [assetId], value });
      toast({ tone: 'ok', title: kind === 'featured' ? (value ? '已设为精选' : '已取消精选') : value ? '已下架' : '已恢复上架' });
      detail.reload();
      refresh();
    } catch (error) {
      toastError(error, '操作失败');
    } finally {
      setBusy('');
    }
  }

  return (
    <Drawer title={asset ? asset.name : '资源详情'} sub={asset ? asset.slug + ' · #' + asset.id : '加载中…'} onClose={onClose}>
      {detail.loading && !data ? <Skeleton rows={10} /> : null}
      {detail.error && !data ? <LoadError error={detail.error} onRetry={detail.reload} /> : null}

      {data ? (
        <div className="stack-24">
          <div className="row-wrap">
            {kindTag(asset.kind)}
            {statusTag(asset.status)}
            {asset.featured ? <Tag tone="amber">精选</Tag> : null}
            {asset.hiddenAt ? <Tag tone="warn">已下架</Tag> : null}
            {(asset.tags || []).map((tag) => (
              <Tag key={tag} tone="outline">
                {tag}
              </Tag>
            ))}
          </div>

          {asset.description ? <div className="banner">{asset.description}</div> : null}

          {asset.status === 'pending' && can('assets.batch_review') ? (
            <div className="row">
              <Button variant="ok" icon="check" onClick={() => onReview('approved')}>
                通过
              </Button>
              <Button variant="danger" icon="ban" onClick={() => onReview('rejected')}>
                驳回
              </Button>
            </div>
          ) : null}

          {asset.status !== 'pending' ? (
            <div className="row-wrap">
              {can('assets.featured') ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="star"
                  loading={busy === 'featured'}
                  onClick={() => toggle('featured', !asset.featured)}
                >
                  {asset.featured ? '取消精选' : '设为精选'}
                </Button>
              ) : null}
              {can('assets.review') ? (
                <Button
                  size="sm"
                  variant={asset.hiddenAt ? 'ok' : 'danger'}
                  icon={asset.hiddenAt ? 'unlock' : 'ban'}
                  loading={busy === 'visibility'}
                  onClick={() => toggle('visibility', !asset.hiddenAt)}
                >
                  {asset.hiddenAt ? '恢复上架' : '下架'}
                </Button>
              ) : null}
            </div>
          ) : null}

          <div>
            <div className="section-title">基本信息</div>
            <KV
              items={[
                ['作者', asset.author ? (asset.author.gameName || asset.author.username) + '（@' + asset.author.username + '）' : '—'],
                ['当前版本', <span className="mono" key="v">{asset.version}</span>],
                ['兼容', asset.compat || '—'],
                ['文件', asset.fileCount + ' 个 · ' + fmtBytes(asset.fileSize)],
                ['下载', fmtNumber(asset.downloads)],
                ['评分', asset.ratingCount ? asset.ratingAvg + ' 分（' + asset.ratingCount + ' 人）' : '还没人评'],
                ['评论', fmtNumber(asset.commentCount)],
                ['提交时间', fmtDateTime(asset.createdAt)],
                ['最后更新', fmtDateTime(asset.updatedAt)],
                asset.reviewNote ? ['审核备注', asset.reviewNote] : null,
                asset.reviewedAt ? ['审核时间', fmtDateTime(asset.reviewedAt)] : null,
              ]}
            />
          </div>

          <div>
            <div className="section-title">版本</div>
            <MiniTable
              head={['版本', '更新说明', '文件', '状态', '提交']}
              rows={data.versions.map((version) => [
                <span className="mono" key="v">{version.version}</span>,
                version.changelog || '—',
                version.fileCount + ' 个 · ' + fmtBytes(version.totalSize),
                <Tag key="s" tone={STATUS_TONE[version.status] || undefined}>{VERSION_STATUS[version.status] || version.status}</Tag>,
                fmtDateTime(version.createdAt),
              ])}
            />
          </div>

          <div>
            <div className="section-title">文件</div>
            <MiniTable
              head={['路径', '大小', '校验值（sha256 前 12 位）']}
              rows={data.files.map((file) => [
                <span className="mono" key="p">{file.path}</span>,
                fmtBytes(file.size),
                <span className="mono dim" key="h">{(file.sha256 || '').slice(0, 12)}</span>,
              ])}
            />
          </div>

          <div>
            <div className="section-title">被举报</div>
            <MiniTable
              head={['时间', '原因', '状态']}
              empty="没被举报过"
              rows={data.reports.map((report) => [fmtDateTime(report.createdAt), report.reason || '—', REPORT_STATUS[report.status] || report.status])}
            />
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}

/* ================= 新版本 ================= */

function VersionsTab() {
  const { can, refreshToken, refresh, toast } = useApp();
  const [status, setStatus] = useState('pending');
  const [picked, setPicked] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const list = useResource(() => api.pendingVersions(status), [status, refreshToken]);
  const rows = list.data ? list.data.versions : [];
  const canBatch = can('assets.batch_review');
  const keyOf = (row) => row.assetId + ':' + row.version;
  const allPicked = rows.length > 0 && rows.every((row) => picked.includes(keyOf(row)));

  async function submit({ reason }) {
    setPending(true);
    setError('');
    try {
      const items = rows.filter((row) => picked.includes(keyOf(row))).map((row) => ({ assetId: row.assetId, version: row.version }));
      const result = await api.batchReviewVersions({ items, status: dialog.status, note: reason || undefined });
      setDialog(null);
      setPicked([]);
      toast({ tone: result.failed ? 'warn' : 'ok', title: dialog.status === 'approved' ? '新版本已通过' : '新版本已驳回', text: describeBatch(result) });
      list.reload();
      refresh();
    } catch (err) {
      setError((err && err.message) || '审核失败');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="stack-16">
      <Card>
        <CardBody>
          <div className="toolbar">
            <Seg
              value={status}
              onChange={(value) => { setStatus(value); setPicked([]); }}
              options={[
                { value: 'pending', label: '待审' },
                { value: 'approved', label: '已通过' },
                { value: 'rejected', label: '已驳回' },
              ]}
            />
            <span className="spacer" />
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
          </div>
          <div className="inline-note" style={{ marginTop: 8 }}>
            通过新版本后，资源会切到这个版本并重新上架；驳回不影响当前线上版本。
          </div>
        </CardBody>

        {picked.length && canBatch ? (
          <div className="bulkbar">
            <span>
              已选 <span className="count">{picked.length}</span> 个版本
            </span>
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
              取消选择
            </Button>
            <Button size="sm" variant="ok" icon="check" onClick={() => { setError(''); setDialog({ status: 'approved' }); }}>
              通过
            </Button>
            <Button size="sm" variant="danger" icon="ban" onClick={() => { setError(''); setDialog({ status: 'rejected' }); }}>
              驳回
            </Button>
          </div>
        ) : null}

        {list.loading && !list.data ? <Skeleton rows={8} /> : null}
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
                    <th className="is-tight">
                      <Checkbox
                        checked={allPicked}
                        indeterminate={picked.length > 0}
                        disabled={!canBatch || status !== 'pending'}
                        label="全选"
                        onChange={(on) => setPicked(on ? rows.map(keyOf) : [])}
                      />
                    </th>
                    <th>资源</th>
                    <th>版本</th>
                    <th>更新说明</th>
                    <th className="is-num">文件</th>
                    <th>作者</th>
                    <th>提交</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={keyOf(row)} className={cx(picked.includes(keyOf(row)) && 'is-selected')}>
                      <td className="is-tight">
                        <Checkbox
                          checked={picked.includes(keyOf(row))}
                          disabled={!canBatch || status !== 'pending'}
                          label={'选择 ' + row.assetName + ' ' + row.version}
                          onChange={(on) =>
                            setPicked((prev) => (on ? prev.concat(keyOf(row)) : prev.filter((item) => item !== keyOf(row))))
                          }
                        />
                      </td>
                      <td>
                        <div>{row.assetName}</div>
                        <div className="dim">
                          #{row.assetId} · {ASSET_KINDS[row.kind] || row.kind}
                        </div>
                      </td>
                      <td className="mono nowrap">
                        {row.currentVersion} → <b>{row.version}</b>
                      </td>
                      <td className="is-wrap">{row.changelog || '—'}</td>
                      <td className="is-num nowrap">
                        {row.fileCount} 个 · {fmtBytes(row.totalSize)}
                      </td>
                      <td>{row.authorName || '—'}</td>
                      <td className="nowrap">{fmtRelative(row.createdAt)}</td>
                      <td>
                        <Tag tone={STATUS_TONE[row.status] || undefined}>{VERSION_STATUS[row.status] || row.status}</Tag>
                        {row.reviewNote ? <div className="inline-note">{row.reviewNote}</div> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={status === 'pending' ? '没有待审的新版本' : '这里没有版本'} icon="layers" />
          )
        ) : null}
      </Card>

      {dialog ? (
        <ActionDialog
          open
          title={(dialog.status === 'approved' ? '通过 ' : '驳回 ') + picked.length + ' 个新版本'}
          description={
            dialog.status === 'approved'
              ? '通过后资源切到新版本并重新上架；缺少文件的版本会被跳过并在结果里说明。'
              : '驳回后线上版本不变，作者能看到驳回理由。'
          }
          confirmLabel={dialog.status === 'approved' ? '通过' : '驳回'}
          tone={dialog.status === 'approved' ? 'primary' : 'danger'}
          reason={{
            required: dialog.status === 'rejected',
            label: '审核备注（作者能看到）',
            placeholder: dialog.status === 'approved' ? '可不填' : '说明为什么驳回',
          }}
          pending={pending}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={submit}
        />
      ) : null}
    </div>
  );
}

/* ================= 资源库 ================= */

function LibraryTab() {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const [q, setQ] = useState('');
  const keyword = useDebounced(q, 300);
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('approved');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState('');

  const query = { status, limit: 50 };
  if (kind) query.kind = kind;
  if (keyword) query.q = keyword;
  const list = useResource(() => api.searchAssets(query), [keyword, kind, status, refreshToken]);
  const rows = list.data ? list.data.assets : [];
  const allPicked = rows.length > 0 && rows.every((asset) => picked.includes(asset.id));
  const canFeatured = can('assets.featured');
  const canHide = can('assets.review');

  async function act(kindOfAct, value, ids) {
    setBusy(kindOfAct + (value ? '1' : '0'));
    try {
      const body = { assetIds: ids, value };
      const result = kindOfAct === 'featured' ? await api.batchFeatured(body) : await api.batchVisibility(body);
      toast({ tone: 'ok', title: '已处理 ' + result.updated + ' 个资源' });
      setPicked([]);
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '操作失败');
    } finally {
      setBusy('');
    }
  }

  return (
    <Card>
      <CardBody>
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder="搜资源名、标识、作者或 ID" />
          <Select value={kind} onChange={setKind} options={KIND_SELECT} className="is-sm" style={{ width: 120 }} />
          <Select
            value={status}
            onChange={setStatus}
            options={[
              { value: 'approved', label: '已通过' },
              { value: 'pending', label: '待审' },
              { value: 'rejected', label: '已驳回' },
              { value: 'all', label: '全部' },
            ]}
            className="is-sm"
            style={{ width: 120 }}
          />
          <span className="spacer" />
          <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
            刷新
          </Button>
        </div>
        <div className="inline-note" style={{ marginTop: 8 }}>
          最多显示 50 条，按下载量排序。想找更冷的资源请把关键词写具体。
        </div>
      </CardBody>

      {picked.length ? (
        <div className="bulkbar">
          <span>
            已选 <span className="count">{picked.length}</span> 个资源
          </span>
          <span className="grow" />
          <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
            取消选择
          </Button>
          {canFeatured ? (
            <Button size="sm" variant="ghost" icon="star" loading={busy === 'featured1'} onClick={() => act('featured', true, picked)}>
              设为精选
            </Button>
          ) : null}
          {canFeatured ? (
            <Button size="sm" variant="ghost" icon="star" loading={busy === 'featured0'} onClick={() => act('featured', false, picked)}>
              取消精选
            </Button>
          ) : null}
          {canHide ? (
            <Button size="sm" variant="danger" icon="ban" loading={busy === 'visibility1'} onClick={() => act('visibility', true, picked)}>
              下架
            </Button>
          ) : null}
          {canHide ? (
            <Button size="sm" variant="ok" icon="unlock" loading={busy === 'visibility0'} onClick={() => act('visibility', false, picked)}>
              恢复上架
            </Button>
          ) : null}
        </div>
      ) : null}

      {list.loading && !list.data ? <Skeleton rows={8} /> : null}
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
                  <th className="is-tight">
                    <Checkbox
                      checked={allPicked}
                      indeterminate={picked.length > 0}
                      label="全选"
                      onChange={(on) => setPicked(on ? rows.map((asset) => asset.id) : [])}
                    />
                  </th>
                  <th>ID</th>
                  <th>资源</th>
                  <th>类型</th>
                  <th>版本</th>
                  <th>作者</th>
                  <th className="is-num">下载</th>
                  <th>状态</th>
                  <th className="is-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((asset) => (
                  <tr key={asset.id} className={cx(picked.includes(asset.id) && 'is-selected')}>
                    <td className="is-tight">
                      <Checkbox
                        checked={picked.includes(asset.id)}
                        label={'选择 ' + asset.name}
                        onChange={(on) =>
                          setPicked((prev) => (on ? prev.concat(asset.id) : prev.filter((item) => item !== asset.id)))
                        }
                      />
                    </td>
                    <td className="mono num">{asset.id}</td>
                    <td>
                      <div>{asset.name}</div>
                      <div className="mono dim">{asset.slug}</div>
                    </td>
                    <td>{kindTag(asset.kind)}</td>
                    <td className="mono">{asset.version}</td>
                    <td>{asset.author ? asset.author.gameName || asset.author.username : '—'}</td>
                    <td className="is-num">{fmtNumber(asset.downloads)}</td>
                    <td>
                      {statusTag(asset.status)}
                      {asset.featured ? <Tag tone="amber">精选</Tag> : null}
                      {asset.hidden ? <Tag tone="warn">已下架</Tag> : null}
                    </td>
                    <td className="is-actions">
                      {canFeatured ? (
                        <Button size="sm" variant="quiet" icon="star" onClick={() => act('featured', !asset.featured, [asset.id])}>
                          {asset.featured ? '取消精选' : '精选'}
                        </Button>
                      ) : null}
                      {canHide ? (
                        <Button
                          size="sm"
                          variant="quiet"
                          icon={asset.hidden ? 'unlock' : 'ban'}
                          onClick={() => act('visibility', !asset.hidden, [asset.id])}
                        >
                          {asset.hidden ? '恢复' : '下架'}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="没有匹配的资源" text="换个关键词或把类型、状态放宽。" icon="search" />
        )
      ) : null}
    </Card>
  );
}

/* ================= 审核记录 ================= */

function ReviewsTab() {
  const { refreshToken } = useApp();
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [q, setQ] = useState('');
  const [assetId, setAssetId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const keyword = useDebounced(q, 300);

  const facets = useResource(() => api.auditFacets(), [refreshToken]);
  const query = { limit, offset };
  if (action) query.action = action;
  if (actor) query.actor = actor;
  if (keyword) query.q = keyword;
  if (assetId) query.assetId = assetId;
  if (from) query.from = from;
  if (to) query.to = to + 'T23:59:59';
  const list = useResource(() => api.assetReviews(query), [action, actor, keyword, assetId, from, to, offset, refreshToken]);

  const actionOptions = [{ value: '', label: '全部动作' }].concat(
    (facets.data ? facets.data.actions : [])
      .filter((item) => item.category === 'asset')
      .map((item) => ({ value: item.action, label: actionLabel(item.action) + '（' + item.count + '）' }))
  );
  const rows = list.data ? list.data.logs : [];

  function reset() {
    setAction('');
    setActor('');
    setQ('');
    setAssetId('');
    setFrom('');
    setTo('');
    setOffset(0);
  }

  return (
    <Card>
      <CardBody>
        <div className="form-grid">
          <Field label="动作">
            <Select value={action} onChange={(value) => { setAction(value); setOffset(0); }} options={actionOptions} />
          </Field>
          <Field label="操作人">
            <Input value={actor} onChange={(value) => { setActor(value); setOffset(0); }} placeholder="用户名" />
          </Field>
          <Field label="资源 ID">
            <Input value={assetId} onChange={(value) => { setAssetId(value); setOffset(0); }} placeholder="例如 305" className="mono" />
          </Field>
          <Field label="关键词">
            <Input value={q} onChange={(value) => { setQ(value); setOffset(0); }} placeholder="资源名、备注" />
          </Field>
          <Field label="从">
            <Input type="date" value={from} onChange={(value) => { setFrom(value); setOffset(0); }} />
          </Field>
          <Field label="到">
            <Input type="date" value={to} onChange={(value) => { setTo(value); setOffset(0); }} />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
            刷新
          </Button>
          <Button size="sm" variant="ghost" onClick={reset}>
            清空筛选
          </Button>
          <span className="grow" />
          <span className="inline-note">记录来自运维日志，资源相关的操作都在这里。</span>
        </div>
      </CardBody>

      {list.loading && !list.data ? <Skeleton rows={8} /> : null}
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
                  <th>资源</th>
                  <th>详情</th>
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
                    <td className="mono">{row.targetId ? '#' + row.targetId : '—'}</td>
                    <td className="is-wrap">
                      {row.detail ? <Json value={row.detail} compact /> : <span className="dim">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="没有符合条件的审核记录" icon="history" />
        )
      ) : null}

      {list.data ? (
        <Pagination total={list.data.total} limit={limit} offset={offset} onOffset={setOffset} disabled={list.loading} />
      ) : null}
    </Card>
  );
}

/* ================= 合集 ================= */

function CollectionsTab() {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(null); // null | { collection }
  const [removing, setRemoving] = useState(null);
  const [q, setQ] = useState('');
  const keyword = useDebounced(q, 300);

  const list = useResource(() => api.collections(), [refreshToken]);
  const collections = list.data ? list.data.collections : [];
  const current = collections.find((item) => item.id === selectedId) || collections[0] || null;
  const currentId = current ? current.id : null;

  const items = useResource(() => (currentId ? api.collectionItems(currentId) : Promise.resolve(null)), [currentId, refreshToken]);
  const found = useResource(() => api.searchAssets({ q: keyword, status: 'approved', limit: 10 }), [keyword, refreshToken]);

  async function addItem(assetId) {
    const rows = items.data ? items.data.items : [];
    const nextSort = rows.reduce((max, row) => Math.max(max, row.sort || 0), 0) + 1;
    try {
      await api.addCollectionItem(currentId, { assetId, sort: nextSort });
      toast({ tone: 'ok', title: '已加入合集' });
      items.reload();
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '加不进去');
    }
  }

  async function removeItem(assetId) {
    try {
      await api.removeCollectionItem(currentId, assetId);
      toast({ tone: 'ok', title: '已移出合集' });
      items.reload();
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '移出失败');
    }
  }

  if (list.loading && !list.data) return <Skeleton rows={8} />;
  if (list.error && !list.data) return <LoadError error={list.error} onRetry={list.reload} />;

  const rows = items.data ? items.data.items : [];
  const inCollection = new Set(rows.map((row) => row.assetId));

  return (
    <div className="split-2" style={{ gridTemplateColumns: 'minmax(0, 320px) minmax(0, 1fr)' }}>
      <Card>
        <CardHead
          title="合集"
          sub="启动器资源库里按主题分组"
          icon="folder"
          actions={
            <Button size="sm" variant="primary" icon="plus" onClick={() => setForm({ collection: null })}>
              新建
            </Button>
          }
        />
        <CardBody>
          {collections.length ? (
            collections.map((collection) => (
              <button
                key={collection.id}
                type="button"
                className="list-row"
                style={currentId === collection.id ? { borderColor: 'var(--amber-line)', background: 'var(--amber-soft)' } : undefined}
                onClick={() => setSelectedId(collection.id)}
              >
                <div className="grow">
                  <div className="main-text">
                    {collection.title}　<span className="mono dim">{collection.slug}</span>
                  </div>
                  <div className="sub-text">{collection.count} 个资源 · 排序 {collection.sort}</div>
                </div>
                {collection.featured ? <Tag tone="amber">推荐</Tag> : null}
              </button>
            ))
          ) : (
            <Empty title="还没有合集" text="点右上角新建第一个。" icon="folder" />
          )}
        </CardBody>
      </Card>

      {current ? (
        <Card>
          <CardHead
            title={current.title}
            sub={current.description || current.slug}
            icon="layers"
            actions={
              <>
                <Button size="sm" variant="ghost" icon="edit" onClick={() => setForm({ collection: current })}>
                  修改
                </Button>
                {can('assets.collections.delete') ? (
                  <Button size="sm" variant="danger" icon="trash" onClick={() => setRemoving(current)}>
                    删除
                  </Button>
                ) : null}
              </>
            }
          />
          <CardBody flush>
            <div style={{ padding: '12px 16px' }}>
              <Search value={q} onChange={setQ} placeholder="搜已通过的资源，加进这个合集" />
              {keyword && found.data ? (
                <div className="result-list" style={{ marginTop: 8 }}>
                  {found.data.assets.length ? (
                    found.data.assets.map((asset) => (
                      <div className="result-item" key={asset.id}>
                        <span className="grow truncate">
                          {asset.name}　<span className="mono dim">#{asset.id}</span>
                        </span>
                        {inCollection.has(asset.id) ? (
                          <Tag tone="ok">已在合集</Tag>
                        ) : (
                          <Button size="sm" variant="ghost" icon="plus" onClick={() => addItem(asset.id)}>
                            加入
                          </Button>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="inline-note">没找到匹配的资源。</div>
                  )}
                </div>
              ) : null}
            </div>

            {items.loading && !items.data ? <Skeleton rows={5} /> : null}
            {items.error && !items.data ? (
              <div style={{ padding: 16 }}>
                <LoadError error={items.error} onRetry={items.reload} />
              </div>
            ) : null}

            {items.data ? (
              rows.length ? (
                <div className="table-wrap">
                  <table className="table is-compact">
                    <thead>
                      <tr>
                        <th className="is-num">排序</th>
                        <th>资源</th>
                        <th>类型</th>
                        <th>版本</th>
                        <th>状态</th>
                        <th className="is-num">下载</th>
                        <th className="is-actions">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.assetId}>
                          <td className="is-num">{row.sort}</td>
                          <td>
                            <div>{row.name}</div>
                            <div className="mono dim">#{row.assetId} · {row.slug}</div>
                          </td>
                          <td>{kindTag(row.kind)}</td>
                          <td className="mono">{row.version}</td>
                          <td>
                            {statusTag(row.status)}
                            {row.hidden ? <Tag tone="warn">已下架</Tag> : null}
                          </td>
                          <td className="is-num">{fmtNumber(row.downloads)}</td>
                          <td className="is-actions">
                            <Button size="sm" variant="quiet" icon="trash" onClick={() => removeItem(row.assetId)}>
                              移出
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="合集是空的" text="在上面搜资源，点「加入」。" icon="assets" />
              )
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {form ? (
        <CollectionForm
          collection={form.collection}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            list.reload();
            refresh();
          }}
        />
      ) : null}

      {removing ? (
        <ActionDialog
          open
          title={'删除合集「' + removing.title + '」'}
          description="合集里的资源本身不受影响，只是分组没了。不可撤销。"
          confirmLabel="删除合集"
          tone="danger"
          requireText={removing.slug}
          requireLabel={'输入合集标识 ' + removing.slug + ' 确认'}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try {
              await api.deleteCollection(removing.id);
              toast({ tone: 'ok', title: '合集已删除', text: removing.title });
              setRemoving(null);
              setSelectedId(null);
              list.reload();
              refresh();
            } catch (error) {
              toastError(error, '删除失败');
            }
          }}
        />
      ) : null}
    </div>
  );
}

function CollectionForm({ collection, onClose, onSaved }) {
  const { toast, toastError } = useApp();
  const isNew = !collection;
  const [form, setForm] = useState({
    slug: isNew ? '' : collection.slug,
    title: isNew ? '' : collection.title,
    description: isNew ? '' : collection.description || '',
    sort: isNew ? 10 : collection.sort,
    featured: isNew ? false : collection.featured,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  async function save() {
    setPending(true);
    setError('');
    try {
      const body = {
        slug: form.slug.trim(),
        title: form.title.trim(),
        description: form.description,
        sort: Number(form.sort) || 0,
        featured: Boolean(form.featured),
      };
      if (isNew) {
        await api.createCollection(body);
        toast({ tone: 'ok', title: '合集已创建', text: body.title });
      } else {
        await api.patchCollection(collection.id, body);
        toast({ tone: 'ok', title: '合集已修改', text: body.title });
      }
      onSaved();
    } catch (err) {
      setError((err && err.message) || '保存失败');
      toastError(err, '合集没保存上');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={isNew ? '新建合集' : '修改合集'}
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
          <Field label="标识（slug）" hint="字母、数字、_ 或 -">
            <Input value={form.slug} onChange={set('slug')} className="mono" placeholder="dragonball" />
          </Field>
          <Field label="标题">
            <Input value={form.title} onChange={set('title')} placeholder="龙珠系列" />
          </Field>
          <Field label="排序" hint="数字越小越靠前">
            <Input type="number" value={form.sort} onChange={set('sort')} className="mono" />
          </Field>
        </div>
        <Field label="简介">
          <Textarea value={form.description} onChange={set('description')} rows={2} placeholder="给玩家看的一句话" />
        </Field>
        <span className="row">
          <Switch checked={form.featured} onChange={set('featured')} label="推荐" />
          <span>在资源库首页推荐</span>
        </span>
        {error ? <Banner tone="bad">{error}</Banner> : null}
      </div>
    </Modal>
  );
}

/* ================= 资源举报 ================= */

function AssetReportsTab() {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const [status, setStatus] = useState('open');
  const [busy, setBusy] = useState(0);
  const list = useResource(() => api.assetReports(status), [status, refreshToken]);
  const rows = list.data ? list.data.reports : [];

  async function handle(id, next) {
    setBusy(id);
    try {
      await api.handleAssetReport(id, next);
      toast({ tone: 'ok', title: next === 'resolved' ? '已标记处理' : '已驳回' });
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '处理失败');
    } finally {
      setBusy(0);
    }
  }

  return (
    <Card>
      <CardBody>
        <div className="toolbar">
          <Seg
            value={status}
            onChange={setStatus}
            options={[
              { value: 'open', label: '待处理' },
              { value: 'resolved', label: '已处理' },
              { value: 'dismissed', label: '已驳回' },
              { value: 'all', label: '全部' },
            ]}
          />
          <span className="spacer" />
          <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
            刷新
          </Button>
        </div>
        <div className="inline-note" style={{ marginTop: 8 }}>
          举报只做记录。要下架资源，去「资源库」搜到它点「下架」。
        </div>
      </CardBody>

      {list.loading && !list.data ? <Skeleton rows={6} /> : null}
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
                  <th>资源</th>
                  <th>原因</th>
                  <th>举报人</th>
                  <th>状态</th>
                  <th className="is-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((report) => (
                  <tr key={report.id}>
                    <td className="nowrap">{fmtDateTime(report.createdAt)}</td>
                    <td>
                      <div>{report.assetName}</div>
                      <div className="dim">
                        #{report.assetId} · {ASSET_KINDS[report.kind] || report.kind}
                      </div>
                    </td>
                    <td className="is-wrap">{report.reason || '—'}</td>
                    <td>{report.reporter}</td>
                    <td>
                      <Tag tone={report.status === 'open' ? 'warn' : report.status === 'resolved' ? 'ok' : undefined}>
                        {REPORT_STATUS[report.status] || report.status}
                      </Tag>
                    </td>
                    <td className="is-actions">
                      {report.status === 'open' && can('assets.review') ? (
                        <>
                          <Button size="sm" variant="quiet" loading={busy === report.id} onClick={() => handle(report.id, 'resolved')}>
                            标记已处理
                          </Button>
                          <Button size="sm" variant="quiet" loading={busy === report.id} onClick={() => handle(report.id, 'dismissed')}>
                            驳回
                          </Button>
                        </>
                      ) : (
                        <span className="dim">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={status === 'open' ? '没有待处理的资源举报' : '这里没有举报'} icon="flag" />
        )
      ) : null}
    </Card>
  );
}
