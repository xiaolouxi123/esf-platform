import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { Sheet } from './Overlay';
import releases from '../data/releases.json';

const compareVersion = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

/**
 * 版本记录：按版本倒序列出每次更新改了什么。
 * 优先读平台的 GET /api/releases（值班台里维护的那份），读不到或为空时
 * 回落到 src/data/releases.json（随构建发布），两边不会因为先后发版而打架。
 * 外壳走共用浮层原语 Sheet（md 档），只换外壳。
 */
export default function ReleasesModal({ currentVersion = '', onClose }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('');
  const [remote, setRemote] = useState(null);
  const searchRef = useRef(null);

  // Esc 关闭交给 Sheet 原语，这里只保留搜索框自动聚焦
  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    let alive = true;
    window.electronAPI?.releases?.()
      .then((data) => {
        if (alive && Array.isArray(data?.releases) && data.releases.length) setRemote(data.releases);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const sorted = useMemo(() => {
    const source = remote && remote.length ? remote : releases;
    return [...source].sort((a, b) => compareVersion(b.version, a.version));
  }, [remote]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return sorted;
    return sorted.filter((release) => {
      if (`v${release.version}`.includes(keyword)) return true;
      if ((release.date || '').includes(keyword)) return true;
      if ((release.summary || '').toLowerCase().includes(keyword)) return true;
      return (release.items || []).some((item) => item.toLowerCase().includes(keyword));
    });
  }, [query, sorted]);

  const selected = useMemo(
    () => filtered.find((release) => release.version === active) || filtered[0] || null,
    [filtered, active]
  );

  const total = sorted.length;
  const oldest = sorted[total - 1]?.version || '';
  const hasCurrent = sorted.some((release) => release.version === currentVersion);

  const badgeOf = (release, index) => {
    if (hasCurrent && release.version === currentVersion) return '当前';
    if (!hasCurrent && index === 0) return '最新';
    return '';
  };

  return (
    <Sheet
      open
      size="md"
      className="release-modal"
      eyebrow="CHANGELOG · 版本记录"
      title="版本记录"
      subtitle={`从 v${oldest} 到 v${sorted[0]?.version}，共 ${total} 个版本，只保留每次更新真正改了什么。`}
      onClose={onClose}
    >
      <div className="release-body">
        <div className="release-side">
          <label className="release-search">
            <Icon name="search" size={13} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder="搜索版本号或关键词"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          <div className="release-list" role="listbox" aria-label="版本列表">
            {filtered.map((release) => {
              const isActive = selected && release.version === selected.version;
              const badge = badgeOf(release, sorted.indexOf(release));
              return (
                <button
                  key={release.version}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`release-item${isActive ? ' is-active' : ''}`}
                  onClick={() => setActive(release.version)}
                >
                  <b>v{release.version}</b>
                  {badge && <em className="release-current">{badge}</em>}
                  <span>{release.date}</span>
                </button>
              );
            })}
            {filtered.length === 0 && <p className="release-empty">没有匹配的版本</p>}
          </div>
        </div>

        <div className="release-detail">
          {selected ? (
            <>
              <div className="release-detail-head">
                <h3>v{selected.version}</h3>
                <span>{selected.date}</span>
                {hasCurrent && currentVersion === selected.version && (
                  <em className="release-current">当前版本</em>
                )}
                {!hasCurrent && selected.version === sorted[0]?.version && (
                  <em className="release-current">最新版本</em>
                )}
              </div>
              {selected.summary && <p className="release-summary">{selected.summary}</p>}
              <ul className="release-points">
                {(selected.items || []).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="release-note">
                {remote
                  ? '版本记录来自平台服务，由值班台维护；安装包里另有一份作兜底。'
                  : '版本记录随安装包一起发布；更早的改动只保留摘要。'}
              </p>
            </>
          ) : (
            <p className="release-empty">换个关键词试试，比如「排位」「约战」「音效」。</p>
          )}
        </div>
      </div>
    </Sheet>
  );
}
