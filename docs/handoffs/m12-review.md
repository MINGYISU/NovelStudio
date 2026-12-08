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

1. Codex reviewed `706afc9..c6e9f2f`. Findings and verification results are below.
2. Claude Code independently reviews the findings using the prompt below. The owning tool then fixes accepted findings with regression tests.
3. The user's manual checks and acceptance; only then tick ROADMAP M12 and merge.

Required Co-authored-by trailer(s): `Co-authored-by: Claude <noreply@anthropic.com>` for Claude Code commits; Codex adds `Co-authored-by: Codex <noreply@openai.com>` to any commit it makes.

## Codex review of `706afc9..c6e9f2f`

Reviewed on 2026-12-08 on `claude/m12-cold-backup-v2`. The code references below are against `c6e9f2f`. This review changed only this handoff. Findings are ordered by severity.

### 1. Blocker — Retention can delete another book’s only backup

- **Code** [cold-backup-common.ts:41](../../src/server/services/cold-backup-common.ts#L41), [cold-backup.ts:437](../../src/server/services/cold-backup.ts#L437).
- **Failure and confidence** Confirmed with temporary data. Book A and book B share the first eight characters of their UUIDs. B reuses A’s backup folder and, with retention set to one, deletes A’s backup. The filter also deleted a legacy-named file with no `.sha256` sidecar. The manifest-only rule above is an accepted decision that Codex disputes. In a synced folder, a partial copy with a regular manifest can occupy a retention slot and displace a complete older backup. This follows directly from the filter.
- **Regression test** Use two full IDs with the same prefix, a v1 file without a regular sidecar, and a newer v2 folder containing only a manifest. Assert that retention preserves the other book’s backup and leaves incomplete entries untouched without counting them.

### 2. Blocker — Export can publish a folder that has changed since verification

- **Code** [cold-backup-v2-export.ts:656](../../src/server/services/cold-backup-v2-export.ts#L656), [publication at line 671](../../src/server/services/cold-backup-v2-export.ts#L671).
- **Failure and confidence** Confirmed through the export fault hook. Removing `README.txt` at `publish-rename` after verification returned success and advanced `coldBackup.last` to a folder the verifier immediately rejected. The service can run retention after that false success.
- **Regression test** Remove or change a payload between read-back and publication. Assert export fails, the previous backup and timestamp survive, and retention does not run.

### 3. Blocker — A CLI export can succeed with all images missing after a concurrent purge

- **Code** [book-export-lock.ts:12](../../src/server/services/book-export-lock.ts#L12), [library.ts:117](../../src/server/services/library.ts#L117), [cold-backup-v2-export.ts:538](../../src/server/services/cold-backup-v2-export.ts#L538).
- **Failure and confidence** Confirmed with two processes and one temporary database. Pause export after it takes its SQLite snapshot, then trash and purge the book from a second process. The in-process lock is invisible there. Export resumes, treats the vanished images as ordinary missing-file warnings, and publishes a verified copy with zero assets.
- **Regression test** Pause a CLI export after the snapshot and attempt purge through a separate process. Assert the purge is refused until publication, or that export fails before publication and keeps earlier backups.

### 4. Blocker — Restore accepts late changes without consent when the inventory also changes

- **Code** [cold-backup-v2-verify.ts:126](../../src/server/services/cold-backup-v2-verify.ts#L126), [cold-backup-v2-restore.ts:265](../../src/server/services/cold-backup-v2-restore.ts#L265), [second read at line 282](../../src/server/services/cold-backup-v2-restore.ts#L282).
- **Failure and confidence** Confirmed by changing the title in `book.json` and its `SHA256SUMS` entry between verification and restore. Restore used the fresh inventory and imported the changed title without `ignoreChecksum` or a warning. Reading the code also shows that the second read omits cross-file checks such as agreement between an index page’s filename and its declared page number.
- **Regression test** Change both a payload and its inventory between reads and assert that a restore without consent inserts no rows or assets. Repeat with a changed index whose declared page number is wrong, and assert refusal with the override enabled.

### 5. Blocker — Folder reads can follow symlinks outside the selected root

- **Code** [cold-backup-v2-reader.ts:79](../../src/server/services/cold-backup-v2-reader.ts#L79), [root check at line 138](../../src/server/services/cold-backup-v2-reader.ts#L138), [stream read at line 307](../../src/server/services/cold-backup-v2-reader.ts#L307), [hash read at line 459](../../src/server/services/cold-backup-v2-reader.ts#L459).
- **Failure and confidence** Verification accepted a valid temporary folder reached through a symlinked ancestor. Confirmed by reading that files and directories checked during the scan are later opened by path, with no protection against link replacement between the scan and open. The `.DS_Store` exemption also precedes the entry type check.
- **Regression test** Check a backup through a temporary symlinked ancestor, then inject a link after scanning. Assert that the reader never opens the outside target, including with the checksum override. Include a `.DS_Store` symlink.

### 6. Blocker — A verified v2 round trip silently drops a leading `U+FEFF`

- **Code** [cold-backup-v2-files.ts:267](../../src/server/services/cold-backup-v2-files.ts#L267), [cold-backup-v2-reader.ts:328](../../src/server/services/cold-backup-v2-reader.ts#L328), [text decoder at line 378](../../src/server/services/cold-backup-v2-reader.ts#L378).
- **Failure and confidence** Confirmed with a paragraph beginning with `U+FEFF` forced into a side file. The writer preserves the bytes, but the default `TextDecoder` behavior strips the leading character and restore gives no warning. The same decoder behavior applies to `raw.txt` and fallback `text.txt`.
- **Regression test** Force a side file and split parts for text beginning with `U+FEFF`. Assert exact section and snapshot content after restore and byte equality for a damaged map’s `rawData` beginning with that character.

### 7. Major — A failed restore can leave a staged image behind

- **Code** [config.ts:108](../../src/server/config.ts#L108), [cold-backup-restore.ts:320](../../src/server/services/cold-backup-restore.ts#L320), [cleanup at line 623](../../src/server/services/cold-backup-restore.ts#L623).
- **Failure and confidence** Confirmed through fault injection. The atomic writer renames the image into place before flushing its directory. If the flush fails, the call throws before restore adds that file to the cleanup list. Restore fails and the image remains on disk.
- **Regression test** Fail the directory flush after staging the second image. Assert that all rows and assets match their pre-restore state, including unrelated files.

### 8. Major — A checksum override can import malformed UTF-8 in JSON metadata

- **Code** [cold-backup-v2-reader.ts:164](../../src/server/services/cold-backup-v2-reader.ts#L164), [JSON read at line 288](../../src/server/services/cold-backup-v2-reader.ts#L288).
- **Failure and confidence** Confirmed by replacing one byte in the title in `book.json` with `0xFF`. `Buffer.toString('utf8')` replaces the malformed byte, verification reports only a checksum issue, and the override imports the title with the replacement character.
- **Regression test** Inject invalid UTF-8 inside a JSON string in `book.json` and a section or index file. Assert a structure issue and refusal even with an explicit override.

### 9. Major — A valid saved chapter can exceed the continuation reader’s argument limit

- **Code** [cold-backup-v2-records.ts:166](../../src/shared/cold-backup-v2-records.ts#L166), [continuation at line 271](../../src/shared/cold-backup-v2-records.ts#L271), [cold-backup-v2-files.ts:273](../../src/server/services/cold-backup-v2-files.ts#L273).
- **Failure and confidence** Confirmed at production limits with a chapter of 390,000 short spans saved through the content API. Verification fails with `Maximum call stack size exceeded` when `push(...items)` expands a large continuation. The writer also serializes the complete record before splitting and rejoins every output line before writing. For a thread assembled from many occurrence rows, those strings can exceed the largest single stored value plus one record. The allocations are confirmed by reading.
- **Regression test** Round-trip a saved chapter whose continuation exceeds the engine’s argument limit. Export an oversized thread and assert bounded serialization and writes.

### 10. Major — Case-distinct IDs accepted by v1 can block v2 export

- **Code** [cold-backup-v2-verify.ts:191](../../src/server/services/cold-backup-v2-verify.ts#L191), [cold-backup-v2-paths.ts:124](../../src/shared/cold-backup-v2-paths.ts#L124).
- **Failure and confidence** Confirmed with two chapter UUIDs differing only by letter case. SQLite and v1 restore accept them as distinct. Their v2 directories have different ordinal prefixes, but the verifier folds their IDs to lowercase and rejects the export as a duplicate.
- **Regression test** Round-trip case-distinct chapter and map IDs through v1 → v2 → restore and assert references to each are preserved. Keep a separate rejection test for actual image-path collisions.

### 11. Minor — Recovery instructions miss files and can invalidate a backup

- **Docs** [USER_GUIDE.md:456](../USER_GUIDE.md#L456), [COLD_BACKUP_FORMAT.md:535](../COLD_BACKUP_FORMAT.md#L535), [shell recipes at line 555](../COLD_BACKUP_FORMAT.md#L555), [ROADMAP.md:669](../ROADMAP.md#L669).
- **Failure and confidence** On the split fixture, the guide’s first-page-only command checked 40 files. All pages together checked 64. Confirmed by reading that the README promises completeness from checking listed hashes, the recovery recipe writes `manuscript.txt` inside the backup where it becomes an unexpected file, and the roadmap still says the app writes v1.
- **Regression test** Run the recovery commands on a paged fixture. Assert every page is checked and the backup remains importable after recovery output is written.

### 12. Minor — The Simplified Chinese import dialog displays the override warning in English

- **Code** [cold-backup-v2-restore.ts:44](../../src/server/services/cold-backup-v2-restore.ts#L44), [ImportDialog.tsx:154](../../src/client/features/settings/ImportDialog.tsx#L154).
- **Failure and confidence** Confirmed by reading. After an override in `zh-CN`, the success panel renders the server’s English warning verbatim. The controls and initial error are translated.
- **Regression test** Run the modified-folder import flow in both locales. Assert the success warning is localized.

### Review coverage and checks

- The normal round-trip paths for trash, snapshots, map links, foreshadow anchors, embedded images, and cover, header and background references had no additional omissions in this review. The UTF-8 split fixtures passed. The CLI usage strings matched the exercised commands. Tests also passed for static traversal checks, retention off by default, and retention skipping failed exports.
- `git diff --check 706afc9..c6e9f2f`, `npm run typecheck` and `npm run lint` passed. `npm test` passed 1,229 tests across 71 files with `NOVELSTUDIO_SLOW_TESTS=1`, including the 320 MB image case. Serialized E2E passed all 93 tests after confirming ports 4419 and 5174 were free. The initial sandboxed runs hit local socket restrictions. The reruns outside the sandbox passed.
- Targeted probes used fresh temporary data and temporary copies of committed fixtures. Physical power loss, external-drive flush behavior, and a live sync provider were outside the checks. ROADMAP’s manual acceptance checks remain open.
- Open decision for the user. Should retention count a synced folder only after verifying its book ID and completeness? This would revise the accepted manifest-only rule.

## Prompt for Claude Code

> Independently review the 12 findings in the Codex section of `docs/handoffs/m12-review.md` against the M12 diff `706afc9..c6e9f2f` on `claude/m12-cold-backup-v2`. Read `AGENTS.md`, `PROJECT_CONTEXT.md`, and the original handoff and plan first. For each numbered finding, report whether you agree, disagree, or need more evidence. Include severity, the code path that supports your conclusion, any reproduction result, and the regression test you would use. Start with the blockers. Assess the full-book-ID and completeness checks for retention explicitly, including whether to revisit the accepted manifest-only rule. Identify any other findings that need a user decision. This pass is review only. Preserve the checkout and report your assessment before making fixes. Use fresh temporary data and committed fixtures for checks. Follow the handoff’s restrictions on real data, backups, and E2E ports.

## Claude Code assessment and fixes (Opus 5.5)

Each finding was checked against the code; the BOM, invalid-UTF-8 and argument-limit claims were also reproduced in Node. The user approved the recommendations below ("go with your recommendations, fix them all"). Every code fix has a regression test that fails on `0c2c3e3`'s code and passes now (most test names carry the finding number). #11 is documentation; its commands were not run as a test.

| # | Verdict | Fix |
|---|---|---|
| 1 | Agree (major; the 8-character folder rule and the sidecar-less deletion predate M12) | Retention counts a backup only if it names this book's **full id**: a v2 folder needs a regular `manifest.json`, `SHA256SUMS` and `book.json` (≤ 1 MiB) whose `id` matches; a v1 file needs its `.sha256` and the id in its first MiB. Everything else is neither counted nor deleted. Full verification before counting was rejected (it re-reads every backup on every export). |
| 2 | Disagree | Between the verification and the rename there is no I/O in production; the window Codex used exists only through the test-only fault hook, and a change right after the rename is equally possible and equally undetectable. No change. |
| 3 | Partly agree (minor: warnings were shown, but a backup without its pictures was published) | An export that finds an image missing re-checks the live database; if the book is gone (purge commits rows before removing files) it fails with `NOT_FOUND`, nothing is published, `coldBackup.last` is unchanged. |
| 4 | Agree (major) | The verifier returns `fileHashes` (what its hash pass read). Its own structure pass and the restore's second read must hash to exactly those bytes, not to `SHA256SUMS`. Any difference is the new `409 BACKUP_CHANGED_WHILE_READING` (en and zh-CN), which no override skips. This replaces the earlier "late change needs consent" rule. |
| 5 | Partly agree (minor) | Every file is opened with `O_NOFOLLOW` and must be a regular file once open; `.DS_Store` is skipped only when it is a regular file. A symlinked *ancestor* of the chosen folder is still accepted: refusing it would break `/tmp` and `/Volumes` paths and it does not escape the selected root. |
| 6 | Agree (major) | All v2 text decoding uses `fatal: true, ignoreBOM: true`. |
| 7 | Agree (minor) | A staged image is put on the clean-up list before it is written (unless a file was already there). |
| 8 | Agree (major) | JSON files and the manifest are decoded as strict UTF-8; invalid bytes are a structure problem. |
| 9 | Agree (major) | Continuations and index pages are appended in a loop, not with a spread. The writer's whole-record serialization before splitting is left as is and noted here. |
| 10 | Agree (minor) | Ids are unique as stored; only image ids are also compared lowercased (their file names). |
| 11 | Agree (minor) | USER_GUIDE uses `cat SHA256SUMS* \| shasum -a 256 -c`; §9.12 and the README write output outside the folder (golden fixtures regenerated: only `README.txt` and its `SHA256SUMS` line changed); ROADMAP status prose updated (no box ticked); §9.11 states the cross-process purge rule. |
| 12 | Agree, partly fixed | The override is now a `checksumOverridden` flag on the import result, shown translated in the dialog and printed by the CLI. The other restore warnings (repairs of damaged items) remain English sentences built on the server; translating them needs structured warnings and is left as a later I18N item (ARCHITECTURE notes it). |

Checks after the fixes (temporary `NOVEL_DATA_DIR`): `npm run typecheck` and `npm run lint` passed; `npm test` 71 files, 1,239 passed, 1 skipped; `npm run test:e2e` 93 passed (ports 4419/5174 free). `src/client/i18n/messages/common.ts` still fails `prettier --check`, as before M12.
