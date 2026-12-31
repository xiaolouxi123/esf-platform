import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TitleBar from './TitleBar';
import Icon from './Icon';
import EsfWaitMatrix from './EsfWaitMatrix';
import EsfSearchOrb from './EsfSearchOrb';
import ServerHall from './ServerHall';
import SettingsDrawer from './SettingsDrawer';
import AdminPanel from './AdminPanel';
import AssetLibrary from './AssetLibrary';
import MemberSidebar from './MemberSidebar';
import EmptyState from './EmptyState';
import ErrorBoundary from './ErrorBoundary';
import ChatPanel from './ChatPanel';
import DmPage from './DmPage';
import RadarBadge from './RadarBadge';
import RankedPage from './RankedPage';
import ChallengePage from './ChallengePage';
import PluginsPage from './PluginsPage';
import ChallengeResultModal from './ChallengeResultModal';
import ReleasesModal from './ReleasesModal';
import LobbyRooms from './LobbyRooms';
import FluidRailTip from './FluidRailTip';
import InfoPopover from './InfoPopover';
import { MAP_CATEGORIES, mapCatalog, mapMeta } from '../lib/maps';
import { DEFAULT_RANKS, normalizeRanks } from '../lib/ranks';
import { readRankedCache, writeRankedCache } from '../lib/rankedCache';
import { rankOf } from '../lib/rankLadder';
import RankMedal from './RankMedal';
import RankTip from './RankTip';
import RankStars from './RankStars';
import PageStage from './PageStage';
import DragonHeroBackdrop from './DragonHeroBackdrop';
import { Sheet } from './Overlay';
import { playSfx } from '../lib/sfx';
import coreMark from '../assets/mark-super.webp';
import heroFigureGoku17 from '../assets/hero-figure-goku17.webp';
import {
  isStaff,
  loadFavoriteSet,
  saveFavoriteSet,
} from '../lib/format';
import { errorText } from '../lib/errorText';
import { isDuplicateErrorToast } from '../lib/toastDedupe';
import { readPresenceMode } from '../lib/presenceMode';
import useRankedAutoEntry from '../lib/useRankedAutoEntry';
import { claimRankedAutoEntry } from '../lib/rankedAutoEntry';

const FAV_SERVERS = 'esf:favServers';
const FAV_MAPS = 'esf:favMaps';
const LOCAL_MODE_KEY = 'esf:localMode';

// 上次选的模式记在本地，下次进平台直接沿用
function readLocalMode() {
  try {
    return localStorage.getItem(LOCAL_MODE_KEY) === 'deathmatch' ? 'deathmatch' : 'team';
  } catch {
    return 'team';
  }
}
export default function Lobby({
  user,
  settings,
  appInfo,
  backend,
  notice,
  toast,
  onSettingsChanged,
  onLogout,
  onAvatarChange,
  onAvatarData,
  onGameNameChange,
}) {
  const [page, setPage] = useState('lobby');
  const [maps, setMaps] = useState([]);
  const [mapKeyword, setMapKeyword] = useState('');
  const [mapCategory, setMapCategory] = useState('all');
  const [selectedMap, setSelectedMap] = useState('');
  const initialMapRef = useRef(settings?.lastMap || '');
  const [localMode, setLocalMode] = useState(readLocalMode);
  const [coins, setCoins] = useState(Number(user?.coins || 0));
  const [mapOpen, setMapOpen] = useState(false);
  const [servers, setServers] = useState([]);
  const [titles, setTitles] = useState([]);
  const [chatUnread, setChatUnread] = useState(0);
  const [dmUnread, setDmUnread] = useState(0);
  const [dmTarget, setDmTarget] = useState(null);
  const channelReadRef = useRef(0);
  const [serversLoading, setServersLoading] = useState(true);
  const [stats, setStats] = useState(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [joinBusyKey, setJoinBusyKey] = useState('');
  const lastErrorToastRef = useRef(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [releasesOpen, setReleasesOpen] = useState(false);
  const [favServers, setFavServers] = useState(() => loadFavoriteSet(FAV_SERVERS));
  const [favMaps, setFavMaps] = useState(() => loadFavoriteSet(FAV_MAPS));
  const [combatRanks, setCombatRanks] = useState(DEFAULT_RANKS);
  // 大厅也要直接开匹配：缓存先渲染，进大厅后 2.5s 轮询刷新
  const [ranked, setRanked] = useState(() => readRankedCache('state') || null);
  const [recentRanked, setRecentRanked] = useState(() => readRankedCache('history') || []);
  const [queueBusy, setQueueBusy] = useState('');
  const [localOpen, setLocalOpen] = useState(false);
  const [challengeResult, setChallengeResult] = useState(null);
  const [rematchBusy, setRematchBusy] = useState(false);
  const autoJoinRef = useRef(null);
  const joinServerRef = useRef(null);
  // 大厅对局 hero 卡：鼠标靠近时画面轻微跟随（参数参照创意工坊场景的 cameraparallax）
  // 用 state 存节点而不是 useRef：切到别的模块再回大厅时 hero 会重建 DOM 节点，
  // ref 里那份是已脱离文档的旧节点，写进去的 CSS 变量没人读 → 视差再也不动。
  const [heroEl, setHeroEl] = useState(null);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [releaseNotice, setReleaseNotice] = useState(null);
  const [hideUpdateStrip, setHideUpdateStrip] = useState(false);
  const [noticeSheet, setNoticeSheet] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(null);
  const [adminSummary, setAdminSummary] = useState(null);
  const [recentAssets, setRecentAssets] = useState([]);
  const [lastSyncAt, setLastSyncAt] = useState(null);
  const [platformState, setPlatformState] = useState({
    notice: notice || '',
    noticeSource: 'none',
    noticeUpdatedAt: null,
    maintenance: Boolean(backend?.maintenance),
    maintenanceText: '',
    adminConsoleUrl: null,
  });

  // 失败 toast 3 秒内同文案只弹一次，避免连点/重复请求刷屏
  const toastErrorOnce = useCallback(
    (message) => {
      if (!message) return;
      const now = Date.now();
      if (isDuplicateErrorToast(lastErrorToastRef.current, message, now)) return;
      lastErrorToastRef.current = { message, tone: 'error', at: now };
      toast(message, 'error');
    },
    [toast]
  );

  const hasGameDir = Boolean(settings?.hlPath && settings?.esfModDir);
  const staff = isStaff(user?.role);
  const activePage = page === 'admin' && !staff ? 'lobby' : page;

  const refreshServers = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setServersLoading(true);
      try {
        const data = await window.electronAPI.servers.list();
        setServers(Array.isArray(data?.servers) ? data.servers : []);
        setLastSyncAt(Date.now());
      } catch (err) {
        // 静默刷新失败时保留上一份列表，只提示手动刷新
        if (!silent) {
          toast(errorText(err, '操作没成功，请稍后再试'), 'error');
          setServers([]);
        }
      } finally {
        if (!silent) setServersLoading(false);
      }
    },
    [toast]
  );

  const refreshStats = useCallback(async () => {
    try {
      const data = await window.electronAPI.stats.get();
      setStats(data);
    } catch {
      setStats(null);
    }
  }, []);

  const loadTitles = useCallback(async () => {
    try {
      const data = await window.electronAPI.titles.list();
      setTitles(Array.isArray(data?.titles) ? data.titles : []);
    } catch {
      setTitles([]);
    }
  }, []);

  const loadRanks = useCallback(async () => {
    try {
      const data = await window.electronAPI.ranks?.list();
      if (Array.isArray(data?.ranks)) setCombatRanks(normalizeRanks(data.ranks));
    } catch {
      /* 配置接口不可用时保留默认等级 */
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 异步读取后台等级配置后落地
    loadRanks();
  }, [loadRanks]);

  // 鼠标靠近 hero 卡 → 画面轻微平移并提亮，离开后回位。
  // 用 rAF 节流，避免每次 pointermove 都读写布局。
  useEffect(() => {
    const el = heroEl;
    if (!el) return undefined;
    let raf = 0;
    let next = null;
    const apply = () => {
      raf = 0;
      if (!next) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = next.x - cx;
      const dy = next.y - cy;
      // 靠近半径：半个卡宽再加 140px，鼠标未进入卡片也能先有反应
      const reach = Math.max(r.width, r.height) * 0.5 + 140;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const near = Math.max(0, Math.min(1, 1 - dist / reach));
      const nx = Math.max(-1, Math.min(1, dx / (r.width / 2 || 1)));
      const ny = Math.max(-1, Math.min(1, dy / (r.height / 2 || 1)));
      el.style.setProperty('--hero-shift-x', (nx * near * 10).toFixed(2) + 'px');
      el.style.setProperty('--hero-shift-y', (ny * near * 6).toFixed(2) + 'px');
      el.style.setProperty('--hero-near', near.toFixed(3));
    };
    const onMove = (e) => {
      next = { x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      next = null;
      el.style.setProperty('--hero-shift-x', '0px');
      el.style.setProperty('--hero-shift-y', '0px');
      el.style.setProperty('--hero-near', '0');
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [heroEl]);


  useEffect(() => {
    let alive = true;
    const checkResult = async () => {
      try {
        const data = await window.electronAPI.challenges?.state();
        if (!alive) return;
        const room = data?.myRoom;
        if (room?.status === 'live' && room.server) {
          const roomId = String(room.id);
          if (autoJoinRef.current !== roomId) {
            autoJoinRef.current = roomId;
            joinServerRef.current?.(room.server);
          }
        } else if (!room) {
          autoJoinRef.current = null;
        }
        const result = data?.lastResult;
        if (!result?.roomId) return;
        const seen = localStorage.getItem('esf:seenChallengeResult');
        if (String(result.roomId) !== seen) {
          // 只对刚结束的比赛强制收游戏，避免启动器翻出 2 小时内的旧结果误杀新进程。
          const endedAt = result.endedAt ? new Date(result.endedAt).getTime() : 0;
          const fresh = endedAt > 0 && Date.now() - endedAt < 10 * 60 * 1000;
          if (fresh) {
            try {
              await window.electronAPI.launch.stop();
            } catch {
              /* 游戏已退出或进程关闭失败时仍展示结果 */
            }
          }
          if (alive) setChallengeResult(result);
        }
      } catch {
        /* 平台或网络不可用时静默 */
      }
    };
    checkResult();
    const timer = window.setInterval(checkResult, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const dismissChallengeResult = () => {
    if (challengeResult?.roomId) {
      localStorage.setItem('esf:seenChallengeResult', String(challengeResult.roomId));
    }
    setChallengeResult(null);
  };

  const rematchChallenge = async () => {
    if (!challengeResult?.roomId || rematchBusy) return;
    setRematchBusy(true);
    try {
      const data = await window.electronAPI.challenges.rematch(challengeResult.roomId);
      const skipped = Array.isArray(data?.skipped) ? data.skipped : [];
      dismissChallengeResult();
      setPage('challenges');
      toast(
        skipped.length > 0
          ? `已开新房间；${skipped.join('、')} 正在别的房间，没有带过来`
          : '已开新房间，等队友进来就能开打',
        'ok'
      );
    } catch (err) {
      toast(errorText(err, '再来一局失败，请稍后再试'), 'error');
    } finally {
      setRematchBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    window.electronAPI.titles
      .list()
      .then((data) => {
        if (alive) setTitles(Array.isArray(data?.titles) ? data.titles : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 未读汇总：频道与私聊共用一个 10 秒轮询，避免两路定时器各自打接口
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const jobs = [
        window.electronAPI.chat
          .state()
          .then((data) => {
            if (!alive) return;
            const lastMessageId = Number(data?.lastMessageId || 0);
            channelReadRef.current = Number(data?.lastReadMessageId || 0);
            if (activePage === 'channel') {
              setChatUnread(0);
              if (lastMessageId > channelReadRef.current) {
                channelReadRef.current = lastMessageId;
                window.electronAPI.chat.read(lastMessageId).catch(() => {});
              }
              return;
            }
            setChatUnread(Number(data?.unread || 0));
          })
          .catch(() => {}),
        activePage === 'dm'
          ? Promise.resolve()
          : window.electronAPI.dm
              .summary()
              .then((data) => {
                if (alive) setDmUnread(Number(data?.totalUnread) || 0);
              })
              .catch(() => {}),
      ];
      await Promise.all(jobs);
    };
    tick();
    const timer = setInterval(tick, 10000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activePage]);

  useEffect(() => {
    window.electronAPI.maps
      .scan()
      .then((list) => {
        setMaps(list);
        // 本地地图记忆：优先上次选择，其次第一张
        setSelectedMap((current) => {
          if (current) return current;
          const saved = initialMapRef.current;
          return (saved && list.includes(saved) ? saved : list[0]) || '';
        });
      })
      .catch(() => setMaps([]));
  }, []);

  const selectMap = useCallback(
    (code) => {
      setSelectedMap(code);
      if (!code || settings?.lastMap === code) return;
      window.electronAPI.settings
        .update({ lastMap: code })
        .then((next) => onSettingsChanged?.(next))
        .catch(() => {});
    },
    [settings?.lastMap, onSettingsChanged]
  );

  useEffect(() => {
    let alive = true;

    window.electronAPI.servers
      .list()
      .then((data) => {
        if (alive) {
          setServers(Array.isArray(data?.servers) ? data.servers : []);
          setLastSyncAt(Date.now());
        }
      })
      .catch((err) => {
        if (alive) toast(errorText(err, '操作没成功，请稍后再试'), 'error');
      })
      .finally(() => {
        if (alive) setServersLoading(false);
      });

    window.electronAPI.stats
      .get()
      .then((data) => {
        if (alive) setStats(data);
      })
      .catch(() => {});

    window.electronAPI.update
      .check()
      .then((info) => {
        if (alive) setUpdateInfo(info);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [toast]);

  // 版本更新公告：只在自动差量失败时弹出「手动下载」兜底；正常更新在后台静默完成。
  useEffect(() => {
    const version = String(updateInfo?.latest || '').trim();
    if (!version) return;
    if (autoUpdate?.status !== 'error') return;
    if (localStorage.getItem('esf:updateFailedVersion') === version) return;
    localStorage.setItem('esf:updateFailedVersion', version);
    const timer = setTimeout(
      () =>
        setReleaseNotice({
          version,
          current: updateInfo?.current || appInfo?.version || '',
          notes:
            String(updateInfo?.releaseNotes || '').trim() ||
            '自动更新没有完成，可以重试，或手动下载完整安装包覆盖安装。',
          downloadUrl: updateInfo?.downloadUrl || '',
          hasUpdate: Boolean(updateInfo?.hasUpdate),
          failed: true,
          manualOnly: autoUpdate?.code === 'UPDATE_NO_WRITE',
        }),
      0
    );
    return () => clearTimeout(timer);
  }, [updateInfo, appInfo?.version, autoUpdate?.status, autoUpdate?.code]);

  const dismissReleaseNotice = () => {
    if (releaseNotice?.version) {
      localStorage.setItem('esf:seenReleaseVersion', releaseNotice.version);
    }
    setReleaseNotice(null);
  };

  const downloadRelease = async () => {
    if (!releaseNotice?.downloadUrl) {
      toast('管理员还没有填写下载地址，请稍后再试或联系服主', 'ok');
      return;
    }
    try {
      await window.electronAPI.shell.openExternal(releaseNotice.downloadUrl);
      dismissReleaseNotice();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  // 收藏服务器以服务端为准：换设备也能同步；请求失败时继续用本地缓存
  useEffect(() => {
    let alive = true;
    const request = window.electronAPI.favorites?.list();
    request
      ?.then((data) => {
        if (!alive || !Array.isArray(data?.serverKeys)) return;
        const next = new Set(data.serverKeys);
        setFavServers(next);
        saveFavoriteSet(FAV_SERVERS, next);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 进大厅后台预热排位数据：点开「排位」时直接有内容，不用等三个请求
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const [rankedState, board, hist] = await Promise.all([
          window.electronAPI.ranked.state(),
          window.electronAPI.ranked.leaderboard(20),
          window.electronAPI.ranked.history(10),
        ]);
        if (!alive) return;
        writeRankedCache('state', rankedState);
        writeRankedCache('leaderboard', board.players || []);
        writeRankedCache('history', hist.matches || []);
        setRecentRanked(hist.matches || []);
      } catch {
        /* 预取失败不影响正常使用，进排位页会重新拉 */
      }
    }, 1200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [user]);

  // 服务器状态自动刷新：每 15 秒静默拉一次，窗口重新聚焦也拉（后端轮询同样 15 秒）
  useEffect(() => {
    const timer = setInterval(() => refreshServers({ silent: true }), 15000);
    const onFocus = () => refreshServers({ silent: true });
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshServers({ silent: true });
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshServers]);

  // 公告 / 维护模式：每 60 秒同步一次，管理员改完玩家端不用重启
  useEffect(() => {
    let alive = true;

    const load = () => {
      window.electronAPI.app
        .config()
        .then((config) => {
          if (!alive) return;
          setPlatformState({
            notice: config.notice || '',
            noticeSource: config.noticeSource || 'none',
            noticeUpdatedAt: config.noticeUpdatedAt || null,
            maintenance: Boolean(config.maintenance),
            maintenanceText: config.maintenanceText || '',
            adminConsoleUrl: config.adminConsoleUrl || null,
          });
        })
        .catch(() => {});
    };

    load();
    const timer = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  // 自动更新状态：主进程推送，弹窗里也能看到
  useEffect(() => {
    let unsubscribe = null;
    window.electronAPI.update
      ?.status?.()
      .then((state) => setAutoUpdate(state))
      .catch(() => {});
    unsubscribe = window.electronAPI.update?.onStatus?.((state) => setAutoUpdate(state)) || null;
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // 主进程「游戏没有窗口」弹窗里点「打开设置换整合包」→ 直接展开设置
  useEffect(() => {
    const off = window.electronAPI.ui?.onOpenSettings?.(() => setSettingsOpen(true));
    return () => {
      if (off) off();
    };
  }, []);
  useEffect(() => {
    let alive = true;
    window.electronAPI.economy
      .summary()
      .then((data) => {
        if (alive && data?.wallet) setCoins(Number(data.wallet.coins || 0));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 在线心跳：进入大厅立刻报一次，之后每 12 秒一次（主进程判断游戏是否在跑）
  useEffect(() => {
    const ping = async () => {
      try {
        const data = await window.electronAPI.presence.ping({ presenceMode: readPresenceMode(user?.id) });
        if (data?.wallet) setCoins(Number(data.wallet.coins || 0));
        window.dispatchEvent(new Event('esf:presence'));
      } catch {
        /* 心跳失败下一轮再试 */
      }
    };

    ping();
    const boot = setTimeout(ping, 500);
    const timer = setInterval(ping, 12000);

    const refresh = () => {
      if (document.visibilityState === 'visible') ping();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      clearTimeout(boot);
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id]);

  // 员工才拉管理概览（玩家端不请求、也不显示）
  useEffect(() => {
    if (!staff) return undefined;

    let alive = true;
    window.electronAPI.admin
      .overview()
      .then((data) => {
        if (alive) setAdminSummary(data);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [staff]);

  // 最近上架：公开资源，玩家也能看，用来填满首屏下方
  useEffect(() => {
    let alive = true;
    window.electronAPI.assets
      .list({})
      .then((data) => {
        if (alive) setRecentAssets(Array.isArray(data?.assets) ? data.assets : []);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  const onlineServers = useMemo(() => servers.filter((server) => server.online), [servers]);
  const offlineServers = useMemo(() => servers.filter((server) => !server.online), [servers]);
  const onlinePlayers = useMemo(
    () => onlineServers.reduce((sum, server) => sum + Number(server.players || 0), 0),
    [onlineServers]
  );
  const avgPing = useMemo(() => {
    const pings = onlineServers.map((server) => Number(server.ping || 0)).filter((value) => value > 0);

    return pings.length ? Math.round(pings.reduce((sum, value) => sum + value, 0) / pings.length) : null;
  }, [onlineServers]);
  const visibleMaps = useMemo(() => {
    const keyword = mapKeyword.trim().toLowerCase();

    return mapCatalog(maps)
      .filter((item) => {
        if (mapCategory === 'fav') {
          if (!favMaps.has(item.code)) return false;
        } else if (mapCategory !== 'all' && item.category !== mapCategory) {
          return false;
        }
        if (!keyword) return true;
        return item.name.toLowerCase().includes(keyword) || item.code.toLowerCase().includes(keyword);
      })
      .sort((a, b) => {
        const favA = favMaps.has(a.code) ? 0 : 1;
        const favB = favMaps.has(b.code) ? 0 : 1;
        if (favA !== favB) return favA - favB;
        return a.name.localeCompare(b.name, 'zh-CN');
      });
  }, [maps, mapKeyword, mapCategory, favMaps]);

  const selectedMeta = useMemo(() => mapMeta(selectedMap || ''), [selectedMap]);

  const platformNotice = String(platformState.notice || '').trim();
  // 公告首句（一般带版本号）单独提亮，剩下的正文压成正文色，读起来不糊成一片
  const noticeParts = useMemo(() => {
    const text = platformNotice || '平台已接入真实账号与连服凭证，进入游戏后自动完成身份校验。';
    const hit = text.match(/^(.{1,26}?)[：:]/);
    if (!hit) return { lead: '', body: text };
    return { lead: hit[1], body: text.slice(hit[0].length) };
  }, [platformNotice]);
  // 排序后选中的那张可能在视口外，切图时把它滚进可视区
  useEffect(() => {
    const scroller = document.querySelector('.map-scroll');
    const active = scroller?.querySelector('.map-row.is-active');
    if (!scroller || !active) return;
    const offset = active.offsetTop - scroller.offsetTop;
    if (offset < scroller.scrollTop || offset + active.offsetHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = Math.max(0, offset - scroller.clientHeight / 2 + active.offsetHeight / 2);
    }
  }, [selectedMap, mapCategory, mapKeyword]);

  const toggleFavorite = (setter, storageKey) => (key) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveFavoriteSet(storageKey, next);
      return next;
    });
  };

  const toggleServerFav = (key) => {
    const next = new Set(favServers);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setFavServers(next);
    saveFavoriteSet(FAV_SERVERS, next);
    window.electronAPI.favorites
      ?.set([...next])
      ?.catch((err) => {
        toast(`收藏同步失败：${errorText(err, '操作没成功，请稍后再试')}`, 'error');
      });
  };
  const toggleMapFav = toggleFavorite(setFavMaps, FAV_MAPS);

  const autoFindGameDir = async () => {
    // 不再吞错：主进程抛的是中文指导文案（「没有自动找到游戏目录，请点「选择目录」…」）。
    // 吞掉后设置抽屉会拿到 null 并抛 TypeError，把 JS 报错原文显示给玩家。
    const found = await window.electronAPI.dialog.autoFindGameDir();
    if (found?.hlPath) {
      const next = await window.electronAPI.settings.get();
      onSettingsChanged?.(next);
      const refreshed = await window.electronAPI.maps.scan();
      setMaps(refreshed);
      if (!selectedMap && refreshed.length > 0) setSelectedMap(refreshed[0]);
    }
    return found;
  };

  // 没有游戏目录时先自动找一次（新手多半不知道 hl.exe 在哪），找不到再引导手动选
  const ensureGameDir = async () => {
    if (hasGameDir) return true;
    let picked;
    try {
      picked = await autoFindGameDir();
    } catch {
      // 主进程已经给了中文指导文案；这里只需打开设置抽屉，让玩家有地方可点
      picked = null;
    }
    if (picked?.modDir) return true;
    setSettingsOpen(true);
    toast(
      picked?.hlPath
        ? '找到 hl.exe 了，但没找到 esf 模组文件夹，请手动选择整合包根目录'
        : '没找到游戏目录，请在设置里点「自动寻找」或「选择目录」',
      'error'
    );
    return false;
  };

  const startLocal = async () => {
    if (platformState.maintenance) {
      toast(platformState.maintenanceText || '平台维护中，请稍后再试', 'error');
      return;
    }
    if (!(await ensureGameDir())) return;
    if (!selectedMap) {
      toast('请先在左侧选择一张地图', 'error');
      return;
    }

    setLocalBusy(true);
    try {
      const result = await window.electronAPI.launch.local(selectedMap, localMode);
      toast(
        result.switched
          ? `已重启游戏并切换到本地${result.mode === 'deathmatch' ? '混战' : '组队'}模式`
          : `已启动本地游戏：${result.map} · ${result.mode === 'deathmatch' ? '混战' : '组队'}`,
        'ok'
      );
      window.electronAPI.presence.ping({ presenceMode: readPresenceMode(user?.id) }).catch(() => {});
      refreshStats();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setLocalBusy(false);
    }
  };

  const joinServer = async (server) => {
    if (platformState.maintenance) {
      toast(platformState.maintenanceText || '平台维护中，请稍后再试', 'error');
      return;
    }
    if (!(await ensureGameDir())) return;
    if (server.mode === '新手' && Number(user?.combatLevel || 0) > 0) {
      toast('你已有格斗等级，不能进入新手房', 'error');
      return;
    }

    const key = server.custom ? server.address : server.serverKey;
    setJoinBusyKey(key);
    try {
      const result = server.custom
        ? await window.electronAPI.launch.joinCustom(server.address)
        : await window.electronAPI.launch.join({
            serverKey: server.serverKey,
            ip: server.ip,
            port: server.port,
          });

      toast(
        result.switched
          ? `已重启游戏并切换到 ${result.address}`
          : server.custom
            ? `正在直连 ${result.address}（未登记，不带平台身份）`
            : `正在连接 ${result.address}`,
        'ok'
      );
      window.electronAPI.presence.ping({ presenceMode: readPresenceMode(user?.id) }).catch(() => {});
      refreshStats();
      // 进游戏后列表里的在线人数/地图会变，几秒后静默补两次
      setTimeout(() => refreshServers({ silent: true }), 4000);
      setTimeout(() => refreshServers({ silent: true }), 12000);
    } catch (err) {
      toastErrorOnce(errorText(err, '操作没成功，请稍后再试'));
    } finally {
      setJoinBusyKey('');
    }
  };
  useEffect(() => {
    joinServerRef.current = joinServer;
  });

  const spectateServer = async (server) => {
    if (platformState.maintenance) {
      toast(platformState.maintenanceText || '平台维护中，请稍后再试', 'error');
      return;
    }
    if (!(await ensureGameDir()) || !server?.serverKey) return;
    setJoinBusyKey(server.serverKey);
    try {
      if (server.challenge?.id) {
        await window.electronAPI.challenges.spectate(server.challenge.id);
      }
      const result = await window.electronAPI.launch.spectate({
        serverKey: server.serverKey,
        ip: server.ip,
        port: server.port,
      });
      toast(`正在以观战模式进入 ${result.address}`, 'ok');
      window.electronAPI.presence.ping({ presenceMode: readPresenceMode(user?.id) }).catch(() => {});
      setTimeout(() => refreshServers({ silent: true }), 5000);
    } catch (err) {
      toastErrorOnce(errorText(err, '操作没成功，请稍后再试'));
    } finally {
      setJoinBusyKey('');
    }
  };

  const queueServer = async (server) => {
    if (!server?.serverKey) return;
    setJoinBusyKey(server.serverKey);
    try {
      const data = await window.electronAPI.challenges.queueJoin(server.serverKey);
      const me = (data.entries || []).find((entry) => entry.mine);
      toast(
        me
          ? `已排队，第 ${me.position} 位${me.priority === 'ranked' ? '（排位优先）' : ''}`
          : '已加入排队',
        'ok'
      );
    } catch (err) {
      toastErrorOnce(errorText(err, '操作没成功，请稍后再试'));
    } finally {
      setJoinBusyKey('');
    }
  };

  const pickRandomMap = () => {
    if (maps.length === 0) return;
    const pool = maps.filter((map) => map !== selectedMap);
    const next = pool.length ? pool[Math.floor(Math.random() * pool.length)] : maps[0];
    selectMap(next);
  };

  const switchLocalMode = (mode) => {
    if (mode === localMode) return;
    setLocalMode(mode);
    try {
      localStorage.setItem(LOCAL_MODE_KEY, mode);
    } catch {
      /* 读写失败就用默认值，不影响开局 */
    }
  };

  // ---- 排位：大厅直接匹配，不必先跳排位页 ----
  const refreshRanked = useCallback(async () => {
    try {
      const data = await window.electronAPI.ranked.state();
      setRanked(data);
      writeRankedCache('state', data);
    } catch {
      /* 未登录/离线时保持上一份状态 */
    }
  }, []);

  useEffect(() => {
    if (activePage !== 'lobby') return undefined;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 进大厅先拉一次，随后 2.5s 轮询
    refreshRanked();
    const timer = setInterval(refreshRanked, 2500);
    return () => clearInterval(timer);
  }, [activePage, refreshRanked]);

  const rankedMatch = ranked?.match || null;
  const rankedQueued = ranked?.state === 'queued';
  const rankedMatched = ranked?.state === 'matched' && Boolean(rankedMatch);
  const myRank = rankOf(ranked?.profile?.rating ?? 0);
  const hasRank = Boolean(ranked?.profile);
  const mySeat = rankedMatch?.teams
    ? [...(rankedMatch.teams.a || []), ...(rankedMatch.teams.b || [])].find((seat) => seat.id === user?.id)
    : null;

  // 匹配成功只响一次：从排队/空闲跳到 matched 的那一刻，轮询重复给同一状态不再响
  const wasMatched = useRef(false);
  useEffect(() => {
    if (rankedMatched && !wasMatched.current) playSfx('match');
    wasMatched.current = rankedMatched;
  }, [rankedMatched]);

  const applyRanked = (data) => {
    if (!data) return;
    setRanked(data);
    writeRankedCache('state', data);
  };

  const quickMatch = async () => {
    if (queueBusy) return;
    if (platformState.maintenance) {
      toast(platformState.maintenanceText || '平台维护中，请稍后再试', 'error');
      return;
    }
    setQueueBusy('prep');
    try {
      if (!(await ensureGameDir())) return;
      if (!onlineServers.some((server) => server.isMatch)) {
        toast('当前没有在线的比赛服，先去服务器板块看看', 'error');
        setPage('servers');
        return;
      }
      setQueueBusy('queue');
      const arenaLive = onlineServers.some((server) => server.isMatch && server.arena?.phase === 'live');
      applyRanked(await window.electronAPI.ranked.queue('1v1'));
      toast(
        arenaLive
          ? '擂台正在进行，已加入排队；空出后会自动开下一场'
          : onlinePlayers === 0
            ? '当前没人在打，已进入排队；有人进服会自动开局'
            : '已加入 1v1 排位匹配',
        'ok'
      );
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setQueueBusy('');
    }
  };

  const cancelMatch = async () => {
    if (queueBusy) return;
    setQueueBusy('cancel');
    const live = rankedMatch?.status === 'live';
    try {
      applyRanked(await window.electronAPI.ranked.cancel(rankedMatched ? rankedMatch.id : undefined));
      toast(live ? '已退出对局，按判负结算' : rankedMatched ? '已取消对局' : '已取消匹配', 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setQueueBusy('');
    }
  };

  const readyMatch = async () => {
    if (queueBusy) return;
    setQueueBusy('ready');
    try {
      applyRanked(await window.electronAPI.ranked.ready());
      toast('已准备，等待对手', 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setQueueBusy('');
    }
  };

  const enterRankedMatch = async () => {
    if (!rankedMatch?.server) return;
    claimRankedAutoEntry(rankedMatch.id);
    if (!(await ensureGameDir())) return;
    setQueueBusy('join');
    try {
      await window.electronAPI.launch.join({
        serverKey: rankedMatch.server.serverKey,
        ip: rankedMatch.server.ip,
        port: rankedMatch.server.port,
      });
      toast('已进入排位比赛，平台已收进托盘', 'ok');
    } catch (err) {
      toastErrorOnce(err?.message || errorText(err, '进入比赛失败，请稍后再试'));
    } finally {
      setQueueBusy('');
    }
  };

  // 大厅也由模块级 coordinator 驱动：全员就绪后 3 秒自动进入；切到排位页不会重置倒数。
  const autoEntry = useRankedAutoEntry(
    activePage === 'lobby' && rankedMatched ? rankedMatch : null,
    async () => {
      const target = rankedMatch;
      if (!target?.server) throw new Error('对局服务器信息不完整，请稍后重试');
      if (!(await ensureGameDir())) throw new Error('没找到游戏目录，请先在设置里选好游戏目录，再点「进入比赛」重试');
      await window.electronAPI.launch.join({
        serverKey: target.server.serverKey,
        ip: target.server.ip,
        port: target.server.port,
      });
      toast?.('已自动进入排位比赛，平台已收进托盘', 'ok');
    },
    activePage === 'lobby'
  );
  const autoErrorShownRef = useRef('');
  useEffect(() => {
    if (activePage !== 'lobby' || autoEntry?.phase !== 'failed' || !autoEntry.error) return;
    const key = autoEntry.matchId + ':' + autoEntry.error;
    if (autoErrorShownRef.current === key) return;
    autoErrorShownRef.current = key;
    toast?.(autoEntry.error, 'error');
  }, [activePage, autoEntry?.phase, autoEntry?.error, autoEntry?.matchId, toast]);

  const openSettings = () => setSettingsOpen(true);

  // 从成员卡发起私聊：带目标进入私聊页，页面负责建会话
  const openDm = (peer) => {
    if (!peer?.id) return;
    setDmTarget(peer);
    setPage('dm');
  };

  const memberCollapsed = settings?.memberPanelCollapsed === true;
  const toggleMemberPanel = async () => {
    const next = await window.electronAPI.settings.update({
      memberPanelCollapsed: !memberCollapsed,
    });
    onSettingsChanged?.(next);
  };

  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'm') return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
      event.preventDefault();
      window.electronAPI.settings
        .update({ memberPanelCollapsed: !(settings?.memberPanelCollapsed === true) })
        .then((next) => onSettingsChanged?.(next));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings?.memberPanelCollapsed, onSettingsChanged]);

  const saveSettings = async (patch) => {
    const next = await window.electronAPI.settings.update(patch);
    onSettingsChanged?.(next);
  };

  const handlePickDir = async () => {
    const picked = await window.electronAPI.dialog.pickGameDir();
    const next = await window.electronAPI.settings.get();
    onSettingsChanged?.(next);
    const refreshed = await window.electronAPI.maps.scan();
    setMaps(refreshed);
    if (!selectedMap && refreshed.length > 0) setSelectedMap(refreshed[0]);
    return picked;
  };

  // Enter 打主 CTA：没在匹配里就开始快速匹配，已找到就直接进比赛
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (target?.closest?.('button, a, [role="button"], [role="link"]')) return;
      if (settingsOpen || localOpen || mapOpen || activePage !== 'lobby') return;
      event.preventDefault();
      if (rankedMatched) enterRankedMatch();
      else if (!rankedQueued) quickMatch();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="app-shell">
      <TitleBar
        page={activePage}
        onPage={setPage}
        user={user}
        coins={coins}
        online={onlineServers.length}
        onOpenSettings={openSettings}
        appInfo={appInfo}
      />

      <div className={`workspace${['servers', 'assets', 'admin', 'ranked', 'challenges', 'plugins'].includes(activePage) ? ' workspace--wide' : ''}${memberCollapsed ? ' workspace--members-collapsed' : ''}`}>
        <aside className="game-rail">
          <button
            type="button"
            className="game-tile is-active"
            onClick={() => setPage('lobby')}
            title="ESF · 龙珠"
          >
            <img src={coreMark} alt="ESF" />
            <small>大厅</small>
          </button>
          <button
            type="button"
            className={`game-tile game-tile--tool${mapOpen ? ' is-active' : ''}`}
            onClick={() => setMapOpen((value) => !value)}
            title="地图库"
          >
            <Icon name="map" size={18} />
            <small>地图</small>
          </button>
          <button
            type="button"
            className={`game-tile game-tile--tool${activePage === 'channel' ? ' is-active' : ''}`}
            onClick={() => setPage(activePage === 'channel' ? 'lobby' : 'channel')}
            title={activePage === 'channel' ? '返回大厅' : '频道'}
          >
            <Icon name="bell" size={18} />
            <small>{activePage === 'channel' ? '返回' : '频道'}</small>
            {chatUnread > 0 && (
              <span className="game-badge">{chatUnread > 99 ? '99+' : chatUnread}</span>
            )}
          </button>
          <button
            type="button"
            className={`game-tile game-tile--tool${activePage === 'dm' ? ' is-active' : ''}`}
            onClick={() => setPage(activePage === 'dm' ? 'lobby' : 'dm')}
            title={activePage === 'dm' ? '返回大厅' : '私聊'}
          >
            <Icon name="chat" size={18} />
            <small>{activePage === 'dm' ? '返回' : '私聊'}</small>
            {dmUnread > 0 && activePage !== 'dm' && (
              <span className="game-badge">{dmUnread > 99 ? '99+' : dmUnread}</span>
            )}
          </button>
          <button
            type="button"
            className={`game-tile game-tile--tool${activePage === 'plugins' ? ' is-active' : ''}`}
            onClick={() => setPage(activePage === 'plugins' ? 'lobby' : 'plugins')}
            title={activePage === 'plugins' ? '返回大厅' : '插件中心'}
          >
            <Icon name="plug" size={18} />
            <small>{activePage === 'plugins' ? '返回' : '插件'}</small>
          </button>
          <span className="game-rail-spacer" />
          <RadarBadge
            backend={backend}
            hasGameDir={hasGameDir}
            settings={settings}
            serversOnline={onlineServers.length}
            updateInfo={updateInfo}
            onOpenGameDir={openSettings}
          />
          <button type="button" className="game-tile game-tile--tool" onClick={openSettings} title="设置：游戏目录、平台连接、音效、外观">
            <Icon name="settings" size={17} />
            <small>设置</small>
          </button>
          <button
            type="button"
            className="game-tile game-tile--tool game-tile--danger"
            onClick={onLogout}
            title="退出登录"
          >
            <Icon name="logout" size={17} />
            <small>退出</small>
          </button>
        </aside>

        {mapOpen && (
          <button
            type="button"
            className="map-drawer-backdrop"
            aria-label="关闭地图库"
            onClick={() => setMapOpen(false)}
          />
        )}

        <aside className={`sidebar map-drawer${mapOpen ? ' is-open' : ''}`}>
          <button
            type="button"
            className="map-drawer-close"
            aria-label="关闭地图库"
            onClick={() => setMapOpen(false)}
          >
            <Icon name="close" size={14} />
          </button>

          <div className="side-head">
            <h2>地图库</h2>
            <span className="pill">{maps.length}</span>
          </div>

          <div className="search">
            <Icon name="search" size={15} />
            <input
              type="text"
              value={mapKeyword}
              placeholder="搜索地图 / 代号"
              onChange={(event) => setMapKeyword(event.target.value)}
            />
          </div>

          <div className="map-filters">
            {MAP_CATEGORIES.map((category) => (
              <button
                key={category.key}
                type="button"
                className={`chip${mapCategory === category.key ? ' is-active' : ''}`}
                onClick={() => setMapCategory(category.key)}
              >
                {category.label}
              </button>
            ))}
          </div>

          <div className="map-scroll">
            {visibleMaps.length === 0 ? (
              <p className="side-empty">
                {maps.length === 0
                  ? '还没有地图，先设置游戏目录'
                  : mapCategory === 'favorites' && favMaps.size === 0
                    ? '还没有收藏地图，点地图右侧的星标收藏'
                    : '没有匹配的地图'}
              </p>
            ) : (
              visibleMaps.map((item) => {
                const isFav = favMaps.has(item.code);
                return (
                  <div
                    key={item.code}
                    className={`map-row map-row--${item.tone}${selectedMap === item.code ? ' is-active' : ''}`}
                    onClick={() => {
                      selectMap(item.code);
                      setMapOpen(false);
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        selectMap(item.code);
                        setMapOpen(false);
                      }
                    }}
                  >
                    <span className="map-icon">
                      <Icon name={item.icon} size={14} />
                    </span>
                    <span className="map-text">
                      <b>{item.name}</b>
                      <small>{item.code}</small>
                    </span>
                    <button
                      type="button"
                      className={`icon-btn icon-btn--xs${isFav ? ' is-on' : ''}`}
                      title={isFav ? '取消收藏' : '收藏地图'}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleMapFav(item.code);
                      }}
                    >
                      <Icon name={isFav ? 'starFill' : 'star'} size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="map-cta">
            <div className="map-cta-info">
              <small>已选地图</small>
              <b>{selectedMeta?.name || '未选择'}</b>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!selectedMap || localBusy}
              onClick={() => {
                setMapOpen(false);
                startLocal();
              }}
            >
              <Icon name="play" size={13} /> 本地开图
            </button>
          </div>

          <div className="side-foot">
            <button type="button" className="side-foot-btn" onClick={openSettings}>
              <Icon name="folder" size={14} />
              <span className="side-foot-name">游戏目录</span>
              <code>{hasGameDir ? 'hl.exe' : '未设置'}</code>
              <em>{hasGameDir ? '更换' : '设置'}</em>
            </button>
            <span className="side-count">
              已显示 {visibleMaps.length} / {maps.length} 张
            </span>
          </div>
        </aside>

        <main className={`center${activePage === 'lobby' ? ' center--lobby' : ''}${activePage === 'assets' ? ' center--assets' : ''}`}>
          <PageStage page={activePage} />
          <ErrorBoundary resetKey={activePage}>
          {activePage === 'ranked' ? (
            <RankedPage user={user} toast={toast} servers={servers} />
          ) : activePage === 'challenges' ? (
            <ChallengePage
              user={user}
              toast={toast}
              servers={servers}
              ranks={combatRanks}
              onJoinServer={joinServer}
              onSpectateServer={spectateServer}
            />
          ) : activePage === 'plugins' ? (
            <PluginsPage settings={settings} toast={toast} />
          ) : activePage === 'channel' ? (
            <div className="channel-page">
              <div className="channel-page-bar">
                <button type="button" className="channel-back" onClick={() => setPage('lobby')}>
                  ← 返回大厅
                </button>
                <div className="channel-title">
                  <b># 大厅频道</b>
                  <small>全服玩家实时聊天 · 组队、约战、反馈都在这里</small>
                </div>
                <span className="channel-online">全服公开</span>
              </div>
              <ChatPanel user={user} toast={toast} titles={titles} showIntro />
            </div>
          ) : activePage === 'dm' ? (
            <DmPage
              user={user}
              toast={toast}
              initialPeer={dmTarget}
              onPeerConsumed={() => setDmTarget(null)}
              onBack={() => setPage('lobby')}
              onOpenMembers={() => {
                window.electronAPI.settings
                  .update({ memberPanelCollapsed: false })
                  .then((next) => onSettingsChanged?.(next));
              }}
            />
          ) : activePage === 'servers' ? (
            <ServerHall
              servers={servers}
              loading={serversLoading}
              onRefresh={refreshServers}
              onJoin={joinServer}
              favorites={favServers}
              onToggleFavorite={toggleServerFav}
              busyKey={joinBusyKey}
              toast={toast}
              syncedAt={lastSyncAt}
              currentUserId={user?.id}
              onOpenRanked={() => setPage('ranked')}
              onSpectate={spectateServer}
              onQueue={queueServer}
              onOpenChallenge={() => setPage('challenges')}
            />
          ) : activePage === 'assets' ? (
            <AssetLibrary user={user} toast={toast} settings={settings} onOpenSettings={() => setSettingsOpen(true)} />
          ) : activePage === 'admin' ? (
            <AdminPanel
              user={user}
              settings={settings}
              appInfo={appInfo}
              backend={backend}
              toast={toast}
              titles={titles}
              onTitlesChanged={loadTitles}
              onRanksChanged={loadRanks}
              onOpenSettings={openSettings}
              onLogout={onLogout}
              consoleUrl={platformState.adminConsoleUrl}
            />
          ) : (
            <>
              {platformState.maintenance && (
                <div className="maintenance-strip">
                  <Icon name="alert" size={15} />
                  <span>
                    <b>平台维护中</b> · {platformState.maintenanceText || '请稍后再试'}
                  </span>
                </div>
              )}

              {!hideUpdateStrip && autoUpdate?.status === 'downloaded' && (
                <div className="update-strip update-strip--ready">
                  <Icon name="download" size={15} />
                  <span>
                    新版本 <b>v{autoUpdate.version}</b> 已下载，重启启动器后生效
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      window.electronAPI
                        .update.install()
                        .catch((err) => toast(errorText(err, '更新启动失败，请手动下载安装包'), 'error'));
                    }}
                  >
                    立即重启安装
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setHideUpdateStrip(true)}
                  >
                    稍后
                  </button>
                </div>
              )}

              {!hideUpdateStrip &&
                autoUpdate &&
                ['checking', 'available', 'downloading'].includes(autoUpdate.status) && (
                  <div className="update-strip update-strip--progress">
                    <Icon name="refresh" size={15} />
                    <div className="update-progress-body">
                      <div className="update-progress-text">
                        <span>
                          {autoUpdate.status === 'checking' && '正在检查更新…'}
                          {autoUpdate.status === 'available' &&
                            `发现 v${autoUpdate.version}，正在后台准备…`}
                          {autoUpdate.status === 'downloading' &&
                            `正在后台更新 v${autoUpdate.version} · ${autoUpdate.percent || 0}%`}
                        </span>
                        {autoUpdate.status === 'downloading' && autoUpdate.total > 0 && (
                          <span className="update-progress-size">
                            {(autoUpdate.transferred / 1048576).toFixed(1)} /{' '}
                            {(autoUpdate.total / 1048576).toFixed(1)} MB
                          </span>
                        )}
                      </div>
                      {autoUpdate.status === 'downloading' && (
                        <div className="update-bar">
                          <i style={{ width: `${Math.min(100, autoUpdate.percent || 0)}%` }} />
                        </div>
                      )}
                    </div>
                    <div className="update-actions">
                      {autoUpdate.status === 'downloading' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => window.electronAPI.update.pause().catch(() => {})}
                        >
                          暂停
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setHideUpdateStrip(true)}
                      >
                        关闭
                      </button>
                    </div>
                  </div>
                )}

              {autoUpdate?.status === 'paused' && (
                <div className="update-strip update-strip--progress">
                  <Icon name="pause" size={15} />
                  <span>
                    更新 <b>v{autoUpdate.version}</b> 已暂停
                    {autoUpdate.transferred > 0 && autoUpdate.total > 0
                      ? ` · ${(autoUpdate.transferred / 1048576).toFixed(1)} / ${(autoUpdate.total / 1048576).toFixed(1)} MB`
                      : ''}
                  </span>
                  <div className="update-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => window.electronAPI.update.resume().catch(() => {})}
                    >
                      继续更新
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setHideUpdateStrip(true)}
                    >
                      关闭
                    </button>
                  </div>
                </div>
              )}

              {!hideUpdateStrip && autoUpdate?.status === 'error' && (
                <div className="update-strip update-strip--error">
                  <Icon name="alert" size={15} />
                  {autoUpdate.code === 'UPDATE_NO_WRITE' ? (
                    <span>
                      更新 <b>v{autoUpdate.version || updateInfo?.latest}</b> 需要管理员权限
                      · 手动下载安装包覆盖安装一次即可，之后可恢复到用户目录
                    </span>
                  ) : (
                    <span>
                      更新 <b>v{autoUpdate.version || updateInfo?.latest}</b> 没有完成
                      {autoUpdate.message ? ` · ${autoUpdate.message}` : ''}
                    </span>
                  )}
                  <div className="update-actions">
                    {autoUpdate.code === 'UPDATE_NO_WRITE' ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => window.electronAPI.shell.openExternal(updateInfo?.downloadUrl).catch(() => {})}
                        disabled={!updateInfo?.downloadUrl}
                      >
                        手动下载
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => window.electronAPI.update.check().catch(() => {})}
                      >
                        重试
                      </button>
                    )}
                    {autoUpdate.code !== 'UPDATE_NO_WRITE' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => window.electronAPI.shell.openExternal(updateInfo?.downloadUrl).catch(() => {})}
                        disabled={!updateInfo?.downloadUrl}
                      >
                        手动下载
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setHideUpdateStrip(true)}
                    >
                      关闭
                    </button>
                  </div>
                </div>
              )}

              {releaseNotice && (
                <Sheet
                  open
                  size="md"
                  className="update-modal"
                  eyebrow="VERSION UPDATE"
                  title={
                    releaseNotice.failed
                      ? '自动更新没有完成'
                      : `平台已更新至 v${releaseNotice.version}`
                  }
                  subtitle={
                    releaseNotice.failed
                      ? '可以重试自动更新，或手动下载完整安装包覆盖安装。'
                      : '本次版本带来新的平台能力，进入大厅即可使用。'
                  }
                  note={
                    releaseNotice.failed
                      ? '手动下载只有在自动更新失败时才会提示'
                      : '更新会优先在后台自动差量完成'
                  }
                  actions={
                    releaseNotice.failed ? (
                      <>
                        <button type="button" className="btn btn-primary" onClick={downloadRelease}>
                          <Icon name="download" size={15} /> 手动下载完整包
                        </button>
                        {!releaseNotice.manualOnly && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => {
                              setReleaseNotice(null);
                              window.electronAPI.update.check().catch(() => {});
                            }}
                          >
                            重试自动更新
                          </button>
                        )}
                        <button type="button" className="btn btn-ghost" onClick={dismissReleaseNotice}>
                          稍后
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-primary" onClick={dismissReleaseNotice}>
                        进入大厅
                      </button>
                    )
                  }
                  onClose={dismissReleaseNotice}
                >
                  <div className="update-modal-notes">{releaseNotice.notes}</div>
                  <div className="update-modal-meta">
                    <span>当前版本 <b>v{releaseNotice.current || appInfo?.version || '—'}</b></span>
                    <span>最新版本 <b>v{releaseNotice.version}</b></span>
                  </div>
                  {releaseNotice.failed && releaseNotice.manualOnly ? (
                    <p className="update-modal-hint">
                      当前安装在 Program Files，自动覆盖需要管理员权限。下载安装包后双击安装并允许管理员权限即可，
                      装到用户目录（如 D:\Games\ESF）以后就会恢复后台自动更新。
                    </p>
                  ) : null}
                </Sheet>
              )}



              <section ref={setHeroEl} className={`hero hero--${selectedMeta.tone} hero--mode-${localMode} hero--dragon`}>
                <DragonHeroBackdrop />
                {/* 人像靠右：独立前景图层，视差比底图更强、方向相反 */}
                <img className="hero-figure" src={heroFigureGoku17} alt="" aria-hidden="true" draggable="false" />

                <div className="hero-content">
                <span className="eyebrow">
                <b>DRAGON BALL · ESF</b>
                <button
                  type="button"
                  className={`eyebrow-status${hasGameDir ? '' : ' is-off'}`}
                  onClick={openSettings}
                  title={hasGameDir ? '游戏目录已就绪，点击可更换' : '还没设置游戏目录，点击去设置'}
                >
                  {hasGameDir ? '已就绪' : '未就绪 · 点此设置'}
                </button>
                <span className="eyebrow-note">进服自动认身份</span>
                </span>

                <h1 className="hero-title">
                把对局
                <br />
                变成一段<em>旅程</em>
                </h1>
                <p className="hero-sub">账号、房间、连服凭证一次打通；从平台进服，游戏里自动认身份。</p>

                <div className="hero-tags">
                <span className="tag tag--code">{selectedMap || '未选择'}</span>
                <span className="tag">
                {selectedMeta.name}
                {selectedMeta.categoryLabel && selectedMeta.categoryLabel !== '其他' ? ` · ${selectedMeta.categoryLabel}` : ''}
                </span>
                <span className={`tag tag--mode ${localMode === 'team' ? 'tag--team' : 'tag--dm'}`}>
                <i />
                {localMode === 'deathmatch' ? '混战模式' : '组队模式'}
                </span>
                {offlineServers.length > 0 && (
                <span
                className="tag tag--bad"
                title={offlineServers.map((server) => server.name).join('、')}
                >
                离线 {offlineServers.length} 台
                </span>
                )}
                </div>
                </div>

                <div className="hero-foot">
                <div className="hero-pulse">
                <div>
                <b>{onlineServers.length}</b>
                <span>台在线</span>
                </div>
                <div>
                <b>{onlinePlayers}</b>
                <span>人在打</span>
                </div>
                <div>
                <b>{avgPing === null ? '—' : avgPing}{avgPing === null ? null : <em>ms</em>}</b>
                <span>平均延迟</span>
                </div>
                <div>
                <b>{coins.toLocaleString()}</b>
                <span>我的金币</span>
                </div>
                </div>

                <div className="hero-actions">
                <button
                type="button"
                className="btn btn-ghost btn-lg"
                data-sfx="tab"
                onClick={() => setMapOpen(true)}
                >
                <Icon name="map" size={15} /> 换地图
                </button>
                <button
                type="button"
                className="btn btn-ghost btn-lg hero-action--local"
                data-sfx="tab"
                onClick={() => setLocalOpen(true)}
                >
                <Icon name="play" size={15} /> 本地对局
                </button>
                {rankedMatched ? (
                <button
                type="button"
                className="btn btn-primary btn-lg hero-cta"
                data-sfx="match"
                onClick={enterRankedMatch}
                disabled={queueBusy === 'join' || autoEntry?.phase === 'entering'}
                title={(rankedMatch.readyCount ?? 0) >= (rankedMatch.playerCount ?? 0) ? '进入排位服务器' : '全员准备后才能进入，可先在场内热身'}
                >
                {queueBusy === 'join' || autoEntry?.phase === 'entering' ? <EsfWaitMatrix variant="micro" label="正在进入排位服务器" /> : <Icon name="play" size={16} />}
                {queueBusy === 'join' || autoEntry?.phase === 'entering' ? '正在进入…' : '进入比赛'}
                </button>
                ) : rankedQueued ? (
                <button
                type="button"
                className="btn btn-primary btn-lg hero-cta"
                onClick={cancelMatch}
                disabled={queueBusy === 'cancel'}
                >
                {queueBusy === 'cancel' ? <EsfWaitMatrix variant="micro" label="正在取消匹配" /> : <Icon name="close" size={16} />}
                {queueBusy === 'cancel' ? '正在取消…' : '取消匹配'}
                </button>
                ) : (
                <button
                type="button"
                className="btn btn-primary btn-lg hero-cta"
                onClick={quickMatch}
                disabled={Boolean(queueBusy)}
                title={onlinePlayers > 0 ? `${onlinePlayers} 人在线，按段位匹配对手` : '当前没有在线玩家，排队后有人上线会自动配对；也可以去约战房间约一局'}
                >
                {queueBusy === 'queue' || queueBusy === 'prep' ? <EsfWaitMatrix variant="micro" label={queueBusy === 'prep' ? '正在准备对局' : '正在匹配对手'} /> : <Icon name="swords" size={16} />}
                {queueBusy === 'prep' ? '正在准备…' : queueBusy === 'queue' ? '正在匹配…' : '快速匹配'}
                </button>
                )}
                </div>
                </div>
              </section>


              {rankedQueued && (
                <section className="lobby-match lobby-queue-stage" aria-label="正在匹配对手">
                  <div className="lobby-queue-radar" aria-hidden="true">
                    <span className="lobby-queue-echo" />
                    <span className="lobby-queue-echo lobby-queue-echo--late" />
                    <span className="lobby-queue-db lobby-queue-db--a" aria-hidden="true"><i /></span>
                    <span className="lobby-queue-db lobby-queue-db--b" aria-hidden="true"><i /><i /></span>
                    <span className="lobby-queue-db lobby-queue-db--c" aria-hidden="true"><i /><i /><i /></span>
                    <span className="lobby-queue-db lobby-queue-db--d" aria-hidden="true"><i /><i /><i /><i /></span>
                    <EsfSearchOrb size={92} />
                  </div>
                  <div className="lobby-queue-copy" aria-live="polite">
                    <span className="lobby-queue-kicker">
                      <i /> 匹配中
                      <em>{ranked?.queue?.mode === '2v2' ? '2v2 双人' : '1v1 单挑'}</em>
                    </span>
                    <b>正在寻找对手</b>
                    <p>段位相近优先，匹配范围随时间扩大。找到后全员准备，3 秒进入比赛。</p>
                  </div>
                  <div className="lobby-queue-wait" aria-label={`已等待 ${Math.max(0, Math.round(Number(ranked?.queue?.elapsed) || 0))} 秒`}>
                    <span>已等待</span>
                    <b>{Math.max(0, Math.round(Number(ranked?.queue?.elapsed) || 0))}<em>秒</em></b>
                    <small>可随时取消</small>
                  </div>
                  <button
                    type="button"
                    className="link lobby-match-more lobby-queue-more"
                    data-sfx="tab"
                    onClick={() => setPage('ranked')}
                  >
                    排位详情 <Icon name="chevronRight" size={12} />
                  </button>
                  <ol className="lobby-queue-steps" aria-label="匹配进度">
                    <li className="is-done"><i />已加入匹配池</li>
                    <li className="is-now" aria-current="step"><i />正在寻找对手<small>范围随时间扩大</small></li>
                    <li><i />全员准备后进入比赛</li>
                  </ol>
                </section>
              )}
              {rankedMatched && (
                <section className="lobby-match is-found">
                  <span className="lobby-match-icon"><Icon name="swords" size={16} /></span>
                  <div className="lobby-match-text">
                    <b>{rankedMatch.status === 'live' ? '比赛进行中' : '对局已找到'}</b>
                    <small>
                      {rankedMatch.status === 'live'
                        ? `${rankedMatch.mode || '1v1'} · ${rankedMatch.server?.name || '排位服'} · 已开赛`
                        : [
                            rankedMatch.mode || '1v1',
                            rankedMatch.server?.name || '排位服',
                            mySeat?.ready && (rankedMatch.readyCount ?? 0) >= (rankedMatch.playerCount ?? 0)
                              ? '全员已准备，即将进入'
                              : mySeat?.ready
                                ? '已准备，等待对手'
                                : `${rankedMatch.readyCount ?? 0}/${rankedMatch.playerCount ?? 0} 已准备`,
                          ].join(' · ')}
                    </small>
                    {autoEntry?.phase === 'counting' && (
                      <small className="lobby-auto-entry-count"> · {autoEntry.remaining} 秒后自动进入</small>
                    )}
                    {autoEntry?.phase === 'entering' && <small className="lobby-auto-entry-count"> · 正在进入比赛…</small>}
                    {autoEntry?.phase === 'failed' && (
                      <small className="lobby-auto-entry-error" role="alert"> · 自动进入失败：{autoEntry.error}（点「进入比赛」重试）</small>
                    )}
                  </div>
                  {mySeat?.ready ? (
                    <span className="lobby-ready-flag">
                      <Icon name="check" size={12} />
                      已准备
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={readyMatch}
                      disabled={queueBusy === 'ready'}
                    >
                      我已准备
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={cancelMatch} disabled={queueBusy === 'cancel'}>
                    {rankedMatch.status === 'live' ? '退出对局（判负）' : '取消对局'}
                  </button>
                  <button
                    type="button"
                    className="link lobby-match-more"
                    data-sfx="tab"
                    onClick={() => setPage('ranked')}
                  >
                    排位详情 <Icon name="chevronRight" size={12} />
                  </button>
                </section>
              )}

              {!(rankedQueued || rankedMatched) && (
                <section className="quick-cards quick-cards--deck">
                <div className="quick-card quick-card--ranked quick-card--deck">
                  <div className="quick-card-head">
                    <span className="quick-card-title">
                      <Icon name="trophy" size={13} /> 天梯排位
                    </span>
                    <span className="quick-card-head-actions">
                      <InfoPopover title="段位怎么算" label="段位规则">
                        <p>按胜负动态加减分：赢加输减，对手越强，赢得越多。</p>
                        <ul className="info-list">
                          <li>9 个段位：每 50 分点亮一颗星，每 250 分晋升一段</li>
                          <li>1v1 与 2v2 各自独立积分、战绩和榜单</li>
                          <li>结算只认服务器上报，客户端不能改分</li>
                        </ul>
                      </InfoPopover>
                      <button type="button" className="link" data-sfx="tab" onClick={() => setPage("ranked")}>
                        详情 <Icon name="chevronRight" size={12} />
                      </button>
                    </span>
                  </div>
                  <div className="deck-rank">
                    <RankTip index={myRank.index} stars={myRank.stars} rating={myRank.value}>
                      <RankMedal tier={myRank.index} stars={myRank.stars} partial={myRank.partial} size={88} />
                    </RankTip>
                    <div className="deck-rank-body">
                      <div className="deck-rank-head">
                        <b className="deck-rank-name" style={{ color: myRank.color }}>
                          {hasRank ? myRank.name : '未定级'}
                        </b>
                        <RankStars fills={myRank.starFills} size={11} className="deck-stars" />
                        <span className="deck-rank-place">
                          {ranked?.profile?.rank ? `平台第 ${ranked.profile.rank}` : '本季未上榜'}
                        </span>
                      </div>
                      <div className="deck-score">
                        <b>{ranked?.profile?.rating ?? '—'}</b>
                        <small>分</small>
                        <span className="deck-meta">
                          {ranked?.profile ? ranked.profile.matches : 0} 场 · 胜率 {ranked?.profile?.winRate ?? 0}%
                        </span>
                      </div>
                      <div className="deck-bar">
                        <i style={{ width: myRank.percent + '%', background: myRank.color }} />
                      </div>
                      <div className="deck-rank-foot">
                        <small className="deck-rank-next">
                          {myRank.next
                            ? `距 ${myRank.next.name} 还差 ${myRank.toNext} 分`
                            : '已达最高段位'}
                        </small>
                        <div className="deck-form">
                          <span>近 5 场</span>
                          <div className="deck-form-pills">
                            {recentRanked.length ? (
                              recentRanked.slice(0, 5).map((row) => (
                                <i
                                  key={`${row.matchId}:${row.finishedAt || ''}`}
                                  className={row.result === 'win' ? 'is-win' : 'is-loss'}
                                  title={`${row.result === 'win' ? '胜' : '负'} ${row.mode || ''}`}
                                >
                                  {row.result === 'win' ? '胜' : '负'}
                                </i>
                              ))
                            ) : (
                              <em>还没打过</em>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="deck-actions">
                    <button type="button" className="btn btn-sm btn-ghost" data-sfx="tab" onClick={() => { playSfx('tab'); setPage('ranked'); }}>
                      战绩与排行
                    </button>
                  </div>

                </div>

                <div className="quick-card quick-card--challenge quick-card--deck">
                  <div className="quick-card-head">
                    <span className="quick-card-title">
                      <Icon name="swords" size={13} /> 约战
                    </span>
                    <span className="quick-card-tags">
                      <i>BO1 / BO3</i>
                      <i>不计分</i>
                    </span>
                  </div>
                  <p className="deck-copy">约熟人开一场，地图、人数、赛制都由你定。</p>
                  <div className="deck-challenge-row">
                    <InfoPopover text="怎么约战" title="约战三步" label="怎么约战">
                      <ol className="info-steps">
                        <li><b>01</b><span>选赛制、地图与人数</span></li>
                        <li><b>02</b><span>把房间链接发到群里，房号自动带上</span></li>
                        <li><b>03</b><span>全员准备 3 秒进服，不计分</span></li>
                      </ol>
                    </InfoPopover>
                    <span>发群就能进，不用报房号。</span>
                  </div>
                  <button type="button" className="btn deck-room-btn" data-sfx="tab" onClick={() => setPage("challenges")}>
                    去开房 <Icon name="chevronRight" size={13} />
                  </button>
                </div>
                </section>
              )}

              <section className="section">
                <div className="section-head">
                  <h2>
                    在线房间 <span className="pill">{onlineServers.length}</span>
                    <InfoPopover title="三种房间" label="房间标签说明" className="section-help">
                      <p><b>比赛服</b> 天梯与擂台的唯一入口，开赛时锁服。</p>
                      <p><b>约战服</b> 自定义房间，BO1 / BO3，不计分。</p>
                      <p><b>公开服</b> 所有人可进，不参与排位与约战。</p>
                    </InfoPopover>
                  </h2>

                  <div className="section-head-actions">
                    {onlineServers.length > 4 && <span className="rooms-more">还有 {onlineServers.length - 4} 间</span>}
                    <button
                      type="button"
                      className="icon-btn"
                      title="刷新房间列表"
                      onClick={refreshServers}
                      disabled={serversLoading}
                    >
                      <Icon name="refresh" size={14} />
                    </button>
                    <button type="button" className="link" onClick={() => setPage('servers')}>
                      全部 <Icon name="chevronRight" size={13} />
                    </button>
                  </div>
                </div>

                {onlineServers.length === 0 ? (
                  serversLoading ? (
                    <EmptyState icon="server" tone="loading" title="正在获取…" compact />
                  ) : (
                    <EmptyState
                      icon="server"
                      title="当前没有在线房间"
                      hint="去服务器页挑一台，或者约朋友开一间。"
                      action={
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPage('servers')}>
                          去服务器
                        </button>
                      }
                    />
                  )
                ) : (
                  <LobbyRooms
                    servers={[...onlineServers]
                      .sort((a, b) => {
                        const weight = (s) => (s.isMatch ? 3 : (!s.isChallenge ? 2 : 1));
                        return weight(b) - weight(a);
                      })
                      .slice(0, 4)}
                    onJoin={joinServer}
                    onSpectate={spectateServer}
                    onQueue={queueServer}
                    busyKey={joinBusyKey}
                    favorites={favServers}
                    onToggleFavorite={toggleServerFav}
                    currentUserId={user?.id}
                    onOpenRanked={() => setPage('ranked')}
                    onOpenChallenge={() => setPage('challenges')}
                  />
                )}

              </section>

              <section className="feed feed--compact">
                <div className="feed-col">
                  <div className="section-head">
                    <h2>平台公告</h2>
                    <span className="tag">
                      {platformState.noticeSource === 'admin'
                        ? '管理员发布'
                        : platformState.noticeSource === 'env'
                          ? '平台默认'
                          : '公开'}
                    </span>
                    <button
                      type="button"
                      className="feed-history"
                      data-sfx="tab"
                      onClick={() => setReleasesOpen(true)}
                    >
                      版本记录 <Icon name="chevronRight" size={11} />
                    </button>
                  </div>

                  <div className="feed-notice">
                    <span className="feed-tag feed-tag--notice">
                      {platformNotice ? '公告' : '提示'}
                    </span>
                    <p className="feed-text">
                      {noticeParts.lead && <b className="feed-text-lead">{noticeParts.lead}：</b>}
                      {noticeParts.body}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="feed-more feed-more--inline"
                    data-sfx="tab"
                    onClick={() => setNoticeSheet(true)}
                  >
                    全文 <Icon name="chevronRight" size={11} />
                  </button>

                </div>
              </section>

              <Sheet
                open={noticeSheet}
                size="md"
                eyebrow="平台公告"
                title="平台公告"
                subtitle={
                  platformState.noticeSource === 'admin'
                    ? '管理员发布 · 全体玩家可见'
                    : '平台默认公告 · 每位玩家进厅都会看到'
                }
                note="公告随版本更新，旧版本记录可单独查看"
                actions={
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setNoticeSheet(false);
                        setReleasesOpen(true);
                      }}
                    >
                      版本记录
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setNoticeSheet(false)}
                    >
                      知道了
                    </button>
                  </>
                }
                onClose={() => setNoticeSheet(false)}
              >
                <p className="sheet-notice-text">
                  {noticeParts.lead && <b className="feed-text-lead">{noticeParts.lead}：</b>}
                  {noticeParts.body}
                </p>
                <div className="sheet-assets">
                  <div className="sheet-assets-head">
                    <span>最近上架</span>
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        setNoticeSheet(false);
                        setPage('assets');
                      }}
                    >
                      资源库 <Icon name="chevronRight" size={12} />
                    </button>
                  </div>
                  {recentAssets.length === 0 ? (
                    <p className="sheet-assets-empty">还没有上架资源，作者上传并通过审核后会出现在这里。</p>
                  ) : (
                    <div className="asset-chips">
                      {recentAssets.slice(0, 4).map((asset) => (
                        <button
                          type="button"
                          key={asset.id}
                          className="asset-chip"
                          onClick={() => {
                            setNoticeSheet(false);
                            setPage('assets');
                          }}
                          title={`v${asset.version} · ${asset.name}`}
                        >
                          <span className="asset-chip-kind">
                            {asset.kind === 'model' ? '模型' : asset.kind === 'sound' ? '声音' : '资源'}
                          </span>
                          <b>{asset.name}</b>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </Sheet>

            </>
          )}
          </ErrorBoundary>
        </main>

        <aside className="rail rail--members">
          <MemberSidebar
            user={user}
            titles={titles}
            ranks={combatRanks}
            stats={stats}
            coins={coins}
            staff={staff}
            toast={toast}
            onTitlesChanged={loadTitles}
            onOpenSettings={openSettings}
            onOpenAdmin={() => setPage('admin')}
            onMessage={openDm}
            servers={servers}
            onJoinServer={joinServer}
            onSpectateServer={spectateServer}
            collapsed={memberCollapsed}
            onToggleCollapse={toggleMemberPanel}
          />
        </aside>
      </div>

      <footer className="statusbar">
        <span className="status-item">
          <span className={`dot dot--${backend?.ok ? 'on' : 'off'}`} />
          {backend?.ok ? '平台服务在线' : '平台服务离线'}
        </span>
        {staff && (
          <span className="status-item status-item--db">
            <span className={`dot dot--${backend?.db === 'up' ? 'on' : 'off'}`} /> 数据库
          </span>
        )}
        {staff && (
          <span className="status-item status-item--pending">
            待审 {adminSummary ? adminSummary.assets.pending : '—'}
          </span>
        )}
        <span className="status-item">
          <Icon name="server" size={12} /> {onlineServers.length}/{servers.length} 在线
        </span>
        {staff && (
          <span className="status-item status-item--api">
            <Icon name="wifi" size={12} /> {settings?.apiBaseUrl || '—'}
          </span>
        )}
        <span className="status-spacer" />
        <button
          type="button"
          className="link status-help"
          onClick={() => toast('排错顺序：后端是否启动 → MySQL 3307 → AMXX 日志', 'ok')}
        >
          <Icon name="help" size={12} /> 帮助中心
        </button>
        <button
          type="button"
          className="status-version"
          title="查看版本记录"
          data-sfx="tab"
          onClick={() => setReleasesOpen(true)}
        >
          v{appInfo?.version || '0.0.0'}{appInfo?.review ? ' · 审核版' : ''}
        </button>
      </footer>

      <Sheet
        open={localOpen}
        size="md"
        className="local-modal"
        eyebrow="LOCAL MATCH"
        title="本地对局"
        subtitle="单机练习、本地开房都在这里，不经过匹配，不计分。"
        onClose={() => {
          if (!localBusy) setLocalOpen(false);
        }}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={pickRandomMap} disabled={localBusy || maps.length === 0}>
              <Icon name="refresh" size={14} /> 换一张
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setLocalOpen(false)} disabled={localBusy}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={startLocal} disabled={localBusy}>
              {localBusy ? <span className="spinner" /> : <Icon name="play" size={15} />}
              {localBusy ? '启动中…' : '启动本地对局'}
            </button>
          </>
        }
      >
        <div className="local-modal-body">
          <label className="local-field">
            <span>地图</span>
            <select value={selectedMap} onChange={(event) => selectMap(event.target.value)} disabled={localBusy}>
              {maps.length === 0 && <option value="">游戏目录里还没有地图</option>}
              {maps.map((code) => {
                const meta = mapMeta(code);
                return (
                  <option key={code} value={code}>
                    {meta.name} · {code} · {meta.categoryLabel}
                  </option>
                );
              })}
            </select>
          </label>

          <div className="local-field">
            <span>模式</span>
            <div className="mode-switch mode-switch--wide" role="group" aria-label="本地游戏模式">
              <button
                type="button"
                className={localMode === 'team' ? 'is-active' : ''}
                aria-pressed={localMode === 'team'}
                data-sfx="tab"
                onClick={() => switchLocalMode('team')}
              >
                <i />
                组队模式
              </button>
              <button
                type="button"
                className={localMode === 'deathmatch' ? 'is-active' : ''}
                aria-pressed={localMode === 'deathmatch'}
                data-sfx="tab"
                onClick={() => switchLocalMode('deathmatch')}
              >
                <i />
                混战模式
              </button>
            </div>
          </div>

          <p className="local-modal-note">
            会用 {selectedMeta.name}
            {selectedMap ? `（${selectedMap}）` : ''} 启动 hl.exe，平台留在后台；Esc 退出对局回大厅，联机身份校验不生效。
          </p>
        </div>
      </Sheet>

      {releasesOpen && (
        <ReleasesModal
          currentVersion={appInfo?.version || ''}
          onClose={() => setReleasesOpen(false)}
        />
      )}

      <ChallengeResultModal
        result={challengeResult}
        onClose={dismissChallengeResult}
        canRematch={Boolean(challengeResult?.hostId && user?.id && Number(challengeResult.hostId) === Number(user.id))}
        onRematch={rematchChallenge}
        rematchBusy={rematchBusy}
        onOpenChallenges={() => {
          dismissChallengeResult();
          setPage('challenges');
        }}
      />

      {settingsOpen && (
        <SettingsDrawer
          settings={settings}
          appInfo={appInfo}
          backend={backend}
          user={user}
          onClose={() => setSettingsOpen(false)}
          onSave={saveSettings}
          onPickGameDir={handlePickDir}
          onAutoFindGameDir={autoFindGameDir}
          onLogout={onLogout}
          toast={toast}
          onAvatarChange={onAvatarChange}
          onAvatarData={onAvatarData}
          onGameNameChange={onGameNameChange}
        />
      )}
      <FluidRailTip />
    </div>
  );
}
