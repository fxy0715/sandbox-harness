# ADR 0002：聊天服务层采用 Hono 并抽取传输无关的 chat 模块

- 状态：已接受
- 日期：2027-01-01
- 关联：[M3 持久化与 Web UI](../requirements.md)

## 背景

M3 要求本地 HTTP 服务（创建会话、启动 Run、取消、审批 + SSE 推送）供 Web UI 使用。桌面端已在 `src/desktop/main/chat.ts` / `tool-progress.ts` 实现了完整的聊天编排（AgentLoop 组装、审批门控、工具卡片投影、标题生成），若服务层重新实现一遍，两条链路会漂移。

框架备选：Fastify（成熟、schema 体系完整、体积较大）、Express（生态老、类型支持弱）、Hono（TS 原生、极小、内置 SSE helper）、Node 原生 `http`（零依赖但路由/SSE 全手写）。

## 决策

1. **框架选 Hono + `@hono/node-server`**。服务只绑 `127.0.0.1`、路由面小（约 10 条）、SSE 是一等需求；Hono 依赖极小（延续移除 electron-updater 的极简取向）、`streamSSE` 开箱即用、TS 推断良好。不引入 Fastify 的 JSON Schema 校验体系——请求校验沿用项目已有的手写守卫 + zod（tools 层）风格。
2. **抽取 `src/chat/` 传输无关模块**：`ChatService`（编排）、`protocol.ts`（线协议 DTO）、`ApprovalGate`/`ToolProjection`/`toolHistory`、`chat-title` 从 `src/desktop/main/` 迁入；`desktop/shared/ipc.ts` 保留 IPC 通道与 `DesktopApi` 并 re-export 协议类型，renderer 导入不变。
3. **Run 启动语义为 `202 {executionId}` + SSE 异步推进**，而非 HTTP 阻塞到完成（桌面端 IPC 是阻塞形态）：长会话不能依赖 HTTP 超时，事件流（文本增量、工具卡片、审批弹窗）本就要求推送通道。

## 后果

- 桌面端与 HTTP 服务共用同一编排，协议一处修改两端生效。
- Hono 生态小于 Fastify（插件、可观测性）；本地单用户场景下可接受，出现真实需求时服务层路由可整体迁移。
- `src/desktop/main/` 只剩 Electron 适配（窗口、托盘生命周期、IPC、更新器、审批授权弹窗）；`WeakMap<WebContents>` 形态的授权 grant 是桌面 UI 流程专属，HTTP 端用 `executionId + token` 的独立等效规则实现，不做共享抽象。
- SSE 契约（`{executionId, event}` 包装）成为 Web UI 的对接基础，M3 Web UI 直接消费。
