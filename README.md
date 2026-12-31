# sandbox-harness

简体中文 | [English](./README.en.md)

`sandbox-harness` 是一个本地优先的 AI Agent Harness，用于把大模型的推理与工具调用能力组织成可运行、可观察、可恢复的编码/自动化助手。项目同时作为验证 DeepSeek Harness（DSH）相关想法、插件与工作流的沙盒实验仓库。

## 文档

- [需求文档（Draft v0.1）](./docs/requirements.md) — 背景、目标、里程碑与验收标准
- [架构设计（Draft v0.1）](./docs/architecture.md) — 分层、领域模型与跨模块约定
- [模块技术文档](./docs/tech/) — 与 `src/` 模块（六个核心模块 + CLI + 桌面端）一一对应的技术设计
- [AGENTS.md](./AGENTS.md) — AI 协作入口、目录地图与文档同步规则

## 当前状态

项目处于 **M0、M1 已完成，M2 待开始** 阶段，并已先行搭建 Electron 桌面端架构脚手架；需求与架构文档为 Draft v0.1，待评审：

- 已建立需求、架构、模块技术文档与 AI 导航
- 已落地 pnpm + TypeScript + Vitest 单包脚手架、文档校验脚本与 CI 配置
- 已落地 Electron 桌面端脚手架：`src/desktop/`（main / preload / renderer / shared）、electron-vite 构建与安全默认值
- 已实现 M1 最小核心循环：领域 / 事件模型、内存与 JSONL 事件日志、fake LLM adapter、只读工具（`read_file` / `glob` / `grep`）、Agent Loop 与最小 CLI
- 桌面端当前仅为占位界面；真实模型、写操作、持久化与 Web UI 按 M2+ 推进
- 后续实现按[需求文档](./docs/requirements.md)中的里程碑推进，并同步更新文档

## 开发

环境要求：Node.js 22.12+ 或 24+（`engines.node` 以 `^22.12.0 || ^24.0.0 || >=26.0.0` 为准）、pnpm 10（`packageManager` 固定为 `pnpm@10.14.0`）。

```powershell
pnpm install
pnpm check       # 类型检查 + 单元测试 + 文档校验
pnpm docs:check  # 仅校验文档链接与模块映射
pnpm test:watch  # 监听模式跑测试
pnpm build       # 构建核心到 dist/ 与桌面端到 out/
pnpm dev -- run --model fake "检查工作区"  # M1 最小 CLI（fake 模型多轮工具调用）
pnpm dev:desktop    # 启动 Electron 桌面端开发模式
pnpm build:desktop  # 仅构建桌面端到 out/
pnpm start:desktop  # 预览桌面端生产构建
```

命令以 `package.json` 的 scripts 为准。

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
│   └── tech/            # 六个核心模块、CLI 与桌面端的技术设计
├── scripts/
│   └── check-docs.mjs   # 文档链接与模块映射校验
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
- [ ] M2 真实模型与首批写操作
- [ ] M3 持久化与 Web UI
- [ ] M4 上下文与扩展
- [ ] M5 增强与隔离
- [ ] M6 桌面端（Electron）

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
