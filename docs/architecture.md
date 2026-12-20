# sandbox-harness 架构设计

> 文档状态：Draft v0.1（待评审）  
> 更新日期：2026-12-20  
> 适用范围：sandbox-harness 最小可用版本（MVP）及后续演进

## 1. 背景与定位

`sandbox-harness` 是一个本地优先（local-first）的 AI Agent Harness，用于把大模型的推理与工具调用能力组织成可运行、可观察、可恢复的编码/自动化助手。

它不训练模型，也不替代模型服务；它负责包在模型外面的一切：

- 组装上下文并驱动「模型 ↔ 工具」循环
- 提供受权限约束的文件、命令、网络等工具
- 持久化会话与每一步事件，支持中断、恢复和审计
- 隔离不同模型供应商的协议差异
- 提供可扩展的工具与 MCP 插件机制

项目的理念是 **thin core, explicit state, least privilege**：核心保持小而清晰，状态显式记录，默认最小权限。

## 2. 目标与非目标

### 2.1 目标（MVP）

1. **本地优先**：单机即可运行，不依赖云端数据库或账号系统。
2. **模型无关**：内置一个 OpenAI-compatible 适配器即可接入 DeepSeek、Qwen、GLM 等网关；接口允许后续扩展其他协议。
3. **可控工具循环**：支持流式输出、工具调用、取消、超时、最大轮数和预算限制。
4. **安全执行**：读写文件与 Shell 命令受工作区边界、权限等级和审批策略约束。
5. **可恢复**：会话事件追加写入日志，进程中断后可从历史恢复；未完成的工具调用不能被静默重复执行。
6. **可扩展**：工具注册表 + MCP 客户端；后续可加入插件机制。
7. **可验证**：核心逻辑通过确定性单测和 mock 模型集成测试覆盖。

### 2.2 非目标（MVP 不做）

- 不训练、微调或托管大模型，不做通用 API 网关
- 不做多租户 SaaS、账号体系与计费
- 不做完整工作流编排、多智能体协作和插件市场
- 不承诺跨平台强隔离；MVP 先保证路径边界与审批，强隔离作为演进项
- 不追求一开始就兼容 DSH 的全部功能和插件协议

## 3. 设计原则

1. **显式状态机**：一次运行（Run）的状态由事件驱动，可从事件日志重建。
2. **单核多入口**：CLI 与 Web 共用同一个会话服务和 Agent Loop，不复制业务逻辑。
3. **工具默认最小权限**：工具声明只读/副作用等级，执行前统一经过权限策略。
4. **错误可见，不伪造成功**：工具失败、模型失败、权限拒绝都以结构化事件呈现，并把可恢复错误反馈给模型。
5. **输出有界**：所有工具输出、上下文和重试次数都有上限，防止内存和 token 爆炸。
6. **只追加不改写**：会话事件和原始消息不可变；压缩只产生新事件，不覆盖历史。
7. **简单优先**：MVP 不引入重型 Agent 框架，核心循环自己实现，便于理解和调试。

## 4. 总体架构

```text
┌──────────────────────────────┐
│        CLI / Web UI          │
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

### 4.1 组件职责

| 组件 | 职责 |
|---|---|
| CLI / Web UI | 接收用户输入，展示流式文本、工具状态、审批请求；不承载核心业务规则 |
| Application Layer | 创建/恢复会话与运行，协调事件分发，校验请求 |
| Agent Loop | 驱动模型调用与工具执行的循环，处理取消、预算、终止条件 |
| Prompt & Context | 按稳定顺序组装提示词与历史，压缩/裁剪超预算内容，统计 token |
| LLM Adapter | 统一流式事件协议，隔离供应商差异、超时、错误分类 |
| Tool Registry | 工具注册、JSON Schema 参数校验、能力/副作用声明 |
| Permission / Sandbox | 工作区边界、读写等级、审批策略、执行超时与进程清理 |
| Event Store | 追加写事件日志，SQLite 存索引/元数据，支持重放与投影 |
| Extension / MCP | 通过 MCP 发现与调用外部工具，将结果转换为统一事件 |

## 5. 技术栈（MVP 建议）

| 领域 | 选型 | 说明 |
|---|---|---|
| 语言/运行时 | TypeScript + Node.js 22+ | 与模型流式、前端生态契合 |
| 包管理 | pnpm workspace | 先单包，模块变大后拆 workspace |
| Schema 校验 | Zod | 工具入参、配置、事件结构统一校验 |
| 模型接入 | OpenAI 官方 SDK 或轻量 fetch 封装 | 先实现 OpenAI-compatible SSE 适配器 |
| Agent Loop | 自研状态机 | 不引入 LangChain/CrewAI 等重框架 |
| 本地服务 | Fastify 或 Hono | Web 模式下提供 HTTP + SSE |
| 前端 | React + Vite + TypeScript | 流式聊天、工具卡片、审批弹窗、diff 预览 |
| 持久化 | JSONL + SQLite（better-sqlite3） | 事件日志以 JSONL 为准，SQLite 做索引 |
| MCP | `@modelcontextprotocol/sdk` | 标准协议接入外部工具 |
| 日志 | pino | 结构化日志，敏感字段脱敏 |
| 测试 | Vitest + Playwright | 核心单测、mock LLM 集成测试、前端 E2E |
| 桌面化（后续） | Electron 或 Tauri | MVP 先 Web/CLI |

> 选型理由：MVP 优先迭代速度和调试体验。Python 生态也可行，但本项目暂以 TypeScript 为准。

## 6. 核心领域模型

### 6.1 实体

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
  arguments: unknown       // 已通过 JSON Schema 校验
  status: 'pending' | 'approved' | 'denied' | 'running' | 'succeeded' | 'failed' | 'cancelled'
}

interface ToolResult {
  callId: string
  content: string
  isError: boolean
  truncated: boolean
}
```

### 6.2 事件模型

所有状态变化以事件形式追加写入对应会话的事件日志（event sourcing）：

```ts
interface HarnessEvent {
  id: string
  sessionId: string
  runId?: string
  seq: number             // 会话内严格递增序号
  type: EventType
  payload: unknown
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
- 每次 Run 的序号在会话内严格递增，便于排序和去重
- 消息原文和工具结果全文保存在事件中（超长结果另存附件，事件只引用）
- SQLite 中的会话列表、运行状态是事件日志的投影，可重建

## 7. Agent Loop

```ts
async function run(sessionId: string, input: UserInput, signal: AbortSignal) {
  const run = await runs.start(sessionId, input)
  let turn = 0
  try {
    while (turn++ < MAX_TURNS) {
      const context = await promptBuilder.build(sessionId, run.id)

      const modelTurn = await llm.streamChat({
        model: session.defaultModel,
        messages: context.messages,
        tools: registry.schemasForPolicy(context.policy),
        signal,
      }, event => {
        // 增量写事件并推送给 UI：text_delta / reasoning_delta / tool_call_delta / usage
        events.append(toHarnessEvent(event))
      })

      if (!modelTurn.toolCalls.length) {
        await runs.complete(run.id, modelTurn)
        return
      }

      for (const call of modelTurn.toolCalls) {
        const decision = await policy.decide(call, context)
        if (decision.type === 'deny') {
          await events.append(toolResult(call.id, `权限拒绝：${decision.reason}`, true))
          continue
        }
        if (decision.type === 'ask') {
          const approved = await approvals.wait(run.id, call.id, signal)
          if (!approved) {
            await events.append(toolResult(call.id, '用户拒绝了该工具调用', true))
            continue
          }
        }
        const result = await executor.run(call, { signal, cwd: session.workspaceRoot })
        await events.append(toolResult(call.id, result.content, result.isError, result.meta))
      }
      // 进入下一轮：把工具结果写回上下文
    }
    throw new HarnessError('MAX_TURNS_EXCEEDED')
  } catch (e) {
    if (isAbort(e)) await runs.cancel(run.id)
    else await runs.fail(run.id, classify(e))
  } finally {
    await executor.cleanup(run.id)
  }
}
```

关键策略：

| 问题 | MVP 处理 |
|---|---|
| 用户取消 | 通过 `AbortSignal` 传给模型流、工具执行器；停止后写入 `run.cancelled` |
| 工具失败 | 工具错误作为 `isError` 结果回填给模型，由模型决定下一步，不直接杀死整个 Run |
| 模型错误 | 按可重试/不可重试分类：网络抖动、429、5xx 可有限重试；401/403/参数错误直接失败 |
| 重复工具调用 | 记录同一 Run 内相同工具名+参数的连续调用频率，超阈值时在提示/策略层限制 |
| 并行执行 | 只有声明 `readOnly` 且无副作用的工具才允许并行；MVP 可先全部串行，降低复杂度 |
| 最大轮数 | 默认 20 轮，可配置；超过后以 `MAX_TURNS_EXCEEDED` 结束 |
| 超时 | 模型调用整轮超时 + 单工具超时；超时后可取消底层请求与子进程 |

## 8. LLM Adapter

```ts
interface LlmAdapter {
  streamChat(req: {
    model: string
    messages: LlmMessage[]
    tools?: ToolSchema[]
    signal?: AbortSignal
  }, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurnResult>
}

type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; id?: string; name?: string; argsFragment?: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; totalTokens?: number }

type LlmTurnResult = {
  content: string
  reasoning?: string
  toolCalls: ToolCall[]
  finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error'
  usage: TokenUsage
}
```

约定：

- 首版只实现 OpenAI-compatible 的 `chat/completions` 流式协议，支持 `data:` 行、`[DONE]` 结束、`tool_calls` 增量拼接和 usage。
- 部分网关会在 HTTP 200 的 SSE 中返回 `error` 对象，适配器必须识别并抛出受控错误，日志中不输出原始响应体或凭据。
- 流结束后若既无文本也无工具调用，归类为「模型无有效输出」，写入失败事件并保存已有部分内容。
- API Key 只从环境变量或凭据存储读取，不进入代码、日志、会话事件与前端可见字段。
- temperature、top_p、思考开关等按模型配置传递，不硬编码为单一供应商默认值。

## 9. 工具系统

### 9.1 工具定义

```ts
interface ToolDefinition<I = unknown, O = unknown> {
  name: string                    // 小写下划线，全局唯一
  description: string
  inputSchema: ZodType<I>         // 同时导出 JSON Schema 给模型
  outputSchema?: ZodType<O>
  readOnly: boolean               // 是否无副作用
  requiresWorkspace: boolean      // 是否必须位于工作区内
  supportsParallel?: boolean
  timeoutMs?: number
  maxOutputChars?: number         // 默认 20000，超出截断并标记 truncated
  execute(input: I, ctx: ToolContext): Promise<O>
}
```

注册表在启动时加载内置工具和 MCP 工具；模型返回的参数先通过 Zod 校验，再进入权限策略，无效应答不会触发执行。

### 9.2 MVP 内置工具

| 工具 | 作用 | 默认权限 |
|---|---|---|
| `read_file` | 读取文本文件（带行号、最大字节） | 自动允许（只读） |
| `write_file` | 新建/覆盖文件 | 需审批或显式授予 workspaceWrite |
| `edit_file` | 基于精确文本替换的文件编辑 | 需审批 |
| `glob` | 按模式发现文件 | 自动允许（只读，尊重忽略列表） |
| `grep` | 正则搜索文本内容 | 自动允许（只读，输出上限） |
| `run_shell` | 在工作区执行命令行（Windows 默认 PowerShell） | 默认需审批 |
| `fetch_url` | 抓取外部网页/文本 | 默认需审批或限制域名/大小 |

通用要求：

- 工具返回结构化元数据（耗时、截断、退出码、错误类别），便于 UI 展示与审计。
- 大输出截断保留首尾或关键区段，明确告知模型截断位置；完整输出可在会话附件中查看。
- 工具名称与模型返回的工具名严格匹配，未知工具直接返回错误结果。

## 10. 权限与沙箱

### 10.1 权限等级

| 等级 | 文件读取 | 文件写入 | Shell | 网络 |
|---|---|---|---|---|
| `readOnly` | 工作区内允许 | 拒绝 | 只读诊断命令或拒绝 | 视工具配置 |
| `workspaceWrite` | 工作区内允许 | 工作区内允许，危险操作需审批 | 需审批 | 需审批 |
| `fullAccess` | 依策略 | 依策略 | 依策略 | 依策略 |

### 10.2 审批策略

- `ask`：展示工具名、参数摘要、影响范围，用户确认后才执行；超时视为拒绝。
- `allow_once`：仅本次调用放行，不改变会话默认策略。
- `deny`：直接拒绝，并将原因写回工具结果供模型调整。
- MVP 先支持工作区级权限设置 + 每次弹窗审批；细粒度规则（如命令前缀、域名白名单）后续扩展。

### 10.3 路径与执行安全

- 所有路径规范化（resolve + realpath）后校验必须位于 `workspaceRoot` 内，拒绝 `..`、符号链接逃逸和 UNC/设备路径风险。
- 对 Windows 路径大小写不敏感、盘符、`\?\` 前缀做专门测试。
- Shell 执行记录 cwd、命令行、退出码、耗时；超时/取消时终止整个子进程树，避免孤儿进程。
- 环境变量传递采用最小集合，默认不把宿主凭据注入子进程；输出做密钥模式脱敏。
- **强隔离是后续演进**：MVP 的本地进程与路径校验不能防御所有恶意命令；如需执行不受信任代码，升级到 WSL2/Docker/Windows Job Object/AppContainer 等隔离方案，并明确告知用户当前权限等级。

## 11. 上下文管理

上下文由稳定的多层提示词和消息历史拼装：

```text
system 核心行为约束
→ 工具说明（由工具注册表生成）
→ 会话补充指令（如用户自定义）
→ 历史消息（user / assistant / tool）
→ 当前用户输入
```

策略：

- **稳定前缀**：核心 system + 工具说明保持稳定顺序，便于供应商 prompt cache 命中。
- **预算控制**：按模型上下文窗口预留最大输出 token，超出时触发压缩而不是报错。
- **裁剪顺序**：先裁剪最旧或最大的工具输出 → 将更早轮次摘要为压缩说明 → 最后才移除最早消息；最近若干轮与当前用户消息尽量保留。
- **压缩不改原文**：生成 `context.compacted` 事件记录摘要文本与被压缩的消息范围，原始消息仍在事件日志中。
- **token 估算**：首版使用估算器（字符/近似 token），模型返回 usage 后记录真实用量并在 UI 展示。
- **图片/附件**：仅当模型声明支持视觉且附件大小受限时作为多模态 part 传入；会话中保存引用而非重复内联大块 base64。

## 12. 持久化与恢复

### 12.1 存储位置与格式

- 默认数据目录：用户应用数据目录下的 `sandbox-harness/`（如 `%APPDATA%\sandbox-harness`），不写入被操作用的工作区，避免污染仓库。
- 每个会话一个 JSONL 事件日志（追加写、逐行 JSON、带序号）；同时写 SQLite 索引：
  - `sessions`：会话元数据与当前状态投影
  - `runs`：运行状态、模型、起止时间、token 用量
  - `events_index`：事件定位与类型（可选，MVP 可从 JSONL 重放）
- 附件/大工具输出按内容哈希存文件，事件中保存引用与摘要。

### 12.2 恢复流程

1. 应用启动时从事件日志重放得到会话/消息/工具调用状态。
2. 发现 `run.status = running` 且缺少终态事件：标记为 `interrupted`，已生成的助手文本保留。
3. 处于 `pending/approved` 但无结果的工具调用标记为「中断，未确认是否执行」；**不自动重放**有副作用的工具，由用户选择重新生成或手动重试。
4. 只读工具可在用户确认后安全重试。
5. 每个事件带 schemaVersion，升级时提供迁移或忽略未知可选字段。

## 13. 接口

### 13.1 CLI（MVP 优先）

```text
sandbox-harness run [--cwd <dir>] [--model <name>] [--policy readOnly|workspaceWrite] <prompt...>
sandbox-harness sessions list
sandbox-harness resume <session-id> [prompt...]
```

首版 CLI 支持交互式多轮输入、流式打印思考/正文/工具调用摘要、审批提示（y/n）、Ctrl+C 取消。

### 13.2 Web API（后续）

| 方法与路径（草案） | 说明 |
|---|---|
| `POST /api/sessions` | 创建会话 |
| `GET /api/sessions` | 会话列表/分页 |
| `GET /api/sessions/:id/events` | 历史事件分页查询 |
| `POST /api/sessions/:id/runs` | 提交用户输入并启动 Run，SSE 回流事件 |
| `POST /api/runs/:id/cancel` | 取消运行 |
| `POST /api/approvals/:id` | 提交审批决定 |

路径与格式在实现前通过 ADR 固化；所有接口本地鉴权（随机令牌）且默认只监听 `127.0.0.1`。

## 14. 前端交互（后续阶段）

- 会话侧栏：新建、置顶、搜索、重命名、删除
- 对话区：流式展示思考过程与正文，工具调用卡片显示状态、耗时、可展开结果
- 审批：阻塞中的工具调用弹出确认框，展示参数、影响与允许/拒绝
- 文件改动：Diff 预览（Monaco 或轻量 diff 组件），支持跳转到文件
- 失败恢复：显示错误分类与重试按钮；中断会话在顶部提示「已中断」

MVP 阶段以上仅实现 CLI，Web 端在核心 Loop 稳定后再接入同一 Application Layer。

## 15. 安全与可观测性

- 日志、事件、前端响应统一做敏感字段脱敏（apiKey、Authorization、token、password）。
- 本地服务只绑定 loopback；WebSocket/SSE 使用一次性会话令牌。
- 每次工具调用记录：工具名、参数摘要（隐去密钥）、耗时、退出码、是否截断、审批人/策略判定。
- 指标：每轮 token 用量、首字延迟、总耗时、工具耗时分布、重试次数、失败分类。
- 可选 OpenTelemetry trace：run → model call → tool call 的 span 树。

## 16. 测试策略

| 层次 | 工具 | 覆盖内容 |
|---|---|---|
| 单元测试 | Vitest | 事件重放、上下文裁剪、Zod 工具校验、路径边界、错误分类 |
| 集成测试 | Vitest + mock OpenAI SSE server | 流式解析、工具调用拼接、工具失败回填、取消、超时、usage |
| 沙箱测试 | Vitest | Windows 绝对路径/大小写/符号链接/UNC；子进程超时与孤儿清理 |
| 恢复测试 | Vitest | 中断在模型流、工具执行、审批等待等状态后的恢复行为 |
| 端到端 | Playwright（Web 阶段） | 新建会话→提问→审批→工具结果→最终回答 |

原则：模型用 fake adapter/mock server 固定输出，保证测试确定性且不消耗真实 token。

## 17. 代码目录（演进目标）

```text
sandbox-harness/
├── apps/
│   ├── cli/              # 命令行入口（MVP）
│   ├── server/           # HTTP + SSE（后续）
│   └── web/              # 浏览器 UI（后续）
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

MVP 可先放在单包 `src/` 下按模块分目录，边界稳定后再拆 workspace 包。

## 18. 里程碑

### M0：文档与仓库骨架
- [x] 仓库初始化、MIT 许可证、README
- [x] 架构设计文档 v0.1
- [ ] 脚手架：pnpm、TypeScript、Vitest、目录结构

### M1：最小核心循环（CLI + mock 模型）
- [ ] 领域模型、事件日志接口（内存实现 + JSONL）
- [ ] 手写 Agent Loop，用 fake adapter 跑通多轮工具调用
- [ ] 工具：`read_file`、`glob`、`grep`
- [ ] 最大轮数、取消、错误回填测试

### M2：真实模型与首批写操作
- [ ] OpenAI-compatible SSE 适配器 + 真实模型配置（环境变量）
- [ ] `write_file`、`edit_file`、`run_shell`
- [ ] 工作区边界与审批流程（CLI y/n）
- [ ] usage 统计与基础日志

### M3：持久化与 Web UI
- [ ] JSONL 事件恢复、中断状态处理
- [ ] Fastify/Hono 服务 + SSE 推送
- [ ] React 聊天界面、工具卡片、审批弹窗、会话列表

### M4：上下文与扩展
- [ ] token 预算、工具输出裁剪、历史摘要压缩（`context.compacted`）
- [ ] MCP 客户端接入外部工具
- [ ] 网络工具（域名限制/抓取大小限制）

### M5：增强与隔离
- [ ] 可选强隔离执行（WSL2/Docker/Job Object）
- [ ] 插件生命周期
- [ ] 可观测性（指标/trace）、打包与跨平台验证

## 19. 待确认问题（Open Questions）

1. 首版是否只面向 Windows，还是同时支持 macOS/Linux？（影响 Shell 执行与路径边界实现）
2. 首选模型供应商是 DeepSeek 网关、OpenAI 还是自建 OpenAI-compatible 服务？
3. MVP 交互以纯 CLI 为主，还是直接做 Web UI？
4. 沙盒强度：先做审批 + 路径边界，还是第一天就接入 WSL2/Docker 强隔离？
5. 扩展机制是否只支持 MCP，还是需要兼容 DSH 插件协议或设计自有插件 API？

## 20. 参考资料

- DeepSeek Harness（DSH）已安装版本 `0.3.0-rc.4` 的公开设计思路：本地优先、工具桥接、MCP 扩展、按会话隔离上下文
- Model Context Protocol 规范
- OpenAI Chat Completions Streaming / Tool Calls 协议
