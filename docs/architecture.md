# sandbox-harness 架构设计

> - 文档状态：Draft v0.1（待评审）
> - 更新日期：2026-12-31
> - 适用范围：sandbox-harness 最小可用版本（MVP）及后续演进
> - 相关文档：[需求文档](./requirements.md) · [模块技术文档](./tech/) · [AGENTS.md](../AGENTS.md)

本文只保留跨模块的设计原则、总体结构、领域与事件模型、接口和公共约定。各模块内部设计见 `docs/tech/` 下与 `src/` 同名的技术文档；文档索引与更新规则见 [AGENTS.md](../AGENTS.md)。

## 1. 设计原则

1. **显式状态机**：一次运行（Run）的状态由事件驱动，可从事件日志重建。
2. **单核多入口**：CLI、Web 与桌面端（Electron）共用同一个会话服务和 Agent Loop，不复制业务逻辑。
3. **工具默认最小权限**：工具声明只读/副作用等级，执行前统一经过权限策略。
4. **错误可见，不伪造成功**：工具失败、模型失败、权限拒绝都以结构化事件呈现，并把可恢复错误反馈给模型。
5. **输出有界**：所有工具输出、上下文和重试次数都有上限，防止内存和 token 爆炸。
6. **只追加不改写**：会话事件和原始消息不可变；压缩只产生新事件，不覆盖历史。
7. **简单优先**：MVP 不引入重型 Agent 框架，核心循环自己实现，便于理解和调试。

## 2. 总体架构

```text
┌──────────────────────────────┐
│    CLI / Web / Desktop UI    │
│  输入 · 流式展示 · 审批弹窗   │
└──────────────┬───────────────┘
               │ 命令 / 事件（SSE 或本地调用）
┌──────────────▼───────────────┐
│       Application Layer      │
│ SessionService · RunService  │
└──────────────┬───────────────┘
               │
┌──────────────▼───────────────┐
│          Agent Loop          │
│ 组装上下文 → 模型 → 工具 → 回填 │
└───┬────────┬─────────┬───────┘
    │        │         │
┌───▼───┐ ┌──▼─────┐ ┌─▼─────────────┐
│Prompt │ │ LLM    │ │ Tool Registry  │
│Context│ │ Adapter│ │ 内置工具 + MCP  │
└───┬───┘ └──┬─────┘ └─┬─────────────┘
    │        │         │ 权限检查 / 审批
    │        │    ┌────▼──────────────┐
    │        │    │ Sandbox / Executor │
    │        │    │ 路径边界 进程管理   │
    │        │    └───────────────────┘
    │        │
┌───▼────────▼────────────────────┐
│ Event Store（JSONL + SQLite）    │
│ 会话恢复 · 审计 · 投影查询        │
└─────────────────────────────────┘
```

### 2.1 组件职责

| 组件 | 职责 |
|---|---|
| CLI / Web / Desktop UI | 接收用户输入，展示流式文本、工具状态、审批请求；不承载核心业务规则 |
| Application Layer | 创建/恢复会话与运行，协调事件分发，校验请求 |
| Agent Loop | 驱动模型调用与工具执行的循环，处理取消、预算、终止条件 |
| Prompt & Context | 按稳定顺序组装提示词与历史，压缩/裁剪超预算内容，统计 token |
| LLM Adapter | 统一流式事件协议，隔离供应商差异、超时、错误分类 |
| Tool Registry | 工具注册、JSON Schema 参数校验、能力/副作用声明 |
| Permission / Sandbox | 工作区边界、读写等级、审批策略、执行超时与进程清理 |
| Event Store | 追加写事件日志，SQLite 存索引/元数据，支持重放与投影 |
| Extension / MCP | 通过 MCP 发现与调用外部工具，将结果转换为统一事件 |

单包阶段 Application Layer（SessionService、RunService）归入核心模块 `src/core/`；CLI 入口位于 `src/cli/`，桌面端入口位于 `src/desktop/`，后续拆 workspace 时分别迁入 `packages/core/`、`apps/cli/` 与 `apps/desktop/`。

## 3. 核心领域模型

### 3.1 实体

```ts
interface Session {
  id: string
  title: string
  workspaceRoot: string   // 工作区根目录（规范化绝对路径）
  createdAt: string
  updatedAt: string
  defaultModel: string
}

interface Run {
  id: string
  sessionId: string
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'waiting_approval' | 'interrupted'
  model: string
  startedAt: string
  endedAt?: string
}

type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; callId: string }
  | { type: 'tool_result'; callId: string }

interface Message {
  id: string
  runId: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: MessagePart[]  // text / thinking / tool_call / tool_result
  createdAt: string
  meta?: Record<string, unknown>
}

interface ToolCall {
  id: string
  name: string
  arguments: unknown       // 已通过 Zod 校验；JSON Schema 仅导出给模型使用
  status: 'pending' | 'approved' | 'denied' | 'running' | 'succeeded' | 'failed' | 'cancelled'
}

interface ToolResult {
  callId: string
  content: string
  isError: boolean
  truncated: boolean
}

interface TokenUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}
```

### 3.2 事件模型

所有状态变化以事件形式追加写入对应会话的事件日志（event sourcing）：

```ts
interface HarnessEvent {
  id: string
  sessionId: string
  runId?: string
  seq: number             // 会话内跨 Run 严格递增序号
  schemaVersion: number   // 事件结构版本，当前为 1
  type: EventType
  payload: unknown        // 各事件载荷约定见 3.3
  createdAt: string       // ISO-8601 UTC
}

// 主要事件类型
type EventType =
  | 'session.created'
  | 'message.appended'
  | 'run.started'
  | 'model.delta'           // text / thinking 增量
  | 'model.completed'       // 包含 usage、finishReason
  | 'tool.requested'
  | 'approval.requested'
  | 'approval.resolved'
  | 'tool.started'
  | 'tool.completed'        // 含 isError、耗时、截断标记
  | 'context.compacted'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled'
  | 'run.interrupted'
```

设计约定：

- 事件只追加，不更新、不删除
- 事件序号在会话内跨 Run 连续递增，便于排序和去重
- 消息原文和工具结果全文保存在事件中（超长结果另存附件，事件只引用）
- 会话列表、消息列表是事件日志的查询投影（当前桌面端落库到本地 MySQL 的 `sessions` / `messages` 表，事件保存在 `events` 表；决策见 [ADR 0001](./adr/0001-mysql-session-storage.md)）

### 3.3 事件载荷约定

以下为载荷契约草案，M1 实现时用 TS 类型 + Zod schema 固化并补测试：

| 事件类型 | `payload` 约定 |
|---|---|
| `session.created` | `Session` 实体 |
| `message.appended` | `Message` 实体（原文按 `MessagePart` 保存） |
| `run.started` | `Run` 实体与用户输入 |
| `model.delta` | 本轮文本/思考/工具调用增量（与 `LlmStreamEvent` 对齐） |
| `model.completed` | 文本、思考、工具调用列表、`finishReason`、`usage` |
| `tool.requested` | 已通过 Zod 校验的 `ToolCall` |
| `approval.requested` | 工具名、参数摘要、影响范围与策略判定（脱敏） |
| `approval.resolved` | 审批结果、可选辅助评估分类或完全访问标记、原因与时间 |
| `tool.started` | `callId` 与开始时间 |
| `tool.completed` | `ToolResult`、耗时与结构化元数据 |
| `context.compacted` | 摘要文本与被压缩的消息范围（不覆盖原消息） |
| `run.completed` | 最终 `finishReason` 与 `usage` |
| `run.failed` | 分类后的错误信息（错误码、可重试标记） |
| `run.cancelled` | 取消原因 |
| `run.interrupted` | 中断原因与恢复时间 |

## 4. 技术栈（MVP 建议）

| 领域 | 选型 | 说明 |
|---|---|---|
| 语言/运行时 | TypeScript + Node.js 22.12+ / 24+ | 与模型流式、前端生态契合 |
| 包管理 | pnpm workspace | 先单包，模块变大后拆 workspace |
| Schema 校验 | Zod | 工具入参、配置、事件结构统一校验 |
| 模型接入 | OpenAI 官方 SDK 或轻量 fetch 封装 | 先实现 OpenAI-compatible SSE 适配器 |
| Agent Loop | 自研状态机 | 不引入 LangChain/CrewAI 等重框架 |
| 本地服务 | Fastify 或 Hono | Web 模式下提供 HTTP + SSE |
| 前端 | React + Vite + TypeScript | Web 与桌面 renderer 共用 UI 组件：流式聊天、工具卡片、审批弹窗、diff 预览 |
| 桌面端 | Electron + electron-vite（Vite + React） | 桌面入口位于 `src/desktop/`，详见 [desktop.md](./tech/desktop.md) |
| 持久化 | JSONL + 本地 MySQL 8（mysql2） | CLI / 可移植场景用 JSONL；桌面端用 MySQL 的 `workspaces` / `sessions` / `messages` / `events` 表，SQLite 方案暂缓 |
| MCP | `@modelcontextprotocol/sdk` | 标准协议接入外部工具 |
| 日志 | pino | 结构化日志，敏感字段脱敏 |
| 测试 | Vitest + Playwright | 核心单测、mock LLM 集成测试、前端与桌面端 E2E |

> 选型理由：MVP 优先迭代速度和调试体验。Python 生态也可行，但本项目暂以 TypeScript 为准。

## 5. 接口

### 5.1 CLI（MVP 优先）

```text
sandbox-harness run [--cwd <dir>] [--model <name>] [--policy readOnly|workspaceWrite] <prompt...>
sandbox-harness sessions list
sandbox-harness resume <session-id> [prompt...]
```

首版 CLI 支持交互式多轮输入、流式打印思考/正文/工具调用摘要、审批提示（y/n）、Ctrl+C 取消。

单包阶段 CLI 入口位于 `src/cli/`（见 [cli.md](./tech/cli.md)），拆 workspace 后迁入 `apps/cli/`。

### 5.2 Web API（后续）

| 方法与路径（草案） | 说明 |
|---|---|
| `POST /api/sessions` | 创建会话 |
| `GET /api/sessions` | 会话列表/分页 |
| `GET /api/sessions/:id/events` | 历史事件分页查询 |
| `POST /api/sessions/:id/runs` | 提交用户输入并启动 Run，SSE 回流事件 |
| `POST /api/runs/:id/cancel` | 取消运行 |
| `POST /api/approvals/:id` | 提交审批决定 |

路径与格式在实现前通过 ADR 固化；所有接口本地鉴权（随机令牌）且默认只监听 `127.0.0.1`。

### 5.3 桌面端（Electron，脚手架阶段）

单包阶段位于 `src/desktop/`，按 Electron 三进程划分：`main/`（生命周期、窗口与 IPC adapter）、`preload/`（contextBridge 白名单 API）、`renderer/`（React UI，沙箱化），共享契约在 `shared/`。桌面端是薄壳，业务规则与权限策略复用 `src/core/`，IPC 契约与安全默认值见 [desktop.md](./tech/desktop.md)；后续拆 workspace 时迁入 `apps/desktop/`。

## 6. 前端交互（后续阶段）

- 会话侧栏：新建、置顶、搜索、重命名、删除
- 对话区：流式展示思考过程与正文，工具调用卡片显示状态、耗时、可展开结果
- 审批：阻塞中的工具调用弹出确认框，展示参数、影响与允许/拒绝
- 文件改动：Diff 预览（Monaco 或轻量 diff 组件），支持跳转到文件
- 失败恢复：显示错误分类与重试按钮；中断会话在顶部提示「已中断」

MVP 阶段以上仅实现 CLI，Web 端与桌面端在核心 Loop 稳定后再接入同一 Application Layer；桌面端当前只落地 Electron 壳与渲染层脚手架，不包含业务界面。

## 7. 安全与可观测性

- 日志、事件、前端响应统一做敏感字段脱敏（apiKey、Authorization、token、password）。
- 本地服务只绑定 loopback；WebSocket/SSE 使用一次性会话令牌。
- 每次工具调用记录：工具名、参数摘要（隐去密钥）、耗时、退出码、是否截断、审批人/策略判定。
- 指标：每轮 token 用量、首字延迟、总耗时、工具耗时分布、重试次数、失败分类。
- 可选 OpenTelemetry trace：run → model call → tool call 的 span 树。

### 7.1 错误与错误码约定

| 层 | 类型 | 消息语言 | 约定 |
|---|---|---|---|
| `src/core`、`src/llm` | `HarnessError(code, message, { retryable })` | 英文 | 内部错误；`toRunErrorInfo` 写入 `run.failed` 并进入日志，适配器/界面据此展示错误码 |
| `src/sandbox` | `PathAccessError(code, message)` | 英文 | 路径越界/非法，`code` 为 `PATH_OUTSIDE_WORKSPACE` 等稳定值 |
| `src/chat`（ChatService、ApprovalGate） | `ChatError(code, message)` | 中文（用户可见） | `code ∈ not_found / invalid_input / conflict / unsupported_model / run_failed`；`run_failed` 以 run 错误码为消息前缀。HTTP 适配器按 `code` 映射（`not_found` → 404，其余 → 400），不得匹配消息文本 |
| `src/tools` 工具实现 | `Object.assign(new Error(message), { code })` | 英文 | 由 `ToolRegistry.execute` 捕获并转为 `{ isError: true }` 结果回填给模型 |

新增用户可见错误一律抛 `ChatError`；适配器（`src/server/app.ts`、桌面 IPC）只做状态映射或透传消息。

## 8. 测试策略

| 层次 | 工具 | 覆盖内容 |
|---|---|---|
| 单元测试 | Vitest | 事件重放、上下文裁剪、Zod 工具校验、路径边界、错误分类 |
| 集成测试 | Vitest + mock OpenAI SSE server | 流式解析、工具调用拼接、工具失败回填、取消、超时、usage |
| 沙箱测试 | Vitest | Windows 绝对路径/大小写/符号链接/UNC；子进程超时与孤儿清理 |
| 恢复测试 | Vitest | 中断在模型流、工具执行、审批等待等状态后的恢复行为 |
| 端到端 | Playwright（Web 阶段，桌面端后续沿用） | 新建会话→提问→审批→工具结果→最终回答 |

原则：模型用 fake adapter/mock server 固定输出，保证测试确定性且不消耗真实 token。

MySQL 集成测试由 `tests/global-setup.ts` 使用独立数据库 `sandbox_harness_test`（每次运行重建 schema，结束后删除；通过 `tests/setup.ts` 注入到每个测试 worker，业务库 `sandbox_harness` 不会被读写）。`vitest.config.ts` 使用 `fileParallelism: false` 串行运行测试文件，避免共享数据库的行锁竞争；未提供 `SANDBOX_HARNESS_MYSQL_*` 凭据时集成测试自动跳过。

## 9. 代码目录（演进目标）

```text
sandbox-harness/
├── apps/
│   ├── cli/              # 命令行入口（MVP）
│   ├── server/           # HTTP + SSE（后续）
│   ├── web/              # 浏览器 UI（后续）
│   └── desktop/          # Electron 桌面端（脚手架已先行，后续迁入）
├── packages/
│   ├── core/             # Agent Loop、事件模型、权限策略
│   ├── llm/              # OpenAI-compatible 适配器与统一事件
│   ├── tools/            # 内置工具、注册表、MCP 适配
│   ├── sandbox/          # 路径边界、子进程执行器
│   ├── session/          # JSONL Event Store、SQLite 投影
│   └── prompt/           # 上下文组装与压缩
├── docs/
│   └── architecture.md
├── tests/
├── LICENSE
└── README.md
```

MVP 可先放在单包 `src/` 下按模块分目录，边界稳定后再拆 workspace 包。当前 M0–M3 已完成：核心循环、真实模型 SSE 适配器、写工具 / 编辑 / Shell、审批流程与基础日志、桌面端、MySQL 会话存储、JSONL 中断恢复、本地 HTTP/SSE 服务与 Web UI 均已落地。模块源码、模块技术文档与状态如下：

| 模块 | 源码目录 | 技术文档 | 当前状态 |
|---|---|---|---|
| core（Agent Loop、事件模型、权限策略、Application Layer） | `src/core/` | [core.md](./tech/core.md) | 实现中（M1 核心循环、M2 权限策略 / 审批 / 日志已实现） |
| llm（LLM 适配器） | `src/llm/` | [llm.md](./tech/llm.md) | 实现中（M1 fake adapter、M2 OpenAI-compatible SSE 适配器已实现） |
| tools（工具注册表与内置工具） | `src/tools/` | [tools.md](./tech/tools.md) | 实现中（M1 只读工具、M2 写工具 / 编辑 / Shell 已实现，M4 MCP 与网络工具待实现） |
| sandbox（路径边界与子进程执行） | `src/sandbox/` | [sandbox.md](./tech/sandbox.md) | 实现中（M1 路径边界、M2 子进程执行已实现，M5 强隔离待实现） |
| session（事件存储、恢复与投影） | `src/session/` | [session.md](./tech/session.md) | 实现中（M1 内存 / JSONL 与重放、M2 MySQL 会话与工作区存储、M3 JSONL 中断恢复已实现，SQLite 投影待实现） |
| chat（传输无关聊天编排与协议） | `src/chat/` | [chat.md](./tech/chat.md) | 已实现（ChatService、审批门控、工具卡片投影、线协议 DTO，桌面端与 HTTP 服务共用） |
| server（本地 HTTP/SSE 聊天服务） | `src/server/` | [server.md](./tech/server.md) | 已实现（Hono + 随机令牌 + 127.0.0.1，会话/Run/审批 API、SSE 推送、React Web UI 与 Playwright E2E） |
| prompt（上下文组装与压缩） | `src/prompt/` | [prompt.md](./tech/prompt.md) | 实现中（M1 基础组装已实现，M4 预算与压缩待实现） |
| cli（命令行入口：参数解析、事件渲染、审批交互） | `src/cli/` | [cli.md](./tech/cli.md) | 实现中（`run` 单次/交互与真实模型、审批已实现，`serve` 启动本地服务；`sessions list` / `resume` 待接入） |
| desktop（Electron 壳：主进程、preload、React renderer、IPC 契约） | `src/desktop/` | [desktop.md](./tech/desktop.md) | 已实现（桌面端对话、模型切换、工作区与对话管理、MySQL 会话记录、打包与自动更新；窗口端到端测试待接入） |

## 10. 参考资料

- DeepSeek Harness（DSH）已安装版本 `0.3.0-rc.4` 的公开设计思路：本地优先、工具桥接、MCP 扩展、按会话隔离上下文
- Model Context Protocol 规范
- OpenAI Chat Completions Streaming / Tool Calls 协议
