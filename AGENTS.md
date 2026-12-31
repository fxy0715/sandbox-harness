# AGENTS.md

sandbox-harness 是本地优先的 AI Agent Harness。
当前 M1 最小核心循环已完成（M2 待开始）：领域 / 事件模型、内存与 JSONL 事件日志、fake LLM adapter、只读工具、Agent Loop 与最小 CLI 已落地；Electron 桌面端架构脚手架已落地；文档为 Draft v0.1（待评审）。

## 文档地图

修改前按触发条件读对应文档；新增文档时同步登记到这里。

- 需求范围、验收标准、里程碑：`docs/requirements.md`
- 系统分层、模块边界、领域与事件模型：`docs/architecture.md`
- 修改某个模块前，读与 `src/` 同名的技术设计：`docs/tech/<module>.md`（`cli`、`core`、`desktop`、`llm`、`tools`、`sandbox`、`session`、`prompt`）
- 技术取舍的原因：`docs/adr/`；出现难以回退或存在真实备选方案的决策时新增 ADR
- 使用方式与当前状态：`README.md`（中文）与 `README.en.md`（英文）

## 目录地图

- `src/cli/` — 命令行入口、参数解析、事件渲染与审批交互
- `src/core/` — 领域模型、事件模型、Agent Loop、权限策略、Application Layer（SessionService / RunService）
- `src/desktop/` — Electron 桌面端：`main/`（生命周期、窗口、IPC adapter）、`preload/`（contextBridge 白名单 API）、`renderer/`（React UI）、`shared/`（IPC 契约与 DTO）
- `src/llm/` — LLM 适配器接口与实现
- `src/tools/` — 工具注册表与内置工具
- `src/sandbox/` — 工作区路径边界与子进程执行
- `src/session/` — 事件存储、恢复与 SQLite 投影
- `src/prompt/` — 上下文组装、裁剪与压缩
- `tests/` — 测试，按 `src/` 结构镜像
- `docs/` — 需求、架构、模块技术设计与 ADR

MVP 阶段保持单包 `src/`；模块边界稳定后再拆 pnpm workspace，拆分目标见 `docs/architecture.md` 的“代码目录（演进目标）”。

## 常用命令

`package.json` 的 scripts 是命令的唯一来源。提交前运行 `pnpm check`（typecheck + 单测 + 文档校验）；单独校验文档用 `pnpm docs:check`；`pnpm build` 构建核心（`dist/`）与桌面端（`out/`）；M1 CLI 用 `pnpm dev -- run --model fake <prompt>`；桌面端开发用 `pnpm dev:desktop`，预览生产构建用 `pnpm start:desktop`。

## 开发约定

- 代码、标识符、代码注释用英文；文档与对用户的回复用简体中文，`README.en.md` 是 `README.md` 的英文镜像。
- 遵循架构不变量：显式状态机、只追加事件、最小权限、输出有界、错误可见。需要偏离时先改架构文档或写 ADR。
- API Key 等凭据只从环境变量或凭据存储读取，不写入代码、日志、会话事件与前端可见字段。
- 测试使用 fake LLM adapter / mock SSE server，确定性优先，不消耗真实 token。
- Electron 安全边界：renderer 运行在 `contextIsolation` + `sandbox` 下且禁用 Node；只能通过 preload 的 `window.desktop` 白名单 API 访问 main；业务规则放 `src/core/`，main/preload 只做适配；IPC 通道与 DTO 由 `src/desktop/shared/ipc.ts` 统一声明。

## 文档与代码同步

- 接口、行为、命令、目录变化时，同一次改动内更新对应文档。
- 需求范围或验收标准变化 → `docs/requirements.md`；`[x]` 只在实现与测试落地后勾选。
- 分层、模块边界、跨模块约定变化 → `docs/architecture.md`。
- 模块内部设计变化 → `docs/tech/<module>.md`，并更新状态头（设计草案 / 实现中 / 已实现）与代码位置。
- 决策存在真实取舍 → `docs/adr/NNNN-短标题.md`（背景、决策、后果）。
- 使用方式、当前阶段变化 → `README.md` 与 `README.en.md` 同步更新。
- 接口契约用 TS 类型、Zod schema 与测试表达，文档只引用，不复制大段代码。
