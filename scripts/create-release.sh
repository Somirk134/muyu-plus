#!/bin/bash
# 用 Gitee API 创建 Release 并上传附件
# 前提：在 https://gitee.com/profile/personal_access_tokens 生成 token（勾选 projects 权限）
# 用法：GITEE_TOKEN=xxxx ./scripts/create-release.sh v1.0
set -euo pipefail
TOKEN="${GITEE_TOKEN:?请设置 GITEE_TOKEN 环境变量}"
TAG="${1:-v1.0}"
OWNER="lancemorii-git"
REPO="muyu-plus"
API="https://gitee.com/api/v5/repos/$OWNER/$REPO"

# 1) 创建 release
echo "创建 Release $TAG ..."
RESP=$(curl -s -X POST "$API/releases" \
  -d "access_token=$TOKEN" \
  -d "tag_name=$TAG" \
  -d "name=Muyu 助手 $TAG" \
  -d "body=Muyu 本地增强工具：Pro 解锁 + 翻译接管。下载附件后解压，拖到 /Applications 打开即可。" \
  -d "target_commitish=master")
echo "$RESP" | head -c 400; echo

ID=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null || true)
[ -z "$ID" ] && { echo "创建失败（可能 tag 已存在），跳过附件上传"; exit 1; }

# 2) 上传附件
for f in dist/*.zip; do
  echo "上传 $f ..."
  curl -s -X POST "$API/releases/$ID/attach_files" \
    -F "access_token=$TOKEN" \
    -F "file=@$f" | head -c 300; echo
done
echo "完成：https://gitee.com/$OWNER/$REPO/releases/tag/$TAG"
