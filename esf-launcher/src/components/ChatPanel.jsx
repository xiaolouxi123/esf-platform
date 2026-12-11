import { useCallback, useEffect, useRef, useState } from 'react';
import Avatar from './Avatar';
import Icon from './Icon';
import { formatRelative } from '../lib/format';
import { askConfirm } from '../lib/dialog';
import { errorText } from '../lib/errorText';

const POLL_MS = 6000;
const TAGS = ['全部'];

/**
 * 大厅频道：消息流 + 频道信息卡（右侧成员栏常驻）。
 * 未读以服务端 read 指针为准，页面可见时自动上报已读。
 */
export default function ChatPanel({ user, toast, titles = [], showIntro = false }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [tag, setTag] = useState('全部');
  const [meta, setMeta] = useState(null);
  const lastIdRef = useRef(0);
  const listRef = useRef(null);
  const pinnedRef = useRef(true);
  const bootedRef = useRef(false);
  const titleById = new Map(titles.map((item) => [Number(item.id), item]));
  const titleOf = (member) => titleById.get(Number(member?.titleId));

  const reportRead = useCallback((messageId) => {
    if (!messageId) return;
    window.electronAPI.chat.read(messageId).catch(() => {});
  }, []);

  const merge = useCallback(
    (incoming) => {
      if (!incoming || incoming.length === 0) return;
      setMessages((prev) => {
        const map = new Map(prev.map((item) => [item.id, item]));
        for (const item of incoming) map.set(item.id, item);
        return [...map.values()].sort((a, b) => a.id - b.id).slice(-80);
      });
      const maxId = Math.max(...incoming.map((item) => Number(item.id) || 0));
      lastIdRef.current = Math.max(lastIdRef.current, maxId);
      if (document.visibilityState === 'visible') reportRead(maxId);
    },
    [reportRead]
  );

  const load = useCallback(
    async (after) => {
      try {
        const data = await window.electronAPI.chat.list(after);
        merge(data.messages || []);
        setError('');
      } catch (err) {
        setError(errorText(err, '频道暂时不可用，请稍后再试'));
      }
    },
    [merge]
  );

  useEffect(() => {
    let alive = true;
    window.electronAPI.chat
      .state()
      .then((data) => {
        if (!alive) return;
        setMeta(data?.channel || null);
        if (data?.lastMessageId) reportRead(data.lastMessageId);
      })
      .catch(() => {});
    const boot = setTimeout(() => load(0), 0);
    const timer = setInterval(() => load(lastIdRef.current), POLL_MS);

    const refresh = () => {
      if (document.visibilityState === 'visible') load(lastIdRef.current);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      alive = false;
      clearTimeout(boot);
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, reportRead]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (!bootedRef.current || pinnedRef.current || nearBottom) {
      el.scrollTop = el.scrollHeight;
      pinnedRef.current = true;
    }
    if (!bootedRef.current && messages.length) bootedRef.current = true;
  }, [messages.length]);

  const reportMessage = async (message) => {
    const ok = await askConfirm({
      title: `举报 ${message.user.gameName} 的消息？`,
      message: '管理员只会看到被举报的这一条内容，不会看到完整聊天记录。',
      confirmText: '提交举报',
    });
    if (!ok) return;
    try {
      await window.electronAPI.chat.report(message.id, '不当言论');
      toast('已提交，管理员会在 24 小时内处理', 'ok');
    } catch (err) {
      toast(errorText(err, '频道暂时不可用，请稍后再试'), 'error');
    }
  };

  const send = async () => {    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    try {
      const data = await window.electronAPI.chat.send(text);
      setDraft('');
      merge([data.message]);
      setError('');
    } catch (err) {
      toast(errorText(err, '频道暂时不可用，请稍后再试'), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="channel-layout">
      <section className="card card--chat">
        <div className="channel-tags" role="tablist" aria-label="频道筛选">
          {TAGS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tag === item}
              className={`channel-tag${tag === item ? ' is-active' : ''}`}
              onClick={() => setTag(item)}
            >
              {item}
            </button>
          ))}
          <span className="channel-tag-note">公开频道只有一条，标签留给后续扩展</span>
        </div>

        <div
          className="chat-list"
          ref={listRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
        >
          {error && messages.length > 0 && (
            <div className="chat-offline">
              <span>频道消息没有同步上</span>
              <button type="button" onClick={() => load(lastIdRef.current)}>
                重试
              </button>
            </div>
          )}
          {showIntro && (
            <div className="channel-welcome">
              <div className="channel-welcome-title">
                <span>#</span> 欢迎来到大厅频道
              </div>
              <p>全服玩家实时聊天。组队、约战、反馈问题都可以在这里发，进服遇到问题优先带截图。</p>
              <div className="channel-rules">
                <span>保持友好</span>
                <span>禁止广告</span>
                <span>组队可发 IP</span>
              </div>
            </div>
          )}
          {messages.length === 0 ? (
            <p className={`admin-muted${error ? ' chat-error' : ''}`}>
              {error ? `频道连接失败：${error}（自动重试中）` : '还没有消息，打个招呼吧'}
            </p>
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={`chat-row${message.user.id === user?.id ? ' is-self' : ''}`}
              >
                <Avatar user={message.user} size="xs" />
                <div className="chat-body">
                  <div className="chat-meta">
                    <b style={{ color: titleOf(message.user)?.color }}>{message.user.gameName}</b>
                    {titleOf(message.user) && (
                      <span
                        className="chat-title"
                        style={{
                          color: titleOf(message.user).color,
                          borderColor: `${titleOf(message.user).color}55`,
                        }}
                      >
                        {titleOf(message.user).name}
                      </span>
                    )}
                    <span>{formatRelative(message.createdAt)}</span>
                    {message.user.id !== user?.id ? (
                      <button
                        type="button"
                        className="chat-report"
                        title="举报这条消息"
                        onClick={() => reportMessage(message)}
                      >
                        举报
                      </button>
                    ) : null}
                  </div>
                  <p>{message.body}</p>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="chat-input">
          <input
            type="text"
            value={draft}
            maxLength={200}
            placeholder="说点什么…"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={sending || !draft.trim()}
            onClick={send}
          >
            {sending ? <span className="spinner" /> : <Icon name="play" size={12} />}
          </button>
        </div>
      </section>

      <aside className="channel-info">
        <div className="channel-info-head">
          <b># 大厅频道</b>
          <small>全服玩家实时聊天</small>
        </div>
        <dl className="channel-info-list">
          <div>
            <dt>可见范围</dt>
            <dd>{meta?.visibility || '全服公开'}</dd>
          </div>
          <div>
            <dt>发言权限</dt>
            <dd>{meta?.postRole || '全体玩家'}</dd>
          </div>
          <div>
            <dt>刷新间隔</dt>
            <dd>{meta?.pollSeconds || POLL_MS / 1000} 秒</dd>
          </div>
          <div>
            <dt>保留条数</dt>
            <dd>最近 {meta?.retained || 300} 条</dd>
          </div>
        </dl>
        <div className="channel-info-block">
          <b>快捷指令</b>
          <ul>
            <li>
              <code>/who</code> 看在线人
            </li>
            <li>
              <code>/ip</code> 查当前地图 IP
            </li>
            <li>
              <code>/report</code> 反馈问题
            </li>
          </ul>
        </div>
        <p className="channel-info-foot">
          <Icon name="bell" size={12} /> 私聊请点右侧成员头像 →「发私聊」
        </p>
      </aside>
    </div>
  );
}
