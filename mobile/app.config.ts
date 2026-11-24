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
  // 正式 Logo（2026-11-13 定稿）：图标与启动屏素材由 mobile/scripts/gen-brand-icons.sh
  // 从 web/public/brand/ 生成，规范见 docs/brand/USAGE.md。
  icon: './assets/brand/app-icon-1024.png',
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
    // 通知：安卓 13+ 的运行时权限 + 开机后恢复后台轮询（expo-background-fetch 的 startOnBoot）。
    // 不发远端推送，故不接 FCM / google-services.json。
    permissions: ['RECEIVE_BOOT_COMPLETED', 'POST_NOTIFICATIONS'],
    // 安卓自适应图标：前景/单色图已按 108dp 画布中心 66% 安全区留白，底色取白瓷画布 `background`。
    adaptiveIcon: {
      foregroundImage: './assets/brand/adaptive-foreground-1024.png',
      monochromeImage: './assets/brand/adaptive-monochrome-1024.png',
      backgroundColor: '#F2EFE9',
    },
    // 深链 `unifold://`：OAuth 回跳、通知点击与 `unifold://<目的地>` 都走同一 scheme。
    intentFilters: [
      {
        action: 'VIEW',
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{ scheme: 'unifold' }],
      },
    ],
  },
  // 启动屏只配安卓：白瓷底（`background` #F2EFE9）+ 彩色主标，墨釉底（#141311）+ ondark 主标。
  plugins: [
    [
      'expo-notifications',
      {
        // 通知栏单色小图标（96×96 纯白剪影、透明底），由 gen-brand-icons.sh 生成。
        icon: './assets/brand/notification-icon-96.png',
        // 强调色取钴蓝（与主题 primary 一致）。
        color: '#1B3B8B',
        // 没有指定渠道的系统通知落到「新邮件」渠道。
        defaultChannel: 'mail_new',
      },
    ],
    [
      'expo-splash-screen',
      {
        android: {
          image: './assets/brand/mark-color-1024.png',
          backgroundColor: '#F2EFE9',
          imageWidth: 160,
          resizeMode: 'contain',
          dark: { image: './assets/brand/mark-ondark-1024.png', backgroundColor: '#141311' },
        },
      },
    ],
    // release 签名（只读机器环境变量 / ~/.gradle/gradle.properties）与 R8 瘦身，见 mobile/BUILD.md。
    './plugins/withReleaseSigning',
    './plugins/withMaterialTheme.ts',
  ],
};

export default config;
