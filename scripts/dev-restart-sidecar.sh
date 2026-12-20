#!/bin/bash
# Development helper: restart the plugin's sidecar process (the language
# server starts it again by itself because of restart_policy "always").
PIDS=$(lsof -d cwd -Fpn 2>/dev/null | awk '/^p/{p=substr($0,2)} /^n/ && /(antigravity-zh-hud|plugin-antigravity)\/sidecars\/hud$/{print p}' | sort -u)
if [ -z "$PIDS" ]; then
  echo "sidecar process not found"
  exit 1
fi
echo "restarting sidecar: $PIDS"
kill $PIDS
