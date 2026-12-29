<div align="center">

<img src="helper/island/src-tauri/icons/source.png" alt="Muyu Plus Icon" width="84" />

# Muyu Plus

**Muyu 本地增强工具 —— Pro 解锁 · 翻译接管与缓存 · 遥测禁传 · 桌面灵动岛**

[![Version](https://img.shields.io/badge/version-v1.16.1-13796d?style=flat-square)](CHANGELOG.md)
[![Muyu](https://img.shields.io/badge/Muyu-2.2.4%20%7C%202.2.2%20%7C%202.2.0%20%7C%202.0.x-3a7069?style=flat-square)](docs/COMPAT.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-555?style=flat-square)](#-快速开始)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=flat-square)](#-windowscli-与自检)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

[核心特性](#-核心特性) · [兼容性](#-兼容性) · [快速开始](#-快速开始) · [翻译配置](#-翻译配置与优化) · [本地 API](#-本地助手-api) · [常见问题](#-常见问题) · [更新记录](CHANGELOG.md)

</div>

---

**Muyu Plus** 为 Muyu 桌面端提供本地增强能力：在 **Windows** 上配备基于 Tauri 2 构建的顶部灵动岛桌面应用（无控制台黑框、贴边隐藏、窗口遮挡检测、开机自启、全局快捷键），在 **macOS** 上配备原生菜单栏助手 App，同时提供零依赖 CLI 补丁脚本与可回滚备份。

> 默认开启**自动修复**：Muyu 更新后会自动检测并提示/重新应用补丁；执行「一键恢复」可逐字节还原官方原版。

---

## 核心特性

| 模块 | 说明 |
|---|---|
| **Pro 解锁** | 将渲染层 3 处门禁函数（账号可用 / Pro 判定 / 入口守卫）改为恒真，侧栏徽章恒显「Muyu Pro」 |
| **翻译接管** | 拦截 `/api/v1/translations`，可改走任意 OpenAI 兼容网关（DeepSeek / Ollama / OpenAI / 中转站等）；已支持 Muyu 2.2.4 口语清理新增的 `terms` 术语表字段 |
| **通道策略** | `auto`（官方 Pro 有效时优先官方，失败/失效/封禁自动回落本地）/ `official` / `local` |
| **翻译性能优化** | LRU 缓存（内存 + 磁盘，500 条 / 7 天 TTL）、并发去重（single-flight）、HTTP/HTTPS keep-alive 连接池与 `ECONNRESET`/`EPIPE` 重试、纯数字/符号与同语种安全短路 |
| **上报与遥测策略** | Windows 下 `suggestions` 照常请求但以无害占位对话代替真实聊天；主进程 `telemetry:track` 入口直接短路禁用遥测（`ip-report` 在 Muyu 2.2.4 已由官方移除；旧版中原样透传真实出口 IP） |
| **代理图标兜底（Win）** | 网络面板识别到的代理软件（如 FlClash）以管理员 / 服务权限运行时，进程快照拿不到完整 exe 路径，补丁按常见安装位置兜底解析 exe；又因 Electron 的 `app.getFileIcon()` 对部分 exe 只返回系统通用占位图标，v3 改用 Windows Shell（`System.Drawing.Icon::ExtractAssociatedIcon`）提取真实 exe 图标并缓存 |
| **桌面灵动岛（Win）** | Tauri 2 顶部悬浮/刘海胶囊：贴边 96×3 细线隐藏、悬停 150ms 唤出、全屏自动隐藏、窗口遮挡检测、剪贴板外文提示翻译、开机自启、全局快捷键、独立日志页 |
| **安全与回滚** | 首次修改自动备份至 `backup/<版本>-<平台>/`；`--revert` 后文件 SHA256 与官方原版一致；服务端 `opBusy` 互斥锁防连点并发损坏 `app.asar` |
| **端到端自检** | `scripts/selftest-win.mjs` 内置 mock OpenAI 网关与临时 `HOME`，24 项只读断言覆盖补丁逻辑、缓存、并发去重、短路、`terms` 口语清理、遥测、代理图标兜底 / Shell 图标提取与本地 API |

---

## 兼容性

| 平台 | Muyu 版本 | 补丁工具 | 状态 |
|---|---|---|---|
| Windows x64 | **2.2.4** | `patch-win.mjs` + **Muyu Plus** 灵动岛 | ✅ 已验证 |
| Windows x64 | **2.2.2** | `patch-win.mjs` + **Muyu Plus** 灵动岛 | ✅ 已验证 |
| Windows x64 | **2.2.0** | `patch-win.mjs` + **Muyu Plus** 灵动岛 | ✅ 已验证 |
| macOS arm64 | **2.0.1 – 2.0.5** | `patch.py` + `Muyu 助手.app` | ✅ 已验证 |
| 其他 2.0.x | 2.0.x | 按函数体特征与正则匹配，不依赖构建 hash | ⚠️ 大概率可用 |

详细锚点与文件差异见 [docs/COMPAT.md](docs/COMPAT.md)。

---

## 快速开始

### Windows（推荐：Muyu Plus 桌面应用）

前提：安装 [Node.js ≥ 18](https://nodejs.org/)（后台本地助手服务与补丁脚本零第三方依赖）。

> **下载安装**：可直接到 [GitHub Releases](https://github.com/Somirk134/muyu-plus/releases) 下载 `MuyuPlus-win-x64.zip`，解压后运行 `helper/island/release/muyu-island.exe`。应用内置 **GitHub 自动更新**：启动后自动检查最新 Release，发现新版本会在灵动岛提示，也可在 **设置 → 检查更新** 一键下载并重启更新。

1. 直接双击桌面或开始菜单中的 **Muyu Plus** 图标（指向 `helper/island/release/muyu-island.exe`，内嵌液态球图标、无黑框窗口；`muyu-plus.cmd` 作为备用入口，优先启动 exe，缺失时回退旧网页面板）。
2. 启动后图标驻留**系统托盘**（不占任务栏）。默认开启「贴边隐藏：一直」，空闲时收起为屏幕顶边正中的 **96×3 青绿细线**，将鼠标移至顶边正中停留 **150ms** 即可唤出。
3. 首次使用或 Muyu 更新后，展开 **概览** 页点击 **一键解锁** 即可。

灵动岛共五个页面：

| 页面 | 功能 |
|---|---|
| **概览** | Muyu 版本与进程状态、7 项补丁点阵（`kW / Pro / AW / 徽章 / send / 翻译 / 上报`）、账号解锁状态、**一键解锁** / **一键恢复** / 自动修复、重启或启动 Muyu、测试连接 |
| **翻译** | 真实流式翻译（支持 `zh-Hans / en / ja / ko`，`Ctrl+Enter` 发送），支持复制外文后胶囊一键唤起翻译 |
| **服务** | 单通道配置（`Base URL / API Key / 模型 / 模式 / 启用`）、DeepSeek / Ollama / 自定义预设、表单校验、15s 快速草稿测试（不落盘、强制 `noCache`）、打开配置目录/日志 |
| **日志** | 集中展示最近 100 条翻译与测试调用；支持 `全部 / 成功 / 失败` 筛选与计数、点击行复制原文与结果/报错、一键清空、打开原始日志文件 |
| **设置** | **界面**：跟随系统/深/浅色、悬浮/刘海、贴边隐藏（一直 / 挡住窗口时 / 从不）、左/中/右、悬停展开、剪贴板提示、全屏隐藏、跟随鼠标屏幕、减少动画。<br>**系统**：开机自动启动（实时读取 `HKCU\...\Run` 与任务管理器 `StartupApproved`）、静默启动、启动时拉起 Muyu、退出时停止后台服务、全局唤出快捷键（`Alt+Space / Ctrl+Alt+M / Ctrl+Shift+M`）、打开 Windows 启动项设置、创建/修复快捷方式、重启后台服务。<br>底部：**检查更新**（GitHub Releases 自动更新，发现新版一键下载安装并重启） |

> 灵动岛仅通过 `http://127.0.0.1:47831` 与本地助手服务通信；若服务尚未运行，exe 启动时会自动在后台无窗口拉起 `helper/windows/server.mjs`。旧版网页面板仍保留在 `helper/ui/`，可通过 `node helper\windows\server.mjs --open` 打开。

### Windows（CLI 与自检）

```powershell
node patch-win.mjs                    # 应用补丁（Pro 解锁 + 翻译接管 + 上报策略），并同步网关脚本到 ~/.muyu/
node patch-win.mjs --check            # 只检查补丁状态（不改动任何文件）
node patch-win.mjs --revert           # 回滚到备份的官方原版
node patch-win.mjs --app "D:\muyu"    # 手动指定 Muyu 安装目录
node scripts\selftest-win.mjs         # 运行 24 项只读端到端自检（内置 mock 网关）
```

> 应用或回滚后需**重启 Muyu** 生效（CLI 脚本不会强杀进程；面板上的「一键解锁 / 一键恢复」会自动重启）。

### Windows（从源码构建灵动岛）

```powershell
cd helper\island
npm install
npm run build                  # tsc --noEmit && vite build
npx tauri build --no-bundle    # 生成 release/muyu-island.exe
```

- GitHub Actions 自动打包：推送 `v*` 标签（或手动触发 `workflow_dispatch`）后，`.github/workflows/release.yml` 会自动构建并创建 GitHub Release（`MuyuPlus-win-x64.zip`、`muyu-island.exe`、`WebView2Loader.dll`）。
- 使用 `windows-gnu` 工具链构建时，`WebView2Loader.dll` **必须**与 `muyu-island.exe` 位于同一目录。
- 若构建目录被沙箱工具打上了 `Low Mandatory Level` 标签，请将 `helper\island\release\` 及其文件恢复为 `Medium` 完整性级别（详见 [常见问题](#-常见问题)）。

### macOS（菜单栏 App / CLI）

<p align="center">
  <img src="docs/images/panel.png" alt="Muyu Plus macOS 面板" width="520" />
</p>

```bash
# 方式一：源码构建菜单栏 App
./helper/build.sh              # 生成 dist/Muyu 助手.app
open "dist/Muyu 助手.app"

# 方式二：只用脚本
python3 patch.py               # 打补丁（之后手动重启 Muyu）
python3 patch.py --check       # 检查状态
python3 patch.py --revert      # 回滚
```

> 首次打开若提示「无法验证开发者」，右键 App → 打开 → 仍要打开（本地 ad-hoc 签名，未做 Apple 公证）。

---

## 翻译配置与优化

配置文件路径：`~/.muyu/translation-provider.json`（Windows：`%USERPROFILE%\.muyu\translation-provider.json`）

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
| `auto` | 官方 Pro 有效 → 优先走官方；官方失败、过期或账号被封 → 自动回落本地网关 |
| `official` | 始终走官方通道 |
| `local` | 始终走本地 OpenAI 兼容网关 |

- `baseUrl` 会自动补全 `/v1/chat/completions`（填域名、`/v1` 或完整地址均可）。
- 支持任意 OpenAI 兼容接口：DeepSeek、OpenAI、Kimi、智谱、Gemini（兼容端点）、Ollama、LM Studio 及各类中转站。
- 日志文件：`~/.muyu/provider.log`；缓存文件：`~/.muyu/translation-cache.json`。

**内置性能优化**（位于 `provider/translation-provider.js`，对 Muyu 本体和灵动岛「翻译」页同时生效）：

- **LRU 翻译缓存**：内存 + 磁盘持久化（上限 **500 条 / 7 天 TTL**，单条 > 4000 字符不缓存），缓存键按 `baseUrl + model + source + target + purpose + text + context` 隔离，命中时毫秒级返回且跨 `require.cache` 重载保留；**只缓存成功结果**，「测试连接」强制 `noCache: true` 确保每次真实探测。
- **并发去重（single-flight）**：相同原文并发到达时只发 1 次上游请求，并向所有等待方同步推送流式片段。
- **keep-alive 连接池**：模块级复用 HTTP/HTTPS 连接，减少重复 TLS 握手；陈旧连接触发 `ECONNRESET` / `EPIPE` 且尚未吐出内容时自动重试 1 次。
- **安全短路**：空文本、纯数字/符号/标点、或显式 `source === target` 直接原样返回，跳过上游调用。
- **错误美化与超时保护**：自动提取 JSON 错误体中的 `error.message`（如 `HTTP 502：Upstream authentication failed...`）；配备硬性总超时与 `AbortSignal`，避免慢速滴流挂死。

---

## 本地助手 API

`helper/windows/server.mjs` 仅绑定 `127.0.0.1:47831`（带 CORS，供 Tauri WebView 与浏览器预览调用）：

| 接口 | 说明 |
|---|---|
| `GET /api/ping` | 探活，返回 `{ app, version }` |
| `GET /api/state` | 完整状态（Muyu 版本/运行态、补丁 items、账号、配置、autoPatch、自版本） |
| `GET /api/calls?limit=100` | 解析 `provider.log` 的 `CALL` 记录（`limit` 范围 `1..200`，按 `mtime + size` 缓存） |
| `POST /api/test` | 使用草稿配置实测连接（15s 超时、不落盘、`noCache: true`），客户端断开即中止上游 |
| `POST /api/translate` | 流式 SSE 翻译，转发 `snapshot / done / error` 事件 |
| `POST /api/cmd` | 控制命令：`init / refresh / apply / revert / restart / setAutoPatch / saveConfig / clearLog / openConfigDir / openLog / quit` |

---

## 项目结构

```text
muyu-plus/
├── patch-win.mjs                 # Windows 补丁脚本（支持 app.asar 重打包与 SHA256 校验）
├── patch.py                      # macOS 补丁脚本（仅改 app.asar.unpacked）
├── muyu-plus.cmd                 # Windows 备用启动脚本（优先启动 exe，回退旧网页面板）
├── versions.json                 # macOS 历史版本清单
├── provider/
│   ├── translation-provider.js   # OpenAI 兼容翻译网关（缓存 / 去重 / keep-alive / 错误美化）
│   └── translation-provider.example.json
├── helper/
│   ├── island/                   # Windows 灵动岛桌面应用 Muyu Plus（Tauri 2 + TypeScript）
│   │   ├── src/                  # 前端：dom / backend / store / island / panes / host / settings
│   │   ├── src-tauri/            # 原生壳：main.rs / win.rs / system.rs（自启/快捷键/生命周期）
│   │   └── release/              # 构建产物目录（muyu-island.exe + WebView2Loader.dll，不进 git）
│   ├── windows/
│   │   ├── server.mjs            # Windows 本地助手 HTTP 服务（异步 tasklist / 互斥锁 / API）
│   │   └── bridge.js             # 旧网页面板桥接脚本
│   ├── ui/                       # 旧版网页面板（回退用）
│   ├── main.swift                # macOS 菜单栏 App 源码
│   ├── Info.plist
│   └── build.sh                  # macOS App 构建脚本
├── scripts/
│   ├── selftest-win.mjs          # Windows 24 项只读端到端自检
│   ├── archive-muyu.sh           # 历史版本分片归档
│   ├── create-release.sh         # 发布脚本
│   └── 一键修复.command           # macOS 双击兜底脚本
├── docs/
│   ├── COMPAT.md                 # 版本适配与锚点说明
│   ├── ARCHIVE.md                # 归档机制说明
│   └── images/
├── CHANGELOG.md
└── LICENSE
```

---

## 工作原理

- **macOS（2.0.x）**：仅修改 `Contents/Resources/app.asar.unpacked/out/` 下的渲染层与主进程 chunk，不触碰 `app.asar` 本体，无需重签名。
- **Windows（2.2.4 / 2.2.2 / 2.2.0）**：渲染层门禁与侧栏徽章位于 `app.asar.unpacked/out/renderer/assets/`；服务器客户端类位于 `app.asar` 内的 `out/main/chunks/packed-backend-startup-*.js`，`patch-win.mjs` 会完整重打包 `app.asar` 并更新 header、offset 与 4MB 分块 SHA256 integrity。
- 所有修改前都会将原文件备份至 `backup/<版本>-<平台>/`，执行 `--revert` 后可逐字节还原。

---

## 历史版本归档

旧版 macOS 安装包会随官方更新下架，本仓库通过 `versions.json` + Release 分片保存历史版本，支持在 macOS App「版本」标签页内断点续传下载与 SHA256 校验。详见 [docs/ARCHIVE.md](docs/ARCHIVE.md)。

```bash
GITEE_TOKEN=xxx ./scripts/archive-muyu.sh ~/Downloads/Muyu_2.0.4_arm64.dmg 2.0.4 "说明"
```

---

## 常见问题

<details>
<summary><b>双击 Muyu Plus 后桌面、任务栏、后台和顶边都看不到？</b></summary>

1. **不在任务栏是正常设计**：应用设置了 `skipTaskbar: true`，图标在**系统托盘**；默认开启「贴边隐藏：一直」，屏幕顶边正中只有一条 **96×3 青绿细线**，鼠标悬停 150ms 会自动弹出。
2. **若进程确实启动即退且无弹窗**：检查 `helper\island\release\muyu-island.exe` 是否被沙箱工具打上了 `Low Mandatory Level` 标签（会导致 WebView2 无法访问 `%LOCALAPPDATA%\local.muyu.island\EBWebView`，在 CrashDump 中报 `HRESULT(0x800700AA)` / `0x8000FFFF` / `os error 5`）。执行以下命令恢复为 `Medium`：
   ```powershell
   icacls "helper\island\release" /setintegritylevel "(OI)(CI)M"
   icacls "helper\island\release\muyu-island.exe" /setintegritylevel M
   icacls "helper\island\release\WebView2Loader.dll" /setintegritylevel M
   ```
</details>

<details>
<summary><b>测试连接报 <code>HTTP 502：Upstream authentication failed</code>？</b></summary>

这**不是**你的客户端 Key 填错了（客户端 Key 校验失败通常返回 `HTTP 401 INVALID_API_KEY`），而是**中转站转发到上游模型时，中转站自己的上游凭据/渠道鉴权失败**。请检查中转站后台对应分组绑定的上游渠道 Key、余额或账号授权状态；若是你自己搭的中转站，修改后记得保存/重载渠道并查看服务端错误日志。
</details>

<details>
<summary><b>Muyu 更新后补丁失效，或提示「锚点未命中」？</b></summary>

- 小版本更新：点 **一键解锁**（或运行 `node patch-win.mjs` / `python3 patch.py`）后重启 Muyu 即可。
- 若提示锚点未命中，说明大版本重构了相关函数；脚本不会乱改文件，需按 [docs/COMPAT.md](docs/COMPAT.md) 更新正则。
</details>

<details>
<summary><b>配置了本地网关，但翻译仍然走官方？</b></summary>

`mode` 为 `auto` 时，若账号 Pro 仍在有效期内会优先使用官方通道（这是预期行为）。如需强制使用自定义网关，请将模式改为 `local`。
</details>

<details>
<summary><b>翻译报网络错误或超时？</b></summary>

Muyu 自带本地代理（网络监控功能，端口随机）。`provider/translation-provider.js` 使用 `node:https` + 独立 keep-alive `agent` + `family: 4` 直连上游，不会改动你的系统代理。请确认 `Base URL` 以 `http://` 或 `https://` 开头且本机可直连该地址；如遇测试连接卡住，服务端将在 15 秒后自动中止请求。
</details>

---

## 文档

- [CHANGELOG.md](CHANGELOG.md) —— 完整版本更新记录
- [docs/COMPAT.md](docs/COMPAT.md) —— Muyu 各版本适配细节、锚点与上报策略
- [docs/ARCHIVE.md](docs/ARCHIVE.md) —— macOS 历史版本分片归档说明

---

## 免责声明

本项目仅用于**本机学习与研究**，仅修改用户自己设备上已安装软件的本地文件。请支持原作者。
Muyu 版权归 pansent 所有；Orca 版权归 Lovecast Inc.（MIT）所有；本项目基于 [MIT License](LICENSE) 开源。
