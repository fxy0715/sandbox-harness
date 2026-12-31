# ADR 0001：桌面端会话记录使用本地 MySQL

> - 状态：已采纳
> - 日期：2026-12-31
> - 相关文档：[技术设计：session](../tech/session.md) · [技术设计：desktop](../tech/desktop.md)

## 背景

原架构草案以 JSONL 事件日志为主、SQLite 为投影。桌面端需要立即展示会话列表与历史消息，并允许使用本机已有的 MySQL 8.0 实例保存会话记录。

## 决策

- 桌面端会话持久化使用本地 MySQL 8.0（Node 驱动 `mysql2`），默认数据库名 `sandbox_harness`。
- 同一数据库中保存三类表：
  - `workspaces`：工作区（`id`、`name`、`root_path`、时间戳）。
  - `sessions`：会话元数据（`id`、`title`、`workspace_root`、`default_model`、时间戳）。
  - `events`：仅追加的事件日志（按 `session_id` 的 `seq` 严格递增，保留事件溯源与重放能力）。
  - `messages`：`message.appended` 事件的查询投影（`seq` 与事件序号一致）。
- 初始化由 `pnpm db:init`（`scripts/init-mysql.mjs` + `db/mysql-schema.sql`）完成，脚本可重复执行且不删除已有数据。
- `sessions.workspace_id` 关联工作区；旧库的 `workspace_id` 列、索引与按 `workspace_root` 回填的工作区记录由 `pnpm db:init` 自动补齐。
- 连接信息只从环境变量读取：`SANDBOX_HARNESS_MYSQL_HOST`、`SANDBOX_HARNESS_MYSQL_PORT`、`SANDBOX_HARNESS_MYSQL_USER`、`SANDBOX_HARNESS_MYSQL_PASSWORD`、`SANDBOX_HARNESS_MYSQL_DATABASE`。凭据不进入代码、日志、事件或 renderer。
- MySQL 访问只发生在 Electron main 进程；renderer 通过 preload 暴露的类型化 IPC 读取会话与发送消息。

## 后果

- 桌面端重启后可直接从 `sessions` / `messages` 恢复会话列表与历史消息；`events` 保留完整审计与重放能力。
- JSONL 事件存储仍保留用于 CLI 与可移植测试；SQLite 投影方案暂不实施。
- 运行桌面端前需要先执行 `pnpm db:init` 并配置 MySQL 环境变量；CI 中 MySQL 集成测试在未设置凭据时自动跳过。
- 后续 M3 的 JSONL 恢复、HTTP/SSE 与 Web UI 仍需按需求里程碑完成。
