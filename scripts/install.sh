#!/bin/bash
# Install antigravity-zh-hud for the current user.
#
#   ./scripts/install.sh            link this folder into ~/.gemini/config/plugins
#                                   and create "Antigravity 中文增强.app"
#   ./scripts/install.sh --copy     copy instead of symlink
#   ./scripts/install.sh --uninstall

set -e
NAME="antigravity-zh-hud"
SRC="$(cd "$(dirname "$0")/.." && pwd -P)"
PLUGINS="$HOME/.gemini/config/plugins"
DEST="$PLUGINS/$NAME"
LAUNCHER_APP="$HOME/Applications/Antigravity 中文增强.app"
APP="${ANTIGRAVITY_APP:-/Applications/Antigravity.app}"

if [ "$1" = "--uninstall" ]; then
  rm -rf "$DEST" "$LAUNCHER_APP"
  echo "已卸载：$DEST"
  echo "已删除：$LAUNCHER_APP"
  echo "（设置和日志保存在 ~/.gemini/antigravity/plugin_data/$NAME，可手动删除）"
  exit 0
fi

mkdir -p "$PLUGINS"
chmod +x "$SRC"/scripts/*.sh

if [ "$1" = "--copy" ]; then
  rm -rf "$DEST"
  mkdir -p "$DEST"
  rsync -a --exclude .git "$SRC/" "$DEST/"
  ROOT="$DEST"
  echo "已复制到 $DEST"
else
  if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
    echo "$DEST 已存在且不是软链接，请先删除或使用 --copy" >&2
    exit 1
  fi
  ln -sfn "$SRC" "$DEST"
  ROOT="$SRC"
  echo "已链接 $DEST -> $SRC"
fi

# Launcher app for enhanced mode.
mkdir -p "$HOME/Applications"
rm -rf "$LAUNCHER_APP"
TMP="$(mktemp -d)"
cat > "$TMP/launcher.applescript" <<EOF
do shell script quoted form of "$ROOT/scripts/launch-enhanced.sh" & " > /dev/null 2>&1 &"
EOF
osacompile -o "$LAUNCHER_APP" "$TMP/launcher.applescript"
rm -rf "$TMP"
if [ -f "$APP/Contents/Resources/icon.icns" ]; then
  cp "$APP/Contents/Resources/icon.icns" "$LAUNCHER_APP/Contents/Resources/applet.icns"
  touch "$LAUNCHER_APP"
fi
echo "已创建启动器：$LAUNCHER_APP"

cat <<EOF

安装完成。
  • 提示音、侧边用量面板：插件启用后立即可用（对话标题栏 + 菜单 →「用量面板」）。
  • 界面汉化、悬浮面板、小红点：打开「应用程序 → Antigravity 中文增强」，以增强模式重启 Antigravity。
EOF
