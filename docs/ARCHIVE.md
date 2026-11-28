# 历史版本归档方案

Muyu 官方只保留最新版安装包，旧版一旦更新就从服务器消失。
本仓库负责把每个版本**保存下来**，方便随时回退。

## 仓库分流

Gitee 每个仓库的**附件总配额是 1GB**。当前分布：

| 仓库 | 存什么 | 已用 |
|---|---|---|
| `muyu-plus` | 2.0.3 / 2.0.4 / 2.0.5 | ~863 MB |
| `muyu-archive` | 2.0.6 及以后 | 248 MB |

`versions.json` 里每个版本带 `repo` 字段，App 下载时按它拼接地址。

## 设计

```
Gitee Releases
├── muyu-v2.0.3      ← Muyu 2.0.3 安装包（3 个分片）
├── muyu-v2.0.4      ← 以后的版本
└── ...
+ versions.json      ← 所有版本的清单（版本号/大小/SHA256/下载链接）
```

**为什么一个版本一个 Release**
- Release 有独立标签页，链接稳定，可以长期引用
- 附件不受仓库 500MB 限制
- 每个版本的说明、校验值单独存放，不会互相覆盖

**为什么要分片**
Gitee 单次上传大文件很容易在 80MB 左右断连（实测 243MB 直传必然失败）。
按 **40MB** 切片、每片带重试上传，成功率稳定。
用户下载全部分片后运行 `scripts/reassemble.command` 合并即可。

## 清单格式（versions.json）

```json
{
  "schema": 1,
  "versions": [
    {
      "version": "2.0.3",
      "arch": "arm64",
      "date": "2026-11-21",
      "file": "Muyu_2.0.3_arm64.dmg",
      "size": 254973262,
      "sha256": "e43fc9ee…",
      "parts": 3,
      "part_size": 41943040,
      "tag": "muyu-v2.0.3",
      "release": "https://gitee.com/…/releases/tag/muyu-v2.0.3"
    }
  ]
}
```

## 说明文字怎么写

`notes` 字段写**这一版的功能变更**，不是内部术语。推荐格式：

```
新增：内置浏览器隐私模式（关闭时删除/保留登录/每标签页独立）
新增：手机端连接状态页
改进：语音输入错误提示
修复：xxx
```

可以直接传文件：

```bash
GITEE_TOKEN=xxx ./scripts/archive-muyu.sh 包.zip 2.0.6 @notes-2.0.6.txt
```

## 新增一个版本

```bash
# 默认 20MB 分片，传到 muyu-archive 仓库
GITEE_TOKEN=xxx ./scripts/archive-muyu.sh ~/Downloads/Muyu_2.0.8_arm64.zip 2.0.8 "更新说明"

# 自定义分片大小 / 目标仓库
PART_MB=40 ARCHIVE_REPO=muyu-plus GITEE_TOKEN=xxx ./scripts/archive-muyu.sh ...
```

脚本会：算哈希 → 分片 → 建 Release（已存在则复用）→ 跳过已上传分片 →
逐片重试上传 → 校验每片大小 → 全部通过后才更新 `versions.json`。

脚本会自动：算哈希 → 分片 → 建 Release → 上传 → 更新 versions.json → 提交。

## 用户怎么用

1. 打开对应版本的 Release 页
2. 下载全部 `Muyu_x.y.z_arm64.dmg.part-aa` / `-ab` / `-ac`
3. 全部放进 `~/Downloads`
4. 双击 `scripts/reassemble.command`（或手动 `cat` 合并）
5. 脚本会校验 SHA256，通过后自动打开 DMG

## 找旧版本

`versions.json` 是权威清单，按版本号倒序排列。
也可以在 Releases 页按标签筛选（`muyu-v` 前缀）。

## 从哪一版开始

**2.0.3** 是第一个归档版本（2026-11-22 归档），**2.0.4** 于 2026-11-23 追加。
之前的历史版本（2.0.1 等）官方已下架，本仓库无法补齐。
