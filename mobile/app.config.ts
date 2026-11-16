import type { ExpoConfig } from 'expo/config';

/**
 * 归一（Unifold）安卓 App 的 Expo 配置。
 *
 * 只写 `android` 段：M9 只做安卓，不写任何 `ios` 配置（M9 卡单总规矩第 2 条）。
 * 全面屏（edge-to-edge）从 Expo SDK 55 起恒为开启、`android.edgeToEdgeEnabled`
 * 已从 app config 与 `ExpoConfig` 类型中移除，故此处不再写该字段；界面侧的
 * 状态栏/导航栏/挖孔/输入法避让由 react-native-safe-area-context 负责。
 */
const config: ExpoConfig = {
  name: '归一',
  slug: 'unifold-mobile',
  version: '0.1.0',
  scheme: 'unifold',
  // 跟随系统深浅色；深色模式是一等公民（M9 卡单总规矩第 3 条）。
  userInterfaceStyle: 'automatic',
  // 不锁竖屏：横屏与折叠展开按窗口宽度重排（<600dp 底栏 / ≥600dp 侧栏导轨）。
  orientation: 'default',
  android: {
    package: 'dev.unifold.mobile',
    // 输入法弹出时压缩布局而不是整体上推，配合 safe-area 的 IME inset 使用。
    softwareKeyboardLayoutMode: 'resize',
    // 系统预测性返回手势随时可用（安卓 13+）。
    predictiveBackGestureEnabled: true,
  },
};

export default config;
