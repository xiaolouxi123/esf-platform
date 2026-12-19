import { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import Avatar from './Avatar';
import { formatBytes, formatRelative, isStaff } from '../lib/format';
import { errorText } from '../lib/errorText';

const COMMENT_PAGE = 20;

function Stars({ value, count, onRate, disabled, label }) {
  const [hover, setHover] = useState(0);
  const shown = hover || Math.round(Number(value) || 0);
  return (
    <div className="asset-rating" aria-label={'评分 ' + (Number(value) || 0) + ' 分'}>
      <div className="asset-stars">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            className={'asset-star' + (star <= shown ? ' is-on' : '')}
            aria-label={'打 ' + star + ' 星'}
            title={label || ('打 ' + star + ' 星')}
            disabled={disabled}
            onMouseEnter={() => setHover(star)}
            onMouseLeave={() => setHover(0)}
            onClick={() => onRate(star)}
          >
            ★
          </button>
        ))}
      </div>
      <span>
        {Number(value) ? Number(value).toFixed(1) : '暂无评分'}
        {count ? ' · ' + count + ' 人' : ''}
      </span>
    </div>
  );
}

export default function AssetDetailExtras({ asset, user, toast, onChanged }) {
  const staff = isStaff(user?.role);
  const approved = asset.status === 'approved' && !asset.hidden;
  const ownAsset = asset.authorId != null && user?.id != null && Number(asset.authorId) === Number(user.id);
  const canDeleteComment = (comment) =>
    staff || Boolean(asset.canManage) || (user?.id != null && Number(comment.userId) === Number(user.id));
  const [tab, setTab] = useState('files');
  const [comments, setComments] = useState([]);
  const [commentTotal, setCommentTotal] = useState(Number(asset.commentCount) || 0);
  const [commentText, setCommentText] = useState('');
  const [loadingComments, setLoadingComments] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState('');
  const [reported, setReported] = useState(false);
  const [myRating, setMyRating] = useState(Number(asset.myRating) || 0);

  const files = Array.isArray(asset.files) ? asset.files : [];
  const versions = Array.isArray(asset.versions) ? asset.versions : [];
  const tags = Array.isArray(asset.tags)
    ? asset.tags.map((tag) => String(tag).trim()).filter(Boolean)
    : String(asset.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean);
  const userNameOf = (comment) => comment.userName || comment.user?.gameName || comment.user?.username || '玩家';

  const loadComments = useCallback(async (offset = 0) => {
    if (offset === 0) setLoadingComments(true);
    else setLoadingMore(true);
    try {
      const data = await window.electronAPI.assets.comments(asset.id, { limit: COMMENT_PAGE, offset });
      const list = data.comments || [];
      setComments((prev) => {
        if (offset === 0) return list;
        const seen = new Set(prev.map((item) => Number(item.id)));
        return [...prev, ...list.filter((item) => !seen.has(Number(item.id)))];
      });
      setCommentTotal(Number(data.total) || 0);
    } catch {
      if (offset === 0) {
        setComments([]);
        setCommentTotal(0);
      }
    } finally {
      setLoadingComments(false);
      setLoadingMore(false);
    }
  }, [asset.id]);

  useEffect(() => {
    const timer = setTimeout(() => loadComments(0), 0);
    return () => clearTimeout(timer);
  }, [loadComments]);

  const rate = async (stars) => {
    if (busy || !approved || ownAsset) return;
    setBusy(true);
    try {
      const data = await window.electronAPI.assets.rate(asset.id, stars);
      setMyRating(stars);
      toast('已评 ' + stars + ' 星', 'ok');
      onChanged?.({ rating: data.rating });
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendComment = async () => {
    const body = commentText.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await window.electronAPI.assets.comment(asset.id, body);
      setCommentText('');
      await loadComments(0);
      onChanged?.({ commentDelta: 1 });
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeComment = async (commentId) => {
    try {
      await window.electronAPI.assets.deleteComment(asset.id, commentId);
      await loadComments(0);
      onChanged?.({ commentDelta: -1 });
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const sendReport = async () => {
    if (reportText.trim().length < 2) return toast('写两句举报原因', 'error');
    setBusy(true);
    try {
      await window.electronAPI.assets.report(asset.id, reportText.trim());
      setReportOpen(false);
      setReportText('');
      setReported(true);
      toast('已提交举报，管理员会处理', 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const tabs = useMemo(
    () => [
      { value: 'files', label: '文件 ' + (files.length || asset.fileCount || 0) },
      { value: 'versions', label: '版本 ' + (versions.length || 1) },
      { value: 'comments', label: '评论 ' + (commentTotal ?? asset.commentCount ?? 0) },
    ],
    [files.length, versions.length, commentTotal, asset.fileCount, asset.commentCount]
  );

  const ratingLabel = !approved ? '资源上架后才能评分' : ownAsset ? '不能给自己的资源评分' : '点击星星评分';
  const commentPlaceholder = !approved ? '资源上架后才能评论' : ownAsset ? '说说这个资源的使用感受，或提醒其他玩家注意事项…' : '说点什么：手感、兼容性、安装遇到的问题…';

  return (
    <div className="asset-extras">
      <div className="asset-rating-line">
        <Stars
          value={asset.rating?.average || 0}
          count={asset.rating?.count || 0}
          onRate={rate}
          disabled={busy || ownAsset || !approved || !window.electronAPI?.assets}
          label={ratingLabel}
        />
        {approved ? (
          <button type="button" className="asset-report-link" onClick={() => setReportOpen((open) => !open)} disabled={reported}>
            <Icon name="alert" size={11} /> {reported ? '已举报' : '举报'}
          </button>
        ) : null}
      </div>
      {myRating && approved ? <p className="asset-my-rating">你打了 {myRating} 星</p> : null}
      {!approved ? <p className="asset-extra-hint">资源上架后才会开放评分、评论与举报。</p> : null}
      {approved && ownAsset ? <p className="asset-extra-hint">这是你自己的资源，不能给自己评分。</p> : null}
      {reported ? <p className="asset-extra-hint">举报已提交，管理员会尽快核对；同一资源 24 小时内不需要重复举报。</p> : null}

      {reportOpen && approved ? (
        <div className="asset-report-box">
          <textarea
            value={reportText}
            maxLength={500}
            aria-label="举报原因"
            placeholder="说明问题：文件损坏 / 盗用 / 含可执行文件 / 与说明不符…"
            onChange={(event) => setReportText(event.target.value)}
          />
          <div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReportOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || reportText.trim().length < 2} onClick={sendReport}>
              提交举报
            </button>
          </div>
        </div>
      ) : null}

      {tags.length ? (
        <div className="asset-tag-list">
          {tags.map((tag) => (
            <span key={tag} className="asset-tag">#{tag}</span>
          ))}
        </div>
      ) : null}

      <div className="asset-tabs" role="tablist" aria-label="资源详情分区">
        {tabs.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            className={'asset-tab' + (tab === item.value ? ' is-active' : '')}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'files' ? (
        <div className="asset-file-list">
          {files.length ? (
            files.map((file) => (
              <div className="asset-file-row" key={file.id || file.path}>
                <code title={file.path}>{file.path}</code>
                <span>{formatBytes(file.size)}</span>
              </div>
            ))
          ) : asset.fileName ? (
            <div className="asset-file-row">
              <code title={asset.targetPath || asset.fileName}>{asset.targetPath || asset.fileName}</code>
              <span>{formatBytes(asset.fileSize)}</span>
            </div>
          ) : (
            <p className="asset-extra-empty">这个版本没有登记文件清单。</p>
          )}
          <p className="asset-extra-hint">安装时逐文件校验 sha256，失败会自动回滚。</p>
        </div>
      ) : null}

      {tab === 'versions' ? (
        <div className="asset-version-list">
          {versions.length ? (
            versions.map((version) => (
              <div className={'asset-version-row' + (version.version === asset.version ? ' is-current' : '')} key={version.version + version.createdAt}>
                <div>
                  <b>v{version.version}</b>
                  {version.version === asset.version ? <i className="asset-version-current">当前</i> : null}
                  <em>{formatRelative(version.createdAt)}</em>
                </div>
                <span className={'asset-version-state is-' + version.status}>
                  {version.status === 'approved' ? '已上架' : version.status === 'pending' ? '待审核' : '已驳回'}
                </span>
                <p>{version.changelog || '这个版本没有写更新说明。'}</p>
                {version.reviewNote ? <small className="asset-version-note">审核意见：{version.reviewNote}</small> : null}
                <small>{version.fileCount} 个文件 · {formatBytes(version.totalSize)}</small>
              </div>
            ))
          ) : (
            <p className="asset-extra-empty">还没有版本历史。</p>
          )}
        </div>
      ) : null}

      {tab === 'comments' ? (
        <div className="asset-comments">
          {approved ? (
            <div className="asset-comment-form">
              <textarea
                value={commentText}
                maxLength={300}
                aria-label="评论内容"
                placeholder={commentPlaceholder}
                onChange={(event) => setCommentText(event.target.value)}
              />
              <div className="asset-comment-form__foot">
                <span className="asset-comment-count">{commentText.length}/300</span>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy || !commentText.trim()} onClick={sendComment}>
                  {busy ? '处理中…' : '发表'}
                </button>
              </div>
            </div>
          ) : (
            <p className="asset-extra-empty">资源上架后才能评论。</p>
          )}
          {loadingComments ? (
            <p className="asset-extra-empty">正在读取评论…</p>
          ) : comments.length ? (
            <>
              {comments.map((comment) => (
                <div className="asset-comment" key={comment.id}>
                  <Avatar user={{ gameName: userNameOf(comment), avatar: comment.avatar || comment.user?.avatar }} size="xs" />
                  <div>
                    <div className="asset-comment-head">
                      <b>{userNameOf(comment)}</b>
                      <span>{formatRelative(comment.createdAt)}</span>
                      {canDeleteComment(comment) ? (
                        <button type="button" aria-label="删除评论" onClick={() => removeComment(comment.id)}>
                          <Icon name="close" size={10} />
                        </button>
                      ) : null}
                    </div>
                    <p>{comment.body}</p>
                  </div>
                </div>
              ))}
              {comments.length < commentTotal ? (
                <button type="button" className="btn btn-ghost btn-sm asset-comment-more" disabled={loadingMore} onClick={() => loadComments(comments.length)}>
                  {loadingMore ? '加载中…' : '加载更多评论（还有 ' + Math.max(0, commentTotal - comments.length) + ' 条）'}
                </button>
              ) : null}
            </>
          ) : (
            <p className="asset-extra-empty">还没有评论，来当第一个。</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
