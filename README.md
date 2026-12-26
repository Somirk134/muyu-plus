# muyu-plus

Muyu（macOS）本地增强工具：**Pro 解锁 + 翻译接管 + 一键修复**，带菜单栏 App。

![面板](docs/images/panel.png)

> 适配 Muyu **2.0.4**（同时兼容 2.0.1 / 2.0.3）。按内容特征定位文件、按正则匹配锚点。
> 默认会自动修复：Muyu 小版本更新后助手启动 / Muyu 重启即可，不必再点「一键修复」。

---

## 它做什么

| 功能 | 说明 |
|---|---|
| **Pro 解锁** | 把渲染层的 4 处门禁判定改为恒真：账号可用判定、Pro 判定、入口守卫、侧栏徽章 |
| **翻译接管** | 拦截 `/api/v1/translations`，可改走任意 OpenAI 兼容接口 |
| **屏蔽上报** | `/api/v1/ip-report` 按真实出口 IP 原样上报；`/api/v1/suggestions` 照常请求但对话换成无害占位；主进程 `telemetry:track` 直接短接（禁用遥测） |
| **通道策略** | `auto`：官方 Pro 有效时优先官方，失效/失败自动回落本地；也可强制官方或本地 |
| **一键修复** | 菜单栏点一下：打补丁 + 重启 Muyu（默认开启**自动修复**，Muyu 更新后无需手动点） |
| **一键恢复** | 撤销所有补丁，还原官方原版 |
| **版本检测** | 自动读取 Muyu 版本；未验证版本会在顶部显示黄色警告 |
| **应用内更新** | 从 Gitee Releases 检查新版并一键更新 |
| **可视化面板** | magpie 风格：状态 / 翻译 / 关于 三个标签页 |

**不碰**：`app.asar` 本体（改的都是 `app.asar.unpacked` 下的文件，不触发 `ElectronAsarIntegrity` 校验，也不需要重新签名）。

---

## 快速开始

### 方式一：下载 App（推荐）

1. 到 [Releases](https://gitee.com/lancemorii-git/muyu-plus/releases) 下载 `MuyuHelper-<版本>.zip`
2. 解压，把 `Muyu 助手.app` 拖到 `/Applications`
3. 双击打开 → 菜单栏出现「沐」
4. 右键（或左键）点「沐」→ **一键修复**

> 首次打开若提示"无法验证开发者"：右键 App → 打开 → 仍要打开。
> 因为 App 是本地 ad-hoc 签名，没有 Apple 公证。

### 方式二：从源码构建

```bash
git clone https://gitee.com/lancemorii-git/muyu-plus.git
cd muyu-plus
./helper/build.sh              # 生成 dist/Muyu 助手.app
open "dist/Muyu 助手.app"
```

### 方式三：只用脚本

```bash
python3 patch.py            # 打补丁（之后手动重启 Muyu）
python3 patch.py --check    # 只检查状态
python3 patch.py --revert   # 回滚
```

---

### 方式四：Windows（Muyu 2.2.0 / 2.2.2，CLI）

> Windows 下没有菜单栏 App（`helper/` 是 macOS Swift 程序）；使用 `patch-win.mjs`，只需 Node.js ≥ 18，零第三方依赖。

**可视化面板（Windows）**：直接打开桌面或开始菜单的 **Muyu Plus** 应用图标（直连 `helper/island/release/muyu-island.exe`，内嵌图标、无命令行窗口）；也可运行 `muyu-plus.cmd`（同样优先启动 `muyu-island.exe`，找不到 exe 时回退旧网页面板），或：

```powershell
node helper\windows\server.mjs --open   # 旧网页面板
node helper\windows\server.mjs          # 只起助手服务（灵动岛 exe 会自动连接 127.0.0.1:47831）
```

**灵动岛（Muyu Plus）**：Tauri 2 顶部悬浮胶囊，五个页面：

- **概览**：Muyu 版本/进程状态、补丁 7 项点阵、账号解锁状态、一键解锁 / 一键恢复 / 自动修复、重启 Muyu、测试连接
- **翻译**：真实流式翻译（走当前翻译通道配置），支持复制外文后胶囊提示「翻译刚复制的内容？」
- **服务**：翻译通道配置（Base URL / API Key / 模型 / 模式 auto·official·local / 启用），DeepSeek / Ollama / 自定义预设，保存、草稿测试连接、打开配置目录/日志
- **日志**：集中展示最近 100 条翻译与测试调用，支持全部/成功/失败筛选、点击复制、一键清空、打开日志文件
- **设置**：分「界面」与「系统」两组——「界面」为深/浅色、悬浮/刘海、贴边隐藏（一直 / 挡住窗口时 / 从不）、左中右、悬停展开、剪贴板提示、全屏隐藏、跟随鼠标、减少动画；「系统」为开机自动启动（同步任务管理器状态）、静默启动、启动时拉起 Muyu、退出时停止后台服务、全局唤出快捷键（`Alt+Space` / `Ctrl+Alt+M` / `Ctrl+Shift+M`）、打开启动项设置、创建/修复快捷方式、重启后台服务

源码在 `helper/island/`（前端 `npm run build`，Tauri exe 用现有工具链编译到 `helper/island/release/`）。
灵动岛通过本机助手服务（`http://127.0.0.1:47831`，仅监听本机）读写状态；直接双击 exe 时若服务未运行会自动在后台拉起 node 服务。
旧网页面板（状态 / 翻译 / 版本 / 关于）仍保留在 `helper/ui/`，`node helper\windows\server.mjs --open` 可打开。

**命令行方式**：

```powershell
cd muyu-plus
node patch-win.mjs                    # 打补丁（Pro 解锁 + 翻译接管 + 屏蔽上报），并安装翻译网关到 ~/.muyu/
node patch-win.mjs --check            # 只检查状态
node patch-win.mjs --revert           # 回滚
node patch-win.mjs --app "D:\muyu"    # 手动指定安装目录（默认会找 D:\muyu 等常见位置）
node scripts\selftest-win.mjs         # 自检：用 mock 网关实测上报屏蔽/翻译/遥测/面板（只读）
```

- 改的是 `resources/app.asar.unpacked` 下的渲染层文件，以及 `resources/app.asar` 内的
  `out/main/chunks/packed-backend-startup-*.js`（会重打包 asar，并更新 header / offset / integrity）。
- 备份在 `backup/<版本>-win32/`：`app.asar.orig`、`client-*.js.orig`、`App-*.js.orig`。
- 打完后**重启 Muyu** 生效（脚本不会自动重启 Muyu）。
- 旧版 `--net` 网络补丁只存在于 `patch.py`（macOS），`patch-win.mjs` 未移植。

---

## 翻译配置

配置文件：`~/.muyu/translation-provider.json`（Windows 即 `%USERPROFILE%\.muyu\translation-provider.json`）

```json
{
  "enabled": true,
  "mode": "auto",
  "baseUrl": "https://api.deepseek.com/v1",
  "apiKey": "sk-你的key",
  "model": "deepseek-chat",
  "temperature": 0.2,
  "stream": true
}
```

| `mode` | 行为 |
|---|---|
| `auto` | 官方 Pro 有效 → 先走官方；官方失败或 Pro 过期 → 自动用本地 |
| `official` | 永远走官方 |
| `local` | 永远走本地 |

`baseUrl` 会自动补 `/chat/completions`，填 `.../v1`、`.../v1/` 或完整地址都行。

支持任何 OpenAI 兼容服务：OpenAI、DeepSeek、Kimi、智谱、Gemini(OpenAI 兼容)、
Ollama、LM Studio、各类中转站。

日志：`~/.muyu/provider.log`（每次调用都有记录，便于排查）

---

## 历史版本归档

Muyu 更新后旧版安装包会从官方服务器消失。本仓库把每个版本存进 Releases：

- 一个版本一个 Release，标签 `muyu-v<版本>`
- 安装包按 40MB 分片（Gitee 大文件直传容易断），配 `scripts/reassemble.command` 合并校验
- `versions.json` 是所有版本的清单（版本号 / 大小 / SHA256 / 下载链接）
- **App 内直接下载**：「版本」标签页 → 点下载 → 自动下载全部分片、合并、校验 SHA256、保存到下载文件夹
  - 断点续传：已下载完的分片会保留，断网只需重下失败的那一片
  - 每片最多重试 6 次（指数退避）

详见 [docs/ARCHIVE.md](docs/ARCHIVE.md)。

```bash
# 归档新版
GITEE_TOKEN=xxx ./scripts/archive-muyu.sh ~/Downloads/Muyu_2.0.4_arm64.dmg 2.0.4 "说明"
```

## 目录结构

```
muyu-plus/
├── patch.py                     # 核心补丁脚本（版本自适应）
├── provider/
│   ├── translation-provider.js  # 翻译网关实现
│   └── translation-provider.example.json
├── helper/
│   ├── main.swift               # 菜单栏 App 源码
│   ├── Info.plist
│   └── build.sh                 # 构建脚本
├── scripts/
│   └── 一键修复.command          # 双击即可的兜底脚本
├── dist/                        # 构建产物（Release 附件）
├── archive/                     # 历史版本分片与合并脚本
├── versions.json                # 版本清单
└── docs/COMPAT.md               # 版本适配说明
```

---

## 原理

Muyu 是 Electron 应用（Orca 的换皮版），发布产物是打包后的 JS。本工具只改
`Contents/Resources/app.asar.unpacked/out/` 下的三个文件：

| 文件 | 改动 |
|---|---|
| `renderer/assets/store-*.js` | `kW` / `xze` / `AW` 三个门禁函数 → 恒真 |
| `renderer/assets/App-*.js` | 侧栏徽章文案 → 恒显「Muyu Pro」 |
| `main/chunks/browser-identity-mode-store-*.js` | `send()` 拦截 `/api/v1/translations` |

因为都在 `app.asar.unpacked` 里，不在 `ElectronAsarIntegrity` 摘要范围内，所以：
**不需要改 asar、不需要重签名、签名校验依然通过。**

详见 [docs/COMPAT.md](docs/COMPAT.md)。

> **Muyu 2.2.0 / 2.2.2（Windows）**：门禁函数改名为 `Rir` / `zir` / `Bir`（2.2.2 为 `TTr` / `ETr` / `DTr`），且从 `store-*.js` 移到了
> `renderer/assets/client-*.js`（函数体锚点不变）；侧栏徽章仍在 `App-*.js`，锚点不变。
> 翻译拦截对象改为 `app.asar` 内的 `out/main/chunks/packed-backend-startup-*.js`（导出别名 `HQt`
> 的服务器客户端类 `send()`），`patch-win.mjs` 会重打包 `app.asar` 并更新 offset / integrity。

---

## 常见问题

**Muyu 更新后补丁失效？**
菜单栏图标会变成 `沐!`，点「一键修复」即可。

**提示"锚点未命中"？**
Muyu 大版本重构了这几处代码，需要更新 `patch.py` 里的正则。脚本会明确列出
`需要处理: xxx`，不会乱改文件。

**翻译还是走官方？**
检查 `mode`。`auto` 下如果账号 Pro 还有效，会优先用官方——这是设计如此。
想强制用本地，改成 `"mode": "local"`。

**翻译报网络错误？**
Muyu 自己有个本地代理（网络监控功能，端口随机），会劫持所有出网请求。
本工具的 provider 用 `node:https` + 显式 `agent` + `family: 4` 绕开它，不修改任何全局配置。

---

## 免责声明

本项目仅用于**本机学习与研究**，修改的是你自己设备上已安装软件的本地文件。
请支持原作者。Muyu 版权归 pansent 所有，Orca 版权归 Lovecast Inc.（MIT）所有。
