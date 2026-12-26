# Working with multiple coding agents

NovelStudio shares one rulebook, [AGENTS.md](../AGENTS.md), and one orientation, [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). Codex reads AGENTS.md; Claude Code has a thin importing [CLAUDE.md](../CLAUDE.md); Antigravity can read AGENTS.md directly and also has a thin [GEMINI.md](../GEMINI.md) entry point. Keep safety rules and attribution in AGENTS.md so tools cannot drift apart.

This adapts the shared-context and Git-discipline approach in the [MindStudio article](https://www.mindstudio.ai/blog/claude-code-vs-codex-same-project-setup). Entry files follow the documented [Claude Code imports](https://code.claude.com/docs/en/memory#import-additional-files) and [Antigravity rule discovery](https://antigravity.google/docs/rules/). These files provide agent instructions, not an enforced Git hook; review commit trailers before merging.

## Start a task

1. Read the shared rules, context, required specifications, and any handoff.
2. Inspect the current checkout:

   ```sh
   git status --short
   git branch --show-current
   git worktree list
   git log -10 --oneline
   ```

3. Choose one task owner and state scope, files, and tests. Respect any approval step requested by the user.
4. For simultaneous editing, use a different worktree **and** branch per task. Open each agent in its assigned worktree. Reuse a worktree already assigned by the host tool. Never switch branches underneath another session.

For example, from a clean agreed starting commit, the user can create a separate Claude Code checkout:

```sh
git worktree add ../NovelStudio-claude-editor -b claude/editor-fix HEAD
```

Use the same pattern for `codex/<task>` and `antigravity/<task>`. Worktrees share Git history but have independent working files. Uncommitted edits do not transfer to a newly created worktree. Do not copy data directories between them. Each agent must have write permission for its assigned location.

## Validate safely

First apply the documentation-only exception in [AGENTS.md](../AGENTS.md#workflow): non-functional text changes need text/diff review, not tests or application checks, unless the user explicitly requests them. The commands below apply to changes that require application validation.

Always set `NOVEL_DATA_DIR` to a development or temporary location before running scripts. The shared rules prohibit accessing real manuscripts or user backup folders. For quick feedback between edits, run the following in the task worktree:

```sh
export NOVEL_DATA_DIR="$(mktemp -d -t novelstudio-fast)"
npm run check:fast
```

This checks tracked whitespace against HEAD, runs Prettier in check mode and ESLint on changed and new JS/TS files, then runs Vitest with `--changed`. It covers staged and unstaged work and non-ignored new files. Committed changes, dynamic dependencies and browser behavior can be missed. A zero-test result is allowed here only.

Before handoff and merge, run all required checks with a fresh temporary directory:

```sh
export NOVEL_DATA_DIR="$(mktemp -d -t novelstudio-agent-checks)"
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

Tests create isolated fixtures. Playwright starts its own temporary-data server and refuses to reuse an existing server. Its fixed ports, 4419 and 5174, mean E2E runs across worktrees must be serialized. Coordinate who runs them; wait for the owner to finish if occupied. Report failures or blocked checks accurately.

Development uses each worktree's own `.data-dev/`. Coordinate development server ports as well; do not attach to an unknown running instance. Never use the production launcher for agent development.

Both required PR jobs still run in full for application changes, including the build. The same checks run on pushes to main. In the GitHub Actions run summary and the corresponding job log, each job reports elapsed seconds from its first step through validation and up to ten slowest tests. Jobs overlap, so use the run duration for total wall time. Compare several similar runs before optimizing. Raw JSON stays on the runner.

## Commit and review

Stage only explicit files belonging to your task and inspect `git diff --cached`. Keep the existing milestone and requirement IDs in the subject when applicable; for repository-only maintenance, use a descriptive `chore:` or `docs:` subject without inventing a product requirement.

Every agent-created commit carries its own co-author trailer. Example of a commit by Codex:

```text
docs: share coding-agent context and attribution rules

Co-authored-by: Codex <noreply@openai.com>
```

Use the identities in AGENTS.md. Preserve the human as primary author and include all tools whose contributions are part of the commit. Preserve trailers through squashes. Before handing off a committed task, inspect `git log -1 --format=%B`.

A second tool can review the diff against the requirements and data-safety rules. A reviewer should report findings before changing the implementation. Integrate reviewed branches in sequence, resolve conflicts deliberately, and rerun the required checks on the combined result. Only the user accepts roadmap milestones.

## Handoff template

Put this in the task's final response or a task-specific document under `docs/handoffs/` when a durable repository handoff is needed. Do not maintain a single shared progress file that concurrent agents overwrite. A handoff does not itself authorize committing, publishing, or starting additional agents.

```text
Task / requirement IDs:
Contributing tool(s):
Branch / worktree:
Base and latest commit:
Status (ready for review / in progress / blocked):
Changed files and behavior:
Decisions and documentation updated:
Checks run and results (include failures and skipped checks):
Uncommitted files and ownership:
Remaining work / risks / next action:
Required Co-authored-by trailer(s):
```

The receiving agent reads the handoff, current rules, Git history, and actual diff before continuing. Stop the outgoing writer before sharing its checkout with the next agent. If a commit is not authorized or possible, explicitly identify the uncommitted files and preserve them for the next agent.
