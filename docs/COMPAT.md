# 版本适配说明

## 支持的版本

| Muyu 版本 | 状态 | 备注 |
|---|---|---|
| 2.0.1 | ✅ 已验证 | `bze` 为 Pro 判定函数名 |
| 2.0.3 | ✅ 已验证 | `bze` 改名 `xze`，`AW` 调用随之变化 |
| 2.0.5 | ✅ 已验证 | `kW`→`TW`、`xze`→`Tze`、`AW`→`EW`；脚本已改为完全不依赖函数名 |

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
