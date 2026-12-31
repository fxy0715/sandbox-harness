# 技术设计：cli

> - 状态：实现中（M1 最小 CLI 已实现，M2 交互增强与 M3 sessions / resume 待实现）
> - 代码位置：`src/cli/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

命令行入口（MVP 首选入口）：解析参数，通过 Application Layer 创建/恢复会话与 Run，将事件渲染到终端并处理审批交互。业务规则不进入 CLI，复用 [core.md](./core.md) 的会话服务与 Agent Loop；拆 workspace 后迁入 `apps/cli/`。

## 当前实现（M1）

- `package.json` 提供 `dev` script：`tsx src/cli/index.ts`；启动方式 `pnpm dev -- run --model fake <prompt>`。
- `run` 支持 `--cwd <dir>`（默认当前目录）、`--model fake`、`--policy readOnly`；其他模型或策略值直接报错退出。
- 使用内存事件存储与会话服务，配合 `createDefaultFakeAdapter()` 与 `createBuiltInToolRegistry()` 运行 Agent Loop；打印最终回答，Run 非 `completed` 时以退出码 1 结束；Ctrl+C 触发 `AbortController`。
- `sessions list`、`resume` 与持久化留待 M3；当前仅注册只读工具，无需审批交互。

## 2. 命令（与架构文档 §5.1 对齐）

```text
sandbox-harness run [--cwd <dir>] [--model <name>] [--policy readOnly|workspaceWrite] <prompt...>
sandbox-harness sessions list
sandbox-harness resume <session-id> [prompt...]
```

分阶段落地：

- **M2**：支持交互式多轮输入、流式打印思考/正文/工具调用摘要、审批提示（y/n）与 Ctrl+C 取消。
- **M3**：持久化恢复落地后接通 `sessions list` 与 `resume`。

## 3. 约定

- CLI 只负责参数解析、事件渲染与审批交互；会话、运行与权限策略由 `src/core/` 提供。
- 事件到终端输出的映射保持单向投影，不修改事件内容；后续 Web UI 与桌面端复用同一 Application Layer。
- 以 `pnpm dev -- run --model fake <prompt>` 作为 M1 的 mock 模式验收入口，不需要真实 API Key。
