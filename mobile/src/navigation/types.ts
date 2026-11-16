/**
 * 归一（Unifold）安卓导航参数表与深链映射。
 *
 * 主壳只有一层原生堆栈（`Main`），四个主目的地由 `AdaptiveScaffold` 的底栏 / 侧轨切换，
 * 不各占一个堆栈屏——这样切换目的地不会层层压栈，系统返回键的语义才可控（见
 * `AdaptiveScaffold` 的 `hardwareBackPress`）。深链 `unifold://<目的地>` 由
 * `linkingConfig` 的 `:tab` 路径参数带进 `Main`，非法值在 `RootNavigator` 里退回收件箱。
 */
import type { LinkingOptions } from '@react-navigation/native';

/** 四个主目的地（Material 3 Navigation Bar / Rail 的条目）。 */
export type MainTabId = 'inbox' | 'approvals' | 'gateway' | 'settings';

/** 目的地的固定顺序：底栏、侧轨与深链校验共用同一份。 */
export const MAIN_TAB_IDS: readonly MainTabId[] = ['inbox', 'approvals', 'gateway', 'settings'];

/** 根堆栈：`Main` 是唯一的壳屏，`tab` 只由深链带入（缺省收件箱）。 */
export type RootStackParamList = {
  Main: { tab?: MainTabId } | undefined;
};

/** 判断深链或路由参数里的值是不是合法目的地。 */
export function isMainTabId(value: unknown): value is MainTabId {
  return typeof value === 'string' && (MAIN_TAB_IDS as readonly string[]).includes(value);
}

/** `unifold://inbox` / `unifold://approvals` … → `Main` 的目的地参数（scheme 见 app.config.ts）。 */
export const linkingConfig: LinkingOptions<RootStackParamList> = {
  prefixes: ['unifold://'],
  config: {
    screens: {
      Main: { path: ':tab' },
    },
  },
};
