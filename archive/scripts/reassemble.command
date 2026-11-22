#!/bin/bash
# 双击运行：把下载的分片合并成完整 DMG 并校验
cd "$HOME/Downloads" || exit 1
BASE="Muyu_2.0.3_arm64.dmg"
EXPECT="e43fc9eea637679879765fbe9a3dd3576fc005d0e4c0132f581ba54ba85b464b"

shopt -s nullglob
PARTS=( ${BASE}.part-* )
if [ ${#PARTS[@]} -eq 0 ]; then
  echo "没找到分片。请把 ${BASE}.part-aa / -ab / -ac 放到 ~/Downloads"
  read -n 1; exit 1
fi

echo "合并 ${#PARTS[@]} 个分片…"
cat "${PARTS[@]}" > "$BASE"

GOT=$(shasum -a 256 "$BASE" | awk '{print $1}')
echo "SHA256: $GOT"
if [ "$GOT" = "$EXPECT" ]; then
  echo "✅ 校验通过，正在打开 DMG…"
  open "$BASE"
else
  echo "❌ 校验失败，请重新下载分片"
fi
read -n 1
