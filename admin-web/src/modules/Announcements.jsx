import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context';
import { api, uploadUpdate } from '../lib/client';
import { useResource } from '../lib/hooks';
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
  KV,
  LoadError,
  Modal,
  Pagination,
  Progress,
  Seg,
  Select,
  Skeleton,
  Switch,
  Tag,
  Tabs,
  Textarea,
  cx,
} from '../ui';
import { fmtBytes, fmtDateTime, fmtNumber } from '../lib/format';

export default function Announcements() {
  const { can } = useApp();
  const canNotices = can('notices.edit') || can('notices.history');
  const canReleases = can('releases.view');
  const canUpdates = can('updates.upload');
  const [tab, setTab] = useState(canNotices ? 'notices' : 'releases');

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          canNotices ? { value: 'notices', label: '公告与维护模式', icon: 'notices' } : null,
          canReleases ? { value: 'releases', label: '版本记录', icon: 'layers' } : null,
          canUpdates ? { value: 'updates', label: '更新包', icon: 'upload' } : null,
        ]}
      />
      {tab === 'notices' ? <NoticesTab /> : null}
      {tab === 'releases' ? <ReleasesTab /> : null}
      {tab === 'updates' ? <UpdatesTab /> : null}
    </div>
  );
}

/* ================= 公告与维护模式 ================= */

function NoticesTab() {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const canEdit = can('notices.edit');
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const platform = useResource(() => api.platform(), [refreshToken]);
  const history = useResource(() => api.notices({ limit, offset }), [offset, refreshToken]);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(null);

  const data = platform.data;
  const dirty = Boolean(
    form && data &&
      (form.notice !== (data.notice || '') || form.maintenance !== Boolean(data.maintenance) || form.maintenanceText !== (data.maintenanceText || ''))
  );

  useEffect(() => {
    if (data && !dirty) {
      setForm({ notice: data.notice || '', maintenance: Boolean(data.maintenance), maintenanceText: data.maintenanceText || '', note: '' });
    }
    // 只在平台数据换了的时候同步；正在编辑的内容不覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function save() {
    setSaving(true);
    try {
      await api.patchPlatform({
        notice: form.notice,
        maintenance: form.maintenance,
        maintenanceText: form.maintenanceText,
        note: form.note || undefined,
      });
      toast({ tone: 'ok', title: '公告已发布', text: '启动器下次刷新就会看到。' });
      platform.reload();
      history.reload();
      setOffset(0);
      refresh();
    } catch (error) {
      toastError(error, '公告没保存上');
    } finally {
      setSaving(false);
    }
  }

  async function restore({ reason }) {
    setSaving(true);
    try {
      await api.restoreNotice(restoring.id, reason || undefined);
      toast({ tone: 'ok', title: '已回滚到 #' + restoring.id });
      setRestoring(null);
      platform.reload();
      history.reload();
      setOffset(0);
      refresh();
    } catch (error) {
      toastError(error, '回滚失败');
    } finally {
      setSaving(false);
    }
  }

  if (platform.loading && !data) return <Skeleton rows={8} />;
  if (platform.error && !data) return <LoadError error={platform.error} onRetry={platform.reload} />;

  const rows = history.data ? history.data.notices : [];
  const current = history.data ? history.data.current : null;
  const sameAsCurrent = (row) =>
    current && row.notice === current.notice && row.maintenance === current.maintenance && row.maintenanceText === current.maintenanceText;
  const currentIndex = rows.findIndex(sameAsCurrent);

  return (
    <div className="stack-16">
      <div className="split-2">
        <Card>
          <CardHead title="公告" sub="启动器底栏显示的那一行字" icon="notices" />
          <CardBody>
            {form ? (
              <div className="col" style={{ gap: 14 }}>
                <Field label={'公告内容（' + form.notice.length + ' / 300）'}>
                  <Textarea
                    value={form.notice}
                    onChange={(value) => setForm({ ...form, notice: value })}
                    maxLength={300}
                    rows={3}
                    placeholder="留空就是不显示公告"
                    disabled={!canEdit}
                  />
                </Field>
                <span className="row">
                  <Switch
                    checked={form.maintenance}
                    onChange={(value) => setForm({ ...form, maintenance: value })}
                    disabled={!canEdit}
                    label="维护模式"
                  />
                  <span>维护模式（启动器会显示维护提示，并拦住进服）</span>
                </span>
                <Field label={'维护提示（' + form.maintenanceText.length + ' / 120）'}>
                  <Input
                    value={form.maintenanceText}
                    onChange={(value) => setForm({ ...form, maintenanceText: value })}
                    maxLength={120}
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="这次改动的备注（写进历史）">
                  <Input
                    value={form.note}
                    onChange={(value) => setForm({ ...form, note: value })}
                    maxLength={200}
                    placeholder="例如：周末活动预告"
                    disabled={!canEdit}
                  />
                </Field>
                <div className="row">
                  <Button variant="primary" icon="send" loading={saving} disabled={!canEdit || !dirty} onClick={save}>
                    发布
                  </Button>
                  {dirty ? (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        setForm({ notice: data.notice || '', maintenance: Boolean(data.maintenance), maintenanceText: data.maintenanceText || '', note: '' })
                      }
                    >
                      放弃修改
                    </Button>
                  ) : (
                    <span className="inline-note">没有改动。</span>
                  )}
                </div>
              </div>
            ) : null}
          </CardBody>
        </Card>

        <div className="col" style={{ gap: 16 }}>
          <Card>
            <CardHead title="启动器里长什么样" sub="所见即所得" icon="eye" />
            <CardBody>
              <div className="launcher-preview">
                <div className="inline-note">启动器底栏</div>
                <div className="launcher-strip">
                  <span className="dot" />
                  <span className="truncate">{form && form.notice ? form.notice : '（没有公告，启动器不显示这一条）'}</span>
                </div>
                {form && form.maintenance ? (
                  <div className="launcher-maint">
                    <Icon name="alert" size={14} />
                    {form.maintenanceText || '平台维护中，请稍后再试'}
                  </div>
                ) : null}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHead title="线上版本信息" sub="由「版本记录」维护，这里只读" icon="info" />
            <CardBody>
              <KV
                items={[
                  ['当前版本', <span className="mono" key="v">{data.latestVersion || '—'}</span>],
                  ['下载地址', data.downloadUrl ? <span className="mono" key="u" style={{ wordBreak: 'break-all' }}>{data.downloadUrl}</span> : '—'],
                  ['更新说明', data.releaseNotes || '—'],
                  ['邀请码', data.inviteRequired ? '注册需要邀请码' : '不需要邀请码'],
                  [
                    '公告来源',
                    data.noticeSource === 'admin' ? '管理台设置' : data.noticeSource === 'env' ? '服务器环境变量' : '未设置',
                  ],
                ]}
              />
            </CardBody>
          </Card>
        </div>
      </div>

      <Card>
        <CardHead
          title="公告历史"
          sub="每次改动都会留一版；点「回滚」把线上换成那一版"
          icon="history"
          actions={
            <Button size="sm" variant="ghost" icon="refresh" loading={history.loading} onClick={history.reload}>
              刷新
            </Button>
          }
        />
        <CardBody>
          {history.loading && !history.data ? <Skeleton rows={5} /> : null}
          {history.error && !history.data ? <LoadError error={history.error} onRetry={history.reload} /> : null}
          {history.data ? (
            rows.length ? (
              <div className="col" style={{ gap: 8 }}>
                {rows.map((row, index) => {
                  const isCurrent = index === currentIndex;
                  return (
                    <div className={cx('notice-item', isCurrent && 'is-current')} key={row.id}>
                      <div className="spread">
                        <div className="row-wrap">
                          <span className="mono dim">#{row.id}</span>
                          {isCurrent ? <Tag tone="amber">当前</Tag> : null}
                          {row.maintenance ? <Tag tone="warn">维护模式</Tag> : null}
                          <span className="inline-note">
                            {fmtDateTime(row.createdAt)} · {row.actorName || '系统'}
                          </span>
                        </div>
                        {canEdit && !isCurrent ? (
                          <Button size="sm" variant="ghost" icon="reset" onClick={() => setRestoring(row)}>
                            回滚到这一版
                          </Button>
                        ) : null}
                      </div>
                      <div>{row.notice ? row.notice : <span className="dim">（空公告）</span>}</div>
                      {row.maintenance ? <div className="inline-note">维护提示：{row.maintenanceText}</div> : null}
                      {row.note ? <div className="inline-note">备注：{row.note}</div> : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <Empty title="还没有历史记录" text="改一次公告就会多一条。" icon="history" />
            )
          ) : null}
        </CardBody>
        {history.data ? (
          <Pagination total={history.data.total} limit={limit} offset={offset} onOffset={setOffset} disabled={history.loading} />
        ) : null}
      </Card>

      {restoring ? (
        <ActionDialog
          open
          title={'回滚到 #' + restoring.id}
          description="公告、维护模式和维护提示都会换成这一版的内容，并追加一条新的历史记录。"
          confirmLabel="回滚"
          reason={{ label: '回滚备注（写进历史）', required: false, placeholder: '例如：活动取消，恢复原公告' }}
          pending={saving}
          onClose={() => setRestoring(null)}
          onConfirm={restore}
        />
      ) : null}
    </div>
  );
}

/* ================= 版本记录 ================= */

function ReleasesTab() {
  const { can, refreshToken, refresh, toast, toastError } = useApp();
  const canManage = can('releases.manage');
  const canPublish = can('releases.publish');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const query = { limit, offset };
  if (status) query.status = status;
  const list = useResource(() => api.releases(query), [status, offset, refreshToken]);
  const [form, setForm] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const [setLatest, setSetLatest] = useState(true);
  const [deleting, setDeleting] = useState(null);
  const [pending, setPending] = useState(false);

  const rows = list.data ? list.data.releases : [];

  async function publish() {
    setPending(true);
    try {
      await api.publishRelease(publishing.id, setLatest);
      toast({
        tone: 'ok',
        title: '已发布 ' + publishing.version,
        text: setLatest ? '并设为当前版本，客户端更新检查会指向它。' : '版本记录已标记为已发布。',
      });
      setPublishing(null);
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '发布失败');
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    setPending(true);
    try {
      await api.deleteRelease(deleting.id);
      toast({ tone: 'ok', title: '已删除 ' + deleting.version });
      setDeleting(null);
      list.reload();
      refresh();
    } catch (error) {
      toastError(error, '删除失败');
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
              onChange={(value) => { setStatus(value); setOffset(0); }}
              options={[
                { value: '', label: '全部' },
                { value: 'draft', label: '草稿' },
                { value: 'published', label: '已发布' },
              ]}
            />
            <span className="spacer" />
            <Button size="sm" variant="ghost" icon="refresh" loading={list.loading} onClick={list.reload}>
              刷新
            </Button>
            {canManage ? (
              <Button size="sm" variant="primary" icon="plus" onClick={() => setForm({ release: null })}>
                新建版本记录
              </Button>
            ) : null}
          </div>
          <div className="inline-note" style={{ marginTop: 8 }}>
            客户端的版本弹窗读这里的数据。草稿不会对外；「设为当前版本」会同时改线上的版本号、更新说明和下载地址。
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
                    <th>版本</th>
                    <th>发布日期</th>
                    <th>摘要</th>
                    <th className="is-num">条目</th>
                    <th>状态</th>
                    <th>下载地址</th>
                    <th className="is-num">大小</th>
                    <th className="is-actions">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((release) => (
                    <tr key={release.id}>
                      <td className="mono">{release.version}</td>
                      <td className="nowrap">{release.date}</td>
                      <td className="is-wrap">{release.summary || '—'}</td>
                      <td className="is-num">{release.items.length}</td>
                      <td>
                        <Tag tone={release.status === 'published' ? 'ok' : undefined}>
                          {release.status === 'published' ? '已发布' : '草稿'}
                        </Tag>
                        {release.isLatest ? <Tag tone="amber">当前版本</Tag> : null}
                      </td>
                      <td className="mono truncate" style={{ maxWidth: 220 }}>
                        {release.downloadUrl || '—'}
                      </td>
                      <td className="is-num nowrap">{release.sizeBytes ? fmtBytes(release.sizeBytes) : '—'}</td>
                      <td className="is-actions">
                        {canManage ? (
                          <Button size="sm" variant="quiet" icon="edit" onClick={() => setForm({ release })}>
                            修改
                          </Button>
                        ) : null}
                        {canPublish && release.status !== 'published' ? (
                          <Button size="sm" variant="quiet" icon="send" onClick={() => { setSetLatest(true); setPublishing(release); }}>
                            发布
                          </Button>
                        ) : null}
                        {canPublish && release.status === 'published' && !release.isLatest ? (
                          <Button size="sm" variant="quiet" icon="star" onClick={() => { setSetLatest(true); setPublishing(release); }}>
                            设为当前
                          </Button>
                        ) : null}
                        {canManage && !release.isLatest ? (
                          <Button size="sm" variant="quiet" icon="trash" onClick={() => setDeleting(release)}>
                            删除
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="没有版本记录" text={canManage ? '点右上角新建一条。' : '还没有人维护版本记录。'} icon="layers" />
          )
        ) : null}

        {list.data ? (
          <Pagination total={list.data.total} limit={limit} offset={offset} onOffset={setOffset} disabled={list.loading} />
        ) : null}
      </Card>

      {form ? (
        <ReleaseForm
          release={form.release}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            list.reload();
            refresh();
          }}
        />
      ) : null}

      {publishing ? (
        <Modal
          title={'发布 ' + publishing.version}
          sub={publishing.date + ' · ' + (publishing.summary || '无摘要')}
          onClose={pending ? () => {} : () => setPublishing(null)}
          footer={
            <>
              <span className="spacer" />
              <Button variant="ghost" onClick={() => setPublishing(null)} disabled={pending}>
                取消
              </Button>
              <Button variant="primary" icon="send" loading={pending} onClick={publish}>
                {setLatest ? '发布并设为当前版本' : '只标记为已发布'}
              </Button>
            </>
          }
        >
          <div className="col" style={{ gap: 14 }}>
            <span className="row">
              <Checkbox checked={setLatest} onChange={setSetLatest} label="设为当前版本" />
              <span>同时设为当前版本（客户端更新检查会指向它）</span>
            </span>
            {setLatest ? (
              <Banner tone="warn">
                线上的「当前版本、更新说明、下载地址」会被换成这一版：{publishing.version}。客户端下次检查更新就会看到它。
              </Banner>
            ) : (
              <Banner tone="info">只把这条记录标成「已发布」，线上版本不变。</Banner>
            )}
          </div>
        </Modal>
      ) : null}

      {deleting ? (
        <ActionDialog
          open
          title={'删除版本记录 ' + deleting.version}
          description="只删这条记录，不影响更新源里的文件。不可撤销。"
          confirmLabel="删除"
          tone="danger"
          requireText={deleting.version}
          pending={pending}
          onClose={() => setDeleting(null)}
          onConfirm={remove}
        />
      ) : null}
    </div>
  );
}

function ReleaseForm({ release, onClose, onSaved }) {
  const { toast, toastError } = useApp();
  const isNew = !release;
  const [form, setForm] = useState({
    version: isNew ? '' : release.version,
    date: isNew ? new Date().toISOString().slice(0, 10) : release.date,
    summary: isNew ? '' : release.summary || '',
    items: isNew ? '' : (release.items || []).join('\n'),
    downloadUrl: isNew ? '' : release.downloadUrl || '',
    sha512: isNew ? '' : release.sha512 || '',
    sizeBytes: isNew ? '' : release.sizeBytes || '',
    status: isNew ? 'draft' : release.status,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  async function save() {
    setPending(true);
    setError('');
    try {
      const body = {
        version: form.version.trim(),
        releasedAt: form.date,
        summary: form.summary.trim(),
        items: form.items.split('\n').map((line) => line.trim()).filter(Boolean),
        downloadUrl: form.downloadUrl.trim(),
        sha512: form.sha512.trim(),
        sizeBytes: form.sizeBytes === '' ? null : Number(form.sizeBytes),
        status: form.status,
      };
      if (isNew) {
        await api.createRelease(body);
        toast({ tone: 'ok', title: '版本记录已创建', text: body.version });
      } else {
        await api.patchRelease(release.id, body);
        toast({ tone: 'ok', title: '版本记录已修改', text: body.version });
      }
      onSaved();
    } catch (err) {
      setError((err && err.message) || '保存失败');
      toastError(err, '版本记录没保存上');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      wide
      title={isNew ? '新建版本记录' : '修改 ' + release.version}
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
          <Field label="版本号" hint="三段数字，例如 0.6.74">
            <Input value={form.version} onChange={set('version')} className="mono" placeholder="0.6.74" />
          </Field>
          <Field label="发布日期">
            <Input type="date" value={form.date} onChange={set('date')} />
          </Field>
          <Field label="状态">
            <Select
              value={form.status}
              onChange={set('status')}
              options={[
                { value: 'draft', label: '草稿' },
                { value: 'published', label: '已发布' },
              ]}
            />
          </Field>
          <Field label="安装包大小（字节）" hint="可留空">
            <Input type="number" value={form.sizeBytes} onChange={set('sizeBytes')} className="mono" placeholder="86400000" />
          </Field>
        </div>
        <Field label="摘要">
          <Input value={form.summary} onChange={set('summary')} maxLength={300} placeholder="一句话说这次更新了什么" />
        </Field>
        <Field label="更新条目" hint="一行一条，最多 40 条">
          <Textarea value={form.items} onChange={set('items')} rows={6} placeholder={'管理台改为独立网页\n修复房间列表人数显示错误'} />
        </Field>
        <div className="form-grid">
          <Field label="下载地址" hint="http(s) 开头，可留空">
            <Input value={form.downloadUrl} onChange={set('downloadUrl')} className="mono" placeholder="https://esf.example.com/ESF-Setup-0.6.74.exe" />
          </Field>
          <Field label="sha512" hint="latest.yml 里的那个，可留空">
            <Input value={form.sha512} onChange={set('sha512')} className="mono" />
          </Field>
        </div>
        {error ? <Banner tone="bad">{error}</Banner> : null}
      </div>
    </Modal>
  );
}

/* ================= 更新包 ================= */

function UpdatesTab() {
  const { refreshToken, refresh, toast, toastError } = useApp();
  const files = useResource(() => api.updateFiles(), [refreshToken]);
  const [queue, setQueue] = useState([]);
  const [over, setOver] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verify, setVerify] = useState(null);
  const inputRef = useRef(null);

  function patch(id, changes) {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  }

  async function uploadAll(fileList) {
    const picked = Array.from(fileList || []);
    for (const file of picked) {
      const id = file.name + ':' + file.size + ':' + Date.now();
      setQueue((prev) => prev.concat([{ id, name: file.name, size: file.size, progress: 0, state: 'uploading', error: '' }]));
      try {
        await uploadUpdate(file.name, file, (progress) => patch(id, { progress }));
        patch(id, { progress: 100, state: 'done' });
      } catch (error) {
        patch(id, { state: 'error', error: (error && error.message) || '上传失败' });
      }
    }
    files.reload();
    refresh();
    // 传完再清空选择框：上传期间它还显示着刚选的文件，传完才能再选同一个文件
    if (inputRef.current) inputRef.current.value = '';
  }

  async function runVerify() {
    setVerifying(true);
    setVerify(null);
    try {
      setVerify(await api.verifyUpdate());
    } catch (error) {
      toastError(error, '校验失败');
    } finally {
      setVerifying(false);
    }
  }

  const data = files.data;
  const latest = data ? data.latest : null;

  return (
    <div className="stack-16">
      <div className="split-2">
        <Card>
          <CardHead title="上传更新包" sub={'文件会写进更新源目录 ' + (data ? data.dir : '')} icon="upload" />
          <CardBody>
            <button
              type="button"
              className={cx('dropzone', over && 'is-over')}
              onClick={() => inputRef.current && inputRef.current.click()}
              onDragOver={(event) => { event.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => { event.preventDefault(); setOver(false); uploadAll(event.dataTransfer.files); }}
            >
              <Icon name="upload" size={22} />
              <span>把文件拖到这里，或点一下选择</span>
              <span className="inline-note">只收 .exe / .blockmap / .yml。先传安装包，再传 latest.yml。</span>
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".exe,.blockmap,.yml"
              hidden
              onChange={(event) => uploadAll(event.target.files)}
            />

            {queue.length ? (
              <div className="col" style={{ gap: 10, marginTop: 14 }}>
                {queue.map((item) => (
                  <div key={item.id} className="col" style={{ gap: 6 }}>
                    <div className="spread">
                      <span className="truncate">
                        {item.name}　<span className="dim">{fmtBytes(item.size)}</span>
                      </span>
                      {item.state === 'uploading' ? <span className="num">{item.progress}%</span> : null}
                      {item.state === 'done' ? <Tag tone="ok">已上传</Tag> : null}
                      {item.state === 'error' ? <Tag tone="bad">失败</Tag> : null}
                    </div>
                    {item.state === 'uploading' ? <Progress value={item.progress} /> : null}
                    {item.error ? <div className="field-error">{item.error}</div> : null}
                  </div>
                ))}
                <div className="row">
                  <Button size="sm" variant="ghost" onClick={() => setQueue((prev) => prev.filter((item) => item.state === 'uploading'))}>
                    清掉已完成的
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setQueue([])}>
                    全部清掉
                  </Button>
                </div>
              </div>
            ) : null}

            <Banner tone="info" icon="info">
              上传只是把文件放进更新源。版本号、更新说明要在「版本记录」里维护，客户端才会提示更新。
            </Banner>
          </CardBody>
        </Card>

        <Card>
          <CardHead
            title="latest.yml"
            sub="更新源里指向安装包的清单"
            icon="file"
            actions={
              <Button size="sm" variant="ghost" icon="shield-check" loading={verifying} disabled={!latest} onClick={runVerify}>
                校验
              </Button>
            }
          />
          <CardBody>
            {files.loading && !data ? <Skeleton rows={5} /> : null}
            {files.error && !data ? <LoadError error={files.error} onRetry={files.reload} /> : null}
            {data ? (
              latest ? (
                <div className="col" style={{ gap: 12 }}>
                  <KV
                    items={[
                      ['版本', <span className="mono" key="v">{latest.version || '—'}</span>],
                      ['安装包', <span className="mono" key="p">{latest.path || '—'}</span>],
                      ['大小', latest.size ? fmtBytes(latest.size) : '—'],
                      ['sha512', <span className="mono" key="s" style={{ wordBreak: 'break-all' }}>{latest.sha512 || '—'}</span>],
                      ['发布时间', latest.releaseDate ? fmtDateTime(latest.releaseDate) : '—'],
                    ]}
                  />
                  {verify ? (
                    <Banner tone={verify.match ? 'ok' : 'bad'}>
                      {verify.file}：清单里写的 sha512 和文件实际算出来的{verify.match ? '一致' : '不一致'}。
                      {verify.match ? '' : '客户端会拒绝下载这个包，请重新上传安装包和 latest.yml。'}
                    </Banner>
                  ) : null}
                </div>
              ) : (
                <Empty title="更新源里还没有 latest.yml" text="把 latest.yml 传上来，这里才会有内容。" icon="file" />
              )
            ) : null}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHead
          title="更新源文件"
          sub={data ? data.files.length + ' 个文件' : ''}
          icon="folder"
          actions={
            <Button size="sm" variant="ghost" icon="refresh" loading={files.loading} onClick={files.reload}>
              刷新
            </Button>
          }
        />
        <CardBody flush>
          {data ? (
            data.files.length ? (
              <div className="table-wrap">
                <table className="table is-compact">
                  <thead>
                    <tr>
                      <th>文件名</th>
                      <th className="is-num">大小</th>
                      <th>更新时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.files.map((file) => (
                      <tr key={file.name}>
                        <td className="mono">{file.name}</td>
                        <td className="is-num">{fmtBytes(file.size)}</td>
                        <td>{fmtDateTime(file.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="更新源是空的" text="把安装包和 latest.yml 传上来。" icon="folder" />
            )
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}
