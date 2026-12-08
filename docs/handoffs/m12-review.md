# Handoff: M12 complete, for review by Codex

Task / requirement IDs: M12, cold backup folder format v2: COLD-12..16, COLD-02/03/04/07/08 (rewritten in PRD §11.4), IMG-14 (v2 path); preserves COLD-01..11, IMP-01, EXP-02.
Contributing tool(s): Claude Code (Sonnet 5.5 implemented groups A, B and C; Opus 5.5 revised the plan and wrote every review follow-up). Decisions by the user.
Branch / worktree: `claude/m12-cold-backup-v2`; /Users/mingyisu/Developer/NovelStudio (the only worktree).
Base and latest commit: base `706afc9` (merge base with `main`; `main` is now `077edeb`, a merge commit with no content change since `706afc9`, so the branch has no conflicts). Latest: `c6e9f2f`.
Status: ready for review. All groups are implemented and each was reviewed once by Claude Code (Opus 5.5) and fixed. No ROADMAP box is ticked; the user's two manual checks and acceptance are still to come.

Read with: [m12-plan.md](./m12-plan.md) (decisions D1–D6), [m12-group-a.md](./m12-group-a.md), [m12-group-b.md](./m12-group-b.md), [m12-group-c.md](./m12-group-c.md) (each has a "Review follow-up" section), ROADMAP M12, COLD_BACKUP_FORMAT §9.

## Commits (oldest first)

| Commit | What |
|---|---|
| `4b4b130` | Implementation plan |
| `e80c999` | Group A: v2 format frozen in COLD_BACKUP_FORMAT §9, pure helpers, golden fixtures |
| `62b2c85` | Group A review fixes (`contentForm`, uppercase UUID paths, `__proto__` keys, continuation + blob markers) |
| `bee3d6d` | Group B: snapshot-read export into a hidden partial folder, verified, then renamed; the shared verifier |
| `100ddee` | Group B review fixes (7) |
| `aa9ec5c` | Group C: one restore core for v1 and v2, folder import (API, UI, CLI), v2 writer for manual/export-all/daily, mixed retention |
| `d7c097b` | Group C review fixes: re-hash on restore read, no 20 MB image skip, structure issue never hidden by the issue cap, import dialog clears stale results |
| `c6e9f2f` | Open items: import cycle removed (`cold-backup-common.ts`), restore screenshot recaptured, DISP-02 doc sentence corrected |

`git diff 706afc9..c6e9f2f`: 176 files, most of them golden fixtures under `tests/fixtures/cold-backup-v2/`.

## What M12 delivers

- **Every new backup is a v2 folder** `<book folder>/<UTC ts>__<slug>.novelstudio/`: `manifest.json`, `README.txt`, `book.json`, `manuscript/` and `trash/` (paged `index*.json` plus one folder per section with `section.json`, `text.txt`, `content.jsonl`), `maps/`, `codex/*.jsonl`, `foreshadows.jsonl`, optional `snapshots.jsonl`, `images/` (ordinary files), `blobs/` (long strings moved out of records), paged `SHA256SUMS` usable with `shasum -a 256 -c`.
- **Size never fails an export** (D5). No physical file exceeds 64 MiB (`.part-NNNN` slices); no JSONL record exceeds 8 MiB (blobs or continuation records). Both limits are lowered in tests.
- **Safe export** (`cold-backup-v2-export.ts`): one WAL snapshot on a second read-only connection; streamed writes with `fsync`; written into `.…partial-<hex8>`, verified by the shared verifier, renamed, parent flushed; only then is `coldBackup.last` updated. Failure removes only this run's partial folder. Book purge refuses with `409 BOOK_EXPORT_RUNNING` during that book's export.
- **One verifier** (`cold-backup-v2-verify.ts`) for export read-back, `verify:cold`, the Settings "Verify" and restore. Issues are `structure` (missing/extra/repeated parts, bad path, symlink, bad record, newer version: never overridable) or `checksum` (overridable: UI "Import anyway", CLI `--ignore-checksum`, API `ignoreChecksum`).
- **One restore core** `restoreDocument` (`cold-backup-restore.ts`): sync, one transaction, the shared ID remap (a collision regenerates every entity id), images staged one at a time and removed on failure. Fed by the v1 file reader and the v2 folder reader (`cold-backup-v2-restore.ts`), which re-hashes every file it reads against `SHA256SUMS`.
- **UI and API**: import dialog has "Backup folder" (typed absolute path or the native picker) and "Older single-file backup"; `POST /api/import/cold-backup-folder`; export dialog shows the folder. en and zh-CN.
- **CLI**: `backup:cold` writes v2; `restore:cold` and `verify:cold` take a folder or a v1 file.
- **Retention** (off by default) counts v1 files and v2 folders together and only deletes entries it recognises (v1 file with its `.sha256`; v2 folder with a regular `manifest.json`). Partial folders, unknown names and symlinks are left alone; a retention error is a warning on the finished export.
- **v1** reader and verifier stay; the v1 writer stays as `exportBookV1`, `@deprecated`, used by tests (D3).

## Suggested review focus

1. **Data loss in a round trip.** Every persistent field in v1 must survive v2 export → restore (COLD-09): manuscript and trash (including `deletedAt`, `originalParentId`), `contentForm` `blocks`/`whole`/null, codex, maps with unknown `rawData`, foreshadows and anchors, images, cover/header/background references, settings, snapshots, warnings. Tests: `cold-backup-v2-restore.test.ts` (round trip vs the v1 fixture and an enlarged source), `cold-backup-v2-fixtures.test.ts`.
2. **Publication safety.** Can any failure path advertise a backup that is not complete, update `coldBackup.last` early, or delete anything that is not this run's partial folder? `cold-backup-v2-export.ts`, `cold-backup-v2-files.ts`, fault hooks in `cold-backup-v2-export.test.ts`.
3. **Untrusted folders.** The reader and verifier must never follow a symlink, read outside the root, accept a path the format does not define, or let a `checksum` override bypass a `structure` problem. `cold-backup-v2-reader.ts`, `cold-backup-v2-verify.ts`, `routes/cold-backup.ts` (folder import takes an absolute path from the client).
4. **Restore atomicity.** A failed restore must leave books and asset files unchanged. `restoreDocument` staging and cleanup in `cold-backup-restore.ts`.
5. **Retention.** It must never delete an unknown, partial or symlinked entry, and never run after a failed export. `applyRetention` in `cold-backup.ts`.
6. **Memory bounds** (plan, rule 5): no whole-backup or whole-logical-file strings; streaming across part boundaries, including a UTF-8 character split across parts.
7. **Docs vs code.** PRD §11, ARCHITECTURE §10.2 and the CLI table, COLD_BACKUP_FORMAT §9, USER_GUIDE, DEVELOPER_ARCHITECTURE, and both interface languages.

## Known and accepted (not findings unless you think the decision is wrong)

- The folder is read twice on restore (verify, then read) and twice on verify (hash pass, structure pass, images hashed once).
- Restore holds all section text rows and snapshots in memory, as v1 did. Index entries (not bodies) are kept in memory per collection.
- A partial folder left by a crash or quit is never removed automatically (by design; retention ignores it).
- Retention trusts a folder with a regular `manifest.json` as complete; it does not verify it before counting it (ARCHITECTURE §10.2).
- Zod rebuilt copies drop a top-level `__proto__` key in some restore paths of **both** formats; pre-existing from v1, not changed in M12.
- No E2E for the daily backup (it runs at server start); `auto-cold-backup.test.ts` covers it.
- `src/client/i18n/messages/common.ts` fails `prettier --check`; it did before M12.

## Checks run (on `c6e9f2f`, temporary `NOVEL_DATA_DIR`)

- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: 71 files, 1,228 passed, 1 skipped (the opt-in 320 MB test).
- `npm run test:e2e`: 93 passed (ports 4419/5174 were free).
- Not run: the opt-in slow test; the user's manual checks (ROADMAP M12 "Done when"). No real data directory or real backup folder was touched.

## Uncommitted files and ownership

No code is uncommitted. This handoff and the status line in `m12-plan.md` are docs-only changes by Claude Code; if they are not yet committed when you read this, read them from the working tree. The branch belongs to Claude Code; a reviewer should report findings before changing code (AGENT_WORKFLOW "Commit and review").

## Remaining work / next action

1. Codex reviews `706afc9..c6e9f2f` and reports findings.
2. Fixes by the owning tool, each with a regression test.
3. The user's manual checks and acceptance; only then tick ROADMAP M12 and merge.

Required Co-authored-by trailer(s): `Co-authored-by: Claude <noreply@anthropic.com>` for Claude Code commits; Codex adds `Co-authored-by: Codex <noreply@openai.com>` to any commit it makes.
