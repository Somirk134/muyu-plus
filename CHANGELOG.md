# 更新记录
## v1.16.1 — 2026-12-29 · 修复网络面板代理软件图标（真因：Electron getFileIcon 返回通用图标）

- 实测确认 `app.getFileIcon('D:\\FlClash\\FlClash.exe', {size:'normal'})` 虽然 `isEmpty=false`，返回的却是 Windows 通用「应用程序」占位图标（蓝白窗口），而 `System.Drawing.Icon::ExtractAssociatedIcon` / `SHGetFileInfo` 能拿到 FlClash 红色 F 真实图标；v1/v2 的路径兜底因此无效
- `patch-win.mjs` 代理图标补丁升级到 **v3**（`/*muyu:proxyicon:v3*/`）：`Qg()` 得到 exe 路径后改用 PowerShell + `System.Drawing.Icon::ExtractAssociatedIcon` 提取真实图标 PNG dataURL（按路径缓存，PowerShell 10s 超时），失败才回退 Electron `Ug()`；保留 v1/v2 的路径兜底与升级 / 回滚逻辑
- `scripts/selftest-win.mjs` 新增 Windows Shell 图标提取断言（共 **24 项**），实跑通过：`D:\FlClash\FlClash.exe → PNG dataURL（1986 字符）`
- 已应用到 `D:\muyu`（2.2.4，7/7 补丁生效）并重启 Muyu；版本号统一 `1.16.1`

## v1.16.0 — 2026-12-29 · 适配 Muyu 2.2.4（Windows）

- 适配 Muyu **2.2.4**（Windows x64，`D:\muyu`，asar 内 `package.json` version = 2.2.4）：
  - 7 项补丁锚点（门禁 `FTr` / `ITr` / `LTr`、侧栏徽章、`send` / `json`、`telemetry:track`）与 2.2.2 完全一致，`patch-win.mjs` 正则无需改动
  - 门禁 bundle `client-HnGeOVlq.js`，App bundle `App-DZFJGjbu.js`，翻译客户端 `packed-backend-startup-B5fg_o6e.js`，遥测 `main-runtime.js`
  - 账号 `account.json` 的 `access` 字段未变（`state` / `activeUntil`，外加 `banned`）；`/api/v1/suggestions` 请求体（`turns` + `language`）与 `telemetry:track` 处理器逻辑未变
  - 面板 `SUPPORTED` 加入 `2.2.4`；版本号统一 `1.16.0`；本地用 `rustup`（`stable-x86_64-pc-windows-gnu`）+ WinLibs MinGW 重新构建 `muyu-island.exe`（FileVersion `1.16.0`，`helper/island/release/` 下为 `muyu-island.exe` / `muyu-island-v1.16.0.exe`）
- **字段更新**（Muyu 2.2.4）：`/api/v1/translations` 新增可选 **`terms: string[]`**，用于 `SPOKEN_PROMPT_FOR_AI` 口语清理（来源：语音词典，最多 50 条）；`main-runtime` 的 `cleanUpSpoken(e,t,terms)` 会把它并入翻译请求
  - `provider/translation-provider.js`：`SPOKEN_PROMPT_FOR_AI` 改为专用「口语清理」提示词（不翻译、保持原语言），把 `terms` 写为 `Spell these names and terms exactly like this: ...`；`terms` 参与缓存键与并发去重；同语种口语清理不再被「同语种短路」跳过
  - `helper/windows/server.mjs`：`/api/translate` 透传可选 `terms`
- Muyu 2.2.4 已移除 `/api/v1/ip-report`（main-runtime 中 0 次出现）；`suggestions` 占位与 `telemetry:track` 短路保持不变
- 修复 Windows 网络面板代理软件图标不显示：代理客户端（如 FlClash）以管理员 / 服务权限运行时，Muyu 的进程快照只拿得到 exe 名（`FlClashCore.exe`），`app.getFileIcon` 没有完整路径可用 → `proxyApp.icon = null` → 面板显示默认占位图标
  - `patch-win.mjs` 新增主进程补丁「代理软件图标兜底」（`/*muyu:proxyicon*/`）：路径无效 / 不存在时按客户端名映射常见安装位置（`%LOCALAPPDATA%`、`%LOCALAPPDATA%\Programs`、`%ProgramFiles%`、`%ProgramFiles(x86)%` 与各盘符 `X:\<客户端>\<exe>`，覆盖 FlClash / Clash Verge / mihomo / v2rayN / Hiddify / sing-box / NekoRay / NekoBox / Shadowsocks）
- `scripts/selftest-win.mjs`：版本断言改为动态读取实际安装版本，遥测断言不再依赖压缩标识符名；新增 2 项 `terms` 测试与 1 项代理图标兜底测试（共 23 项）

## v1.15.1 — 2026-12-26 · 修复自动翻译回落与模式下拉菜单

- 自动模式现在会把官方翻译接口的非 2xx 响应视为失败，并按配置回落本地网关。
- 服务页模式菜单在底部空间不足时向上展开，避免被面板裁切。
- 增加模式说明，明确测试连接只检查本地网关。


## 未发布 — 2026-12-26 · 上报策略调整（真实 IP / 禁用遥测）

- **GitHub Release 自动打包**：新增 `.github/workflows/release.yml`，推送 `v*` 标签后由 GitHub Actions 自动构建 Tauri 应用、打包 `MuyuPlus-win-x64.zip` 并发布 Release（附 `muyu-island.exe` / `WebView2Loader.dll`）
- **应用内 GitHub 自动更新**：Muyu Plus 启动后自动检查 GitHub Releases 最新版本；发现新版本时灵动岛提示，也可在「设置 → 检查更新」一键下载 `MuyuPlus-win-x64.zip`、解压替换运行时并自动重启（由独立 PowerShell 脚本等待应用退出后执行，更新本地助手服务也一并同步）
- `/api/v1/ip-report`：不再伪造固定住宅 IP，也不再读写 `~/.muyu/anti-detect.json`；改为按 Muyu 真实出口 IP 原样透传上报（伪造 IP 会干扰 Muyu 自身的网络监控/出口一致性判断，导致核心功能异常）
- `/api/v1/suggestions`：保留占位对话拟态（照常请求服务器，但真实聊天不外发，仍返回真实建议）
- 主进程 `telemetry:track`：恢复入口 `return false` 短路，禁用遥测上报
- 面板「上报」补丁点判定同步为 `/*muyu:antiban*/` + `/*muyu:notele*/`
- `scripts/selftest-win.mjs`：改为断言 ip-report 原样透传真实 IP（即使残留 `anti-detect.json` 也不改写）、suggestions 仍替换占位、telemetry:track 直接返回 `false` 且不调用后端

## v1.15 — 2026-12-26 · 新增独立「日志」标签页，清理「概览」失败堆叠

- **翻译链路优化**（`provider/translation-provider.js`，对 Muyu 与 Muyu Plus 翻译页同时生效，无需重打补丁）：
  - **LRU 翻译缓存**（内存 + `~/.muyu/translation-cache.json`，上限 500 条 / 7 天 TTL，按地址+模型+语种+用途+上下文隔离）：重复文本毫秒级返回，省延迟省额度；「测试连接」传 `noCache: true` 确保每次真实探测
  - **并发去重（single-flight）**：相同原文并发请求合并为 1 次上游调用，并向所有等待方同步推送流式片段
  - **keep-alive 连接池**：复用 HTTP/HTTPS 连接减少 TLS 握手耗时，并对陈旧连接 `ECONNRESET` / `EPIPE` 自动重试一次
  - **安全短路**：纯数字/符号或显式同语种文本直接原样返回，跳过上游调用
- 新增 **`日志`** 标签页（位于 `服务` 与 `设置` 之间：`概览 / 翻译 / 服务 / 日志 / 设置`）：
  - 支持 `全部 / 成功 / 失败` 筛选与实时数量统计（最多拉取最近 100 条调用，`GET /api/calls?limit=100`）
  - 列表固定最大高度可滚动，点击任意条目可直接复制该条报错/译文与原文
  - 新增 **清空**（`POST /api/cmd clearLog`）与 **打开文件**（打开 `~/.muyu/provider.log`）
- 清理 **`概览`** 页：彻底移除调用列表、延迟「暂无」与失败提示区域（全部收归「日志」页），只保留状态栏、7 项补丁点阵、`一键解锁`/`一键恢复`/`自动修复` 及底部客户端控制栏
- 收窄 `.tabs button` 内边距，确保 5 个标签页在 448px 宽面板内排版均匀不拥挤
- 版本号统一为 `1.15.0`（`server.mjs` `1.15`）

## v1.14 — 2026-12-26 · 性能与稳定性优化、更名 Muyu Plus、强化解锁/恢复按钮

- **更名 Muyu Plus**：窗口标题、面板抬头、托盘提示（`Muyu Plus v1.14.0`）、HTML `<title>`、桌面与开始菜单快捷方式统一由 `Muyu Island` 改为 `Muyu Plus`（保留内部 `identifier` 以免丢失已有设置）
- **概览按钮强化**：「一键修复」更名为 **「一键解锁」** 并改为高亮主按钮（`.btn.primary.cta`），「一键恢复」改为清晰描边按钮（`.btn.outline.cta`）
- **服务页防溢出与防卡死**：
  - 将状态/错误提示拆到独立全宽行 `.service-note`（最多两行换行、悬停显示全文），并补齐 `.pane > *` / `.actions` 的 `min-width: 0`，彻底解决长错误文本把左侧 `Base URL / API Key / 模型` 挤出界面的问题
  - 增加 `testing` / `saving` 单飞状态锁与客户端表单校验，避免连点「保存 / 测试连接」并发堆积请求；背景轮询不再覆盖正在编辑的输入框
  - 测试连接超时从 180s 收敛为 **15s（服务端）/ 18s（前端）**，并支持 `AbortSignal` 断开即中止上游请求；`provider/translation-provider.js` 增加硬性总超时与 JSON 错误体美化（`HTTP 502：Upstream authentication failed...`）
- **后端性能与并发安全**（`helper/windows/server.mjs`）：
  - `getPids()` 由同步阻塞 `powershell.exe` 改为异步 `tasklist.exe` + 单飞去重 + 2.5s 缓存，不再阻塞 HTTP 事件循环
  - `restartMuyu()` / `runPatch()` 全量异步化并加 `opBusy` 互斥锁，防连点并发损坏 `app.asar`
  - `readCalls()` 按日志 `mtime + size` 缓存解析，减少轮询开销
  - `saveConfig` 增加 Base URL 协议/格式校验

## v1.13 — 2026-12-26 · 通用系统与启动设置（开机自启 / 全局快捷键 / 生命周期）

- 新增通用 OS 集成模块 `helper/island/src-tauri/src/system.rs`（隔离全部 Windows 系统能力，便于扩展）：
  - **开机自动启动**：直接读写 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\MuyuIsland`（写入 `"<exe>" --autostart`），并同步读取任务管理器 `StartupApproved\Run` 禁用状态；重新开启时自动清除系统禁用覆盖
  - **静默启动**：通过 `--autostart` 参数识别开机启动，自动静默收起不弹引导提示；也可手动开启「静默启动」
  - **启动时拉起 Muyu**：启动后若检测到 Muyu 客户端未运行，自动拉起
  - **退出时停止后台服务**：点击托盘或设置页「退出」时同步停止 `server.mjs`（避免残留 `node.exe`）
  - **全局唤出快捷键**：原生 Win32 `RegisterHotKey` 独立消息线程，支持 `Alt + Space` / `Ctrl + Alt + M` / `Ctrl + Shift + M` 随时展开或收起灵动岛，占用冲突时如实提示
  - **快捷操作**：打开 Windows 启动项设置（`ms-settings:startupapps`）、创建/修复桌面与开始菜单快捷方式、重启后台助手服务
- 「设置」页拆出 `界面 | 系统` 子切换，保留 Claude 原版全部 9 项界面设置（总高仍为 486px）；「系统」页 397px，清晰区分 OS 真实状态（开机自启、快捷键注册结果）与应用偏好
- 版本号统一为 `1.13.0`（`server.mjs` `1.13`）
- 美化全部下拉选择框：新增通用自定义 `dropdown()` 组件（`helper/island/src/dom.ts`），替换「服务 → 模式」「翻译 → 翻译成」「设置 → 系统 → 全局唤出快捷键」三处原生 `<select>`；采用圆角半透浮层、旋转箭头、选中态青绿底与对勾、模式选项附带副说明、键盘上下键/Home/End 支持、`Esc` 仅收起菜单不关闭灵动岛，并支持浅色/深色主题与防裁切上弹方向

## v1.12 — 2026-12-26 · 合并新版 Muyu Island 设计（贴边隐藏 / 遮挡检测）

- 将 `Desktop/muyu-island` 的新版灵动岛 UI 合并进 `helper/island/`，完整保留新设计并对接真实能力：
  - 新增「贴边隐藏」设置（一直 / 挡住窗口时 / 从不），支持收起为屏幕顶边 96×3 细线，悬停 150ms 唤出
  - 「形态」选项文案同步为「悬浮 / 刘海」
  - Tauri 壳合并 `win.rs::occupied()` 窗口遮挡检测、`set_hit_rect` 的 `through` 穿透参数、`set_placement` 的 `band` / `watchWindows` 参数与 `covered` 事件
  - 保留剪贴板监听（改为启动时以当前剪贴板内容初始化，避免刚启动就提示旧文本）与自动拉起 `server.mjs`（找不到 `node` 时兜底 `C:\Program Files\nodejs\node.exe`）
  - 前端 `store.ts` 启动时短重试 6 次以覆盖冷启动拉起 `server.mjs` 的间隙；断线重连后立即刷新调用历史；账号悬浮提示补充真实到期时间
  - 样式保留新版 CSS，仅追加真实功能所需的最小布局规则，并修正「测试连接」空态文案与 `.note` 超长截断
  - 浏览器预览条补充「窗口盖住 / 移开」调试按钮
- 重新编译前端与 `helper/island/release/muyu-island.exe`（含 `WebView2Loader.dll`），版本号统一为 `1.12.0`（`server.mjs` `1.12`），托盘提示显示 `Muyu Island v1.12.0`
- 清理独立目录 `Desktop\muyu-island`，并创建桌面与开始菜单应用入口 `Muyu Island.lnk`（直连 `muyu-island.exe` 与内嵌液态球图标，无黑框命令行窗口）

## v1.11 — 2026-12-26 · 接入 Muyu Island 灵动岛 UI（真实能力）

- 把 `muyu-island`（Tauri 2 顶部灵动岛）并入 `helper/island/`，并把原来模拟的 `backend.ts` 换成真实 `realBackend`：
  - 通过本地助手 HTTP API 对接：`GET /api/state`、`GET /api/calls`、`POST /api/test`、`POST /api/translate`（SSE 流式）、`POST /api/cmd`
  - 「概览」：Muyu 版本/运行状态、补丁 N/7 点阵、账号解锁状态、一键修复/一键恢复/自动修复、真实调用延迟中位数与最近 3 条记录、重启/启动 Muyu、测试连接
  - 「翻译」：真实流式翻译（目标语言映射 zh-Hans/en/ja/ko），支持剪贴板外文提示后一键翻译
  - 「服务」：改为真实单通道配置（Base URL / API Key / 模型 / 模式 auto·official·local / 启用）+ 预设（DeepSeek/Ollama/自定义）、保存、草稿测试连接、打开配置目录/日志
  - 「设置」：窗口外观/形态/位置/悬停/剪贴板提示/全屏隐藏/跟随鼠标/减少动画，底部显示 muyu-plus 版本与连接状态、退出
- `helper/windows/server.mjs`：
  - 新增 CORS（供灵动岛跨源调用本机 127.0.0.1:47831）
  - 新增 `GET /api/state`、`GET /api/calls`、`POST /api/test`（用草稿配置实测，不落盘）、`POST /api/translate`（把 provider 的 SSE 转发给前端）
  - 翻译测试改为进程内直接调用 provider（不再每次 spawn node），启动时自动同步 provider 到 `~/.muyu/`
- `provider/translation-provider.js`：新增 `normalizeConfig` / `handle(req, cfgOverride)`，每次调用向 `provider.log` 写一行 `CALL {json}`（时间/耗时/成功/原文与译文摘要），供「概览」展示真实历史
- Tauri 壳（`src-tauri/src/main.rs`）：新增剪贴板监听（CF_UNICODETEXT）推送 `clipboard-text` 事件；exe 启动时若本机 47831 未监听会自动拉起 node 助手服务（向上找 `helper/windows/server.mjs`）；CSP 允许 `http://127.0.0.1:47831`
- `muyu-plus.cmd` 改为优先启动 `helper/island/release/muyu-island.exe`（找不到时回退旧网页面板）
- `scripts/selftest-win.mjs` 扩到 18 项：新增 CORS、`/api/calls`、`/api/test` 草稿测试、`/api/translate` 流式、`/api/state`

## v1.10 — 2026-12-26 · 上报拟态（代替一刀切屏蔽）

> v1.9 的「直接本地返回空/return false」会让 Muyu 收不到预期数据，有被判定异常绕过的风险；v1.10 改成**拟态成稳定正常用户**，请求照常走。

- `/api/v1/ip-report`：照常向 Muyu 服务器上报，但 `body.ip` 固定为一个干净、稳定的正常用户 IP：
  - 配置文件 `~/.muyu/anti-detect.json`（Windows：`%USERPROFILE%\.muyu\anti-detect.json`），`{"ip":"73.92.10.24"}` 可自定义固定 IP
  - 未配置时按账号 id 确定性生成一个常见住宅段 IP（首次生成后写回配置），换代理节点、重启都不会变
  - 服务端持续收到正常的上报请求，且看到的是同一个稳定 IP，不会出现"缺上报 = 绕过"或"地区跳变"记录
- `/api/v1/suggestions`：照常请求服务器，但把 `body.turns` 替换成一段无害的占位对话（真实聊天不外发），返回服务器真实建议
- `telemetry:track`：撤销 v1.9 的强制短路，恢复官方原逻辑（Muyu 2.2.2 官方遥测后端 `track()` 本身就是 `return false` 的桩，放行 = 与正常用户完全一致）；升级时会自动清掉旧标记
- `scripts/selftest-win.mjs` 扩充到 13 项：新增上报拟态（IP 固定/自定义/换节点不变）、占位对话、遥测恢复官方行为等断言
- 回滚复验：`--revert` 后 `app.asar` 与 2.2.2 原版 SHA256 仍完全一致

## v1.9 — 2026-12-26 · 屏蔽上报/遥测（防封，已被 v1.10 取代）

- 新增第 7 项补丁「上报」，面板补丁点 6 → 7：
  - **服务器客户端拦截**（`app.asar → packed-backend-startup-*.js` 的 `send()` 包装）：
    - `/api/v1/ip-report`：不再向 Muyu 服务器上报出口 IP，本地直接返回空 JSON（不影响网络面板展示）
    - `/api/v1/suggestions`：不再把最近对话片段发到服务器生成 AI 提示建议，直接返回空建议
    - 其它接口（`/api/v1/account` 等）与官方翻译照常透传
  - **主进程遥测静音**（`app.asar → out/main/main-runtime.js`）：`telemetry:track` IPC 处理器一进函数就 `return false`，不再进入后端上报
- 说明：Muyu 2.2.2 里 Orca 遥测后端（`track()`）本身已被官方替换成返回 `false` 的桩；此补丁是双保险，并额外拦掉 Muyu 自己的 IP 上报与对话建议上传
- `SUPPORTED` 已含 `2.2.2`；`app.asar` 重打包按文件 mtime/size 缓存扫描结果（面板 3 秒轮询不再重复读 30MB）
- 新增 `scripts/selftest-win.mjs`：11 项端到端自检（上报拦截 / 普通接口透传 / 翻译 local·auto·失败回落·banned / 无配置回退 / 遥测短路 / 面板 7 项全绿），并用 mock OpenAI 网关实测翻译链路
- 回滚一致性复验：`--revert` 后整个 `app.asar` 与 2.2.2 原版 SHA256 完全一致，再重新应用

## v1.8.1 — 2026-12-26 · 适配 Muyu 2.2.2（Windows）

- 适配并用 `patch-win.mjs` 验证 Muyu **2.2.2**（Windows x64，`D:\muyu`）：6 处锚点与 2.2.0 完全一致，脚本无需改正则
  - 门禁 bundle：`client-BAxmIiEu.js`（`TTr` / `ETr` / `DTr`，函数体锚点各命中 1 次）
  - 侧栏徽章：`App-Bfx9CxrG.js`（锚点不变）
  - 翻译客户端：`app.asar → out/main/chunks/packed-backend-startup-lfZTHx26.js`（`send` / `json` 锚点各命中 1 次）
- 面板 `SUPPORTED` 加入 `2.2.2`（避免顶部误报「未经验证」）；备份目录 `backup/2.2.2-win32/`

## v1.8 — 2026-12-26 · Windows / Muyu 2.2.0 适配

- 新增 `patch-win.mjs`（Node ≥ 18，零依赖）：Windows 下的 Pro 解锁 + 翻译接管，支持 `--check` / `--revert` / `--app`
- 适配 **Muyu 2.2.0**（Windows x64）：
  - 门禁函数改名 `Rir` / `zir` / `Bir`，且从 `store-*.js` 移到 `client-PQOZ1fa4.js`（仍按函数体定位，不依赖文件名 / 函数名）
  - 侧栏徽章锚点不变（`App-*.js`）：`if(!i.access.activeUntil)return{...}` → 恒显「Muyu Pro」
  - 翻译客户端在 `app.asar` 内的 `out/main/chunks/packed-backend-startup-BStoQe-J.js`（导出别名 `HQt` 的类 `hee`）；脚本读取 asar header、改名 `send` → `__muyuSend` 并注入翻译网关，重算 offset / SHA256 integrity 后重打包
  - `auto` 模式在 Windows 下读取 `%APPDATA%\Muyu\muyu\account.json`（并保留 macOS 路径）
- 应用补丁时自动把 `provider/translation-provider.js` 同步到 `~/.muyu/translation-provider.js`
- 备份统一放在 `backup/<version>-<platform>/`
- 已在 Muyu 2.2.0 上验证：`--check` → 应用 → 重启正常 → `--check` 全部「无需改动」→ `--revert` 后三份文件与原件逐字节一致
- 已知：旧 `--net` 直连白名单补丁只保留在 macOS 的 `patch.py`，Windows 脚本未移植
- 新增 Windows 可视化面板：`helper/windows/server.mjs` + `helper/windows/bridge.js` + `muyu-plus.cmd`
  - 复用 `helper/ui` 的 magpie 风格面板（状态 / 翻译 / 版本 / 关于），本地 Node 服务 + Edge/Chrome `--app` 独立窗口
  - 支持一键修复、一键恢复、重启 Muyu、自动修复开关、翻译配置保存、测试连接、打开日志/配置目录
  - 启动时自动修复检测与 macOS 版一致（`~/.muyu/helper.json` 的 `autoPatch`）
  - 面板账号卡片：Pro 门禁补丁生效时显示「已解锁 · 无限天」，不再显示真实账号（如兑换码 / 试用）的剩余天数；真实到期时间移到悬停提示

## v1.7（未发布）— 2026-11-25

- 新增网络补丁：清空 Muyu 的「强制直连白名单」，让自家服务器流量也走代理
  （解决 Clash fake-ip 与直连冲突导致的「无法连接 Muyu」）
- 保留网络监控功能不变


## v1.6 — 2026-11-25

- 适配 Muyu **2.0.5**：门禁函数再次改名（`kW`→`TW`、`xze`→`Tze`、`AW`→`EW`）
- `patch.py` 改为**完全不依赖函数名**，按函数体特征匹配并捕获实际名字
- 翻译拦截的 `send` 锚点也放宽（`randomUUID` 前的变量名不再固定）


## v1.6.2 — 2026-11-23

- 修复「自动修复」勾选框被当成输入框拉满整行、文案挤到右侧

## v1.6.1 — 2026-11-23

- 检查更新只认助手 tag（`v1.x`），不再被 `muyu-v2.0.x` 归档 Release 干扰
- Muyu 启动时也会自动检测补丁（官方更新后重启即可，不必先点助手）
- 修复「一键恢复」在 2.0.3+ 把入口守卫还原成已改名的 `bze`
- 重启 Muyu 不再卡住面板；翻译脚本随助手版本同步覆盖 `~/.muyu/translation-provider.js`

## v1.6.0 — 2026-11-23

- **自动修复补丁**：助手启动与打开面板时，若补丁不完整则自动执行与「一键修复」相同的流程（含重启 Muyu）
- 菜单栏图标：补丁缺失时显示 **沐!**
- 状态页可开关自动修复；点「一键恢复」会关闭自动修复

## v1.5.2 — 2026-11-23

- 修复应用内「下载并安装」后无法自动重启：安装脚本改为 `nohup` 后台执行，主进程退出后仍能完成替换并 `open`
- 安装改用 `ditto` 拷贝 `.app`，等待旧进程退出后再替换；日志写入 `~/Library/Logs/MuyuHelper-update.log`

## v1.5.1 — 2026-11-23

- 修复「关于」页助手版本号始终显示 v1.0（未绑定 `self.version`）

## v1.5 — 2026-11-23

- 验证适配 Muyu **2.0.4**（6 处锚点与 2.0.3 一致，`patch.py` 无需改动）
- 兼容检测优化：除已验证列表外，2.0.x 若能定位三个目标文件也视为可用
- 归档 Muyu 2.0.4 安装包至 Gitee Releases（`muyu-v2.0.4`）

## v1.4 — 2026-11-22

- 「一键修复 / 一键恢复」按钮下方加说明文字，避免误操作

## v1.3 — 2026-11-22

- 新增「版本」标签页：列出所有归档的 Muyu 历史版本
- 应用内一键下载：自动下载全部分片 → 合并 → SHA256 校验 → 保存到下载文件夹
- 断点续传：已下载完的分片会保留，网络中断只需重下失败的那一片
- 失败自动重试（每片最多 6 次，指数退避）
- 下载进度条 + 取消 + 打开文件夹


## v1.2 — 2026-11-22

- 改为**菜单栏下拉面板**（像 magpie 一样点图标弹出），不再占用独立窗口
- 面板内三个标签页：状态 / 翻译 / 关于
- 修掉日期解析（带微秒的 ISO8601 时间）


## v1.1 — 2026-11-22

- **全新图形界面**：magpie 风格的可视化面板（状态 / 翻译 / 关于 三个标签页）
- **版本兼容检测**：自动读取 Muyu 版本，未验证版本会在顶部弹黄色警告
- **应用内更新**：从 Gitee Releases 检查并下载新版，自动替换安装并重启
- 补丁状态可视化：6 个补丁点，一眼看出哪些生效
- 账号 Pro 状态、Muyu 进程、翻译调用日志都在面板里
- 菜单栏图标点击即可唤出面板


## v1.0 — 2026-11-22

首个版本。

- Pro 解锁：kW / Pro 判定 / 入口守卫 / 侧栏徽章 共 4 处
- 翻译接管：拦截 `/api/v1/translations`，支持任意 OpenAI 兼容接口
- 通道策略：`auto`（官方优先，失败回落）/ `official` / `local`
- 菜单栏 App：一键修复、一键恢复、翻译设置、测试翻译、重启 Muyu
- 版本自适应：按内容特征定位文件、按正则匹配锚点
- 适配 Muyu 2.0.1 与 2.0.3（2.0.3 中 `bze` 已改名 `xze`；2.0.4 沿用同一套锚点）
