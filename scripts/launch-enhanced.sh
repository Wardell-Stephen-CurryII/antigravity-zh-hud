#!/bin/bash
# Relaunch Antigravity in enhanced mode (using its built-in
# --remote-debugging-port=0 switch on 127.0.0.1). Called automatically by the
# plugin sidecar on normal app startup, or manually from the side pane / CLI.
# Nothing in /Applications/Antigravity.app is modified.
#
#   launch-enhanced.sh          ask before restarting a running Antigravity
#   launch-enhanced.sh --busy   ask with a running-task warning
#   launch-enhanced.sh --yes    restart immediately without asking

# Ignore SIGHUP/SIGTERM/SIGINT so when spawned detached by the plugin sidecar,
# Antigravity shutting down the sidecar never aborts the relaunch mid-flight.
trap '' HUP TERM INT

APP="${ANTIGRAVITY_APP:-/Applications/Antigravity.app}"
BUNDLE_ID="com.google.antigravity"
PORTFILE="$HOME/Library/Application Support/Antigravity/DevToolsActivePort"
YES=0
BUSY=0
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    --busy) BUSY=1 ;;
  esac
done

if [ ! -d "$APP" ]; then
  osascript -e "display alert \"找不到 Antigravity\" message \"没有在 $APP 找到 Antigravity。可以用环境变量 ANTIGRAVITY_APP 指定安装位置。\"" >/dev/null 2>&1
  echo "Antigravity not found at $APP" >&2
  exit 1
fi

running() { pgrep -f "$APP/Contents/MacOS/Antigravity(\$| )" >/dev/null 2>&1; }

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
    if [ "$BUSY" = "1" ]; then
      ANSWER="$(osascript <<'OSA' 2>/dev/null
try
  display dialog "「Antigravity 中文增强」插件已启用。\n\n当前有正在运行的对话任务，重启会中断正在生成的回复（历史对话不会丢失）。你也可以先点「稍后」，等任务结束后在右侧「用量面板」一键重启。" with title "Antigravity 中文增强" buttons {"稍后", "仍要重启"} default button "稍后" with icon caution
  return button returned of result
on error
  return "稍后"
end try
OSA
)"
      [ "$ANSWER" != "仍要重启" ] && { echo "canceled"; exit 0; }
    else
      ANSWER="$(osascript <<'OSA' 2>/dev/null
try
  display dialog "「Antigravity 中文增强」插件已启用。\n\n需要自动重启一次 Antigravity（约 1~2 秒，窗口与对话记录完整保留）以加载界面汉化、悬浮用量面板与小红点。" with title "Antigravity 中文增强" buttons {"稍后", "立即重启"} default button "立即重启" with icon note
  return button returned of result
on error
  return "稍后"
end try
OSA
)"
      [ "$ANSWER" != "立即重启" ] && { echo "canceled"; exit 0; }
    fi
  fi
  osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1
  for _ in $(seq 1 150); do
    running || break
    sleep 0.2
  done
  if running; then
    osascript -e 'display alert "Antigravity 没有退出" message "请手动退出 Antigravity 后再重新打开。"' >/dev/null 2>&1
    exit 1
  fi
  sleep 0.3
fi

open -a "$APP" --args --remote-debugging-port=0
echo "Antigravity started in enhanced mode."
