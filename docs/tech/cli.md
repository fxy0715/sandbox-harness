# 技术设计：cli

> - 状态：实现中（M1 最小 CLI、M2 真实模型 / 审批 / 交互已实现，M3 sessions / resume 待实现）
> - 代码位置：`src/cli/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

命令行入口（MVP 首选入口）：解析参数，通过 Application Layer 创建/恢复会话与 Run，将事件渲染到终端并处理审批交互。业务规则不进入 CLI，复用 [core.md](./core.md) 的会话服务与 Agent Loop；拆 workspace 后迁入 `apps/cli/`。

## 当前实现（M1 / M2）

- `package.json` 提供 `dev` script：`tsx src/cli/index.ts`；启动方式 `pnpm dev -- run [--cwd <dir>] [--model <name|fake>] [--policy readOnly|workspaceWrite] [--interactive] [prompt...]`。
- 默认模型按 `SANDBOX_HARNESS_MODEL` → `cmaiot`（已配置 `ONEROUTER_CMAIOT_API_KEY` 或 `SANDBOX_HARNESS_PROVIDER=cmaiot` 时为 `Auto`）→ `fake` 解析；`--model fake` 使用 fake adapter；其他模型名使用 OpenAI-compatible SSE 适配器。`cmaiot` preset 使用 Base URL `https://onerouter.cmaiot.cn/v1` 并读取 `ONEROUTER_CMAIOT_API_KEY`（兼容 `SANDBOX_HARNESS_API_KEY`）；其他 provider 使用 `SANDBOX_HARNESS_API_KEY`、`SANDBOX_HARNESS_BASE_URL`、`SANDBOX_HARNESS_MODEL_TIMEOUT_MS`。
- `--policy` 默认 `readOnly`；需要写工具或 Shell 时传 `workspaceWrite`，写工具与 Shell 默认弹出 `y/N` 审批，仅 `y` / `yes` 本次放行。
- 传入 prompt 时单次运行；未传 prompt（或传 `--interactive`）进入交互式多轮循环，`/exit` 退出；通过 history 复用上一轮上下文。
- stdout 流式打印 assistant 文本；stderr 打印 `[thinking]`、`[tool]` 状态、审批提示与基础 JSON 日志（敏感字段脱敏）。Ctrl+C 通过 `AbortController` 取消当前 Run 并终止 Shell 子进程树。
- 当前使用内存事件存储；`sessions list`、`resume` 与持久化留待 M3。

## 2. 命令（与架构文档 §5.1 对齐）

```text
sandbox-harness run [--cwd <dir>] [--model <name>] [--policy readOnly|workspaceWrite] <prompt...>
sandbox-harness sessions list
sandbox-harness resume <session-id> [prompt...]
```

分阶段落地：

- **M3**：持久化恢复落地后接通 `sessions list` 与 `resume`。

## 3. 约定

- CLI 只负责参数解析、事件渲染与审批交互；会话、运行与权限策略由 `src/core/` 提供。
- 事件到终端输出的映射保持单向投影，不修改事件内容；后续 Web UI 与桌面端复用同一 Application Layer。
- 以 `pnpm dev -- run --model fake <prompt>` 作为 M1 的 mock 模式验收入口，不需要真实 API Key。
