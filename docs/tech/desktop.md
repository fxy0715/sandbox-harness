# 技术设计：desktop

> - 状态：已实现（桌面端对话、工作区与对话管理、MySQL 会话记录、打包与自动更新已落地；窗口端到端测试待接入）
> - 代码位置：`src/desktop/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

Electron 桌面端壳，是 CLI、Web 之外的第三个入口：负责应用生命周期、窗口管理、IPC 桥接与渲染 UI。业务规则不进入桌面端，桌面端通过 [core.md](./core.md) 的 Application Layer 与 Agent Loop 工作。拆 workspace 后迁入 `apps/desktop/`。

当前已落地：安全默认值的窗口、受限 preload 桥、React 对话界面、`desktop:chat:*` / `desktop:workspace:*` IPC、会话/消息/工作区的本地 MySQL 持久化。界面采用深色主题与响应式布局，助手回复通过 `react-markdown` + `remark-gfm` 渲染 Markdown（标题、列表、表格、代码块），`renderer/src/components/Answer.tsx` 按用户消息组织回复，工具调用与中间文字按顺序显示在执行过程中，完成后有正文时默认折叠。回复支持复制 Markdown 和单独复制代码；流式输出跟随底部，上翻后暂停，可点击箭头返回最新消息。桌面端通过 `src/chat/service.ts` 的 `ChatService` 实例化 `AgentLoop` 并复用 `src/core/`；只读工具自动执行，写入、编辑与 Shell 默认逐次人工审批。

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
│   ├── ipc.ts          # ipcMain.handle 注册（app info + chat + workspace 通道、目录选择、审批授权）
│   ├── approval-grants.ts  # 完全访问授权的纯状态机（按窗口 WeakMap：签发/失效/绑定新会话）
│   ├── updater.ts      # 自研 GitHub API 自动更新（检查、下载、退出时静默安装）
│   ├── app-info.ts     # 可单测的应用信息组装
│   └── navigation.ts   # 可单测的导航白名单判断
├── preload/
│   └── index.ts        # contextBridge 暴露 window.desktop
├── renderer/
│   ├── index.html
│   └── src/
│       ├── main.tsx    # React 入口
│       ├── App.tsx     # 状态与处理器编排（工作区/会话/模型/审批/发送）
│       ├── env.d.ts    # Window.desktop 类型声明
│       ├── styles.css
│       └── components/
│           ├── Sidebar.tsx               # 侧栏：工作区列表、会话列表、归档切换
│           ├── ChatPanel.tsx             # 主面板：消息流、审批面板、输入区
│           ├── Answer.tsx                # 流式回答与历史转录渲染
│           ├── ApprovalSelect.tsx        # 审批模式上拉菜单
│           ├── ModelSelect.tsx           # 模型下拉搜索
│           ├── WorkspaceActions.tsx      # 工作区行内「…」菜单
│           ├── WorkspaceDialog.tsx       # 工作区重命名/编辑/删除弹窗
│           ├── CreateWorkspaceDialog.tsx # 新建工作区弹窗
│           ├── SessionActions.tsx        # 对话行内「…」菜单与重命名/删除弹窗
│           ├── icons.tsx                 # 图标组件与文件夹路径常量
│           ├── useModalDialog.ts         # 原生 <dialog> showModal 封装
│           └── workspace-path.ts         # 工作区文件夹显示名
└── shared/
    └── ipc.ts          # DESKTOP_CHANNELS、DesktopAppInfo、DesktopApi；聊天 DTO 从 src/chat/protocol.ts re-export
```

## 4. IPC 契约

- `src/desktop/shared/ipc.ts` 是通道名与 DTO 的唯一事实来源；main 注册与 preload 暴露都引用同一常量。
- 当前通道：
  - `desktop:app:get-info`：返回应用版本与运行时信息。
  - `desktop:chat:manage-session`：`WorkspaceActions.tsx` 的对话菜单支持置顶、取消置顶、重命名、归档、恢复和二次确认删除。按工作区展示，置顶优先，归档单独查看。
  - `desktop:chat:list-sessions` / `desktop:chat:create-session`：查询或创建会话。
  - `desktop:chat:list-messages`：按 `sessionId` 读取历史消息。
  - `desktop:chat:send-message`：发送用户消息并返回更新后的消息列表。输入区左下角上拉菜单提供「请求批准」「帮我批准」「完全访问权限」，切换对话、模型或刷新后重置为「请求批准」。fake 模型不可使用辅助审批。运行中不可切换。界面显示评估进度、转人工原因和自动放行标记，历史通过审批事件回放。
  - `desktop:chat:list-models`：返回当前 provider 可选的模型列表（含 `fake`）。
  - `desktop:chat:set-model`：更新会话的 `default_model` 并持久化到 MySQL，后续消息使用新模型。
  - `desktop:workspace:list` / `add` / `rename` / `edit` / `delete` / `pick-directory`：工作区列表、添加（可传自定义名称，省略时沿用文件夹名）、重命名、编辑目录、删除与目录选择。编辑仅接受该窗口通过系统选择框选定的目录，更新后撤销该工作区的完全访问授权。
  - `desktop:chat:event`：main → renderer 推送流式事件（`session_title`、`text_delta`、`reasoning_delta`、`tool_update`、`approval`、`run_finished`），由 preload 包装为 `window.desktop.onChatEvent(listener)` 返回取消订阅函数。
  - `desktop:chat:set-approval-mode`：完全访问须通过主进程原生警告框（默认取消），授权仅限当前窗口及会话，其他模式撤销授权。发送消息时校验授权，禁止直接传入 full 提权。
  - `desktop:chat:decide-approval`：仅发起窗口的主框架可以提交当前随机请求 ID 和单次允许或拒绝。每窗口同时运行一个任务，审批五分钟超时默认拒绝，窗口销毁、重载或渲染进程退出时中止任务。
- 完全访问授权的状态机在 `src/desktop/main/approval-grants.ts`（`ApprovalGrants`）：`issue/revoke`、`allowsFull`、`revokeUnlessSession`、`revokeWorkspace`、`revokeSession`、`bindCreatedSession`；`ipc.ts` 负责 Electron 事件接线（`did-start-loading` / `render-process-gone` 撤销）与原生对话框。
- `src/chat/tool-progress.ts` 用请求事件 ID 区分每次调用，按运行串行投影等待审批、执行、拒绝、成功和失败。历史按事件序号插入工具卡片，未收到结果的调用不恢复审批。输出预览最多 4096 字符，参数摘要最多 1024 字符，审批单独展示脱敏参数。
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
- MySQL 连接（`SANDBOX_HARNESS_MYSQL_*`）仅由 main 进程读取；renderer 不接触数据库凭据，只能通过类型化 IPC 访问会话与消息。
- Electron 壳本身不是工具执行的安全边界；路径校验、权限等级与审批仍由 [core.md](./core.md) / [sandbox.md](./sandbox.md) 负责。后续打包需开启代码签名与自动更新校验。

## 6. 构建与运行

技术栈：Electron 45 + electron-vite 6 + Vite 8 + React 19 + TypeScript。

- `pnpm dev:desktop`：经 `scripts/run-desktop.mjs` 包装的 `electron-vite dev` 开发模式（包装器清除 `ELECTRON_RUN_AS_NODE`——被 DeepSeek Harness 终端注入时 Electron 会以纯 Node 模式启动，导致 `import { BrowserWindow } from 'electron'` 失败——并加载根目录 `.env`，无 `.env` 时仅用环境变量），启动 Vite dev server 与 Electron；main 通过 `ELECTRON_RENDERER_URL` 加载 renderer。renderer 变更走 Vite HMR；main / preload（包括其引用的 `src/core`、`src/llm`、`src/session` 等源码）变更会触发重建并自动重启 Electron，适合开发与功能迭代。
- `pnpm build:desktop`：`electron-vite build`，输出到 `out/`（已忽略）：`out/main/index.js`、`out/preload/index.cjs`、`out/renderer/index.html` 与静态资源。
- `pnpm start:desktop`：同样经 `scripts/run-desktop.mjs` 包装的 `electron-vite preview`，以生产构建预览桌面应用；不会自动热更新，修改代码后需重新 `pnpm build:desktop` 并重启。
- `pnpm pack:desktop`：`pnpm build:desktop && electron-builder --dir`，生成未打包安装器的目录版 `release/win-unpacked/`，用于快速验证打包运行。
- `pnpm dist:desktop`：`pnpm build:desktop && electron-builder --publish never`，生成 Windows NSIS 安装包 `release/Sandbox-Harness-Setup-<version>.exe`、`.blockmap` 与 `latest.yml`；显式 `--publish never` 禁用 git tag 触发的隐式发布（上传由 Release workflow 用内置 `GITHUB_TOKEN` 完成），本地与 CI 都不会要求 `GH_TOKEN`。
- 打包配置见 `electron-builder.yml`：`appId: com.sandboxharness.desktop`、`productName: Sandbox Harness`、输出目录 `release/`（已忽略），Windows NSIS（可选安装路径、桌面快捷方式）、macOS dmg、Linux AppImage；`publish` 指向 GitHub `fxy0715/sandbox-harness`。
- 应用图标：`build/icon.png`（1024x1024）由 `pnpm icon:generate`（`scripts/generate-icon.mjs`，纯 Node 逐像素生成 PNG）产出，electron-builder 自动转换为 exe / NSIS / dmg 图标。
- 单实例锁与 userData：`package.json` 的 `productName: "Sandbox Harness"` 使打包应用使用 `%APPDATA%\Sandbox Harness`，与 dev 模式（`%APPDATA%\sandbox-harness`）分离；未设置 productName 时两者共用 userData，dev 实例运行会导致打包应用因单实例锁静默退出（已在 v0.1.2 修复）。
- 代码签名（可选，未配置时跳过）：Windows 通过环境变量 `CSC_LINK`（证书 .pfx 路径/URL 或 Base64）与 `CSC_KEY_PASSWORD` 提供；macOS 通过 `CSC_LINK` / `CSC_KEY_PASSWORD`（或 `APPLE_ID` 相关变量做公证）。设置后 electron-builder 在 `dist:desktop` 与 Release workflow 中自动签名，无需改配置。签名同时让 electron-updater 的更新签名校验通过；未签名时，Windows 上更新检测与下载正常，但安装前校验会失败。
- 自动更新骨架：`src/desktop/main/updater.ts` 的 `setupAutoUpdater()` 只在 `app.isPackaged` 时启用；启动后调用 `autoUpdater.checkForUpdatesAndNotify()`，`autoDownload = true`、`autoInstallOnAppQuit = true`；日志只记录 `name/code/statusCode`，不输出响应体。开发模式与 `pnpm start:desktop`（未打包）不会触发更新检查。
- 自动更新为自研实现（不再依赖 electron-updater）：`setupAutoUpdater()` 只在 `app.isPackaged` 时启用，直接调用 GitHub API（`/releases/latest` + 资产 octet-stream 下载，带 `Bearer` 认证）查询最新 Release，比较版本后下载安装包到临时目录，应用退出（before-quit）时以 NSIS 静默模式 `/S` 运行安装器。electron-updater 的 GitHub provider 走 `releases.atom` 端点，对 `gho_` token 与私有仓库返回 404，故弃用。
- 仓库可见性：当前为公开仓库，无需 token；若改回私有，设置 `SANDBOX_HARNESS_GITHUB_TOKEN`（或 `GH_TOKEN`）即可恢复更新检查。
- 发布新版本的流程：提升 `package.json` 的 `version` → 提交并推送匹配的 `v*` tag，`.github/workflows/release.yml` 自动检查、构建并发布 GitHub Release（安装包、`.blockmap` 与 `latest.yml`）。自动更新已用 0.0.0 打包产物对 v0.1.0 Release 实测（检测 + 下载），安装环节的签名校验待代码签名配置后完整验证。
- 已提供 `.github/workflows/release.yml`：推送匹配 `package.json` 版本的 `v*` tag 时，在 Windows runner 上执行 `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm dist:desktop`，并把安装包、`.blockmap` 与 `latest.yml` 发布为该 tag 的 GitHub Release（`permissions: contents: write`，使用 `GITHUB_TOKEN`）。tag 与版本不一致会直接失败；工作流只在推送 tag 时触发，普通分支 push 不会发布。
- `pnpm build`：先 `tsc -p tsconfig.build.json` 输出核心 `dist/`，再执行 `electron-vite build` 输出桌面端 `out/`；`tsconfig.build.json` 排除 `src/desktop`，桌面端由 electron-vite 构建。
- `pnpm typecheck` 覆盖核心、桌面端与 `electron.vite.config.ts`。
- 若终端设置了 `ELECTRON_RUN_AS_NODE`，请先取消该环境变量，否则 Electron 会以 Node 模式启动而不是打开窗口。
- 单测：`tests/desktop/` 覆盖 main 的纯函数（`app-info`、`navigation`、`approval-grants`）；审批门控与工具事件投影测试在 `tests/chat/`；完整 Electron 窗口与 IPC 端到端测试留待后续接入 Playwright。

## 7. 演进与待接入

- **接入方式**：main 进程内实例化 `src/core/` 的 Application Layer，通过类型化 IPC 暴露给 renderer，不额外启动 HTTP 服务；Web 端继续使用 HTTP + SSE；CLI 本地调用。三端共用同一会话服务与 Agent Loop。
- **当前对话模式**：模型由 `SANDBOX_HARNESS_MODEL` 决定（未设置时：`SANDBOX_HARNESS_PROVIDER=workbuddy` 时读取 WorkBuddy 配置默认 `Auto`；配置了 `ONEROUTER_CMAIOT_API_KEY` 或 `SANDBOX_HARNESS_PROVIDER=cmaiot` 时使用 `cmaiot` 的 `Auto`；否则使用 fake adapter）。
  - `workbuddy` preset：读取 `~/.workbuddy/models.json` 中对应模型的 URL / 模型列表；WorkBuddy 自身对 `apiKey` 做了 `$wbEncrypted` 加密，无法直接解密，因此 Key 仍需 `SANDBOX_HARNESS_API_KEY` 或 `ONEROUTER_CMAIOT_API_KEY`（仅 main 进程内存使用，不在 renderer 或日志中出现）。
  - `cmaiot` preset：Base URL `https://onerouter.cmaiot.cn/v1`，API Key 读取 `ONEROUTER_CMAIOT_API_KEY`（或 `SANDBOX_HARNESS_API_KEY`）。
  - 通用 OpenAI-compatible provider：使用 `SANDBOX_HARNESS_API_KEY` / `SANDBOX_HARNESS_BASE_URL`。
  - 输入框底部工具栏提供自定义模型下拉菜单（非原生 `<select>`，带按模型名称实时搜索、浮层选项、选中勾选与 Esc/点击外部关闭；搜索框内按 Enter 选择首个匹配项）与右下角向上箭头发送按钮；切换模型调用 `desktop:chat:set-model`，把所选模型写入当前会话的 `sessions.default_model`，后续消息按该模型创建适配器。
  - 「新聊天」与空工作区使用本地草稿，首次发送非空消息时才创建会话并应用所选模型。草稿的完全访问授权经原生确认后绑定窗口、工作区和路径，仅在首次创建匹配会话时转移。应用版本由主进程通过顶部 About 菜单展示（macOS 使用系统应用菜单），聊天列表仅显示标题。默认标题由 `src/chat/chat-title.ts` 根据首条用户问题生成，归一化空白后最多取 32 个字符。首条消息落库后通过 `session_title` 更新列表与页头。旧「新对话」同样适用，保留自定义标题，不回写历史。
  - 工作区管理：侧边栏常驻可滚动的工作区列表，单击切换，悬停查看路径。标题栏可按名称或路径搜索。「＋」打开新建工作区弹窗，支持自定义名称、选择和更换单个本机文件夹，仅在确认创建时保存并切换。每行「…」通过 `WorkspaceActions.tsx` 在按钮旁打开浮层，无需切换当前对话。可重命名、编辑名称与目录或确认删除，编辑弹窗仅显示文件夹名称，悬停查看完整路径。下方「添加文件夹」可选择替换目录，保存后生效。改目录时提示已有对话跟随新目录并重置审批模式；路径会 `realpath` 规范化并校验目录存在/不重复；新会话归属当前工作区，会话列表按工作区筛选；删除工作区会级联删除该工作区的会话/消息/事件记录但不触碰本地文件。允许删除最后一个工作区。无工作区时显示「添加工作区」引导，隐藏输入框，首次启动和重启均不自动创建工作区。
  - Agent Loop 使用 `workspaceWrite` 策略；发送消息使用会话记录的 `workspaceRoot` 作为工具边界。会话与消息通过 `MySqlEventStore` 写入本地 MySQL（见 [session.md](./session.md) 与 ADR 0001）。
- **待接入**：Electron 窗口端到端测试；与 Web UI 共享更多 React 组件（目前复用 `src/chat/` 的协议类型与纯逻辑）。
- **打包**：后续采用 electron-builder 或 Electron Forge 输出安装包（首版优先 Windows）；产物走独立发版流程，不提交到仓库。
