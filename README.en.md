# sandbox-harness

[简体中文](./README.md) | English

`sandbox-harness` is a local-first AI agent harness that turns LLM reasoning and tool-calling capabilities into a runnable, observable, and recoverable coding/automation assistant. The project also serves as a sandbox for validating DeepSeek Harness (DSH)-related ideas, plugins, and workflows.

## Documentation

- [Requirements (Draft v0.1)](./docs/requirements.md) — background, goals, milestones, and acceptance criteria
- [Architecture (Draft v0.1)](./docs/architecture.md) — layers, domain model, and cross-module conventions
- [Module technical docs](./docs/tech/) — technical designs for the six core modules, the CLI, and the desktop app, one per `src/` module
- [AGENTS.md](./AGENTS.md) — AI collaboration entry point, directory map, and documentation sync rules

> The linked documentation is currently written in Simplified Chinese.

## Status

The project is in the **M0, M1, and M2 complete, M3 in progress** stage. The requirements and architecture documents are Draft v0.1 and pending review:

- Requirements, architecture, module technical docs, and AI navigation are in place
- The pnpm + TypeScript + Vitest single-package scaffold, documentation checks, and CI configuration are in place
- The Electron desktop scaffold is in place: `src/desktop/` (`main` / `preload` / `renderer` / `shared`), electron-vite build, and secure defaults
- The M1 minimal core loop is implemented: domain/event model, in-memory and JSONL event logs, fake LLM adapter, read-only tools (`read_file` / `glob` / `grep`), Agent Loop, and a minimal CLI
- M2 is implemented: OpenAI-compatible SSE adapter, `write_file` / `edit_file` / `run_shell`, permission policy with CLI y/N approval, usage accounting, and redacted JSON logging
- Desktop runs read-only tools automatically. Review the workspace and arguments before allowing a file write, edit, or shell command once. Requests expire after five minutes. Shell commands can affect resources outside the workspace. Expand tool cards for argument summaries, timing, and output previews.
- The Electron desktop chat is implemented: session list, streaming messages, and local MySQL storage for sessions / messages / events (`sandbox_harness` database)
- The desktop composer toolbar includes a model dropdown and an up-arrow send button at the bottom right; the selected model is persisted per session in MySQL
- The desktop app supports workspace management: add via folder picker, switch, rename, and delete (without deleting local files); sessions are isolated per workspace and persisted in MySQL
- The chat UI is polished: dark theme, avatars and bubbles, Markdown rendering (headings, lists, tables, code blocks), empty-state suggestion chips, and a clearer workspace/session sidebar
- electron-builder packaging (Windows NSIS / macOS dmg / Linux AppImage) and an electron-updater auto-update skeleton are configured (packaged builds check GitHub Releases on startup)
- The rest of M3 (JSONL recovery, HTTP/SSE, Web UI) remains in progress
- Upcoming work follows the milestones in the [requirements document](./docs/requirements.md), with documentation updated alongside the code

## Development

Requirements: Node.js 22.12+ or 24+ (`engines.node` is `^22.12.0 || ^24.0.0 || >=26.0.0`), pnpm 10 (`packageManager` is pinned to `pnpm@10.14.0`).

```powershell
pnpm install
pnpm check       # typecheck + unit tests + documentation checks
pnpm docs:check  # documentation links and module mappings only
pnpm test:watch  # run tests in watch mode
pnpm build       # build core to dist/ and desktop to out/
pnpm dev -- run --model fake "check workspace"  # M1 minimal CLI (multi-turn tool calls with fake model)
$env:SANDBOX_HARNESS_API_KEY = "<key>"; pnpm dev -- run --model <model> --policy workspaceWrite "task"  # M2 real model (optional SANDBOX_HARNESS_BASE_URL)
$env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "task"  # use cmaiot (default base URL https://onerouter.cmaiot.cn/v1)
$env:SANDBOX_HARNESS_PROVIDER = "workbuddy"; $env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "task"  # reuse WorkBuddy model list/URLs; key still comes from env
$env:SANDBOX_HARNESS_MYSQL_USER = "root"; $env:SANDBOX_HARNESS_MYSQL_PASSWORD = "<password>"; pnpm db:init  # create MySQL database and tables
pnpm icon:generate # regenerate the app icon in build/icon.png
pnpm dev:desktop    # run Electron in dev mode (renderer HMR; main/preload changes rebuild and restart Electron)
pnpm build:desktop  # build the desktop app only to out/
pnpm start:desktop  # preview the desktop production build
pnpm pack:desktop   # build the unpacked app directory in release/win-unpacked/
pnpm dist:desktop   # build the Windows NSIS installer and latest.yml in release/
```

The scripts in `package.json` are the source of truth for commands.

To publish the desktop app, bump `version` in `package.json`, commit, then create and push the matching `v*` tag (current: v0.1.4):

```powershell
git tag v0.1.0
git push origin v0.1.0
```

`.github/workflows/release.yml` verifies the tag matches the package version, runs `pnpm check`, builds the Windows installer, and creates a GitHub Release with the installer, blockmap, and `latest.yml`.

Optional Windows code signing: set the `CSC_LINK` and `CSC_KEY_PASSWORD` environment variables (.pfx certificate); builds and the Release workflow sign automatically. Unsigned updates can be detected and downloaded, but the pre-install signature check will fail.

Auto-update: packaged desktop builds check the latest GitHub Release on startup, download the installer, and run it silently on quit. The repository is currently public and needs no token; if it becomes private again, set `SANDBOX_HARNESS_GITHUB_TOKEN` (or `GH_TOKEN`).

## Repository layout

```text
.
├── AGENTS.md            # AI collaboration entry point and doc pointers
├── LICENSE              # MIT License
├── README.md            # Chinese README
├── README.en.md         # English README
├── electron.vite.config.ts  # desktop electron-vite configuration
├── docs/
│   ├── requirements.md  # requirements and milestone acceptance
│   ├── architecture.md  # architecture overview
│   ├── tech/            # technical designs for six core modules, the CLI, and the desktop app
│   └── adr/             # architecture decision records (e.g. MySQL session storage)
├── db/
│   └── mysql-schema.sql # MySQL session / event / message tables
├── scripts/
│   ├── check-docs.mjs   # documentation link and module mapping checks
│   └── init-mysql.mjs   # create the sandbox_harness database and tables (pnpm db:init)
├── src/                 # single-package source
│   ├── desktop/         # Electron main / preload / React renderer / shared IPC contract
│   └── ...              # core module and CLI entry placeholders
├── tests/               # tests (currently the scaffold smoke test)
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml  # allows esbuild install scripts
├── tsconfig.json
├── tsconfig.build.json
├── vitest.config.ts
├── .editorconfig
├── .gitattributes
├── .gitignore
└── .github/workflows/ci.yml
```

## Roadmap

See the [requirements document](./docs/requirements.md) for detailed deliverables and acceptance criteria.

- [x] M0 Documentation and repository scaffold
- [x] M1 Minimal core loop (CLI + mock model)
- [x] M2 Real models and first write operations
- [ ] M3 Persistence and Web UI (desktop chat and MySQL session storage are in place)
- [ ] M4 Context and extensions
- [ ] M5 Enhancements and isolation
- [ ] M6 Desktop app (Electron)

## License

This project is licensed under the [MIT License](./LICENSE).
