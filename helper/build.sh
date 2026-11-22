#!/bin/bash
# 从源码构建并组装「Muyu 助手.app」
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="${1:-$ROOT/dist/Muyu 助手.app}"

echo "编译 Swift…"
cd "$HERE"
xcrun --sdk macosx swiftc -O main.swift -o MuyuHelper -framework Cocoa

echo "组装 $OUT"
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp MuyuHelper "$OUT/Contents/MacOS/MuyuHelper"
cp "$HERE/Info.plist" "$OUT/Contents/Info.plist"
cp "$ROOT/patch.py" "$OUT/Contents/Resources/patch.py"
cp "$ROOT/provider/translation-provider.js" "$OUT/Contents/Resources/translation-provider.js"
cp -R "$HERE/ui" "$OUT/Contents/Resources/ui"

codesign --force --deep --sign - "$OUT" 2>/dev/null || true
echo "完成：$OUT"
