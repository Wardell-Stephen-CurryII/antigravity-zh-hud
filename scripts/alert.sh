#!/bin/bash
# alert.sh <kind> <conversationId> <text> [reason]
#   kind: done (task finished) | ask (agent is waiting for you)
# Plays the sound for <kind> unless the Mac is muted, and records the event
# (including macOS frontmost state) so the HUD sidecar can show a red dot, Dock
# badge, and official Antigravity native notification. Used by notify.sh (hooks)
# and by the sidecar.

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

# ---- banner condition: check whether Antigravity is frontmost right now ------
OS_FRONT=0
FRONT="$(lsappinfo info -only bundleid "$(lsappinfo front 2>/dev/null)" 2>/dev/null)"
case "$FRONT" in
  *com.google.antigravity*) OS_FRONT=1 ;;
esac

BANNER="$(cfg '.banner' background)"
SHOW=0
case "$BANNER" in
  always) SHOW=1 ;;
  never) SHOW=0 ;;
  *)
    if [ "$OS_FRONT" = "0" ]; then
      SHOW=1
    else
      SHOW=0
    fi
    ;;
esac

# ---- record the event for the HUD (red dot, Dock badge & native banner) ------
json_escape() { printf '%s' "$1" | head -c 300 | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n\r\t' '   '; }
printf '{"ts":%s,"kind":"%s","conv":"%s","reason":"%s","banner":%s,"osFront":%s,"text":"%s"}\n' \
  "$NOW" "$KIND" "$(json_escape "$CONV")" "$(json_escape "$REASON")" "$SHOW" "$OS_FRONT" "$(json_escape "$TEXT")" >> "$DATA/events.jsonl"
if [ "$(wc -l < "$DATA/events.jsonl")" -gt 500 ]; then
  tail -n 200 "$DATA/events.jsonl" > "$DATA/events.jsonl.tmp" && mv "$DATA/events.jsonl.tmp" "$DATA/events.jsonl"
fi

# ---- sound (skipped when sound is disabled or the Mac is muted) --------------
if [ "$ENABLED" != "false" ]; then
  if [ "$KIND" = "ask" ]; then
    SOUND="$(cfg '.sound.ask' assets/sounds/need-input.wav)"
  else
    SOUND="$(cfg '.sound.done' assets/sounds/task-done.wav)"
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
fi

# Native banners are delivered exclusively by the HUD sidecar via
# window.nativeNotifications.send (com.google.antigravity, with click-to-jump).

wait
exit 0
