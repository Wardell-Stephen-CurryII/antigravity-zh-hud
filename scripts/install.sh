#!/bin/bash
# Install antigravity-zh-hud into Antigravity's official plugins directory.
#
#   ./scripts/install.sh            link this folder into ~/.gemini/config/plugins
#   ./scripts/install.sh --copy     copy instead of symlink
#   ./scripts/install.sh --uninstall

set -e
NAME="antigravity-zh-hud"
SRC="$(cd "$(dirname "$0")/.." && pwd -P)"
PLUGINS="$HOME/.gemini/config/plugins"
DEST="$PLUGINS/$NAME"
LEGACY_LAUNCHER_APP="$HOME/Applications/Antigravity 中文增强.app"

if [ "$1" = "--uninstall" ]; then
  rm -rf "$DEST" "$LEGACY_LAUNCHER_APP"
  echo "已从官方插件目录卸载：$DEST"
  echo "（设置和日志保存在 ~/.gemini/antigravity/plugin_data/$NAME，可手动删除）"
  exit 0
fi

mkdir -p "$PLUGINS"
chmod +x "$SRC"/scripts/*.sh

if [ "$1" = "--copy" ]; then
  rm -rf "$DEST"
  mkdir -p "$DEST"
  rsync -a --exclude .git --exclude dist "$SRC/" "$DEST/"
  echo "已安装到官方插件目录：$DEST"
else
  if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
    echo "$DEST 已存在且不是软链接，请先删除或使用 --copy" >&2
    exit 1
  fi
  ln -sfn "$SRC" "$DEST"
  echo "已链接到官方插件目录：$DEST -> $SRC"
fi

# Clean up legacy second launcher app from older versions so only the official
# Antigravity.app icon remains on the system.
if [ -e "$LEGACY_LAUNCHER_APP" ]; then
  rm -rf "$LEGACY_LAUNCHER_APP"
  echo "已移除旧版多余启动器图标：$LEGACY_LAUNCHER_APP"
fi

cat <<EOF

安装完成（单一官方入口，无需第二个启动图标）：
  • 管理位置：打开 Antigravity 左栏「插件 → 已安装 → Antigravity 中文增强」即可随时启用或停用。
  • 自动生效：插件启用状态下，每次直接打开或重启官方 Antigravity（含软件自动更新后重启），插件都会自动进入增强模式并加载界面汉化、悬浮胶囊与小红点。
  • 若当前 Antigravity 已在运行且未处于增强模式，插件会自动弹窗询问一键重启，也可在对话右上角「+ → 用量面板」点击「立即重启进入增强模式」。
EOF
