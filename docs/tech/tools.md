# 技术设计：tools

> - 状态：设计草案（M1 只读工具，M2 写操作，M4 MCP 与网络工具）
> - 代码位置：`src/tools/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

工具注册表、JSON Schema 参数校验、能力与副作用声明、内置工具实现，以及后续 MCP 工具的接入；权限判定见 [core.md](./core.md)，执行隔离见 [sandbox.md](./sandbox.md)。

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
