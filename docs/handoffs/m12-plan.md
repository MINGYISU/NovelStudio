# M12 plan: cold backup folder format (v2)

Agreed plan for implementing ROADMAP M12 (COLD-12..16; preserves COLD-01..11, IMG-14 upload limits, IMP-01, EXP-02). It refines ROADMAP M12 and COLD_BACKUP_FORMAT §9 with decisions the user made on 2026-12-07; where this plan is more specific, follow it. If it conflicts with PRD/ARCHITECTURE/ROADMAP, stop and ask.

Task / requirement IDs: M12, COLD-12..16.
Contributing tool(s): Claude Code (plan drafted in a Sonnet 5.5 session, reviewed and revised in an Opus 5.5 session; decisions by the user).
Branch / worktree: `claude/m12-cold-backup-v2`, created from `706afc9`; /Users/mingyisu/Developer/NovelStudio.
Status: plan approved. Group A done and reviewed (commits e80c999, 62b2c85). Group B done and reviewed (commits bee3d6d, 100ddee), see [m12-group-b.md](./m12-group-b.md). Group C done and reviewed (commits aa9ec5c, d7c097b, c6e9f2f), see [m12-group-c.md](./m12-group-c.md). Whole milestone handed to Codex for review: [m12-review.md](./m12-review.md).
Plan correction found in group B: the only code that deletes asset files is `LibraryService.purge` (images are never replaced or removed one by one), so the asset lock guards that one site and documents the rule for any future deletion.

## Decisions

| # | Decision |
|---|---|
| D1 | **Layout: Option B (hybrid).** Pretty-printed JSON only for files bounded by schema; per-section `section.json` + `text.txt` + `content.jsonl`; JSONL for collections that can grow; images as ordinary files. |
| D2 | **No new dependency.** JSONL is read line by line with `node:readline` + `JSON.parse` per record, streaming across part boundaries. Text and image parts are rebuilt by byte concatenation. |
| D3 | **v1 writer stays, marked `@deprecated`.** New exports use v2. Do not delete the v1 writer in M12. The v1 reader and verifier stay forever. |
| D4 | **Maximum JSONL record size: 8 MiB** (8,388,608 encoded bytes), a constant tests can lower. Physical file limit: 64 MiB (67,108,864 bytes), also lowerable in tests. |
| D5 | **Size never fails an export.** The user cannot do anything about a large map, field or paragraph, so anything over a limit is split by the rules below. An export may fail only for causes the user can act on: location unavailable or invalid, disk full, permissions, I/O errors. |
| D6 | **Work group by group.** Finish Group A, hand off, get user review, then Groups B and C (possibly in later sessions). |

## Target layout (to be frozen with exact field names in COLD_BACKUP_FORMAT §9)

```
<book folder>/<ts>__<slug>.novelstudio/
├─ README.txt                 recovery instructions (plain text)
├─ manifest.json              pretty; small: format, formatVersion 2, exportedAt, app, stats,
│                             warnings, snapshotsIncluded, index roots, SHA256SUMS page list
├─ book.json                  pretty; metadata + settings
├─ manuscript/
│  ├─ index.json              reading order: depth, id, kind, displayTitle, folder (paged when long)
│  └─ NNNN__<id8>/
│     ├─ section.json         pretty; id, kind, title, numbered, status, synopsis, headerAssetId, rev, timestamps
│     ├─ text.txt             the readable text
│     └─ content.jsonl        one top-level block (paragraph, heading, quote, image…) per line
├─ trash/                     same shape; section.json adds deletedAt, originalParentId
├─ codex/  categories.jsonl, entries.jsonl
├─ maps/<id>/  map.json (pretty: id, title, template, position, viewport, timestamps),
│              nodes.jsonl, edges.jsonl, raw.txt (only when v1 would carry rawData)
├─ foreshadows.jsonl          threads with occurrences (oversize rules apply)
├─ snapshots/…jsonl           only when snapshots are included
├─ images/
│  ├─ index.json              id, original fileName, mime, bytes, sha256, path (paged when long)
│  └─ <uuid>.<ext>            ext from MIME; directly openable
└─ SHA256SUMS                 `shasum -a 256 -c` format, paths relative to the export root
```

- The tree is a flat reading-order list with `depth`; zero-padded folder numbers make `cat manuscript/*/text.txt` read in order. Paths never contain titles or original file names.
- `NNNN` width grows with the section count so names keep sorting (freeze the rule in §9).

## Oversize rules (D5)

1. **Any physical file over 64 MiB** is cut into exact byte slices `<name>.part-0001`, `.part-0002`, … listed in order in the index or manifest. `cat <name>.part-* > <name>` rebuilds it. This covers `text.txt`, images, `raw.txt`, JSONL files, index pages and SHA256SUMS pages. A slice may split a UTF-8 character or a JSONL record; readers stream across parts.
2. **A JSONL record over 8 MiB because of one long string** (a huge codex field value, a huge text node, a map node label, a foreshadow note…): the string moves to a side text file and the record holds a reference to it (exact reference shape frozen in §9). Side files follow rule 1.
3. **A JSONL record over 8 MiB because of structure** (a block with a huge `content` array, a huge occurrence list): the array continues in consecutive continuation records (exact shape frozen in §9). Readers append them in order.
4. **Pretty JSON files** are used only where size is bounded by schema (`manifest.json`, `book.json`, `section.json`, `map.json`) or paged (`index.json`, SHA256SUMS). Anything that can grow without bound is JSONL, so rules 2 and 3 always apply.
5. **Memory bound.** No reader or writer may build a string larger than the largest single value the app already stores (for example one section's `content` or a map's `rawData` text column) plus one 8 MiB record. Never join the whole backup or a whole logical file into one string.

## Group A: format and compatibility (next)

- **A0. Capture a v1 fixture first**, before any other code change. Use the current exporter on a made-up book covering manuscript, trash, Codex, a map with `rawData`, foreshadows with anchors, images in text and as a header image, and snapshots. Store it under `tests/fixtures/cold-backup-v1/` (COLD_BACKUP_FORMAT §8).
- **A1. Freeze COLD_BACKUP_FORMAT §9.** Include exact field names and JSON examples for every file above; part naming and ordering; index and SHA256SUMS paging; the oversize rules with exact reference and continuation shapes; the new `README.txt` text; and recipes for `shasum -a 256 -c`, rebuilding a split file, extracting the manuscript, and listing and opening images. Keep v1 §1–8 unchanged.
- **A2. Pure code in `src/shared/`.**
  - `schemas/cold-backup-v2.ts`: Zod schemas for the manifest, index pages, `section.json`, block, map, codex and foreshadow records, the images index, side-file references and continuation records.
  - `cold-backup-v2-paths.ts`: path validation (no `..`, no absolute paths, only frozen name patterns), part splitting and naming, and constants.
  - Version dispatch: a file goes to the v1 reader; a folder with `manifest.json` `formatVersion: 2` goes to the v2 reader; any other version is refused before anything changes.
  - New error codes with `en` and `zh-CN` entries.
- **A3. Deprecation marker (D3).** Add `/** @deprecated M12: superseded by the v2 folder writer; kept for fixtures and comparison. */` on the v1 export functions in `src/server/services/cold-backup.ts`. The current ESLint config has no deprecated-usage rule, so nothing breaks.
- **A4. Golden v2 fixtures** under `tests/fixtures/cold-backup-v2/`, made-up text only:
  - an ordinary folder;
  - forced splits with lowered limits: a multibyte character across a part boundary; a split image; a split JSONL file with a record crossing parts;
  - a long string moved to a side file;
  - continuation records;
  - a paged `index.json` and a paged SHA256SUMS.
- **A5. Docs.** COLD_BACKUP_FORMAT §9, and a line in ARCHITECTURE §17 saying the layout is frozen. PRD, USER_GUIDE and ARCHITECTURE §10.2 change when the code ships (Groups B and C).
- **Tests (unit):**
  - the schemas accept every golden fixture and reject mutated copies;
  - path validation rejects traversal, absolute paths, unexpected names and duplicate or out-of-order parts;
  - streaming reassembly matches the original bytes, including the multibyte boundary;
  - side-file and continuation records rebuild the original values;
  - version dispatch (v1, v2, unknown);
  - the v1 fixture still validates and restores through the existing reader.
- **Exit:** typecheck, lint and unit tests pass; §9 is frozen; handoff; user review.

## Group B: safe export and verification

- **Consistent read.** Use a dedicated read-only SQLite connection that holds one WAL snapshot across the async file writes. better-sqlite3's `db.transaction()` is synchronous and cannot wait on writes. Document how this interacts with hot backups and with a pending hot restore.
- **Bounded traversal.** Repositories page through records and stream output with backpressure. Never build a whole-book object or string.
- **Asset lock.** While an export runs, an in-process registry blocks every asset-file deletion for that book: book purge, cover replacement, header replacement, and any other path that deletes once `isAssetInUse` is false.
- **Publishing:**
  1. write into a uniquely named temporary sibling folder and flush each file;
  2. validate schemas, references and counts;
  3. re-read and hash every part;
  4. rename to an unused final name and flush the parent folder;
  5. only then update `coldBackup.last`.
- **On failure**, remove only this export's own temporary folder. Leftover temporary folders never count as backups and are never removed automatically.
- **Shared verifier** for export read-back, `verify:cold` and restore. It detects missing, repeated, out-of-order and altered parts; incomplete SHA256SUMS coverage; symlinks; and paths that escape the export folder.
- **Size rules.** v2 has no aggregate image limit and no 200 MB warning; image upload limits stay. Full-disk and per-file errors get messages in both languages.
- **Tests:**
  - fault injection at every publishing stage;
  - verifier detection cases;
  - `shasum -a 256 -c` on real output;
  - an export during a purge or header replacement loses no files;
  - an opt-in or slow-tagged test with more than 300 MB of images that proves bounded buffering by recording the largest buffer size (not process memory);
  - routine tests use lowered limits.

## Group C: restore, UI and lifecycle

- **One restore pipeline.** The v1 and v2 readers produce the same entity stream, which feeds one shared ID-remap and insert path. Reuse the existing remap logic; do not duplicate it.
  - Pass 1 collects every ID and detects collisions.
  - Pass 2 stages assets and inserts everything in one transaction.
  - On failure, roll back the rows and remove only newly staged files.
- **Checksum mismatch** on otherwise complete, readable data: the UI asks before continuing; the CLI requires an explicit flag. Missing parts, unsafe paths, unknown versions and unparseable structure can never be overridden.
- **Folder import.** Use a validated local path via the existing path/picker pattern; refuse symlinks; keep the Host/Origin checks. The v1 file upload stays.
- **CLI.** `backup:cold` writes v2; `restore:cold` and `verify:cold` accept a v1 file or a v2 folder.
- **Shared writer.** Manual export, export-all and the daily backup use the v2 writer and report each book's outcome.
- **Retention** stays off by default. It counts completed v1 and v2 exports together, runs only after a successful export, and never touches unknown, incomplete or symlinked items.
- **Docs:** PRD COLD-02/03/04/07/08 and IMG-14, ARCHITECTURE §10.2 and §6, USER_GUIDE, CLI help.
- **Tests:**
  - round trips in an empty data dir and with colliding IDs, covering every entity including snapshots;
  - a failed restore leaves the set of books unchanged;
  - override rules;
  - mixed v1/v2 retention leaves unrelated files intact;
  - E2E, serialized on ports 4419 and 5174: export, folder import, verify, restore and the daily backup.

## Rules for every group

- Temporary data only. Never touch `~/Library/Application Support/NovelStudio/` or any real cold backup folder.
- The user decides when to commit. Each group ends with a handoff (template in `docs/AGENT_WORKFLOW.md`). Nothing in ROADMAP is ticked until the user accepts it.
- Required trailer: `Co-authored-by: Claude <noreply@anthropic.com>` (AGENTS.md), plus any other tool that contributes.
