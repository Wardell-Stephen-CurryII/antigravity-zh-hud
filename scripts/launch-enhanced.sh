#!/bin/bash
# Start Antigravity in "enhanced mode": the app is launched with its built-in
# --remote-debugging-port switch (port 0 = a random free port, listening on
# 127.0.0.1 only). The plugin's sidecar then injects the Chinese UI
# translation, the floating usage HUD and the red dots into the app windows.
# Nothing in the app bundle is modified; start Antigravity normally to turn
# enhanced mode off again.
#
#   launch-enhanced.sh          ask before restarting a running Antigravity
#   launch-enhanced.sh --yes    restart without asking

APP="${ANTIGRAVITY_APP:-/Applications/Antigravity.app}"
BUNDLE_ID="com.google.antigravity"
PORTFILE="$HOME/Library/Application Support/Antigravity/DevToolsActivePort"
YES=0
[ "$1" = "--yes" ] && YES=1

if [ ! -d "$APP" ]; then
  osascript -e "display alert \"找不到 Antigravity\" message \"没有在 $APP 找到 Antigravity。可以用环境变量 ANTIGRAVITY_APP 指定安装位置。\"" >/dev/null 2>&1
  echo "Antigravity not found at $APP" >&2
  exit 1
fi

running() { pgrep -f "$APP/Contents/MacOS/Antigravity" >/dev/null 2>&1; }

port_alive() {
  [ -f "$PORTFILE" ] || return 1
  local port
  port="$(head -1 "$PORTFILE" 2>/dev/null)"
  [ -n "$port" ] && curl -s -m 1 "http://127.0.0.1:$port/json/version" >/dev/null 2>&1
}

if running; then
  if port_alive; then
    echo "Antigravity is already running in enhanced mode."
    open -a "$APP"
    exit 0
  fi
  if [ "$YES" != "1" ]; then
    ANSWER="$(osascript <<'OSA' 2>/dev/null
try
  display dialog "要进入增强模式（界面汉化 + 悬浮用量面板 + 小红点），需要重启 Antigravity。\n\n正在运行的任务会被中断，对话记录不会丢失。现在重启吗？" with title "Antigravity 中文增强" buttons {"取消", "重启"} default button "重启" with icon note
  return button returned of result
on error
  return "取消"
end try
OSA
)"
    [ "$ANSWER" != "重启" ] && { echo "canceled"; exit 0; }
  fi
  osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1
  for _ in $(seq 1 60); do
    running || break
    sleep 0.5
  done
  if running; then
    osascript -e 'display alert "Antigravity 没有退出" message "请手动退出 Antigravity 后再试一次。"' >/dev/null 2>&1
    exit 1
  fi
  sleep 1
fi

open -a "$APP" --args --remote-debugging-port=0
echo "Antigravity started in enhanced mode."
