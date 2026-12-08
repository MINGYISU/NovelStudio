# Handoff: M12 group A (cold backup v2: format and compatibility)

Task / requirement IDs: M12 group A: COLD-12, COLD-14 (format), COLD-15 (dispatch); preserves COLD-01..11, IMG-14, IMP-01, EXP-02. Plan: [m12-plan.md](./m12-plan.md).
Contributing tool(s): Claude Code (Sonnet 5.5).
Branch / worktree: `claude/m12-cold-backup-v2`; /Users/mingyisu/Developer/NovelStudio.
Base commit: 4b4b130 (the plan). Group A is **uncommitted** (see below).
Status: ready for review. Groups B and C are not started; no roadmap box is ticked.

## Changed files and behavior

No app behavior changed: the app still writes and reads v1. Everything new is pure format code, fixtures and docs.

- `docs/COLD_BACKUP_FORMAT.md`: §9 replaced by the frozen v2 specification (9.1 limits … 9.12 recovery recipes). §1–8 (v1) unchanged apart from a note at the top saying which sections are which version.
- `docs/ARCHITECTURE.md` §17: one line saying the layout is frozen.
- `src/shared/cold-backup-v2-paths.ts` (new): limits (64 MiB / 8 MiB / 5,000), folder and path builders, part rules, `parsePhysicalPath` (accepts only paths the format defines), inventory line helpers and paging, `COLD_BACKUP_V2_README`.
- `src/shared/cold-backup-v2-records.ts` (new): `splitRecord` (side files and `$cont` continuation records), `readRecords`, `resolveMarkers`, `JsonlLineReader` (streams bytes across part boundaries).
- `src/shared/schemas/cold-backup-v2.ts` (new): Zod schemas for manifest, index pages, `section.json`, `map.json`, JSONL records; tree-depth and folder-name checks.
- `src/shared/cold-backup-version.ts` (new): `dispatchColdBackupVersion` (v1 / v2 / refuse before any change).
- `src/shared/error-codes.ts`, `src/client/i18n/messages/common.ts`: `COLD_BACKUP_INCOMPLETE`, `COLD_BACKUP_WRITE_FAILED`, with English and Chinese messages.
- `src/server/services/cold-backup.ts`: `buildColdBackup` and `ColdBackupService.writeBook` marked `@deprecated` (not removed).
- `tests/fixtures/cold-backup-v1/`: a real v1 export captured with the v1 exporter **before** any other change (A0). Made-up text only. Never regenerate it.
- `tests/fixtures/cold-backup-v2/ordinary/` and `split/` (+ `split/source.json`): golden folders. `ordinary` uses default limits; `split` uses 4 KiB files, 1 KiB records and 2 entries per page, and exercises every oversize rule.
- Tests (new): `cold-backup-v1-fixture.test.ts`, `cold-backup-v2-fixtures.test.ts` (a reference reader that rebuilds a v1-shaped document from each folder), `cold-backup-v2-paths.test.ts`, `cold-backup-v2-records.test.ts`, `schemas/cold-backup-v2.test.ts`, `cold-backup-version.test.ts`.

## Decisions made while freezing the format (all in §9)

- **No record stores a path.** Every path is built from a number, an asset id or a fixed name, so path traversal cannot be expressed. Sizes appear as `FileInfo { bytes, parts }`.
- **`text.txt` is the plain text plus exactly one `\n`** (the reader strips it), so `cat manuscript/*/text.txt*` keeps sections apart. The `*` also joins split text files.
- **Index pages are `index.json`, `index-0002.json`, …** (same for `SHA256SUMS`, `SHA256SUMS-0002`). Because `index-0002.json` sorts before `index.json`, the recipes use `jq -s` and `sort_by(.page)`. Recipes were run in zsh against both fixtures.
- **Warnings are `warnings.jsonl`**, not an array in the manifest, so the manifest stays fixed in size.
- Side-file threshold: strings over `maxRecordBytes / 8` (1 MiB by default), applied only to a record that does not fit. Objects whose only key is `$blob` or `$cont` are escaped as `{"$blob":{"literal":…}}`.
- Maps keep `nodes.jsonl` and `edges.jsonl` as agreed, although the app's own limits (500 nodes) would also have fit in one pretty file.
- Two error codes only. An unsafe path stays `INVALID_BACKUP` with detail.

## Checks run and results (temporary `NOVEL_DATA_DIR`)

- `npm run typecheck`: passed.
- `npm run lint`: passed (after replacing `any` in the schema test with path-based mutations).
- `npm test`: 64 files, **1,055 tests passed** (the previous handoff, `2026-12-05-m12-m13-planning.md`, reported 879).
- `npm run test:e2e`: **90 passed** (2.6 min; ports 4419/5174 were free beforehand).
- Not run: nothing skipped. Manual acceptance of M12 is not due until Group C.

## Fixture generator (not committed)

The golden folders were produced by a separate plain-Node script that does **not** import the project helpers, so the tests compare two independent implementations. It lives only in the session scratchpad. The fixtures are golden: if the format must change, change §9, bump `formatVersion` as §8 requires and hand-review any regeneration. While building them the independent reader caught a bug in the generator (a file listed twice in the inventory) and two format problems (sections run together without a trailing newline; shell globs in zsh), all fixed before freezing.

## Uncommitted files and ownership

All Group A files above are uncommitted and owned by this task. Nothing else in the tree was modified.
Required trailer when committing: `Co-authored-by: Claude <noreply@anthropic.com>`.
Suggested subject: `M12: freeze the v2 folder cold backup format with pure helpers and golden fixtures (COLD-12, COLD-14, COLD-15)`.

## Remaining work and risks (for Groups B and C)

- **Wide objects.** `splitRecord` throws `RecordTooLargeError` for a record that is over the limit but has neither a long string nor an array with two elements (for example one object with thousands of keys). No app record can look like that (arrays and strings carry all growth), but the writer must turn that error into a clear internal failure, not a user-visible size failure, and a test should pin it.
- **Bounded pretty files.** §9.3 says `section.json`, `map.json`, `book.json` and index pages are bounded by the app's own limits (titles, synopsis, description, node counts). The writer must assert each stays within `maxFileBytes` and treat a violation as an internal error.
- **Group B** per plan: a dedicated read-only SQLite connection holding one WAL snapshot across async writes; an in-process lock blocking every asset-file deletion (book purge, cover, header or background replacement) during an export; partial-folder publication with fault injection at every stage; one shared verifier (also for `verify:cold`/restore) that also checks inventory completeness, paths, symlinks and the manifest's `stats`.
- **Group C** per plan: one restore pipeline for v1 and v2 (two passes: IDs and collisions, then insert), folder import with path policy, CLI v2 with `--ignore-checksum` style flag, mixed v1/v2 retention.
- `COLD_BACKUP_FORMAT` §10 (M13 note extension) still describes notes as additive v2 collections; revisit when M13 starts.
