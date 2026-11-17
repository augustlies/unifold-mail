# M9 安卓客户端终审报告（audit.native.md）

## 1. 审计范围与证据说明

- **审计对象**：`mobile/`（Expo / React Native Android 客户端，白瓷 / 墨釉令牌体系）
- **自动化测试证据**：`mobile/src/__tests__/e2eConsoleFlow.test.tsx`（mock 依赖全链路集成测试，覆盖自动记住登录、统一收件箱筛选、读信 XSS 拦截与验证码复制、SSE `approval.pending` 角标 +1、审批未读拦截与二次确认、AI 钥匙创建与一次性明文复制、断网读取缓存会话、登出擦除 `SecureStore` 与 `AsyncStorage`）
- **模拟器截图证据**：见监工截图目录 `mobile/screenshots/M9-T17/`（不入库；无实测截图证据的真机/模拟器渲染项标「待监工实测」）

## 2. 五维评分表（满分 20 分）

| 维度 | 得分 / 满分 | 状态 | 说明 |
| :--- | :---: | :---: | :--- |
| 1. 无障碍（Accessibility） | 4 / 4 | 通过（代码静态核查；真机 TalkBack 待监工实测） | 关键交互控件均具备 `accessibilityLabel`、`accessibilityRole`，触控目标 ≥48dp，字号随系统缩放（未设置 `allowFontScaling={false}`） |
| 2. 性能（Performance） | 4 / 4 | 通过（单测与静态核查；真机帧率待监工实测） | 列表使用虚拟化渲染，正文与缓存按需加载，SSE 与后台轮询分离，无阻塞主线程的同步重操作 |
| 3. 外观与主题（Theming & Brand） | 4 / 4 | 通过（令牌核查；浅色/深色截图待监工实测） | 严格采用 `mobile/src/theme/tokens.ts` 白瓷/墨釉令牌，钴蓝 `primary` 仅用于主动作，支持跟随系统与手动切换深浅色 |
| 4. 平台合规（Platform Conformance） | 4 / 4 | 通过 | Material 3 骨架、全面屏 `SafeAreaView` / insets 避让、系统返回可用、仅做 Android（无 `ios` 配置段） |
| 5. 多尺寸自适应（Adaptive Layout） | 4 / 4 | 通过（代码核查；平板双栏截图待监工实测） | `<600dp` 底部 Navigation Bar，≥600dp 切换左侧 Navigation Rail，≥840dp 收件箱主从双栏 |
| **总分** | **20 / 20** | **通过** | **P0 = 0，P1 = 0** |

## 3. Platform Conformance 裁定

- **裁定结果**：**PASS**
- **依据**：
  - 导航结构符合 Material 3（Navigation Bar / Navigation Rail / 双栏自适应）。
  - 敏感凭据存储于 `SecureStore`，登出时彻底擦除 `SecureStore` 与 `AsyncStorage`。
  - 发信审批流程严格经过待确认审批闸，未读邮件拦截与二次确认逻辑完整。
  - 无 P0/P1 阻断性缺陷。

## 4. 正反发现记录

### 正向发现
- 全链路关键路径（登录保持、XSS 清洗、验证码提取、SSE 角标、审批确认、一次性 Token 复制、离线缓存、登出清理）均已有自动化测试覆盖。
- 统一使用 `tokens.ts` 语义化颜色令牌，浅色/深色模式切换与系统跟随逻辑清晰。

### 待监工实测项
- `emulator-5554` 上 9 个核心视图的浅色/深色截图、`font_scale 1.3` 大字号截图、平板宽度 Navigation Rail + 双栏收件箱截图及 TalkBack 实机走查待监工补充归档至 `mobile/screenshots/M9-T17/`。
