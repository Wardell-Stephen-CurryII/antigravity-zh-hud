#!/bin/bash
# Build a clean, standalone distribution zip of antigravity-zh-hud
# with zero git history, zero git/GitHub account references, and zero OS
# extended attributes / UID metadata.
#
# Output: dist/antigravity-zh-hud-v<version>.zip

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
NAME="antigravity-zh-hud"
VERSION="$(jq -r '.version // "0.1.0"' "$ROOT/plugin.json")"
OUT_DIR="$ROOT/dist"
OUT_ZIP="$OUT_DIR/${NAME}-v${VERSION}.zip"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
PKG="$STAGE/$NAME"
mkdir -p "$PKG"

# 1. Copy only runtime & installer files (exclude .git, dev/, dist/, .DS_Store).
mkdir -p "$PKG/assets/sounds" "$PKG/i18n" "$PKG/scripts" "$PKG/sidecars/hud/lib" "$PKG/sidecars/hud/web"

cp "$ROOT/hooks.json" "$ROOT/config.default.json" "$PKG/"
cp "$ROOT/assets/logo.svg" "$PKG/assets/"
cp "$ROOT/assets/sounds/task-done.wav" "$ROOT/assets/sounds/need-input.wav" "$PKG/assets/sounds/"
cp "$ROOT/i18n/zh-CN.json" "$PKG/i18n/"
cp "$ROOT/scripts/install.sh" "$ROOT/scripts/launch-enhanced.sh" "$ROOT/scripts/notify.sh" "$ROOT/scripts/alert.sh" "$PKG/scripts/"
chmod 0755 "$PKG"/scripts/*.sh

cp "$ROOT/sidecars/hud/sidecar.json" "$ROOT/sidecars/hud/package.json" "$ROOT/sidecars/hud/main.mjs" "$PKG/sidecars/hud/"
cp "$ROOT/sidecars/hud/lib/cdp.mjs" "$ROOT/sidecars/hud/lib/ls.mjs" "$PKG/sidecars/hud/lib/"
cp "$ROOT/sidecars/hud/web/card.js" "$ROOT/sidecars/hud/web/hud.js" "$ROOT/sidecars/hud/web/i18n.js" \
   "$ROOT/sidecars/hud/web/pane.html" "$ROOT/sidecars/hud/web/pane.css" "$ROOT/sidecars/hud/web/pane.js" \
   "$PKG/sidecars/hud/web/"

# 2. Write sanitized plugin.json (strip author / homepage / repository).
jq 'del(.author, .homepage, .repository)' "$ROOT/plugin.json" > "$PKG/plugin.json"

# 3. Write sanitized LICENSE (no personal name or GitHub handle).
cat > "$PKG/LICENSE" <<'EOF'
MIT License

Copyright (c) 2026 antigravity-zh-hud contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
EOF

# 4. Write sanitized README.md (replace git clone URL with unzip instructions).
python3 - "$ROOT/README.md" "$PKG/README.md" <<'PY'
import re, sys
src, dst = sys.argv[1], sys.argv[2]
text = open(src, "r", encoding="utf-8").read()
text = re.sub(
    r"git clone https?://[^\n]+\ncd antigravity-zh-hud\n\./scripts/install\.sh",
    "# 解压插件包后进入目录安装（--copy 会把文件复制到插件目录，解压包即可随意移动或删除）\ncd antigravity-zh-hud\n./scripts/install.sh --copy",
    text,
)
# Defensive strip for any remaining github.com account URLs
text = re.sub(r"https?://github\.com/[^\s)\]]+", "", text)
open(dst, "w", encoding="utf-8").write(text)
PY

# 5. Strip macOS extended attributes and create zip without extra uid/gid fields (-X).
xattr -cr "$PKG" 2>/dev/null || true
find "$PKG" -name '.DS_Store' -delete

mkdir -p "$OUT_DIR"
rm -f "$OUT_ZIP"
(
  cd "$STAGE"
  COPYFILE_DISABLE=1 zip -r -X -q "$OUT_ZIP" "$NAME"
)

echo "Built package: $OUT_ZIP"
