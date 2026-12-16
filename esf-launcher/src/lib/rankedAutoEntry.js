// 排位自动进入：一次匹配只倒数/进入一次，跨 Lobby ↔ RankedPage 切换共用。
// 旧实现把 timer/ref 放在 RankedPage 里：切页卸载后 ref 清空，回到排位又重新倒数并重复 launch.join。
export const RANKED_AUTO_ENTRY_SECONDS = 3;

export function rankedAutoEntryEligible(match) {
  return Boolean(
    match && match.id != null && match.status === 'live' && match.allReady && match.server?.serverKey && match.isParticipant !== false
  );
}

function publicEntry(record) {
  return {
    matchId: record.matchId,
    phase: record.phase,
    remaining: record.remaining,
    error: record.error,
    manual: Boolean(record.manual),
  };
}

export class RankedAutoEntryController {
  // 不能把裸 setInterval 存进对象再 this._setTimer() 调：浏览器要求 receiver 是 Window，否则 Illegal invocation。
  constructor({ now = () => Date.now(), seconds = RANKED_AUTO_ENTRY_SECONDS, setTimer = (fn, ms) => setInterval(fn, ms), clearTimer = (timer) => clearInterval(timer) } = {}) {
    this._now = now;
    this._seconds = seconds;
    this._setTimer = setTimer;
    this._clearTimer = clearTimer;
    this._records = new Map();
    this._listeners = new Set();
    this._timer = null;
    this._version = 0;
  }

  subscribe = (listener) => {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  };

  getVersion = () => this._version;

  get(matchId) {
    if (matchId == null) return null;
    const record = this._records.get(String(matchId));
    return record ? publicEntry(record) : null;
  }

  _emit() {
    this._version += 1;
    for (const listener of this._listeners) listener();
  }

  _hasCounting() {
    for (const record of this._records.values()) {
      if (record.phase === 'counting') return true;
    }
    return false;
  }

  _ensureTimer() {
    if (this._timer) return;
    if (!this._hasCounting()) return;
    this._timer = this._setTimer(() => this.tick(), 150);
    this._timer?.unref?.();
  }

  _stopTimerIfIdle() {
    if (this._timer && !this._hasCounting()) {
      this._clearTimer(this._timer);
      this._timer = null;
    }
  }

  arm(match, launch) {
    if (!rankedAutoEntryEligible(match) || typeof launch !== 'function') return null;
    const key = String(match.id);
    const existing = this._records.get(key);
    if (existing) return publicEntry(existing);
    const record = {
      matchId: match.id,
      phase: 'counting',
      remaining: this._seconds,
      deadline: this._now() + this._seconds * 1000,
      error: '',
      manual: false,
      launch,
    };
    this._records.set(key, record);
    this._ensureTimer();
    this._emit();
    return publicEntry(record);
  }

  cancel(matchId) {
    if (matchId == null) return false;
    const key = String(matchId);
    const record = this._records.get(key);
    if (!record || record.phase !== 'counting') return false;
    this._records.delete(key);
    this._stopTimerIfIdle();
    this._emit();
    return true;
  }

  claimManual(matchId) {
    if (matchId == null) return;
    const key = String(matchId);
    const existing = this._records.get(key);
    if (existing) {
      // 自动倒数/自动失败后，玩家手点「进入比赛」就是接管这一场：停自动重试并清掉失败提示。
      if (existing.phase !== 'entering') {
        existing.phase = 'entered';
        existing.remaining = 0;
        existing.manual = true;
        existing.error = '';
        this._stopTimerIfIdle();
        this._emit();
      }
      return;
    }
    this._records.set(key, {
      matchId,
      phase: 'entered',
      remaining: 0,
      error: '',
      manual: true,
      launch: null,
    });
    this._emit();
  }

  tick() {
    const now = this._now();
    let changed = false;
    for (const record of this._records.values()) {
      if (record.phase !== 'counting') continue;
      const remaining = Math.max(0, Math.ceil((record.deadline - now) / 1000));
      if (remaining !== record.remaining) {
        record.remaining = remaining;
        changed = true;
      }
      if (now >= record.deadline) {
        record.phase = 'entering';
        record.remaining = 0;
        record.error = '';
        changed = true;
        this._fire(record);
      }
    }
    this._stopTimerIfIdle();
    if (changed) this._emit();
  }

  _fire(record) {
    Promise.resolve()
      .then(() => record.launch())
      .then(() => this._settle(record, true, null))
      .catch((err) => this._settle(record, false, err));
  }

  _settle(record, ok, err) {
    if (this._records.get(String(record.matchId)) !== record) return;
    if (record.phase !== 'entering') return;
    if (ok) {
      record.phase = 'entered';
      record.error = '';
    } else {
      record.phase = 'failed';
      record.error = String(err?.message || err || '进入比赛失败，请稍后重试');
    }
    this._emit();
  }

  reset() {
    if (this._timer) this._clearTimer(this._timer);
    this._timer = null;
    this._records.clear();
    this._emit();
  }
}

export const rankedAutoEntry = new RankedAutoEntryController();
export const subscribeRankedAutoEntry = (listener) => rankedAutoEntry.subscribe(listener);
export const getRankedAutoEntryVersion = () => rankedAutoEntry.getVersion();
export const getRankedAutoEntry = (matchId) => rankedAutoEntry.get(matchId);
export const armRankedAutoEntry = (match, launch) => rankedAutoEntry.arm(match, launch);
export const cancelRankedAutoEntry = (matchId) => rankedAutoEntry.cancel(matchId);
export const claimRankedAutoEntry = (matchId) => rankedAutoEntry.claimManual(matchId);
