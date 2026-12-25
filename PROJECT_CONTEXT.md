# NovelStudio — Shared project context

All coding agents use this orientation together with [AGENTS.md](AGENTS.md), the canonical safety and workflow rules. Product and technical details remain in the documents below; update those sources when decisions change rather than maintaining competing copies here.

## Project

NovelStudio is a personal, local-first novel writing app. Its core features are a rich-text manuscript editor, hierarchical sections with computed numbering, story maps, foreshadowing, worldbuilding entries, and recoverable local storage. Real manuscripts are irreplaceable: data safety comes first.

The app uses React and TypeScript with Vite, a loopback-only Fastify server, SQLite via better-sqlite3, and shared Zod validation. Consult the architecture's technology table and `package.json` for exact choices and versions. New dependencies require permission.

## Sources of truth

- [PRD](docs/PRD.md): behavior and requirement IDs.
- [Architecture](docs/ARCHITECTURE.md): stack, schema, safety boundaries, algorithms, and API.
- [Roadmap](docs/ROADMAP.md): milestone status and acceptance checklists. Read its current contents at session start; do not infer acceptance from code or a passing test alone.
- [Cold backup format](docs/COLD_BACKUP_FORMAT.md): recovery contract and round-trip requirements.
- [Developer architecture](docs/DEVELOPER_ARCHITECTURE.md): implementation walkthrough and source map.
- [Agent workflow](docs/AGENT_WORKFLOW.md): worktree isolation, validation, handoffs, and attribution.

## Where to work

- `src/shared/`: pure domain logic and schemas, with unit tests.
- `src/server/`: routes, services, repositories, and numbered database migrations.
- `src/client/`: UI, feature modules, state, and the interface dictionaries (six languages).
- `tests/e2e/`: browser acceptance tests.
- `docs/`: durable specifications and decisions.

## Current task and continuity

The user's current request sets scope; the roadmap supplies milestone context. At each start, read recent Git history and the previous task handoff, inspect the working tree, and state the files and tests you intend to change. Do not start unscheduled features or infer another agent's progress from private chat memory.

Keep durable decisions in the relevant `docs/` file. Put task-specific progress in a handoff using the workflow template, including known failures and uncommitted changes. Do not store novel text, credentials, real data paths, or backup contents in handoffs.
