# NovelStudio — Cold Backup Format (v1, and the v2 folder format in §9)

A **cold backup** is the last line of defense: a self-contained copy of one book, in plain text and JSON, that contains everything needed to rebuild it, readable by a human or any programming language **without NovelStudio, SQLite, or the data directory**. It is intentionally not optimized for size or speed.

The same format is the app's native project export/import format (PRD `EXP-02`, `IMP-01`).

**The app writes v2, the folder format specified in section 9 (M12). Sections 1–8 describe v1, the older single-file format: the app no longer writes it, but v1 files stay importable and verifiable forever.**

Requirements: PRD §11.4–11.5 (`COLD-01` … `COLD-16`). Implementation: ARCHITECTURE §10.2.

---

## 1. Where files go

```
<cold backup folder>/                              chosen by the user in Settings
└─ <title-slug>__<bookId first 8 chars>/           one folder per book
   ├─ 2026-10-20_184909Z__<title-slug>.novelstudio.json
   ├─ 2026-10-20_184909Z__<title-slug>.novelstudio.json.sha256
   ├─ 2026-10-27_090112Z__<title-slug>.novelstudio.json
   └─ 2026-10-27_090112Z__<title-slug>.novelstudio.json.sha256
```

- Timestamps are UTC (`Z`), so names sort chronologically.
- The per-book folder is matched by the **book ID suffix**, not the title. If the book is renamed, the old folder keeps being used.
- If two exports of one book land in the same second, the later file gets `-2`, `-3`, … after the timestamp (`2026-10-20_184909Z-2__…`); an existing file is never overwritten.
- Nothing is ever deleted unless the user enabled *keep newest N per book*; that setting only touches this book's own `*.novelstudio.json` files and their `.sha256` files.

## 2. Title slug

Used only for file and folder names (never as identity):

1. Unicode-normalize to NFC.
2. Replace `/ \ : * ? " < > |`, control characters, and a leading `.` with `_`.
3. Collapse runs of whitespace into `-`.
4. Trim to 60 characters (do not cut a surrogate pair); empty → `untitled`.

CJK titles are kept as-is (`我的小说__3f2a9c1b/`).

## 3. Integrity sidecar

`<file>.sha256` contains one line in the format produced by `shasum -a 256`:

```
9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08  2026-10-20_184909Z__my-novel.novelstudio.json
```

Verify on macOS without the app:

```sh
cd "<book folder>" && shasum -a 256 -c 2026-10-20_184909Z__my-novel.novelstudio.json.sha256
```

Or with the app's CLI: `npm run verify:cold -- <file>`.

---

## 4. Document structure

Top-level keys appear **in this order** (so `_readme` is the first thing anyone sees when opening the file):

| Key | Type | Description |
|---|---|---|
| `_readme` | string | Plain-English explanation of this file (fixed text, §6). |
| `format` | `"novelstudio.cold-backup"` | Identifies the file type. |
| `formatVersion` | integer | `1` for this spec. |
| `exportedAt` | ISO-8601 UTC string | When the file was written. |
| `app` | object | `{ name, version, dbSchemaVersion }` of the exporting app. Informational. |
| `stats` | object | Counts used to verify the file after writing: `sections`, `trashedSections`, `words`, `codexCategories`, `codexEntries`, `maps`, `foreshadows`, `occurrences`, `assets`, `snapshots`. |
| `warnings` | string[] | Problems noticed during export (e.g. an asset checksum mismatch). Usually empty. |
| `book` | object | Book metadata and settings (§4.1). |
| `manuscript` | Section[] | **Live** manuscript as a nested tree, top-level sections in reading order (§4.2). |
| `trash` | TrashedSection[] | Trashed subtrees (§4.3). |
| `codex` | object | `{ categories: Category[], entries: Entry[] }` (§4.4). |
| `maps` | Map[] | Story maps (§4.5). |
| `foreshadows` | Foreshadow[] | Threads with nested occurrences (§4.6). |
| `assets` | Asset[] | All images, embedded (§4.7). |
| `snapshots` | Snapshot[] \| null | Only when *include snapshots* is enabled; otherwise `null`. |

Keys not yet supported by the exporting app's milestone are still present with empty values (`[]`, `{ "categories": [], "entries": [] }`), so the shape is always the same.

### 4.1 `book`

```json
{
  "id": "3f2a9c1b-7d2e-4b8a-9c11-0a5b6e7f8d90",
  "title": "The Lantern Road",
  "author": "",
  "description": "",
  "coverAssetId": "a1b2c3d4-0000-4000-8000-000000000001",
  "settings": { "structure": { }, "display": { }, "foreshadow": { }, "cover": { "style": "lighthouse" } },
  "createdAt": "2026-10-01T12:00:00.000Z",
  "updatedAt": "2026-10-20T18:40:00.000Z"
}
```

`settings` is the book's full settings object as stored by the app (numbering formats, display preferences, dormant threshold, and the optional built-in cover, `cover.style`, a name only; its artwork is part of the app).

`settings.display.backgroundImageAssetId` (optional, `null` when there is no background picture) is the `id` of one entry in `assets`. Like `coverAssetId` it is an ID reference: restore rewrites it when it regenerates IDs, and removes it with a warning if the image is not in the file. The other display fields (`theme` may be `light`, `dark` or `sepia`, `paragraphSpacing`, `backgroundColor`, `backgroundImageOpacity`) are plain values.

### 4.2 `Section` (manuscript node)

```json
{
  "id": "…",
  "kind": "chapter",
  "title": "Reunion",
  "displayTitle": "Chapter 3 — Reunion",
  "numbered": true,
  "status": "draft",
  "synopsis": "",
  "wordCount": 3120,
  "plainText": "The rain had stopped…\n\nShe did not look up.",
  "content": { "type": "doc", "content": [ ] },
  "headerAssetId": null,
  "rev": 42,
  "createdAt": "…",
  "updatedAt": "…",
  "children": [ ]
}
```

- **Order is the array order.** There is no `position` or `parentId`; nesting and order are explicit, so the structure is obvious to a human reader.
- `displayTitle` is computed at export time from the settings; it is informational and ignored on restore.
- `plainText` is the readable text; `content` is the rich text as ProseMirror/Tiptap JSON and is authoritative on restore. If `content` is missing or invalid on restore, the section is rebuilt from `plainText` (paragraph per blank-line block) and a warning is reported.

- `headerAssetId` (M11) is `null` or the `id` of one entry in `assets`: the section's header image, shown above its title. It is not part of `content`. It was added without a version bump (§8): a file without the key means `null`. `TrashedSection` has it too.
- **Images in the text** are `image` nodes at the top level of `content`: `{ "type": "image", "attrs": { "assetId": "…", "size": "small" | "medium" | "full", "caption": "" } }`. `assetId` is the `id` of an entry in `assets`; nothing else about the picture is stored. Images are not part of `plainText` or `wordCount`. An image whose asset is not in the file is allowed; it shows as missing in the app.
- A section whose stored formatted text cannot be read is exported with `"content": null` and a note in `warnings`; `plainText` is still there.

### 4.3 `TrashedSection`

Ordered by `deletedAt`, then id. A `Section` (with its `children`, which are the descendants that were not trashed separately) plus:

| Key | Description |
|---|---|
| `deletedAt` | When it was trashed. |
| `originalParentId` | Parent ID at the time of trashing, or `null` for root. |

### 4.4 Codex

Categories are in display order and entries are ordered by category, then by position; `position` is informational (restore takes it from array order). `fields` are the entry's own ordered fields: `key` is a stable identifier (renaming a field only changes `label`), `type` is `text` or `longtext`. `fieldTemplate` is the category template that new entries copy.

```json
{
  "categories": [
    { "id": "…", "name": "Characters", "position": 0,
      "fieldTemplate": [ { "key": "name", "label": "Name", "type": "text" } ] }
  ],
  "entries": [
    { "id": "…", "categoryId": "…", "title": "Lin Yao", "summary": "",
      "fields": [ { "key": "personality", "label": "Personality", "type": "longtext", "value": "…" } ],
      "imageAssetId": null, "position": 0, "createdAt": "…", "updatedAt": "…" }
  ]
}
```

### 4.5 `Map`

`{ id, title, template, position, createdAt, updatedAt, data, rawData? }` where `data` is the `MapData` object from ARCHITECTURE §9. Node links (`{ type: "node" | "codex", id }`) refer to IDs in this same file: `"node"` to a section in `manuscript` or `trash`, `"codex"` to an entry in `codex.entries`. Node and edge `id`s inside `data` are local to the map. `position` is informational (restore uses array order). A link whose target is not in the file is restored as it is and the map shows it as "(missing)".

`rawData` (optional string, added after M11 with `formatVersion` still `1`) appears only for a map the exporting app could not fully read (MAP-08: unknown keys or unreadable parts, shown read-only in the app). It holds the map's stored JSON text unchanged; `data` still holds the readable part. Restore stores `rawData` instead of `data`, rewriting only `nodes[].data.links[].id` when IDs are regenerated, so the restored map keeps every part and opens read-only again. A file without `rawData` (older exports, or a map that was fully readable) restores `data` as before.

### 4.6 `Foreshadow`

```json
{
  "id": "…", "title": "The broken compass", "description": "", "status": "planted",
  "color": "#c0841a", "notes": "", "createdAt": "…", "updatedAt": "…",
  "occurrences": [
    { "id": "…", "nodeId": "…", "role": "setup", "excerpt": "", "note": "",
      "anchored": false, "anchorState": null, "createdAt": "…" }
  ]
}
```

`nodeId` may refer to a section in `manuscript` or in `trash`, or be `null` if the section was permanently deleted.

An occurrence with `"anchored": true` is tied to text: the section's `content` (and snapshot `content`) holds a mark `{ "type": "foreshadowAnchor", "attrs": { "occurrenceId": "<occurrence id>" } }` on that text. `anchorState` is `"present"` or `"missing"` (the text was deleted; the occurrence is kept). On restore with new IDs these `occurrenceId` values are rewritten with the occurrence ids.

### 4.7 `Asset`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000001",
  "fileName": "cover.jpg",
  "mime": "image/jpeg",
  "bytes": 183442,
  "sha256": "…",
  "dataBase64": "/9j/4AAQSkZJRgABAQ…"
}
```

To recover an image by hand: copy `dataBase64` into a file and run `base64 -D -i data.txt -o cover.jpg` (macOS).

### 4.8 `Snapshot` (optional)

`{ id, nodeId, content, wordCount, reason, createdAt }`.

---

## 5. Restore rules

1. Verify the `.sha256` sidecar if present; on mismatch, warn and ask before continuing.
2. Require `format == "novelstudio.cold-backup"`. If `formatVersion` is older, run upgraders in order; if newer than the app supports, refuse.
3. Validate with the Zod schema (`src/shared/schemas/cold-backup.ts`).
4. If `book.id` (or any other ID) already exists in the target database, regenerate **all** IDs and rewrite every reference: section nesting, `book.coverAssetId`, `book.settings.display.backgroundImageAssetId`, codex `categoryId` and `imageAssetId`, map node and codex links, foreshadow thread and occurrence ids, occurrence `nodeId`, `foreshadowAnchor` marks inside `content`, snapshot `nodeId`, `image.attrs.assetId` inside the `content` of sections **and** snapshots, and each section's `headerAssetId`.
5. Positions come from array order; `displayTitle`, `wordCount`, `plainText`, and `stats` are recomputed, not trusted.
6. Write assets (checksum verified), insert everything in one transaction, check tree invariants. Any failure rolls everything back.
7. Restore is defensive because the file is untrusted: images are re-checked by their bytes (only PNG, JPEG, WebP and GIF; anything else is skipped), image file names are sanitized, and `content` that does not match the editor's allowed formatting is rebuilt from `plainText`. Images keep the order they have in the file. Everything skipped or repaired is reported as a warning. Codex field keys and labels that break the app's rules are repaired (and over-long values shortened), an entry whose category is missing is skipped, and an entry image that is unavailable is removed from the entry, each with a warning. Map nodes, edges and links that cannot be read are left out (unless the map carries `rawData`, which is stored as it is, §4.5) and an unknown map template becomes `blank`, each with a warning; a map link whose target is not in the file is kept (and warned about) instead of being dropped. Foreshadow threads and occurrences are restored with new ids on a collision (occurrence `nodeId` follows the section remap); an unknown thread status becomes `planned`, an invalid color is reset to the default, over-long text is shortened, and an occurrence whose section is not in the file is kept with `nodeId: null`, each with a warning. An `image` node whose asset is not in the file is kept (it shows as missing in the app), with one warning per section; a `headerAssetId` whose asset is not in the file becomes `null`, with a warning. Data this app version cannot store is skipped with a warning, never silently.
8. The restored book is always a **new** book. Existing books are never modified. Title gets the suffix ` (restored YYYY-MM-DD)` if a book with the same title exists.

---

## 6. `_readme` text (exact)

```
NovelStudio cold backup. This file is a complete, self-contained copy of one book.
- 'manuscript' is the table of contents in reading order; 'children' holds nested sections.
- Each section's readable text is in 'plainText'; 'content' is the same text with formatting (ProseMirror JSON).
- 'displayTitle' shows the chapter number as it appeared when exported.
- 'trash' holds deleted-but-recoverable sections; 'codex' holds characters and worldbuilding;
  'maps' holds story diagrams; 'foreshadows' holds setup/payoff threads.
- Images are in 'assets' as base64 ('dataBase64').
  Sections refer to images by 'assetId' ('image' nodes in 'content') and 'headerAssetId'.
- Restore with NovelStudio: Library > New > Import, or `npm run restore:cold -- <this file>`.
- Format specification: docs/COLD_BACKUP_FORMAT.md in the NovelStudio repository.
```

---

## 7. Reading a backup without the app

Extract the whole manuscript as plain text in reading order (requires `jq`, available via Homebrew):

```sh
jq -r '.manuscript[] | recurse(.children[]) | "\n\n## " + .displayTitle + "\n\n" + .plainText' \
  "2026-10-20_184909Z__my-novel.novelstudio.json" > manuscript.txt
```

List all characters and their fields:

```sh
jq -r '.codex as $c
  | ($c.categories[] | select(.name == "Characters") | .id) as $cid
  | $c.entries[] | select(.categoryId == $cid)
  | "\n# " + .title + "\n" + ([.fields[] | "- " + .label + ": " + .value] | join("\n"))' \
  "2026-10-20_184909Z__my-novel.novelstudio.json"
```

List the images of every section (header image first, then the images in the text, with their captions):

```sh
jq -r '[.manuscript[], .trash[]][] | recurse(.children[])
  | . as $s
  | (if .headerAssetId then [$s.displayTitle + " [header] " + .headerAssetId] else [] end)
    + [(.content.content // [])[] | select(.type == "image")
       | $s.displayTitle + " [" + .attrs.size + "] " + .attrs.assetId
         + (if .attrs.caption != "" then " — " + .attrs.caption else "" end)]
  | .[]' \
  "2026-10-20_184909Z__my-novel.novelstudio.json"
```

Any language with a JSON parser can do the same; the structure above is all you need.

---

## 8. Versioning rules

- Adding an optional key with a default → same `formatVersion`; restore treats a missing key as the default.
- Renaming, removing, or changing the meaning of a key → increment `formatVersion` and add an upgrader `vN → vN+1` in `src/shared/schemas/cold-backup-upgrade.ts` with a fixture test using a real file of the old version from `tests/fixtures/`.
- Old versions stay importable forever.


## 9. Folder format (v2, `formatVersion: 2`)

**Status:** the format is frozen (M12 group A) and implemented: the writer and the verifier (group B, `services/cold-backup-v2-export.ts`, `cold-backup-v2-verify.ts`), and restore, the import UI, the CLI and the shared writer for manual, export-all and daily backups (group C, `cold-backup-v2-restore.ts`). The app writes v2 folders only; the v1 writer remains in the code, deprecated, for fixtures and tests. Sections 1–8 stay the specification of v1 and of every existing backup. v1 files remain importable and verifiable forever; nothing converts an existing export. Requirements: PRD `COLD-12` … `COLD-16`.

A v2 backup is a **folder** holding readable JSON and text, ordinary image files and a checksum list. It carries everything v1 carries (same fields, same meaning, same ID rules), distributed over many small files so that no file, and no single line, is large. The golden fixtures in `tests/fixtures/cold-backup-v2/` are real examples of everything below: `ordinary/` uses the default limits and nothing is split; `split/` uses tiny limits so every rule is exercised.

### 9.1 Limits

| Limit | Value | Meaning |
|---|---|---|
| `maxFileBytes` | 67,108,864 (64 MiB) | Every physical file, including the manifest and the checksum pages, is at most this size, measured in encoded bytes. |
| `maxRecordBytes` | 8,388,608 (8 MiB) | Every line of a `.jsonl` file, newline included, is at most this size. |
| `maxIndexEntries` | 5,000 | An index page lists at most this many entries. |

The manifest declares the limits it was written with (§9.5). A reader uses the declared values, and refuses a manifest whose limits are outside the bounds above (smaller values are allowed down to 4,096 / 256 / 1; the app only writes smaller ones in tests).

**Size never makes an export fail.** A value over a limit is split (§9.3, §9.4) so a backup can always be written. An export fails only for causes the user can act on: an unavailable or invalid location, a full disk, permissions, or an I/O error.

### 9.2 Layout

```
<book folder>/2026-10-20_184909Z__my-novel.novelstudio/
├─ README.txt
├─ manifest.json
├─ book.json
├─ warnings.jsonl                      only if the export noticed problems
├─ manuscript/
│  ├─ index.json                       reading order; later pages: index-0002.json, …
│  ├─ 0001__22290e80/
│  │  ├─ section.json
│  │  ├─ text.txt
│  │  └─ content.jsonl                 absent when the stored formatted text was unreadable
│  └─ 0002__86da67b3/ …
├─ trash/                              same layout; deleted-but-recoverable sections
├─ codex/
│  ├─ categories.jsonl
│  └─ entries.jsonl
├─ maps/
│  ├─ index.json
│  └─ 0001__834d26e9/
│     ├─ map.json
│     ├─ nodes.jsonl
│     ├─ edges.jsonl
│     └─ raw.txt                       only for a map this app could not fully read (MAP-08)
├─ foreshadows.jsonl
├─ snapshots.jsonl                     only when snapshots were included
├─ images/
│  ├─ index.json
│  └─ a1b2c3d4-0000-4000-8000-000000000001.png
├─ blobs/                              only when a string had to move out of a record (§9.4)
│  └─ 00000001.txt
├─ SHA256SUMS                          later pages: SHA256SUMS-0002, …
```

- The folder name is the v1 file name without `.json`: UTC timestamp, the same `-2`, `-3`, … collision suffix, the title slug (§2), and `.novelstudio`. It lives in the same per-book folder as v1 files (§1). A folder still being written is named `.<final name>.partial-<8 hex digits>` (leading dot) and is never a completed backup.
- **No stored value is a path.** Every path above is built from a number, an asset id or a fixed name. Section and map folders are `<position>__<first 8 characters of the id>`, where `<position>` is the 1-based position in reading order, written with at least four digits (more when the collection has more than 9,999 entries). Titles and original image file names never appear in a path (the original name is kept in `images/index.json`). Paths are always lowercase: an id is lowercased where it becomes part of a path (a restored backup may carry uppercase UUIDs), while records keep the id unchanged.
- Order is explicit: the order of entries in the index pages (and of lines in the `.jsonl` files) is the order of the book, as in v1.
- Section trees are stored flat: each index entry has a `depth` (0 = top level). Entry *n* is at most one level deeper than entry *n − 1*, and the first entry has depth 0, so the list is a pre-order walk of the tree.

### 9.3 Physical files and parts

A *logical file* (such as `manuscript/0003__26363a5c/text.txt`) is stored as one physical file of the same name, or, when its bytes exceed `maxFileBytes`, as parts:

```
text.txt.part-0001   exactly maxFileBytes bytes
text.txt.part-0002   exactly maxFileBytes bytes
text.txt.part-0003   the rest (1 … maxFileBytes bytes)
```

- Parts are exact byte slices. A boundary may fall in the middle of a UTF-8 character or of a JSONL record. Joining the parts in order (`cat name.part-* > name`) gives back the original bytes.
- Part numbers have four digits, start at 1 and have no gaps. The plain name and its parts never exist together. A file of 0 bytes is stored as one empty file.
- Only these may be split: `text.txt`, `*.jsonl`, `raw.txt`, `blobs/*.txt` and image files. `manifest.json`, `book.json`, `section.json`, `map.json`, index pages and checksum pages are never split: their size is bounded by the app's own limits (titles, synopsis, description, map node counts), and index and checksum pages are cut into more pages instead.
- Wherever a file's size matters, the JSON holds a `FileInfo`: `{ "bytes": <total bytes of the logical file>, "parts": <number of physical files> }`. `parts` is 1 for an unsplit file and equals `ceil(bytes / maxFileBytes)` (at least 1) otherwise.

### 9.4 JSONL files and oversize values

A `.jsonl` file is UTF-8 without a byte-order mark, one JSON value per line, each line ended by `\n`, no blank lines and no pretty-printing (so a newline never occurs inside a record). Each line is at most `maxRecordBytes` bytes including its newline. Records are read one line at a time, so a reader needs memory for one record, never for the file.

When one logical record would not fit, two rules apply, in this order:

**1. Side file (long string).** If the record is over the limit, every string value longer than `maxRecordBytes / 8` bytes (1 MiB by default) is stored in `blobs/<8-digit number>.txt` (UTF-8, exactly the string) and replaced in the record by

```json
{ "$blob": { "id": 4, "bytes": 15300, "parts": 4 } }
```

`id` is the file number (`blobs/00000004.txt`), `bytes` its size, `parts` the number of physical files (§9.3). Numbers are assigned per export, 1, 2, 3, … in the order the values are written.

**2. Continuation (long array).** If the record is still over the limit, the array in it that serializes largest (anywhere inside it, with at least two elements) is cut: the first elements stay in the record and the rest follow in the next lines as

```json
{ "$cont": { "path": ["occurrences"], "items": [ … ] } }
```

`path` is the way from the start of the record to the array: object keys as strings, array positions as integers. The reader appends `items` to that array. A continuation belongs to the nearest earlier line that is not a continuation, and the file never starts with one. If one appended item is itself too large, it is cut the same way: the item is appended with its own array shortened and the continuation that follows has a longer path, for example `["content", 7, "content"]`, where `7` is the position the item now has. Continuations may carry `$blob` values. Paths refer to the record **as written**: a reader appends all continuations first and only then replaces `$blob` markers by their text.

**Marker words.** An object whose *only* key is `$blob` or `$cont` is a marker. No app data has such an object, but if some did it is written as `{ "$blob": { "literal": <the object> } }` and the reader returns the object unchanged.

Record types of each file are listed in §9.6.

### 9.5 `manifest.json`

Pretty-printed (2 spaces), small and fixed in size. It never lists sections or images; it points at the first page of each collection.

```json
{
  "format": "novelstudio.cold-backup",
  "formatVersion": 2,
  "exportedAt": "2026-10-20T18:49:09.400Z",
  "app": { "name": "NovelStudio", "version": "0.1.0", "dbSchemaVersion": 5 },
  "limits": { "maxFileBytes": 67108864, "maxRecordBytes": 8388608, "maxIndexEntries": 5000 },
  "snapshotsIncluded": true,
  "stats": {
    "sections": 5, "trashedSections": 3, "words": 15, "codexCategories": 9, "codexEntries": 3,
    "maps": 2, "foreshadows": 2, "occurrences": 5, "assets": 4, "snapshots": 1
  },
  "files": {
    "book":            { "bytes": 680,  "parts": 1 },
    "manuscript":      { "bytes": 941,  "parts": 1 },
    "trash":           { "bytes": 574,  "parts": 1 },
    "maps":            { "bytes": 353,  "parts": 1 },
    "images":          { "bytes": 1219, "parts": 1 },
    "codexCategories": { "bytes": 2324, "parts": 1 },
    "codexEntries":    { "bytes": 1973, "parts": 1 },
    "foreshadows":     { "bytes": 1589, "parts": 1 },
    "snapshots":       { "bytes": 357,  "parts": 1 },
    "warnings":        { "bytes": 110,  "parts": 1 },
    "inventoryPages": 1
  }
}
```

- `format` and `formatVersion` are checked before anything else (§9.10).
- `stats` counts the same things as v1 and is compared with what was read.
- `files.manuscript`, `trash`, `maps` and `images` describe the first index page (`<collection>/index.json`). `snapshots` is `null` unless `snapshotsIncluded`; `warnings` is `null` when the export noticed no problems (v1's `warnings` array, as `warnings.jsonl` with one JSON string per line).
- `inventoryPages` is the number of checksum pages (§9.8). A missing page is detected by this count.
- Unlike v1, there is no `_readme` key: `README.txt` is the first thing to open.

### 9.6 Files and records

**`book.json`.** Pretty-printed; exactly the `book` object of v1 (§4.1).

**Index pages** (`manuscript/index.json`, `index-0002.json`, … and the same for `trash`, `maps`, `images`). Pretty-printed:

```json
{ "page": 1, "entries": [ … ], "next": { "bytes": 452, "parts": 1 } }
```

`page` counts from 1, `next` describes the file of the next page (`index-<page + 1, four digits>.json`) and is `null` on the last page. A page lists at most `maxIndexEntries` entries and fits one physical file; a new page starts when either limit would be passed. An empty collection has one page with no entries. Entries:

```json
{ "id": "26363a5c-…", "depth": 2, "kind": "chapter", "displayTitle": "Chapter 1 — Reunion", "dir": "0003__26363a5c" }
```
for `manuscript` and `trash` (`dir` is the derived folder name; any other value is invalid),

```json
{ "id": "834d26e9-…", "title": "Main plot", "template": "plot-tree", "dir": "0001__834d26e9" }
```
for `maps`, and

```json
{ "id": "2e84cc82-…", "fileName": "cover.png", "mime": "image/png", "bytes": 70,
  "sha256": "4977…", "file": { "bytes": 70, "parts": 1 } }
```

for `images`. An image is stored as `images/<id>.<ext>` (`png`, `jpg`, `webp` or `gif`, from `mime`), as parts when over the limit. `sha256` is the hash of the whole logical file, and `bytes` its size, as exported: an image whose bytes no longer match the checksum the app recorded is exported as found, with a warning in `warnings.jsonl` (as in v1). In `trash`, the entries are the trashed subtrees in order (by `deletedAt`, then id), each followed by its descendants.

**`section.json`** (in `manuscript/<dir>/` and `trash/<dir>/`). Pretty-printed:

```json
{
  "id": "26363a5c-…", "kind": "chapter", "title": "Reunion", "displayTitle": "Chapter 1 — Reunion",
  "numbered": true, "status": "draft", "synopsis": "", "wordCount": 12,
  "headerAssetId": "d981f331-…", "rev": 3,
  "createdAt": "…", "updatedAt": "…",
  "text":    { "bytes": 61,  "parts": 1 },
  "content": { "bytes": 335, "parts": 1 },
  "contentForm": "blocks"
}
```

- The fields of v1's `Section` (§4.2) except `plainText`, `content` and `children`.
- `text` describes `text.txt`: the section's plain text (v1 `plainText`) followed by exactly one `\n`, which a reader removes. The newline keeps `cat` from joining two sections.
- `content` describes `content.jsonl`, the section's formatted text exactly as stored (v1 `content`). `contentForm` says how it is laid out:
  - `"blocks"`: the stored object is exactly `{ "type": "doc", "content": [ … ] }` (those two keys, `content` a list). Each line is one top-level block, in order; the reader rebuilds `{ "type": "doc", "content": [ <the lines> ] }`. A document without blocks is an empty file.
  - `"whole"`: anything else (extra keys, a `content` that is not a list, another root, an old or damaged document). The file has exactly one record: the stored object, unchanged (split by §9.4 if it is long). v1 exported such content as stored and restore decided what to do with it; v2 keeps it the same way, so nothing is lost.
- `content` and `contentForm` are both `null`, and there is no `content.jsonl`, when the stored formatted text could not be read at all; v1 stored `"content": null` for the same case, with a warning.
- On the **top** section of a trashed subtree only: `deletedAt` and `originalParentId` (as v1 §4.3).

**`map.json`** (in `maps/<dir>/`). Pretty-printed:

```json
{
  "id": "834d26e9-…", "title": "Main plot", "template": "plot-tree",
  "createdAt": "…", "updatedAt": "…",
  "view": { "viewport": { "x": -10, "y": 20, "zoom": 0.75 }, "layoutDirection": "LR" },
  "nodes": { "bytes": 1525, "parts": 1 },
  "edges": { "bytes": 1078, "parts": 1 },
  "raw":   { "bytes": 2732, "parts": 1 }
}
```

`view` holds every key of v1's `data` except `nodes` and `edges`. `nodes.jsonl` has one node per line and `edges.jsonl` one edge per line, exactly as in `data` (ARCHITECTURE §9). `raw` describes `raw.txt`, the stored JSON text of a map this app version could not fully read (v1 `rawData`, §4.5); it is `null` otherwise. Map position is the order of `maps/index.json`.

**Other JSONL files.** Each line is one record, shaped exactly like the matching v1 object:

| File | Record |
|---|---|
| `codex/categories.jsonl` | one category (§4.4), in display order |
| `codex/entries.jsonl` | one entry (§4.4), ordered by category, then position |
| `foreshadows.jsonl` | one thread with its `occurrences` (§4.6) |
| `snapshots.jsonl` | one snapshot (§4.8) |
| `warnings.jsonl` | one JSON string |

`position` fields inside categories and entries are kept as v1 has them.

### 9.7 Everything v1 holds is kept

| v1 | v2 |
|---|---|
| `_readme` | `README.txt` |
| `format`, `formatVersion`, `exportedAt`, `app`, `stats`, `warnings`, `snapshots` present or `null` | `manifest.json` (+ `warnings.jsonl`, `snapshots.jsonl`) |
| `book` | `book.json` |
| `manuscript` (nested `children`) | `manuscript/index*.json` (depth) + one folder per section |
| a section's `content` | `content.jsonl` (`contentForm` `blocks` or `whole`, §9.6) |
| `trash` | `trash/` |
| `codex` | `codex/categories.jsonl`, `codex/entries.jsonl` |
| `maps` (`data`, `rawData`) | `maps/` (`map.json` with `view`, `nodes.jsonl`, `edges.jsonl`, `raw.txt`) |
| `foreshadows` | `foreshadows.jsonl` |
| `assets` (`dataBase64`) | `images/index*.json` + image files |

Restore rebuilds the same document v1 describes, so §5 (restore rules) applies unchanged to a v2 backup: new IDs on collision with every reference rewritten (including `image.attrs.assetId`, `headerAssetId`, `foreshadowAnchor` marks and map links), positions from order, recomputed text and counts, one transaction, a new book. The two golden fixtures read back as exactly the v1 document they were made from.

### 9.8 Checksums: `SHA256SUMS`

`SHA256SUMS` lists every physical file of the folder **except the `SHA256SUMS` pages themselves**, one per line, in `shasum -a 256` format (64 lowercase hex digits, two spaces, the path relative to the backup folder), sorted by path. The manifest, `README.txt`, index pages and each part are listed, so every byte of the backup is covered. The list is cut into pages on line boundaries, each at most `maxFileBytes`: `SHA256SUMS`, then `SHA256SUMS-0002`, … (`manifest.json` counts them in `inventoryPages`).

Check a backup without NovelStudio, inside the backup folder:

```sh
cat SHA256SUMS* | shasum -a 256 -c
```

(`SHA256SUMS*` expands to the pages in order. Every line must say `OK`.) The shell check proves each listed file is intact; the app's verifier (`npm run verify:cold -- <folder>`) also proves the list is complete: that no file of the folder is unlisted, no listed file is missing, no part is missing, repeated or out of order, and that the structure matches the manifest.

### 9.9 `README.txt` (exact)

```
NovelStudio cold backup (folder format, version 2).
This folder is a complete, self-contained copy of one book. Nothing here needs NovelStudio to be read.
- manifest.json describes the backup; book.json holds the book details and settings.
- manuscript/ lists the sections in reading order (index.json). Each numbered folder is one section:
  text.txt is its readable text, content.jsonl is the same text with formatting (one block per line).
  Print the whole manuscript in order with: cat manuscript/*/text.txt*
  (the * also picks up text.txt.part-0001, ... of a text file over 64 MiB, in the right order).
- trash/ holds deleted-but-recoverable sections in the same layout.
- codex/ holds characters and worldbuilding, maps/ the story diagrams, foreshadows.jsonl the setup/payoff threads.
- images/ holds the pictures as ordinary files; images/index.json lists their original names.
  Sections refer to images by asset id ('image' blocks in content.jsonl, 'headerAssetId' in section.json).
- A file over 64 MiB is stored in parts. Join them in order, into a file outside this folder: cat name.part-* > ~/name
- Check that nothing is missing or changed, inside this folder: cat SHA256SUMS* | shasum -a 256 -c
- Restore with NovelStudio: Library > New > Import, or `npm run restore:cold -- <this folder>`.
- Format specification: docs/COLD_BACKUP_FORMAT.md in the NovelStudio repository.
```

### 9.10 Reading rules, versions and safety

1. Read `manifest.json` first. Refuse anything whose `format` is not `novelstudio.cold-backup`; a `formatVersion` newer than the app knows is refused (`UNSUPPORTED_FORMAT_VERSION`) before anything is read further or changed. A *file* with `formatVersion: 1` is read as v1 (§5); a *folder* with `formatVersion: 2` as described here. Any other combination is refused.
2. A reader accepts only the paths of §9.2–9.4 and never follows a symbolic link (a link anywhere in the folder, or a folder that is itself a link, stops reading before any file is opened). The one file it ignores is Finder's `.DS_Store` when it is a regular file; it is never part of a backup and never read (a `.DS_Store` link is refused like any link). Every file is opened without following a link, so a file replaced by a link after the folder was scanned is refused too. All text, JSON included, must be valid UTF-8 (invalid bytes are a structural problem, never replaced), and a leading U+FEFF is part of the text, not a byte-order mark to drop. Ids are unique exactly as stored; image ids must also be unique ignoring letter case, because an image's file name is its id. A path with `..`, an absolute path, a backslash, an unknown name, a part number on a file that is never split, or part `0000` makes the backup invalid; so do duplicate, missing or out-of-order parts, and a file that exists both whole and in parts.
3. Checksum mismatches on otherwise complete and readable data warn and ask before continuing, as in v1 (§5 rule 1). Structural problems (missing parts, unsafe paths, unsupported version, unreadable structure, a file the checksum list does not name or a listed file that is missing) can never be overridden. The verifier reports every problem with its kind, `checksum` or `structure`; a changed file that also breaks the structure (for example JSON that no longer parses) reports both and is therefore not overridable. A restore reads only the bytes the verification read: a file that changes in between (even with a matching new `SHA256SUMS` line) stops the restore, and no override applies.
4. Restore and verification process records one line at a time and never join a whole backup, a whole logical file or a whole `.jsonl` file into one string. A single value too long for a record is read from its side file; the largest string held at once is the largest single value the app itself stores.
5. Unknown *additional* keys in a pretty JSON file follow §8 (an optional key with a default keeps the version). A renamed, removed or re-purposed key, or a changed rule above, needs `formatVersion: 3` and an upgrader.

### 9.11 Publication and failure

Export reads the database in one consistent snapshot, writes into a new `.<name>.partial-<hex>` sibling folder of the final name, flushes every file, validates schemas, references, counts and part sizes, re-reads and hashes every physical file against the inventory, and only then renames the folder to its final name and flushes the parent. Existing exports are never touched. While it runs, permanently deleting that book in the same app is refused (`BOOK_EXPORT_RUNNING`). A purge by another process (the command line next to the running app) cannot be refused that way; if an image the snapshot lists is then missing and the book is gone, the export fails instead of publishing the book without its pictures. A failure leaves previous exports and the book's last-backup time unchanged and removes only this export's own partial folder (and the cold backup or book folders this export created). A partial folder left by a crash is never counted as a backup and never removed automatically.

### 9.12 Recovering without the app

Run these inside the backup folder. They work for unsplit and split backups alike (`jq` from Homebrew). Write any output **outside** the folder (the examples use `~/`): an extra file inside makes the backup fail its own check, because verification also refuses files the format does not list.

Check that nothing is missing or changed:

```sh
cat SHA256SUMS* | shasum -a 256 -c
```

Print the manuscript in reading order, with titles:

```sh
jq -rs 'sort_by(.page) | .[].entries[] | "\(.dir)\t\(.displayTitle)"' manuscript/index*.json |
  while IFS=$'\t' read -r dir title; do
    printf '\n\n## %s\n\n' "$title"
    cat manuscript/"$dir"/text.txt*
  done > ~/manuscript.txt
```

(`text.txt*` also picks up `text.txt.part-0001`, … in order. For the trash, use `trash` instead of `manuscript`. `jq -s` reads every index page and `sort_by(.page)` puts them in order, because the file name `index-0002.json` sorts before `index.json`.)

List the images, and open or rebuild one:

```sh
jq -rs 'sort_by(.page) | .[].entries[] | "\(.id)  \(.fileName)  \(.mime)  parts=\(.file.parts)"' images/index*.json

open images/<id>.png                          # an unsplit image is an ordinary file
cat images/<id>.png.part-* > ~/cover.png      # a split image: join the parts
```

Read the formatted text of one section (each line is one block; long text may be a `$blob` reference to `blobs/NNNNNNNN.txt`, and a block too long for one line continues in `$cont` lines, §9.4):

```sh
cat manuscript/0003__26363a5c/content.jsonl* | jq -c .
```

List the characters and their fields:

```sh
cat codex/categories.jsonl | jq -r 'select(.name == "Characters") | .id' | while read -r cid; do
  cat codex/entries.jsonl* | jq -r --arg cid "$cid" 'select(.categoryId == $cid)
    | "\n# " + .title + "\n" + ([.fields[] | "- " + .label + ": " + (.value | tostring)] | join("\n"))'
done
```

A field value that is too long for a record shows as a `$blob` object; its text is in the named `blobs/` file.

Any language with a JSON parser can do the same; the structure above is all you need. Restore with NovelStudio: Library > New > Import (choose the folder), or `npm run restore:cold -- <folder>`.

## 10. Private passage notes (M13, v2 only)

A book with passage notes adds one file and two optional fields. A book without notes writes exactly what it wrote before M13, so earlier builds can still read it; an earlier build refuses a backup that has notes (`notes.jsonl` is a file it does not know), and nothing is restored partially. The v1 format has no notes: a v1 file restores with none, and the deprecated v1 writer leaves note marks out.

- `notes.jsonl` (listed as `files.notes` in `manifest.json`, counted as `stats.notes`; both keys are absent without notes): one note per record, `{ id, nodeId, body, excerpt, rev, anchorState, createdAt, updatedAt, deletedAt, history }`. `history` lists earlier states, newest first: `{ id, body, excerpt, deleted, createdAt }`. Deleted and missing notes are included. Long bodies and histories split like any other record (§9.4).
- A record of `snapshots.jsonl` may have `notes: [{ noteId, body, excerpt }]`: the notes anchored in that version.
- Section and snapshot content carry `authorNoteAnchor { noteId }` marks.
- `README.txt` gains one line naming `notes.jsonl`.

**Restore.** A collision gives every note and version a new id, rewritten in section marks, snapshot marks and snapshot records. `anchorState` is recomputed from the restored text. A section rebuilt from plain text keeps its notes as missing. A note whose section is not in the backup is attached to the first section, with a warning. A backup is a full copy of the author's project: it holds the private notes, unencrypted.
