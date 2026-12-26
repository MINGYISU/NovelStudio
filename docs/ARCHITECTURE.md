# NovelStudio — Architecture

Companion to [PRD.md](./PRD.md). This document fixes the technical decisions so an AI coding agent does not have to guess. Change it deliberately, not as a side effect.

For a phased walkthrough of the implemented system, with component charts, a source map, and detailed runtime flows, see [DEVELOPER_ARCHITECTURE.md](./DEVELOPER_ARCHITECTURE.md).

---

## 1. Overview

```
┌──────────────── Browser (Chrome / Edge / Safari) ────────────────┐
│  React + TypeScript UI (Vite build)                               │
│  Tiptap editor · react-arborist tree · React Flow maps            │
└──────────────────────────────┬────────────────────────────────────┘
                               │ JSON over HTTP, 127.0.0.1 only
┌──────────────────────────────▼────────────────────────────────────┐
│  Node.js + Fastify server (single process, single port)           │
│  REST API · validation (Zod) · backups · static files             │
└──────────────────────────────┬────────────────────────────────────┘
                               │ better-sqlite3 (synchronous)
┌──────────────────────────────▼────────────────────────────────────┐
│  Data directory  ~/Library/Application Support/NovelStudio/       │
│  novelstudio.db · assets/ · backups/ · config.json                │
└───────────────────────────────────────────────────────────────────┘
          │ manual / scheduled export
          ▼
   Cold backup folder (user-chosen, e.g. external drive / iCloud Drive)
   <book>/<timestamp>__<title>.novelstudio/  (folder, with SHA256SUMS)
```

Why a server instead of browser-only storage: browser storage (IndexedDB/localStorage) is tied to the exact origin (`localhost:5173` ≠ `localhost:4317`), can be wiped by "clear site data", and cannot write files to a chosen folder. A tiny local server writes real files, which makes backups and cold backups trivial.

---

## 2. Technology choices

| Concern | Choice | Notes |
|---|---|---|
| Runtime | Node.js 24 LTS or newer (`.nvmrc` = 26) | Native TypeScript stripping is **not** relied on; use `tsx` for dev/scripts. |
| Language | TypeScript, `strict: true` | No `any` except at validated boundaries. |
| Frontend build | Vite (+ `@vitejs/plugin-react`) | Dev server (5173) proxies `/api` and `/assets` to Fastify (4318) with `changeOrigin`. The production build puts its own files under `/static/` so `/assets/` stays free for book images. |
| UI | React | Function components + hooks. |
| Routing | React Router | Routes in §6. |
| Server state | TanStack Query | Caching, optimistic updates, retries. |
| UI state | Zustand | Selection, panel visibility, editor status. |
| Styling | CSS Modules + CSS custom properties | Themes = variable sets. No CSS framework. |
| UI primitives | Radix UI (dialog, dropdown-menu, context-menu, popover, tooltip) | Accessible menus/dialogs without building them. |
| Icons | lucide-react | |
| Tree sidebar | **react-arborist** (+ its peers `react-dnd`, `react-dnd-html5-backend`) | Nested DnD, folding, inline rename, keyboard nav, virtualization. |
| Editor | **Tiptap** (free extensions only): StarterKit, Underline, Highlight (multicolor), TextAlign, CharacterCount, Placeholder | Custom mark `foreshadowAnchor` in M7b; custom node `image` in M11 (own node with a React node view; **no** new dependency, `@tiptap/extension-image` is not used). No Tiptap Pro / paid extensions. |
| Story maps | **@xyflow/react** (React Flow) + **@dagrejs/dagre** for auto-layout | |
| Validation | **Zod** in `src/shared/schemas` | Same schemas on client and server. |
| Interface language (M10) | Typed dictionaries in `src/client/i18n/` + the browser's `Intl` | The compiler catches missing keys. See §16 (M10, extended to six languages in §16.1). |
| Server | **Fastify** + `@fastify/static` + `@fastify/multipart` | |
| Database | SQLite via **better-sqlite3** | WAL mode, foreign keys on. `node:sqlite` is still a release candidate (stability 1.2) — revisit later; all DB access goes through `src/server/db/` so the driver is swappable. |
| IDs | `crypto.randomUUID()` | No ID library. |
| Unit/integration tests | Vitest (+ Fastify `inject` for API tests) | |
| E2E tests | Playwright (from M3) | Drag-and-drop and autosave flows. |
| Lint/format | ESLint (flat config, typescript-eslint, react-hooks, `@eslint/js`, `globals`) + Prettier | Docs are excluded from Prettier (`.prettierignore`). |
| Tooling | TypeScript **6.0.x** (typescript-eslint does not yet support 7), `concurrently` (runs server + Vite in `dev`), `@types/*` for node, react, react-dom, better-sqlite3 | Pinned to exact versions in `package.json`. |

**Dependency policy:** exact versions (`.npmrc` has `save-exact=true`). No dependency is added without being listed here first (see [AGENTS.md](../AGENTS.md)).

---

## 3. Repository layout

```
NovelStudio/
├─ AGENTS.md                  rules for AI coding agents
├─ README.md
├─ docs/                      PRD, architecture, roadmap, cold backup format
├─ package.json               single package (no workspaces)
├─ tsconfig.json              + tsconfig.server.json / tsconfig.client.json as needed
├─ vite.config.ts
├─ index.html
├─ NovelStudio.command        double-click launcher (§15)
├─ public/                    PWA manifest and icons (§15)
├─ src/
│  ├─ shared/                 PURE TypeScript: no DOM, no Node APIs, fully unit-tested
│  │  ├─ types.ts
│  │  ├─ schemas/             Zod schemas (API bodies, settings, cold backup format, `locale.ts`)
│  │  ├─ tree.ts              buildTree, validateMove, applyMove, invariants
│  │  ├─ numbering.ts         computeDisplayTitles, number formatters (roman, cn, …)
│  │  ├─ wordcount.ts         CJK-aware counting
│  │  ├─ prosemirror-text.ts  rich content JSON → plain text; text-node replace
│  │  ├─ content-normalize.ts normalizeContent: blockquotes never nest (§8)
│  │  ├─ foreshadow.ts        analyzeForeshadows → warnings
│  │  ├─ import-split.ts      TXT/Markdown chapter detection
│  │  ├─ seed-text.ts         text the app creates for the user, in every interface language (§16)
│  │  ├─ error-codes.ts       every API error `code` (§16)
│  │  └─ manuscript-export.ts Markdown / plain text rendering of the manuscript
│  ├─ cli/                    command line: talks to the running server only (§17)
│  ├─ server/
│  │  ├─ index.ts             start server (bind 127.0.0.1)
│  │  ├─ app.ts               build Fastify instance (used by tests too)
│  │  ├─ config.ts            data dir resolution, config.json read/write
│  │  ├─ security.ts          Host/Origin checks
│  │  ├─ db/
│  │  │  ├─ connection.ts
│  │  │  ├─ migrate.ts
│  │  │  └─ migrations/       001_init.sql, 002_….sql  (forward-only)
│  │  ├─ repos/               one module per table group (SQL lives here only)
│  │  ├─ routes/              one module per resource
│  │  ├─ services/
│  │  │  ├─ hot-backup.ts
│  │  │  ├─ cold-backup.ts    export / verify / settings
│  │  │  ├─ cold-backup-restore.ts   restore
│  │  │  ├─ cold-backup-location.ts  folder policy checks
│  │  │  ├─ cold-backup-common.ts    context and helpers shared by the v1 and v2 writers
│  │  │  ├─ content.ts        read/save section text
│  │  │  ├─ search-replace.ts find & replace across a book (ED-09)
│  │  │  ├─ import-text.ts    TXT/Markdown import preview + commit (IMP-02)
│  │  │  ├─ export-manuscript.ts  Markdown / TXT export (EXP-01)
│  │  │  ├─ hot-backup-restore.ts list + staged restore of hot backups (HOT-02)
│  │  │  ├─ snapshots.ts
│  │  │  └─ assets.ts
│  │  └─ scripts/
│  │     ├─ seed-dev.ts       fill .data-dev with a sample novel
│  │     ├─ cold-backup.ts    CLI export
│  │     ├─ restore-cold.ts   CLI restore
│  │     └─ verify-cold.ts    CLI verify a backup file
│  └─ client/
│     ├─ main.tsx, App.tsx, routes.tsx
│     ├─ api/                 typed fetch wrappers + TanStack Query hooks
│     ├─ stores/              Zustand stores
│     ├─ i18n/                en.ts (keys), one file per other language, messages/<area>.ts, t() and formatters (§16)
│     ├─ components/          shared UI (Button, Dialog, Toast, SaveStatus…)
│     ├─ pages/
│     │  ├─ library/
│     │  └─ workspace/
│     ├─ features/
│     │  ├─ manuscript/       sidebar tree, section details
│     │  ├─ editor/           Tiptap setup, toolbar, autosave hook
│     │  ├─ maps/
│     │  ├─ foreshadow/
│     │  ├─ codex/
│     │  └─ settings/
│     └─ styles/              tokens.css, themes.css
└─ tests/
   ├─ e2e/                    Playwright specs
   └─ fixtures/               sample TXT/MD, sample cold backups, paste HTML (fake content only)
```

Unit tests sit next to the code they test: `tree.test.ts` beside `tree.ts`.

### npm scripts (planned; M0 creates `dev`, `build`, `start`, `test`, `typecheck`, `lint`, `format`, `seed:dev`; M3 adds `test:e2e` — the rest arrive with their milestones)

| Script | Purpose |
|---|---|
| `dev` | Fastify (watch, `tsx`, port 4318) + Vite dev server (5173, opens the browser). Uses `NODE_ENV=development` and `NOVEL_DATA_DIR=./.data-dev`. |
| `build` | Type-check and build client to `dist/client`, server to `dist/server`. |
| `start` | Run the built server on port 4317 with the **real** data dir; serves the built client. |
| `check:fast` | Local iteration only. Check tracked whitespace, format and lint changed JS/TS files, then run affected Vitest tests. Full validation remains mandatory before merge. |
| `test` | Vitest (unit + API). Every test uses a fresh temp data dir. |
| `test:e2e` | Playwright (Chromium) against its own server (port 4419) and Vite (5174) with a fresh temp data dir; it never touches `./.data-dev`. Run `npx playwright install chromium` once. |
| `typecheck`, `lint`, `format` | |
| `seed:dev` | Fill `.data-dev` with sample books. M3: an English book of about 190 sections (3 volumes × 3 parts × 5 chapters × 3 scenes, prologue, epilogue, made-up text) and a small Chinese-structured book. Does nothing if the sample book already exists. Maps, foreshadows and codex arrive with their milestones. |
| `backup:cold -- [--book <id>] [--out <dir>] [--include-snapshots]` | CLI cold backup export: one v2 folder per book (all live books without `--book`; the saved folder without `--out`). Like every script it uses `./.data-dev` unless `NOVEL_DATA_DIR` is set or `NODE_ENV=production` (real data). |
| `restore:cold -- <folder or file> [--data-dir <dir>] [--ignore-checksum]` | CLI restore into a data dir as a new book. A v2 folder is verified first (a damaged structure always stops; a changed file stops unless `--ignore-checksum`); a v1 file reads `<file>.sha256` when present and stops on a mismatch unless `--ignore-checksum`. Works without the UI or the server. |
| `verify:cold -- <folder or file>` | Validate structure, schemas, counts and checksums of a v2 folder or a v1 file (read-only; exit 1 on any problem). |

---

## 4. Data directory and environments

| Mode | Data directory | How |
|---|---|---|
| `npm start` (real writing) | `~/Library/Application Support/NovelStudio/` | Default when `NOVEL_DATA_DIR` is unset **and** `NODE_ENV=production`. |
| `npm run dev` | `./.data-dev/` (git-ignored) | Set explicitly by the `dev` script. |
| Tests | `os.tmpdir()/novelstudio-test-<random>/` | Created and deleted per test file. |
| Override | `NOVEL_DATA_DIR=/some/path` | Always wins. |

Without `NOVEL_DATA_DIR`, any non-production run (including `NODE_ENV` unset) falls back to `./.data-dev`, never to the real dir.

Guard: if `NODE_ENV !== 'production'` and the resolved data dir equals the real default **or is inside it** (compared after resolving symlinks, `..`, and case), the server **refuses to start**, before creating or opening anything. This prevents dev runs and agents from touching real data.

Layout:

```
<data dir>/
├─ novelstudio.db           (+ -wal, -shm)
├─ assets/<bookId>/<assetId>.<ext>
├─ backups/novelstudio-YYYYMMDD-HHmmss.db
├─ config.json              app-level settings that must survive a broken DB
├─ pending-restore.json/.db a hot backup restore waiting for the next start (§10.1)
└─ logs/server.log
```

`config.json` (validated by Zod, written atomically):

```json
{
  "configVersion": 1,
  "coldBackup": {
    "dir": "/Volumes/Backup/NovelStudio Cold Backups",
    "keepNewestPerBook": null,
    "includeSnapshots": false,
    "reminderDays": 7,
    "autoDaily": false,
    "autoDailyLast": { "date": "2026-10-21", "at": "2026-10-21T14:00:00.000Z", "ok": true, "message": "Backed up 1 changed book." },
    "last": { "<bookId>": { "at": "2026-10-20T18:49:09.400Z", "file": "/Volumes/…/2026-10-20_184909Z__My-Novel.novelstudio" } }
  },
  "server": { "stopWhenClosed": false },
  "ui": { "lastOpenedBookId": null }
}
```

---

## 5. Database schema (migration `001_init.sql`, extended by later migrations)

Conventions: `TEXT` UUID primary keys; timestamps as ISO-8601 `TEXT` in UTC; JSON stored as `TEXT` and validated by Zod on read/write; `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA user_version` = migration number.

```sql
CREATE TABLE books (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  author        TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  cover_asset_id TEXT,                         -- FK added once assets exist
  settings      TEXT NOT NULL DEFAULT '{}',    -- BookSettings JSON (structure, display, foreshadow, cover)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT                          -- library trash
);

CREATE TABLE nodes (                          -- manuscript sections
  id            TEXT PRIMARY KEY,
  book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  parent_id     TEXT REFERENCES nodes(id),    -- NULL = book root
  kind          TEXT NOT NULL CHECK (kind IN ('volume','part','chapter','scene')),
  title         TEXT NOT NULL DEFAULT '',
  position      INTEGER NOT NULL,             -- 0..n-1 among live siblings
  numbered      INTEGER NOT NULL DEFAULT 1,
  status        TEXT NOT NULL DEFAULT 'draft',
  synopsis      TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL DEFAULT '{"type":"doc","content":[]}',  -- Tiptap/ProseMirror JSON
  plain_text    TEXT NOT NULL DEFAULT '',     -- derived on save; used for search, export, cold backup
  word_count    INTEGER NOT NULL DEFAULT 0,   -- derived on save
  rev           INTEGER NOT NULL DEFAULT 0,   -- optimistic concurrency for content saves
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT                          -- section trash (subtree root only)
);
CREATE INDEX nodes_tree ON nodes(book_id, parent_id, position);

CREATE TABLE snapshots (
  id          TEXT PRIMARY KEY,
  node_id     TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  word_count  INTEGER NOT NULL,
  reason      TEXT NOT NULL,                  -- 'open' | 'interval' | 'before-replace' | 'before-restore'
  created_at  TEXT NOT NULL
);

CREATE TABLE assets (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,                  -- original name, display only
  mime        TEXT NOT NULL,                  -- image/png | image/jpeg | image/webp | image/gif
  bytes       INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

-- M5
CREATE TABLE codex_categories (
  id             TEXT PRIMARY KEY,
  book_id        TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  position       INTEGER NOT NULL,
  field_template TEXT NOT NULL DEFAULT '[]'   -- [{key,label,type:'text'|'longtext'}]
);
CREATE TABLE codex_entries (
  id           TEXT PRIMARY KEY,
  book_id      TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  category_id  TEXT NOT NULL REFERENCES codex_categories(id),
  title        TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  fields       TEXT NOT NULL DEFAULT '[]',    -- [{key,label,type,value}] ordered
  image_asset_id TEXT REFERENCES assets(id),
  position     INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- M6
CREATE TABLE maps (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  template    TEXT NOT NULL,                  -- 'blank' | 'timeline' | 'plot-tree' | 'character-arc'
  data        TEXT NOT NULL,                  -- MapData JSON (see §9)
  position    INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- M7
CREATE TABLE foreshadows (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'planned', -- planned | planted | paid_off | abandoned
  color       TEXT NOT NULL DEFAULT '#c0841a',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE TABLE foreshadow_occurrences (
  id            TEXT PRIMARY KEY,
  foreshadow_id TEXT NOT NULL REFERENCES foreshadows(id) ON DELETE CASCADE,
  node_id       TEXT REFERENCES nodes(id),    -- NULL if the section was purged
  role          TEXT NOT NULL CHECK (role IN ('setup','hint','payoff')),
  excerpt       TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  anchored      INTEGER NOT NULL DEFAULT 0,   -- M7b: has an in-text anchor mark
  anchor_state  TEXT,                         -- M7b: 'present' | 'missing'
  created_at    TEXT NOT NULL
);
```

Codex notes (M5): `fields` and `field_template` are read item by item, so one damaged item never hides the others. The codex tables are created by `002_codex.sql`. The "characters in this section" list (CDX-07) stores nothing: it matches the title, the `name` field and the comma-separated `aliases` field of every entry in the characters category against the section text (Latin names as whole words, case-insensitive; CJK names anywhere), in `src/shared/codex.ts`. The characters category is the one named "Characters" or whose template has an `aliases` field, so a renamed category keeps working.

Map notes (M6): the `maps` table is created by `003_maps.sql`. `data` is read item by item with `repairMapData` (`src/shared/schemas/map.ts`): a node, edge or link that cannot be read is left out of what the API returns and the map is flagged `damaged`, so one bad item never hides the rest. A damaged map is shown read-only and the server refuses to overwrite it (`MAP_DAMAGED`), so the stored text, including the unreadable part, is never replaced; duplicating it still copies the stored text unchanged. Maps have no revision column: a save replaces the whole JSON and the last writer wins (two tabs editing the same map can overwrite each other, unlike section text).

Foreshadow notes (M7): the `foreshadows` and `foreshadow_occurrences` tables are created by `004_foreshadows.sql`. Threads keep creation order (no position column). An occurrence's `node_id` normally stays when its section is trashed (restoring the section makes it live again); it is `NULL` only if the section was purged. A stored thread status or color this version does not know is shown as `planned` / the default color and the row is not rewritten. The dormancy threshold N lives in `books.settings.foreshadow.dormantAfter` (whole number 1–1000, default 10; an absent or invalid value falls back to 10 without touching the other settings keys).

Image notes (M11): `005_section_header_image.sql` adds `nodes.header_asset_id TEXT REFERENCES assets(id)` (nullable; `NULL` = no header image, IMG-20). It is a plain column, not part of `content`, so it never touches word counts, find & replace or snapshots. A section's images in its text are **not** a column: `content` holds `image` nodes that refer to `assets.id` (§8). Nothing enforces that an asset referenced by text still exists (IMG-07); `isAssetInUse` (`repos/codex.ts`) is what keeps such files from being deleted.

Only the tables needed by the current milestone are created; later tables arrive in later migrations, exactly as grouped above.

Passage notes (M13): `006_passage_notes.sql` adds three tables.

- `author_notes`: `id`, `book_id`, `node_id`, `body`, `excerpt` (first 500 code points of the passage as first selected), `rev`, `anchor_state` (`present` | `missing`), `created_at`, `updated_at`, `deleted_at` (soft delete).
- `author_note_revisions`: the state a note had before each edit, deletion or restore (`body`, `excerpt`, `deleted`); newest 20 per note.
- `snapshot_notes`: `snapshot_id`, `note_id`, `body`, `excerpt`: the live notes anchored in a section snapshot's text when it was taken. Pruned with the snapshot.

The text holds only a mark `authorNoteAnchor { noteId }`; a note's body is never part of `content`. Every content write (save, find & replace, snapshot restore) recomputes `anchor_state` for the notes of that section in the same transaction, and never moves a note to another section or changes its `rev`. Duplicating a section strips the marks from the copy. Trash and restore leave notes alone; purging the book deletes them.

### Invariants (checked by `assertTreeInvariants(nodes)` in tests and in a debug endpoint)

1. Every live node's `parent_id` is `NULL` or a live node in the same book.
2. No cycles.
3. Rank rule: `rank(child.kind) > rank(parent.kind)`.
4. Live siblings have positions exactly `0..n-1` with no gaps or duplicates.

---

## 6. HTTP API

All under `/api`, JSON in/out, bodies validated with Zod. Errors: `{ "error": { "code": "INVALID_MOVE", "message": "…" } }` with an appropriate status.

| Method & path | Purpose |
|---|---|
| `GET /books?sort=modified\|title&trashed=0\|1` · `GET /books/:id` · `POST /books` · `PATCH /books/:id` · `DELETE /books/:id` (trash) · `POST /books/:id/restore` · `DELETE /books/:id?purge=1&confirmTitle=…` | Library. Books carry `wordCount` (live sections only), `coverUrl` and `coverStyle` (`settings.cover.style`, a name from `shared/schemas/cover.ts`; `null` or an unknown name means the generated cover). `POST` and `PATCH` accept `coverStyle` (`null` clears it). The built-in art is SVG in the client, so no image is stored for it. `PATCH` accepts `coverAssetId` (an asset of that book, or `null` to remove; the replaced cover keeps its file, IMG-07), `structure` (the full per-kind structure settings, validated by `structureSettingsSchema`) and `display` (the editor appearance, `displaySettingsSchema`) and `foreshadow` (`{ dormantAfter }`, `foreshadowSettingsSchema`); only the given `settings` keys are replaced, the others are kept. Each settings key is validated on its own when read, so one invalid key falls back to its defaults without touching the others. Books also carry `display` and `foreshadow`. Books carry `structure` (defaults when the stored settings are absent or invalid). Trash/restore leave `updated_at` alone. Purge only works on trashed books, needs `confirmTitle` equal to the title (exact, case-sensitive), takes a hot backup first (aborts if that fails), deletes the rows in one transaction and then `assets/<bookId>/`. Editing or uploading to a trashed book is `409 BOOK_TRASHED`. |
| `GET /books/:id/tree` | `{ nodes }`: all nodes of a book, trashed ones included, **without** `content` (id, bookId, parentId, kind, title, position, numbered, status, synopsis, wordCount, deletedAt). Readable for a trashed book. |
| `POST /books/:id/nodes` | Create `{ kind, parentId, index?, title?, numbered? }` → `201 { node, nodes }`. Omitted `index` appends; omitted `numbered` uses the kind's `defaultNumbered` from `books.settings.structure` (built-in defaults when absent or invalid). Rank violation is `409 INVALID_PARENT`. |
| `PATCH /nodes/:id` | Rename / status / synopsis / numbered → `{ node }`. M11 adds `headerAssetId` (an asset of the same book, or `null` to remove it); anything else is `400 INVALID_IMAGE`, a trashed book `409 BOOK_TRASHED`. A replaced or removed header image keeps its file (IMG-07). |
| `POST /nodes/:id/move` | `{ parentId, index }` → `{ nodes }` (the updated tree). Errors: `404 NOT_FOUND`, `409 INVALID_MOVE` (cycle or rank), `400 INVALID_INDEX`. Only `parent_id`/`position` of the affected rows change. |
| `DELETE /nodes/:id` (trash) · `POST /nodes/:id/restore` | Both return `{ nodes }`. Restoring a section that is not in the trash is `409 NOT_TRASHED`. Every write to a trashed book is `409 BOOK_TRASHED`. |
| `POST /nodes/:id/duplicate` | `201 { node, nodes }`. Copies the section with its live subtree (trashed descendants are left behind) right after the original, in one transaction. All copies get new IDs; content, synopsis, status, numbered and the header image (M11) are copied, snapshots are not. The copy of a titled section is named `<title> (copy)`; the original keeps its title. |
| `GET /nodes/:id` | Full node including `content` and `rev`, plus (M11) `headerAssetId` and `headerImageUrl` (`/assets/<bookId>/<assetId>` or `null`). The tree endpoint does not carry them. |
| `PUT /nodes/:id/content` | `{ content, rev }` → `200 { rev, wordCount }` or `409 STALE_REVISION`. `content` is first normalized (`shared/content-normalize.ts`: nested blockquotes are unwrapped into the outer quote; images are lifted to the top level and cleaned, §8) and then validated against the ED-02 allow-list (`schemas/content.ts`); anything else is `400 VALIDATION_ERROR`. The server derives `plain_text` and `word_count`, takes a snapshot when due, and touches the book's `updated_at`. Saving text identical to the stored text is a no-op that returns the current `rev`. Trashed sections are `404`, sections of a trashed book `409 BOOK_TRASHED`. |
| `GET /nodes/:id/snapshots` · `GET /snapshots/:id` · `POST /snapshots/:id/restore` | Newest first, each with `reason`, `wordCount`, `createdAt` and a 160-character `excerpt`; the detail adds `plainText`. Restore snapshots the current text (`before-restore`), writes the snapshot's text, bumps `rev` and returns `{ node }`. |
| `POST /books/:id/search` · `POST /books/:id/replace` | Find & replace across the live sections of a book (ED-09). `search` takes `{ query (1–200 chars), caseSensitive? }` → `{ total, sections: [{ nodeId, count, excerpts }], skipped }` (read-only, so it also works for a trashed book; `skipped` counts sections with unreadable text). `replace` takes `{ query, replacement (≤ 2,000 chars, may be empty), caseSensitive?, nodeIds? }` → `{ replaced, sections: [{ nodeId, count, rev, wordCount }], skipped }`; omitted `nodeIds` means every section with a match. Matching is literal (no regex), non-overlapping, and only inside one text node, so a phrase split by bold or another mark is not matched. The whole replace is **one transaction**: every changed section first gets a `before-replace` snapshot, its text is rewritten (marks and anchors kept, `plain_text`, `word_count`, `rev` and anchor state updated) and the book's `updated_at` is touched; any failure changes nothing. Trashed sections and subtrees are never searched; a trashed book is `409 BOOK_TRASHED`. |
| `POST /books/:id/assets` (multipart, one `file` part) · `GET /assets/:bookId/:assetId` | Images. Type is sniffed from magic bytes (PNG/JPEG/WebP/GIF); anything else is `415 UNSUPPORTED_IMAGE_TYPE`, over 20 MB is `413 FILE_TOO_LARGE`. `GET /assets/…` is outside `/api` so `<img>` tags work. |
| `GET /books/:id/assets` | M11 (IMG-08): `{ assets: [{ id, fileName, mime, bytes, url, createdAt }], totalBytes }`, newest first, every image of the book (cover, Codex, background, text and header images alike). Readable for a trashed book. |
| `POST /books/:id/assets/copy` | M11 (IMG-10): `{ sourceBookId, assetId }` → `201 { asset }`. Copies the file of another book's image into this one as a new asset (same type and size checks as an upload). `404 NOT_FOUND` when the source asset is not in `sourceBookId` or its file is gone; `409 BOOK_TRASHED` for a trashed target. |
| `GET /nodes/:id/notes` · `POST /nodes/:id/notes` | M13 passage notes. `GET` returns `{ notes }`, deleted ones included. `POST` takes `{ noteId, body, content, rev }`: the note and the section save happen in one transaction, and `content` must carry the note's mark (`400 NOTE_ANCHOR_INVALID`); a stale section is `409 STALE_REVISION` → `201 { note, rev, wordCount }`. A body is 1–10,000 code points with some non-whitespace, and is never trimmed or cut. |
| `PATCH /notes/:id` · `POST /notes/:id/delete` · `POST /notes/:id/reattach` | `PATCH` takes `{ body, noteRev }`. Delete takes `{ noteRev, content, rev }` (soft delete; the server removes the note's marks from `content`). Reattach takes the same body with the mark applied. A stale `noteRev` is `409 NOTE_STALE`. None of these creates a section snapshot unless the words themselves differ. |
| `GET /notes/:id/history` · `POST /notes/:id/history/:revisionId/restore` | Earlier states, newest first. Restore takes `{ noteRev }`, keeps the current state as a version, sets the old text and undeletes the note. |
| `POST /nodes/:id/notes/transfer` | `{ fromNodeId, notes: [{ id, noteRev }] }`: moves notes to this section after their passage was cut and pasted here. The stored source must no longer carry the marks and the stored target must carry them, otherwise `409 NOTE_ANCHOR_INVALID`. All or nothing. |
| `GET /books/:id/codex` · `POST /books/:id/codex/seed` | Codex. `GET` returns `{ categories, entries }` (entries carry `imageUrl`; readable for a trashed book). `seed` is idempotent and creates the eight default categories (PRD CDX-01..03) only for a book that has none. New books already get the defaults on the server when they are created (`POST /books` and the TXT/Markdown import commit, in the same transaction); a cold backup restore keeps exactly what the file contains. The client never seeds by itself: an empty Codex shows an **Add default categories** button that calls `seed` (also how pre-M5 books get them). |
| `POST /books/:id/codex/categories` · `PATCH /codex/categories/:id` · `POST /codex/categories/:id/move` · `DELETE /codex/categories/:id` | Category CRUD. `PATCH` takes `name` and/or `fieldTemplate` (changes affect new entries only). `move` takes `{ index }` and returns all categories. `DELETE` of a category with entries is `409 CATEGORY_NOT_EMPTY`. |
| `POST /books/:id/codex/entries` · `PATCH /codex/entries/:id` · `POST /codex/entries/:id/move` · `DELETE /codex/entries/:id` | Entry CRUD. A new entry copies the category template with empty values. `PATCH` takes `title`, `summary`, `fields` (the full ordered list; keys unique, `[a-z0-9_-]`, types `text`/`longtext`) and `imageAssetId` (an asset of the same book, or `null`, otherwise `400 INVALID_IMAGE`; a replaced or removed image keeps its file, and so does a deleted entry's image, IMG-07). `move` reorders inside the category. Every write to a trashed book is `409 BOOK_TRASHED`. M16: `PATCH` also takes `baseUpdatedAt`, the version the editor started from; if the command line changed the entry after it, the save is `409 PRECONDITION_FAILED`. |
| `GET /books/:id/maps` · `POST /books/:id/maps` · `PATCH /maps/:id` · `PUT /maps/:id/data` · `POST /maps/:id/duplicate` · `DELETE /maps/:id` | Story maps. `GET` returns `{ maps }` in order (readable for a trashed book), each with the parsed `data` and `damaged` (true when part of the stored JSON was unreadable, or holds keys this version does not know, §9). `POST` takes `{ template, title? }` (`blank`, `timeline`, `plot-tree`, `character-arc`; the server builds the starting layout, the default title is the template name) → `201 { map }`. `PATCH` renames (`{ title }`) → `{ map }`. `PUT …/data` takes `{ data }` (the whole `MapData`, validated by `mapDataSchema`: unique ids, edges only between existing nodes, hex colors, size limits) → `{ updatedAt }`; saving a `damaged` map is `409 MAP_DAMAGED`. `duplicate` copies the stored data as it is, right after the original → `201 { map }`. `DELETE` removes the map for good and returns `{ maps }`. Every write also touches the book's `updated_at`; writes to a trashed book are `409 BOOK_TRASHED`. |
| `GET /books/:id/foreshadows` · `POST /books/:id/foreshadows` · `PATCH /foreshadows/:id` · `DELETE /foreshadows/:id` · `POST /foreshadows/:id/occurrences` · `PATCH /occurrences/:id` · `DELETE /occurrences/:id` | Foreshadow threads. `GET` returns `{ threads }` in creation order, each with its `occurrences` (readable for a trashed book). `POST` takes `{ title, description?, status?, color?, notes? }` (status one of `planned`, `planted`, `paid_off`, `abandoned`; color `#rrggbb`) → `201 { thread }`; `PATCH` takes any of those fields → `{ thread }`; `DELETE` removes the thread and its occurrences (the manuscript is untouched) → `{ threads }`. Occurrences take `{ nodeId, role, excerpt?, note? }` (role `setup`, `hint` or `payoff`) and every occurrence write returns the whole `{ thread }`. A section that is not in this book or is in the trash is `409 INVALID_SECTION`. Every write touches the book's `updated_at`; writes to a trashed book are `409 BOOK_TRASHED`. |
| `GET /settings/cold-backup` · `PUT /settings/cold-backup` · `POST /settings/cold-backup/validate` · `POST /settings/cold-backup/choose-folder` | Cold backup settings (choose-folder runs the macOS picker, §10.2). `GET` returns `{ settings: { dir, keepNewestPerBook, includeSnapshots, reminderDays, autoDaily }, last, autoDailyLast, pickerSupported }`; `last` feeds the reminder badges. `PUT` only enforces the location *policy* (absolute, not inside the data dir or source folder: `400 COLD_BACKUP_LOCATION_INVALID`); an unplugged drive can still be saved. `validate` always answers `200 { ok, code?, message, willCreate }` and never creates anything. |
| `POST /books/:id/cold-backup` · `POST /cold-backup/all` · `POST /cold-backup/verify` | Export `{ dir?, includeSnapshots? }` (one-off location optional) → `{ result }` / `{ results }` where a result is `{ bookId, title, folder, bytes, files, exportedAt, stats, warnings }` (a v2 folder; live books only; a book that fails does not stop the others). An unusable location is `409 COLD_BACKUP_LOCATION_UNAVAILABLE`, none configured `400 COLD_BACKUP_NOT_CONFIGURED`. `verify` re-checks the newest backup recorded in `config.json` for each book (or `{ bookId }`), a v2 folder or a v1 file, and answers `{ results: [{ bookId, file, ok, checksum, problems, stats }] }`. |
| `POST /import/cold-backup` · `POST /import/cold-backup-folder` | Import. A v1 file is multipart: `file` (the `.novelstudio.json`), optional `checksum` (the `.sha256`), optional field `ignoreChecksum=1`. A v2 folder is read where it is (never uploaded): JSON `{ path, ignoreChecksum?, locale? }` with an absolute `path` (`400 VALIDATION_ERROR` otherwise); symbolic links and anything that is not a backup folder are refused. A changed file in an otherwise complete backup is `409 CHECKSUM_MISMATCH`; success is `201 { book, warnings, remapped, checksumOverridden }` (`checksumOverridden` is a flag rather than a warning sentence, so the dialog says it in the user's language; the other restore warnings are English sentences built on the server, and translating them is a later item). Invalid or damaged backups are `400 INVALID_BACKUP` (never overridable), newer formats `400 UNSUPPORTED_FORMAT_VERSION`; a folder whose files change while it is being read is `409 BACKUP_CHANGED_WHILE_READING` (never overridable; try again). |
| `POST /import/text` | Text import (IMP-02/03), multipart: `file` (`.txt`, `.md`, `.markdown`; at most 25 MB, otherwise `413 FILE_TOO_LARGE` with nothing imported or truncated) plus fields `mode=preview\|commit`, `detect=0\|1` (default 1), and for commit optional `title` and `preset=english\|chinese`. Markdown headings and emphasis are only read when the file name ends in `.md`/`.markdown`. `preview` → `200 { encoding, detected, suggestedPreset, totalWords, sections: [{ kind, title, parentIndex, unnumbered, wordCount, excerpt }], warnings }` and writes nothing. `commit` → `201 { book, sectionCount, warnings }`: one transaction creates the book (default title: the file name; Chinese preset stored as the book's structure) and every section, then checks the tree invariants; any failure leaves no book behind. Errors: `415 IMPORT_NOT_TEXT` / `IMPORT_ENCODING`, `400 IMPORT_EMPTY`, `400 IMPORT_TOO_MANY_SECTIONS` (over 3,000). The client re-sends the file for the commit; the server keeps no state between the two calls. |
| `GET /books/:id/export?format=md\|txt` | Manuscript export download (EXP-01): `text/markdown` or `text/plain` as an `attachment` with a safe, encoded file name; reading order, display titles, trashed sections and their subtrees left out; readable for a trashed book; changes nothing. |
| `GET /hot-backups` · `POST /hot-backups/:name/restore` · `DELETE /hot-backups/pending-restore` | Hot backups (HOT-02). `GET` → `{ backups: [{ name, bytes, createdAt }] (newest first), pending, failed }`. `restore` accepts only a name of the form `novelstudio-YYYYMMDD-HHmmss.db` that exists in `backups/`, validates the file (SQLite integrity check, a `books` table, schema not newer than this app: otherwise `409 BACKUP_UNUSABLE`), stages it and writes a pending marker → `{ pending }`; nothing is replaced while the server runs (§10.1). `DELETE …/pending-restore` withdraws a pending restore or dismisses the notice about a failed one. |
| `GET /server/status` · `PUT /server/settings` · `POST /server/shutdown` · `GET /server/events` | The server itself (SRV-01..03, §15). `status` → `{ mode, port, pid, startedAt, dataDir, databaseBytes, schemaVersion, stopWhenClosed, canStop }`. `settings` takes `{ stopWhenClosed }` (kept in `config.json`) → the status. `shutdown` → `202 { stopping: true }`, or `409 SERVER_STOP_UNAVAILABLE` when the app was built without a way to end its process. `events` is a server-sent event stream that a window holds open: `ready`, then `stopping` when a stop begins (`503 SERVER_STOPPING` afterwards). A request whose `Sec-Fetch-Site` is not `same-origin` or `none` is `403 FORBIDDEN_ORIGIN`, so another site cannot keep the server alive. |
| `GET /api/health` | `{ status: "ok", app: "novelstudio", mode, schemaVersion }`. `app` (M16) lets the command line tell NovelStudio from anything else on the port. |
| `GET /cli/books` · `GET /cli/books/:id/tree` · `GET /cli/sections/:id` · `POST /cli/books/:id/search` · `GET /cli/books/:id/codex` · `…/maps` · `…/foreshadows?unresolved=1` | M16A reads for the command line (§17.1): saved state, permitted fields only, plain text never editor JSON. |
| `POST /cli/books` · `/cli/books/:id/sections` · `/cli/sections/:id/{rename,move,edit,trash}` · `/cli/books/:id/codex/entries` · `/cli/codex/:id/edit` · `/cli/books/:id/backup` | M16A writes. Every body states `apply`; `false` previews (§17.2). |
| `POST /server/automation/replies` | An open browser's answer to a guard (§17.2): `{ requestId, connectionId, answer: "ok"\|"busy"\|"unresponsive" }` → `204`. |
| `GET /cli/windows` · `POST /cli/windows/actions` | M16B (§17.3): `{ windows, notEnabled, silent }`; `{ windowId?, action }` → `{ windowId, action, visible }` once the window has done it. |
| `POST /server/automation/windows` · `…/results` | An open browser's answers: its windows' states, and what came of an action → `204`. |

**Language parameters (M10 baseline, extended in M15 by §16.1).** The endpoints that create text for the user take the interface language of that moment, always sent by the client: an optional `locale` (`en` | `fr` | `ja` | `ko` | `zh-CN` | `zh-TW`, default `en`, anything else is `400 VALIDATION_ERROR`) in the JSON body of `POST /books` (default Codex categories; `zh-CN` and `zh-TW` also set the Chinese numbering preset), `POST /books/:id/codex/seed`, `POST /books/:id/maps` (default title and template node titles), `POST /nodes/:id/duplicate` and `POST /maps/:id/duplicate` (copy suffix; the duplicate endpoints accept an empty body); as a multipart field of `POST /import/text` (both modes: the *Front matter* title and the Codex defaults; the numbering preset stays the user's choice) and `POST /import/cold-backup` (the suffix of a restored book's title). `GET /books/:id/export` takes `lang` (the same values, default `en`) for the `(untitled)` and image placeholders. Error responses stay English; the client translates by `error.code`.

Client routes: `/` (library), `/trash`, `/settings`, `/book/:bookId/manuscript/:nodeId?`, `/book/:bookId/maps/:mapId?`, `/book/:bookId/foreshadow`, `/book/:bookId/codex/:entryId?`, `/book/:bookId/settings`.

---

## 7. Manuscript tree algorithms (`src/shared/tree.ts`, `numbering.ts`)

All functions are pure and deterministic; the server is the source of truth and re-runs the same validation the client uses.

### 7.1 Move

`index` is the **final index in the destination sibling list after the moved node has been removed from its old list**. The react-arborist `onMove` index must be converted to this meaning in one adapter function (when moving down within the same parent, subtract one); this adapter has its own unit tests.

```
validateMove(nodes, nodeId, newParentId, index):
  node = live node nodeId, else NOT_FOUND
  if newParentId != null:
     parent = live node newParentId in same book, else NOT_FOUND
     if parent.id == node.id or isDescendant(parent, node): INVALID_MOVE (cycle)
     if rank(node.kind) <= rank(parent.kind):            INVALID_MOVE (rank)
  dest = live children of newParentId, ordered, excluding node
  if index < 0 or index > len(dest):                      INVALID_INDEX
  ok

applyMove (inside ONE transaction):
  old = live children of node.parentId ordered, excluding node → set positions 0..n-1
  dest = live children of newParentId ordered, excluding node
  insert node at index; set node.parentId = newParentId
  set positions 0..m-1 on dest
  touch books.updated_at
```

Descendants are untouched: they follow because only the moved node's `parent_id` changes. Keyboard moves (`Alt+↑/↓`, `Tab`, `Shift+Tab`) are translated into the same `(parentId, index)` call by `keyboardMoveTarget` in `tree.ts` (null when the move is impossible or breaks a rule).

**Client behavior (M3).** The sidebar updates the cached tree optimistically with `applyMove` and reverts it (plus an error notice) if the server refuses. While several writes are in flight, only the last one to settle applies the server tree or refetches, so an older response never overwrites newer optimistic state; keyboard moves read the cache, not the last render. Undo (`Cmd/Ctrl+Z` in the sidebar) is one level: it sends a normal move back to the previous parent and index. Fold state and sidebar width are UI state kept in `localStorage` per book; they hold no manuscript data and are not part of backups.

**Adding and naming (M14, TREE-12/13).** The row buttons and `Cmd/Ctrl(+Shift)+Enter` call the same create commands as the context menu. A create sets `pendingEditId`; the sidebar opens the row's ancestors, then selects and edits it in the next frame, and clears the id only there. A menu action that ends in the title field runs from `onCloseAutoFocus`, so the closing menu cannot take the focus back. The field (`TitleEditor.tsx`) stays open until the save succeeds; a failed title is kept in memory (`title-edit.ts`) until it is saved, discarded or the title changes elsewhere. A commit by leaving the field ends the edit without returning focus to the tree.

Trash: trashing sets `deleted_at` on the subtree root only and closes the gap in its old sibling list. Its descendants are considered trashed because an ancestor is. Restore appends to the original parent (if live) or to the root, after validating the rank rule (fallback: root).

### 7.2 Numbering

```
computeDisplayTitles(liveTree, structureSettings):
  counters = Map<string, number>
  walk tree depth-first, pre-order, siblings by position:
     cfg = settings[node.kind]
     if node.numbered:
        scopeId = cfg.restartWithin == 'book' ? 'root'
                  : nearest ancestor with kind == cfg.restartWithin ?.id ?? 'root'
        key = node.kind + ':' + scopeId
        n = counters[key] = (counters[key] ?? 0) + 1
        number = format(cfg.format, n)          // tokens: {n} {n:roman} {n:roman-lower} {n:cn} {n:alpha}
        display = title ? number + cfg.separator + title : number
     else display = title || '(untitled)'
```

`{n:cn}` must produce standard forms: 1→一, 10→十, 11→十一, 20→二十, 101→一百零一, 110→一百一十, 1000→一千, 1001→一千零一. Covered by table-driven tests.

The client computes display titles from the cached tree on every change (cheap: O(n)); the server uses the same function for exports and cold backups.

---

## 8. Editor and saving

- One Tiptap editor instance; switching sections calls `editor.commands.setContent(newContent, { emitUpdate: false })` and clears history, after flushing the pending save of the previous section.
- **Autosave** (`features/editor/autosave.ts`, plain TypeScript so it is unit-tested without React): one `SectionSaver` per section, kept in a registry for the life of the page. Debounce 1000 ms; flush on section switch, route change, `visibilitychange → hidden`, and `pagehide`. One in-flight save per section; later changes queue behind it. Small saves (≤ 60 KB) use `fetch(..., { keepalive: true })` so they survive an unload; browsers refuse larger keepalive bodies, so a large chapter relies on the earlier `visibilitychange` flush. A failed save keeps the text, shows `Error — click for details` and retries every 5 s (not for 4xx other than 409). Opening a section first waits for its pending save, so switching back never reads older text than was typed; unsaved text after an error or conflict is shown instead of the server's copy.
- **Revision check**: each save sends the `rev` it was based on; the server increments on success. `409` → status "Changed elsewhere — reload" and no further saves for that section until reload.
- **Derived fields** on the server: `plain_text` (`prosemirror-text.ts`: one block per paragraph, heading or quote paragraph, separated by blank lines; a hard break is `\n`; a horizontal rule is `* * *`; empty paragraphs are dropped) and `word_count` (shared `wordcount.ts`, applied to the plain text).
- **Word count rule** (`wordcount.ts`): each CJK ideograph, kana or hangul syllable counts 1; each run of other letters/digits (including apostrophes/hyphens inside words) counts 1; punctuation and whitespace count 0.
- **Snapshots** (server side, on content save): create one if none exists for this section since the server started, or the newest is older than 10 minutes. A snapshot holds the text being overwritten (the previous saved content), and none is taken when that text is empty. Reasons: `open` (first save since start), `interval`, `before-restore`. Prune to 50 per section.
- **Find in section**: a ProseMirror plugin that only adds decorations (`find-extension.ts`); matches stay inside one text block (they may cross formatting changes) and the document is never modified. `Cmd/Ctrl+F` opens it instead of the browser's page search.
- **Paste**: Tiptap's schema already drops unknown marks/nodes; additionally `transformPastedHTML` removes every attribute and element that is not formatting: inline `style` is reduced to bold/italic/underline/line-through/alignment, `class`, `data-*`, `<font>`, `<style>` and scripts are dropped. `<mark>` keeps its highlight color (`data-color`, or a `background-color`) only when it is one of `HIGHLIGHT_COLORS`; background colors on other elements are removed. A `<b>`/`<strong>` whose inline `font-weight` is `normal` or below 600 is unwrapped (Google Docs wraps the whole clipboard in `<b style="font-weight:normal">`), and a `<span>` with `font-weight` ≥ 600 or `bold` stays bold. A `<blockquote>` inside another one becomes a plain block of the outer quote. `Cmd+Shift+V` inserts plain text (ProseMirror's built-in behavior). The server re-checks stored content against the ED-02 allow-list, so a paste can never make saves fail.
- **Blockquotes never nest** (M9): `normalizeContent` (`shared/content-normalize.ts`) unwraps every quote inside a quote, splicing its children into the outer quote in place. The editor applies it to the content it loads (before `setContent`) and to every save; the server applies it before validating `PUT /nodes/:id/content`, and cold backup restore, find & replace and snapshot restore apply it before their content schema check. In the editor, the `NoNestedQuotes` extension (`features/editor/no-nested-quotes.ts`, priority above the blockquote input rule) keeps `> ` typed inside a quote as plain text, and an `appendTransaction` unwraps any nested quote that still appears (drag and drop, commands); the Quote button inside a quote lifts out. The content depth limit stays as a safety bound.
- **Images (M11, IMG-01..14, IMG-20..23).**
  - *Model:* `content` may hold `image` nodes: `{ type: 'image', attrs: { assetId, size: 'small' | 'medium' | 'full', caption } }`, with no `content`, `marks` or `text`. They are valid **only as direct children of `doc`** (`schemas/content.ts`). `assetId` must be a UUID, `caption` at most 300 characters. Nothing else is stored: no `src`, no base64, no width in pixels. The URL is always `/assets/<bookId>/<assetId>`.
  - *Normalization:* `normalizeContent` moves an image found anywhere below the top level to just after the top-level block that contained it (in order; a quote left empty gets an empty paragraph), reduces its attributes to the three above, fills `size`/`caption` defaults and cuts a caption to 300 characters. It never checks that the asset exists: **a missing asset is valid** (IMG-07), so an image can never make a section unsaveable. A non-UUID `assetId` stays a `400 VALIDATION_ERROR`.
  - *Editor:* `features/editor/image-extension.ts` defines the node (atom, draggable, group `topImage`) and a custom `doc` whose content is `(block | topImage)+`. Because `topImage` is not in `block`, the blockquote's `block+` cannot hold one. The node view (`ImageNodeView.tsx`) renders a `<figure>` at 33 % / 66 % / 100 % of the text column (`max-width` = natural width), `loading="lazy"`, `decoding="async"`, `alt` = caption, an **Image missing** placeholder when the file fails to load, and, when selected, the S / M / Full, Caption, Replace and Remove bar. `data-drag-handle` marks the picture as the drag handle (Tiptap ignores other drags). `insertImageTransaction` (`image-placement.ts`, unit-tested) places an image: split a paragraph in the middle, before/after at its edges, replace an empty paragraph, after the quote when inside one; a final image always gets an empty paragraph after it.
  - *Clipboard:* the node serializes to `<figure data-ns-image data-asset-id data-book-id data-size>` (+ `<figcaption>`); `parseHTML` accepts only that form. `cleanPastedHtmlReport` (`paste.ts`) removes every `<img>` and `<picture>` and keeps only those attributes on our own figure; when it removed anything, a notice says to paste or drop the image file itself (IMG-09). Pasted HTML is parsed with `DOMParser` (an inert document), so **nothing is ever fetched**.
  - *Paste and drop of files:* `handlePaste` / `handleDrop` take `image/*` files, optimize them, upload with `POST /books/:id/assets`, and insert at the cursor or drop point once the upload succeeds. While uploading, a plugin keeps the target position mapped through the edits made meanwhile; no placeholder node is ever stored. A failed upload inserts nothing and shows the translated error. An internal drag (moving an image) is left to ProseMirror (`view.dragging`). A figure whose `data-book-id` is another book triggers `POST /books/:id/assets/copy` before the paste (IMG-10); a failed copy leaves that image out with a notice. The sidebar's `react-dnd` backend is scoped to the tree element (`dndRootElement`): a window-wide backend calls `preventDefault` on every drop and ProseMirror then ignores it.
  - *Codex portraits (CDX-06):* Image controls wrap within the portrait column so the summary field cannot cover the buttons.
  - *Optimization (IMG-06):* `shared/image-sizing.ts` decides (`needsOptimizing`: long edge over 2,400 px or file over 1.5 MB, never a GIF; `targetSize`), `features/editor/image-optimize.ts` does it with `createImageBitmap` (EXIF applied), a canvas and `toBlob('image/webp', 0.85)`. The original is uploaded unchanged for a GIF, when WebP is not produced, when the result is not smaller, on any error, or with **Keep original** (`localStorage` key `novelstudio:keepOriginalImages`). It applies to text and header images, not to covers, Codex images or the background.
  - *Picker:* one `ImagePickerDialog` for insert, replace and header images: upload (with Keep original), thumbnails of `GET /books/:id/assets` and the total size (no aggregate limit or warning, IMG-14).
  - *Text, counts, export:* `docToPlainText` skips images, so `plain_text`, word counts, find, replace and foreshadow anchors ignore them. The manuscript export writes `[Image: <caption>]` / `[Image]` as its own block in the request's language (`[插图：…]` / `[插图]`), escaping the caption in Markdown.
  - *Show images (IMG-12):* `settings.display.showImages` (default `true`; older settings read as `true`). When off, the editor panel's `.prose` gets `data-images="off"` and CSS swaps each figure for a one-line placeholder with the caption; the header image becomes a placeholder too. Nothing in the text changes.
  - *Header image (IMG-20..23):* `nodes.header_asset_id`, shown above the title in `EditorPanel` (`SectionHeader`: the whole picture, `max-height: 40vh`, a slim **Image missing** bar when the file is gone) with hover controls, and in the details panel (`HeaderImageSection`). The client reads it from `GET /nodes/:id` (`useNodeHeader`) and writes it with `PATCH`.
  - *Never delete an image (IMG-07, IMG-22):* no write deletes an image file except purging its book. Replacing or removing a cover, background, Codex image or header image keeps the old file, because the server cannot see text still unsaved in an open editor. `isAssetInUse` (`repos/codex.ts`) is kept, with tests, for a future cleanup of unused images: it is true for a codex entry image, the cover, the background, a section's header image, an `image` node in the `content` of **any** node of the book (trashed ones included) and an `image` node in any snapshot (`instr(content, id)` narrows, then the JSON is checked; unreadable text that names the id counts as use). Removing an image from the text deletes nothing.
- **No silent loss of typed text (ED-12, M9).**
  - *Rejected save:* a save the server refuses with a non-retryable error (4xx other than 409) marks the saver `rejected`. Its state stays `error` while the user keeps typing (the top bar shows `Error` until a later save succeeds), and the editor shows a persistent banner with the server's message and **Copy section text** (the editor's current plain text).
  - *Leaving the page:* a `beforeunload` handler (`save-registry.ts`) asks for confirmation while `hasUnsavedWork` (`features/editor/unsaved-work.ts`) is true: any section saver or map saver that has changes, is saving, or is in `error`/`stale`. A closed map's saver stays listed (`mapSavers()`) until its data is saved. Toggling the editor's editability does not emit an update, so opening a section never counts as an edit.
  - *Flush first:* trashing a section flushes the savers of the section and its whole subtree and does not trash if any of them still has unsaved text ("Could not save the latest text, so the section was not moved to the trash."). Snapshot restore flushes, and if the section still has unsaved text asks first (**Copy unsaved text**, **Restore anyway**, **Cancel** as the default). Markdown/TXT exports and cold backup exports started from the UI flush every section saver (cold backups also every map saver) and, if anything is still unsaved, ask **Export anyway** / **Cancel**; the download is started from code afterwards (`features/settings/export-guard.tsx`). Duplicating a map flushes its saver first and refuses if that fails.
- **Trash list** (TREE-08, M9): the sidebar footer has a **Trash** button with the number of trashed sections of the book (hidden at zero). Its dialog lists every node with `deletedAt !== null`, newest first, with kind label, title, deleted time, the number of sections and words that come back with it (descendants trashed on their own are not counted). **Restore** uses `POST /nodes/:id/restore` (end of the original parent, or the book root when that parent is gone or in the trash) and then selects the section. There is no permanent delete.
- **Last opened section** (WS-02, M9): stored per book in `localStorage` under `novelstudio:lastNode:<bookId>` (UI state, not book data, so not in the cold backup). `/book/:id/manuscript` without a node id is replaced by the remembered section when it is still live in the tree; library cards and the Manuscript tab rely on this.
- **Display settings** (book `settings.display`) are applied as CSS variables on the editor container only. M8 (DISP-02) adds the `sepia` theme, `paragraphSpacing` (0–2 em between paragraphs, default 0.6), `backgroundColor` (`#rrggbb` or `null`, overrides the theme's paper color) and an optional background picture: `backgroundImageAssetId` (an image uploaded to the same book; `400 INVALID_BACKGROUND` otherwise) with `backgroundImageOpacity` (0.05–1, default 0.3), drawn on a layer behind the text inside the editor panel. Older stored settings without the new keys read as the defaults. A replaced or removed background image keeps its file, like a replaced cover (IMG-07): unsaved text in an open editor may still use it. Nothing deletes images today; a future cleanup of unused images must check `isAssetInUse`. The image is persistent data, so it is part of the cold backup (§10.2).
- **App appearance and interface font** (M14, DISP-04/05): `stores/appearance.ts` keeps both in `localStorage` (`novelstudio:appearance`, `novelstudio:interfaceFont`) and sets `data-app-theme` and `data-app-font` on `<html>`; `styles/tokens.css` defines the color and font variables for them. CSS uses the variables (washes are `rgb(var(--tint-rgb) / …)`), never fixed light colors. The editor panel carries `data-editor-theme`, which resets the color variables to light inside the writing area, so the book's own light, dark or sepia theme does not follow the app. The interface font never touches `--ed-font`.
- **Focus mode** (WS-03, client only, `focusMode` in the workspace store, never persisted): `Cmd/Ctrl+Shift+F` or the book menu hides the top bar, sidebar and right panel; `Esc` (outside text fields and dialogs) or the dimmed corner button leaves it. The save status stays visible in that corner button group so a failed save is never hidden. It only applies to the Manuscript view and is switched off when the workspace unmounts.
- **Find & replace across the book** (ED-09, `Cmd/Ctrl+Alt+F` or the book menu): the dialog first flushes every pending save (and refuses to continue while a save has failed or a section is stale), so the search sees what was typed; matches are listed per section in reading order with checkboxes; replacing sends the chosen section ids. After a replace the client drops the savers of the changed sections and bumps `contentEpoch`, which makes the open editor re-read its section from the server instead of saving old text over the replacement. Earlier text is in each section's `before-replace` snapshot (ED-10).
- **Passage notes (M13, `features/notes/`).**
  - *Saving:* creating, deleting and reattaching a note send the section text with the request (`SectionSaver.commit`): pending text is saved first, nothing else is sent while the request runs, and on failure the text is kept and the mark removed. Note text edits use the note's own `rev` (`409 NOTE_STALE`). Unsaved note text is kept in a page-wide draft store, counts as unsaved work for `beforeunload`, and can be copied.
  - *Panel:* which notes are present, and their order, come from the open editor; missing and deleted notes are listed separately.
  - *Clipboard:* `transformCopied` and `transformPasted` remove note marks, so copy, paste, drag-out and pasted HTML carry prose only. Cutting a note's whole passage also puts a random token on the clipboard under `application/x-novelstudio-transfer`; the passage with its marks stays in page memory for 10 minutes. Pasting that token once in the same book restores the marks, then saves both sections and calls `POST /nodes/:id/notes/transfer`. Anything else (another book or tab, a second paste, an expired token, a failed save or revision check) keeps the prose, leaves the note where it was (shown as missing) and says so. Dragging inside the editor moves the marks with the text.
  - *Undo:* note marks added or removed by note actions are not undo steps. Undoing a paste in another section, or a cut that was pasted elsewhere, can leave a note missing; it is never moved back or taken by another passage, and can be reattached.
- **Snapshots and notes (M13):** every section snapshot also stores the body of each live note anchored in its text. Restoring it restores those bodies (keeping the current ones in note history) after the pre-restore snapshot has captured the displaced text and notes. A note that has since moved to another section stays there. Snapshots without note records change no note. Note edits create no snapshot.

---

## 9. Story maps

`maps.data` JSON (validated by Zod):

```ts
type MapData = {
  nodes: Array<{
    id: string;
    position: { x: number; y: number };
    data: {
      title: string;
      description: string;
      color: string;                 // hex
      storyTime: string;             // free text, '' if unset
      links: Array<{ type: 'node' | 'codex'; id: string }>;
    };
  }>;
  edges: Array<{ id: string; source: string; target: string; label: string }>;
  viewport: { x: number; y: number; zoom: number };
  layoutDirection: 'TB' | 'LR';
};
```

- Saved with the same debounce pattern as the editor (whole JSON per save; maps are small): `MapSaver` (`features/maps/map-saver.ts`) waits 0.8 s after the last change, has one request in flight, keeps the data and retries after a failure, and is flushed when the map is closed and on `pagehide`. Only persistable changes count: dragging saves when the drag ends, selecting does not save, and the user's own pan/zoom saves the viewport. Each save reads the live React Flow viewport with the node positions so a drag near the canvas edge includes the final automatic pan (MAP-08). There is no revision check (see "Map notes" in §5).
- **Unknown keys** (MAP-08, M9): when stored map data is read or a backup is restored, keys this version does not know on the map data, nodes, node data, edges or links count as a problem (`repairMapData`). A stored map is then `damaged` (read-only; saving is `409 MAP_DAMAGED`, so the stored JSON is never overwritten without them); a restore lists them as warnings. A cold backup of a damaged map also carries its stored text in `rawData`, and restore stores that text (link ids remapped with `remapRawMapLinks`) instead of the readable part, so nothing is lost (COLD_BACKUP_FORMAT §4.5). `PUT /maps/:id/data` bodies still go through `mapDataSchema`, which strips React Flow's own keys such as `measured`.
- The query cache holds the newest local state of every map (the canvas writes into it as you edit) and is never refetched, so reopening a map can never show an older copy than the one just edited.
- Limits: 500 nodes, 1,000 edges and 50 links per node; text lengths are in `schemas/map.ts`.
- Edges are directed and unique per source/target pair; self-connections are refused. Deleting nodes or edges can be undone once (a toolbar button restores what was removed last).
- Templates (`shared/map-templates.ts`) only produce the starting nodes, edges and direction; the map stores no reference to its template other than its name in `maps.template`.
- Auto-layout (`shared/map-layout.ts`): dagre with `rankdir = layoutDirection`, using the measured node sizes, then `fitView`. Edges are given to dagre in reverse so siblings keep the order they were created in. Both directions have a toolbar button; choosing one also stores it as `layoutDirection`, which decides where the node handles sit.
- Link display uses the client's computed display titles (`shared/map-links.ts`), never a title stored in the map; a link whose target is trashed shows "<title> (in trash)", missing shows "(missing)". A section link opens `/book/:id/manuscript/:nodeId` and a codex link `/book/:id/codex/:entryId`; trashed and missing links are not clickable. Renaming or moving a section changes the label because the map view reads the same cached tree as the sidebar.
- A single custom node type renders title, `storyTime`, color strip, link chips, and a `+` handle (MAP-09).

---

## 10. Backups

### 10.1 Hot backups

`hot-backup.ts`: on startup (after migrations; skipped only if the database file has not changed since the newest backup, after a WAL checkpoint) and every 60 minutes, if a dirty flag (set by every write in `repos/`, via `HotBackupService.markDirty()`) shows changes since the last backup, run `VACUUM INTO '<data dir>/backups/novelstudio-YYYYMMDD-HHmmss.db'`, then prune to the newest 20. Also run immediately **before** any migration and before a hot-backup restore.

**Restore (HOT-02).** The running server never swaps its own database. `requestHotRestore` validates the chosen file (`db/inspect.ts`: `quick_check`, a `books` table, `user_version` not newer than the latest migration), copies it to `<data dir>/pending-restore.db` (so the keep-20 retention can never delete it), takes a fresh hot backup of the live database, and writes `pending-restore.json` last. At the next start, `applyPendingRestore` runs in `openDataStore` **before the database is opened**, but only when the caller passes `applyPendingRestore: true`, which only the server (`src/server/index.ts`) does (M9). The CLI scripts never apply it: with a restore pending, `restore:cold` and `seed:dev` refuse with exit code 1 (`refuseIfRestorePending`, checked before the database is opened) because what they write would vanish at the next start, and `backup:cold` runs but notes that it backs up the current database, not the pending one. When applied, it re-validates the staged file, moves the old `novelstudio.db`, `-wal` and `-shm` together into `backups/replaced-YYYYMMDD-HHmmss/` (never deleted, so text typed after the request is still recoverable), renames the staged file into place and removes the marker; a failed rename puts the old files back. If the staged file is no longer valid, the current database is kept and `pending-restore.failed.json` records why (shown in Settings until dismissed). A marker whose staged file is already gone (crash after the swap) is treated as applied. The normal startup then runs: migrations (with their own pre-migration backup for an older schema) and the startup hot backup. Images are not part of a hot backup: restoring only replaces the database, and image files stay where they are.

### 10.2 Cold backup

Format: [COLD_BACKUP_FORMAT.md](./COLD_BACKUP_FORMAT.md). Implementation in `services/cold-backup.ts`, shared by the API and the CLI scripts.

**Export(bookId, dir), v1 file (deprecated writer, `ColdBackupService.exportBookV1`; since M12 new exports are v2 folders, see below):**

1. Resolve `dir` (saved setting or one-off). Validate: absolute and not inside the data dir, the real data dir or the source folder (`COLD_BACKUP_LOCATION_INVALID`); exists and writable (write+delete a probe file), or missing with an existing writable parent (the folder is then created at write time, not during the check). Anything else → `COLD_BACKUP_LOCATION_UNAVAILABLE`. A failed check writes nothing, anywhere, and does not touch `config.json`.
2. In one read transaction, load the book, all nodes (live + trashed), codex, maps, foreshadows, occurrences, assets metadata, and optionally snapshots.
3. Build the document: nested manuscript tree in reading order, each node with `displayTitle` (from `numbering.ts`) and `plainText`; trash as a flat list; assets read from disk and base64-encoded with `sha256` verified against the DB value (mismatch → include anyway, add to `warnings`). Each section carries `headerAssetId` (M11) and its `content` carries `image` nodes unchanged. **Size guard (IMG-14):** before any file is read or written, if the book's image bytes exceed `COLD_BACKUP_MAX_IMAGE_BYTES` (300 MB, `shared/cold-backup.ts`; tests lower it through the service context) the export fails with `413 COLD_BACKUP_TOO_LARGE` naming the book and its image total, and writes nothing; a `RangeError` from `JSON.stringify` is turned into the same error. An automatic daily backup reports it like any other failure.
4. Validate with the Zod schema in `src/shared/schemas/cold-backup.ts`.
5. Serialize with `JSON.stringify(doc, null, 2)`; compute SHA-256 of the bytes.
6. Write `<dir>/<book-folder>/<file>.tmp` → `fsync` → rename to final name → `fsync` directory. Write `<file>.sha256` the same way, in `shasum` format: `<hex>  <file name>`. The book folder is the existing folder ending in `__<id8>`, else a new one. A file name that already exists (two exports in one second) gets `-2`, `-3`, … after the timestamp; an existing backup is never overwritten.
7. Re-read the final file, verify hash, parse, and compare `stats` with what was exported. Failure → delete the new files (and folders this export created), report error.
8. Update `config.json → coldBackup.last[bookId]`. Apply retention only if `keepNewestPerBook` is set, and only to files matching this book's ID in that folder.

Trash entries are ordered by `deletedAt`, then stale `position`, then id, so the order survives a restore. `content` is exported as stored and is only checked at restore: a section whose text cannot be read is exported with `content: null` and a warning, never blocking the backup.

**Restore(file, dataDir)** for a v1 file (a v2 folder is verified and read separately, below, and then shares everything from the ID remap on through `restoreDocument`)**:** verify sidecar hash if present (warn on mismatch) → parse → check `format`/`formatVersion` (run upgraders for older versions; refuse newer) → Zod validate → if `book.id` exists in the target DB, build an old→new ID map for **every** entity and rewrite all references (`parent_id`, `cover_asset_id`, `image_asset_id`, map node links, occurrence `node_id`, `foreshadowAnchor` marks inside content, and — M11 — `image.attrs.assetId` in section **and** snapshot content plus `headerAssetId`) → write assets to disk with verified checksums → insert everything in one transaction → run `assertTreeInvariants` → done. On any error, roll back and delete written asset files. Details: `settings.display.backgroundImageAssetId` follows the same asset remap as the cover (removed with a warning if the image is not in the file), restored images keep the file's order, an `image` node whose asset is not in the file is **kept** (it shows as missing) with one warning per section, a `headerAssetId` whose asset is not in the file becomes `null` with a warning, a file without `headerAssetId` reads as `null`, a `RangeError` from `JSON.parse` of a huge file is `400 INVALID_BACKUP` with a clear message, images are re-sniffed (an SVG or any non-image is skipped with a warning) and their file names are sanitized; section `content` that fails the ED-02 schema is rebuilt from `plainText` with a warning; a trashed section whose original parent is unknown goes to the root with a warning; `plainText` and `wordCount` are recomputed; codex categories and entries are restored with every id remapped (`categoryId`, `imageAssetId`), field keys and labels that break the rules are repaired and an entry whose category or image is missing is skipped or loses the image, each with a warning; maps are restored with new map ids and every node/codex link rewritten through the same ID map (node and edge ids inside a map are local to it and stay as they are), unreadable nodes, edges and links are left out and an unknown template becomes `blank`, each with a warning; a link whose target is not in the file is **kept unchanged** and reported once in the restore warnings, and because the map view resolves links inside its own book it shows "(missing)" every time the map is opened, so the information is never silently lost; foreshadows are skipped with a warning until their milestone adds them. The book keeps its original `createdAt`/`updatedAt`.

**v2 folder export (M12; `services/cold-backup-v2-export.ts`).** `exportBookV2(ctx, bookId, baseDir, baseExists, options)` is the one writer behind manual export, export-all, the CLI and the daily backup (`ColdBackupService.writeBook`, which then applies retention). Format: COLD_BACKUP_FORMAT §9.

1. **One consistent view.** `db/snapshot-reader.ts` opens a second, read-only connection on `novelstudio.db`, starts a read transaction and reads once, so every later read on it comes from one WAL snapshot while the app keeps saving and the export awaits file writes (better-sqlite3's `db.transaction()` is synchronous and cannot do that). While it is open SQLite cannot checkpoint past that snapshot, so the WAL may grow until the export ends; the hourly hot backup (`VACUUM INTO` on the main connection) is independent of it, and a pending hot restore is applied at startup before any connection exists, so the two never overlap. It is closed as soon as the last row has been read (before the read-back), and again in a `finally` on failure. Values that pass validation are written exactly as stored, never as Zod's rebuilt copy, which drops keys such as `__proto__`.
2. **Bounded memory.** Structure first (`listNodeMetas`: every section without its text), then one section, entry, map, thread, snapshot or image at a time (`repos/cold-backup.ts`), each streamed to disk through `cold-backup-v2-files.ts` (parts of at most `maxFileBytes`, a SHA-256 per physical file, `fsync` per file). Images are copied in 1 MiB chunks. Index pages are built last, from the sizes of the files they describe. A record that is too long becomes side files and `$cont` records by the format's own rules, so size never fails an export.
3. **Asset lock.** `services/book-export-lock.ts` is an in-process registry: while a book is exported, `LibraryService.purge` refuses (`409 BOOK_EXPORT_RUNNING`). Today that is the only code that deletes asset files (images are never replaced or removed one by one); any future code that does must call `assertBookNotExporting` first. The lock cannot see a purge by another process (`npm run backup:cold` next to the running app). Purge commits the deletion of the rows before it removes the files, so an export that finds an image missing checks the live database: if the book is gone, the export fails with `404 NOT_FOUND` and nothing is published, instead of a backup without its pictures.
4. **Publication.** Everything is written into a hidden `.<final name>.partial-<8 hex>` folder next to the final name, every directory is flushed, then `cold-backup-v2-verify.ts` re-reads and hashes every physical file; only then is the folder renamed to an unused final name (`-2`, `-3` … on a collision), the parent flushed and `coldBackup.last` updated. A failure removes only this export's own folder (plus book or backup folders it created); leftover partial folders are never counted and never removed. Full disk (`ENOSPC`/`EDQUOT`) is `507 COLD_BACKUP_DISK_FULL`; any other file-system error `COLD_BACKUP_WRITE_FAILED` with the system's message; an internal problem (a bounded file over its limit, a record that cannot be cut) is `BACKUP_INVALID`, never presented as a size problem. An image the data folder cannot read (other than a missing file, which is a warning) is `EXPORT_FAILED` naming the image, never a write failure. A failed clean-up never hides the original error, and the parent of every folder the export created is flushed before publication.
5. **One verifier** (`verifyColdBackupV2(folder)`) for the export read-back, `verify:cold` and restore: it never follows a symbolic link, accepts only paths the format defines, demands exactly the file set the structure implies, checks part counts and sizes, the checksum pages and every hash, every record against its schema, the cross-file rules and the manifest's counts. Problems carry a kind (`structure` or `checksum`) so restore can offer an override only for the second.
6. **No aggregate image limit (IMG-14)** on the v2 path; the upload limits are unchanged and the v1 writer keeps its 300 MB guard.

**Restore of a v2 folder (M12; `services/cold-backup-v2-restore.ts`).** `restoreColdBackupFolder(db, paths, folder, options)` first runs `verifyColdBackupV2`. Any `structure` issue refuses with `400 INVALID_BACKUP` (or `UNSUPPORTED_FORMAT_VERSION` for a newer manifest) whatever the caller asks; only `checksum` issues can be overridden: without `ignoreChecksum` they are `409 CHECKSUM_MISMATCH` and nothing changes, with it the result has `checksumOverridden: true`. The folder is then read with `FolderReader` into the same entity shape as a v1 file (sections with their rebuilt tree, maps, codex, threads, snapshots; each image stays on disk as a loader) and handed to `restoreDocument`, the one restore path shared with v1: duplicate-id checks, the all-or-nothing ID remap, repairs and warnings are the same code. Memory: text rows are held as in v1; images are read, checked and written **one at a time** (one image must fit in memory, the largest single value the app stores; there is no size cut-off, as in v1), so a book with gigabytes of images does not need them in memory. On any failure the transaction rolls back and only the image files staged by this restore are removed. The folder is read twice (verification, then restore). The verifier returns the hash of every file its hash pass read (`fileHashes`), and every later read, both the verifier's own structure pass and the restore, must hash to exactly those bytes (`FolderReader.expectHashes`): not to `SHA256SUMS`, which a later edit could rewrite too. Any difference is `409 BACKUP_CHANGED_WHILE_READING`, which no override skips, so what is restored is byte for byte what was verified. Files are opened without following a symbolic link (`O_NOFOLLOW`) and must be regular files once open, which also covers a file swapped for a link after the scan. Text is decoded as strict UTF-8 that keeps a leading U+FEFF (it is stored text, not a byte-order mark); invalid UTF-8 in any file is a structure problem. The verifier's issue list is capped at 25 but always keeps the first structure problem, so a folder with many changed files can never pass as checksum-only.

**Retention (COLD-06, COLD-16).** Only when `keepNewestPerBook` is set, only after a successful export, only in that book's own folder. A backup counts only when it names this book's **full id**, because two books whose ids share the first eight characters share one book folder: a v1 file needs its `.sha256` sidecar and the id in its first MiB (`"book": { "id": … }`); a v2 folder needs a regular `manifest.json`, `SHA256SUMS` and `book.json` (at most 1 MiB), whose `id` is compared. Those backups of both formats are counted together by their timestamp and `-N` suffix; the oldest beyond N are removed, never the one just written. Anything else is neither counted nor touched: unknown names, hidden `.…partial-…` folders, a folder missing one of those files, a v1 file without its sidecar, another book's backups and symbolic links. Backups are not verified again before counting (that would re-read every backup on every export), so a partly copied folder that already has all three files (a sync still in progress) can still count towards N; the app itself only creates a final name after verification. A retention failure is a warning on the finished export, never a failed export.
**Automatic daily cold backup (COLD-11).** Off by default (`coldBackup.autoDaily`, a Settings checkbox). When on, `ColdBackupService.runAutoDaily()` (async) runs once after the server starts listening: if today's local date already has a successful run it does nothing; otherwise it checks the location (nothing is written if it is unavailable) and exports, with the normal `writeBook` path (the v2 writer: verified folder, published by rename, never overwritten, retention only if configured), every live book whose `updated_at` is newer than its `coldBackup.last` entry or that has none. The outcome (`{ date, at, ok, message }`) is stored in `config.json → coldBackup.autoDailyLast` and shown in Settings; a failure (unplugged drive, no folder set, a book that failed) is recorded as `ok: false`, so the next start on the same day retries, and books already backed up are not exported again.

**Folder picker (`choose-folder`)**: the server runs `osascript -e 'POSIX path of (choose folder with prompt "Choose a folder")'` with a fixed argument list (no string interpolation of user input) and returns the path; cancel → `null`. Only on macOS; elsewhere the text field is used.

Passage notes (M13) add `notes.jsonl` and note records on snapshots to a v2 folder when the book has notes (COLD_BACKUP_FORMAT §10). Hot backups include the note tables like any other.

---

## 11. Foreshadow analysis (`src/shared/foreshadow.ts`)

```
analyzeForeshadows(nodes, threads, { dormantAfter = 10 }):
  order = reading-order index of each live node (depth-first, pre-order); chapterIndex = number of
          numbered chapters at or before it (a scene counts as its chapter, a prologue as 0)
  for each thread:
     live = occurrences whose node is live, sorted by order
     orphaned = occurrences whose node is trashed, under a trashed parent, missing or NULL → ORPHANED
     setups, payoffs = filter live by role
     if payoffs and not setups                                      → PAYOFF_WITHOUT_SETUP
     if setups and payoffs and order(first payoff) < order(first setup) → PAYOFF_BEFORE_SETUP
     if setups and not payoffs and status != 'abandoned'            → SETUP_WITHOUT_PAYOFF (info level)
     consecutive live occurrences with chapterIndex gap > dormantAfter → DORMANT
  return warnings[] with { id, threadId, kind, level, message, nodeIds, occurrenceIds }
```

There is at most one warning per thread and kind (`id = threadId:kind`), so the id stays stable while sections are dragged around. `nodeIds` are the sections to badge: for `PAYOFF_BEFORE_SETUP` the payoffs before the first setup plus that setup; for `DORMANT` both ends of each long gap. The input is the whole tree including trashed nodes (`TreeNode[]`) and the threads with their occurrences; the pure helpers `computeReadingOrder`, `newWarnings` and `warningsByNode` sit beside it.

Runs on the client after every tree or foreshadow change, from the cached tree (optimistic moves included) and the cached threads, so a drag shows or clears a warning at once. The previous result is diffed by warning `id` to show a toast for newly created warnings of level `warning` (FS-06); the first result after a book loads never toasts, and `info` warnings never toast. A toast that comes right after another notice with an action (trashing a section: "Restore") is merged into that notice so its button stays. Warnings appear in the Foreshadowing view, as a badge on the affected sidebar rows, and in the right panel's "Foreshadowing in this section" list. The dormancy threshold is edited in the Foreshadowing view and stored in the book settings.

**In-text anchors (M7b):** a Tiptap mark `foreshadowAnchor { occurrenceId }`. On every content save the server extracts anchor IDs from the content and, in the same transaction: sets `node_id` of those occurrences to this node (handles cut/paste between sections), sets `anchor_state = 'present'`; anchored occurrences previously pointing to this node but no longer found get `anchor_state = 'missing'`. The same extraction runs when a snapshot is restored (`syncAnchors` in `repos/foreshadows.ts`, pure id helpers in `shared/foreshadow-anchors.ts`).

Rules: `occurrenceId` must be a UUID (content schema). Only occurrences of the same book are touched, so text pasted from another book cannot take one over; unknown ids (for example of a deleted occurrence) are ignored and the mark stays in the text without effect. If the same id appears in two sections (a copy instead of a cut), the section saved last owns the occurrence. Duplicating a section strips the anchors from the copy, so the original keeps them. Cut and paste inside the app keeps the anchor because `cleanPastedHtml` lets a UUID-shaped `data-foreshadow-anchor` attribute through. The mark can overlap other anchors and does not grow when typing at its edge. A present anchor decides the section: the occurrence's section cannot be edited by hand until the anchor is missing. Highlighting is a client-only decoration in the thread's color and a per-browser toggle (`localStorage`), never stored in the content. The mark is created by the client: *Mark as setup/hint/payoff* first creates the occurrence (excerpt = selected text) through the normal occurrence API, then applies the mark; `anchored` turns on at the next save. Restore rewrites anchor ids in section and snapshot content through the same old→new ID map as every other reference.

---

## 12. Import

- **Cold backup**: `Restore` above (always as a new book).
- **TXT/Markdown** (`import-split.ts`): decode UTF-8 (strip BOM; fall back to GB18030 if invalid UTF-8 and a Chinese decode succeeds), normalize newlines, split on heading lines matching:
  - `^\s*第[0-9０-９一二三四五六七八九十百千万零〇两]+[章回节卷部篇](.*)$` (the captured rest is the title, checked by the rule below)
  - `^\s*(Chapter|CHAPTER)\s+([0-9]+|[IVXLCDM]+)\b[\s.:—-]*(.*)$`
  - `^#{1,2}\s+(.*)$` (Markdown only)

  A `第…` line is a heading only if the rest of the line after `第<number><marker>` (the title) passes this rule (M9), so prose such as `第二节课下课后，她走出教室。` or `第二部手机响了。` is not split: the title is empty, **or** starts with a separator (space, full-width space, `：`, `:`, `、`, `．`, `.`, `—`, `-`), **or** is at most 20 characters and contains no `，`; **and** it does not end with `。`, `！`, `？`, `；` or `…` (closing quotes `”`, `」`, `』` ignored).

  Kind mapping: `第…卷/部/篇` → volume; `第…章/回/节` and `Chapter N` → chapter; Markdown `#` → volume **only if** `##` headings also exist, otherwise every heading → chapter. Text before the first heading becomes an unnumbered "Front matter" chapter. Chapters after a volume heading become that volume's children. Titles strip the detected number (it is recomputed). Paragraphs become Tiptap paragraphs; Markdown inline `**bold**`/`*italic*` is converted, everything else stays plain text. Implementation details (M8): every non-empty line is one paragraph; a line of `***`, `---` or `___` (also spaced, e.g. `* * *`) becomes a scene break; a line longer than 100 characters is never a heading (so body text that happens to start with `第三章…` is not split); a `# Chapter 3: Title` heading keeps only `Title`; a heading longer than 200 characters is shortened with a warning; a file with no heading, or with detection off, becomes one chapter titled with the book title; more than 3,000 detected sections is refused (detection is almost certainly wrong). A file with `第…章`-style headings suggests the Chinese numbering preset (stored as the new book's structure), otherwise the English one. Files over 25 MB are refused, never truncated, and the dialog warns before uploading.
- Preview first (server returns the proposed structure without writing); commit in one transaction.

---

## 13. Security

- `server.listen({ host: '127.0.0.1', port })`. Never `0.0.0.0`.
- `onRequest` hook: reject if `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding protection); for non-GET requests also require `Origin` to be one of those (or absent for CLI/tests).
- Body size limits: JSON 25 MB (large chapters), multipart images 20 MB, text/Markdown import 25 MB, cold backup import 1 GB.
- The manifest and icons are static files from the same origin; the Host check applies to them like everything else, and the CSP needs no change (`manifest-src` falls back to `default-src 'self'`).
- Asset uploads: sniff magic bytes; allow PNG/JPEG/WebP/GIF only; serve with the stored MIME, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'`.
- Pasted images are never fetched (M11): clipboard and drop HTML is parsed with `DOMParser` (inert), every foreign `<img>`/`<picture>` is removed, and only our own `figure[data-ns-image]` form is accepted. Image files are uploaded to the local server like any asset (type sniffed, 20 MB cap).
- File system writes only into the data dir and the validated cold backup folder; file names are generated, never taken from user input (user titles are slugified, see COLD_BACKUP_FORMAT §2).
- App CSP: `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'` (Tiptap/React Flow inline styles); no external hosts.
- The only way a page can end the process is `POST /api/server/shutdown`, which the Host and Origin checks above cover.
- No telemetry, no update checks, no CDN assets.

---

## 14. Testing strategy

| Layer | What | Where |
|---|---|---|
| Unit (Vitest) | tree validate/apply/invariants, numbering (incl. `{n:cn}` table), word count (EN/ZH/mixed), plain-text extraction, content schema, foreshadow analysis, import splitting, cold-backup names/stats, autosave state machine (`src/client/features/editor/autosave.test.ts`) | `src/shared/**/*.test.ts` |
| API (Vitest + `app.inject`) | CRUD, move persistence, stale revision 409, migrations from empty DB, hot backup created, cold backup export → restore **round-trip equality**, location-unavailable error, ID remap on restore | `src/server/**/*.test.ts` |
| Property test | 1,000 random valid/invalid moves on a random tree; invariants always hold; invalid ones rejected | `tree.property.test.ts` (plain loop with seeded RNG; no extra dependency) |
| E2E (Playwright) | PRD §13 scenarios, starting with drag Ch4 above Ch3, autosave on rapid switching; M8: focus mode, find & replace, display settings, text import, export, hot backup list, daily cold backup setting | `tests/e2e/` |

Round-trip equality means: export book A → restore into an empty data dir → export again → the two documents are identical except for `exportedAt`, `app`, and (if remapped) IDs.

---

## 15. Launcher and installable app (M8)

- **`NovelStudio.command`** (executable, repo root): `cd`s to its own folder, checks `GET /api/health` on `PORT` (default 4317); if the production server answers (`"status":"ok"` **and** `"mode":"production"`) it only opens the browser. If anything else answers on the port (a development server, or another program), it prints "Port 4317 is used by a NovelStudio development server (or another program). Stop it, or set PORT." and waits for Return, without opening the browser or starting a second server (M9). Otherwise it finds `node` (adding the usual Homebrew/Volta/nvm locations to `PATH`, since a window opened from Finder has a minimal one), refuses to run without `node_modules`, runs `npm run build` when `dist/server/index.js` is missing or any file under `src`, `index.html` or `public` is newer, then starts `npm start` **in the foreground** of the Terminal window (Ctrl+C or Settings → Server stops it, and the script says when it has) while a background loop opens the browser as soon as the health check passes. `PORT` and `NOVEL_DATA_DIR` from the environment are passed through, which is how it is tested against a temp data directory. It never writes anywhere itself.
- **PWA**: `public/manifest.webmanifest` (name, `start_url` `/`, `display: standalone`, theme colors, two PNG icons 192/512 in `public/icons/`) is linked from `index.html`; Vite copies `public/` to the root of `dist/client`, so Fastify serves `/manifest.webmanifest` and `/icons/*`. There is deliberately **no service worker**: the app already runs locally, desktop Chrome/Edge offer *Install app* from the manifest alone, and a worker would add a cache that could serve stale code. Installing only creates a window and Dock icon; the server must be running.
- **Stopping from the interface** (M14, SRV-01..03). `services/server-lifecycle.ts` decides when; `index.ts` supplies the actual stop, the same `app.close()` then `store.close()` that Ctrl+C runs, after any automatic cold backup still being written. A requested stop sends `stopping` to every window, waits 2 s for them to flush pending saves, then waits until no request is being handled. With `stopWhenClosed`, the same happens 15 s after the last event stream closes. No extra backup is taken: the next start makes one if anything changed (HOT-01).
- **One connection per browser.** `stores/server-connection.ts` holds the event stream in whichever window has the `novelstudio-server-connection` Web Lock and passes its state to the others by `BroadcastChannel`. A browser allows only about six connections to one address, so one stream per window would in time leave none for saving. When that window closes, the next takes over within the 15 s. From M16 the same stream carries the messages of §17.2.

---

## 16. Interface language (M10)

Six languages since M15 (§16.1), switchable at any time (PRD §12.1). No i18n library and no stored data involved.

- **Dictionaries.** `src/client/i18n/en.ts` is the source of truth: a flat `as const` object of message keys (`'library.newBook'`, `'editor.status.saving'`, …), composed from one file per area in `messages/` (each holds all six languages side by side: `en`, `zh`, `zhTW`, `ja`, `ko`, `fr`). `zh-CN.ts`, `zh-TW.ts`, `ja.ts`, `ko.ts` and `fr.ts` are typed `Record<MessageKey, string>`, so a missing or extra key is a compile error. Placeholders are `{name}`; plurals are `.one` / `.other` key pairs chosen with `Intl.PluralRules` when the call has a numeric `count` (which is also grouped by locale). A key missing from a language falls back to English.
- **API of `i18n/index.ts`.** `t(key, params?)` for code outside React (it reads the current language), `useT()` for components (re-renders on a language change), `formatNumber`, `formatDate`, `formatDateTime`, `formatWords`, and `apiErrorMessage(error)`. Bare `toLocaleString()` and `Intl.*(undefined, …)` are not used for interface text.
- **Locale store.** `stores/locale.ts` (Zustand) persists the choice in `localStorage` under `novelstudio:locale`. On first start the browser's language decides (§16.1); an unreadable stored value counts as unset. A change sets `document.documentElement.lang` and `document.title`. The switch lives in **Settings → Language**, titled in the current interface language. Switching re-renders text only: nothing is keyed on the language, so the editor and its savers are never remounted.
- **Lint guard.** `eslint.config.js` forbids, for `src/client/**/*.tsx`, JSX text containing a letter (Latin with accents, kana, Han or hangul), and string/template literals in the JSX attributes `title`, `placeholder`, `aria-label`, `alt` and `label`. Exceptions (the product name, key names) need an `eslint-disable-next-line` comment with a reason. Text built in `.ts` files (notices, `confirm()` text) is reviewed by hand.
- **Errors.** `shared/error-codes.ts` lists every `code` the server can return (`ApiError` is typed with it; a test scans the server source for codes it does not list). The client has an `errors.<CODE>` message for each, plus `NETWORK` and `UNKNOWN` raised by the client itself. Codes whose server message carries details (a validation path, a backup problem) show the translated sentence followed by the server's text. An unknown code shows the server's message.
- **Text the app creates** (`shared/seed-text.ts`, pure data): default Codex categories and field labels (field **keys** never change; the "characters in this section" detection keys on the `aliases` field), map template titles and node titles, the default map title, the copy suffix, the *Front matter* title and the restored-book suffix. It is created in the language of that moment (§6) and never rewritten when the language changes.
- **Names that belong to the app, not to the book** (section kinds, statuses, template names, foreshadow roles, statuses and warnings, themes, `(untitled)`) are translated when shown. A foreshadow warning is built on the client from its `kind` and `threadTitle`; the English `message` is only the fallback. `computeDisplayTitles` and `map-links` take the `(untitled)` / `(missing)` texts as parameters with English defaults.
- **Stays English** (I18N-10): the cold backup `_readme` and JSON keys, CLI output, server logs, the `beforeunload` prompt, sentences the server builds itself (folder validation, backup verification problems, export, import and restore warnings, the automatic-backup message), and the user guide. Native controls such as **Choose File** follow the browser's own language.
- **Rule.** Stored data is never translated or rewritten by a language change: titles, text, Codex names and labels, map contents and numbering formats stay exactly as saved.

### 16.1 Six interface languages (M15, I18N-11..13)

- `shared/schemas/locale.ts` holds the one locale list and Zod enum: `en`, `fr`, `ja`, `ko`, `zh-CN`, `zh-TW`, sorted by code, which is also the order of the Settings picker. The picker, typed dictionaries, seed text and every §6 `locale`/`lang` parameter use it, including multipart imports. A missing API value still means English; an unsupported explicit value still fails validation.
- A valid stored choice comes first. Otherwise `matchBrowserLocale` reads the browser tag with `Intl.Locale`: for Chinese the script decides (`Hant`/`Hans`), then the region (`TW`, `HK`, `MO` → `zh-TW`), then `zh-CN`; English, Japanese, Korean and French match by base language; malformed or unsupported tags give `en`. The storage key is unchanged.
- English keys are the contract for each area; a test checks every language for the same keys and placeholders, for untranslated English in the CJK languages, for Simplified characters in 繁體中文, and for French no-break spaces. Numbers, dates and plurals use `Intl`; a plural category without its own key (French `many`) uses `.other`.
- **Glyphs.** Chinese, Japanese and Korean draw many shared characters differently, so `tokens.css` swaps the CJK fallback fonts of the interface font choices with `:lang()`. Only system fonts are used. The manuscript's per-book font stacks (`schemas/display.ts`) are unchanged.
- `usesChinesePreset` gives `zh-CN` and `zh-TW` the existing Chinese numbering preset (its stored scene label stays `场景`); the other languages use the English preset. File-based import preset selection is unchanged. No per-book locale, migration, backup format change or new dependency.

## 17. Local CLI and window control (M16)

### 17.1 Command contract (M16A, CLI-01..04)

`src/cli/` is the command entry point (`npm run -s cli -- <command>`), using `node:util` argument parsing and `node:http`. `commands.ts` is the command table, `run.ts` checks and sends, `client.ts` makes one request. Response and request schemas are in `src/shared/schemas/cli.ts`.

It connects only to `127.0.0.1`: port 4317 expecting a production server, or with `--dev` port 4318 expecting a development one; `--port` overrides the port. Before anything else it reads `/api/health` and requires `app: "novelstudio"` and the expected mode. Redirects are not followed, a request is never repeated, and it never starts a server, opens SQLite or reads a data directory.

| Commands | Contract |
|---|---|
| `books list`, `tree`, `section read`, `search`, `codex list`, `maps list`, `foreshadow list [--unresolved]` | Saved state only. Search returns section ID, revision, context and a range: UTF-16 offsets into the section's plain text (`src/shared/passage.ts`, the same text as `docToPlainText`). "Unresolved" means planned or planted. |
| `books create`, `section create/rename/move/edit/trash`, `codex create/edit`, `backup` | Exactly one of `--dry-run` and `--apply`. Prose and field values are JSON on stdin. |
| `export --format md\|txt` | The reader export (§ `GET /books/:id/export`), printed exactly, or `{ fileName, content }` with `--json`. |
| `windows list`, `open`, `navigate`, `highlight`, `view`, `focus` | What an open window shows, never what is stored (§17.3). |

`--json` prints one line: `{"version":1,"ok":true,"data":…}` or `{"version":1,"ok":false,"error":{"code","message"}}`. Diagnostics go to stderr. Without it, control characters in book text are replaced before they reach a terminal.

| Exit | Meaning |
|---|---|
| 0 | Done |
| 1 | Unexpected error |
| 2 | Wrong usage or invalid input |
| 3 | No server, the wrong server or mode, or it is stopping |
| 4 | Conflict: stale revision or precondition, passage mismatch, a window busy or (before a write) silent. Nothing changed |
| 5 | Refused: not found, a passage that cannot be reworded, pending restore, no or several possible windows, control off, and other rules |
| 6 | Unknown outcome: a write or window action was sent and no usable answer came back. Look before trying again |

The flags protect against mistakes. They do not sandbox another program that has local access.

### 17.2 Safe writes and live updates (M16A, CLI-04/07)

**Writes** (`services/automation-write.ts`), one at a time:

1. Refused while the server is stopping or a hot restore is pending.
2. Rehearsed: the whole change runs in a transaction that is rolled back. A preview stops here, so it leaves no row, snapshot or file and does not mark the hot backup dirty. A request that would fail never disturbs a window.
3. Windows are asked (below) if something existing changes.
4. Run again in one transaction, with every precondition checked inside it: `rev` for prose (also needed to preview, since a range means nothing without it), the tree token for move and trash, the current title for rename, `updatedAt` for codex entries, and the section ID repeated for trash.
5. Windows are told what changed, then released.

A passage edit replaces text within one run of equal formatting in one paragraph. It adds no paragraphs or line breaks and refuses to remove all the text a passage note or foreshadowing anchor is on; marks, anchors and images are otherwise untouched. The text before it is kept in a `before-replace` snapshot, with its notes, in the same transaction. Codex entries have no history, so their edit returns the old values.

**Open windows** (`services/window-hub.ts`, `client/features/automation/`). The event stream of §15 (one per browser) carries `hello {connectionId}`, `guard {requestId, affected}`, `changed {bookId, sections, entries}` and `release {requestId}`. The window holding the stream passes a guard to the others by `BroadcastChannel`, counts them by their Web Locks and posts one answer for all. A window is **busy** if what would change has unsaved or failed text, a note draft, a title, synopsis or codex draft, a tree change in flight, or an input method composing. Otherwise it holds those fields read-only until released (or 10 s). The server waits 3 s; any busy, silent or disconnected answer refuses the write. A write also waits 1.5 s after a stream closes, and 2.5 s after the server starts, so that windows can take over or come back.

After `changed`, windows drop clean copies and read them again; a dirty one is never reloaded. After a reconnect they re-read and compare revisions.

### 17.3 Addressing an open window (M16B, CLI-05..07)

Commands `windows list`, `open <bookId>`, `navigate <sectionId>`, `highlight <sectionId> --rev n --range s:e`, `view <manuscript|maps|foreshadow|codex>` and `focus <on|off>`. All but the first take `--window <id>` (the whole id or its first 8 or more characters). They need no `--apply`: nothing stored changes.

**Opt-in.** Each window has an id made when it loads and a toggle beside the server status, off by default. Both live only in the page's memory, so a reload turns control off and gives a new id.

**Finding windows** (`services/window-control.ts`). There is no registry: each command asks. The server sends `roll` over the §15 stream, the connection holder asks the other windows as for a guard, and posts their states with the number that stayed silent. A window with control off reports only its id. With no `--window`, the command goes to the only controllable window; none is `NO_WINDOW`, and several, or any silent window, is `AMBIGUOUS_WINDOW`.

**Acting.** The server first checks the request against stored data (live book and section; for a highlight the revision, and a range that is whole characters within one paragraph), so a request that cannot work disturbs no window. It then sends `act {requestId, windowId, expiresAt, command}` once. Commands are a closed set of typed values; there are no scripts, selectors or addresses. Only the named window acts, once per request id, one request at a time, and never after `expiresAt` (6 s).

The window refuses if control is off, or if it has anything to lose: an input method composing, an open dialog or menu, a title, synopsis, codex or note draft, a focused text field changed since it was focused, a change in flight, or a command-line write in progress. It first saves pending section and map text, and refuses if anything stays unsaved. It then moves with the app's own router. A highlight compares the revision (reopening an older clean copy) and the text at the range, maps the offsets with `passagePositions` in `src/shared/passage.ts`, and adds a decoration that goes after 10 s or on the next edit.

**Answering.** The target posts `done`, `control_off`, `busy`, `stale`, `wrong_view` or `not_shown` with whether it is visible, after what was asked is on screen. The server waits 8 s. No answer is `UNKNOWN_OUTCOME` (exit 6), because the window may still have acted; nothing is queued or sent again.
