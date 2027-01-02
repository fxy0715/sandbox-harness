# sandbox-harness 需求文档

> - 文档状态：Draft v0.1（待评审）
> - 更新日期：2026-12-31
> - 适用范围：sandbox-harness 最小可用版本（MVP）及后续演进
> - 相关文档：[架构设计](./architecture.md) · [模块技术文档](./tech/) · [AGENTS.md](../AGENTS.md)

## 1. 背景与定位

`sandbox-harness` 是一个本地优先（local-first）的 AI Agent Harness，用于把大模型的推理与工具调用能力组织成可运行、可观察、可恢复的编码/自动化助手。

它不训练模型，也不替代模型服务；它负责包在模型外面的一切：

- 组装上下文并驱动「模型 ↔ 工具」循环
- 提供受权限约束的文件、命令、网络等工具
- 持久化会话与每一步事件，支持中断、恢复和审计
- 隔离不同模型供应商的协议差异
- 提供可扩展的工具与 MCP 插件机制

项目的理念是 **thin core, explicit state, least privilege**：核心保持小而清晰，状态显式记录，默认最小权限。

## 2. 目标与非目标

### 2.1 MVP 目标（编号供验收追踪）

1. **G1 本地优先**：单机即可运行，不依赖云端数据库或账号系统。
2. **G2 模型无关**：内置一个 OpenAI-compatible 适配器即可接入 DeepSeek、Qwen、GLM 等网关；接口允许后续扩展其他协议。
3. **G3 可控工具循环**：支持流式输出、工具调用、取消、超时、最大轮数和预算限制。
4. **G4 安全执行**：读写文件与 Shell 命令受工作区边界、权限等级和审批策略约束。
5. **G5 可恢复**：会话事件追加写入日志，进程中断后可从历史恢复；未完成的工具调用不能被静默重复执行。
6. **G6 可扩展**：工具注册表 + MCP 客户端；后续可加入插件机制。
7. **G7 可验证**：核心逻辑通过确定性单测和 mock 模型集成测试覆盖。

### 2.2 非目标（MVP 不做）

- 不训练、微调或托管大模型，不做通用 API 网关
- 不做多租户 SaaS、账号体系与计费
- 不做完整工作流编排、多智能体协作和插件市场
- 不承诺跨平台强隔离；MVP 先保证路径边界与审批，强隔离作为演进项
- 不追求一开始就兼容 DSH 的全部功能和插件协议

## 3. 里程碑与验收标准

> 状态口径：只有对应交付与测试都落地后，才把 `[x]` 勾选。

### M0：文档与仓库骨架

交付项：

- [x] 仓库初始化、MIT 许可证、README
- [x] 架构设计文档 v0.1
- [x] 文档分层：需求文档、架构总览、模块技术文档与 AI 导航（AGENTS.md）
- [x] 脚手架：pnpm、TypeScript、Vitest、目录结构

验收标准：

- 在 `engines.node` 允许的 Node 版本（22.12+ 或 24+）与 pnpm 10 下执行 `pnpm check` 通过（TypeScript 类型检查 + 脚手架冒烟测试 + 文档校验）。
- 执行 `pnpm build` 成功输出 `dist/`。
- `src/` 存在与 `docs/tech/` 一一对应的模块入口（六个核心模块、`src/cli/` 与 `src/desktop/`）；测试位于 `tests/` 并镜像源码结构。
- README、AGENTS.md、需求、架构与技术文档之间的相对链接有效，文档状态与里程碑勾选符合实际。
- 本阶段只交付文档与工具链，不包含业务功能实现。

### M1：最小核心循环（CLI + mock 模型）

交付项：

- [x] 领域模型、事件日志接口（内存实现 + JSONL）
- [x] 手写 Agent Loop，用 fake adapter 跑通多轮工具调用
- [x] 最小 CLI：`src/cli/` 入口与 `pnpm dev` script，`run` 子命令支持 fake adapter
- [x] 工具：`read_file`、`glob`、`grep`
- [x] 最大轮数、取消、错误回填测试

验收标准：

- 使用 fake LLM adapter 的固定输出，在同一会话内跑通至少两轮「模型请求工具 → 工具执行 → 结果回填 → 模型继续」，全程确定性、不访问真实模型（G7）。
- 可通过 `pnpm dev -- run --model fake <prompt>` 启动最小 CLI，完成至少一次多轮工具调用并输出最终回答；无需真实 API Key（G3、G7）。
- `read_file`、`glob`、`grep` 可执行；路径逃出工作区时被拒绝并返回结构化错误；输出超过上限时被截断并标记（G4）。
- 事件日志按会话追加且 `seq` 严格递增；内存实现与 JSONL 实现重放结果一致，可重建 Run、Message 与 ToolCall 状态（G5）。
- 达到最大轮数（默认 20）时以 `MAX_TURNS_EXCEEDED` 结束；`AbortSignal` 取消写入 `run.cancelled`；工具失败以 `isError` 结果回填模型，不直接终止整个 Run（G3）。

### M2：真实模型与首批写操作

交付项：

- [x] OpenAI-compatible SSE 适配器 + 真实模型配置（环境变量）
- [x] `write_file`、`edit_file`、`run_shell`
- [x] 工作区边界与审批流程（CLI y/n）
- [x] usage 统计与基础日志

验收标准：

- SSE 适配器处理 `data:` 行、`[DONE]` 结束、`tool_calls` 增量拼接和 usage；能识别 HTTP 200 的 SSE 流中返回的 `error` 对象并转为受控错误；日志不输出原始响应体或凭据（G2）。
- CLI 支持交互式多轮输入、流式打印思考/正文/工具调用摘要、审批提示（y/n）和 Ctrl+C 取消（G3）。
- 桌面端默认请求批准，可在当前对话选择模型辅助审批或经原生确认后启用完全访问权限（免逐次批准）。选择模型辅助审批时，仅在模型判定低风险且本地检查通过时放行一次；其他操作及评估失败转人工，审批来源可回放（G4）。
- 写文件与 Shell 默认需审批；拒绝时把拒绝原因作为工具错误结果回填模型；超时或取消时终止整个子进程树；路径校验覆盖 `..`、符号链接逃逸及 Windows 转义路径（G4）。
- API Key 只从环境变量或凭据存储读取，不出现在代码、日志、会话事件与前端可见字段中；记录每轮 usage 与基础结构化日志（G4）。

### M3：持久化与 Web UI

交付项：

- [x] JSONL 事件恢复、中断状态处理
- [x] MySQL 持久化（`sessions` / `messages` / `events`，`pnpm db:init` 建表）与恢复
- [x] 桌面端对话界面与 MySQL 会话记录（会话列表、消息发送与历史读取）
- [x] 桌面端工作区管理（目录选择添加、切换、重命名、删除，按工作区筛选会话）
- [x] Fastify/Hono 服务 + SSE 推送（选用 Hono，见 docs/tech/server.md 与 ADR 0002）
- [x] Web 聊天界面、工具卡片、审批弹窗、会话列表（含 Playwright E2E，见 docs/tech/server.md）

验收标准：

- 重启后可从 JSONL 事件日志重放会话；缺少终态事件的 `running` Run 标记为 `interrupted`，已生成的助手文本保留（G5）。
- 处于 `pending/approved` 且无结果的工具调用标记为「中断，未确认是否执行」；有副作用的工具不会自动重放（G5）。
- 桌面端对话界面可新建会话、发送消息、显示流式回复并读取历史消息；会话与消息在重启后仍从本地 MySQL 恢复（G1、G5、G7）。
- MySQL 中 `events` 按会话 `seq` 严格递增，`messages` 投影与 `message.appended` 事件一致；会话与消息查询结果与事件重放一致（G5）。
- 桌面端可添加/切换/重命名/删除工作区；新会话归属当前工作区，会话列表按工作区隔离；删除工作区不删除磁盘文件（G1、G4）。
- 本地 HTTP 服务提供事件 SSE 推送，支持创建会话、启动 Run、取消运行和提交审批；默认只监听 `127.0.0.1` 并使用随机本地鉴权令牌（G4）。
- 浏览器 UI 覆盖「新建会话 → 提问 → 审批 → 工具结果 → 最终回答」流程，并通过 Playwright 端到端测试；会话列表可用（G3）。

### M4：上下文与扩展

交付项：

- [ ] token 预算、工具输出裁剪、历史摘要压缩（`context.compacted`）
- [ ] MCP 客户端接入外部工具
- [ ] 网络工具（域名限制/抓取大小限制）

验收标准：

- 上下文超出预算时按既定顺序裁剪并触发压缩而非报错；压缩不覆盖原始消息，新增 `context.compacted` 事件记录摘要文本与被压缩的消息范围；尽量保留最近若干轮与当前用户输入（G3、G5）。
- 超长工具输出按上限截断并明确告知模型截断位置；完整输出作为会话附件可查看；默认输出上限为 20000 字符（与工具定义一致）。
- MCP 客户端可发现并调用外部工具，参数通过校验后进入权限策略，结果转换为统一事件，失败以结构化错误返回。
- `fetch_url` 默认需审批或受域名/大小限制，网络抓取输出有上限（G4）。

### M5：增强与隔离

交付项：

- [ ] 可选强隔离执行（WSL2/Docker/Job Object）
- [ ] 插件生命周期
- [ ] 可观测性（指标/trace）、打包与跨平台验证

验收标准：

- 可选强隔离模式可运行不受信任代码，并明确告知当前权限与隔离级别；默认本地进程模式仍受路径校验与审批约束（G4）。
- 插件可以完成安装、启用、停用、卸载的完整生命周期，状态持久化并有开发者文档（G6）。
- 指标覆盖每轮 token 用量、首字延迟、总耗时、工具耗时分布、重试次数与失败分类；可选 OpenTelemetry trace 构成 run → model call → tool call 的 span 树。
- 在约定的目标平台上完成打包与跨平台验证，构建、测试文档保持有效（G7）。

### M6：桌面端（Electron）

交付项：

- [x] Electron 桌面端架构脚手架（main/preload/renderer 分层、IPC 契约、安全默认值与 electron-vite 构建）
- [ ] 桌面端接入 Application Layer（会话、运行、事件流与审批）
- [ ] 桌面端与 Web 共享 React 渲染层组件与事件投影
- [x] 桌面端打包配置与自动更新骨架（electron-builder NSIS + electron-updater）
- [x] Release workflow（推送 `v*` tag 自动检查、构建并发布 GitHub Release）
- [x] 构建与发布分离（`dist:desktop --publish never`，避免 CI 隐式发布缺少 GH_TOKEN 失败）
- [x] 应用图标（`pnpm icon:generate` 生成 build/icon.png，exe / NSIS / dmg 生效）
- [x] 自动更新端到端实测（0.0.0 打包产物对 v0.1.0 Release 检测 + 下载）
- [x] 修复打包应用与 dev 实例单实例锁冲突（productName 分离 userData，v0.1.2）
- [x] 私有仓库自动更新认证（`SANDBOX_HARNESS_GITHUB_TOKEN` / `GH_TOKEN`）
- [x] 仓库转为公开，自动更新无需 token（GitHub provider 对私有仓库 + gho_ token 的 atom 端点返回 404，已改为自研 GitHub API 更新器）
- [ ] 代码签名与公证（需购买证书后配置 `CSC_LINK` / `CSC_KEY_PASSWORD`）

验收标准：

- 执行 `pnpm build` 同时产出核心 `dist/` 与桌面端 `out/`；执行 `pnpm dev:desktop` 可启动最小桌面窗口。窗口启用 `contextIsolation` 与 `sandbox`、关闭 `nodeIntegration`，renderer 只能通过 preload 白名单 API 与 main 通信（G4、G7）。
- 桌面端通过 Application Layer 完成「新建会话 → 提问 → 流式事件 → 审批 → 工具结果 → 最终回答」，不复制 core 业务逻辑（G3、G4）。
- 桌面端与 Web 共用同一套会话/事件契约与 React 组件，差异仅在传输适配层（见 [desktop.md](./tech/desktop.md)）。
- `pnpm dist:desktop` 可生成 Windows NSIS 安装包与 `latest.yml`；打包产物 `release/win-unpacked/Sandbox Harness.exe` 可启动并进入桌面界面（当前使用默认图标、未签名）（G7）。
- 自动更新只在打包模式下触发启动检查（`app.isPackaged`），开发/预览模式不检查；0.0.0 打包产物实测可检测 v0.1.0 Release 并自动下载，未签名应用的安装环节受签名校验限制。

## 4. 待确认问题（Open Questions）

1. 首版是否只面向 Windows，还是同时支持 macOS/Linux？（影响 Shell 执行与路径边界实现）
2. 首选模型供应商是 DeepSeek 网关、OpenAI 还是自建 OpenAI-compatible 服务？
3. MVP 交互以纯 CLI 为主，还是直接做 Web UI？
4. 沙盒强度：先做审批 + 路径边界，还是第一天就接入 WSL2/Docker 强隔离？
5. 扩展机制是否只支持 MCP，还是需要兼容 DSH 插件协议或设计自有插件 API？
