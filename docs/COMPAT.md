# 版本适配说明

## 支持的版本

| Muyu 版本 | 状态 | 备注 |
|---|---|---|
| 2.0.1 | ✅ 已验证 | `bze` 为 Pro 判定函数名 |
| 2.0.3 | ✅ 已验证 | `bze` 改名 `xze`，`AW` 调用随之变化 |
| 2.0.5 | ✅ 已验证 | `kW`→`TW`、`xze`→`Tze`、`AW`→`EW`；脚本已改为完全不依赖函数名 |
| 2.2.0（Windows x64） | ✅ 已验证 | 门禁改为 `Rir` / `zir` / `Bir` 并移入 `client-*.js`；翻译客户端在 `app.asar` 内；用 `patch-win.mjs` |
| 2.2.2（Windows x64） | ✅ 已验证 | 锚点与 2.2.0 完全一致；门禁改名 `TTr` / `ETr` / `DTr`（`client-BAxmIiEu.js`），徽章 `App-Bfx9CxrG.js`，翻译客户端 `packed-backend-startup-lfZTHx26.js` |
| 2.2.4（Windows x64） | ✅ 已验证 | 锚点与 2.2.2 一致；门禁改名 `FTr` / `ITr` / `LTr`（`client-HnGeOVlq.js`），徽章 `App-DZFJGjbu.js`，翻译客户端 `packed-backend-startup-B5fg_o6e.js`；翻译请求新增 `terms` 字段（已适配） |

## 网络补丁（直连白名单）

Muyu 把 `muyu.pansent.site` / `relay.muyu.pansent.site` 设为「永远直连」，配合 Clash 的 fake-ip
会出现「请求发了但连不上」。补丁会清空这两个名单：

- `out/main/chunks/browser-identity-mode-store-*.js`：`var Xx=[...]` → `var Xx=[]`
- `out/shared/muyu/muyu-direct-hosts.js`：`MUYU_DIRECT_HOSTS = [...]` → `[]`

**默认不启用**。只在极端情况下手动使用：

```bash
python3 patch.py --net on    # 让 Muyu 服务器走代理
python3 patch.py --net off   # 恢复原生直连（默认）
```

注意：2.0.5 曾出现「无法连接 Muyu」，最终定位为补丁写死 `d.randomUUID` 的 bug，
与网络无关。这个开关仅作为特殊代理环境的备用手段，不在界面暴露。
| 2.0.4 | ✅ 已验证 | 锚点与 2.0.3 一致（`xze` / `AW`），仅构建 hash 变化 |
| 其他 2.0.x | ⚠️ 大概率可用 | 脚本按内容特征识别，锚点不变即可 |

## Muyu 2.2.0（Windows）适配说明

2026-12-26 在 Muyu 2.2.0（Windows x64，`D:\muyu`）上适配并验证，脚本为 `patch-win.mjs`（Node ≥ 18）。

| 项目 | 2.0.x（macOS） | 2.2.0（Windows） |
|---|---|---|
| 门禁 bundle | `renderer/assets/store-*.js`（`kW`/`xze`/`AW`） | `renderer/assets/client-PQOZ1fa4.js`（`Rir`/`zir`/`Bir`，函数体锚点与旧版一致） |
| 侧栏徽章 | `renderer/assets/App-*.js` | `renderer/assets/App-C2Y_oPRP.js`，锚点不变（`if(!i.access.activeUntil)return{...}`） |
| 翻译客户端 | `.unpacked/out/main/chunks/browser-identity-mode-store-*.js` | `app.asar → out/main/chunks/packed-backend-startup-BStoQe-J.js`（`var hee=class{...}`，导出名 `HQt`） |
| 翻译锚点 | `async send(e){let t=(0,X.randomUUID)()` + `async json(e){...}` | 同一套正则，在 packed chunk 内各命中 1 次 |
| 账号状态 | `~/Library/Application Support/Muyu/muyu/account.json` | `%APPDATA%\Muyu\muyu\account.json`（`auto` 模式用） |

要点：

- 2.2.0 的服务器客户端类（`send()` 所在，导出别名 `HQt`）打包在 `app.asar` 里（packed，非 `.unpacked`）。
  `patch-win.mjs` 读取 asar header，改写该 chunk 后重打包：重新计算 header 字符串长度 / pickle 长度、
  全部 packed 文件 offset、被改文件的 SHA256 integrity（4MB 分块），校验 79 个 packed 文件后替换 `app.asar`。
  实测：未改动重打包与原 asar 逐字节一致；打补丁后的 asar 校验通过且 Muyu 正常启动。
- Muyu.exe 的 fuse wire：`01 09 1011000011`，`EnableEmbeddedAsarIntegrityValidation` 处于关闭状态；
  但脚本仍按 asar 规范更新了 header 里的 integrity。
- 注入逻辑与旧版一致：`official` / `local` / `auto`（官方 Pro 有效先走官方，失败回落本地；Pro 失效直接本地）；
  配置仍为 `~/.muyu/translation-provider.json`，网关脚本为 `~/.muyu/translation-provider.js`（应用时自动同步）。
- 备份目录：`backup/2.2.0-win32/`（`app.asar.orig`、`client-PQOZ1fa4.js.orig`、`App-C2Y_oPRP.js.orig`）。
- 验证流程：`node patch-win.mjs --check` → `node patch-win.mjs` → `--check` 三行「无需改动」→ 重启 Muyu →
  `node patch-win.mjs --revert` → 三份文件 SHA256 与原件一致。
- 未移植：旧版 `--net`（`muyu-direct-hosts` / 内联直连白名单）在 2.2.0 中结构已变，Windows 脚本不提供该开关。

## Muyu 2.2.4（Windows）适配说明

2026-12-29 在 Muyu **2.2.4**（Windows x64，`D:\muyu`，asar 29344066 字节）上适配验证：7 项补丁锚点全部命中，`patch-win.mjs` 无需改正则。

| 目标 | 2.2.2 | 2.2.4 |
|---|---|---|
| 门禁 bundle | `client-BAxmIiEu.js`（`TTr` / `ETr` / `DTr`） | `client-HnGeOVlq.js`（`FTr` / `ITr` / `LTr`，函数体锚点不变） |
| 侧栏徽章 | `App-Bfx9CxrG.js` | `App-DZFJGjbu.js`（锚点不变） |
| 翻译客户端 | `packed-backend-startup-lfZTHx26.js` | `packed-backend-startup-B5fg_o6e.js` |
| 遥测 | `main-runtime.js` | 同左，`telemetry:track` 处理器锚点不变（尾部压缩标识符改名） |

相对 2.2.2 的字段变化：

- **翻译请求新增 `terms: string[]`**：`main-runtime` 的 `cleanUpSpoken(e,t,terms)` 把语音词典术语（`{term}`，最多 50 条）并入 `POST /api/v1/translations`，此时 `purpose = SPOKEN_PROMPT_FOR_AI`、`source == target`。上游需做「口语清理」而不是翻译：修正标点/大小写/口语数字，保持原语言与措辞，并按术语表拼写专有名词。本地网关已适配（专用清理提示词 + `Spell these names and terms exactly like this: ...`；`terms` 参与缓存键 / 并发去重；同语种清理不再短路）。
- `/api/v1/ip-report` **已从 2.2.4 移除**（main-runtime 0 次出现）；`/api/v1/suggestions` 请求体仍为 `{turns, language?}`，占位逻辑照常工作。
- `account.json` 的 `access`（`state` / `activeUntil`）与 `banned` 未变，3 处门禁与徽章逻辑照常命中；`telemetry:track` 处理器逻辑未变（仅压缩后的标识符改名，selftest 已改为不依赖标识符名）。
- 新增官方客服会话接口 `/api/v1/support`、`/api/v1/support/messages`、`/api/v1/support/events`、`/api/v1/support/read`、`/api/v1/support/pictures/...`（补丁不拦截，照常透传）；渲染层新增 `muyu.renewal.*` / `muyu.limits.*` 展示文案与设置项 `muyuRenewalDates`，与补丁无关。
- **网络面板代理图标兜底**（`main-runtime.js` 的 `Qg()`，补丁 v3，标记 `/*muyu:proxyicon:v3*/`）：
  - 第一步（v1）：代理客户端以管理员 / 服务权限运行时，进程快照的 commandLine 退化为裸 exe 名（如 `FlClashCore.exe`），`Bg()` 找不到完整路径；补丁在路径无效时按 `Jg()` 识别出的客户端名兜底解析常见安装位置（含各盘符 `X:\FlClash\FlClash.exe`）。
  - 第二步（v3，真正原因）：即使路径正确（实测 `D:\FlClash\FlClash.exe`、`exists=true`），Electron 的 `app.getFileIcon()` 对 FlClash.exe 返回的 `isEmpty=false` 的 32×32 图标其实是 **Windows 通用「应用程序」占位图标**（蓝白窗口），不是 FlClash 的红色 F 图标；而 Windows Shell 的 `SHGetFileInfo` / `System.Drawing.Icon::ExtractAssociatedIcon` 能取到红色 F 真实图标。v3 改用 PowerShell + `ExtractAssociatedIcon` 提取 PNG dataURL 并按路径缓存，失败才回退 `Ug()`。
  - 调试证据（v2 日志）：`port=7897 pid=39292 · entryCmd="FlClashCore.exe" a=FlClash · Bg="D:\\FlClash\\FlClash.exe" exists=true · direct getFileIcon empty=false size=32x32`。
- 备份目录：`backup/2.2.4-win32/`。

## 上报策略（仅 Windows `patch-win.mjs`）

> 当前策略：IP 按真实出口原样上报；对话建议做占位拟态；主进程遥测直接短接禁用。

| 位置 | 处理 | 方式 |
|---|---|---|
| `app.asar → out/main/chunks/packed-backend-startup-*.js` | `POST /api/v1/ip-report` | 原样透传，使用 Muyu 真实出口 IP 上报（不再伪造 IP，也不再读写 `~/.muyu/anti-detect.json`）；**Muyu 2.2.4 已移除该接口**，无需处理 |
| 同上 | `POST /api/v1/suggestions` | 照常请求服务器，但 `body.turns` 替换为无害占位对话，真实聊天不外发，仍返回服务器真实建议 |
| `app.asar → out/main/main-runtime.js` | 遥测 IPC `telemetry:track` | 处理器入口即 `if(1/*muyu:notele*/)return!1;`，直接短路，不进入后端遥测上报 |
| `app.asar → out/main/main-runtime.js` | 网络面板代理软件图标 `Qg()` | 拿不到完整 exe 路径时按客户端名兜底解析；图标改用 Windows Shell `ExtractAssociatedIcon` 提取真实 PNG dataURL（缓存），失败再回退 `app.getFileIcon()`；标记 `/*muyu:proxyicon:v3*/` |

要点：

- 不是所有 `/api/v1/*` 都拦：`/api/v1/account`、`/api/v1/translations`（`official`/`auto` 官方优先时）等照常透传。
- `ip-report` 必须用真实出口 IP：伪造 IP 会干扰 Muyu 自身的网络监控 / 出口一致性检测，可能导致核心网络功能异常。
- `--revert` 会一并还原：`/*muyu:antiban*/` 包装被移除，回滚后 `app.asar` SHA256 与原版一致。

## 助手本地 API（v1.11，供灵动岛 / 旧面板）

| 接口 | 说明 |
|---|---|
| `GET /api/ping` | 探活，返回 `{app, version}` |
| `GET /api/state` | 完整状态：Muyu 版本/运行、补丁 items、账号、翻译配置、autoPatch、自版本 |
| `GET /api/calls` | 解析 `~/.muyu/provider.log` 的 `CALL {json}` 行，返回最近 24 条调用（时间/耗时/成功/原文·译文摘要） |
| `POST /api/test` | `{service:{baseUrl,model,apiKey,mode,enabled}}` 草稿配置实测连接（不落盘），返回 `{ok, ms, message}` |
| `POST /api/translate` | `{text, target, source?, purpose?}`，走当前 provider 配置，SSE 透传 `snapshot`/`done`/`error` |
| `POST /api/cmd` | 老接口：`init/refresh/apply/revert/restart/setAutoPatch/saveConfig/test/openConfigDir/openLog/quit` 等 |

- 所有响应带 `Access-Control-Allow-Origin: *` 并支持 `OPTIONS` 预检（服务只绑定 127.0.0.1），供 Tauri WebView（`http://tauri.localhost`）和 `localhost:5178` 预览跨源调用。
- `provider/translation-provider.js` 的 `handle(req, cfgOverride)` 支持传入配置对象覆盖（草稿测试）；兼容旧注入包装的 `handle(req, this)` 调用。
- 启动时自动把 `provider/translation-provider.js` 同步到 `~/.muyu/`。

## 适配了什么

新版把 Pro 判定函数从 `bze` 改名成了 `xze`：

```js
// 2.0.1
function bze(e,t){ ... return kW(e) && (n===null||Number.isNaN(n)||n>t) }
function AW(e,t){ ... return n ? bze(n,t) : !1 }

// 2.0.3
function xze(e,t){ ... return kW(e) && (n===null||Number.isNaN(n)||n>t) }
function AW(e,t){ ... return n ? xze(n,t) : !1 }
```

2.0.5 又改了一次名字：`kW`→`TW`、`xze`→`Tze`、`AW`→`EW`。

所以 `patch.py` **完全不依赖函数名**，用「函数体特征」匹配，捕获实际名字后再替换：

```python
RE_KW  = re.compile(r"function (\w+)\(e\)\{return!e\.banned&&e\.access\.state!==`expired`&&e\.access\.state!==`none`\}")
RE_PRO = re.compile(r"function (\w+)\(e,t\)\{let n=e\.access\.activeUntil\?Date\.parse\(e\.access\.activeUntil\):null;return (\w+)\(e\)&&\(n===null\|\|Number\.isNaN\(n\)\|\|n>t\)\}")
```

捕获函数名后按原样替换，改名不影响。

## 定位策略

不依赖文件名（Muyu 每次构建 hash 都会变），按内容特征找：

| 目标 | 特征 |
|---|---|
| renderer store | 文件名 `store-*.js` 且内容含 `function kW(e)` |
| renderer App | 文件名 `App-*.js` 且含 `muyu.upgrade.notice` 或 `muyu.sidebarAccount.daysLeft` |
| main server client | `browser-identity-mode-store-*.js` 且含 `X-Request-Id` |

## 修了什么（6 处）

| # | 位置 | 改动 |
|---|---|---|
| 1 | store | `kW(e)` → `return!0` |
| 2 | store | Pro 判定（`bze`/`xze`）→ `return!0` |
| 3 | store | `AW` 入口守卫 → `return!0` |
| 4 | App | 侧栏徽章 → 恒显「Muyu Pro」 |
| 5 | chunk | `send` → `__muyuSend`（保留原实现） |
| 6 | chunk | 注入新的 `send`：按通道策略分流翻译请求 |

## 翻译通道伪代码

```
send(req):
  if req.path != '/api/v1/translations': return __muyuSend(req)

  cfg = 读 ~/.muyu/translation-provider.json
  if 没配置 or enabled=false: return __muyuSend(req)

  if mode == 'official' or 本地不可用: return __muyuSend(req)
  if mode == 'local': return 本地翻译(req)

  # auto
  if 官方Pro有效(account.json):
      try: return __muyuSend(req)        # 官方优先
      catch: pass                        # 失败回落
  return 本地翻译(req)
```

## 升级后自检

```bash
python3 patch.py --check
```

输出 `无需改动` = 补丁正常；输出 `需要处理: ...` = 补丁被覆盖，点「一键修复」；
输出 `未找到` = Muyu 结构大改，需要更新本脚本。
