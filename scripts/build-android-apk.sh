#!/usr/bin/env bash
# 本地 Gradle 出安卓 APK（不依赖 EAS 云服务）：校验环境 → 跑 mobile 类型检查与测试 →
# expo prebuild 生成临时原生目录 → gradlew 出包 → apksigner 验签 → 复制到 mobile/dist/。
# 用法：bash scripts/build-android-apk.sh [--release|--debug]（默认 --release）
# 签名变量只检查是否存在，绝不打印值；环境要求与密钥生成见 mobile/BUILD.md。
set -euo pipefail

mode=release
for arg in "$@"; do
  case "$arg" in
    --debug) mode=debug ;;
    --release) mode=release ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（只支持 --debug / --release）" >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "$0")/.." && pwd)"
mobile="$root/mobile"
die() { echo "ERROR: $*" >&2; exit 1; }

# 1) JDK 21
[ -n "${JAVA_HOME:-}" ] || die "未设置 JAVA_HOME，请指向 JDK 21（见 mobile/BUILD.md）"
[ -x "$JAVA_HOME/bin/java" ] || die "JAVA_HOME 下没有 bin/java：$JAVA_HOME"
java_major="$("$JAVA_HOME/bin/java" -version 2>&1 | sed -nE 's/.*version "([0-9]+).*/\1/p' | head -1)"
[ "$java_major" = "21" ] || die "需要 JDK 21，当前 JAVA_HOME 是 JDK ${java_major:-未知}"

# 2) Android SDK
if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "$ANDROID_HOME" ]; then
  die "未设置 ANDROID_HOME 或目录不存在（见 mobile/BUILD.md）"
fi
build_tools="$(ls -d "$ANDROID_HOME"/build-tools/*/ 2>/dev/null | sort -V | tail -1)"
[ -n "$build_tools" ] || die "ANDROID_HOME/build-tools 下没有 build-tools，请用 sdkmanager 安装"

# 3) release 签名变量由 withReleaseSigning 注入的 Gradle taskGraph 守卫校验
# （支持环境变量 UNIFOLD_UPLOAD_* 与 ~/.gradle/gradle.properties 双路读取，缺变量时拦截且绝不回退 debug 签名）

# 4) 类型检查与测试
cd "$root"
pnpm --filter @unifold/mobile typecheck
pnpm --filter @unifold/mobile test

# 5) 生成临时原生工程并出包
cd "$mobile"
npx expo prebuild --platform android --clean
task=assembleRelease
[ "$mode" = debug ] && task=assembleDebug
(cd "$mobile/android" && ./gradlew "$task")

# 6) 找产物、验签、复制到 mobile/dist/
apk="$(find "$mobile/android/app/build/outputs/apk/$mode" -name '*.apk' -type f -print -quit)"
[ -n "$apk" ] || die "没找到 $mode APK 产物"
"${build_tools}apksigner" verify --verbose "$apk"
mkdir -p "$mobile/dist"
out="$mobile/dist/unifold-$mode.apk"
cp "$apk" "$out"
echo "APK: $out"
echo "大小: $(du -h "$out" | cut -f1)（$(wc -c < "$out") 字节）"
echo "SHA-256: $(sha256sum "$out" | cut -d' ' -f1)"
