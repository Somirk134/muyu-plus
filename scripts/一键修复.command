#!/bin/bash
cd "$(dirname "$0")"
echo "正在修复 Muyu..."
python3 patch.py
echo
echo "正在重启 Muyu..."
osascript -e 'quit app "Muyu"' 2>/dev/null
sleep 3
osascript -e 'tell application "Finder" to open POSIX file "/Applications/Muyu.app"'
echo "完成。按任意键关闭。"
read -n 1
