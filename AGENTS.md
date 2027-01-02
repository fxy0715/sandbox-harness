# AGENTS.md

sandbox-harness 是本地优先的 AI Agent Harness。
当前 M0–M3 已完成：最小核心循环、真实模型 OpenAI-compatible SSE 适配器、写工具 / 编辑 / Shell、权限策略与审批流程、基础日志、Electron 桌面端聊天界面（模型切换、工作区管理、对话管理）、本地 MySQL 会话记录、应用图标（`pnpm icon:generate`）、electron-builder 打包与自研 GitHub API 自动更新、JSONL 事件恢复与中断状态标记、Hono 本地 HTTP/SSE 聊天服务（`pnpm serve`）与 React Web 聊天界面（Playwright E2E）；文档为 Draft v0.1（待评审）。

## 文档地图

修改前按触发条件读对应文档；新增文档时同步登记到这里。

- 需求范围、验收标准、里程碑：`docs/requirements.md`
- 系统分层、模块边界、领域与事件模型：`docs/architecture.md`
- 修改某个模块前，读与 `src/` 同名的技术设计：`docs/tech/<module>.md`（`chat`、`cli`、`core`、`desktop`、`llm`、`server`、`tools`、`sandbox`、`session`、`prompt`）
- 技术取舍的原因：`docs/adr/`；出现难以回退或存在真实备选方案的决策时新增 ADR
- 使用方式与当前状态：`README.md`（中文）与 `README.en.md`（英文）

## 目录地图

- `src/cli/` — 命令行入口、参数解析、事件渲染与审批交互
- `src/chat/` — 传输无关聊天编排：ChatService、审批门控、工具卡片投影与线协议 DTO（桌面端与 HTTP 服务共用）
- `src/core/` — 领域模型、事件模型、Agent Loop、权限策略、Application Layer（SessionService / RunService）
- `src/desktop/` — Electron 桌面端：`main/`（生命周期、窗口、IPC adapter）、`preload/`（contextBridge 白名单 API）、`renderer/`（React UI）、`shared/`（IPC 契约与 DTO）
- `src/llm/` — LLM 适配器接口与实现
- `src/tools/` — 工具注册表与内置工具
- `src/sandbox/` — 工作区路径边界与子进程执行
- `src/session/` — 事件存储、恢复与 MySQL 会话记录
- `src/server/` — 本地 HTTP/SSE 聊天服务（Hono，`pnpm serve`，仅监听 127.0.0.1 + 随机令牌）；`src/server/web/` 为 React Web UI（`pnpm build:web` 构建，服务端静态托管）
- `src/prompt/` — 上下文组装、裁剪与压缩
- `tests/` — 测试，按 `src/` 结构镜像
- `docs/` — 需求、架构、模块技术设计与 ADR
- `db/` — MySQL 建表 SQL（`mysql-schema.sql`）
- `scripts/` — 文档校验、`init-mysql.mjs`（`pnpm db:init`）、`generate-icon.mjs`（`pnpm icon:generate`）、`run-desktop.mjs`（桌面端启动包装）与 `e2e-serve.mjs`（Playwright 用隔离服务）

MVP 阶段保持单包 `src/`；模块边界稳定后再拆 pnpm workspace，拆分目标见 `docs/architecture.md` 的“代码目录（演进目标）”。

## 常用命令

`package.json` 的 scripts 是命令的唯一来源。提交前运行 `pnpm check`（typecheck + oxlint + prettier format check + 单测 + 文档校验）；单独检查代码用 `pnpm lint`（oxlint），格式化用 `pnpm format`（prettier），单独校验文档用 `pnpm docs:check`；`pnpm build` 构建核心（`dist/`）与桌面端（`out/`）；CLI 用 `pnpm dev -- run --model fake <prompt>` 或 `--model <name>`（真实模型读取 `SANDBOX_HARNESS_API_KEY` / `SANDBOX_HARNESS_BASE_URL`；`cmaiot` preset 读取 `ONEROUTER_CMAIOT_API_KEY` 并默认 `Auto` / `https://onerouter.cmaiot.cn/v1`；`SANDBOX_HARNESS_PROVIDER=workbuddy` 读取 `~/.workbuddy/models.json` 的模型列表/地址，但 WorkBuddy 的 apiKey 是 `$wbEncrypted` 加密对象不可直接复用，仍需 env 提供密钥；写操作需 `--policy workspaceWrite` 并 y/N 审批）；本地聊天服务用 `pnpm serve`（`--port` 或 `SANDBOX_HARNESS_SERVER_PORT`，默认 8787，启动时打印随机 Bearer 令牌，API 与 SSE 见 docs/tech/server.md）；桌面端开发用 `pnpm dev:desktop`（renderer HMR，main/preload 源码变更会自动重建并重启 Electron），预览生产构建用 `pnpm start:desktop`；打包用 `pnpm pack:desktop`（目录版）或 `pnpm dist:desktop`（NSIS 安装包，输出 `release/`，已忽略）；推送与 `package.json` 版本一致的 `v*` tag 会触发 `.github/workflows/release.yml` 自动构建并发布 GitHub Release；MySQL 建表用 `pnpm db:init`（读取 `SANDBOX_HARNESS_MYSQL_*` 环境变量）；Playwright E2E 用 `pnpm test:e2e`（先 `pnpm exec playwright install chromium`，运行时需本地 MySQL 凭据环境变量）。

本地凭据放在项目根 `.env`（gitignored；不入库）即可：`pnpm dev`、`pnpm serve`、`pnpm db:init` 以 `--env-file-if-exists=.env` 自动加载，桌面端 `pnpm dev:desktop` / `pnpm start:desktop` 经 `scripts/run-desktop.mjs` 加载 `.env` 并清除 DSH 终端注入的 `ELECTRON_RUN_AS_NODE`。

## 开发约定

- 代码、标识符、代码注释用英文；文档与对用户的回复用简体中文，`README.en.md` 是 `README.md` 的英文镜像。
- 错误分层：`core` / `llm` 用 `HarnessError(code, message, { retryable })`（英文，进日志与 `run.failed`）；`sandbox` 用 `PathAccessError`；`chat` 层面向用户的错误用 `ChatError(code, 中文消息)`（`not_found` / `invalid_input` / `conflict` / `unsupported_model` / `run_failed`），适配器按 `code` 映射状态（`not_found` → 404，其余 400），不要匹配消息文本；工具实现抛带 `code` 的 `Error`，由 `ToolRegistry` 转为 `isError` 结果。
- 代码风格由 Prettier（`.prettierrc.json`：无分号、单引号、printWidth 120）与 oxlint（`.oxlintrc.json`：correctness 为 error，关闭 React Compiler 的 set-state-in-effect 与三项 vitest 风格规则）强制，`pnpm check` 会校验 lint 与格式。
- 遵循架构不变量：显式状态机、只追加事件、最小权限、输出有界、错误可见。需要偏离时先改架构文档或写 ADR。
- API Key 等凭据只从环境变量或凭据存储读取，不写入代码、日志、会话事件与前端可见字段。
- 测试使用 fake LLM adapter / mock SSE server，确定性优先，不消耗真实 token。
- Electron 安全边界：renderer 运行在 `contextIsolation` + `sandbox` 下且禁用 Node；只能通过 preload 的 `window.desktop` 白名单 API 访问 main；业务规则放 `src/core/`，main/preload 只做适配；IPC 通道与 DTO 由 `src/desktop/shared/ipc.ts` 统一声明。
- MySQL 凭据只从 `SANDBOX_HARNESS_MYSQL_*` 环境变量读取，只在 Electron main / 服务端使用，不进入 renderer、日志、事件或仓库；建表/迁移脚本可重复执行且不删除已有数据。

## 文档与代码同步

- 接口、行为、命令、目录变化时，同一次改动内更新对应文档。
- 需求范围或验收标准变化 → `docs/requirements.md`；`[x]` 只在实现与测试落地后勾选。
- 分层、模块边界、跨模块约定变化 → `docs/architecture.md`。
- 模块内部设计变化 → `docs/tech/<module>.md`，并更新状态头（设计草案 / 实现中 / 已实现）与代码位置。
- 决策存在真实取舍 → `docs/adr/NNNN-短标题.md`（背景、决策、后果）。
- 使用方式、当前阶段变化 → `README.md` 与 `README.en.md` 同步更新。
- 接口契约用 TS 类型、Zod schema 与测试表达，文档只引用，不复制大段代码。
