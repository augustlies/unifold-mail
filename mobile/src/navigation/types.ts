/**
 * 归一（Unifold）安卓导航参数表与深链映射。
 *
 * 主壳只有一层原生堆栈（`Main`），三个主目的地由 `AdaptiveScaffold` 的底栏 / 侧轨切换，
 * 不各占一个堆栈屏——这样切换目的地不会层层压栈，系统返回键的语义才可控（见
 * `AdaptiveScaffold` 的 `hardwareBackPress`）。深链 `unifold://<目的地>` 由
 * `linkingConfig` 的 `:tab` 路径参数带进 `Main`，非法值在 `RootNavigator` 里退回收件箱。
 */
import type { LinkingOptions } from '@react-navigation/native';

import type { InboxSelection } from '../components/AccountFolderSheet';
import type { ComposeMode } from '../screens/ComposeScreen';
import type { ThreadCategory } from '../screens/ThreadDetailScreen';

/** 三个主目的地（Material 3 Navigation Bar / Rail 的条目）。 */
export type MainTabId = 'inbox' | 'approvals' | 'settings';

/** 目的地的固定顺序：底栏、侧轨与深链校验共用同一份。 */
export const MAIN_TAB_IDS: readonly MainTabId[] = ['inbox', 'approvals', 'settings'];

/** 根堆栈：`Main` 是壳屏（`tab` 只由深链带入，缺省收件箱），`Search` 由收件箱顶栏压栈。 */
export type RootStackParamList = {
  Main: { tab?: MainTabId; accountId?: string; folder?: string } | undefined;
  /** 目录选择的邮箱范围；不携带回调或类实例。 */
  MailboxList: { selection: InboxSelection; title?: string };
  /** 搜索页：带上从收件箱进来的当前邮箱；缺省搜全部邮箱。 */
  Search: { accountId?: string } | undefined;
  /** 最近验证码列表；点邮件直接进入 ThreadDetail。 */
  OtpList: undefined;
  /** 写信页：新建 / 回复 / 全部回复 / 转发；回复与转发带原邮件 id。 */
  Compose: { mode: ComposeMode; messageId?: string; draftId?: string };
  Drafts: undefined;
  /** 对话串阅读页：窄屏由收件箱点行压栈，带上从列表带过来的智能分类。 */
  ThreadDetail: { threadId: string; category?: ThreadCategory };
  /** 三步添加邮箱向导：控制台「邮箱账号」页压栈进入，也接 OAuth2 回调深链。 */
  AddAccount: undefined;
};

let navigationReady = false;
let readyWaiters: Array<{ resolve: () => void; reject: (reason?: unknown) => void }> = [];

/** `NavigationContainer` 就绪后放行待跳转的通知深链；登出时拒绝挂起的跳转。 */
export function markNavigationReady(ready: boolean): void {
  navigationReady = ready;
  const waiters = readyWaiters;
  readyWaiters = [];
  for (const waiter of waiters) {
    if (ready) waiter.resolve();
    else waiter.reject(new Error('navigation not ready'));
  }
}

/** 等导航挂载完成再打开通知深链，避免冷启动时事件丢失。 */
export function whenNavigationReady(): Promise<void> {
  if (navigationReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    readyWaiters.push({ resolve, reject });
  });
}

const DEEP_LINK_ID = /^[A-Za-z0-9_-]{1,128}$/;

function validId(raw: string): boolean {
  try {
    return DEEP_LINK_ID.test(decodeURIComponent(raw));
  } catch {
    return false;
  }
}

/** 通知深链只放行审批卡与对话串两种形态，其他 unifold:// 路由一律拒绝。 */
export function isNotificationDeepLink(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const approval = /^unifold:\/\/approvals\?approvalId=([^&#]+)$/.exec(url);
  if (approval?.[1]) return validId(approval[1]);
  const thread = /^unifold:\/\/thread\/([^/?#]+)$/.exec(url);
  return thread?.[1] !== undefined && validId(thread[1]);
}

/** 判断深链或路由参数里的值是不是合法目的地。 */
export function isMainTabId(value: unknown): value is MainTabId {
  return typeof value === 'string' && (MAIN_TAB_IDS as readonly string[]).includes(value);
}

/** `unifold://inbox` / `unifold://approvals` … → `Main` 的目的地参数（scheme 见 app.config.ts）。 */
export const linkingConfig: LinkingOptions<RootStackParamList> = {
  prefixes: ['unifold://'],
  config: {
    screens: {
      Main: {
        path: ':tab',
        parse: {
          tab: (value: string) => value === 'gateway' ? 'settings' : value,
          accountId: (value: string) => value,
          folder: (value: string) => value,
        },
      },
      ThreadDetail: { path: 'thread/:threadId' },
      AddAccount: { path: 'oauth2/callback' },
    },
  },
};
