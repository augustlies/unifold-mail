/**
 * 归一（Unifold）安卓网络状态桥（M9-T14）。
 *
 * `NetInfo` 是唯一事实源：连上 / 断开都同步给 React Query 的 `onlineManager`，断网时查询
 * 暂停而不是报错，恢复联网后按 `refetchOnReconnect` 自动静默刷新活跃查询（不弹提示、不打断
 * 阅读）。离线提示条与外壳 inset 都读同一份 `onlineManager` 状态，保证一处判定、多处一致。
 */
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { onlineManager } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';

/** 从 NetInfo 快照判定是否真能上网（`isInternetReachable` 未知时按已连接处理）。 */
export function isOnlineFromNetInfo(state: NetInfoState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

function subscribeOnline(listener: () => void): () => void {
  return onlineManager.subscribe(listener);
}

function readOnline(): boolean {
  return onlineManager.isOnline();
}

/** 读 `onlineManager` 的在线状态（提示条、外壳 inset 共用；预览可直接 `setOnline(false)`）。 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnline, readOnline, readOnline);
}

/**
 * 把 NetInfo 的在线状态同步给 React Query，返回当前在线状态。
 * 恢复联网时 `onlineManager` 会通知查询缓存，活跃查询随即静默重拉。
 */
export function useNetworkStatus(): boolean {
  useEffect(() => {
    const apply = (state: NetInfoState) => onlineManager.setOnline(isOnlineFromNetInfo(state));
    const unsubscribe = NetInfo.addEventListener(apply);
    void NetInfo.fetch().then(apply).catch(() => undefined);
    return unsubscribe;
  }, []);
  return useOnlineStatus();
}
