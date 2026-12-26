# muyu-island

Windows 顶部灵动岛界面（Tauri 2 + 原生 TypeScript，无 UI 框架）。目前只有界面，数据来自模拟后端。

- `npm install` 后 `npm run dev`：浏览器预览 http://localhost:5178 ，底部按钮可触发各种状态
- `npm run build`：类型检查 + 前端构建
- `npm run tauri dev` / `npm run tauri build`：原生窗口，需要 Rust 和 MSVC 生成工具（或 windows-gnu 工具链 + mingw）

结构：
- `src/backend.ts`：`Backend` 接口和模拟实现。接真实功能时实现该接口，在 `src/main.ts` 替换
- `src/store.ts`：状态与临时提示；`src/island.ts`：形变、焦点、热区；`src/panes.ts`：四个页面
- `src-tauri/src/main.rs`：窗口定位（DPI、多屏、任务栏）、点击穿透、全屏隐藏、托盘
- `src-tauri/src/win.rs` 的 `occupied`：判断胶囊位置有没有别的窗口，有则界面缩成细线
- windows-gnu 构建的 exe 必须和 `WebView2Loader.dll` 放在同一目录
- 不要用 AppBar 预留顶部空间：会把其他窗口挤下来留白边，用户明确不要。默认一直贴边隐藏
