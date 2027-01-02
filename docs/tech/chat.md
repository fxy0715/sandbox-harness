# 技术设计：chat

> - 状态：已实现（自桌面端抽取，桌面与 HTTP 服务共用）
> - 代码位置：`src/chat/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

传输无关的聊天编排层：会话/工作区服务（`ChatService`）、聊天线协议 DTO（`protocol.ts`）、审批门控与工具卡片投影（`tool-progress.ts`）、标题生成（`chat-title.ts`）、流式步骤合并（`answer-steps.ts`）。Electron IPC（`src/desktop/main/ipc.ts`）与本地 HTTP/SSE 服务（`src/server/`）都以它为唯一业务入口，桌面端的 `desktop/shared/ipc.ts` 仅 re-export 协议类型。

## 2. 组成

- `service.ts` — `ChatService`：工作区增删改查、会话创建/管理（重命名/置顶/归档/删除，存于 `session_preferences`）、消息列表（文本投影 + 工具卡片合并）、模型列表/切换、`sendMessage()`。`sendMessage()` 组装 AgentLoop（`workspaceWrite` 策略、系统提示、审批门控回调），把 `model.delta` / 工具 / Run 终态事件投影为 `DesktopChatEvent` 回调；首个用户消息生成会话标题。会话存储固定为 MySQL（`loadMySqlConfig`），凭据仅从 `SANDBOX_HARNESS_MYSQL_*` 读取。
- `protocol.ts` — 传输契约：`DesktopChatEvent`（session_title / text_delta / reasoning_delta / tool_update / approval / run_finished）、`DesktopTool` 卡片状态机（pending→reviewing/waiting→running→completed/failed/denied，重启恢复后为 interrupted）、`ApprovalMode`（ask/assist/full）与 `SessionAction`。保持无 Electron / Node 运行时依赖。
- `tool-progress.ts` — `ApprovalGate`（同一时刻最多一个待审批，5 分钟超时自动拒绝，`decide()/deny()`）；`ToolProjection`（按 runId 维护单工具卡片）；`toolHistory()`（从事件流重建历史工具卡片，未终态统一标记 interrupted）。
- `errors.ts` — `ChatError(code, message)`：面向用户的错误码（`not_found` / `invalid_input` / `conflict` / `unsupported_model` / `run_failed`）；HTTP 适配器按 `code` 映射状态（`not_found` → 404，其余 400），桌面端直接透传消息。错误分层约定见 [architecture.md](../architecture.md) §7.1。
- `chat-title.ts` — 默认标题（新对话/新聊天）从首条用户消息生成（≤32 字符），脱敏复用 core `redactSensitive`。
- `answer-steps.ts` — `appendStep(steps, event)` 把 `text_delta` / `reasoning_delta` / `tool_update` 合并为步骤序列（文本与工具卡片按出现顺序交错），桌面端与 Web UI 共用同一份纯逻辑。

## 3. 约定

- 审批交互与工具卡片是传输无关的纯逻辑，不做任何 UI/I/O；发布回调由各 transport 注入。
- `sendMessage()` 阻塞至 Run 终态并返回最终消息列表；HTTP 服务以 202 + SSE 的异步形态包装同一方法（见 [server.md](./server.md)）。
- 会话标题、审批参数预览、工具输出预览都经过脱敏；工具输出截断为 4096 字符。
