#!/bin/bash
# 归档一个 Muyu 安装包到 Gitee Releases（支持断点续传）
#
# 用法： GITEE_TOKEN=xxx ./scripts/archive-muyu.sh <安装包路径> <版本号> [说明|@说明文件]
# 环境变量： PART_MB=20  分片大小（默认 20MB，弱网更稳）
#
# 特点：
#   - 已上传的分片自动跳过（断点续传）
#   - 每片独立重试，单片失败不影响其它片
#   - 上传完逐片校验 Content-Length
#   - 全部成功后才更新 versions.json
set -uo pipefail

FILE="${1:?安装包路径}"
VER="${2:?版本号}"
NOTE="${3:-}"
PART_MB="${PART_MB:-20}"
TOKEN="${GITEE_TOKEN:?请设置 GITEE_TOKEN}"
OWNER="lancemorii-git"; REPO="${ARCHIVE_REPO:-muyu-archive}"
API="https://gitee.com/api/v5/repos/$OWNER/$REPO"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 说明支持 @文件
if [ "${NOTE#@}" != "$NOTE" ]; then
  NF="${NOTE#@}"; [ -f "$NF" ] && NOTE=$(cat "$NF")
fi

[ -f "$FILE" ] || { echo "找不到 $FILE"; exit 1; }
SIZE=$(stat -f%z "$FILE")
SHA=$(shasum -a 256 "$FILE" | awk '{print $1}')
BASE=$(basename "$FILE")
TAG="muyu-v$VER"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "== $BASE  $VER  ${SIZE} 字节"
echo "   sha256=$SHA"
echo "   repo=$OWNER/$REPO  tag=$TAG  分片=${PART_MB}MB"

echo "== 查找/创建 Release"
RESP=$(curl -s --max-time 30 "$API/releases/tags/$TAG?access_token=$TOKEN")
RID=$(echo "$RESP" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('id','') if isinstance(d,dict) else '')" 2>/dev/null)
if [ -z "$RID" ]; then
  BODY="Muyu 官方安装包归档 · ${VER}（arm64）

- 文件：${BASE}
- 大小：${SIZE} 字节
- SHA256：${SHA}
- 分片：每片 ${PART_MB}MB
- 归档日期：$(date +%F)
${NOTE:+- 更新内容：
${NOTE}}

下载全部分片后：
  cat ${BASE}.part-* > ${BASE}
  shasum -a 256 ${BASE}"
  JSON=$(python3 - "$TOKEN" "$TAG" "$VER" "$BODY" <<'PY'
import json,sys
print(json.dumps({"access_token":sys.argv[1],"tag_name":sys.argv[2],"name":f"Muyu {sys.argv[3]}","body":sys.argv[4],"target_commitish":"master"},ensure_ascii=False))
PY
)
  RESP=$(curl -s --max-time 60 -X POST "$API/releases" -H "Content-Type: application/json" -d "$JSON")
  RID=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
  [ -z "$RID" ] && { echo "创建 Release 失败：$(echo "$RESP" | head -c 200)"; exit 1; }
  echo "   已创建 id=$RID"
else
  echo "   已存在 id=${RID}，继续上传缺失分片"
fi

echo "== 分片"
split -b "${PART_MB}m" -a 2 "$FILE" "$TMP/${BASE}.part-"
PARTS=( "$TMP/${BASE}.part-"* )
echo "   共 ${#PARTS[@]} 片"

echo "== 上传（已存在自动跳过）"
EXISTING=$(curl -s --max-time 30 "$API/releases/$RID?access_token=$TOKEN" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('\n'.join(a.get('name','') for a in d.get('assets',[])))" 2>/dev/null)

FAILED=0
for f in "${PARTS[@]}"; do
  name=$(basename "$f")
  if echo "$EXISTING" | grep -qx "$name"; then
    echo "   $name 已存在，跳过"
    continue
  fi
  ok=0
  for attempt in 1 2 3 4 5 6; do
    code=$(curl -s --max-time 900 --http1.1 -H "Expect:" --limit-rate 3m \
      -X POST "$API/releases/$RID/attach_files" \
      -F "access_token=$TOKEN" -F "file=@$f" -o /dev/null -w "%{http_code}")
    if [ "$code" = "201" ]; then ok=1; break; fi
    sleep 5
  done
  if [ "$ok" = "1" ]; then echo "   $name  OK"; else echo "   $name  失败(最后状态 $code)"; FAILED=1; fi
done

if [ "$FAILED" = "1" ]; then
  echo "== 有分片失败，versions.json 未更新。重新运行本脚本会从缺失处分片继续。"
  exit 1
fi

echo "== 校验大小"
RID_JSON=$(curl -s --max-time 30 "$API/releases/$RID?access_token=$TOKEN")
BAD=0
for f in "${PARTS[@]}"; do
  name=$(basename "$f")
  local_size=$(stat -f%z "$f")
  remote_size=$(curl -sIL --max-time 30 "https://gitee.com/$OWNER/$REPO/releases/download/$TAG/$name" | grep -i "^content-length" | tail -1 | tr -d '\r' | awk '{print $2}')
  if [ "$local_size" != "$remote_size" ]; then echo "   $name 大小不符 local=$local_size remote=$remote_size"; BAD=1; fi
done
[ "$BAD" = "1" ] && { echo "== 校验失败，versions.json 未更新"; exit 1; }
echo "   全部一致"

echo "== 更新 versions.json"
python3 - "$ROOT/versions.json" "$VER" "$BASE" "$SIZE" "$SHA" "$TAG" "$NOTE" "$PART_MB" "$REPO" <<'PY'
import json,sys,datetime,os
path,ver,fname,size,sha,tag,note,pm,repo = sys.argv[1:10]
d=json.load(open(path))
part=int(pm)*1024*1024
d["versions"]=[v for v in d["versions"] if v["version"]!=ver]
d["versions"].append({
  "version":ver,"arch":"arm64","date":datetime.date.today().isoformat(),
  "file":fname,"size":int(size),"sha256":sha,
  "parts":(int(size)+part-1)//part,"part_size":part,
  "repo":repo,"tag":tag,
  "release":f"https://gitee.com/lancemorii-git/{repo}/releases/tag/{tag}",
  "notes":note})
d["versions"].sort(key=lambda x:[int(p) for p in x["version"].split(".")], reverse=True)
d["updated"]=datetime.date.today().isoformat()
json.dump(d,open(path,"w"),ensure_ascii=False,indent=2)
print("   已更新", path)
PY

cd "$ROOT"
git add versions.json
git -c user.name="muyu-archive" -c user.email="archive@local" commit -q -m "archive: Muyu $VER" || true
git -c http.proxy= -c https.proxy= push -q origin master || echo "（推送失败，稍后手动推）"
echo "== 完成：https://gitee.com/$OWNER/$REPO/releases/tag/$TAG"
