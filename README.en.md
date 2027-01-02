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

The project is in the **M0–M3 complete** stage. The requirements and architecture documents are Draft v0.1 and pending review:

- Requirements, architecture, module technical docs, and AI navigation are in place
- The pnpm + TypeScript + Vitest single-package scaffold, documentation checks, and CI configuration are in place
- The Electron desktop scaffold is in place: `src/desktop/` (`main` / `preload` / `renderer` / `shared`), electron-vite build, and secure defaults
- The M1 minimal core loop is implemented: domain/event model, in-memory and JSONL event logs, fake LLM adapter, read-only tools (`read_file` / `glob` / `grep`), Agent Loop, and a minimal CLI
- M2 is implemented: OpenAI-compatible SSE adapter, `write_file` / `edit_file` / `run_shell`, permission policy with CLI y/N approval, usage accounting, and redacted JSON logging
- The approval menu opens above the lower-left corner of the composer. Choose Ask (default), Assisted, or Full Access. Full Access requires native confirmation and skips per-call prompts in the current chat. File tools remain workspace-bound, but shell commands can access the network and files outside the workspace. Assisted mode uses the current model for separate risk checks and consumes extra tokens. Only low-risk text or Markdown creation, small edits, and selected read-only commands can pass local checks automatically. Other actions require confirmation. Switching chats or models or reloading turns assistance off.
- Desktop runs read-only tools automatically. In Ask mode, review the workspace and arguments before allowing a file write, edit, or shell command once. Requests expire after five minutes. Shell commands can affect resources outside the workspace. Expand tool cards for argument summaries, timing, and output previews.
- The Electron desktop chat is implemented: session list, streaming messages, and local MySQL storage for sessions / messages / events (`sandbox_harness` database)
- The desktop composer toolbar includes a model dropdown and an up-arrow send button at the bottom right; the selected model is persisted per session in MySQL
- New Chat opens a draft. A session is created only when you send the first nonblank message. Check the version in the About menu. Use the … menu to pin, rename, archive or confirm deletion. Restore chats from Archived. Run `pnpm db:init` after upgrading to create the preferences table. Chat history shows titles based on the first 32 characters of the opening question. View or change the model below the composer.
- The desktop app supports workspace management: select a workspace directly in the sidebar list. Search by name or path in the header. Click + to select a local folder, optionally customize its display name, and create and switch to the workspace. Use the … menu beside any workspace to rename it, change its directory, or remove it. After removing the last workspace, use Add Workspace on the empty screen. Restarting keeps the list empty. Changing directories updates existing chats and resets approvals without moving or deleting local files. Sessions are isolated per workspace and persisted in MySQL
- The chat UI is polished: dark theme, right-aligned questions, centered Markdown responses, collapsible tool activity, copy actions for answers and code, scroll-aware streaming with a jump-to-latest button, empty-state suggestion chips, and a clearer workspace/session sidebar
- electron-builder packaging (Windows NSIS / macOS dmg / Linux AppImage) and a self-built GitHub API auto-updater are configured (packaged builds check the latest release on startup and install silently on quit)
- The rest of M3 is implemented: JSONL event recovery with interrupted-state marking; a Hono local HTTP/SSE chat server (`pnpm serve`, 127.0.0.1 only with a random bearer token); a React web chat UI (`pnpm build:web` → `dist/web/`) with Playwright end-to-end tests
- Upcoming work follows the milestones in the [requirements document](./docs/requirements.md), with documentation updated alongside the code

## Development

Requirements: Node.js 22.12+ or 24+ (`engines.node` is `^22.12.0 || ^24.0.0 || >=26.0.0`), pnpm 10 (`packageManager` is pinned to `pnpm@10.14.0`).

```powershell
pnpm install
pnpm check       # typecheck + oxlint + Prettier format check + unit tests + documentation checks
pnpm lint        # oxlint (TypeScript / React / Vitest / unicorn rules)
pnpm format      # format code with Prettier (Markdown excluded)
pnpm docs:check  # documentation links and module mappings only
pnpm test:watch  # run tests in watch mode
pnpm build       # build core to dist/ and desktop to out/
pnpm dev -- run --model fake "check workspace"  # M1 minimal CLI (multi-turn tool calls with fake model)
$env:SANDBOX_HARNESS_API_KEY = "<key>"; pnpm dev -- run --model <model> --policy workspaceWrite "task"  # M2 real model (optional SANDBOX_HARNESS_BASE_URL)
$env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "task"  # use cmaiot (default base URL https://onerouter.cmaiot.cn/v1)
$env:SANDBOX_HARNESS_PROVIDER = "workbuddy"; $env:ONEROUTER_CMAIOT_API_KEY = "<key>"; pnpm dev -- run --model Auto "task"  # reuse WorkBuddy model list/URLs; key still comes from env
$env:SANDBOX_HARNESS_MYSQL_USER = "root"; $env:SANDBOX_HARNESS_MYSQL_PASSWORD = "<password>"; pnpm db:init  # create MySQL database and tables
pnpm serve        # start the local chat server (127.0.0.1:8787, random bearer token; API and SSE in docs/tech/server.md)
pnpm build:web    # build the web chat UI into dist/web/ (visit the served URL after pnpm serve)
pnpm icon:generate # regenerate the app icon in build/icon.png
pnpm dev:desktop    # run Electron in dev mode (renderer HMR; main/preload changes rebuild and restart Electron)
pnpm build:desktop  # build the desktop app only to out/
pnpm start:desktop  # preview the desktop production build
pnpm pack:desktop   # build the unpacked app directory in release/win-unpacked/
pnpm dist:desktop   # build the Windows NSIS installer and latest.yml in release/
```

The scripts in `package.json` are the source of truth for commands.

Local credentials can live in `.env` at the project root (gitignored): `pnpm dev`, `pnpm serve`, `pnpm db:init` and the desktop launch wrapper load it automatically (MySQL settings, model keys, etc.), so there is no need to set variables by hand each time; existing environment variables take precedence over `.env`.

To publish the desktop app, bump `version` in `package.json`, commit, then create and push the matching `v*` tag (current: v0.1.5):

```powershell
git tag v0.1.5
git push origin v0.1.5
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
