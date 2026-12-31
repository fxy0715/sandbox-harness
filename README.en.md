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

The project is in the **M0 complete, M1 pending** stage, with the Electron desktop architecture scaffold already in place. The requirements and architecture documents are Draft v0.1 and pending review:

- Requirements, architecture, module technical docs, and AI navigation are in place
- The pnpm + TypeScript + Vitest single-package scaffold, documentation checks, and CI configuration are in place
- The Electron desktop scaffold is in place: `src/desktop/` (`main` / `preload` / `renderer` / `shared`), electron-vite build, and secure defaults
- `src/cli/` and the core modules currently contain only entry placeholders; no runnable CLI, Agent Loop, or other core functionality has been implemented yet, and the desktop app is a placeholder UI
- Upcoming work follows the milestones in the [requirements document](./docs/requirements.md), with documentation updated alongside the code

## Development

Requirements: Node.js 22.12+ or 24+ (`engines.node` is `^22.12.0 || ^24.0.0 || >=26.0.0`), pnpm 10 (`packageManager` is pinned to `pnpm@10.14.0`).

```powershell
pnpm install
pnpm check       # typecheck + unit tests + documentation checks
pnpm docs:check  # documentation links and module mappings only
pnpm test:watch  # run tests in watch mode
pnpm build       # build core to dist/ and desktop to out/
pnpm dev:desktop    # run the Electron desktop app in dev mode
pnpm build:desktop  # build the desktop app only to out/
pnpm start:desktop  # preview the desktop production build
```

The scripts in `package.json` are the source of truth for commands.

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
│   └── tech/            # technical designs for six core modules, the CLI, and the desktop app
├── scripts/
│   └── check-docs.mjs   # documentation link and module mapping checks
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
- [ ] M1 Minimal core loop (CLI + mock model)
- [ ] M2 Real models and first write operations
- [ ] M3 Persistence and Web UI
- [ ] M4 Context and extensions
- [ ] M5 Enhancements and isolation
- [ ] M6 Desktop app (Electron)

## License

This project is licensed under the [MIT License](./LICENSE).
