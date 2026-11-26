#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Muyu 修复脚本（Pro 解锁 + 翻译接管）
- 按内容特征定位文件，不依赖 hash 文件名
- 按正则匹配锚点，适配 2.0.x 系列（已验证 2.0.1 / 2.0.3 / 2.0.4）
用法: python3 patch.py [--revert] [--check]
"""
import os, re, sys, shutil, hashlib, datetime

APP = "/Applications/Muyu.app"
OUT = os.path.join(APP, "Contents/Resources/app.asar.unpacked/out")
ASSETS = os.path.join(OUT, "renderer/assets")
CHUNKS = os.path.join(OUT, "main/chunks")
BACKUP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "backup")

def log(msg): print(msg)

# ---------- 定位 ----------
def find_one(folder, pred, label):
    if not os.path.isdir(folder): return None
    hits = []
    for name in os.listdir(folder):
        if not name.endswith(".js") or name.endswith(".map"): continue
        p = os.path.join(folder, name)
        try: s = open(p, encoding="utf-8", errors="replace").read()
        except Exception: continue
        if pred(s, name): hits.append((p, s))
    if not hits: return None
    # 优先名字最像的
    hits.sort(key=lambda x: len(x[0]))
    return hits[0][0]

def locate():
    """按内容特征定位，不依赖文件名和函数名。"""
    import re as _re
    kw_body = _re.compile(r"function \w+\(e\)\{return!e\.banned&&e\.access\.state!==`expired`&&e\.access\.state!==`none`\}")
    store = find_one(
        ASSETS,
        lambda s, n: n.startswith("store-") and (kw_body.search(s) or "/*muyu:active*/" in s),
        "store")
    appjs = find_one(ASSETS, lambda s, n: n.startswith("App-") and ("muyu.upgrade.notice" in s or "muyu.sidebarAccount.daysLeft" in s), "App")
    chunk = find_one(CHUNKS, lambda s, n: n.startswith("browser-identity-mode-store-") and "X-Request-Id" in s, "chunk")
    return store, appjs, chunk

# ---------- 规则 ----------
RE_KW = re.compile(r"function (\w+)\(e\)\{return!e\.banned&&e\.access\.state!==`expired`&&e\.access\.state!==`none`\}")
RE_PRO = re.compile(r"function (\w+)\(e,t\)\{let n=e\.access\.activeUntil\?Date\.parse\(e\.access\.activeUntil\):null;return (\w+)\(e\)&&\(n===null\|\|Number\.isNaN\(n\)\|\|n>t\)\}")
RE_AW = re.compile(r"function (\w+)\(e,t\)\{let n=e\?\.state===`signed-in`\|\|e\?\.state===`offline`\?e\.account:null;return n\?(\w+)\(n,t\):!1\}")
RE_BADGE = re.compile(r"if\(!(\w+)\.access\.activeUntil\)return\{name:(\w+),initial:(\w+),tone:`muted`,standing:(\w+)\(`muyu\.account\.active`,`Muyu Pro`\)\};")

MARK_KW = "/*muyu:active*/"
MARK_PRO = "/*muyu:pro*/"
MARK_AW = "/*muyu:gate*/"
MARK_BADGE = "/*muyu:badge*/"

def patch_store(src, revert):
    changed = []
    if revert:
        # 先还原 kW（名字从占位符里取）
        m = re.search(r"function (\w+)\(e\)\{return!0" + re.escape(MARK_KW) + r"\}", src)
        if m:
            src = src.replace(m.group(0), f"function {m.group(1)}(e){{return!e.banned&&e.access.state!==`expired`&&e.access.state!==`none`}}")
            changed.append("kW 还原")
        kw = re.search(r"function (\w+)\(e\)\{return!e\.banned", src)
        kw_name = kw.group(1) if kw else "kW"
        m = re.search(r"function (\w+)\(e,t\)\{return!0" + re.escape(MARK_PRO) + r"\}", src)
        if m:
            name = m.group(1)
            src = src.replace(m.group(0), f"function {name}(e,t){{let n=e.access.activeUntil?Date.parse(e.access.activeUntil):null;return {kw_name}(e)&&(n===null||Number.isNaN(n)||n>t)}}")
            changed.append("Pro 判定还原")
        pro = re.search(r"function (\w+)\(e,t\)\{let n=e\.access\.activeUntil", src)
        pro_name = pro.group(1) if pro else "bze"
        m = re.search(r"function (\w+)\(e,t\)\{return!0" + re.escape(MARK_AW) + r"\}", src)
        if m:
            name = m.group(1)
            src = src.replace(m.group(0), f"function {name}(e,t){{let n=e?.state===`signed-in`||e?.state===`offline`?e.account:null;return n?{pro_name}(n,t):!1}}")
            changed.append("入口守卫还原")
        return src, changed

    m = RE_KW.search(src)
    if m:
        src = src.replace(m.group(0), f"function {m.group(1)}(e){{return!0{MARK_KW}}}")
        changed.append("账号可用判定 " + m.group(1))
    m = RE_PRO.search(src)
    if m:
        src = src.replace(m.group(0), f"function {m.group(1)}(e,t){{return!0{MARK_PRO}}}")
        changed.append("Pro 判定 " + m.group(1))
    m = RE_AW.search(src)
    if m:
        src = src.replace(m.group(0), f"function {m.group(1)}(e,t){{return!0{MARK_AW}}}")
        changed.append("入口守卫 " + m.group(1))
    return src, changed

def patch_app(src, revert):
    if revert:
        new = src.replace("if(!0)return{name:a,initial:o,tone:`muted`,standing:n(`muyu.account.active`,`Muyu Pro`)};",
                          "if(!i.access.activeUntil)return{name:a,initial:o,tone:`muted`,standing:n(`muyu.account.active`,`Muyu Pro`)};")
        return new, (["侧栏徽章还原"] if new != src else [])
    m = RE_BADGE.search(src)
    if not m: return src, []
    return src.replace(m.group(0), "if(!0)return{name:a,initial:o,tone:`muted`,standing:n(`muyu.account.active`,`Muyu Pro`)};"), ["侧栏徽章"]

RE_SEND = re.compile(r"async send\(e\)\{let t=\(0,[A-Za-z0-9_$]*\.randomUUID\)\(\)")
RE_JSON = re.compile(r"async json\(e\)\{return await\(await this\.send\(e\)\)\.json\(\)\}")

def wrap_code():
    # 通道策略：
    #   official = 只用官方
    #   local    = 只用本地
    #   auto     = 官方 Pro 有效 -> 先走官方，失败自动回落本地；Pro 失效 -> 直接本地
    js = (
        "async send(e){"
        "if(!(e&&e.path===`/api/v1/translations`))return this.__muyuSend(e);"
        "let P,O,S,cfg=null,mod=null,localReady=!1;"
        "try{"
        "P=require(`node:path`),O=require(`node:os`),S=require(`node:fs`);"
        "let D=P.join(O.homedir(),`.muyu`),C=P.join(D,`translation-provider.json`);"
        "mod=P.join(D,`translation-provider.js`);"
        "if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,`utf8`))}catch{}}"
        "if(!cfg||cfg.enabled===!1)return this.__muyuSend(e);"
        "localReady=S.existsSync(mod)&&!!cfg.apiKey;"
        "let mode=cfg.mode||`auto`;"
        "if(mode===`official`||!localReady)return this.__muyuSend(e);"
        "if(mode!==`local`){"
        "let active=!1;"
        "try{"
        "let A=JSON.parse(S.readFileSync(P.join(O.homedir(),`Library/Application Support/Muyu/muyu/account.json`),`utf8`));"
        "let st=A&&A.access&&A.access.state,until=A&&A.access&&A.access.activeUntil?Date.parse(A.access.activeUntil):null;"
        "active=!A.banned&&st!==`expired`&&st!==`none`&&!(until&&!Number.isNaN(until)&&until<=Date.now())"
        "}catch{}"
        "if(active){try{return await this.__muyuSend(e)}catch(err){console.warn(`[muyu] 官方翻译失败，回落本地`,err&&err.message)}}"
        "}"
        "delete require.cache[require.resolve(mod)];"
        "let p=require(mod);"
        "if(p&&typeof p.handle===`function`){let r=await p.handle(e,this);if(r)return r}"
        "}catch(err){"
        "let msg=String((err&&err.message)||err);"
        "return new Response(`event: error\\ndata: ${JSON.stringify({code:`unavailable`,message:`本地翻译: `+msg})}\\n\\n`,"
        "{status:200,headers:{'Content-Type':`text/event-stream`}})"
        "}"
        "return this.__muyuSend(e)"
        "}"
    )
    return js

def patch_chunk(src, revert):
    if revert:
        new = re.sub(r"async __muyuSend\(e\)\{", "async send(e){", src)
        new = new.replace(wrap_code(), "async json(e){return await(await this.send(e)).json()}")
        return new, (["翻译拦截还原"] if new != src else [])
    changed = []
    if "async __muyuSend(e){" not in src:
        m = RE_SEND.search(src)
        if not m: return src, []
        replacement = "async __muyuSend(e){" + m.group(0)[len("async send(e){"):]
        src = src.replace(m.group(0), replacement)
        changed.append("send 改名")
    if "async __muyuSend(e){" in src and wrap_code() not in src:
        m = RE_JSON.search(src)
        if m:
            src = src.replace(m.group(0), wrap_code() + "async json(e){return await(await this.send(e)).json()}")
            changed.append("翻译拦截注入")
    return src, changed

# ---------- 直连白名单（网络监控兼容）----------
# Muyu 把自家服务器设为「永远直连」，与 Clash 的 fake-ip 冲突。
# 清空这个列表，让请求走用户已配好的代理。

RE_DIRECT_CHUNK = re.compile(r"var (\w+)=\[`muyu\.pansent\.site`,`relay\.muyu\.pansent\.site`\];")
RE_DIRECT_SHARED = re.compile(r"exports\.MUYU_DIRECT_HOSTS = \['muyu\.pansent\.site',\s*'relay\.muyu\.pansent\.site'\];")

def patch_direct_hosts(revert):
    changed = []
    # 1) chunk 内的内联副本
    for name in os.listdir(CHUNKS):
        if not name.endswith(".js"):
            continue
        path = os.path.join(CHUNKS, name)
        src = open(path, encoding="utf-8", errors="replace").read()
        if revert:
            if "/*muyu:direct*/" not in src:
                continue
            new = re.sub(r"var (\w+)=\[\]/\*muyu:direct\*/;",
                         r"var \1=[`muyu.pansent.site`,`relay.muyu.pansent.site`];", src)
        else:
            if "/*muyu:direct*/" in src:
                continue
            m = RE_DIRECT_CHUNK.search(src)
            if not m:
                continue
            new = src.replace(m.group(0), f"var {m.group(1)}=[]/*muyu:direct*/;")
        if new != src:
            backup_once(path)
            open(path, "w", encoding="utf-8").write(new)
            changed.append(name)

    # 2) shared/muyu/muyu-direct-hosts.js
    shared = os.path.join(OUT, "shared/muyu/muyu-direct-hosts.js")
    if os.path.exists(shared):
        src = open(shared, encoding="utf-8", errors="replace").read()
        if revert:
            if "/*muyu:direct*/" in src:
                new = src.replace("exports.MUYU_DIRECT_HOSTS = []; /*muyu:direct*/",
                                  "exports.MUYU_DIRECT_HOSTS = ['muyu.pansent.site', 'relay.muyu.pansent.site'];")
            else:
                new = src
        else:
            if "/*muyu:direct*/" in src:
                new = src
            else:
                m = RE_DIRECT_SHARED.search(src)
                new = src.replace(m.group(0), "exports.MUYU_DIRECT_HOSTS = []; /*muyu:direct*/") if m else src
        if new != src:
            backup_once(shared)
            open(shared, "w", encoding="utf-8").write(new)
            changed.append("muyu-direct-hosts.js")
    return changed

# ---------- 主流程 ----------
def backup_once(path):
    os.makedirs(BACKUP, exist_ok=True)
    dst = os.path.join(BACKUP, os.path.basename(path) + ".orig")
    if not os.path.exists(dst):
        shutil.copy2(path, dst)

def main():
    if "--net" in sys.argv:
        i = sys.argv.index("--net")
        val = sys.argv[i + 1] if len(sys.argv) > i + 1 else "on"
        changed = patch_direct_hosts(val == "off")
        if changed:
            print(("已关闭网络兼容（恢复直连）" if val == "off" else "已开启网络兼容（走代理）") + "：" + ", ".join(changed))
        else:
            print("网络补丁已是目标状态，无需改动")
        return 0

    revert = "--revert" in sys.argv
    check = "--check" in sys.argv
    store, appjs, chunk = locate()
    log("=" * 56)
    log("Muyu 修复脚本  " + datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    log(f"store : {os.path.basename(store) if store else '未找到'}")
    log(f"App   : {os.path.basename(appjs) if appjs else '未找到'}")
    log(f"chunk : {os.path.basename(chunk) if chunk else '未找到'}")
    log("=" * 56)
    if not (store and appjs and chunk):
        log("✗ 关键文件缺失，Muyu 可能未安装或结构大改")
        return 1

    plan = []
    for label, path, fn in (("store", store, patch_store), ("App", appjs, patch_app), ("chunk", chunk, patch_chunk)):
        src = open(path, encoding="utf-8", errors="replace").read()
        new, changed = fn(src, revert)
        plan.append((label, path, src, new, changed))

    if check:
        for label, path, src, new, changed in plan:
            log(f"[{label}] {'需要处理: ' + ', '.join(changed) if changed else '无需改动'}")
        return 0

    total = 0
    for label, path, src, new, changed in plan:
        if new == src:
            log(f"[{label}] 无变化")
            continue
        backup_once(path)
        open(path, "w", encoding="utf-8").write(new)
        total += len(changed)
        log(f"[{label}] ✓ {', '.join(changed)}  ({os.path.basename(path)})")
    net_changed = patch_direct_hosts(revert)
    if net_changed:
        total += len(net_changed)
        log(f"[net] ✓ 直连白名单{'还原' if revert else '清空'}: {', '.join(net_changed)}")

    log("-" * 56)
    log(("回滚完成" if revert else "修复完成") + f"，共 {total} 处")
    return 0

if __name__ == "__main__":
    sys.exit(main())
