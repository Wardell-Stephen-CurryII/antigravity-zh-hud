#!/bin/bash
# Stop / PreToolUse hook entry point.
#   ./scripts/notify.sh done   (Stop)        -> task finished
#   ./scripts/notify.sh ask    (PreToolUse)  -> agent asks you a question
# Reads the hook payload (JSON) on stdin, always prints "{}" and exits 0 fast:
# hooks block the agent loop, so all slow work is pushed to the background.

KIND="${1:-done}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="${PLUGIN_DATA:-$HOME/.gemini/antigravity/plugin_data/antigravity-zh-hud}"
mkdir -p "$DATA" 2>/dev/null

INPUT="$(cat)"
echo '{}'

JQ="$(command -v jq || true)"
[ -z "$JQ" ] && [ -x /usr/bin/jq ] && JQ=/usr/bin/jq

field() { # field <jq-path> ; empty when missing
  if [ -n "$JQ" ]; then
    printf '%s' "$INPUT" | "$JQ" -r "($1) | if . == null then empty else tostring end" 2>/dev/null
  else
    # Minimal fallback for flat string/bool fields.
    local key="${1##*.}"
    printf '%s' "$INPUT" | sed -n "s/.*\"$key\"[[:space:]]*:[[:space:]]*\"\{0,1\}\([^\",}]*\).*/\1/p" | head -1
  fi
}

CONV="$(field .conversationId)"
REASON="$(field .terminationReason)"
IDLE="$(field .fullyIdle)"
INPUT_TEXT="$(field .lastUserInput)"
PAYLOAD_ROOT="$(field .rootConversationId)"

log() { echo "$(date '+%F %T') [$KIND] $*" >> "$DATA/hook.log" 2>/dev/null; }

# Keep the log small.
if [ -f "$DATA/hook.log" ] && [ "$(wc -l < "$DATA/hook.log")" -gt 400 ]; then
  tail -n 200 "$DATA/hook.log" > "$DATA/hook.log.tmp" && mv "$DATA/hook.log.tmp" "$DATA/hook.log"
fi

if [ -f "$DATA/debug" ]; then
  log "payload=$(printf '%s' "$INPUT" | head -c 1500 | tr '\n' ' ')"
  log "env: $(env | grep -E '^(ANTIGRAVITY_(CONVERSATION|ROOT_CONVERSATION|TRAJECTORY)_ID|PLUGIN_)' | tr '\n' ' ')"
fi

if [ "$KIND" = "done" ]; then
  # You stopped it yourself: no alert.
  [ "$REASON" = "USER_CANCELED" ] && { log "skip: user canceled conv=$CONV"; exit 0; }
  # Background work is still running; the agent wakes up again by itself.
  [ "$IDLE" = "false" ] && { log "skip: not fully idle conv=$CONV"; exit 0; }
fi

# Only alert for top-level conversations, not subagents.
ROOT="${PAYLOAD_ROOT:-${ANTIGRAVITY_ROOT_CONVERSATION_ID:-}}"
if [ -n "$ROOT" ] && [ -n "$CONV" ] && [ "$ROOT" != "$CONV" ]; then
  log "skip: subagent conv=$CONV root=$ROOT"
  exit 0
fi

log "alert conv=$CONV reason=$REASON"
nohup "$HERE/alert.sh" "$KIND" "$CONV" "$INPUT_TEXT" "$REASON" >/dev/null 2>&1 &
exit 0
