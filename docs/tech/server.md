# 技术设计：server

> - 状态：已实现（M3 Web API 与 Web UI、Playwright E2E）
> - 代码位置：`src/server/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

本地 HTTP 服务：把 `src/chat/` 的聊天编排暴露给浏览器 Web UI。框架为 Hono + `@hono/node-server`（取舍见 [ADR 0002](../adr/0002-chat-server-hono.md)）。默认只监听 `127.0.0.1`，API 路由（`/workspaces`、`/sessions`、`/runs`、`/models`、`/events`）要求随机 Bearer 令牌（G4）；令牌由启动时 `randomBytes(32).base64url` 生成，仅打印到操作者终端，不落盘、不进事件；静态 UI 壳公开托管（不含任何数据）。

## 2. 启动方式

`pnpm serve`（即 `tsx src/cli/index.ts serve`，可选 `--port`，或环境变量 `SANDBOX_HARNESS_SERVER_PORT`，默认 8787）。启动后打印监听地址与令牌；`Ctrl+C` 优雅停止（中止运行、关闭 SSE 与 MySQL 连接）。

## 3.1 Web UI（`src/server/web/`，构建到 `dist/web/`）

- 技术栈：React + Vite（`vite.web.config.ts`，`pnpm build:web` 产出 `dist/web/`，`pnpm dev:web` 提供 5173 端口 dev server 并代理 API）。服务端 `serveStatic` 托管 + SPA fallback；Web UI 未构建时 API 照常可用。
- 访问令牌存 `localStorage`（`sbh_server_token`），首次访问在令牌门输入 `pnpm serve` 打印的值。
- 功能：工作区下拉与会话列表（置顶排序、归档隐藏、新建/删除）、消息流（历史投影 + SSE 增量合并）、流式回复、工具卡片、审批弹窗（允许/拒绝）、运行中提示与取消。审批模式固定 `ask`。
- 组件结构（`src/server/web/src/`）：`App.tsx` 负责状态与 SSE 订阅，`api.ts` 封装 HTTP 请求与 `subscribeEvents`；`components/` 下 `TokenGate`（令牌门）、`Sidebar`（工作区/会话列表）、`ApprovalDialog`（审批弹窗）、`ToolCard`（工具卡片）、`MessageItem`（历史消息与流式气泡）。
- SSE 就绪门控：`subscribeEvents` 收到服务端 `event: ready` 后才回调 `onReady`；会话切换期间输入框与发送按钮禁用，避免订阅建立前启动 Run 导致 `approval` 等早期事件丢失。
- fake 模型场景开关：`SANDBOX_HARNESS_FAKE_SCENARIO=write` 让脚本化模型提议一次 `write_file`（触发审批弹窗），供 E2E 与演示使用。

## 3. 路由（`src/server/app.ts`）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /health` | 健康检查，免鉴权 |
| `GET /events?sessionId=` | SSE 事件流；`event: ready` 首帧后推送 `event: chat`（data 为 `{executionId, event}` JSON），25s 心跳 `ping`；令牌可经 `?token=`（EventSource 兼容） |
| `GET/POST/DELETE /workspaces...` | 工作区列表/添加/删除 |
| `GET/POST /sessions` | 会话列表（`?workspaceId=` 过滤）/创建（title、workspaceId、model） |
| `GET /sessions/:id/messages` | 消息列表（文本 + 工具卡片合并） |
| `POST /sessions/:id/model` | 切换会话模型 |
| `POST /sessions/:id/actions` | 会话管理（rename/pin/unpin/archive/restore/delete） |
| `POST /sessions/:id/runs` | 启动 Run：`{prompt, mode}` → `202 {executionId}`；执行异步进行，事件经 SSE 推送，终态以 `run_finished` 投影 |
| `POST /runs/:id/cancel` | 取消运行（AbortController + 审批门控拒绝）；已结束返回 404 |
| `POST /runs/:id/approvals` | 提交审批决定 `{id, decision}` |

业务错误映射：不存在类 404、其余 400；所有响应 JSON。

## 4. 运行管理

`executions` 内存表持有 `executionId → {sessionId, AbortController, ApprovalGate}`。`sendMessage()` 的 `onEvent` 回调广播到该会话的所有 SSE 订阅者；完成/失败/取消后清理表项并广播 `run_finished`。服务关闭时中止全部执行并关闭全部 SSE 流。

## 5. 约定与测试

- 与桌面端共用同一 `ChatService` 与协议 DTO；服务层不含业务规则，只做 HTTP 适配。
- 测试：`tests/server/server.test.ts`，鉴权/健康检查免 DB 运行，Run 与 SSE 全流程测试在提供 `SANDBOX_HARNESS_MYSQL_*` 凭据时执行（CI 自动跳过），通过 `app.request()` 无需真实监听端口。
- Playwright E2E：`pnpm test:e2e`（`playwright.config.ts` webServer 启动 `scripts/e2e-serve.mjs`，8790 端口 + write 场景 + 隔离临时工作区；需本地 MySQL 凭据环境变量）。覆盖「新建会话 → 提问 → 审批允许与拒绝 → 工具卡片 → 最终回答 → 会话列表 → reload 持久化」全流程（G3）。
