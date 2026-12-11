import { useCallback, useEffect, useState } from 'react';
import Icon from './Icon';
import { errorText } from '../lib/errorText';

/**
 * 游戏目录引导：登录页用的自包含组件。
 *
 * 存在的理由：过去未登录点「不登录，直接进游戏」会因为没有游戏目录而失败，
 * 但设置抽屉只挂在大厅，登录页上没有任何可点的出路——玩家只看到一句
 * 「请先在设置里选择游戏目录」，然后卡死。
 *
 * 这里不搬整个设置抽屉（登录页上「账号 / 安全 / 画面」这些分区没有意义，
 * 而且要把大厅一堆状态一起搬走），只做一件事：让玩家能在这里就把游戏目录设好。
 *
 * 三态：missing（完全没设）/ partial（找到主程序但没模组）/ ready（已就绪，不渲染）。
 *
 * 高度是硬约束：登录页 .auth-shell 是 overflow: hidden，卡片一旦超过视口就被裁掉。
 * 所以这里做成单行（文字 + 按钮同排，宽度不够才换行），完整说明放 title。
 */
export default function GameDirCallout({ onResolved }) {
  const [state, setState] = useState('loading');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  // 读设置统一走这里：主进程的 dialog:* 自己会落盘，所以读完就是最新值。
  // 用可选链兜住 preload 异常——挂载期抛错会把整张登录页打崩，比「按钮点了没反应」更糟。
  const readSettings = useCallback(async () => {
    try {
      const get = window.electronAPI?.settings?.get;
      if (typeof get !== 'function') return null;
      return await get();
    } catch {
      return null;
    }
  }, []);

  const apply = useCallback((current) => {
    if (current?.hlPath && current?.esfModDir) setState('ready');
    else if (current?.hlPath) setState('partial');
    else setState('missing');
  }, []);

  const refresh = useCallback(async () => {
    const current = await readSettings();
    apply(current);
    return current;
  }, [readSettings, apply]);

  useEffect(() => {
    // 首屏读一次设置。setState 放在 promise 回调里（不在 effect 体内同步调用），
    // 并用 alive 防止组件卸载后还在写状态。
    let alive = true;
    readSettings().then((current) => {
      if (alive) apply(current);
    });
    return () => {
      alive = false;
    };
  }, [readSettings, apply]);

  const run = async (kind) => {
    if (busy) return;
    setBusy(kind);
    setMessage('');
    try {
      const dialog = window.electronAPI?.dialog;
      const call = kind === 'auto' ? dialog?.autoFindGameDir : dialog?.pickGameDir;
      if (typeof call !== 'function') {
        setMessage('目录设置接口不可用，请重启启动器后再试');
        return;
      }
      const result = await call();
      await refresh();
      onResolved?.(result);
      if (kind === 'auto' && !result?.modDir) {
        setMessage('找到主程序了，但没找到 esf 模组文件夹，请手动选择整合包根目录');
      }
    } catch (err) {
      if (err?.code !== 'CANCELED') setMessage(errorText(err, '操作没成功，请稍后再试'));
    } finally {
      setBusy('');
    }
  };

  if (state === 'loading' || state === 'ready') return null;

  const partial = state === 'partial';

  return (
    <div className="gamedir-callout" role="group" aria-label="游戏目录设置">
      <p
        className="gamedir-callout-text"
        title={
          partial
            ? '找到了游戏主程序，但还没指定 esf 模组文件夹，不设置无法启动游戏'
            : '还没设置游戏目录，不设置无法启动游戏'
        }
      >
        <Icon name="alert" size={14} />
        {partial ? '还没指定 esf 模组文件夹' : '还没设置游戏目录'}
      </p>
      <div className="gamedir-callout-actions">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => run('auto')}
          disabled={Boolean(busy)}
        >
          {busy === 'auto' ? <span className="spinner" /> : <Icon name="search" size={13} />} 自动寻找
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => run('pick')}
          disabled={Boolean(busy)}
        >
          {busy === 'pick' ? <span className="spinner" /> : <Icon name="folder" size={13} />} 选择目录
        </button>
      </div>
      {message ? <p className="gamedir-callout-msg">{message}</p> : null}
    </div>
  );
}
