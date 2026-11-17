# mobile/BUILD.md —— 安卓 APK 本地打包手册（M9-T16）

归一安卓端**不依赖 EAS 云服务**：`expo prebuild` 生成临时原生工程，再用 Gradle 在本机出包。
签名材料只从机器环境变量或 `~/.gradle/gradle.properties` 读取，**仓库内零密钥、零口令**（AGENTS.md 铁律 5）。

## 1. 环境要求

| 项目 | 要求 | 检查 |
| :--- | :--- | :--- |
| JDK | **21**（`JAVA_HOME` 指向它） | `"$JAVA_HOME/bin/java" -version` |
| Android SDK | `ANDROID_HOME` 指向 SDK，含 `platform-tools` 与至少一个 `build-tools` | `ls "$ANDROID_HOME/build-tools"` |
| Node / pnpm | Node ≥ 20、pnpm 10 | `node -v && pnpm -v` |
| 设备 | 已开启 USB 调试的安卓机或模拟器 | `adb devices` |

`scripts/build-android-apk.sh` 会先校验 `JAVA_HOME` 是 JDK 21、`ANDROID_HOME` 下有 `build-tools`，
不满足直接报错退出。

## 2. 生成签名密钥（在仓库外，一次性）

```bash
# 路径与口令都放仓库外；-dname 只是证书主体，不涉及个人信息。
mkdir -p "$HOME/keys"
keytool -genkeypair -v \
  -keystore "$HOME/keys/unifold-release.jks" \
  -alias unifold \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Unifold, O=Unifold, C=CN"
```

- **密钥与口令绝不进 Git**（`.gitignore` 已拦 `*.jks`、`*.keystore`、`keystore.properties`）。
- **务必备份**：keystore 文件与两个口令各留两份离线副本。丢失后无法给已安装的 App 做覆盖升级，
  只能换包名或让用户卸载重装。
- 口令不要写进任何脚本、文档、日志或提交说明。

## 3. 把签名材料交给 Gradle（二选一）

**方式 A：环境变量**（当前 shell 或 CI secret）

```bash
export UNIFOLD_UPLOAD_STORE_FILE="$HOME/keys/unifold-release.jks"   # 仓库外绝对路径
export UNIFOLD_UPLOAD_STORE_PASSWORD='<keystore 口令>'
export UNIFOLD_UPLOAD_KEY_ALIAS='unifold'
export UNIFOLD_UPLOAD_KEY_PASSWORD='<key 口令>'
```

**方式 B：`~/.gradle/gradle.properties`**（不进仓库，长期有效）

```properties
UNIFOLD_UPLOAD_STORE_FILE=/home/<你>/keys/unifold-release.jks
UNIFOLD_UPLOAD_STORE_PASSWORD=<keystore 口令>
UNIFOLD_UPLOAD_KEY_ALIAS=unifold
UNIFOLD_UPLOAD_KEY_PASSWORD=<key 口令>
```

四个变量缺任意一个时：`expo prebuild` 与 debug 构建照常；真正执行 `assembleRelease` 会在
task graph 阶段抛出 `UNIFOLD_RELEASE_SIGNING_MISSING` 指引错误，**绝不回退到 debug 签名**。

## 4. 出包

```bash
make apk-debug     # debug 包，不需要签名变量
make apk-release   # release 包，需要上面四个变量
```

脚本依次做：校验 JDK 21 / `ANDROID_HOME` → `pnpm --filter @unifold/mobile typecheck` 与 `test`
→ `npx expo prebuild --platform android --clean` → `./gradlew assembleRelease|assembleDebug`
→ `apksigner verify` 验签 → 复制到 `mobile/dist/unifold-<mode>.apk` 并打印大小与 SHA-256。

直接走 Gradle 也可以（监工截图流程就是这条）：

```bash
cd mobile
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease   # 产物：app/build/outputs/apk/release/*.apk
```

`mobile/android/`、`mobile/dist/`、`*.apk` 都在 `.gitignore` 里，`mobile/package.json` 的 `"android"` 脚本已预设为 `expo run:android`（与 `expo prebuild` 幂等），出包后 `git status` 应保持干净。

## 5. R8 瘦身

`mobile/plugins/withReleaseSigning.js` 在 prebuild 时：

- 在 `gradle.properties` 写入 `android.enableMinifyInReleaseBuilds=true` 与
  `android.enableShrinkResourcesInReleaseBuilds=true`（代码缩减 + 无用资源裁剪）；
- 向 `android/app/proguard-rules.pro` 追加一段带标记的 keep 规则（Hermes / JNI 等启动必需入口；
  React Native 与 Expo 模块自带的 consumer 规则已覆盖其余反射点），重复 prebuild 不会重复插入。

release 包若启动即崩，先用 `adb logcat` 找到被 R8 裁掉的类，再在该文件补 keep 规则。

## 6. 安装与验签

```bash
adb install -r mobile/dist/unifold-release.apk
adb shell am start -n dev.unifold.mobile/.MainActivity

# 单独验签（build-tools 里的 apksigner）
"$ANDROID_HOME/build-tools/<版本>/apksigner" verify --verbose mobile/dist/unifold-release.apk
```

`make apk-release` 已自动跑 `apksigner verify`；输出里的 `Verifies` 必须是 `true`。
