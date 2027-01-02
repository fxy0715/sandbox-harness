# 技术设计：session

> - 状态：已实现（内存 / JSONL 与重放、MySQL 会话存储、JSONL 中断恢复）
> - 代码位置：`src/session/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

事件日志追加写、重放、会话与运行状态投影、附件存储以及中断恢复。事件结构见架构文档 §3.2。

## 当前实现（M1）

- `MemoryEventStore` 与 `JsonlEventStore` 实现 `EventStore`：按会话分配从 1 开始严格递增的 `seq`，并发追加按会话串行化。
- JSONL 存储路径为 `<dataDir>/<sessionId>.jsonl`，逐行 JSON 追加；读取不存在的文件返回空数组。
- `replayEvents(events)` 按 `seq` 重放 `session.created`、`run.*`、`message.appended`、`tool.requested`、`tool.started`、`tool.completed`，重建 Session、Run、Message、ToolCall 状态与 `lastSeq`。
- `replayEvents` 同时处理 `approval.requested` / `approval.resolved`，用户拒绝的 ToolCall 保持 `denied`；`tool.completed` 的 `isError` 决定 `succeeded` / `failed`。
- Agent Loop 事件与状态字段见 [core.md](./core.md)。
- SQLite 索引/投影在 M3 实现（MVP 可从 JSONL 重放，暂不引入）。

### 当前实现（MySQL 会话存储，桌面端）

- `src/session/mysql.ts`：`MySqlEventStore` 实现 `EventStore`；按会话以事务追加 `events`，同时维护 `sessions` 与 `messages` 投影；`read()` 按 `seq` 返回事件供重放，传入 `toolsOnly=true` 时只查询工具及审批事件以生成历史卡片，`listSessions()` / `getSession()` / `listMessages()` 供桌面端查询；`firstUserPrompts()` 按会话批量读取序号最小的用户消息开头（最多 512 字符），供桌面端生成标题；`listChatSessions()` 关联 `session_preferences` 读取自定义名称、置顶和归档状态，`setSessionPreference()` 仅更新指定字段，不改变消息、事件与最近对话时间。通过 `pnpm db:init` 为旧库补表，`deleteSession()` 级联清理。
- MySQL 连接默认带 `ssl: { rejectUnauthorized: false }`：`caching_sha2_password` 在服务端凭据缓存未热时需要 TLS 或 RSA 公钥交换，本地 MySQL 8 自带自签证书，走 TLS 可避免 `Server requested authentication using caching_sha2_password` 错误。
- `db/mysql-schema.sql` 定义 `workspaces`、`sessions`、`events`、`messages` 四张表（InnoDB、utf8mb4）；`sessions.workspace_id` 关联 `workspaces.id`，旧库由 `pnpm db:init` 自动补列、建索引并按 `workspace_root` 回填默认工作区。
- `MySqlEventStore` 提供 `listWorkspaces` / `getWorkspace` / `findWorkspaceByRoot` / `createWorkspace` / `renameWorkspace` / `deleteWorkspace` 与 `listSessionsByWorkspace`；删除工作区在同一事务内级联删除其会话、消息与事件，不删除磁盘文件。
- `sessions.default_model` 支持按会话更新并持久化（桌面端模型下拉框使用）。
- 连接信息仅从环境变量读取：`SANDBOX_HARNESS_MYSQL_HOST`、`SANDBOX_HARNESS_MYSQL_PORT`、`SANDBOX_HARNESS_MYSQL_USER`、`SANDBOX_HARNESS_MYSQL_PASSWORD`、`SANDBOX_HARNESS_MYSQL_DATABASE`；默认 `127.0.0.1:3306`、用户 `root`、库 `sandbox_harness`。
- 决策与取舍见 [ADR 0001](../adr/0001-mysql-session-storage.md)。HTTP/SSE 与 Web API 由 `src/server/` 提供，见 [server.md](./server.md)。

- `updateWorkspace()` 在同一事务内校验目录不重复，更新工作区名称、根目录及按 workspace_id 关联的会话目录。历史事件和消息保持原样，不移动本地文件。

## 2. 存储位置与格式

M1 先实现内存与 JSONL 事件日志；SQLite 索引/投影在 M3 加入，并可从 JSONL 重建。

- 默认数据目录：用户应用数据目录下的 `sandbox-harness/`（如 `%APPDATA%\sandbox-harness`），不写入被操作用的工作区，避免污染仓库。
- 每个会话一个 JSONL 事件日志（追加写、逐行 JSON、带序号）；M3 起同时写 SQLite 索引：
  - `sessions`：会话元数据与当前状态投影
  - `runs`：运行状态、模型、起止时间、token 用量
  - `events_index`：事件定位与类型（可选，MVP 可从 JSONL 重放）
- 附件/大工具输出按内容哈希存文件，事件中保存引用与摘要。

## 3. 恢复流程

1. 应用启动时从事件日志重放得到会话/消息/工具调用状态：`src/session/replay.ts` 的 `replayEvents()`。
2. **已实现**（`src/session/recovery.ts` 的 `recoverSnapshot(events, { now? })`）：重放后发现 `run.status` 为 `running` 或 `waiting_approval` 且缺少终态事件，标记为 `interrupted` 并补 `endedAt`；`pending/approved/running` 且无结果的工具调用标记为 `interrupted`（ToolCallStatus 新增该值），对应「中断，未确认是否执行」。已生成的助手文本由重放本身保留。恢复是纯投影修复，**不追加合成事件**，对任意次重启幂等；`ToolCall.name` 保留在快照中，是否可安全重试由调用方结合工具注册表判断（只读工具可在用户确认后重试）。
3. 每个事件带 schemaVersion，升级时提供迁移或忽略未知可选字段。
