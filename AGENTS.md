# AGENTS.md — Rules for AI coding agents

NovelStudio is a personal, local-first novel writing app. The user writes real novels in it, so **data safety beats speed, cleverness, and features**.

## Read first

1. [docs/PRD.md](docs/PRD.md): what to build (requirement IDs such as `MOVE-05`).
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how to build it (stack, schema, algorithms, API).
3. [docs/ROADMAP.md](docs/ROADMAP.md): which milestone is in progress and its done-when checklist.
4. [docs/COLD_BACKUP_FORMAT.md](docs/COLD_BACKUP_FORMAT.md): the last-resort backup format.

If these documents conflict with each other or with a request, stop and ask. Do not resolve conflicts silently.

Then read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for shared project orientation and [docs/AGENT_WORKFLOW.md](docs/AGENT_WORKFLOW.md) for collaboration and handoffs. This file is the canonical rulebook for **all** coding tools, including Codex, Claude Code, and Antigravity. Keep tool entry files thin; change shared rules here instead of copying them.

## Working with other agents

- Before editing, inspect `git status --short`, the current branch, `git worktree list`, and recent commits. Preserve changes you did not make.
- Concurrent writers must use separate Git worktrees and separate task branches. Separate branches in one working directory do not isolate files. Use `codex/<task>`, `claude/<task>`, `antigravity/<task>`, or `<tool>/<task>`; keep an already assigned task branch.
- One agent owns each implementation task. Agree on scope and file ownership before parallel work; use another agent for review when useful. Do not launch additional agents unless the user requests it.
- Never switch another active agent's checkout, reset or stash its work, overwrite its changes, or stage its files. Stage explicit paths and inspect the staged diff before committing.
- Keep development data separate per worktree and test data in fresh temporary directories. Serialize E2E runs on this machine: the current configuration uses fixed ports 4419 and 5174. Never stop an unknown process to free a port.
- Before handing off, record the task, branch/commit, changed files, decisions, test results, and remaining work using the template in `docs/AGENT_WORKFLOW.md`. Commit your own work when authorized; otherwise identify the uncommitted files explicitly. The next agent must read the handoff and actual diff before editing.
- Review changes before integrating branches, preserve attribution, and rerun required checks after integration. Do not mark roadmap items accepted on the user's behalf.

## Agent commit attribution

- **Every commit an AI tool creates must include a `Co-authored-by: Name <email>` trailer identifying that tool.** Keep the human Git author unchanged; do not change `user.name` or `user.email` to impersonate the agent.
- Use the vendors' existing GitHub accounts so GitHub links each trailer to a real profile. Use these exact name and email pairs:
  - Claude Code: `Co-authored-by: Claude <noreply@anthropic.com>` (GitHub [@claude](https://github.com/claude))
  - Codex: `Co-authored-by: Codex <noreply@openai.com>` (GitHub [@codex](https://github.com/codex))
  - Antigravity: no official GitHub account exists. Use `Co-authored-by: Antigravity <antigravity@agents.invalid>`, a local label that links to no profile. Never borrow an unrelated personal account whose username happens to match.
  - Other tools: use the vendor's own GitHub account if one exists. Otherwise use `Co-authored-by: <actual tool name> <<tool-slug>@agents.invalid>` (replace both placeholders).
- Attribute the tool actually used, not a guessed underlying model. If multiple tools contributed to the committed changes, include each once. Do not claim contribution by tools that did not participate.
- Preserve existing co-author trailers when amending, cherry-picking, or squashing; a squash must retain all contributing agents. Keep the existing milestone/requirement subject format.
- Separate trailers from the message body with a blank line. Verify them with `git log -1 --format=%B` after committing. If leaving changes uncommitted, include the required trailer in the handoff so the eventual commit retains attribution.

## Workflow

- Work on **one milestone** (or the specific task requested). Do not implement features from later milestones "while you're at it".
- Before coding, restate the scope, the files you will touch, and the tests you will add; wait for approval when the user asked for it.
- During local iteration on behavioral changes, use `npm run check:fast` for uncommitted edits (see [validation](docs/AGENT_WORKFLOW.md#validate-safely)). It can select zero tests and never replaces full validation.
- For changes that affect software behavior, require the full suite before merging. At handoff, finish with `npm run typecheck`, `npm run lint`, `npm test` (and `npm run test:e2e` from M3) all passing. Report the results honestly, including anything skipped.
- **Documentation-only exception:** when all edits are documentation, plans, Markdown, agent instructions, or other text-only files that do not affect software behavior, do not run tests, typecheck, lint, or builds unless the user explicitly requests them. Review the text and diff for consistency instead, and report that application checks were skipped because the change is non-functional. Judge by the effect of the changes, not the file extension: source code, configuration, scripts, migrations, and runtime-consumed text still require the applicable checks. This exception also applies after integrating documentation-only changes.
- Every bug fix gets a regression test.
- When behavior or decisions change, update the relevant doc in `docs/` in the same change, and tick the milestone status in `docs/ROADMAP.md` only after the user accepts it.
- Commit messages: `M3: drag-and-drop between parents (MOVE-01, MOVE-04)` style; reference requirement IDs.

## Data safety (non-negotiable)

- **Never read, write, move, or delete** anything in the real data directory `~/Library/Application Support/NovelStudio/` or in any cold backup folder. Do not run `npm start` or any script without `NOVEL_DATA_DIR` set to a dev/temp path.
- Development uses `./.data-dev/`; tests use fresh temp directories. Keep the server's refuse-to-start guard (ARCHITECTURE §4) intact.
- Never commit databases, backups, `.novelstudio.json` files with real content, or anything from a data directory. Test fixtures contain made-up text only.
- Schema changes **only** via a new numbered file in `src/server/db/migrations/`. Never edit an existing migration. Never drop a table or column that holds user data without an explicit, approved data-migration plan.
- Every write touching more than one row runs in a single transaction.
- Any new persistent data (table, column, JSON field, asset type) must be added **in the same change** to: cold backup export, restore (including ID remapping), the Zod format schema, and the round-trip test. See PRD `COLD-09`.
- Never weaken backups: no changes that skip hot backups before migrations, write cold backups non-atomically, or delete old cold backups by default.

## Technical rules

- Stack is fixed by ARCHITECTURE §2. **Do not add dependencies** without asking; if approved, add them to that table. Install with exact versions (`.npmrc` enforces `save-exact`).
- TypeScript `strict`. No `any` except immediately after Zod validation boundaries. Validate every API body and every JSON column read with Zod schemas from `src/shared/schemas/`.
- `src/shared/` stays pure: no DOM, no Node APIs, no I/O. Tree, numbering, word count, foreshadow analysis, and import splitting live there and are unit-tested.
- SQL lives only in `src/server/repos/`. Routes call services/repos; they do not contain SQL.
- IDs are `crypto.randomUUID()`. References always use IDs, never titles, numbers, or positions.
- Chapter numbers are computed (`numbering.ts`), never stored.
- Server binds to `127.0.0.1` only. No telemetry, analytics, update checks, CDN fonts/scripts, or other network calls at runtime.
- Treat imported files, pasted HTML, and uploaded images as untrusted (ARCHITECTURE §13).
- Keep UI minimal and calm; follow existing components and CSS variables. No new visual frameworks.
- All interface text goes through `t()` with entries in all six languages (`en`, `fr`, `ja`, `ko`, `zh-CN`, `zh-TW`); never hardcode UI text; follow the glossaries in ROADMAP M10 and M15.
- Comments only where the code needs clarification.

## When unsure

Ask the user. Prefer a small question over a large wrong assumption, especially about anything that touches stored data.
