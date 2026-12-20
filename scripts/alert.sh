#!/bin/bash
# alert.sh <kind> <conversationId> <text> [reason]
#   kind: done (task finished) | ask (agent is waiting for you)
# Plays the sound for <kind> unless the Mac is muted, shows a banner when
# Antigravity is not the frontmost app, and records the event so the HUD can
# show a red dot. Used by notify.sh (hooks) and by the sidecar.

KIND="${1:-done}"
CONV="${2:-}"
TEXT="${3:-}"
REASON="${4:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$HERE/.." && pwd)"
DATA="${PLUGIN_DATA:-$HOME/.gemini/antigravity/plugin_data/antigravity-zh-hud}"
mkdir -p "$DATA" 2>/dev/null

JQ="$(command -v jq || true)"
[ -z "$JQ" ] && [ -x /usr/bin/jq ] && JQ=/usr/bin/jq

now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time()*1000'; }
NOW="$(now_ms)"

# ---- de-duplicate: same kind + conversation within 3 s -------------------
LAST="$DATA/last_${KIND}"
if [ -f "$LAST" ]; then
  read -r LCONV LTS < "$LAST"
  if [ "$LCONV" = "${CONV:-none}" ] && [ -n "$LTS" ] && [ $((NOW - LTS)) -lt 3000 ]; then
    exit 0
  fi
fi
echo "${CONV:-none} $NOW" > "$LAST"

# ---- config ----------------------------------------------------------------
cfg() { # cfg <jq-path> <default>
  local v=""
  if [ -n "$JQ" ]; then
    [ -f "$DATA/config.json" ] && v="$("$JQ" -r "($1) | if . == null then empty else tostring end" "$DATA/config.json" 2>/dev/null)"
    [ -z "$v" ] && [ -f "$ROOT_DIR/config.default.json" ] && v="$("$JQ" -r "($1) | if . == null then empty else tostring end" "$ROOT_DIR/config.default.json" 2>/dev/null)"
  fi
  [ -z "$v" ] && v="$2"
  printf '%s' "$v"
}

ENABLED="$(cfg '.enabled' true)"
[ "$ENABLED" = "false" ] && exit 0

# ---- record the event for the HUD (red dot) ---------------------------------
json_escape() { printf '%s' "$1" | head -c 300 | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n\r\t' '   '; }
printf '{"ts":%s,"kind":"%s","conv":"%s","reason":"%s","text":"%s"}\n' \
  "$NOW" "$KIND" "$(json_escape "$CONV")" "$(json_escape "$REASON")" "$(json_escape "$TEXT")" >> "$DATA/events.jsonl"
if [ "$(wc -l < "$DATA/events.jsonl")" -gt 500 ]; then
  tail -n 200 "$DATA/events.jsonl" > "$DATA/events.jsonl.tmp" && mv "$DATA/events.jsonl.tmp" "$DATA/events.jsonl"
fi

# ---- sound (skipped when the Mac is muted) ------------------------------------
if [ "$KIND" = "ask" ]; then
  SOUND="$(cfg '.sound.ask' /System/Library/Sounds/Ping.aiff)"
else
  SOUND="$(cfg '.sound.done' /System/Library/Sounds/Glass.aiff)"
fi
VOLUME="$(cfg '.sound.volume' 1)"
case "$SOUND" in
  /*) ;;
  "") ;;
  *) SOUND="$ROOT_DIR/$SOUND" ;;
esac

MUTED="$(osascript -e 'output muted of (get volume settings)' 2>/dev/null)"
OUTVOL="$(osascript -e 'output volume of (get volume settings)' 2>/dev/null)"
if [ "$MUTED" != "true" ] && [ "$OUTVOL" != "0" ] && [ -n "$SOUND" ] && [ -f "$SOUND" ]; then
  afplay -v "$VOLUME" "$SOUND" >/dev/null 2>&1 &
fi

# ---- banner: only when Antigravity is not in front (configurable) ------------
BANNER="$(cfg '.banner' background)"
SHOW=0
case "$BANNER" in
  always) SHOW=1 ;;
  never) SHOW=0 ;;
  *)
    FRONT="$(lsappinfo info -only bundleid "$(lsappinfo front 2>/dev/null)" 2>/dev/null)"
    case "$FRONT" in
      *com.google.antigravity*) SHOW=0 ;;
      *) SHOW=1 ;;
    esac
    ;;
esac

if [ "$SHOW" = "1" ]; then
  if [ "$KIND" = "ask" ]; then
    SUB="Agent 正在等你回复"
  else
    SUB="任务已结束"
  fi
  BODY="$(printf '%s' "$TEXT" | tr '\n\r\t' '   ' | cut -c1-90)"
  [ -z "$BODY" ] && BODY="点击回到 Antigravity 查看"
  esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
  osascript -e "display notification \"$(esc "$BODY")\" with title \"Antigravity\" subtitle \"$(esc "$SUB")\"" >/dev/null 2>&1
fi

wait
exit 0
