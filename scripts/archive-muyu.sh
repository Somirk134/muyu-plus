#!/bin/bash
# 归档一个 Muyu 安装包到 Gitee Releases
#
# 用法： GITEE_TOKEN=xxx ./scripts/archive-muyu.sh <安装包路径> <版本号> [说明]
# 例：   GITEE_TOKEN=xxx ./scripts/archive-muyu.sh ~/Downloads/Muyu_2.0.4_arm64.dmg 2.0.4 "修复翻译"
#
# 做的事：
#   1. 计算 size / sha256
#   2. 按 40MB 分片（Gitee 大文件上传容易断，分片更稳）
#   3. 建 Release  tag = muyu-v<版本>
#   4. 逐片上传（带重试）
#   5. 更新 versions.json 并提交
set -euo pipefail

FILE="${1:?安装包路径}"
VER="${2:?版本号}"
NOTE="${3:-}"
# 如果第三个参数以 @ 开头，视为说明文件路径
if [ "${NOTE#@}" != "$NOTE" ]; then
  NOTEFILE="${NOTE#@}"
  [ -f "$NOTEFILE" ] && NOTE=$(cat "$NOTEFILE")
fi
TOKEN="${GITEE_TOKEN:?请设置 GITEE_TOKEN}"
OWNER="lancemorii-git"; REPO="muyu-plus"
API="https://gitee.com/api/v5/repos/$OWNER/$REPO"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

[ -f "$FILE" ] || { echo "找不到 $FILE"; exit 1; }

SIZE=$(stat -f%z "$FILE")
SHA=$(shasum -a 256 "$FILE" | awk '{print $1}')
BASE=$(basename "$FILE")
TAG="muyu-v$VER"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "== $BASE  $VER  $(numfmt --to=iec $SIZE 2>/dev/null || echo $SIZE bytes)"
echo "   sha256=$SHA"

echo "== 分片（90MB）"
split -b 40m -a 2 "$FILE" "$TMP/${BASE}.part-"

echo "== 创建 Release $TAG"
BODY="Muyu 官方安装包归档 · ${VER}

- 版本：${VER}
- 文件：${BASE}
- 大小：${SIZE} 字节
- SHA256：${SHA}
- 归档日期：$(date +%F)
${NOTE:+- 更新内容：
${NOTE}}

文件按 40MB 分片，下载全部 part 后运行 scripts/reassemble.command 合并校验。"
JSON=$(python3 - "$TOKEN" "$TAG" "$VER" "$BODY" <<'PY'
import json,sys
print(json.dumps({"access_token":sys.argv[1],"tag_name":sys.argv[2],
                  "name":f"Muyu {sys.argv[3]}","body":sys.argv[4],
                  "target_commitish":"master"}, ensure_ascii=False))
PY
)
RESP=$(curl -s -X POST "$API/releases" -H "Content-Type: application/json" -d "$JSON")
RID=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))")
if [ -z "$RID" ]; then echo "创建 Release 失败："; echo "$RESP" | head -c 300; exit 1; fi

echo "== 上传分片"
for f in "$TMP/${BASE}.part-"*; do
  echo "   $(basename "$f")"
  curl -s --max-time 1800 --http1.1 -H "Expect:" --retry 5 --retry-delay 3 --retry-all-errors \
    -X POST "$API/releases/$RID/attach_files" \
    -F "access_token=$TOKEN" -F "file=@$f" -o /dev/null -w "   HTTP:%{http_code} %{size_upload}B %{time_total}s\n"
done

echo "== 更新 versions.json"
python3 - "$ROOT/versions.json" "$VER" "$BASE" "$SIZE" "$SHA" "$TAG" "$NOTE" <<'PY'
import json,sys,datetime
path,ver,fname,size,sha,tag,note = sys.argv[1:8]
d=json.load(open(path))
parts=len([1])  # 占位，下面按 90MB 重算
part_size=40*1024*1024
d["versions"]=[v for v in d["versions"] if v["version"]!=ver]
d["versions"].append({
  "version":ver,"arch":"arm64","date":datetime.date.today().isoformat(),
  "file":fname,"size":int(size),"sha256":sha,
  "parts":(int(size)+part_size-1)//part_size,"part_size":part_size,
  "tag":tag,
  "release":f"https://gitee.com/lancemorii-git/muyu-plus/releases/tag/{tag}",
  "notes":note})
d["versions"].sort(key=lambda x:[int(p) for p in x["version"].split(".")], reverse=True)
d["updated"]=datetime.date.today().isoformat()
json.dump(d,open(path,"w"),ensure_ascii=False,indent=2)
print("   已写入", path)
PY

cd "$ROOT"
git add versions.json
git -c user.name="muyu-archive" -c user.email="archive@local" commit -q -m "archive: Muyu $VER" || true
git push -q origin master || echo "（推送失败，可稍后手动推）"
echo "== 完成：https://gitee.com/$OWNER/$REPO/releases/tag/$TAG"
