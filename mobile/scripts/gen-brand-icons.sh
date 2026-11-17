#!/usr/bin/env bash
# 从官方 Logo 素材生成安卓 App 图标与启动屏位图（可复跑，生成物提交进仓库）。
#
# 源文件只读：`web/public/brand/`（官方定稿素材，不改像素、不改坐标）。
# 输出：`mobile/assets/brand/`。
#   - app-icon-1024.png / icon-512-maskable.png / mark-color-1024.png 原样复制；
#   - mark-ondark-1024.png / mark-white-1024.png 由官方 SVG 栅格化（透明底）；
#   - notification-icon-96.png 是通知栏单色小图标（96×96 纯白剪影、透明底）；
#   - adaptive-foreground-1024.png / adaptive-monochrome-1024.png 按安卓自适应图标规范，
#     把标记缩到约 60% 居中放在 1024 透明画布上（108dp 画布中心 66% 安全区内）。
#
# 用法：`bash mobile/scripts/gen-brand-icons.sh`（需要 rsvg-convert）。
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
src="$root/web/public/brand"
out="$root/mobile/assets/brand"
mkdir -p "$out"

# 官方 PNG：逐字节复制，不重新编码、不改像素。
cp "$src/app-icon-1024.png" "$out/app-icon-1024.png"
cp "$src/icon-512-maskable.png" "$out/icon-512-maskable.png"
cp "$src/mark-color-1024.png" "$out/mark-color-1024.png"

# 官方 SVG → 1024 透明底位图。
rsvg-convert -w 1024 -h 1024 -o "$out/mark-ondark-1024.png" "$src/mark-ondark.svg"
rsvg-convert -w 1024 -h 1024 -o "$out/mark-white-1024.png" "$src/mark-white.svg"

# 通知栏小图标：安卓要求 96×96、纯白剪影、透明底（系统按通知渠道着色）。
rsvg-convert -w 96 -h 96 -o "$out/notification-icon-96.png" "$src/mark-white.svg"

# 自适应图标前景：614/1024 ≈ 60%，四周留 205px 透明边，居中。
for pair in "mark-color.svg:adaptive-foreground-1024.png" "mark-white.svg:adaptive-monochrome-1024.png"; do
  input="${pair%%:*}"
  output="${pair##*:}"
  rsvg-convert \
    -w 614 -h 614 \
    --page-width 1024 --page-height 1024 \
    --left 205 --top 205 \
    -o "$out/$output" "$src/$input"
done

echo "gen-brand-icons: 已生成 $out"
