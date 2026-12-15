import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pop } from './Overlay';
import { buildRadarNodes, radarOkCount } from '../lib/radarNodes';

/**
 * 左侧栏的迷你龙珠雷达。
 * 7 个点对应平台服务状态，点一下弹出明细。
 */
export default function RadarBadge({
  backend,
  hasGameDir,
  settings,
  serversOnline,
  updateInfo,
  onOpenGameDir,
}) {
  const [presenceOk, setPresenceOk] = useState(true);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        await window.electronAPI.presence.list();
        if (alive) setPresenceOk(true);
      } catch {
        if (alive) setPresenceOk(false);
      }
    };
    check();
    const timer = setInterval(check, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const nodes = buildRadarNodes({ backend, hasGameDir, settings, serversOnline, presenceOk, updateInfo });

  const okCount = radarOkCount(nodes);

  return (
    <div className="radar-badge">
      <button
        type="button"
        className={`game-tile game-tile--tool radar-trigger${open ? ' is-active' : ''}`}
        title={`龙珠雷达 ${okCount}/7`}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 44 44" className="radar-svg" aria-hidden="true">
          <circle cx="22" cy="22" r="18" className="radar-ring" />
          <circle cx="22" cy="22" r="9" className="radar-ring" />
          {nodes.map((node, index) => {
            const angle = -Math.PI / 2 + (index * Math.PI * 2) / nodes.length;
            return (
              <circle
                key={node.key}
                cx={22 + Math.cos(angle) * 14}
                cy={22 + Math.sin(angle) * 14}
                r="2.6"
                className={`radar-node${node.ok ? ' is-ok' : ' is-off'}`}
              />
            );
          })}
        </svg>
        <small>{okCount}/7</small>
      </button>

      {open &&
        createPortal(
          <Pop
            open
            placement="rail"
            className="radar-popover"
            onClose={() => setOpen(false)}
          >
            <header>
              <b>龙珠雷达</b>
              <span className={okCount === 7 ? 'is-ok' : 'is-warn'}>{okCount}/7 正常</span>
            </header>
            <ul>
              {nodes.map((node) => {
                // 状态即入口：目录/模组两行不只报告状态，还给一个能去修的地方
                const fixable = (node.key === 'dir' || node.key === 'mod') && Boolean(onOpenGameDir);
                return (
                  <li key={node.key}>
                    <span className={`radar-dot${node.ok ? ' is-ok' : ' is-off'}`} />
                    <span className="radar-item-copy">
                      <b>{node.label}</b>
                      <small>{node.detail}</small>
                    </span>
                    {fixable ? (
                      <button type="button" className="radar-fix" onClick={onOpenGameDir}>
                        {node.ok ? '更换' : '去设置'}
                      </button>
                    ) : (
                      <em>{node.ok ? '正常' : '异常'}</em>
                    )}
                  </li>
                );
              })}
            </ul>
          </Pop>,
          document.body
        )}
    </div>
  );
}