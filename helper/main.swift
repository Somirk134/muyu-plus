// Muyu 助手 —— 可视化面板（magpie 风格）
import Cocoa
import WebKit
import CryptoKit

let APP = "/Applications/Muyu.app"
let OUT = APP + "/Contents/Resources/app.asar.unpacked/out"
let ASSETS = OUT + "/renderer/assets"
let CHUNKS = OUT + "/main/chunks"
let MUYU_DIR = (("~/.muyu") as NSString).expandingTildeInPath
let CONFIG = MUYU_DIR + "/translation-provider.json"
let HELPER_CFG = MUYU_DIR + "/helper.json"
let LOG = MUYU_DIR + "/provider.log"
let REPO = "lancemorii-git/muyu-plus"
let SELF_VERSION = "1.7"
let SUPPORTED = ["2.0.1", "2.0.3", "2.0.4", "2.0.5"]

func muyuCompatible(_ version: String?) -> Bool {
    guard let version = version, !version.isEmpty else { return false }
    if SUPPORTED.contains(version) { return true }
    // 2.0.x：锚点未改时，定位到三个目标文件即视为可用
    if version.hasPrefix("2.0."),
       storeFile() != nil, appFile() != nil, chunkFile() != nil { return true }
    return false
}

func shellQuote(_ s: String) -> String {
    "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
}

func sh(_ args: [String]) -> (Int32, String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: args[0])
    p.arguments = Array(args.dropFirst())
    let pipe = Pipe(); p.standardOutput = pipe; p.standardError = pipe
    do { try p.run() } catch { return (-1, "\(error)") }
    p.waitUntilExit()
    let d = pipe.fileHandleForReading.readDataToEndOfFile()
    return (p.terminationStatus, String(data: d, encoding: .utf8) ?? "")
}

func findNode() -> String? {
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    var list = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
    if let dirs = try? FileManager.default.contentsOfDirectory(atPath: home + "/.nvm/versions/node") {
        for d in dirs.sorted(by: >) { list.append("\(home)/.nvm/versions/node/\(d)/bin/node") }
    }
    return list.first { FileManager.default.isExecutableFile(atPath: $0) }
}

func readJSON(_ path: String) -> [String: Any] {
    guard let d = FileManager.default.contents(atPath: path),
          let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
    return j
}

func readText(_ path: String) -> String {
    (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
}

func muyuVersion() -> String? {
    guard let d = NSDictionary(contentsOfFile: APP + "/Contents/Info.plist"),
          let v = d["CFBundleShortVersionString"] as? String else { return nil }
    return v
}

func storeFile() -> String? {
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: ASSETS) else { return nil }
    let body = try? NSRegularExpression(pattern: "function \\w+\\(e\\)\\{return!e\\.banned")
    for n in names where n.hasPrefix("store-") && n.hasSuffix(".js") {
        let p = ASSETS + "/" + n
        let text = readText(p)
        if text.contains("/*muyu:active*/") { return p }
        if let r = body {
            let range = NSRange(text.startIndex..., in: text)
            if r.firstMatch(in: text, range: range) != nil { return p }
        }
    }
    return nil
}

func appFile() -> String? {
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: ASSETS) else { return nil }
    for n in names where n.hasPrefix("App-") && n.hasSuffix(".js") {
        let p = ASSETS + "/" + n
        let s = readText(p)
        if s.contains("muyu.upgrade.notice") || s.contains("muyu.sidebarAccount.daysLeft") { return p }
    }
    return nil
}

func chunkFile() -> String? {
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: CHUNKS) else { return nil }
    for n in names where n.hasPrefix("browser-identity-mode-store-") && n.hasSuffix(".js") {
        let p = CHUNKS + "/" + n
        if readText(p).contains("X-Request-Id") { return p }
    }
    return nil
}

func isRunning() -> [Int] {
    let (_, out) = sh(["/usr/bin/pgrep", "-f", APP + "/Contents/MacOS/Muyu"])
    return out.split(separator: "\n").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
}

func readHelperCfg() -> [String: Any] {
    var cfg = readJSON(HELPER_CFG)
    if cfg["autoPatch"] == nil { cfg["autoPatch"] = true }
    return cfg
}

func writeHelperCfg(_ patch: [String: Any]) {
    var cfg = readJSON(HELPER_CFG)
    for (k, v) in patch { cfg[k] = v }
    try? FileManager.default.createDirectory(atPath: MUYU_DIR, withIntermediateDirectories: true)
    if let d = try? JSONSerialization.data(withJSONObject: cfg, options: [.prettyPrinted, .sortedKeys]) {
        try? d.write(to: URL(fileURLWithPath: HELPER_CFG))
    }
}

func autoPatchEnabled() -> Bool {
    readHelperCfg()["autoPatch"] as? Bool ?? true
}

func patchFullyApplied() -> Bool {
    patchItems().allSatisfy { ($0["ok"] as? Bool) == true }
}

func netPatched() -> Bool {
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: CHUNKS) else { return false }
    for n in names where n.hasPrefix("browser-identity-mode-store-") && n.hasSuffix(".js") {
        if readText(CHUNKS + "/" + n).contains("/*muyu:direct*/") { return true }
    }
    return false
}

func fakeIpDetected() -> Bool {
    let (code, out) = sh(["/usr/bin/dig", "+short", "muyu.pansent.site", "A"])
    guard code == 0 else { return false }
    return out.split(separator: "\n").contains { line in
        let ip = line.trimmingCharacters(in: .whitespaces)
        return ip.hasPrefix("198.18.") || ip.hasPrefix("198.19.")
    }
}

func netMode() -> String {
    (readJSON(HELPER_CFG)["networkMode"] as? String) ?? "auto"
}

func setNetMode(_ mode: String) {
    var cfg = readJSON(HELPER_CFG)
    cfg["networkMode"] = mode
    try? FileManager.default.createDirectory(atPath: MUYU_DIR, withIntermediateDirectories: true)
    if let d = try? JSONSerialization.data(withJSONObject: cfg, options: [.prettyPrinted, .sortedKeys]) {
        try? d.write(to: URL(fileURLWithPath: HELPER_CFG))
    }
}

func patchItems() -> [[String: Any]] {
    let store = storeFile().map(readText) ?? ""
    let app = appFile().map(readText) ?? ""
    let chunk = chunkFile().map(readText) ?? ""
    return [
        ["id": "kW", "ok": store.contains("/*muyu:active*/")],
        ["id": "Pro", "ok": store.contains("/*muyu:pro*/")],
        ["id": "AW", "ok": store.contains("/*muyu:gate*/")],
        ["id": "徽章", "ok": app.contains("if(!0)return{name:a")],
        ["id": "send", "ok": chunk.contains("async __muyuSend(e){")],
        ["id": "翻译", "ok": chunk.contains("e.path===`/api/v1/translations`")],
    ]
}

func accountInfo() -> [String: Any] {
    let a = readJSON(("~/Library/Application Support/Muyu/muyu/account.json" as NSString).expandingTildeInPath)
    let acc = a["access"] as? [String: Any] ?? [:]
    let state = acc["state"] as? String ?? "none"
    let until = acc["activeUntil"] as? String
    var days = -1
    var active = false
    if let u = until {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = f.date(from: u)
        if date == nil {
            f.formatOptions = [.withInternetDateTime]
            date = f.date(from: u)
        }
        if let date = date {
            days = Calendar.current.dateComponents([.day], from: Date(), to: date).day ?? -1
            active = date > Date()
        }
    }
    if state == "expired" || state == "none" { active = false }
    if (a["banned"] as? Bool) == true { active = false }
    return ["state": state, "activeUntil": until ?? "", "daysLeft": days, "active": active]
}

final class Helper: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var popover: NSPopover!
    var web: WKWebView!
    var statusItem: NSStatusItem!
    var outsideMonitor: Any?
    var applyInProgress = false
    var workspaceObs: NSObjectProtocol?
    var pollTimer: Timer?

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.setActivationPolicy(.accessory)
        buildMenuBar()
        buildPopover()
        ensureTranslationProvider()
        updateMenuBarBadge()
        watchMuyu()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.ensureAutoPatch() }

        // 调试：MUYU_SHOW_PANEL=1 时启动即展开面板
        if ProcessInfo.processInfo.environment["MUYU_SHOW_PANEL"] == "1" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { self.showPopover() }
        }
    }

    func watchMuyu() {
        workspaceObs = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification,
            object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let path = app?.bundleURL?.path ?? ""
            let bid = app?.bundleIdentifier ?? ""
            guard path == APP || bid == "site.pansent.muyu" else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                self?.ensureAutoPatch()
                self?.updateMenuBarBadge()
            }
        }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            self?.updateMenuBarBadge()
            self?.ensureAutoPatch()
        }
    }

    func updateMenuBarBadge() {
        let missing = FileManager.default.fileExists(atPath: APP) && !patchFullyApplied()
        statusItem.button?.title = missing ? "沐!" : "沐"
    }

    func ensureTranslationProvider() {
        let dest = MUYU_DIR + "/translation-provider.js"
        let src = resource("translation-provider.js")
        try? FileManager.default.createDirectory(atPath: MUYU_DIR, withIntermediateDirectories: true)
        let srcData = FileManager.default.contents(atPath: src)
        let dstData = FileManager.default.contents(atPath: dest)
        guard let srcData = srcData, srcData != dstData else { return }
        try? FileManager.default.removeItem(atPath: dest)
        try? FileManager.default.copyItem(atPath: src, toPath: dest)
    }

    func ensureAutoPatch() {
        guard autoPatchEnabled(), !applyInProgress, !patchFullyApplied() else { return }
        guard FileManager.default.fileExists(atPath: APP) else { return }
        applyPatch(auto: true)
    }

    // ---------- 菜单栏 ----------
    func buildMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = statusItem.button {
            b.title = "沐"
            b.font = .systemFont(ofSize: 15, weight: .semibold)
            b.action = #selector(toggleWindow)
            b.target = self
        }
    }

    @objc func toggleWindow() {
        if popover.isShown { closePopover() } else { showPopover() }
    }

    // ---------- 弹出面板 ----------
    func buildPopover() {
        let rect = NSRect(x: 0, y: 0, width: 430, height: 640)

        let cfg = WKWebViewConfiguration()
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        cfg.userContentController.add(self, name: "native")
        web = WKWebView(frame: rect, configuration: cfg)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.autoresizingMask = [.width, .height]

        let container = NSView(frame: rect)
        container.wantsLayer = true
        container.layer?.cornerRadius = 14
        container.layer?.masksToBounds = true
        container.addSubview(web)

        let vc = NSViewController()
        vc.view = container

        popover = NSPopover()
        popover.contentViewController = vc
        popover.contentSize = NSSize(width: 430, height: 640)
        popover.behavior = .applicationDefined   // 不因点输入框而收起
        popover.animates = true

        if let res = Bundle.main.resourcePath {
            let url = URL(fileURLWithPath: res + "/ui/index.html")
            web.loadFileURL(url, allowingReadAccessTo: URL(fileURLWithPath: res))
        }
    }

    func showPopover() {
        guard let button = statusItem.button else { return }
        NSApp.activate(ignoringOtherApps: true)
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        popover.contentViewController?.view.window?.makeKey()
        if let w = web.window { w.makeFirstResponder(web) }
        if outsideMonitor == nil {
            outsideMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                self?.closePopover()
            }
        }
        ensureAutoPatch()
        pushState()
    }

    func closePopover() {
        if popover.isShown { popover.performClose(nil) }
        if let m = outsideMonitor { NSEvent.removeMonitor(m); outsideMonitor = nil }
    }

    // ---------- JS 桥 ----------
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "init", "refresh": pushState()
        case "apply": applyPatch(auto: false)
        case "revert": revertPatch()
        case "setAutoPatch":
            if let on = body["enabled"] as? Bool {
                writeHelperCfg(["autoPatch": on])
                if on { ensureAutoPatch() }
                pushState()
            }
        case "restart": restartMuyu()
        case "saveConfig": saveConfig(body)
        case "test": testTranslation()
        case "setNetMode": if let m = body["mode"] as? String { applyNetMode(m) }
        case "listVersions": fetchVersions()
        case "downloadVersion": if let v = body["version"] as? String { downloadVersion(v) }
        case "cancelDownload": downloadCancelled = true
        case "checkUpdate": checkUpdate()
        case "installUpdate": installUpdate()
        case "openUrl": if let u = body["url"] as? String, let url = URL(string: u) { NSWorkspace.shared.open(url) }
        case "openLog": NSWorkspace.shared.open(URL(fileURLWithPath: LOG))
        case "openConfigDir": NSWorkspace.shared.open(URL(fileURLWithPath: MUYU_DIR))
        case "quit": NSApp.terminate(nil)
        default: break
        }
    }

    func js(_ code: String) {
        DispatchQueue.main.async { self.web.evaluateJavaScript(code, completionHandler: nil) }
    }

    func pushState() {
        let v = muyuVersion()
        let items = patchItems()
        let cfg = readJSON(CONFIG)
        let logTail = readText(LOG).split(separator: "\n").suffix(6).joined(separator: "\n")
        let state: [String: Any] = [
            "muyu": [
                "installed": FileManager.default.fileExists(atPath: APP),
                "version": v ?? "—",
                "running": !isRunning().isEmpty,
                "pids": isRunning(),
                "supported": SUPPORTED,
                "compatible": muyuCompatible(v),
            ],
            "patch": ["total": items.count, "items": items],
            "account": accountInfo(),
            "config": [
                "enabled": cfg["enabled"] as? Bool ?? true,
                "mode": cfg["mode"] as? String ?? "auto",
                "baseUrl": cfg["baseUrl"] as? String ?? "",
                "model": cfg["model"] as? String ?? "",
                "hasKey": !(cfg["apiKey"] as? String ?? "").isEmpty,
                "maskedKey": mask(cfg["apiKey"] as? String ?? ""),
            ],
            "logTail": logTail.isEmpty ? "（暂无调用记录）" : logTail,
            "autoPatch": autoPatchEnabled(),
            "self": ["version": SELF_VERSION],
        ]
        if let data = try? JSONSerialization.data(withJSONObject: state),
           let json = String(data: data, encoding: .utf8) {
            js("window.__onState(\(json))")
        }
    }

    func mask(_ k: String) -> String {
        guard k.count > 10 else { return k }
        return k.prefix(4) + String(repeating: "*", count: 8) + k.suffix(4)
    }

    // ---------- 动作 ----------
    func resource(_ n: String) -> String {
        (Bundle.main.resourcePath ?? "") + "/" + n
    }

    func applyPatch(auto: Bool = false) {
        guard !applyInProgress else { return }
        applyInProgress = true
        DispatchQueue.global().async {
            self.ensureTranslationProvider()
            let (code, out) = sh(["/usr/bin/python3", self.resource("patch.py")])
            DispatchQueue.main.async {
                self.applyInProgress = false
                if code == 0 {
                    writeHelperCfg(["autoPatch": true])
                    if !auto {
                        self.js("window.__onResult(\(self.json(["id": "apply", "ok": true, "message": out, "toast": "补丁已应用"])))")
                    } else {
                        self.js("window.__onResult(\(self.json(["id": "apply", "ok": true, "message": out, "toast": "已自动修复补丁", "auto": true])))")
                    }
                    self.restartMuyu(silent: true)
                } else if !auto {
                    self.js("window.__onResult(\(self.json(["id": "apply", "ok": false, "message": out, "toast": "修复失败"])))")
                    self.updateMenuBarBadge()
                    self.pushState()
                } else {
                    self.js("window.__onResult(\(self.json(["id": "apply", "ok": false, "message": out, "toast": "自动修复失败，请手动点一键修复"])))")
                    self.updateMenuBarBadge()
                    self.pushState()
                }
            }
        }
    }

    func revertPatch() {
        guard !applyInProgress else { return }
        applyInProgress = true
        DispatchQueue.global().async {
            let (code, out) = sh(["/usr/bin/python3", self.resource("patch.py"), "--revert"])
            DispatchQueue.main.async {
                self.applyInProgress = false
                if code == 0 { writeHelperCfg(["autoPatch": false]) }
                self.js("window.__onResult(\(self.json(["id": "revert", "ok": code == 0, "message": out, "toast": code == 0 ? "已还原官方（已关闭自动修复）" : "恢复失败"])))")
                if code == 0 { self.restartMuyu(silent: true) }
                self.updateMenuBarBadge()
                self.pushState()
            }
        }
    }

    func restartMuyu() { restartMuyu(silent: false) }

    func restartMuyu(silent: Bool) {
        if Thread.isMainThread {
            DispatchQueue.global().async { self.restartMuyu(silent: silent) }
            return
        }
        if !isRunning().isEmpty {
            _ = sh(["/usr/bin/osascript", "-e", "quit app \"Muyu\""])
            Thread.sleep(forTimeInterval: 3)
        }
        _ = sh(["/usr/bin/osascript", "-e", "tell application \"Finder\" to open POSIX file \"\(APP)\""])
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            self.updateMenuBarBadge()
            self.pushState()
        }
    }

    func saveConfig(_ b: [String: Any]) {
        var cfg = readJSON(CONFIG)
        cfg["enabled"] = b["enabled"] as? Bool ?? true
        cfg["mode"] = b["mode"] as? String ?? "auto"
        cfg["baseUrl"] = b["baseUrl"] as? String ?? ""
        cfg["model"] = b["model"] as? String ?? ""
        if let k = b["apiKey"] as? String, !k.isEmpty { cfg["apiKey"] = k }
        if cfg["temperature"] == nil { cfg["temperature"] = 0.2 }
        if cfg["stream"] == nil { cfg["stream"] = true }
        try? FileManager.default.createDirectory(atPath: MUYU_DIR, withIntermediateDirectories: true)
        if let d = try? JSONSerialization.data(withJSONObject: cfg, options: [.prettyPrinted, .sortedKeys]) {
            try? d.write(to: URL(fileURLWithPath: CONFIG))
        }
        ensureTranslationProvider()
        js("window.__onResult(\(json(["id": "save", "ok": true, "toast": "配置已保存"])))")
        pushState()
    }

    func testTranslation() {
        DispatchQueue.global().async {
            guard let node = findNode() else {
                DispatchQueue.main.async { self.js("window.__onResult(\(self.json(["id": "test", "ok": false, "message": "找不到 node"])))") }
                return
            }
            let script = """
            const p = require(process.env.HOME + '/.muyu/translation-provider.js');
            p.handle({body:{text:'Open src/index.ts and fix the failing test ⟦1⟧',source:'en',target:'zh-Hans',purpose:'REPLY_FOR_READER'}})
             .then(async r => { if (!r) { console.log('enabled=false'); process.exit(1); }
               const t = await r.text(); const d = /event: done\\ndata: (.+)/.exec(t); const e = /event: error\\ndata: (.+)/.exec(t);
               if (d) console.log('→ ' + JSON.parse(d[1]).text); else console.log('✗ ' + (e?JSON.parse(e[1]).message:t.slice(0,200)));
             }).catch(e => console.log('✗ ' + e.message));
            """
            let (code, out) = sh([node, "-e", script])
            DispatchQueue.main.async {
                self.js("window.__onResult(\(self.json(["id": "test", "ok": code == 0, "message": out.trimmingCharacters(in: .whitespacesAndNewlines)])))")
            }
        }
    }

    // ---------- 网络兼容 ----------
    func applyNetMode(_ mode: String) {
        setNetMode(mode)
        var arg = "on"
        if mode == "direct" { arg = "off" }
        if mode == "auto" { arg = "off" }
        DispatchQueue.global().async {
            let (code, out) = sh(["/usr/bin/python3", self.resource("patch.py"), "--net", arg])
            DispatchQueue.main.async {
                let msg = code == 0 ? out : "操作失败"
                self.js("window.__onResult(\(self.json(["id": "net", "ok": code == 0, "message": msg, "toast": "网络模式已切换，重启 Muyu 生效"])))")
                self.restartMuyu(silent: true)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.pushState() }
            }
        }
    }

    // ---------- 历史版本 ----------
    func fetchVersions() {
        DispatchQueue.global().async {
            let url = URL(string: "https://gitee.com/api/v5/repos/lancemorii-git/muyu-plus/contents/versions.json?ref=master")!
            var req = URLRequest(url: url); req.timeoutInterval = 20
            let sem = DispatchSemaphore(value: 0)
            var list: [[String: Any]] = []
            URLSession.shared.dataTask(with: req) { data, _, _ in
                if let d = data,
                   let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                   let content = j["content"] as? String,
                   let decoded = Data(base64Encoded: content.replacingOccurrences(of: "\n", with: "")),
                   let root = try? JSONSerialization.jsonObject(with: decoded) as? [String: Any],
                   let vs = root["versions"] as? [[String: Any]] {
                    list = vs
                }
                sem.signal()
            }.resume()
            _ = sem.wait(timeout: .now() + 25)
            DispatchQueue.main.async {
                self.versions = list
                if let data = try? JSONSerialization.data(withJSONObject: list),
                   let json = String(data: data, encoding: .utf8) {
                    self.js("window.__onVersions(\(json))")
                }
            }
        }
    }

    func suffix(_ i: Int) -> String {
        let a = Character(UnicodeScalar(97 + i / 26)!)
        let b = Character(UnicodeScalar(97 + i % 26)!)
        return "\(a)\(b)"
    }

    func downloadDir(_ version: String) -> String {
        let base = FileManager.default.homeDirectoryForCurrentUser.path + "/Library/Caches/MuyuHelper/downloads/\(version)"
        try? FileManager.default.createDirectory(atPath: base, withIntermediateDirectories: true)
        return base
    }

    func downloadVersion(_ version: String) {
        guard !downloading else { return }
        guard let info = versions.first(where: { ($0["version"] as? String) == version }) else {
            js("window.__onResult(\(json(["id": "download", "ok": false, "message": "找不到版本信息"])))")
            return
        }
        downloading = true
        downloadCancelled = false

        DispatchQueue.global().async {
            let file = info["file"] as? String ?? "Muyu.dmg"
            let tag = info["tag"] as? String ?? "muyu-v\(version)"
            let parts = info["parts"] as? Int ?? 1
            let partSize = info["part_size"] as? Int ?? 40 * 1024 * 1024
            let totalSize = info["size"] as? Int ?? 0
            let expectSha = info["sha256"] as? String ?? ""
            let dir = self.downloadDir(version)

            func report(_ idx: Int, _ msg: String, _ pct: Double) {
                let payload: [String: Any] = ["version": version, "part": idx, "total": parts, "message": msg, "percent": pct]
                if let d = try? JSONSerialization.data(withJSONObject: payload), let j = String(data: d, encoding: .utf8) {
                    DispatchQueue.main.async { self.js("window.__onProgress(\(j))") }
                }
            }

            // 1) 逐片下载（已完成的跳过 = 断点续传）
            for i in 0..<parts {
                if self.downloadCancelled { break }
                let name = "\(file).part-\(self.suffix(i))"
                let path = dir + "/" + name
                let expected = (i == parts - 1) ? max(0, totalSize - partSize * (parts - 1)) : partSize

                if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
                   let sz = attrs[.size] as? Int, sz == expected {
                    report(i, "第 \(i+1)/\(parts) 片已存在，跳过", Double(i+1)/Double(parts) * 0.9)
                    continue
                }

                let repo = (info["repo"] as? String) ?? "muyu-plus"
            let urlStr = "https://gitee.com/lancemorii-git/\(repo)/releases/download/\(tag)/\(name)"
                guard let url = URL(string: urlStr) else { continue }
                var ok = false
                for attempt in 1...6 {
                    if self.downloadCancelled { break }
                    report(i, "下载第 \(i+1)/\(parts) 片（第 \(attempt) 次尝试）", Double(i)/Double(parts) * 0.9)
                    var req = URLRequest(url: url); req.timeoutInterval = 300
                    let sem = DispatchSemaphore(value: 0)
                    var data: Data?
                    URLSession.shared.dataTask(with: req) { d, resp, _ in
                        if let http = resp as? HTTPURLResponse, http.statusCode == 200 { data = d }
                        sem.signal()
                    }.resume()
                    _ = sem.wait(timeout: .now() + 320)
                    if let d = data, d.count == expected {
                        try? d.write(to: URL(fileURLWithPath: path))
                        ok = true
                        break
                    }
                    Thread.sleep(forTimeInterval: min(2.0 * Double(attempt), 15))
                }
                if !ok {
                    DispatchQueue.main.async {
                        self.downloading = false
                        self.js("window.__onResult(\(self.json(["id": "download", "ok": false, "message": "第 \(i+1) 片下载失败，可点重试继续（已下载的片不会重下）"])))")
                    }
                    return
                }
                report(i, "第 \(i+1)/\(parts) 片完成", Double(i+1)/Double(parts) * 0.9)
            }

            if self.downloadCancelled {
                DispatchQueue.main.async {
                    self.downloading = false
                    self.js("window.__onResult(\(self.json(["id": "download", "ok": false, "message": "已取消，下次可继续"])))")
                }
                return
            }

            // 2) 合并 + 校验
            report(parts, "正在合并…", 0.93)
            let outPath = dir + "/" + file
            FileManager.default.createFile(atPath: outPath, contents: nil)
            guard let out = FileHandle(forWritingAtPath: outPath) else { return }
            var hasher = SHA256()
            for i in 0..<parts {
                let partPath = dir + "/" + file + ".part-\(self.suffix(i))"
                guard let fh = FileHandle(forReadingAtPath: partPath) else { continue }
                while true {
                    let chunk = fh.readData(ofLength: 1 << 20)
                    if chunk.isEmpty { break }
                    out.write(chunk)
                    hasher.update(data: chunk)
                }
                try? fh.close()
            }
            try? out.close()

            let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            report(parts, "校验中…", 0.97)
            guard digest == expectSha else {
                DispatchQueue.main.async {
                    self.downloading = false
                    self.js("window.__onResult(\(self.json(["id": "download", "ok": false, "message": "SHA256 校验失败\n期望 \(expectSha)\n实际 \(digest)\n请删除缓存后重试"])))")
                }
                return
            }

            // 3) 移到 Downloads
            let downloads = FileManager.default.homeDirectoryForCurrentUser.path + "/Downloads"
            let finalPath = downloads + "/" + file
            try? FileManager.default.removeItem(atPath: finalPath)
            try? FileManager.default.moveItem(atPath: outPath, toPath: finalPath)
            try? FileManager.default.removeItem(atPath: dir)

            DispatchQueue.main.async {
                self.downloading = false
                self.js("window.__onResult(\(self.json(["id": "download", "ok": true, "message": "已下载并校验通过\n\(finalPath)", "path": finalPath])))")
                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: finalPath)])
            }
        }
    }

    // ---------- 更新 ----------
    func checkUpdate() {
        DispatchQueue.global().async {
            guard let url = URL(string: "https://gitee.com/api/v5/repos/\(REPO)/releases?per_page=40") else { return }
            var req = URLRequest(url: url); req.timeoutInterval = 15
            let sem = DispatchSemaphore(value: 0)
            var list: [[String: Any]] = []
            URLSession.shared.dataTask(with: req) { data, _, _ in
                if let d = data, let j = try? JSONSerialization.jsonObject(with: d) as? [[String: Any]] { list = j }
                sem.signal()
            }.resume()
            _ = sem.wait(timeout: .now() + 20)

            // 只要助手 Release（v1.x），忽略 muyu-v2.0.x 归档
            let helpers = list.filter {
                let t = $0["tag_name"] as? String ?? ""
                return t.range(of: #"^v\d"#, options: .regularExpression) != nil
            }
            let payload = helpers.max { a, b in
                let ta = (a["tag_name"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "v"))
                let tb = (b["tag_name"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "v"))
                return ta.compare(tb, options: .numeric) == .orderedAscending
            } ?? [:]

            let tag = (payload["tag_name"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "v"))
            let body = payload["body"] as? String ?? ""
            let assets = payload["assets"] as? [[String: Any]] ?? []
            let zip = assets.first {
                let n = $0["name"] as? String ?? ""
                return n.hasSuffix(".zip") && n.contains("MuyuHelper")
            }
            let dl = zip?["browser_download_url"] as? String

            let cmp = tag.compare(SELF_VERSION, options: .numeric)
            let newer = cmp == .orderedDescending
            let msg: String
            if newer {
                msg = "发现新版本 v\(tag)\n\n\(body)"
            } else if cmp == .orderedAscending {
                msg = "本地是 v\(SELF_VERSION)，线上最新是 v\(tag)。\n本地版本更新，可能是开发版。"
            } else {
                msg = "当前 v\(SELF_VERSION) 已是最新。"
            }
            let payloadOut: [String: Any] = [
                "id": "update",
                "ok": newer,
                "message": msg,
                "canInstall": newer && dl != nil,
            ]
            DispatchQueue.main.async {
                self.js("window.__onResult(\(self.json(payloadOut)))")
                self.pendingZip = dl
            }
        }
    }

    var pendingZip: String?
    var versions: [[String: Any]] = []
    var downloading = false
    var downloadCancelled = false

    func installUpdate() {
        guard let dl = pendingZip, let url = URL(string: dl) else { return }
        js("window.__onResult(\(json(["id": "install", "ok": true, "message": "正在下载…"])))")
        DispatchQueue.global().async {
            let stamp = Int(Date().timeIntervalSince1970)
            let tmp = NSTemporaryDirectory() + "muyu-update-\(stamp)"
            try? FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
            let zipPath = tmp + "/update.zip"
            let logPath = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Logs/MuyuHelper-update.log").path

            var req = URLRequest(url: url); req.timeoutInterval = 120
            let sem = DispatchSemaphore(value: 0)
            var ok = false
            URLSession.shared.downloadTask(with: req) { loc, _, _ in
                if let loc = loc { try? FileManager.default.moveItem(at: loc, to: URL(fileURLWithPath: zipPath)); ok = true }
                sem.signal()
            }.resume()
            _ = sem.wait(timeout: .now() + 180)

            guard ok else {
                DispatchQueue.main.async { self.js("window.__onResult(\(self.json(["id": "install", "ok": false, "message": "下载失败"])))") }
                return
            }

            let (uc, _) = sh(["/usr/bin/ditto", "-x", "-k", zipPath, tmp + "/app"])
            guard uc == 0 else {
                DispatchQueue.main.async { self.js("window.__onResult(\(self.json(["id": "install", "ok": false, "message": "解压失败"])))") }
                return
            }
            let names = (try? FileManager.default.contentsOfDirectory(atPath: tmp + "/app")) ?? []
            guard let appName = names.first(where: { $0.hasSuffix(".app") }) else {
                DispatchQueue.main.async {
                    self.js("window.__onResult(\(self.json(["id": "install", "ok": false, "message": "安装包内未找到 .app"])))")
                }
                return
            }

            let newApp = tmp + "/app/" + appName
            let target = Bundle.main.bundleURL.path
            let qt = shellQuote
            let script = """
            #!/bin/bash
            set -euo pipefail
            TARGET=\(qt(target))
            NEWAPP=\(qt(newApp))
            TMPDIR=\(qt(tmp))
            LOG=\(qt(logPath))
            {
              echo "=== $(date) install start target=$TARGET ==="
              for _ in $(seq 1 40); do
                pgrep -f "Contents/MacOS/MuyuHelper" >/dev/null || break
                sleep 0.25
              done
              sleep 1
              rm -rf "$TARGET"
              /usr/bin/ditto "$NEWAPP" "$TARGET"
              /usr/bin/xattr -cr "$TARGET" 2>/dev/null || true
              /usr/bin/open "$TARGET"
              rm -rf "$TMPDIR"
              echo "=== $(date) install done ==="
            } >>"$LOG" 2>&1
            """
            let scriptPath = "/tmp/muyu-helper-install-\(stamp).sh"
            do {
                try script.write(toFile: scriptPath, atomically: true, encoding: .utf8)
            } catch {
                DispatchQueue.main.async {
                    self.js("window.__onResult(\(self.json(["id": "install", "ok": false, "message": "写入安装脚本失败"])))")
                }
                return
            }
            _ = sh(["/bin/chmod", "+x", scriptPath])
            // 必须用 nohup 脱离父进程：否则主 App terminate 会连带杀掉安装脚本
            let (code, out) = sh(["/bin/bash", "-c", "nohup /bin/bash \(shellQuote(scriptPath)) </dev/null >>\(shellQuote(logPath)) 2>&1 &"])

            DispatchQueue.main.async {
                let msg = code == 0
                    ? "更新完成，即将重启…\n若未自动打开，请查看日志：\(logPath)"
                    : "启动安装脚本失败：\(out)"
                self.js("window.__onResult(\(self.json(["id": "install", "ok": code == 0, "message": msg])))")
                if code == 0 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { NSApp.terminate(nil) }
                }
            }
        }
    }

    func json(_ d: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: d),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }
}

let app = NSApplication.shared
let helper = Helper()
app.delegate = helper
app.run()
