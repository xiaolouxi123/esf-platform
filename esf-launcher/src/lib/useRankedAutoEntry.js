import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  armRankedAutoEntry,
  cancelRankedAutoEntry,
  getRankedAutoEntry,
  getRankedAutoEntryVersion,
  rankedAutoEntryEligible,
  subscribeRankedAutoEntry,
} from './rankedAutoEntry';

// 只把计时器放在模块级 controller；组件卸载/切页只退订，不会清掉计时器。
export default function useRankedAutoEntry(match, launch, enabled = true) {
  const launchRef = useRef(launch);
  // 每次渲染后更新最新 launch 闭包；不在 render 期间写 ref。
  useEffect(() => { launchRef.current = launch; }, [launch]);
  useSyncExternalStore(subscribeRankedAutoEntry, getRankedAutoEntryVersion, () => 0);
  const eligible = rankedAutoEntryEligible(match);
  const matchId = match?.id;
  useEffect(() => {
    if (!enabled) return;
    if (eligible) {
      armRankedAutoEntry(match, () => launchRef.current());
    } else if (matchId != null) {
      cancelRankedAutoEntry(matchId);
    }
  }, [enabled, eligible, match, matchId]);
  return matchId == null ? null : getRankedAutoEntry(matchId);
}