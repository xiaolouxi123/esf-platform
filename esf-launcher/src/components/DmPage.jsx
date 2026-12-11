import { useCallback, useEffect, useRef, useState } from 'react';
import Avatar from './Avatar';
import Icon from './Icon';
import EmptyState from './EmptyState';
import { formatRelative, roleLabel } from '../lib/format';
import { askConfirm } from '../lib/dialog';
import { errorText } from '../lib/errorText';

const POLL_OPEN_MS = 4000;
const POLL_LIST_MS = 12000;
const TYPING_THROTTLE_MS = 3000;

function mergeMessages(previous, incoming) {
  const seen = new Set(previous.filter((item) => !item.pending).map((item) => item.id));
  const fresh = incoming.filter((item) => !seen.has(item.id));
  if (fresh.length === 0) return previous;
  return [...previous.filter((item) => item.pending), ...fresh];
}

/** 私聊页：左会话列表 + 右会话。未读/已读/正在输入都以服务端为准。 */
export default function DmPage({ user, toast, initialPeer, onPeerConsumed, onBack, onOpenMembers }) {
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [readState, setReadState] = useState({ myReadId: 0, peerReadId: 0 });
  const [peerTyping, setPeerTyping] = useState(false);
  const [peer, setPeer] = useState(null);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockedByPeer, setBlockedByPeer] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [chatError, setChatError] = useState('');

  const messagesRef = useRef(null);
  const listRef = useRef(null);
  const activeRef = useRef(null);
  const lastIdRef = useRef(0);
  const typingAtRef = useRef(0);

  const showError = useCallback(
    (err) => {
      if (toast) toast(errorText(err, '私聊加载失败，请稍后再试'), 'error');
    },
    [toast]
  );

  const refreshList = useCallback(async () => {
    try {
      const data = await window.electronAPI.dm.conversations();
      const list = Array.isArray(data) ? data : Array.isArray(data?.conversations) ? data.conversations : [];
      setConversations(list);
      setLoadError('');
      return list;
    } catch (err) {
      setLoadError(errorText(err, '私聊加载失败，请稍后再试'));
      showError(err);
      return [];
    } finally {
      setLoading(false);
    }
  }, [showError]);

  const applyPeerState = useCallback((data) => {
    if (data.peer) setPeer(data.peer);
    if (typeof data.peerTyping === 'boolean') setPeerTyping(data.peerTyping);
    if (typeof data.blockedByMe === 'boolean') setBlockedByMe(data.blockedByMe);
    if (typeof data.blockedByPeer === 'boolean') setBlockedByPeer(data.blockedByPeer);
    if (data.myReadId != null && data.peerReadId != null) {
      setReadState({ myReadId: Number(data.myReadId), peerReadId: Number(data.peerReadId) });
    }
  }, []);

  const markRead = useCallback(async (conversationId, messageId) => {
    if (!conversationId) return;
    try {
      const state = await window.electronAPI.dm.read(conversationId, messageId);
      if (state) setReadState((prev) => ({ ...prev, myReadId: Number(state.myReadId) }));
    } catch {
      /* 读回执失败不打断输入 */
    }
  }, []);

  const openConversation = useCallback(
    async (conversationId, seedPeer) => {
      activeRef.current = conversationId;
      setActiveId(conversationId);
      setMessages([]);
      lastIdRef.current = 0;
      setMenuOpen(false);
      setPeer(seedPeer || null);
      setChatError('');
      try {
        const data = await window.electronAPI.dm.messages(conversationId, 0);
        const list = Array.isArray(data?.messages) ? data.messages : [];
        setMessages(list);
        lastIdRef.current = list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0);
        applyPeerState(data);
        const lastPeerMessage = [...list].reverse().find((item) => Number(item.senderId) !== Number(user?.id));
        await markRead(conversationId, lastPeerMessage ? lastPeerMessage.id : undefined);
        setConversations((prev) =>
          prev.map((item) => (item.id === conversationId ? { ...item, unread: 0 } : item))
        );
      } catch (err) {
        setChatError(errorText(err, '会话加载失败，请稍后再试'));
        showError(err);
      }
    },
    [applyPeerState, markRead, showError, user?.id]
  );

  // 首屏：拉列表；如果是从成员卡点进来的，交给下面的 initialPeer 效果处理
  useEffect(() => {
    let alive = true;
    (async () => {
      const list = await refreshList();
      if (!alive || initialPeer?.id) return;
      if (list.length > 0) openConversation(list[0].id, list[0].peer);
    })();
    return () => {
      alive = false;
    };
    // 只在进入页面时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 从成员卡「发私聊」进来：即使已经停在私聊页，也要立即建会话并打开
  useEffect(() => {
    const peerId = initialPeer?.id;
    if (!peerId) return undefined;
    let alive = true;
    (async () => {
      try {
        const result = await window.electronAPI.dm.start(peerId);
        if (!alive || !result?.conversationId) return;
        await refreshList();
        if (!alive) return;
        await openConversation(result.conversationId, initialPeer);
      } catch (err) {
        showError(err);
      } finally {
        if (onPeerConsumed) onPeerConsumed();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPeer?.id]);

  // 轮询：会话内 4s 增量，列表 12s
  useEffect(() => {
    let alive = true;
    const timer = setInterval(
      async () => {
        const conversationId = activeRef.current;
        if (!conversationId) {
          const list = await refreshList();
          if (alive && !activeRef.current && list.length > 0) {
            openConversation(list[0].id, list[0].peer);
          }
          return;
        }
        try {
          const data = await window.electronAPI.dm.messages(conversationId, lastIdRef.current);
          if (!alive) return;
          const incoming = Array.isArray(data?.messages) ? data.messages : [];
          if (incoming.length > 0) {
            setMessages((prev) => mergeMessages(prev, incoming));
            lastIdRef.current = incoming.reduce(
              (max, item) => Math.max(max, Number(item.id) || 0),
              lastIdRef.current
            );
            const lastPeerMessage = [...incoming]
              .reverse()
              .find((item) => Number(item.senderId) !== Number(user?.id));
            if (lastPeerMessage) markRead(conversationId, lastPeerMessage.id);
          }
          applyPeerState(data);
        } catch {
          /* 轮询失败保持现状 */
        }
      },
      activeId ? POLL_OPEN_MS : POLL_LIST_MS
    );
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeId, applyPeerState, markRead, openConversation, refreshList, user?.id]);

  // 新消息滚到底：只滚聊天消息容器（.dm-messages）。
  // 原来用 scrollIntoView({ block: 'end' })，它会连带滚动所有可滚祖先，
  // 私聊页所在的主内容区/外壳会跟着被顶走（标题栏被切掉一截）。
  useEffect(() => {
    const box = messagesRef.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
  }, [messages.length, peerTyping]);

  const handleDraft = (value) => {
    setDraft(value);
    const conversationId = activeRef.current;
    if (!conversationId || !value.trim()) return;
    const now = Date.now();
    if (now - typingAtRef.current < TYPING_THROTTLE_MS) return;
    typingAtRef.current = now;
    window.electronAPI.dm.typing(conversationId).catch(() => {});
  };

  const send = async () => {
    const conversationId = activeRef.current;
    const body = draft.trim();
    if (!conversationId || !body || sending) return;
    const tempId = `tmp-${Date.now()}`;
    setDraft('');
    setSending(true);
    setMessages((prev) => [...prev, { id: tempId, body, senderId: user?.id, pending: true, createdAt: new Date().toISOString() }]);
    try {
      const data = await window.electronAPI.dm.send(conversationId, body);
      const message = data?.message;
      setMessages((prev) =>
        prev.map((item) => (item.id === tempId ? { ...message } : item))
      );
      if (message?.id) lastIdRef.current = Math.max(lastIdRef.current, Number(message.id));
      setConversations((prev) =>
        prev.map((item) =>
          item.id === conversationId
            ? {
                ...item,
                unread: 0,
                lastMessage: { body: message?.body || body, createdAt: message?.createdAt, mine: true },
              }
            : item
        )
      );
    } catch (err) {
      setMessages((prev) => prev.map((item) => (item.id === tempId ? { ...item, failed: true } : item)));
      showError(err);
    } finally {
      setSending(false);
    }
  };

  const toggleBlock = async () => {
    const conversationId = activeRef.current;
    if (!conversationId) return;
    setMenuOpen(false);
    try {
      const result = await window.electronAPI.dm.block(conversationId, !blockedByMe);
      setBlockedByMe(Boolean(result?.blockedByMe));
      if (toast) toast(result?.blockedByMe ? '已屏蔽对方' : '已解除屏蔽', 'ok');
    } catch (err) {
      showError(err);
    }
  };

  const reportLast = async () => {
    setMenuOpen(false);
    const conversationId = activeRef.current;
    if (!conversationId) return;
    const target = [...messages].reverse().find((item) => Number(item.senderId) !== Number(user?.id) && !item.pending);
    if (!target) {
      if (toast) toast('还没有对方的消息可以举报', 'error');
      return;
    }
    const preview = String(target.body || '').slice(0, 60);
    const ok = await askConfirm({
      title: '举报最近一条消息？',
      message: `管理员只会看到这一条内容：\n${preview}${String(target.body || '').length > 60 ? '…' : ''}`,
      confirmText: '提交举报',
    });
    if (!ok) return;
    try {
      await window.electronAPI.dm.report(target.id, '用户在私聊中举报');
      if (toast) toast('已提交，管理员会在 24 小时内处理', 'ok');
    } catch (err) {
      showError(err);
    }
  };

  const active = conversations.find((item) => item.id === activeId) || null;
  const lastOwnMessage = [...messages].reverse().find((item) => Number(item.senderId) === Number(user?.id) && !item.pending);
  const lastMessage = messages[messages.length - 1];
  const showReceipt = Boolean(
    lastOwnMessage && lastMessage && Number(lastMessage.id) === Number(lastOwnMessage.id),
  );

  return (
    <div className="dm-page">
      <div className="channel-page-bar">
        <button type="button" className="channel-back" onClick={onBack}>
          ← 返回大厅
        </button>
        <div className="channel-title">
          <b>私聊</b>
          <small>只有你和对方能看到</small>
        </div>
        <span className="channel-online">私密</span>
      </div>

      <div className="dm-body">
        <aside className="dm-list" ref={listRef}>
          <div className="dm-list-head">
            <b>会话</b>
            <span className="pill">{conversations.length}</span>
          </div>
          {loading ? (
            <p className="dm-empty">加载中…</p>
          ) : conversations.length === 0 ? (
            loadError ? (
              <EmptyState
                compact
                tone="error"
                icon="alert"
                title="会话加载失败"
                hint="重试一次；如果一直失败，检查网络后再试。"
                detail={loadError}
                action={(
                  <button type="button" className="btn btn-sm" onClick={() => refreshList()}>
                    重试
                  </button>
                )}
              />
            ) : (
              <EmptyState
                compact
                icon="chat"
                title="还没有私聊"
                hint="在右侧成员列表点开一个玩家，点「发私聊」就能开始。"
                action={onOpenMembers ? (
                  <button type="button" className="btn btn-sm" onClick={onOpenMembers}>
                    看在线玩家
                  </button>
                ) : null}
              />
            )
          ) : (
            conversations.map((item) => (
              <button
                type="button"
                key={item.id}
                className={`dm-row${item.id === activeId ? ' is-active' : ''}`}
                onClick={() => openConversation(item.id, item.peer)}
              >
                <Avatar user={item.peer} size="sm" />
                <span className="dm-row-main">
                  <span className="dm-row-top">
                    <b>{item.peer?.gameName || item.peer?.username}</b>
                    <time>{item.lastMessage?.createdAt ? formatRelative(item.lastMessage.createdAt) : ''}</time>
                  </span>
                  <span className="dm-row-bottom">
                    <span className="dm-preview">
                      {item.lastMessage
                        ? `${item.lastMessage.mine ? '我：' : ''}${item.lastMessage.body}`
                        : '还没有消息'}
                    </span>
                    {item.unread > 0 && <span className="dm-unread">{item.unread > 99 ? '99+' : item.unread}</span>}
                  </span>
                </span>
              </button>
            ))
          )}
        </aside>

        <section className="dm-chat">
          {!active ? (
            <EmptyState
              icon="chat"
              title="选择一个会话"
              hint="左边的列表里点一个玩家，就能接着聊。"
            />
          ) : (
            <>
              <header className="dm-chat-head">
                <div className="dm-chat-peer">
                  <Avatar user={peer || active.peer} size="sm" />
                  <div>
                    <b>{peer?.gameName || peer?.username || active.peer?.gameName}</b>
                    <small>{roleLabel(peer?.role || active.peer?.role)}</small>
                  </div>
                </div>
                <div className="dm-chat-actions">
                  {blockedByMe && <span className="pill">已屏蔽</span>}
                  <div className="dm-menu-wrap">
                    <button
                      type="button"
                      className="dm-icon-btn"
                      aria-label="更多"
                      onClick={() => setMenuOpen((value) => !value)}
                    >
                      <Icon name="more" size={16} />
                    </button>
                    {menuOpen && (
                      <div className="dm-menu">
                        <button type="button" onClick={reportLast}>
                          举报最近一条消息
                        </button>
                        <button type="button" onClick={toggleBlock}>
                          {blockedByMe ? '解除屏蔽' : '屏蔽对方'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </header>

              <div className="dm-messages" ref={messagesRef}>
                {chatError && messages.length === 0 && (
                  <EmptyState
                    compact
                    tone="error"
                    icon="alert"
                    title="会话没有加载成功"
                    hint="重试一次；对方可能已下线，或网络刚刚中断。"
                    detail={chatError}
                    action={(
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => activeId && openConversation(activeId, peer)}
                      >
                        重试
                      </button>
                    )}
                  />
                )}
                {!chatError && messages.length === 0 && (
                  <p className="dm-empty dim">发第一条消息打个招呼吧</p>
                )}
                {messages.map((item) => {
                  const mine = Number(item.senderId) === Number(user?.id);
                  return (
                    <div key={item.id} className={`dm-msg${mine ? ' is-mine' : ''}`}>
                      {!mine && <Avatar user={peer || active.peer} size="xs" />}
                      <div className={`dm-bubble${item.failed ? ' is-failed' : ''}`}>{item.body}</div>
                    </div>
                  );
                })}
                {peerTyping && !blockedByMe && !blockedByPeer && (
                  <p className="dm-typing">对方正在输入…</p>
                )}
                {showReceipt && (
                  <p className="dm-receipt">
                    {readState.peerReadId >= Number(lastOwnMessage.id) ? '已读' : '已送达'}
                  </p>
                )}
                <div />
              </div>

              <footer className="dm-compose">
                {blockedByMe || blockedByPeer ? (
                  <p className="dm-blocked">
                    {blockedByMe ? '你已屏蔽对方，解除后才能继续发消息。' : '对方已屏蔽你，暂时无法发送。'}
                  </p>
                ) : (
                  <div className="dm-compose-row">
                    <textarea
                      value={draft}
                      maxLength={2000}
                      rows={2}
                      placeholder="输入消息，Enter 发送，Shift+Enter 换行"
                      onChange={(event) => handleDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          send();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary dm-send"
                      disabled={!draft.trim() || sending}
                      onClick={send}
                    >
                      发送
                    </button>
                  </div>
                )}
              </footer>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
