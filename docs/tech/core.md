# 技术设计：core

> - 状态：实现中（M1 核心循环、M2 权限策略 / 审批 / 日志、可选模型辅助审批已实现）
> - 代码位置：`src/core/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

- 领域模型与事件模型：接口定义见架构文档 §3，本模块负责落地实现与校验。
- Agent Loop：驱动模型调用与工具执行，处理取消、预算与终止条件。
- 权限策略：工具副作用等级与审批判定；路径校验与进程执行见 [sandbox.md](./sandbox.md)。
- Application Layer（SessionService、RunService）归入本模块；CLI、Web 与桌面端共用同一套会话服务和 Agent Loop。

### 当前实现（M1）

- `src/core/types.ts`：领域实体、事件类型与载荷类型（对应架构文档 §3）。
- `src/core/errors.ts`：`HarnessError`、`isAbortError`、`toRunErrorInfo`。
- `src/core/ports.ts`：`EventStore` 接口（`append` / `read`），由 `src/session/` 实现。
- `src/core/session-service.ts`：`SessionService.create()` 创建 Session 并追加 `session.created`。
- `src/core/agent-loop.ts`：`AgentLoop.run()` 驱动多轮模型调用；默认 `maxTurns = 20`；同一轮流式增量按接收顺序串行落库，写入失败时停止后续增量并报告失败。依次写入 `run.started`、`message.appended`、`model.delta`、`model.completed`、`tool.requested`、`tool.started`、`tool.completed` 与终态事件。
- 工具按模型返回顺序串行执行；工具失败或参数/路径错误作为 `isError` 结果回填模型，不终止 Run。
- `AbortSignal` 已中止时写入 `run.cancelled` 并返回 `RUN_CANCELLED`；达到最大轮数写入 `run.failed`（`MAX_TURNS_EXCEEDED`）。

### 当前实现（M2）

- `src/core/policy.ts`：`readOnly` 策略拒绝非只读工具（`PERMISSION_DENIED`）；`workspaceWrite` 策略对写工具与 Shell 返回 `ask`。
- 审批流程：`tool.requested` 后按策略判定；`ask` 时写入 `approval.requested`、调用 `ApprovalHandler`、写入 `approval.resolved`；批准后继续执行，拒绝（含未配置 handler）以 `USER_DENIED` 错误结果回填模型且不执行工具；`workspaceWrite` 之外的策略拒绝以 `PERMISSION_DENIED` 回填。
- `src/core/logger.ts`：JSON 行日志，按键名（API Key / Authorization / password / secret / access token 等）与字符串模式（`Bearer ...`、`sk-...`、`tok_...`）脱敏；Agent Loop 记录 `model.completed`（usage）、`tool.completed`（耗时、isError、truncated、exitCode）与 `run.*`。
- `AgentRunResult` 增加聚合 `usage` 与 `conversation`；`AgentRunInput.history` 支持交互式多轮上下文；`onEvent` 钩子供 CLI / UI 渲染事件。

## 2. Agent Loop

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

### 关键策略

| 问题 | MVP 处理 |
|---|---|
| 用户取消 | 通过 `AbortSignal` 传给模型流、工具执行器；停止后写入 `run.cancelled` |
| 工具失败 | 工具错误作为 `isError` 结果回填给模型，由模型决定下一步，不直接杀死整个 Run |
| 模型错误 | 按可重试/不可重试分类：网络抖动、429、5xx 可有限重试；401/403/参数错误直接失败 |
| 重复工具调用 | 记录同一 Run 内相同工具名+参数的连续调用频率，超阈值时在提示/策略层限制 |
| 并行执行 | 只有声明 `readOnly` 且无副作用的工具才允许并行；MVP 可先全部串行，降低复杂度 |
| 最大轮数 | 默认 20 轮，可配置；超过后以 `MAX_TURNS_EXCEEDED` 结束 |
| 超时 | 模型调用整轮超时 + 单工具超时；超时后可取消底层请求与子进程 |

## 3. 权限等级

> 权限策略判定在本模块实现；路径边界与执行层落地见 [sandbox.md](./sandbox.md)。

| 等级 | 文件读取 | 文件写入 | Shell | 网络 |
|---|---|---|---|---|
| `readOnly` | 工作区内允许 | 拒绝 | 只读诊断命令或拒绝 | 视工具配置 |
| `workspaceWrite` | 工作区内允许 | 工作区内允许，危险操作需审批 | 需审批 | 需审批 |
| `fullAccess` | 依策略 | 依策略 | 依策略 | 依策略 |

## 4. 审批策略

- `approvalMode` 默认 ask，assist 委托模型评估，full 在入口明确授权后跳过逐次询问并记录 `approval.resolved.fullAccess`。三档仅作用于策略判定为 ask 的操作，不能覆盖 readOnly 拒绝或路径边界。

- `src/core/approval-review.ts` 仅对已有人工审批通道且显式启用辅助审批的 `ask` 请求生效。当前模型单独接收本轮用户目标和单个工具参数，不提供工具或会话历史。15 秒超时，评估用量计入本轮。疑似密钥、超过 12000 字符的输入直接转人工。
- 仅正常结束、无工具调用、完整输出 `LOW` 且通过本地检查时允许一次。普通 .txt/.md 仅允许新建或单处小范围编辑，现有文件覆盖、隐藏路径、敏感文件、批量替换等转人工。Shell 仅允许少数精确匹配的只读命令。模型异常、结果不明确、文件检查异常均转人工。拒绝后本轮剩余请求全部由用户确认。
- `approval.requested.assisted` 标记评估开始，`approval.resolved.review` 保存评估分类，兼容旧事件。只记录分类，不保存模型评估正文。

- `ask`：展示工具名、参数摘要、影响范围，用户确认后才执行；超时视为拒绝。
- `allow_once`：仅本次调用放行，不改变会话默认策略。
- `deny`：直接拒绝，并将原因写回工具结果供模型调整。
- MVP 先支持工作区级权限设置 + 每次弹窗审批；细粒度规则（如命令前缀、域名白名单）后续扩展。
