// Muyu 助手 —— 菜单栏常驻
import Cocoa

let APP = "/Applications/Muyu.app"
let OUT = APP + "/Contents/Resources/app.asar.unpacked/out"
let ASSETS = OUT + "/renderer/assets"
let CHUNKS = OUT + "/main/chunks"
let MUYU_DIR = (("~/.muyu") as NSString).expandingTildeInPath
let CONFIG = MUYU_DIR + "/translation-provider.json"

final class Helper: NSObject, NSApplicationDelegate {
    var statusItem: NSStatusItem!
    var timer: Timer?

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.setActivationPolicy(.accessory)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = statusItem.button {
            b.title = "沐"
            b.font = .systemFont(ofSize: 15, weight: .semibold)
            b.action = #selector(openMenu)
            b.target = self
        }
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in self.refresh() }
    }

    // ---------- 状态 ----------
    func storeFile() -> String? {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: ASSETS) else { return nil }
        for n in names where n.hasPrefix("store-") && n.hasSuffix(".js") {
            let p = ASSETS + "/" + n
            if let s = try? String(contentsOfFile: p, encoding: .utf8), s.contains("function kW(e)") { return p }
        }
        return nil
    }

    func isPatched() -> Bool {
        guard let p = storeFile(), let s = try? String(contentsOfFile: p, encoding: .utf8) else { return false }
        return s.contains("/*muyu:active*/") && s.contains("/*muyu:pro*/")
    }

    func isRunning() -> Bool {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
        p.arguments = ["-f", APP + "/Contents/MacOS/Muyu"]
        let pipe = Pipe(); p.standardOutput = pipe
        try? p.run(); p.waitUntilExit()
        return (pipe.fileHandleForReading.readDataToEndOfFile().count) > 0
    }

    func refresh() {
        let ok = isPatched()
        statusItem.button?.title = ok ? "沐" : "沐!"
        statusItem.button?.toolTip = ok ? "Muyu 已修复" : "Muyu 未修复（可能刚更新）"
    }

    // ---------- 菜单 ----------
    @objc func openMenu() {
        let m = NSMenu()
        let state = isPatched() ? "✅ 补丁已生效" : "⚠️ 未修复"
        let runState = isRunning() ? "运行中" : "未运行"
        let info = NSMenuItem(title: "\(state) · Muyu \(runState)", action: nil, keyEquivalent: "")
        info.isEnabled = false
        m.addItem(info)
        m.addItem(.separator())

        m.addItem(withTitle: "一键修复（打补丁 + 重启）", action: #selector(oneClick), keyEquivalent: "r").target = self
        m.addItem(withTitle: "一键恢复（还原官方）", action: #selector(oneRestore), keyEquivalent: "").target = self
        m.addItem(.separator())

        let ch = NSMenuItem(title: "翻译通道", action: nil, keyEquivalent: "")
        let sub = NSMenu()
        let mode = (readConfig()["mode"] as? String) ?? "auto"
        for (key, title) in [("auto", "自动（官方 Pro 优先）"), ("official", "只用官方"), ("local", "只用本地")] {
            let it = NSMenuItem(title: title, action: #selector(setChannel(_:)), keyEquivalent: "")
            it.target = self; it.representedObject = key
            it.state = (mode == key) ? .on : .off
            sub.addItem(it)
        }
        ch.submenu = sub
        m.addItem(ch)

        m.addItem(withTitle: "翻译设置…", action: #selector(settings), keyEquivalent: ",").target = self
        m.addItem(withTitle: "测试翻译", action: #selector(testTranslation), keyEquivalent: "t").target = self
        m.addItem(.separator())
        m.addItem(withTitle: "重启 Muyu", action: #selector(restartMuyu), keyEquivalent: "").target = self
        m.addItem(withTitle: "打开翻译日志", action: #selector(openLog), keyEquivalent: "").target = self
        m.addItem(.separator())
        m.addItem(withTitle: "退出", action: #selector(quit), keyEquivalent: "q").target = self

        statusItem.menu = m
        statusItem.button?.performClick(nil)
        statusItem.menu = nil
    }

    // ---------- 动作 ----------
    func findNode() -> String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        var list = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        if let dirs = try? FileManager.default.contentsOfDirectory(atPath: home + "/.nvm/versions/node") {
            for d in dirs.sorted(by: >) { list.append("\(home)/.nvm/versions/node/\(d)/bin/node") }
        }
        return list.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    @discardableResult
    func shell(_ args: [String]) -> (Int32, String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: args[0])
        p.arguments = Array(args.dropFirst())
        let pipe = Pipe()
        p.standardOutput = pipe; p.standardError = pipe
        do { try p.run() } catch { return (-1, "\(error)") }
        p.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        return (p.terminationStatus, String(data: data, encoding: .utf8) ?? "")
    }

    func resource(_ name: String) -> String {
        Bundle.main.resourcePath.map { $0 + "/" + name } ?? name
    }

    @objc func oneClick() {
        let py = "/usr/bin/python3"
        let (code, out) = shell([py, resource("patch.py")])
        if code != 0 {
            alert("修复失败", out)
            return
        }
        restartMuyuNow(silent: true)
        alert("修复完成", "补丁已应用，Muyu 已重启。\n\n" + out.suffix(400))
        refresh()
    }

    @objc func oneRestore() {
        let a = NSAlert()
        a.messageText = "一键恢复"
        a.informativeText = "会把 Muyu 还原成官方原版（撤销所有补丁）并重启。\n翻译网关配置会保留。"
        a.addButton(withTitle: "恢复")
        a.addButton(withTitle: "取消")
        NSApp.activate(ignoringOtherApps: true)
        guard a.runModal() == .alertFirstButtonReturn else { return }

        let (code, out) = shell(["/usr/bin/python3", resource("patch.py"), "--revert"])
        if code != 0 { alert("恢复失败", out); return }
        restartMuyuNow(silent: true)
        alert("已恢复", "Muyu 已还原为官方版本并重启。\n\n" + out.suffix(300))
        refresh()
    }

    @objc func setChannel(_ sender: NSMenuItem) {
        guard let key = sender.representedObject as? String else { return }
        var cfg = readConfig()
        cfg["mode"] = key
        if cfg["enabled"] == nil { cfg["enabled"] = true }
        writeConfig(cfg)
        let names = ["auto": "自动（官方优先）", "official": "只用官方", "local": "只用本地"]
        alert("翻译通道已切换", names[key] ?? key)
    }

    @objc func restartMuyu() { restartMuyuNow(silent: false) }

    func restartMuyuNow(silent: Bool) {
        if isRunning() {
            _ = shell(["/usr/bin/osascript", "-e", "quit app \"Muyu\""])
            Thread.sleep(forTimeInterval: 3)
        }
        _ = shell(["/usr/bin/osascript", "-e", "tell application \"Finder\" to open POSIX file \"\(APP)\""])
        if !silent { alert("已重启", "Muyu 正在启动。") }
    }

    @objc func openLog() {
        _ = shell(["/usr/bin/open", MUYU_DIR + "/provider.log"])
    }

    // ---------- 翻译设置 ----------
    func readConfig() -> [String: Any] {
        guard let d = FileManager.default.contents(atPath: CONFIG),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
        return j
    }

    func writeConfig(_ c: [String: Any]) {
        try? FileManager.default.createDirectory(atPath: MUYU_DIR, withIntermediateDirectories: true)
        if let d = try? JSONSerialization.data(withJSONObject: c, options: [.prettyPrinted, .sortedKeys]) {
            try? d.write(to: URL(fileURLWithPath: CONFIG))
        }
    }

    @objc func settings() {
        let cfg = readConfig()
        let a = NSAlert()
        a.messageText = "翻译设置"
        a.informativeText = "任意 OpenAI 兼容接口。保存后下一次翻译立即生效。"
        a.addButton(withTitle: "保存")
        a.addButton(withTitle: "取消")

        let w: CGFloat = 420
        let box = NSView(frame: NSRect(x: 0, y: 0, width: w, height: 120))
        func field(_ y: CGFloat, _ label: String, _ val: String) -> NSTextField {
            let l = NSTextField(labelWithString: label)
            l.frame = NSRect(x: 0, y: y + 24, width: w, height: 15)
            l.font = .systemFont(ofSize: 11); l.textColor = .secondaryLabelColor
            let f = NSTextField(frame: NSRect(x: 0, y: y, width: w, height: 24))
            f.stringValue = val; f.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
            box.addSubview(l); box.addSubview(f)
            return f
        }
        let base = field(84, "Base URL", cfg["baseUrl"] as? String ?? "https://api.deepseek.com/v1")
        let key = field(48, "API Key", cfg["apiKey"] as? String ?? "")
        let model = field(12, "模型", cfg["model"] as? String ?? "deepseek-chat")
        a.accessoryView = box
        NSApp.activate(ignoringOtherApps: true)
        guard a.runModal() == .alertFirstButtonReturn else { return }

        var next = cfg
        next["enabled"] = true
        next["baseUrl"] = base.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        next["apiKey"] = key.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        next["model"] = model.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if next["temperature"] == nil { next["temperature"] = 0.2 }
        if next["stream"] == nil { next["stream"] = true }
        writeConfig(next)

        // 确保 provider 存在
        let provided = MUYU_DIR + "/translation-provider.js"
        if !FileManager.default.fileExists(atPath: provided) {
            try? FileManager.default.copyItem(atPath: resource("translation-provider.js"), toPath: provided)
        }
        alert("已保存", "下一次翻译就会走你的接口。")
    }

    @objc func testTranslation() {
        guard let node = findNode() else { alert("测试失败", "找不到 node"); return }
        let script = """
        const p = require(process.env.HOME + '/.muyu/translation-provider.js');
        p.handle({body:{text:'Open src/index.ts and fix the failing test',source:'en',target:'zh-Hans',purpose:'REPLY_FOR_READER'}})
         .then(async r => { if (!r) { console.log('enabled=false'); process.exit(1);} 
           const t = await r.text(); const d = /event: done\\ndata: (.+)/.exec(t); const e = /event: error\\ndata: (.+)/.exec(t);
           if (d) console.log('OK ' + JSON.parse(d[1]).text); else console.log('ERR ' + (e?JSON.parse(e[1]).message:t.slice(0,200)));
         }).catch(e => console.log('ERR ' + e.message));
        """
        let (code, out) = shell([node, "-e", script])
        alert(code == 0 ? "翻译测试" : "翻译测试失败", out.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    func alert(_ title: String, _ msg: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = msg
        a.addButton(withTitle: "好")
        NSApp.activate(ignoringOtherApps: true)
        a.runModal()
    }

    @objc func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let d = Helper()
app.delegate = d
app.run()
