/**
 * 归一（Unifold）安卓主题引擎。
 *
 * `system | light | dark` 三种模式（`cream` 保留为白瓷的兼容别名）；`system` 用
 * `useColorScheme()` 跟随系统深浅色。生效主题通过 Context 下发语义色（阴影令牌按 `scheme`
 * 直接从 `tokens.ts` 的 `shadows` 取），同时：
 * - `expo-system-ui` 同步根视图底色（系统栏背后的窗口底色）；
 * - `expo-status-bar` 同步状态栏图标亮暗（深色底用浅色图标）；
 * - 监听 `AccessibilityInfo.isReduceMotionEnabled`，供动效按系统设置降级；
 * - 皮肤是 `kiroween` 时用 Expo 自带的 `expo-font` 加载 Creepster 大标题字族，并把
 *   「当前皮肤 + 字体是否就绪」合成 `useHeadingStyle()` 交给页面标题用。持久化的
 *   Kiroween 皮肤先把字族加载好再上屏，启动时不会出现系统字体跳成 Creepster 的闪烁；
 *   字体加载失败（旧构建没带资源）只回落到系统字体，皮肤颜色照常生效。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, useColorScheme, type TextStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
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
import { mobileI18n } from '../i18n/mobileI18n';
import { kiroweenHeadingStyle, loadKiroweenFont } from './typography';

import { resolveM3Palette, type M3Colors } from './m3Tokens';

const MODE_STORAGE_KEY = 'unifold.mobile.themeMode';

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
  /** M3 角色；可选以兼容旧测试与预览的固定 Context。 */
  m3Colors?: M3Colors;
  /** 系统是否要求减少动画。 */
  reduceMotion: boolean;
  /** 切换模式并持久化。 */
  setMode: (mode: ThemeMode) => void;
  /** 切换皮肤并持久化到本地存储（存储不可用时本次运行仍生效）。 */
  setSkin?: (skin: ThemeSkin) => void;
  /**
   * Kiroween 大标题字族是否已加载成功（`undefined` = 还没轮到加载）。
   * 可选：测试与预览可以直接给固定主题，不必接字体加载。
   */
  kiroweenFontLoaded?: boolean;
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

export function ThemeProvider({ children, initialMode, initialSkin }: ThemeProviderProps) {
  const { i18n } = useTranslation(undefined, { i18n: mobileI18n });
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(initialMode ?? 'system');
  const userPickedMode = useRef(false);
  const [skin, setSkinState] = useState<ThemeSkin>(initialSkin ?? 'porcelain');
  const [reduceMotion, setReduceMotion] = useState(false);
  const [kiroweenFontLoaded, setKiroweenFontLoaded] = useState(false);
  const userPickedSkinRef = useRef(false);
  const fontLoadedRef = useRef(false);
  const fontAttemptRef = useRef(false);

  /** 记下字族已就绪（多条加载路径共用，只算一次）。 */
  const markFontLoaded = useCallback(() => {
    fontLoadedRef.current = true;
    setKiroweenFontLoaded(true);
  }, []);

  /** 尝试加载字族：同一次运行只发起一次（失败也不重试，直接回落系统字体）。 */
  const preloadFont = useCallback(async (): Promise<boolean> => {
    if (fontAttemptRef.current) return fontLoadedRef.current;
    fontAttemptRef.current = true;
    const loaded = await loadKiroweenFont();
    if (loaded) markFontLoaded();
    return loaded;
  }, [markFontLoaded]);

  useEffect(() => {
    if (initialSkin !== undefined) return;
    const storage = getSkinStorage();
    if (!storage) return;
    let active = true;
    storage.getItem(SKIN_STORAGE_KEY)
      .then(async (stored) => {
        if (stored !== 'porcelain' && stored !== 'kiroween') return;
        // Kiroween：先把字族加载好再切皮肤，标题不会从系统字体跳成 Creepster。
        if (stored === 'kiroween') await preloadFont();
        if (!active || userPickedSkinRef.current) return;
        setSkinState(stored);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initialSkin, preloadFont]);

  useEffect(() => {
    if (initialMode !== undefined) return;
    let active = true;
    getSkinStorage()?.getItem(MODE_STORAGE_KEY).then((stored) => {
      if (active && !userPickedMode.current && (stored === 'system' || stored === 'light' || stored === 'dark' || stored === 'cream')) {
        setModeState(stored);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [initialMode]);

  const modeWrites = useRef(Promise.resolve());
  const setMode = useCallback((next: ThemeMode) => {
    userPickedMode.current = true;
    setModeState(next);
    modeWrites.current = modeWrites.current.then(() => getSkinStorage()?.setItem(MODE_STORAGE_KEY, next)).catch(() => {});
  }, []);

  // 兜底（测试/预览直接用 initialSkin 指定 Kiroween 时）：皮肤一到位就补加载字族。
  useEffect(() => {
    if (skin !== 'kiroween' || fontLoadedRef.current) return;
    void preloadFont();
  }, [skin, preloadFont]);

  const setSkin = useCallback((next: ThemeSkin) => {
    userPickedSkinRef.current = true;
    getSkinStorage()?.setItem(SKIN_STORAGE_KEY, next).catch(() => {});
    if (next !== 'kiroween' || fontLoadedRef.current) {
      setSkinState(next);
      return;
    }
    // 切到 Kiroween 而字族还没就绪时，等它加载完再换皮肤（本地资源，毫秒级，不闪烁）。
    void preloadFont().finally(() => setSkinState(next));
  }, [preloadFont]);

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
    () => ({ mode, skin, scheme, colors, m3Colors: resolveM3Palette(skin, scheme), reduceMotion, setMode, setSkin, kiroweenFontLoaded }),
    [mode, skin, scheme, colors, reduceMotion, setSkin, kiroweenFontLoaded],
  );

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} animated />
      {children}
    </ThemeContext.Provider>
  );
}

/** 取当前主题；没有 Provider 时退回浅色（组件可单独渲染与测试）。 */
export function useTheme(): ThemeContextValue & { m3Colors: M3Colors } {
  const theme = useContext(ThemeContext);
  return useMemo(() => ({
    ...theme,
    m3Colors: theme.m3Colors ?? resolveM3Palette(theme.skin ?? 'porcelain', theme.scheme),
  }), [theme]);
}

/**
 * 大标题样式：皮肤是 Kiroween 且字族就绪时，纯拉丁/英文标题换 Creepster；
 * 白瓷皮肤、中文标题、字体没加载好都原样返回样式（继续用系统衬线），不会出方块。
 *
 * 页面标题写法（各屏标题在 M9-FX4 接线）：
 * `style={[headingStyle(typeScale.headlineSmall, title), { color: colors.text }]}`。
 */
export function useHeadingStyle(): (style: TextStyle, text: string | null | undefined) => TextStyle {
  const { skin, kiroweenFontLoaded } = useTheme();
  return useCallback(
    (style: TextStyle, text: string | null | undefined) =>
      kiroweenHeadingStyle(style, text, { skin, fontLoaded: kiroweenFontLoaded }),
    [skin, kiroweenFontLoaded],
  );
}
