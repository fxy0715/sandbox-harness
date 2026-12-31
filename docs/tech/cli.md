# 技术设计：cli

> - 状态：设计草案（M1 最小 CLI，M2 交互增强）
> - 代码位置：`src/cli/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

命令行入口（MVP 首选入口）：解析参数，通过 Application Layer 创建/恢复会话与 Run，将事件渲染到终端并处理审批交互。业务规则不进入 CLI，复用 [core.md](./core.md) 的会话服务与 Agent Loop；拆 workspace 后迁入 `apps/cli/`。

## 2. 命令（与架构文档 §5.1 对齐）

```text
sandbox-harness run [--cwd <dir>] [--model <name>] [--policy readOnly|workspaceWrite] <prompt...>
sandbox-harness sessions list
sandbox-harness resume <session-id> [prompt...]
```

分阶段落地：

- **M1**：实现 `run` 子命令的最小可用版本，`--model fake` 使用 fake adapter 完成多轮工具调用；在 `package.json` 增加 `dev` script（`tsx src/cli/index.ts`）。
- **M2**：支持交互式多轮输入、流式打印思考/正文/工具调用摘要、审批提示（y/n）与 Ctrl+C 取消。
- **M3**：持久化恢复落地后接通 `sessions list` 与 `resume`。

## 3. 约定

- CLI 只负责参数解析、事件渲染与审批交互；会话、运行与权限策略由 `src/core/` 提供。
- 事件到终端输出的映射保持单向投影，不修改事件内容；后续 Web UI 与桌面端复用同一 Application Layer。
- 以 `pnpm dev -- run --model fake <prompt>` 作为 M1 的 mock 模式验收入口，不需要真实 API Key。
