# 技术设计：desktop

> - 状态：实现中（架构脚手架已落地，业务接入与打包待后续里程碑）
> - 代码位置：`src/desktop/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

Electron 桌面端壳，是 CLI、Web 之外的第三个入口：负责应用生命周期、窗口管理、IPC 桥接与渲染 UI。业务规则不进入桌面端，桌面端通过 [core.md](./core.md) 的 Application Layer 与 Agent Loop 工作。拆 workspace 后迁入 `apps/desktop/`。

当前已落地最小可运行脚手架：安全默认值的窗口、受限 preload 桥、React 占位界面和 `desktop:app:get-info` IPC 示例；会话、运行、审批等能力尚未接入。

## 2. 进程模型与信任边界

```text
Renderer（沙箱化 Chromium，不可信）
   │ window.desktop（contextBridge 白名单 API）
   ▼
Preload（最小权限桥，不暴露原始 ipcRenderer / Node / fs / shell）
   │ ipcRenderer.invoke / 事件订阅（类型化 channel）
   ▼
Main（Node，可信；生命周期、窗口、IPC adapter，业务逻辑后续委托给 core）
   │ Application Layer（SessionService / RunService）
   ▼
src/core → Agent Loop → LLM / Tools / Sandbox / Session / Prompt
```

| 层 | 代码位置 | 信任级别 | 职责 |
|---|---|---|---|
| main | `src/desktop/main/` | 可信（Node） | 应用生命周期、单实例锁、BrowserWindow、IPC handler、导航与外链策略；后续只做 core 的适配器 |
| preload | `src/desktop/preload/` | 隔离桥 | 用 `contextBridge` 暴露白名单 `window.desktop` API；不暴露 `ipcRenderer`、`shell`、`fs` 等原始能力 |
| renderer | `src/desktop/renderer/` | 不可信（沙箱化 Chromium） | React UI，只通过 `window.desktop` 与 main 通信；不承载权限判定或会话状态机 |
| shared | `src/desktop/shared/` | 纯类型/常量 | IPC channel 名、请求/响应 DTO 与 `DesktopApi` 接口；不引入 Electron/Node 运行时依赖 |

## 3. 目录结构

```text
src/desktop/
├── main/
│   ├── index.ts        # app 生命周期、单实例锁、app.enableSandbox()
│   ├── window.ts       # BrowserWindow 安全配置、导航/弹窗拦截、加载 dev URL 或 renderer 文件
│   ├── ipc.ts          # ipcMain.handle 注册（当前仅 app info）
│   ├── app-info.ts     # 可单测的应用信息组装
│   └── navigation.ts   # 可单测的导航白名单判断
├── preload/
│   └── index.ts        # contextBridge 暴露 window.desktop
├── renderer/
│   ├── index.html
│   └── src/
│       ├── main.tsx    # React 入口
│       ├── App.tsx     # 占位界面，演示调用 window.desktop.getAppInfo()
│       ├── env.d.ts    # Window.desktop 类型声明
│       └── styles.css
└── shared/
    └── ipc.ts          # DESKTOP_CHANNELS、DesktopAppInfo、DesktopApi
```

## 4. IPC 契约

- `src/desktop/shared/ipc.ts` 是通道名与 DTO 的唯一事实来源；main 注册与 preload 暴露都引用同一常量。
- 当前通道：`desktop:app:get-info`（`ipcMain.handle` / `ipcRenderer.invoke`），返回 `DesktopAppInfo`。
- 后续会话、运行、审批通道由 Application Layer 能力派生；命名沿用 `desktop:<domain>:<action>`（或按领域收敛，须先更新本节）。
- 事件流（模型增量、工具状态、审批请求）采用 main → renderer 的显式订阅 + 取消订阅，只传递事件投影，不暴露 Node 对象或原始 `webContents`。
- 每个 handler 只接受白名单 channel 和最小必要参数，后续用 Zod 校验入参并校验 sender；不接受任意 channel、路径或可执行命令。
- Renderer 禁止直接访问 `ipcRenderer`；需要新增能力时先扩展 `DesktopApi` 与 `shared/ipc.ts`，再在 preload 和 main 两端同步实现。

## 5. 安全默认值

- BrowserWindow：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；main 启动时调用 `app.enableSandbox()`。
- preload 以 CommonJS 产物（`out/preload/index.cjs`）运行，兼容沙箱化 preload；不依赖未打包的第三方模块。
- `setWindowOpenHandler` 默认拒绝新窗口；`will-navigate` 仅允许当前允许的 URL（开发模式同源，生产模式仅 `out/renderer/index.html`）；`will-attach-webview` 一律阻止。
- 生产构建由 `electron.vite.config.ts` 的 `productionCsp` 插件注入严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`。开发模式不注入 CSP，由本地 Vite dev server 提供页面。
- 凭据（API Key 等）只在 main/core 侧从环境变量或凭据存储读取，不进入 renderer 可见字段、日志或会话事件。
- Electron 壳本身不是工具执行的安全边界；路径校验、权限等级与审批仍由 [core.md](./core.md) / [sandbox.md](./sandbox.md) 负责。后续打包需开启代码签名与自动更新校验。

## 6. 构建与运行

技术栈：Electron 45 + electron-vite 6 + Vite 8 + React 19 + TypeScript。

- `pnpm dev:desktop`：`electron-vite dev`，启动 Vite dev server 与 Electron；main 通过 `ELECTRON_RENDERER_URL` 加载 renderer。
- `pnpm build:desktop`：`electron-vite build`，输出到 `out/`（已忽略）：`out/main/index.js`、`out/preload/index.cjs`、`out/renderer/index.html` 与静态资源。
- `pnpm start:desktop`：`electron-vite preview`，以生产构建预览桌面应用。
- `pnpm build`：先 `tsc -p tsconfig.build.json` 输出核心 `dist/`，再执行 `electron-vite build` 输出桌面端 `out/`；`tsconfig.build.json` 排除 `src/desktop`，桌面端由 electron-vite 构建。
- `pnpm typecheck` 覆盖核心、桌面端与 `electron.vite.config.ts`。
- 若终端设置了 `ELECTRON_RUN_AS_NODE`，请先取消该环境变量，否则 Electron 会以 Node 模式启动而不是打开窗口。
- 单测：`tests/desktop/` 覆盖 main 的纯函数（`app-info`、`navigation`）；完整 Electron 窗口与 IPC 端到端测试留待后续接入 Playwright。

## 7. 演进与待接入

- **接入方式**：默认由 main 进程内实例化 `src/core/` 的 Application Layer，通过类型化 IPC 暴露给 renderer，不额外启动 HTTP 服务；Web 端继续使用 HTTP + SSE；CLI 本地调用。三端共用同一会话服务与 Agent Loop。
- **M3 前后**：与 Web 共用 React 组件与事件投影；桌面端补齐会话列表、对话流、工具卡片、审批弹窗和取消运行。
- **打包**：后续采用 electron-builder 或 Electron Forge 输出安装包（首版优先 Windows）；产物走独立发版流程，不提交到仓库。
