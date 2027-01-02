# sandbox-harness

简体中文 | [English](./README.en.md)

`sandbox-harness` 是一个本地优先的 AI Agent Harness，用于把大模型的推理与工具调用能力组织成可运行、可观察、可恢复的编码/自动化助手。项目同时作为验证 DeepSeek Harness（DSH）相关想法、插件与工作流的沙盒实验仓库。

## 文档

- [需求文档（Draft v0.1）](./docs/requirements.md) — 背景、目标、里程碑与验收标准
- [架构设计（Draft v0.1）](./docs/architecture.md) — 分层、领域模型与跨模块约定
- [模块技术文档](./docs/tech/) — 与 `src/` 模块（六个核心模块 + CLI + 桌面端）一一对应的技术设计
- [AGENTS.md](./AGENTS.md) — AI 协作入口、目录地图与文档同步规则

## 当前状态

项目处于 **M0–M3 已完成** 阶段；需求与架构文档为 Draft v0.1，待评审：

- 已建立需求、架构、模块技术文档与 AI 导航
- 已落地 pnpm + TypeScript + Vitest 单包脚手架、文档校验脚本与 CI 配置
- 已落地 Electron 桌面端脚手架：`src/desktop/`（main / preload / renderer / shared）、electron-vite 构建与安全默认值
- 已实现 M1 最小核心循环：领域 / 事件模型、内存与 JSONL 事件日志、fake LLM adapter、只读工具（`read_file` / `glob` / `grep`）、Agent Loop 与最小 CLI
- 已实现 M2：OpenAI-compatible SSE 适配器、`write_file` / `edit_file` / `run_shell`、权限策略与 CLI y/N 审批、usage 统计与脱敏 JSON 日志
- 输入框左下角的上拉菜单提供「请求批准」（默认）、「帮我批准」和「完全访问权限」。切换对话或模型、刷新后恢复默认。「完全访问权限」经系统弹窗确认后跳过当前对话的逐次审批，文件工具仍受工作区限制，Shell 可影响工作区外的文件和网络。「帮我批准」使用当前真实模型独立评估每次审批，额外消耗模型用量。只有低风险且符合本地限制的普通文本或 Markdown 新建、小范围编辑、指定只读命令可自动通过。其他操作仍由你确认，执行过程标注自动审批结果。
- 桌面端自动执行只读工具。默认模式下，写入、编辑文件和执行 Shell 前，在输入区核对工作区与调用参数，选择「允许一次」或「拒绝」，5 分钟未处理自动拒绝。Shell 可影响工作区外的资源。展开对话中的工具卡片可查看参数摘要、耗时和结果预览。
- 已落地桌面端对话界面：会话列表、流式消息、本地 MySQL 会话 / 消息 / 事件存储（`sandbox_harness` 库）
- 桌面端输入框底部工具栏提供模型下拉切换，右下角为向上箭头发送按钮；所选模型按会话持久化到 MySQL
- 侧栏顶部「新聊天」打开草稿，发送第一条非空消息时才创建会话。版本号可在顶部 About 菜单查看。对话右侧的「…」支持置顶、重命名、归档和确认删除，可从「已归档」恢复。升级后先运行 `pnpm db:init` 创建偏好表。聊天记录仅显示标题，默认取首条问题的前 32 个字符，模型可在输入框下方查看和切换。
- 桌面端支持工作区管理：侧栏常驻工作区列表，点击名称切换，标题栏可按名称或路径搜索。点击「＋」打开新建工作区弹窗，选择一个本机文件夹，名称默认取文件夹名，也可自定义。点击「创建工作区」后自动切换。每行右侧「…」可重命名、编辑目录或删除工作区。删除最后一个工作区后可从空白页添加工作区，重启后不会自动创建。切换目录后已有对话将使用新目录，重置审批模式，不移动或删除本地文件，会话按工作区隔离并持久化到 MySQL
- 聊天界面已做视觉优化：深色主题、右侧提问气泡、居中排版的 Markdown 回答、可折叠执行过程、回答与代码复制；流式回复时上翻暂停跟随，点击向下箭头回到最新消息。
- 已配置 electron-builder 打包（Windows NSIS / macOS dmg / Linux AppImage）与自研 GitHub API 自动更新（打包版启动时检查最新 Release，退出时静默安装）
- 已实现 M3 其余部分：JSONL 事件恢复与中断状态标记；Hono 本地 HTTP/SSE 聊天服务（`pnpm serve`，仅监听 127.0.0.1 + 随机 Bearer 令牌）；React Web 聊天界面（`pnpm build:web` 构建到 `dist/web/`）与 Playwright 端到端测试
- 后续实现按[需求文档](./docs/requirements.md)中的里程碑推进，并同步更新文档

## 开发

环境要求：Node.js 22.12+ 或 24+（`engines.node` 以 `^22.12.0 || ^24.0.0 || >=26.0.0` 为准）、pnpm 10（`packageManager` 固定为 `pnpm@10.14.0`）。

```powershell
pnpm install
pnpm check       # 类型检查 + oxlint + Prettier 格式校验 + 单元测试 + 文档校验
pnpm lint        # oxlint（TypeScript / React / Vitest / unicorn 等规则）
pnpm format      # Prettier 格式化代码（Markdown 除外）
pnpm docs:check  # 仅校验文档链接与模块映射
pnpm test:watch  # 监听模式跑测试
pnpm build       # 构建核心到 dist/ 与桌面端到 out/
pnpm dev -- run --model fake "检查工作区"  # M1 最小 CLI（fake 模型多轮工具调用）
$env:SANDBOX_HARNESS_API_KEY = "<key>"; pnpm dev -- run --model <model> --policy workspaceWrite "任务"  # M2 真实模型（可选 SANDBOX_HARNESS_BASE_URL）
$env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "任务"  # 使用 cmaiot（默认 Base URL https://onerouter.cmaiot.cn/v1）
$env:SANDBOX_HARNESS_PROVIDER = "workbuddy"; $env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "任务"  # 复用 WorkBuddy 的模型列表/地址；密钥需 env 提供
$env:SANDBOX_HARNESS_MYSQL_USER = "root"; $env:SANDBOX_HARNESS_MYSQL_PASSWORD = "<password>"; pnpm db:init  # 创建 MySQL 库与表
pnpm serve        # 启动本地聊天服务（127.0.0.1:8787，随机 Bearer 令牌，API 与 SSE 见 docs/tech/server.md）
pnpm build:web    # 构建 Web 聊天界面到 dist/web/（pnpm serve 启动后浏览器访问即用）
pnpm icon:generate # 重新生成应用图标 build/icon.png
pnpm dev:desktop    # 启动 Electron 桌面端开发模式（renderer HMR；main/preload 变更自动重建并重启 Electron）
pnpm build:desktop  # 仅构建桌面端到 out/
pnpm start:desktop  # 预览桌面端生产构建
pnpm pack:desktop   # 生成未安装的打包目录 release/win-unpacked/
pnpm dist:desktop   # 生成 Windows NSIS 安装包与 latest.yml（release/）
```

命令以 `package.json` 的 scripts 为准。

本地凭据可写入项目根目录的 `.env`（已被 `.gitignore` 忽略）：`pnpm dev`、`pnpm serve`、`pnpm db:init` 与桌面端启动脚本会自动读取该文件（`SANDBOX_HARNESS_MYSQL_*`、模型密钥等），无需每次手动设置环境变量；已存在的环境变量优先于 `.env`。

发布桌面端：把 `package.json` 的 `version` 提升到新版本，提交后创建并推送对应的 `v*` tag（当前版本 v0.1.5）：

```powershell
git tag v0.1.5
git push origin v0.1.5
```

`.github/workflows/release.yml` 会检查 tag 与版本一致、运行 `pnpm check`、构建 Windows 安装包，并自动创建 GitHub Release 上传安装包、blockmap 与 `latest.yml`。

可选的 Windows 代码签名：设置 `CSC_LINK` 与 `CSC_KEY_PASSWORD` 环境变量（证书 .pfx），构建与 Release workflow 会自动签名；未签名时更新可检测与下载，但安装前的签名校验会失败。

自动更新：桌面端打包版启动时自动检查 GitHub 最新 Release，下载安装包并在退出时静默安装。仓库当前为公开，无需任何 token；若改回私有，设置 `SANDBOX_HARNESS_GITHUB_TOKEN`（或 `GH_TOKEN`）即可。

## 仓库结构

```text
.
├── AGENTS.md            # AI 协作入口与文档指针
├── LICENSE              # MIT License
├── README.md            # 项目说明
├── README.en.md         # 英文说明
├── electron.vite.config.ts  # 桌面端 electron-vite 配置
├── docs/
│   ├── requirements.md  # 需求与里程碑验收
│   ├── architecture.md  # 架构设计总览
│   ├── tech/            # 六个核心模块、CLI 与桌面端的技术设计
│   └── adr/             # 架构决策记录（如 MySQL 会话存储）
├── db/
│   └── mysql-schema.sql # MySQL 会话 / 事件 / 消息表
├── scripts/
│   ├── check-docs.mjs   # 文档链接与模块映射校验
│   └── init-mysql.mjs   # 创建 sandbox_harness 库与表（pnpm db:init）
├── src/                 # 单包源码
│   ├── desktop/         # Electron main / preload / React renderer / shared IPC 契约
│   └── ...              # 核心模块与 CLI 入口占位
├── tests/               # 测试（当前为脚手架冒烟测试）
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml  # 允许 esbuild 安装脚本
├── tsconfig.json
├── tsconfig.build.json
├── vitest.config.ts
├── .editorconfig
├── .gitattributes
├── .gitignore
└── .github/workflows/ci.yml
```

## 路线图

详细交付项与验收标准见[需求文档](./docs/requirements.md)。

- [x] M0 文档与仓库骨架
- [x] M1 最小核心循环（CLI + mock 模型）
- [x] M2 真实模型与首批写操作
- [ ] M3 持久化与 Web UI（桌面对话与 MySQL 会话记录已落地）
- [ ] M4 上下文与扩展
- [ ] M5 增强与隔离
- [ ] M6 桌面端（Electron）

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
