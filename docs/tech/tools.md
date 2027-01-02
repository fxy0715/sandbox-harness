# 技术设计：tools

> - 状态：实现中（M1 只读工具、M2 写工具 / 编辑 / Shell 已实现，M4 MCP 与网络工具待实现）
> - 代码位置：`src/tools/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

工具注册表、JSON Schema 参数校验、能力与副作用声明、内置工具实现，以及后续 MCP 工具的接入；权限判定见 [core.md](./core.md)，执行隔离见 [sandbox.md](./sandbox.md)。

## 当前实现（M1）

- `src/tools/registry.ts`：`ToolRegistry` 用工具的 Zod schema 校验参数，`schemas()` 用 `z.toJSONSchema` 导出给模型的工具描述；未知工具返回 `UNKNOWN_TOOL`，非法参数返回 `INVALID_ARGUMENTS`，均为结构化错误 JSON。
- 输出默认上限 `20000` 字符；超出时截断并追加 `...[truncated]` 标记，结果 `truncated: true`。
- 内置只读工具：`read_file`（带行号）、`glob`（支持 `**/*` 等模式，忽略 `.git`、`node_modules`、`dist`、`out`、`coverage`）、`grep`（正则逐行搜索，最多 500 条匹配）。
- 工具路径通过 `resolveWorkspacePath` 校验，逃逸时返回 `PATH_OUTSIDE_WORKSPACE`。
- `builtin/walk.ts`：`glob` 与 `grep` 共用的工作区文件遍历（递归列出普通文件，跳过 `.git`、`node_modules`、`dist`、`out`、`coverage`，逐项响应 `AbortSignal`）。
- M1 只包含只读工具；写工具与审批在 M2 实现（见下），MCP 与网络工具待 M4。

### 当前实现（M2）

- `write_file`：在 workspace 内创建或覆盖文件并自动创建父目录；写入路径经 `resolveWorkspaceWritePath` 校验（含最近已存在祖先的 `realpath`）。辅助审批自动放行的创建使用独占写入，目标已存在时失败，避免评估与执行之间发生覆盖。
- `edit_file`：精确文本替换；目标缺失返回 `EDIT_TARGET_NOT_FOUND`，多处匹配且未设 `replaceAll` 返回 `EDIT_TARGET_NOT_UNIQUE`。
- `run_shell`：Windows 默认 `powershell.exe -NoLogo -NoProfile -NonInteractive -Command`，POSIX 使用 `/bin/sh -c`；默认超时 30000ms；超时或 `AbortSignal` 终止整个进程树（Windows `taskkill /T /F`，POSIX 进程组 SIGTERM）；子进程仅继承环境变量白名单（不传递 API Key 等凭据）；返回 `meta.exitCode` / `signal`，非零退出返回 `SHELL_EXIT_NONZERO`。
- 工具结果可带 `meta`；错误保留结构化 `code` 与可选 `meta`（如退出码）；写工具与 Shell 的审批由 [core.md](./core.md) 的策略与审批处理器负责。

## 2. 工具定义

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

## 3. MVP 内置工具

| 工具 | 作用 | 默认权限 |
|---|---|---|
| `read_file` | 读取文本文件（带行号、最大字节） | 自动允许（只读） |
| `write_file` | 新建/覆盖文件 | 需审批或显式授予 workspaceWrite |
| `edit_file` | 基于精确文本替换的文件编辑 | 需审批 |
| `glob` | 按模式发现文件 | 自动允许（只读，尊重忽略列表） |
| `grep` | 正则搜索文本内容 | 自动允许（只读，输出上限） |
| `run_shell` | 在工作区执行命令行（Windows 默认 PowerShell） | 默认需审批 |
| `fetch_url` | 抓取外部网页/文本 | 默认需审批或限制域名/大小 |

## 4. 通用要求

- 工具返回结构化元数据（耗时、截断、退出码、错误类别），便于 UI 展示与审计。
- 大输出截断保留首尾或关键区段，明确告知模型截断位置；完整输出可在会话附件中查看。
- 工具名称与模型返回的工具名严格匹配，未知工具直接返回错误结果。
