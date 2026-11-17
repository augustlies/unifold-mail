/**
 * 归一（Unifold）安卓主题引擎。
 *
 * `system | light | dark` 三种模式（`cream` 保留为白瓷的兼容别名）；`system` 用
 * `useColorScheme()` 跟随系统深浅色。生效主题通过 Context 下发语义色（阴影令牌按 `scheme`
 * 直接从 `tokens.ts` 的 `shadows` 取），同时：
 * - `expo-system-ui` 同步根视图底色（系统栏背后的窗口底色）；
 * - `expo-status-bar` 同步状态栏图标亮暗（深色底用浅色图标）；
 * - 监听 `AccessibilityInfo.isReduceMotionEnabled`，供动效按系统设置降级。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';

interface SkinStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

function getSkinStorage(): SkinStorage | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as { default?: SkinStorage };
    return mod?.default ?? null;
  } catch {
    return null;
  }
}

import {
  palettes, resolvePalette, resolveScheme,
  type ResolvedScheme, type ThemeColors, type ThemeMode, type ThemeSkin,
} from './tokens';

export const SKIN_STORAGE_KEY = 'unifold.mobile.skin';

export interface ThemeContextValue {
  /** 用户选择的模式（`system` 表示跟随系统）。 */
  mode: ThemeMode;
  /** 用户选择的皮肤（与深浅模式正交，默认 `porcelain`）。 */
  skin?: ThemeSkin;
  /** 当前生效的调色板名。 */
  scheme: ResolvedScheme;
  /** 当前生效的语义色。 */
  colors: ThemeColors;
  /** 系统是否要求减少动画。 */
  reduceMotion: boolean;
  /** 切换模式（后续卡接持久化）。 */
  setMode: (mode: ThemeMode) => void;
  /** 切换皮肤并持久化到本地存储（存储不可用时本次运行仍生效）。 */
  setSkin?: (skin: ThemeSkin) => void;
}

const fallback: ThemeContextValue = {
  mode: 'system',
  skin: 'porcelain',
  scheme: 'light',
  colors: palettes.light,
  reduceMotion: false,
  setMode: () => {},
  setSkin: () => {},
};

/** 主题 Context：测试与预览可用固定值直接包一层，避免跑副作用。 */
export const ThemeContext = createContext<ThemeContextValue>(fallback);

export interface ThemeProviderProps {
  children: ReactNode;
  /** 初始模式，默认跟随系统。 */
  initialMode?: ThemeMode;
  /** 初始皮肤（传入时跳过异步读取，供测试与预览固定皮肤）。 */
  initialSkin?: ThemeSkin;
}

export function ThemeProvider({ children, initialMode = 'system', initialSkin }: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const [skin, setSkinState] = useState<ThemeSkin>(initialSkin ?? 'porcelain');
  const [reduceMotion, setReduceMotion] = useState(false);
  const userPickedSkinRef = useRef(false);

  useEffect(() => {
    if (initialSkin !== undefined) return;
    const storage = getSkinStorage();
    if (!storage) return;
    let active = true;
    storage.getItem(SKIN_STORAGE_KEY)
      .then((stored) => {
        if (!active || userPickedSkinRef.current) return;
        if (stored === 'porcelain' || stored === 'kiroween') {
          setSkinState(stored);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initialSkin]);

  const setSkin = useCallback((next: ThemeSkin) => {
    userPickedSkinRef.current = true;
    setSkinState(next);
    getSkinStorage()?.setItem(SKIN_STORAGE_KEY, next).catch(() => {});
  }, []);

  const scheme = resolveScheme(mode, systemScheme);
  const colors = resolvePalette(skin, scheme);

  // 系统「移除动画」开关：开着时动效降级为直接切换。
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  // 根视图底色跟随主题（系统栏背后、转场露出的一层）。
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => {});
  }, [colors.background]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, skin, scheme, colors, reduceMotion, setMode, setSkin }),
    [mode, skin, scheme, colors, reduceMotion, setSkin],
  );

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} animated />
      {children}
    </ThemeContext.Provider>
  );
}

/** 取当前主题；没有 Provider 时退回浅色（组件可单独渲染与测试）。 */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
