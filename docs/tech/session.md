# 技术设计：session

> - 状态：实现中（M1 内存与 JSONL 事件日志 / 重放已实现，M3 SQLite 投影与恢复待实现）
> - 代码位置：`src/session/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

事件日志追加写、重放、会话与运行状态投影、附件存储以及中断恢复。事件结构见架构文档 §3.2。

## 当前实现（M1）

- `MemoryEventStore` 与 `JsonlEventStore` 实现 `EventStore`：按会话分配从 1 开始严格递增的 `seq`，并发追加按会话串行化。
- JSONL 存储路径为 `<dataDir>/<sessionId>.jsonl`，逐行 JSON 追加；读取不存在的文件返回空数组。
- `replayEvents(events)` 按 `seq` 重放 `session.created`、`run.*`、`message.appended`、`tool.requested`、`tool.started`、`tool.completed`，重建 Session、Run、Message、ToolCall 状态与 `lastSeq`。
- Agent Loop 事件与状态字段见 [core.md](./core.md)。
- SQLite 索引/投影与中断恢复在 M3 实现。

## 2. 存储位置与格式

M1 先实现内存与 JSONL 事件日志；SQLite 索引/投影在 M3 加入，并可从 JSONL 重建。

- 默认数据目录：用户应用数据目录下的 `sandbox-harness/`（如 `%APPDATA%\sandbox-harness`），不写入被操作用的工作区，避免污染仓库。
- 每个会话一个 JSONL 事件日志（追加写、逐行 JSON、带序号）；M3 起同时写 SQLite 索引：
  - `sessions`：会话元数据与当前状态投影
  - `runs`：运行状态、模型、起止时间、token 用量
  - `events_index`：事件定位与类型（可选，MVP 可从 JSONL 重放）
- 附件/大工具输出按内容哈希存文件，事件中保存引用与摘要。

## 3. 恢复流程

1. 应用启动时从事件日志重放得到会话/消息/工具调用状态。
2. 发现 `run.status = running` 且缺少终态事件：标记为 `interrupted`，已生成的助手文本保留。
3. 处于 `pending/approved` 但无结果的工具调用标记为「中断，未确认是否执行」；**不自动重放**有副作用的工具，由用户选择重新生成或手动重试。
4. 只读工具可在用户确认后安全重试。
5. 每个事件带 schemaVersion，升级时提供迁移或忽略未知可选字段。
