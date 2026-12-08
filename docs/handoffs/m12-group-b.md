# Handoff: M12 group B (cold backup v2: safe export and verification)

Task / requirement IDs: M12 group B: COLD-12 (writer), COLD-13 (consistent, safe, verified), COLD-15 (verifier), IMG-14 (no aggregate limit on the v2 path); preserves COLD-01..11, IMP-01, EXP-02. Plan: [m12-plan.md](./m12-plan.md); format: COLD_BACKUP_FORMAT §9; previous handoff: [m12-group-a.md](./m12-group-a.md).
Contributing tool(s): Claude Code (Sonnet 5.5).
Branch / worktree: `claude/m12-cold-backup-v2`; /Users/mingyisu/Developer/NovelStudio.
Base commit: 62b2c85 (group A and its review fixes). Group B is **uncommitted** (see below).
Status: ready for review. Group C is not started; no roadmap box is ticked.

## What it does and what it does not

`exportBookV2(ctx, bookId, baseDir, baseExists, options)` writes one book as a v2 folder and verifies it. **Nothing calls it yet**: the API, the CLI, the daily backup and the UI still write v1 (group C wires them in), so app behavior is unchanged apart from the two small items marked ★ below.

## Changed files and behavior

New, server:
- `src/server/db/snapshot-reader.ts`: second read-only connection that holds one WAL snapshot across async writes.
- `src/server/services/book-export-lock.ts`: in-process registry; `LibraryService.purge` ★ now refuses with `409 BOOK_EXPORT_RUNNING` while that book is being exported.
- `src/server/services/cold-backup-v2-files.ts`: `FolderWriter` / `LogicalWriter` (streams into parts of at most `maxFileBytes`, SHA-256 per physical file and for the whole logical file, `fsync` per file, a repeated logical path is an error), `JsonlWriter` (uses `splitRecord`; side files are written before the record), `FaultHook` stages for tests.
- `src/server/services/cold-backup-v2-export.ts`: the writer: snapshot read, bounded traversal, streaming, indexes last, manifest/inventory fixed point, directory flush, read-back verification, rename, parent flush, then `coldBackup.last`; cleanup of only its own folders; error mapping (`mapExportError`).
- `src/server/services/cold-backup-v2-reader.ts`: `FolderReader` (never follows a symlink; only format-defined paths; exact part checks; fresh buffers for the line reader; records one line at a time; remembers which files the structure accounted for). Group C restore will reuse it.
- `src/server/services/cold-backup-v2-verify.ts`: `verifyColdBackupV2(folder)` returns `{ ok, checksum, issues: {kind: 'structure'|'checksum', message}[], problems, stats }`.
- `src/server/repos/cold-backup.ts` (additions): `listNodeMetas`, `getNodeBody`, `listEntryIds`, `listMapIds`, `listThreadIds`, `listBookSnapshotIds`.

New, shared (pure): `src/shared/cold-backup-v2-index.ts` (`prettyJson`, `buildIndexPages`: paging by entry count and file size, built last page first because a page names the size of the next).

Changed existing code:
- `src/shared/cold-backup-v2-records.ts`: `readRecords` is now a thin wrapper over a new `RecordReader` (feed one line at a time, so an async stream can use it). Existing tests unchanged and passing.
- `src/server/services/cold-backup.ts`: `readAppVersion`, `parseJsonObject`, `findBookFolder` exported; `recordLast` extracted as `recordColdBackupLast` (the v1 method calls it). No behavior change.
- ★ `src/server/services/library.ts`: purge calls `assertBookNotExporting` first.
- ★ `src/shared/error-codes.ts`, `src/client/i18n/messages/common.ts`: new `BOOK_EXPORT_RUNNING` and `COLD_BACKUP_DISK_FULL` (both languages; the latter carries the system detail); the `COLD_BACKUP_WRITE_FAILED` text no longer says "disk is full".
- Docs: COLD_BACKUP_FORMAT §9 (status; image `bytes`/`sha256` are as exported; `.DS_Store` ignored; the two problem kinds; export blocks purge), ARCHITECTURE §10.2 (new "v2 folder export" block), DEVELOPER_ARCHITECTURE §4.4, plan status.

## Decisions and findings

- **Plan correction.** The plan expected several asset-deletion paths (purge, cover, header, background replacement). In the code the only one is `LibraryService.purge`; images are never replaced or removed one by one (`isAssetInUse`'s own comment says "nothing deletes images today"). So the lock guards that one site and documents the rule for any future deletion. ARCHITECTURE (DISP-02 line) still says a replaced background image is deleted; the code does not do that. I left that sentence alone; it is yours to confirm.
- **Hot backup / pending restore.** The snapshot connection is independent of `VACUUM INTO` on the main connection; a pending hot restore is applied at startup before any connection exists. The only cost is that the WAL cannot be reset past the snapshot while an export runs. Written down in the file comment and ARCHITECTURE.
- **Failure classes.** Only user-fixable causes (location, full disk `507 COLD_BACKUP_DISK_FULL`, other file-system errors `COLD_BACKUP_WRITE_FAILED`) are presented as such. An over-limit bounded file, a record with nothing to cut (`RecordTooLargeError`) or a repeated path is `BACKUP_INVALID` (internal), never a size message. Pinned by tests.
- **Warnings text** is v1's, verbatim (including the word "rawData" for a damaged map), as §9.6 says `warnings.jsonl` is v1's array.
- **Images** are exported as found: a file whose bytes no longer match the recorded checksum is included with a warning and the index holds the actual hash, so the folder is self-consistent; a missing file is a warning and left out (as v1); any other read error fails the export.
- **`.DS_Store`** is the one file the reader ignores (Finder adds it to a folder someone opens). This is a reader tolerance, not a format change.
- **Retention** for v2 folders and mixed v1/v2 is group C.

## Tests added (all temporary data dirs)

- `cold-backup-v2-export.test.ts` (42): golden byte equality with the independent oracle for the ordinary fixture; for the split fixture everything except the files affected by what restore changes in the source (a bulleted list the editor has no node for, occurrences sorted by creation time, a root key order); **read-back equals the v1 builder's document** for three databases and a book made through the app (Chinese text, images, header image, trash); publication names, `-2`/`-3`, leftover partial and unrelated folders untouched; fault injection at all ten stages (folder removed, earlier export and `coldBackup.last` unchanged, new folders removed); disk full; error mapping; over-limit bounded file; wide record; one consistent snapshot (a save and a rename made at the very first write do not enter the backup); 3 MiB and 9 MiB paragraphs under default limits; 5 MiB image with tiny limits (largest buffer ≤ 1 MiB); missing/changed image; no aggregate image limit; purge refused during an export and allowed after, also after a failed export; `cat SHA256SUMS* | shasum -a 256 -c` on real output (both limit sets). One opt-in test (`NOVELSTUDIO_SLOW_TESTS=1`): 320 MB of images, largest buffer ≤ 1 MiB (passes, about 2 s).
- `cold-backup-v2-verify.test.ts` (56): both golden folders; missing, gapped, swapped, truncated, part-0000, duplicate (whole and parts) and part-on-unsplit; changed bytes as `checksum` only; invalid JSON as both kinds; unlisted file, unknown name, missing listed file, deleted/extra/duplicated/self-listing checksum pages, no `SHA256SUMS`; `../` in the list; symlink file, symlink folder, symlinked root, not a folder; newer version, wrong format, version 1 number, bad limits, wrong counts, `snapshotsIncluded`, page count; trash stamps on the wrong section, wrong dir, depth jump, page number, image size/hash, whole-form with several records, missing newline, invalid UTF-8, bad record, missing side file.
- `cold-backup-v2-files.test.ts` (11), `shared/cold-backup-v2-index.test.ts` (8), `db/snapshot-reader.test.ts` (4).

## Checks run and results (temporary `NOVEL_DATA_DIR`)

- `npm run typecheck`: passed.
- `npm run lint`: passed (after replacing `any` in the verifier test by path-based edits).
- `npm test`: 69 files, **1,188 passed, 1 skipped** (the opt-in 320 MB test, which I ran separately and passed).
- `npm run test:e2e`: **90 passed** (2.6 min; ports 4419/5174 were free).
- Not run: nothing skipped. There is no UI or CLI to try by hand until group C.

## Uncommitted files and ownership

All group B files above are uncommitted and owned by this task; nothing else in the tree was modified.
Required trailer when committing: `Co-authored-by: Claude <noreply@anthropic.com>`.
Suggested subject: `M12: safe v2 folder export with snapshot read, verified publication and shared verifier (COLD-12, COLD-13, COLD-15)`.

## Remaining work and risks (group C and later)

- **Group C** per plan: one restore pipeline for v1 and v2 (reuse `FolderReader`, the record schemas and `contentFromRecords`; restore applies the cross-field rules the verifier already enforces), override rules driven by issue `kind`, folder import, CLI (`backup:cold`, `restore:cold`, `verify:cold`), wiring `exportBookV2` into manual export, export-all and the daily backup (reporting per book; `ExportV2Result` has no `file`/`sha256`, the settings schema will need a folder-shaped result), mixed v1/v2 retention, docs (PRD COLD-02/03/04/07/08 and IMG-14, USER_GUIDE, CLI help) and E2E.
- The verifier reads the whole folder twice (hash pass, structure pass) except images (hashed once). For a backup of many GB that doubles the read time; acceptable, but worth knowing when it becomes `verify:cold`.
- Index entries (not bodies) are kept in memory per collection; 100,000 sections would be about 15 MB.
- A leftover `.partial-…` folder after a crash is never removed (as specified); retention in group C must keep ignoring it.

## Review follow-up (Claude Code, Opus 5.5)

The group B code (commit `bee3d6d`, by Sonnet 5.5) was reviewed. These 7 findings were fixed, each with a regression test. 8 of the 9 new tests fail on the old code. The ninth (symlinked manifest) was already caught later in the walk; it now pins the earlier and clearer message.

1. **Keys dropped by Zod.** `checked()` returned `schema.parse`'s rebuilt copy, which silently drops a top-level `__proto__` key in blocks, snapshot content and book settings. v1 keeps the key. `checked()` now returns the original value once validation succeeds.
2. **Clean-up could hide the error.** If removing the partial folder threw, that error replaced the original one. The clean-up is now best effort, and the original error is the one thrown.
3. **Created folders were not durable.** The parents of the backup and book folders that the export created are now flushed, as well as the book folder.
4. **Snapshot held during read-back.** The read-only snapshot was held through the verifier's read-back, which blocks a full WAL checkpoint for the whole verify. It is now closed after the last read. The schema version is read before it closes.
5. **Duplicate ids missed.** The verifier missed ids repeated between the manuscript and the trash, and ids differing only in letter case (images share one file on a case-insensitive disk). Ids are now unique across both, compared case-insensitively.
6. **Unreadable image reported as a write failure.** An image that the data folder could not read was reported as a write failure to the backup disk. It is now `EXPORT_FAILED`, naming the image and the data folder.
7. **Manifest checked late.** `FolderReader.open` walked the whole folder before looking for `manifest.json`, so a folder without one reported unrelated walk errors. It now checks the manifest first: missing, a symbolic link, or not a regular file.

Docs: ARCHITECTURE §10.2 "v2 folder export" covers items 1, 2, 3, 4 and 6.

Checks after the follow-up (temporary `NOVEL_DATA_DIR`):
- typecheck: passed.
- lint: passed.
- `npm test`: 69 files, **1,197 passed, 1 skipped**.
- `npm run test:e2e`: **90 passed**.

Still open for the user: ARCHITECTURE's DISP-02 says a replaced background image is deleted, but no code deletes it (only purge deletes asset files). Either the doc or the code needs to change; this was not touched here.
