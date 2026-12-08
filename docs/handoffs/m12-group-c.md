# Handoff: M12 group C (cold backup v2: restore, UI and lifecycle)

Task / requirement IDs: M12 group C: COLD-12..16 (restore, verify, shared writer, retention), COLD-02/03/04/07/08 and IMG-14 as rewritten in PRD §11.4; preserves COLD-01..11, IMP-01, EXP-02. Plan: [m12-plan.md](./m12-plan.md); format: COLD_BACKUP_FORMAT §9; previous handoff: [m12-group-b.md](./m12-group-b.md).
Contributing tool(s): Claude Code (Sonnet 5.5).
Branch / worktree: `claude/m12-cold-backup-v2`; /Users/mingyisu/Developer/NovelStudio.
Base commit: 100ddee (group B and its review fixes). Group C is **uncommitted** (see below).
Status: ready for review. No ROADMAP box is ticked; the user accepts M12.

## What it does

- **Every new backup is a v2 folder.** Manual export, export-all, the CLI and the daily backup all go through `ColdBackupService.writeBook`, which calls `exportBookV2` and then applies retention.
- **One restore path.** `restoreDocument` (in `cold-backup-restore.ts`) is the shared core: duplicate-id checks, the all-or-nothing ID remap, repairs, warnings, one transaction. The v1 file reader (`restoreColdBackup`) and the new v2 folder reader (`restoreColdBackupFolder`, `cold-backup-v2-restore.ts`) both feed it.
- **Verify and restore accept both formats** (`verifyColdBackupPath`; `restore:cold`, `verify:cold`, the import dialog, `POST /api/import/cold-backup-folder`).
- **Overrides.** A `structure` problem (missing or extra file, bad record, symlink, wrong version) always refuses with `INVALID_BACKUP` (or `UNSUPPORTED_FORMAT_VERSION`). Only `checksum` problems (a changed file in an otherwise complete backup) ask: UI "Import anyway", CLI `--ignore-checksum`, API `ignoreChecksum`.

## Changed files

Server (changed): `services/cold-backup-restore.ts` (core split, images staged one at a time), `services/cold-backup.ts` (async v2 `exportBook`/`exportAll`/`runAutoDaily`/`verifyLast`, `verifyColdBackupPath`, unified retention, deprecated `exportBookV1`), `services/cold-backup-v2-reader.ts` and `cold-backup-v2-verify.ts` (an error `code` for a newer format version), `routes/cold-backup.ts` (awaits, new folder-import route), `index.ts` (awaits the daily backup), `scripts/cold-backup.ts`, `restore-cold.ts`, `verify-cold.ts`.
Server (new): `services/cold-backup-v2-restore.ts`.
Shared: `schemas/cold-backup-settings.ts` (export result is `{ folder, bytes, files, … }`; `importFolderBodySchema`).
Client: `api/cold-backup.ts`, `features/settings/ImportDialog.tsx` (folder mode first, older single-file mode second), `ExportDialog.tsx` (shows the folder), `i18n/messages/settings.ts` and `common.ts` (en and zh-CN).
Tests: new `cold-backup-v2-restore.test.ts` (10), `cold-backup-v2-service.test.ts` (14); changed `cold-backup.test.ts`, `auto-cold-backup.test.ts`, `locale.test.ts`, `scripts/cli.test.ts`, `tests/e2e/cold-backup.spec.ts`.
Docs: PRD §11.1/11.4/11.5 (COLD-02/03/04/07/08, IMG-14), ARCHITECTURE §6, §10.2 (restore of a v2 folder, retention), the CLI table and the `config.json` example, DEVELOPER_ARCHITECTURE §4.4 (text and diagram), COLD_BACKUP_FORMAT §9 status, USER_GUIDE (backup, restore), plan status.

## Decisions and findings

- **Memory in restore.** Text rows are held in memory as in v1; images are read, hashed and written **one at a time**. An image over the 20 MB upload limit (`MAX_IMAGE_BYTES`) is skipped with a warning (the app can never have produced one). A v1 file is unchanged: its images are decoded one at a time too, but the file is still read whole.
- **The folder is read twice** (verification, then restore). The restore re-checks each image's size (`describe`) and recomputes its hash, so a change between the two reads is not trusted blindly.
- **Failure cleanup now covers more.** Assets are staged first, so the single `try` of `restoreDocument` removes staged files if anything after that throws (before, only the transaction was covered).
- **v1 writer kept** (plan D3) as `ColdBackupService.exportBookV1`, deprecated. It lets the 1,000+ lines of v1 restore tests (codex, maps, foreshadows, anchors, images) keep running against real v1 files; they only changed `exportBook` to `exportBookV1`. The v1 retention test also still covers the shared retention function.
- **Retention** (`applyRetention`): v1 files (with `.sha256`) and v2 folders count together; a v2 folder counts only if it holds a regular `manifest.json`; unknown names, `.…partial-…` folders, folders without a manifest and symbolic links are never touched. A retention failure is a **warning on the finished export** (before, in v1, it would have removed the new backup).
- **Error codes.** An unreadable image during restore is `RESTORE_STAGING_FAILED` (with the detail). `CHECKSUM_MISMATCH` text is now generic ("The backup does not match its checksum…") in both languages because it also applies to folders.
- **API shape change.** `result.file`, `checksumFile`, `sha256` are gone from the export result (`folder`, `files` instead); `verify` results keep the `file` key but it can be a folder. `exportBook`, `exportAll`, `verifyLast` and `runAutoDaily` are now async (every caller updated).
- **Import-folder route** reads an absolute path the user typed, as the file picker pattern does. It never writes there; a symlink root, a non-folder and anything that is not a backup are refused before anything is read further. Host/Origin checks apply as for every route.
- **Import cycle.** `cold-backup.ts` imports `exportBookV2`, and `cold-backup-v2-export.ts` imports four helpers from `cold-backup.ts` (`readAppVersion`, `parseJsonObject`, `findBookFolder`, `recordColdBackupLast`). They are all function declarations used at run time, so it works under tsx, vitest and tsc. Moving the four helpers to a small module would remove it; I left that for you to decide.
- **Still open from group B:** the ARCHITECTURE DISP-02 sentence says a replaced background image is deleted; no code does that.
- **Not touched:** ROADMAP, hot backups, the v1 reader and verifier.

## Tests added or changed (temporary data dirs only)

- `cold-backup-v2-restore.test.ts`: round trip of every entity into an empty data dir for the v1 fixture (default and tiny limits) and the enlarged source (tiny limits): the rebuilt book equals the source document and the image files have the same bytes; a collision regenerates every id and leaves the original book unchanged; the same result as restoring the v1 file; a failed restore (a trigger that fails the map insert after the rest went in) leaves the rows and image files unchanged; a changed file asks and then restores with a warning; a missing file, an unlisted file, a bad record and a symlink are refused even with the override; a newer format version has its own code; a v1 path, a symlinked folder, an empty folder and a missing path are refused.
- `cold-backup-v2-service.test.ts`: export through the API and the service, export-all (a failing book does not stop the others), snapshots default; retention (never by default, newest N across v1 and v2 with unknown, partial, manifest-less and symlinked entries left alone, v1 replaced by v2, nothing deleted when the export fails); verify of either format and of a changed file; folder import (restore, locale, checksum prompt and override, relative/missing/file/non-backup refusals).
- `scripts/cli.test.ts`: a v2 export, verify and restore round trip, a changed file (verify fails, restore needs `--ignore-checksum`), a v1 file via the CLI, a folder that is not a backup.
- `tests/e2e/cold-backup.spec.ts` (6): export checks the v2 folder (and runs `shasum -a 256 -c SHA256SUMS`), "Verify latest backups" with a changed file, a missing folder, folder import with "Import anyway", a folder that is not a backup, and an older v1 file with a bad sidecar.

## Checks run (temporary `NOVEL_DATA_DIR`)

- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm test`: 71 files, **1,223 passed, 1 skipped** (the opt-in 320 MB test).
- `npm run test:e2e`: **93 passed** (2.7 min; ports 4419/5174 were free).
- `prettier --check`: one warning, `src/client/i18n/messages/common.ts`, which was already unformatted before this change (I did not reformat it, to keep the diff small).
- Not run: the opt-in slow test again; no real-data directory or real backup folder was touched.

## Remaining work and risks

- **No E2E for the daily backup**: it runs at server start, so it is covered by `auto-cold-backup.test.ts` (which now checks v2 folders) rather than by a browser test.
- **Screenshot** `docs/images/user-guide/17-restore-book.jpg`: recaptured in the review follow-up (see below).
- A backup interrupted by quitting the app leaves a hidden `.…partial-…` folder in the book folder; nothing removes it automatically (by design).
- A very large restore holds all text rows (and all snapshots) in memory, as v1 did.
- ROADMAP M12 still needs the user's acceptance; nothing is ticked.

## Uncommitted files and ownership

All files above are uncommitted and owned by this task; nothing else in the tree was modified.
Required trailer when committing: `Co-authored-by: Claude <noreply@anthropic.com>`.
Suggested subject: `M12: restore, verify and import for v2 folders; v2 writer for manual, export-all and daily backups (COLD-12..16, COLD-02/03/04/07/08, IMG-14)`.

## Review follow-up (Claude Code, Opus 5.5)

The group C code (commit `aa9ec5c`, by Sonnet 5.5) was reviewed. These findings were fixed. The four restore regression tests fail on the committed code and pass now.

1. **A structure problem could hide behind the issue cap.** The verifier stopped recording problems after 25, of any kind. With 25 changed files listed first, a structure problem was dropped, and an overridden restore went ahead (proven with 30 changed files plus an unlisted `snapshots.jsonl`). The cap now always keeps the first structure problem. Test: `cold-backup-v2-restore.test.ts` ("behind more than 25 changed files").
2. **"Import anyway" could apply to a backup nobody was warned about.** After a mismatch, editing the path (or the file) kept the override button, so a different backup was restored with the override. Any change of path, file, checksum file, picked folder or mode now clears the last result. The single-file mode had the same gap before group C. Test: an E2E step in the folder-import test.
3. **Files changed between the verification and the restore read were trusted.** `FolderReader.expectHashes` makes the second read hash every physical file against `SHA256SUMS` as it reads it. Without the override a change is `409 CHECKSUM_MISMATCH`; with it, a warning. A changed image during staging also stops the restore, and the staged files are removed. The reader raises its own `checksum` error (an `ApiError` thrown inside `text()` had been turned into "not valid UTF-8"). Tests: text file and image changed after verification.
4. **Images over 20 MB were skipped on a folder restore but not on a v1 restore.** The skip is gone; both formats restore any image, one at a time. Test: a 21 MB image round trip.
5. **Retention caveat documented** (ARCHITECTURE §10.2): a folder counts as complete on the strength of its `manifest.json`.
6. **Picker prompt** is now the neutral "Choose a folder", since it also picks a backup to import.
7. **Test tidy-up** in the retention test (a pointless ternary and a `void i` loop).

Checks after the follow-up are listed in the commit report.

### Open items closed afterwards

8. **ARCHITECTURE DISP-02 sentence was wrong.** It said a replaced or removed background image is deleted; the code keeps the file (IMG-07), as `display.test.ts` already checks. The sentence now says so.
9. **Outdated screenshot.** `17-restore-book.jpg` was recaptured from the current dialog (Backup folder mode, made-up book, temporary data directory) with a throwaway Playwright spec that was then deleted. The "older form" note in the user guide is gone.
10. **Import cycle** between `cold-backup.ts` and `cold-backup-v2-export.ts`. `ColdBackupContext`, `readAppVersion`, `parseJsonObject`, `findBookFolder` and `recordColdBackupLast` moved to `services/cold-backup-common.ts`, which both import. No behavior change. Test: "module structure" in `cold-backup-v2-service.test.ts`.
